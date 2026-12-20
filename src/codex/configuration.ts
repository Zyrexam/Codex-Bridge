import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { parse as parseToml } from 'smol-toml';
import { errorMessage } from '../errors.js';
import { atomicWrite, localToken } from '../fsx.js';
import { JsonRecord, isRecord, list, record, text } from '../json.js';
import { BridgeSettings } from '../settings.js';
import { codexCatalog, makeCatalog, runCodex } from './catalog.js';
import { codexCatalogPath, codexConfigPath } from './paths.js';

const ROOT_BEGIN = '# BEGIN codex-bridge settings\n';
const ROOT_END = '# END codex-bridge settings\n';
const PROVIDER_BEGIN = '# BEGIN codex-bridge provider\n';
const PROVIDER_END = '# END codex-bridge provider\n';
const RELOAD_HINT = 'Reopen with codex --no-daemon, or restart the shared server: codex app-server daemon restart';

export function providerSettings(settings: BridgeSettings, token: string): JsonRecord {
  return {
    name: 'Codex Bridge',
    base_url: `http://${settings.listen}/v1`,
    wire_api: 'responses',
    requires_openai_auth: true,
    supports_websockets: false,
    http_headers: { 'X-Codex-Bridge-Token': token }
  };
}

function parseConfig(source: string): JsonRecord {
  if (source.trim() === '') return {};
  const parsed: unknown = parseToml(source);
  if (!isRecord(parsed)) throw new Error('expected a TOML table');
  return parsed;
}

function stripBlock(source: string, begin: string, end: string): string {
  const start = source.indexOf(begin);
  if (start < 0) return source;
  const finish = source.indexOf(end, start);
  if (finish < 0) throw new Error(`incomplete managed block ${begin.trim()}`);
  return source.slice(0, start) + source.slice(finish + end.length);
}

export function removeRootStrings(source: string, keys: Set<string>): { text: string; values: Record<string, string> } {
  const parsed = parseConfig(source);
  const values: Record<string, string> = {};
  for (const key of keys) {
    const value = parsed[key];
    if (value === undefined) continue;
    if (typeof value !== 'string') throw new Error(`${key} must be a TOML string`);
    values[key] = value;
  }
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  let inRoot = true;
  const kept: string[] = [];
  for (const line of source.split(/\r?\n/)) {
    if (/^\s*\[/.test(line)) inRoot = false;
    const match = /^\s*([A-Za-z0-9_-]+)\s*=/.exec(line);
    if (inRoot && match !== null && keys.has(match[1] ?? '')) continue;
    kept.push(line);
  }
  return { text: kept.join(eol), values };
}

export function codexProviderMatches(settingsPath: string, settings: BridgeSettings): boolean {
  const target = codexConfigPath();
  let config: JsonRecord;
  try {
    config = parseConfig(readFileSync(target, 'utf8'));
  } catch {
    return false;
  }
  let token: string;
  try {
    token = readFileSync(`${settingsPath}.token`, 'utf8');
  } catch {
    return false;
  }
  return config.model_provider === 'codex-bridge' && isDeepStrictEqual(record(config.model_providers)['codex-bridge'], providerSettings(settings, token));
}

export async function codexConfigStatus(settingsPath: string, settings: BridgeSettings): Promise<string> {
  const target = codexConfigPath();
  let raw: string;
  try {
    raw = readFileSync(target, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'Codex config is missing';
    throw new Error(`cannot read Codex config: ${errorMessage(error)}`);
  }
  let config: JsonRecord;
  try {
    config = parseConfig(raw);
  } catch {
    return 'Codex config is invalid';
  }
  if (config.model_provider !== 'codex-bridge') return 'Codex provider is not codex-bridge';
  const catalogPath = codexCatalogPath();
  if (config.model_catalog_json !== catalogPath) return 'Codex uses a different model catalog';
  let token: string;
  try {
    token = readFileSync(`${settingsPath}.token`, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'local bridge token is missing or invalid';
    throw new Error(`cannot read local bridge token: ${errorMessage(error)}`);
  }
  if (token.length !== 64) return 'local bridge token is missing or invalid';
  if (!isDeepStrictEqual(record(config.model_providers)['codex-bridge'], providerSettings(settings, token))) return 'provider settings changed; run sync';
  let actual: unknown;
  try {
    actual = JSON.parse(readFileSync(catalogPath, 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' || error instanceof SyntaxError) return 'model catalog is missing or invalid';
    throw new Error(`cannot read model catalog: ${errorMessage(error)}`);
  }
  let base: JsonRecord;
  try {
    base = await codexCatalog();
  } catch {
    throw new Error('cannot check installed Codex model defaults');
  }
  let wanted: JsonRecord;
  try {
    wanted = makeCatalog(base, settings);
  } catch (error) {
    return errorMessage(error);
  }
  if (!isDeepStrictEqual(actual, wanted)) return 'model catalog changed; run sync';
  return '';
}

export async function syncCodex(settingsPath: string, settings: BridgeSettings, force: boolean): Promise<void> {
  const target = codexConfigPath();
  const catalogPath = codexCatalogPath();
  let original = '';
  try {
    original = readFileSync(target, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  let parsed: JsonRecord;
  try {
    parsed = parseConfig(original);
  } catch (error) {
    throw new Error(`Codex config: ${errorMessage(error)}`);
  }
  const managed = original.includes(ROOT_BEGIN);
  if (!managed) {
    if (record(parsed.model_providers)['codex-bridge'] !== undefined) {
      throw new Error('provider codex-bridge already exists and is not managed by this utility');
    }
    if (text(parsed.model_catalog_json) !== '') throw new Error('existing custom model_catalog_json must be merged manually before sync');
  }
  const base = await codexCatalog();
  const catalog = makeCatalog(base, settings);
  const token = localToken(settingsPath);
  let body = stripBlock(original, ROOT_BEGIN, ROOT_END);
  body = stripBlock(body, PROVIDER_BEGIN, PROVIDER_END);
  body = removeRootStrings(body, new Set(['model_provider', 'model_catalog_json'])).text;
  const root = `model_provider = "codex-bridge"\nmodel_catalog_json = ${JSON.stringify(catalogPath)}\n`;
  const provider =
    `[model_providers.codex-bridge]\n` +
    `name = "Codex Bridge"\n` +
    `base_url = ${JSON.stringify(`http://${settings.listen}/v1`)}\n` +
    `wire_api = "responses"\n` +
    `requires_openai_auth = true\n` +
    `supports_websockets = false\n\n` +
    `[model_providers.codex-bridge.http_headers]\n` +
    `X-Codex-Bridge-Token = ${JSON.stringify(token)}\n`;
  const next = `${ROOT_BEGIN}${root}${ROOT_END}${body.replace(/[\r\n]+$/, '')}\n\n${PROVIDER_BEGIN}${provider}${PROVIDER_END}`;
  try {
    parseConfig(next);
  } catch (error) {
    throw new Error(`generated config: ${errorMessage(error)}`);
  }
  if (!managed) atomicWrite(`${target}.bridge-backup`, original);
  atomicWrite(catalogPath, JSON.stringify(catalog, null, 2));
  let current = '';
  try {
    current = readFileSync(target, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  if (current !== original) throw new Error('Codex config changed during sync; retry');
  atomicWrite(target, next);
  console.log(`Wrote ${settings.models.length} external models plus ${list(base.models).length} built-in models to ${target}.`);
  if (force) {
    console.log('Restarting the shared Codex server; active work may be interrupted.');
    try {
      await runCodex(['app-server', 'daemon', 'restart'], 6 * 60_000);
    } catch (error) {
      throw new Error(`config synced on disk, but Codex server restart failed: ${errorMessage(error)}\nUse codex --no-daemon to load the current config`);
    }
    console.log('Codex server restarted. Reopen Codex; external models appear first in /model.');
    return;
  }
  console.log(RELOAD_HINT);
}

export function unsyncCodex(): void {
  const target = codexConfigPath();
  const original = readFileSync(target, 'utf8');
  if (!original.includes(ROOT_BEGIN)) throw new Error('Codex config has no managed bridge settings');
  const backup = readFileSync(`${target}.bridge-backup`, 'utf8');
  const { values } = removeRootStrings(backup, new Set(['model_provider', 'model_catalog_json']));
  let body = stripBlock(original, ROOT_BEGIN, ROOT_END);
  body = stripBlock(body, PROVIDER_BEGIN, PROVIDER_END);
  const prefix = Object.entries(values)
    .map(([key, value]) => `${key} = ${JSON.stringify(value)}\n`)
    .join('');
  const result = prefix + body;
  parseConfig(result);
  atomicWrite(target, result);
  console.log('Restored previous provider settings; unrelated Codex settings preserved.');
  console.log(RELOAD_HINT);
}
