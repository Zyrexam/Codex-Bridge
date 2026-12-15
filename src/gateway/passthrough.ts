import type { IncomingMessage, ServerResponse } from 'node:http';
import { ModelSettings, joinPath, modelKey } from '../settings.js';
import { apiError, forwardHeaders, relay } from './http.js';

export interface ForwardOptions {
  request: IncomingMessage;
  response: ServerResponse;
  route: ModelSettings | null;
  body: Buffer;
  invalidateModels: () => void;
}

export async function forwardRequest(options: ForwardOptions): Promise<void> {
  const { request, response, body, invalidateModels } = options;
  let route = options.route;
  if (route !== null && route.unknown_endpoints === 'openai') route = null;
  if (route === null && request.headers.authorization === undefined) {
    apiError(response, 401, 'run codex login to use subscription models');
    return;
  }
  const incoming = new URL(request.url ?? '/', 'http://localhost');
  const suffix = incoming.pathname.startsWith('/v1') ? incoming.pathname.slice(3) : incoming.pathname;
  const openaiBase = new URL(request.headers['chatgpt-account-id'] !== undefined ? 'https://chatgpt.com/backend-api/codex' : 'https://api.openai.com/v1');
  const openaiUrl = new URL(openaiBase);
  openaiUrl.pathname = joinPath(openaiBase.pathname, suffix);
  openaiUrl.search = incoming.search;
  const openaiHeaders = forwardHeaders(request.headers);

  let nativeUrl: URL | null = null;
  let nativeHeaders: Record<string, string> | null = null;
  if (route !== null) {
    const key = modelKey(route);
    const nativeBase = new URL(route.base_url);
    let nativePath = nativeBase.pathname;
    for (const ending of ['/chat/completions', '/responses']) {
      if (nativePath.endsWith(ending)) nativePath = nativePath.slice(0, -ending.length);
    }
    nativeUrl = new URL(nativeBase);
    nativeUrl.pathname = joinPath(nativePath, suffix);
    nativeUrl.search = incoming.search;
    nativeHeaders = {};
    for (const name of ['Content-Type', 'Content-Encoding', 'Accept', 'Accept-Encoding', 'User-Agent', 'Range', 'Idempotency-Key']) {
      const value = request.headers[name.toLowerCase()];
      if (value !== undefined) nativeHeaders[name] = Array.isArray(value) ? value.join(', ') : value;
    }
    if (key !== '') nativeHeaders.Authorization = `Bearer ${key}`;
  }

  const method = request.method ?? 'GET';
  const hasBody = method !== 'GET' && method !== 'HEAD' && body.length > 0;
  const abort = new AbortController();
  response.once('close', () => {
    if (!response.writableEnded) abort.abort();
  });
  const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(15 * 60_000)]);
  const send = (url: URL, headers: Record<string, string>): Promise<Response> =>
    fetch(url, { method, headers, body: hasBody ? body : undefined, redirect: 'manual', signal });

  let first: Response | null = null;
  try {
    first = await send(nativeUrl ?? openaiUrl, nativeHeaders ?? openaiHeaders);
  } catch {
    first = null;
  }
  if (
    route !== null &&
    route.unknown_endpoints === 'auto' &&
    nativeUrl !== null &&
    nativeHeaders?.Authorization !== undefined &&
    openaiUrl.toString() !== nativeUrl.toString() &&
    (first === null || first.status !== 200)
  ) {
    try {
      const second = await send(openaiUrl, openaiHeaders);
      if (second.status === 200) {
        if (first?.body) await first.body.cancel();
        await relay(response, second);
        return;
      }
      if (second.body) await second.body.cancel();
    } catch {
      void 0;
    }
  }
  if (first === null) {
    invalidateModels();
    apiError(response, 502, 'upstream connection failed');
    return;
  }
  if (first.status >= 300) invalidateModels();
  await relay(response, first);
}
