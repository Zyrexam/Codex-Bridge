import { closeSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { homedir } from 'node:os';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseToml, stringify as stringifyToml } from 'smol-toml';
import { parse as parseYaml, parseAllDocuments, stringify as stringifyYaml } from 'yaml';
import { storedApiKey } from './credentials.js';
import { errorMessage } from './errors.js';
import { atomicWrite } from './fsx.js';
import { JsonRecord, isRecord, text } from './json.js';

export type ApiKind = 'chat' | 'responses';
export type UnknownEndpointPolicy = 'auto' | 'native' | 'openai';

export interface ModelSettings {
  name: string;
  model: string;
  base_url: string;
  api: ApiKind;
  unknown_endpoints: UnknownEndpointPolicy;
  api_key?: string;
  api_key_env?: string;
  params?: JsonRecord;
  drop_params?: string[];
  context_window: number;
  vision: boolean;
  reasoning_efforts?: string[];
}

export interface BridgeSettings {
  listen: string;
  models: ModelSettings[];
}

export const DEFAULT_LISTEN = '127.0.0.1:8787';
export const DEFAULT_CONTEXT_WINDOW = 32768;

const MODEL_KEYS = new Set([
  'name',
  'model',
  'base_url',
  'api',
  'unknown_endpoints',
  'api_key',
  'api_key_env',
  'params',
  'drop_params',
  'context_window',
  'vision',
  'reasoning_efforts'
]);

const REASONING_EFFORTS = new Set(['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
const RESERVED_PARAMS = ['model', 'messages', 'input', 'stream', 'tools'];

export function configDirectory(): string {
  if (process.platform === 'win32') return join(process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'), 'codex-bridge');
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support', 'codex-bridge');
  return join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'codex-bridge');
}

export function defaultSettingsPath(): string {
  return join(configDirectory(), 'config.yaml');
}

export function initSettings(path: string): void {
  let data = readFileSync(fileURLToPath(new URL('../config.example.yaml', import.meta.url)), 'utf8');
  if (extname(path).toLowerCase() === '.toml') {
    const example: unknown = parseYaml(data);
    if (!isRecord(example)) throw new Error('invalid example config');
    data = stringifyToml(example);
  }
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const handle = openSync(path, 'wx', 0o600);
  try {
    writeFileSync(handle, data);
  } finally {
    closeSync(handle);
  }
  console.log(path);
}

export function loadSettings(path: string): BridgeSettings {
  const raw = readSettingsFile(path, readFileSync(path, 'utf8'));
  for (const key of Object.keys(raw)) {
    if (key !== 'listen' && key !== 'models') throw new Error(`unknown setting ${key}`);
  }
  if (raw.listen !== undefined && typeof raw.listen !== 'string') throw new Error('listen must be a string');
  const listen = raw.listen === undefined ? DEFAULT_LISTEN : text(raw.listen);
  parseListen(listen);
  if (raw.models !== undefined && !Array.isArray(raw.models)) throw new Error('models must be a list');
  const seen = new Set<string>();
  const models = (raw.models ?? []).map((entry: unknown, index: number) => parseModelEntry(entry, index, seen));
  return { listen, models };
}

function readSettingsFile(path: string, source: string): JsonRecord {
  if (extname(path).toLowerCase() === '.toml') {
    let parsed: unknown;
    try {
      parsed = parseToml(source);
    } catch (error) {
      throw new Error(`invalid config: ${errorMessage(error)}`);
    }
    if (!isRecord(parsed)) throw new Error('invalid config: expected a table');
    return parsed;
  }
  const documents = parseAllDocuments(source);
  if (documents.length !== 1) throw new Error('invalid config: expected one YAML document');
  const document = documents[0];
  if (document === undefined) throw new Error('invalid config: expected one YAML document');
  if (document.errors.length > 0) throw new Error(`invalid config: ${document.errors[0]?.message ?? 'invalid YAML'}`);
  const parsed: unknown = document.toJS();
  if (!isRecord(parsed)) throw new Error('invalid config: expected a mapping');
  return parsed;
}

export function parseModelEntry(raw: unknown, index: number, seen: Set<string>): ModelSettings {
  if (!isRecord(raw)) throw new Error(`models[${index}] must be a mapping`);
  for (const key of Object.keys(raw)) {
    if (!MODEL_KEYS.has(key)) throw new Error(`unknown model setting ${key}`);
  }
  const name = text(raw.name);
  if (name === '' || /\s/.test(name) || seen.has(name)) throw new Error('model names must be nonempty, unique, and contain no whitespace');
  seen.add(name);
  const model = raw.model === undefined ? name : requireText(raw.model, 'model');
  let url: string;
  try {
    url = cleanBaseUrl(requireText(raw.base_url, 'base_url'));
  } catch (error) {
    throw new Error(`model ${name}: ${errorMessage(error)}`);
  }
  const api = requireText(raw.api, 'api');
  if (api !== 'chat' && api !== 'responses') throw new Error(`model ${name}: api must be chat or responses`);
  const policy = raw.unknown_endpoints === undefined ? 'auto' : requireText(raw.unknown_endpoints, 'unknown_endpoints');
  if (policy !== 'auto' && policy !== 'native' && policy !== 'openai') {
    throw new Error(`model ${name}: unknown_endpoints must be auto, native, or openai`);
  }
  const apiKey = raw.api_key === undefined ? '' : requireText(raw.api_key, 'api_key');
  const apiKeyEnv = raw.api_key_env === undefined ? '' : requireText(raw.api_key_env, 'api_key_env');
  if (apiKey !== '' && apiKeyEnv !== '') throw new Error(`model ${name}: choose api_key or api_key_env`);
  const params = raw.params === undefined ? undefined : requireParams(raw.params, name);
  const dropParams = raw.drop_params === undefined ? [] : requireStringList(raw.drop_params, 'drop_params');
  const contextWindow = raw.context_window === undefined ? DEFAULT_CONTEXT_WINDOW : requireInteger(raw.context_window, 'context_window');
  if (contextWindow < 1024) throw new Error(`model ${name}: context_window must be at least 1024`);
  const vision = raw.vision === undefined ? false : requireBoolean(raw.vision, 'vision');
  const efforts = raw.reasoning_efforts === undefined ? [] : requireStringList(raw.reasoning_efforts, 'reasoning_efforts');
  for (const effort of efforts) {
    if (!REASONING_EFFORTS.has(effort)) throw new Error(`model ${name}: invalid reasoning effort ${effort}`);
  }
  for (const key of RESERVED_PARAMS) {
    if (params !== undefined && key in params) throw new Error(`model ${name}: params.${key} is controlled by the bridge`);
    if (dropParams.includes(key)) throw new Error(`model ${name}: cannot drop ${key}`);
  }
  return {
    name,
    model,
    base_url: url,
    api,
    unknown_endpoints: policy,
    api_key: apiKey === '' ? undefined : apiKey,
    api_key_env: apiKeyEnv === '' ? undefined : apiKeyEnv,
    params,
    drop_params: dropParams,
    context_window: contextWindow,
    vision,
    reasoning_efforts: efforts
  };
}

export function cleanBaseUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('base_url must be an HTTP(S) URL');
  }
  if (url.host === '' || (url.protocol !== 'http:' && url.protocol !== 'https:') || url.username !== '' || url.password !== '' || url.hash !== '') {
    throw new Error('base_url must be an HTTP(S) URL without userinfo or fragment');
  }
  return value.replace(/\/+$/, '');
}

export function providerRoot(base: string): string {
  const url = new URL(base);
  let path = url.pathname.replace(/\/+$/, '');
  for (const suffix of ['/chat/completions', '/responses']) {
    if (path.endsWith(suffix)) path = path.slice(0, -suffix.length);
  }
  url.pathname = path;
  url.hash = '';
  return url.toString();
}

export function saveSettings(path: string, settings: BridgeSettings): void {
  const raw: JsonRecord = { listen: settings.listen, models: settings.models.map(modelToRaw) };
  if (extname(path).toLowerCase() === '.toml') atomicWrite(path, stringifyToml(raw));
  else atomicWrite(path, stringifyYaml(raw));
}

function modelToRaw(model: ModelSettings): JsonRecord {
  const raw: JsonRecord = {
    name: model.name,
    model: model.model,
    base_url: model.base_url,
    api: model.api,
    unknown_endpoints: model.unknown_endpoints,
    context_window: model.context_window,
    vision: model.vision
  };
  if (model.api_key !== undefined) raw.api_key = model.api_key;
  if (model.api_key_env !== undefined) raw.api_key_env = model.api_key_env;
  if (model.params !== undefined) raw.params = model.params;
  if (model.drop_params !== undefined && model.drop_params.length > 0) raw.drop_params = model.drop_params;
  if (model.reasoning_efforts !== undefined && model.reasoning_efforts.length > 0) raw.reasoning_efforts = model.reasoning_efforts;
  return raw;
}

function requireParams(value: unknown, name: string): JsonRecord {
  if (!isRecord(value) || !isJsonCompatible(value)) {
    throw new Error(`model ${name}: params must contain JSON-compatible values and string keys`);
  }
  return value;
}

function isJsonCompatible(value: unknown): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(isJsonCompatible);
  if (isRecord(value)) return Object.values(value).every(isJsonCompatible);
  return false;
}

function requireText(value: unknown, field: string): string {
  if (typeof value !== 'string') throw new Error(`${field} must be a string`);
  return value;
}

function requireInteger(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) throw new Error(`${field} must be an integer`);
  return value;
}

function requireBoolean(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') throw new Error(`${field} must be a boolean`);
  return value;
}

function requireStringList(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string')) throw new Error(`${field} must be a list of strings`);
  return value as string[];
}

export function parseListen(address: string): { host: string; port: number } {
  const separator = address.lastIndexOf(':');
  if (separator < 0) throw new Error('listen must be a loopback IP and nonzero port');
  let host = address.slice(0, separator);
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
  const port = Number(address.slice(separator + 1));
  if (!Number.isInteger(port) || port <= 0 || port > 65535 || isIP(host) === 0 || !isLoopback(host)) {
    throw new Error('listen must be a loopback IP and nonzero port');
  }
  return { host, port };
}

function isLoopback(host: string): boolean {
  if (host === '::1') return true;
  return /^127\./.test(host);
}

export function isValidListen(address: string): boolean {
  try {
    parseListen(address);
    return true;
  } catch {
    return false;
  }
}

export function modelKey(model: ModelSettings): string {
  if (model.api_key_env !== undefined && model.api_key_env !== '') {
    const value = process.env[model.api_key_env];
    if (value === undefined || value === '') {
      throw new Error(`model ${model.name}: environment variable ${model.api_key_env} is empty in the proxy process`);
    }
    return value;
  }
  if (model.api_key !== undefined && model.api_key !== '') return model.api_key;
  return storedApiKey(model.base_url);
}

export function endpointURL(base: string, suffix: string): string {
  const url = new URL(base);
  const path = url.pathname.replace(/\/+$/, '');
  if (path.endsWith(suffix)) return url.toString();
  const target = suffix === '/responses/compact' && path.endsWith('/responses') ? '/compact' : suffix;
  url.pathname = joinPath(path, target);
  return url.toString();
}

export function joinPath(base: string, suffix: string): string {
  const left = base.replace(/\/+$/, '');
  const right = suffix.replace(/^\/+/, '');
  if (right === '') return left === '' ? '/' : left;
  return `${left}/${right}`;
}
