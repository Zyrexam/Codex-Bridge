import { errorMessage } from './errors.js';
import { JsonRecord, list, record, text } from './json.js';
import { findProvider } from './providers.js';
import { endpointURL, providerRoot } from './settings.js';

export async function discoverModels(baseUrl: string, apiKey: string, providerId = ''): Promise<string[]> {
  const provider = providerId === '' ? undefined : findProvider(providerId);
  const request = { baseUrl, apiKey };
  const url = provider === undefined ? endpointURL(providerRoot(baseUrl), '/models') : provider.modelsUrl(request);
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(provider === undefined ? (apiKey === '' ? {} : { Authorization: `Bearer ${apiKey}` }) : provider.headers(request))
  };
  let response: Response;
  try {
    response = await fetch(url, { headers, redirect: 'manual', signal: AbortSignal.timeout(30_000) });
  } catch (error) {
    throw new Error(`provider connection failed: ${errorMessage(error)}`);
  }
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`provider HTTP ${response.status}: ${body.slice(0, 2048)}`);
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error('provider returned invalid JSON');
  }
  const document = record(payload);
  const entries = Array.isArray(document.data) ? list(document.data) : list(document.models);
  const ids = new Set<string>();
  for (const entry of entries) {
    const id = typeof entry === 'string' ? entry : modelId(record(entry));
    if (id !== '') ids.add(id);
  }
  if (ids.size === 0) throw new Error('provider returned no models');
  return [...ids].sort();
}

function modelId(entry: JsonRecord): string {
  for (const field of ['id', 'name', 'slug', 'model']) {
    const value = text(entry[field]);
    if (value !== '') return value;
  }
  return '';
}
