import { timingSafeEqual } from 'node:crypto';
import { unlinkSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { codexCatalog } from '../codex/catalog.js';
import { atomicWrite } from '../fsx.js';
import { isRecord, list, record, text } from '../json.js';
import { BridgeSettings, loadSettings, parseListen } from '../settings.js';
import { apiError, parseMediaType, readRequest } from './http.js';
import { forwardRequest } from './passthrough.js';
import { handleResponses } from './responses.js';
import { handleUiApi, serveUiAsset } from './ui.js';

export class Bridge {
  private builtins: Set<string> | null = null;
  private shutdown: (() => void) | null = null;

  constructor(
    private readonly settingsPath: string,
    private readonly token: string
  ) {}

  setShutdown(shutdown: () => void): void {
    this.shutdown = shutdown;
  }

  invalidateModels(): void {
    this.builtins = null;
  }

  async isBuiltinModel(model: string): Promise<boolean> {
    if (this.builtins !== null && this.builtins.has(model)) return true;
    this.builtins = null;
    const catalog = await codexCatalog();
    this.builtins = new Set(list(catalog.models).map((entry) => text(record(entry).slug)));
    return this.builtins.has(model);
  }

  async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (!sameOrigin(request.headers.origin, request.headers.host)) {
      apiError(response, 403, 'browser requests are not allowed');
      return;
    }
    const url = new URL(request.url ?? '/', 'http://localhost');
    if ((request.method === 'GET' || request.method === 'HEAD') && serveUiAsset(url.pathname, response)) return;
    const given = request.headers['x-codex-bridge-token'];
    if (typeof given !== 'string' || !tokenMatches(given, this.token)) {
      apiError(response, 401, 'missing or invalid local bridge token; run sync');
      return;
    }
    if (url.pathname.startsWith('/ui/api/')) {
      await handleUiApi(this.settingsPath, request, response, url);
      return;
    }
    if (url.pathname === '/health' && request.method === 'GET') {
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify({ service: 'codex-bridge', config: this.settingsPath }));
      return;
    }
    if (url.pathname === '/stop' && request.method === 'POST') {
      response.statusCode = 202;
      response.end();
      if (this.shutdown !== null) setImmediate(this.shutdown);
      return;
    }
    if (url.pathname !== '/v1/responses' && url.pathname !== '/v1/responses/compact') {
      await this.unknownEndpoint(request, response, url);
      return;
    }
    await handleResponses({
      settingsPath: this.settingsPath,
      token: this.token,
      request,
      response,
      url,
      isBuiltinModel: (model) => this.isBuiltinModel(model),
      invalidateModels: () => this.invalidateModels()
    });
  }

  private async unknownEndpoint(request: IncomingMessage, response: ServerResponse, url: URL): Promise<void> {
    let settings: BridgeSettings;
    try {
      settings = loadSettings(this.settingsPath);
    } catch {
      apiError(response, 503, 'bridge config is invalid; run sync to see the validation error');
      return;
    }
    let data: Buffer;
    try {
      data = await readRequest(request, 32 << 20);
    } catch {
      apiError(response, 413, 'request exceeds 32 MiB or could not be read');
      return;
    }
    let model = url.searchParams.get('model') ?? '';
    const encoding = request.headers['content-encoding'];
    if (encoding === undefined || encoding === 'identity') {
      const { mediaType, parameters } = parseMediaType(request.headers['content-type'] ?? '');
      if (mediaType === 'multipart/form-data') {
        const value = multipartModel(data, parameters.boundary ?? '');
        if (value === undefined) {
          apiError(response, 400, 'invalid multipart body');
          return;
        }
        if (value !== null) model = value;
      } else {
        try {
          const parsed: unknown = JSON.parse(data.toString('utf8'));
          if (isRecord(parsed) && text(parsed.model) !== '') model = text(parsed.model);
        } catch {
          void 0;
        }
      }
    }
    let route = settings.models.find((entry) => entry.name === model) ?? null;
    if (route === null && model !== '') {
      for (const candidate of settings.models) {
        if (candidate.model !== model) continue;
        if (route !== null) {
          apiError(response, 400, 'model matches multiple providers; use a configured model name');
          return;
        }
        route = candidate;
      }
    }
    await forwardRequest({ request, response, route, body: data, invalidateModels: () => this.invalidateModels() });
  }
}

function sameOrigin(origin: string | undefined, host: string | undefined): boolean {
  if (origin === undefined) return true;
  if (host === undefined) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

function tokenMatches(given: string, expected: string): boolean {
  const left = Buffer.from(given);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

function multipartModel(data: Buffer, boundary: string): string | null | undefined {
  if (boundary === '') return undefined;
  const delimiter = Buffer.from(`--${boundary}`);
  let index = data.indexOf(delimiter);
  if (index < 0) return undefined;
  while (index >= 0) {
    let start = index + delimiter.length;
    if (data[start] === 45 && data[start + 1] === 45) break;
    start += 2;
    const headerEnd = data.indexOf('\r\n\r\n', start);
    if (headerEnd < 0) return undefined;
    const headers = data.subarray(start, headerEnd).toString('utf8');
    const next = data.indexOf(delimiter, headerEnd + 4);
    if (next < 0) return undefined;
    let partEnd = next;
    if (data[partEnd - 2] === 13 && data[partEnd - 1] === 10) partEnd -= 2;
    const disposition = /content-disposition:([^\r\n]*)/i.exec(headers);
    if (disposition !== null) {
      const value = disposition[1] ?? '';
      if (/name="model"/.test(value) && !/filename=/.test(value)) return data.subarray(headerEnd + 4, partEnd).toString('utf8');
    }
    index = next;
  }
  return null;
}

export interface BridgeServerHandle {
  readonly listen: string;
  readonly closed: Promise<void>;
  close(): Promise<void>;
}

export function startBridgeServer(settingsPath: string, settings: BridgeSettings, token: string): Promise<BridgeServerHandle> {
  return new Promise((resolve, reject) => {
    const { host, port } = parseListen(settings.listen);
    const bridge = new Bridge(settingsPath, token);
    const server = createServer((request, response) => {
      void bridge.handle(request, response).catch((error: unknown) => {
        apiError(response, 500, error instanceof Error ? error.message : 'internal bridge error');
      });
    });
    server.on('error', reject);
    server.listen(port, host, () => {
      try {
        atomicWrite(`${settingsPath}.running`, settings.listen);
      } catch (error) {
        server.close();
        reject(error);
        return;
      }
      let closing: Promise<void> | null = null;
      let markClosed: () => void = () => undefined;
      const closed = new Promise<void>((resolveClosed) => {
        markClosed = resolveClosed;
      });
      const close = (): Promise<void> => {
        if (closing !== null) return closing;
        closing = new Promise<void>((done) => {
          const force = setTimeout(() => server.closeAllConnections(), 10_000);
          force.unref();
          server.close(() => {
            clearTimeout(force);
            try {
              unlinkSync(`${settingsPath}.running`);
            } catch {
              void 0;
            }
            markClosed();
            done();
          });
          server.closeIdleConnections();
        });
        return closing;
      };
      bridge.setShutdown(() => {
        void close();
      });
      console.log(`codex-bridge listening on ${settings.listen}`);
      resolve({ listen: settings.listen, closed, close });
    });
  });
}

export async function serveBridge(settingsPath: string, settings: BridgeSettings, token: string): Promise<void> {
  const bridge = await startBridgeServer(settingsPath, settings, token);
  const stop = (): void => {
    void bridge.close();
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  await bridge.closed;
}
