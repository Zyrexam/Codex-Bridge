import { errorMessage } from './errors.js';
import { JsonRecord, list, record, text } from './json.js';
import { findProvider } from './providers.js';
import { endpointURL, providerRoot } from './settings.js';

export interface DiscoveredModel {
  id: string;
  context_window?: number;
}

export async function discoverModels(baseUrl: string, apiKey: string, providerId = ''): Promise<DiscoveredModel[]> {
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
  const found = new Map<string, DiscoveredModel>();
  for (const entry of entries) {
    if (typeof entry === 'string') {
      if (entry !== '' && !found.has(entry)) found.set(entry, { id: entry });
      continue;
    }
    const model = record(entry);
    const id = modelId(model);
    if (id === '') continue;
    const known = found.get(id);
    const context = contextWindow(model);
    if (known === undefined) found.set(id, context === undefined ? { id } : { id, context_window: context });
    else if (context !== undefined) known.context_window = context;
  }
  if (found.size === 0) throw new Error('provider returned no models');
  return [...found.values()].sort((left, right) => left.id.localeCompare(right.id));
}

function modelId(entry: JsonRecord): string {
  for (const field of ['id', 'name', 'slug', 'model']) {
    const value = text(entry[field]);
    if (value !== '') return value;
  }
  return '';
}

function contextWindow(entry: JsonRecord): number | undefined {
  const candidates = [
    entry.context_length,
    record(entry.top_provider).context_length,
    entry.context_window,
    entry.max_context_window,
    entry.max_model_len,
    entry.max_input_tokens
  ];
  for (const value of candidates) {
    if (typeof value === 'number' && Number.isInteger(value) && value >= 1024) return value;
  }
  return undefined;
}
