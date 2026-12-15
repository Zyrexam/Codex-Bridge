import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http';
import { errorMessage } from '../errors.js';

export { errorMessage };

const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade'
]);

const BLOCKED_REQUEST_HEADERS = new Set(['host', 'x-codex-bridge-token', 'cookie', 'content-length', ...HOP_BY_HOP]);

export function apiError(response: ServerResponse, status: number, message: string): void {
  if (response.headersSent) {
    response.end();
    return;
  }
  response.statusCode = status;
  response.setHeader('Content-Type', 'application/json');
  response.end(JSON.stringify({ error: { message, type: 'bridge_error', code: status } }));
}

export async function readRequest(request: IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    size += buffer.length;
    if (size > limit) throw new Error('request exceeds limit');
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

export async function readWebBody(body: ReadableStream<Uint8Array> | null, limit: number, truncate = false): Promise<Buffer> {
  if (body === null) return Buffer.alloc(0);
  const reader = body.getReader();
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value === undefined) continue;
      size += value.length;
      if (size > limit) {
        if (!truncate) throw new Error('response exceeds limit');
        await reader.cancel();
        break;
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks);
}

export async function relay(response: ServerResponse, upstream: Response): Promise<boolean> {
  response.statusCode = upstream.status;
  upstream.headers.forEach((value, name) => {
    if (name === 'content-encoding' || name === 'content-length' || HOP_BY_HOP.has(name)) return;
    response.setHeader(name, value);
  });
  const cookies = upstream.headers.getSetCookie();
  if (cookies.length > 0) response.setHeader('set-cookie', cookies);
  if (upstream.body === null) {
    response.end();
    return true;
  }
  const reader = upstream.body.getReader();
  try {
    for (;;) {
      const result = await reader.read();
      if (result.done) break;
      if (!response.write(result.value)) await new Promise<void>((resolve) => response.once('drain', resolve));
    }
    response.end();
    return true;
  } catch {
    response.destroy();
    return false;
  }
}

export function parseMediaType(value: string): { mediaType: string; parameters: Record<string, string> } {
  const [rawType, ...rawParameters] = value.split(';');
  const parameters: Record<string, string> = {};
  for (const raw of rawParameters) {
    const separator = raw.indexOf('=');
    if (separator < 0) continue;
    const key = raw.slice(0, separator).trim().toLowerCase();
    let parameter = raw.slice(separator + 1).trim();
    if (parameter.startsWith('"') && parameter.endsWith('"')) parameter = parameter.slice(1, -1);
    parameters[key] = parameter;
  }
  return { mediaType: (rawType ?? '').trim().toLowerCase(), parameters };
}

export function forwardHeaders(headers: IncomingHttpHeaders): Record<string, string> {
  const forwarded: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined || BLOCKED_REQUEST_HEADERS.has(name)) continue;
    forwarded[name] = Array.isArray(value) ? value.join(', ') : value;
  }
  return forwarded;
}
