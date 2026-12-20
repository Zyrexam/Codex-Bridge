import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import { syncCodex, unsyncCodex } from '../codex/configuration.js';
import { codexConfigPath } from '../codex/paths.js';
import { authPath, knownProviderUrls, removeApiKey, saveApiKey, storedApiKey } from '../credentials.js';
import { discoverModels } from '../discovery.js';
import { errorMessage } from '../errors.js';
import { JsonRecord, isRecord, text } from '../json.js';
import { PROVIDER_PRESETS } from '../providers.js';
import { runtimeArgs } from '../runtime.js';
import {
  BridgeSettings,
  DEFAULT_CONTEXT_WINDOW,
  ModelSettings,
  cleanBaseUrl,
  loadSettings,
  parseListen,
  parseModelEntry,
  saveSettings
} from '../settings.js';
import { apiError, readRequest } from './http.js';

const ASSETS: Record<string, string> = {
  '/ui': 'index.html',
  '/ui/': 'index.html',
  '/ui/app.js': 'app.js',
  '/ui/styles.css': 'styles.css'
};

const CONTENT_TYPES: Record<string, string> = {
  'index.html': 'text/html; charset=utf-8',
  'app.js': 'text/javascript; charset=utf-8',
  'styles.css': 'text/css; charset=utf-8'
};

class UiError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

export function serveUiAsset(pathname: string, response: ServerResponse): boolean {
  const asset = ASSETS[pathname];
  if (asset === undefined) return false;
  try {
    const content = readFileSync(fileURLToPath(new URL(`../../ui/${asset}`, import.meta.url)));
    response.setHeader('Content-Type', CONTENT_TYPES[asset] ?? 'application/octet-stream');
    response.setHeader('Cache-Control', 'no-store');
    response.end(content);
  } catch {
    apiError(response, 500, 'UI assets are missing; reinstall codex-bridge');
  }
  return true;
}

export async function handleUiApi(settingsPath: string, request: IncomingMessage, response: ServerResponse, url: URL): Promise<void> {
  try {
    if (url.pathname === '/ui/api/state' && request.method === 'GET') {
      send(response, 200, await state(settingsPath));
      return;
    }
    if (url.pathname === '/ui/api/credentials' && request.method === 'POST') {
      const body = await readJson(request, 1 << 20);
      const baseUrl = cleanBaseUrl(text(body.base_url));
      const apiKey = text(body.api_key).trim();
      if (apiKey === '') throw new UiError(400, 'api_key is required');
      saveApiKey(baseUrl, apiKey);
      send(response, 200, { ok: true });
      return;
    }
    if (url.pathname === '/ui/api/credentials' && request.method === 'DELETE') {
      removeApiKey(cleanBaseUrl(url.searchParams.get('base_url') ?? ''));
      send(response, 200, { ok: true });
      return;
    }
    if (url.pathname === '/ui/api/models/discover' && request.method === 'POST') {
      const body = await readJson(request, 1 << 20);
      const baseUrl = cleanBaseUrl(text(body.base_url));
      const apiKey = text(body.api_key).trim() || storedApiKey(baseUrl);
      send(response, 200, { models: await discoverModels(baseUrl, apiKey, text(body.provider)) });
      return;
    }
    if (url.pathname === '/ui/api/models' && request.method === 'POST') {
      send(response, 200, { ok: true, added: addModels(settingsPath, await readJson(request, 4 << 20)) });
      return;
    }
    if (url.pathname === '/ui/api/models' && request.method === 'PATCH') {
      updateModel(settingsPath, url.searchParams.get('name') ?? '', await readJson(request, 1 << 20));
      send(response, 200, { ok: true });
      return;
    }
    if (url.pathname === '/ui/api/models' && request.method === 'DELETE') {
      removeModel(settingsPath, url.searchParams.get('name') ?? '');
      send(response, 200, { ok: true });
      return;
    }
    if (url.pathname === '/ui/api/sync' && request.method === 'POST') {
      const body = await readJson(request, 1 << 20);
      const force = body.force === true;
      await syncCodex(settingsPath, loadSettings(settingsPath), force);
      send(response, 200, {
        ok: true,
        hint: force
          ? 'Codex server restarted. Reopen Codex to see the new model list.'
          : 'Codex keeps its current model list until you reopen it or use Sync and restart Codex.'
      });
      return;
    }
    if (url.pathname === '/ui/api/unsync' && request.method === 'POST') {
      unsyncCodex();
      send(response, 200, { ok: true });
      return;
    }
    if (url.pathname === '/ui/api/listen' && request.method === 'POST') {
      const listen = text((await readJson(request, 1 << 20)).listen).trim();
      parseListen(listen);
      const settings = loadSettings(settingsPath);
      settings.listen = listen;
      saveSettings(settingsPath, settings);
      send(response, 200, { ok: true });
      return;
    }
    if (url.pathname === '/ui/api/proxy/restart' && request.method === 'POST') {
      send(response, 202, { ok: true });
      scheduleRestart(settingsPath);
      return;
    }
    apiError(response, 404, 'unknown UI endpoint');
  } catch (error) {
    if (error instanceof UiError) {
      apiError(response, error.status, error.message);
      return;
    }
    apiError(response, 400, errorMessage(error));
  }
}

async function state(settingsPath: string): Promise<JsonRecord> {
  const settings = loadSettings(settingsPath);
  return {
    listen: settings.listen,
    config_path: settingsPath,
    auth_path: authPath(),
    codex: codexState(),
    providers: knownProviderUrls(),
    presets: PROVIDER_PRESETS.map((provider) => ({
      id: provider.id,
      name: provider.name,
      base_url: provider.base_url,
      api: provider.api,
      category: provider.category,
      local: provider.local === true,
      requires_key: provider.requiresKey
    })),
    models: settings.models.map((model) => ({
      name: model.name,
      model: model.model,
      base_url: model.base_url,
      api: model.api,
      context_window: model.context_window,
      vision: model.vision,
      reasoning_efforts: model.reasoning_efforts ?? [],
      drop_params: model.drop_params ?? [],
      params: model.params ?? null,
      credential: credentialSource(model)
    }))
  };
}

function credentialSource(model: ModelSettings): string {
  if (model.api_key !== undefined && model.api_key !== '') return 'config';
  if (model.api_key_env !== undefined && model.api_key_env !== '') return process.env[model.api_key_env] === undefined ? 'missing-environment' : 'environment';
  return storedApiKey(model.base_url) === '' ? 'none' : 'auth';
}

function codexState(): JsonRecord {
  const configPath = codexConfigPath();
  try {
    const raw = readFileSync(configPath, 'utf8');
    return {
      config_path: configPath,
      synced: raw.includes('model_provider = "codex-bridge"') && raw.includes('[model_providers.codex-bridge]')
    };
  } catch {
    return { config_path: configPath, synced: false };
  }
}

function addModels(settingsPath: string, body: JsonRecord): number {
  const baseUrl = cleanBaseUrl(text(body.base_url));
  const apiKey = text(body.api_key).trim();
  if (apiKey !== '') saveApiKey(baseUrl, apiKey);
  const api = text(body.api) === 'responses' ? 'responses' : 'chat';
  const contextWindow =
    typeof body.context_window === 'number' && Number.isInteger(body.context_window) && body.context_window >= 1024
      ? body.context_window
      : DEFAULT_CONTEXT_WINDOW;
  const requested = Array.isArray(body.models) ? body.models : [];
  const settings: BridgeSettings = loadSettings(settingsPath);
  const names = new Set(settings.models.map((model) => model.name));
  const existing = new Set(settings.models.map((model) => `${model.base_url}\u0000${model.model}`));
  let added = 0;
  for (const raw of requested) {
    const entry: JsonRecord = isRecord(raw) ? raw : { id: raw };
    const id = text(entry.id).trim();
    if (id === '' || existing.has(`${baseUrl}\u0000${id}`)) continue;
    const alias = uniqueAlias(id, names);
    names.add(alias);
    existing.add(`${baseUrl}\u0000${id}`);
    const ownContext = entry.context_window;
    settings.models.push({
      name: alias,
      model: id,
      base_url: baseUrl,
      api,
      unknown_endpoints: 'auto',
      context_window:
        typeof ownContext === 'number' && Number.isInteger(ownContext) && ownContext >= 1024 ? ownContext : contextWindow,
      vision: false
    });
    added += 1;
  }
  if (added > 0) saveSettings(settingsPath, settings);
  return added;
}

function uniqueAlias(id: string, names: Set<string>): string {
  const base = id
    .replace(/\s+/g, '-')
    .replace(/[^A-Za-z0-9._:-]/g, '-')
    .replace(/^-+|-+$/g, '') || 'model';
  if (!names.has(base)) return base;
  for (let suffix = 2; ; suffix += 1) {
    const candidate = `${base}-${suffix}`;
    if (!names.has(candidate)) return candidate;
  }
}

function updateModel(settingsPath: string, original: string, body: JsonRecord): void {
  const settings = loadSettings(settingsPath);
  const index = settings.models.findIndex((model) => model.name === original);
  if (index < 0) throw new UiError(404, 'model not found');
  const current = settings.models[index];
  if (current === undefined) throw new UiError(404, 'model not found');
  const seen = new Set(settings.models.filter((_, position) => position !== index).map((model) => model.name));
  const merged: JsonRecord = {
    ...body,
    api_key: body.api_key ?? current.api_key,
    api_key_env: body.api_key_env ?? current.api_key_env,
    unknown_endpoints: body.unknown_endpoints ?? current.unknown_endpoints
  };
  settings.models[index] = parseModelEntry(merged, index, seen);
  saveSettings(settingsPath, settings);
}

function removeModel(settingsPath: string, name: string): void {
  if (name === '') throw new UiError(400, 'name is required');
  const settings = loadSettings(settingsPath);
  const models = settings.models.filter((model) => model.name !== name);
  if (models.length === settings.models.length) throw new UiError(404, 'model not found');
  settings.models = models;
  saveSettings(settingsPath, settings);
}

function scheduleRestart(settingsPath: string): void {
  setTimeout(() => {
    const entry = process.argv[1] ?? '';
    if (entry === '') return;
    const child = spawn(process.execPath, [...runtimeArgs(entry), '--config', settingsPath, 'restart'], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true
    });
    child.unref();
  }, 600);
}

async function readJson(request: IncomingMessage, limit: number): Promise<JsonRecord> {
  let data: Buffer;
  try {
    data = await readRequest(request, limit);
  } catch {
    throw new UiError(413, 'request is too large');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(data.toString('utf8'));
  } catch {
    throw new UiError(400, 'expected a JSON object');
  }
  if (!isRecord(parsed)) throw new UiError(400, 'expected a JSON object');
  return parsed;
}

function send(response: ServerResponse, status: number, value: unknown): void {
  response.statusCode = status;
  response.setHeader('Content-Type', 'application/json');
  response.end(JSON.stringify(value));
}
