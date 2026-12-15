import type { IncomingMessage, ServerResponse } from 'node:http';
import { isRecord, merge, text } from '../json.js';
import { BridgeSettings, endpointURL, loadSettings, modelKey } from '../settings.js';
import { apiError, errorMessage, readRequest, readWebBody, relay } from './http.js';
import { forwardRequest } from './passthrough.js';
import { translateResponse } from './responder.js';
import { normalizeResponsesInput, translateRequest, ToolRegistry } from './translator.js';

const MAX_REQUEST_BYTES = 32 << 20;

export interface ResponsesOptions {
  settingsPath: string;
  token: string;
  request: IncomingMessage;
  response: ServerResponse;
  url: URL;
  isBuiltinModel: (model: string) => Promise<boolean>;
  invalidateModels: () => void;
}

export async function handleResponses(options: ResponsesOptions): Promise<void> {
  const { request, response, url } = options;
  if (request.method !== 'POST') {
    apiError(response, 405, 'use POST');
    return;
  }
  const encoding = request.headers['content-encoding'];
  if (encoding !== undefined && encoding !== 'identity') {
    apiError(response, 415, 'compressed requests are unsupported');
    return;
  }
  let data: Buffer;
  try {
    data = await readRequest(request, MAX_REQUEST_BYTES);
  } catch {
    apiError(response, 413, 'request exceeds 32 MiB or could not be read');
    return;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(data.toString('utf8'));
  } catch {
    apiError(response, 400, 'expected a JSON object');
    return;
  }
  if (!isRecord(parsed)) {
    apiError(response, 400, 'expected a JSON object');
    return;
  }
  const model = text(parsed.model);
  if (model === '') {
    apiError(response, 400, 'model is required');
    return;
  }
  let settings: BridgeSettings;
  try {
    settings = loadSettings(options.settingsPath);
  } catch {
    apiError(response, 503, 'bridge config is invalid; run sync to see the validation error');
    return;
  }
  const route = settings.models.find((entry) => entry.name === model) ?? null;
  if (route === null) {
    let known: boolean;
    try {
      known = await options.isBuiltinModel(model);
    } catch {
      apiError(response, 503, 'could not read the installed Codex model catalog; retry');
      return;
    }
    if (!known) {
      apiError(response, 400, 'unknown model; add it to the bridge config and sync');
      return;
    }
    normalizeResponsesInput(parsed);
    await forwardRequest({
      request,
      response,
      route: null,
      body: Buffer.from(JSON.stringify(parsed)),
      invalidateModels: options.invalidateModels
    });
    return;
  }
  if (url.pathname !== '/v1/responses' && route.api === 'chat') {
    apiError(response, 400, 'Chat Completions models use Codex local compaction');
    return;
  }
  let key: string;
  try {
    key = modelKey(route);
  } catch (error) {
    apiError(response, 503, errorMessage(error));
    return;
  }
  let upstreamBody = parsed;
  let registry: ToolRegistry = new Map();
  let suffix = url.pathname.slice('/v1'.length);
  if (route.api === 'chat') {
    try {
      const translated = translateRequest(parsed);
      upstreamBody = translated.upstream;
      registry = translated.registry;
    } catch (error) {
      apiError(response, 400, errorMessage(error));
      return;
    }
    suffix = '/chat/completions';
  } else {
    normalizeResponsesInput(upstreamBody);
  }
  upstreamBody.model = route.model;
  for (const name of route.drop_params ?? []) delete upstreamBody[name];
  merge(upstreamBody, route.params ?? {});

  const started = Date.now();
  const abort = new AbortController();
  response.once('close', () => {
    if (!response.writableEnded) abort.abort();
  });
  const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(15 * 60_000)]);
  let upstream: Response;
  try {
    upstream = await fetch(endpointURL(route.base_url, suffix), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        ...(key === '' ? {} : { Authorization: `Bearer ${key}` })
      },
      body: JSON.stringify(upstreamBody),
      redirect: 'manual',
      signal
    });
  } catch {
    console.log(`model=${model} upstream connection failed`);
    apiError(response, 502, 'upstream connection failed');
    return;
  }
  if (upstream.status < 200 || upstream.status >= 300) {
    const raw = await readWebBody(upstream.body, 64 << 10, true).catch(() => Buffer.alloc(0));
    let message = raw.toString('utf8');
    for (const secret of [key, request.headers.authorization ?? '', options.token]) {
      if (secret !== '') message = message.split(secret).join('[redacted]');
    }
    const retryAfter = upstream.headers.get('retry-after');
    if (retryAfter !== null) response.setHeader('Retry-After', retryAfter);
    let status = upstream.status;
    if (status === 401 || status === 403 || (status >= 300 && status < 400)) status = 502;
    apiError(response, status, `${model} upstream HTTP ${upstream.status}: ${message}`);
    return;
  }
  let complete = false;
  if (route.api === 'responses') {
    response.statusCode = upstream.status;
    response.setHeader('Content-Type', upstream.headers.get('content-type') ?? 'application/octet-stream');
    complete = await relay(response, upstream);
  } else {
    complete = await translateResponse(response, upstream, parsed.stream === true, model, registry);
  }
  console.log(`model=${model} api=${route.api} status=${upstream.status} elapsed=${Date.now() - started}ms complete=${complete}`);
}
