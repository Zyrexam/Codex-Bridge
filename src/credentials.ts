import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { errorMessage } from './errors.js';
import { atomicWrite } from './fsx.js';
import { JsonRecord, record, text } from './json.js';

interface ProviderCredential {
  api_key: string;
}

export function authPath(): string {
  return process.env.CODEX_BRIDGE_AUTH_FILE ?? join(homedir(), '.codex-bridge', 'auth.json');
}

export function normalizeProviderUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '');
}

export function storedApiKey(baseUrl: string, path = authPath()): string {
  return readProviders(path)[normalizeProviderUrl(baseUrl)]?.api_key ?? '';
}

export function saveApiKey(baseUrl: string, apiKey: string, path = authPath()): void {
  const providers = readProviders(path);
  providers[normalizeProviderUrl(baseUrl)] = { api_key: apiKey };
  writeProviders(providers, path);
}

export function removeApiKey(baseUrl: string, path = authPath()): void {
  const providers = readProviders(path);
  delete providers[normalizeProviderUrl(baseUrl)];
  writeProviders(providers, path);
}

export function knownProviderUrls(path = authPath()): string[] {
  return Object.keys(readProviders(path)).sort();
}

function readProviders(path: string): Record<string, ProviderCredential> {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw new Error(`cannot read ${path}: ${errorMessage(error)}`);
  }
  const providers: Record<string, ProviderCredential> = {};
  for (const [baseUrl, value] of Object.entries(record(record(raw).providers))) {
    if (typeof value === 'string') {
      providers[baseUrl] = { api_key: value };
      continue;
    }
    const key = text(record(value).api_key);
    if (key !== '') providers[baseUrl] = { api_key: key };
  }
  return providers;
}

function writeProviders(providers: Record<string, ProviderCredential>, path: string): void {
  const document: JsonRecord = { providers };
  atomicWrite(path, JSON.stringify(document, null, 2));
}
