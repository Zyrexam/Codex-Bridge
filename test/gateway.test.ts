import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { storedApiKey } from '../src/credentials.js';
import { Bridge } from '../src/gateway/server.js';
import { record } from '../src/json.js';

const TOKEN = 'a'.repeat(64);
process.env.CODEX_BRIDGE_AUTH_FILE = join(mkdtempSync(join(tmpdir(), 'codex-bridge-auth-')), 'auth.json');

function listen(server: Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (address === null || typeof address === 'string') reject(new Error('no port assigned'));
      else resolve(address.port);
    });
  });
}

function close(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
}

function settingsFile(upstreamPort: number): string {
  const path = join(mkdtempSync(join(tmpdir(), 'codex-bridge-gateway-')), 'config.yaml');
  writeFileSync(
    path,
    `listen: 127.0.0.1:8787
models:
  - name: test-chat
    model: upstream-model
    base_url: http://127.0.0.1:${upstreamPort}/v1
    api: chat
`
  );
  return path;
}

async function startBridge(upstreamPort: number): Promise<{ server: Server; url: string; settingsPath: string }> {
  const settingsPath = settingsFile(upstreamPort);
  const bridge = new Bridge(settingsPath, TOKEN);
  const server = createServer((request, response) => {
    void bridge.handle(request, response).catch(() => {
      response.statusCode = 500;
      response.end('bridge error');
    });
  });
  const port = await listen(server);
  return { server, url: `http://127.0.0.1:${port}`, settingsPath };
}

function chatUpstream(): Server {
  return createServer((_request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    response.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: 'Hello' } }] })}\n\n`);
    response.write(
      `data: ${JSON.stringify({
        choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
        usage: { prompt_tokens: 4, completion_tokens: 1, total_tokens: 5 }
      })}\n\n`
    );
    response.end('data: [DONE]\n\n');
  });
}

test('streams a translated Chat Completions response as Responses events', async () => {
  const upstream = chatUpstream();
  const upstreamPort = await listen(upstream);
  const bridge = await startBridge(upstreamPort);
  try {
    const response = await fetch(`${bridge.url}/v1/responses`, {
      method: 'POST',
      headers: { 'X-Codex-Bridge-Token': TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'test-chat', stream: true, input: 'hi' })
    });
    assert.equal(response.status, 200);
    const body = await response.text();
    assert.match(body, /response\.created/);
    assert.match(body, /response\.output_text\.delta/);
    assert.match(body, /"delta":"Hello"/);
    assert.match(body, /response\.completed/);
  } finally {
    await close(bridge.server);
    await close(upstream);
  }
});

test('returns a non-streaming Responses object', async () => {
  const upstream = chatUpstream();
  const upstreamPort = await listen(upstream);
  const bridge = await startBridge(upstreamPort);
  try {
    const response = await fetch(`${bridge.url}/v1/responses`, {
      method: 'POST',
      headers: { 'X-Codex-Bridge-Token': TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'test-chat', input: 'hi' })
    });
    assert.equal(response.status, 200);
    const payload: unknown = await response.json();
    const output = (record(payload).output as unknown[])[0];
    const content = (record(output).content as unknown[])[0];
    assert.equal(record(payload).status, 'completed');
    assert.equal(record(content).text, 'Hello');
  } finally {
    await close(bridge.server);
    await close(upstream);
  }
});

test('rejects a missing token on every proxy endpoint', async () => {
  const upstream = chatUpstream();
  const upstreamPort = await listen(upstream);
  const bridge = await startBridge(upstreamPort);
  try {
    const response = await fetch(`${bridge.url}/v1/responses`, { method: 'POST', body: '{}' });
    assert.equal(response.status, 401);
  } finally {
    await close(bridge.server);
    await close(upstream);
  }
});

test('serves the UI and rejects cross-origin browser requests', async () => {
  const upstream = chatUpstream();
  const upstreamPort = await listen(upstream);
  const bridge = await startBridge(upstreamPort);
  try {
    const page = await fetch(`${bridge.url}/ui`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /codex-bridge/);

    const blocked = await fetch(`${bridge.url}/ui/api/state`, {
      headers: { 'X-Codex-Bridge-Token': TOKEN, Origin: 'https://evil.example' }
    });
    assert.equal(blocked.status, 403);

    const allowed = await fetch(`${bridge.url}/ui/api/state`, {
      headers: { 'X-Codex-Bridge-Token': TOKEN, Origin: bridge.url }
    });
    assert.equal(allowed.status, 200);
    const state = record(await allowed.json());
    assert.ok(Array.isArray(state.presets));
    assert.ok((state.presets as unknown[]).length > 0);
  } finally {
    await close(bridge.server);
    await close(upstream);
  }
});

test('discovers models, saves keys, and edits configuration through the UI API', async () => {
  const upstream = createServer((request, response) => {
    response.writeHead(200, { 'Content-Type': 'application/json' });
    const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
    if (request.method === 'GET' && pathname === '/v1/models') {
      response.end(JSON.stringify({ data: [{ id: 'alpha', context_length: 131072 }, { id: 'beta' }] }));
      return;
    }
    response.end(JSON.stringify({ ok: true }));
  });
  const upstreamPort = await listen(upstream);
  const bridge = await startBridge(upstreamPort);
  const baseUrl = `http://127.0.0.1:${upstreamPort}/v1`;
  const headers = { 'X-Codex-Bridge-Token': TOKEN, 'Content-Type': 'application/json' };
  try {
    const discover = await fetch(`${bridge.url}/ui/api/models/discover`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ base_url: baseUrl, api_key: 'provider-key' })
    });
    assert.deepEqual((await discover.json()) as unknown, { models: [{ id: 'alpha', context_window: 131072 }, { id: 'beta' }] });

    const add = await fetch(`${bridge.url}/ui/api/models`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ base_url: baseUrl, api_key: 'provider-key', api: 'chat', models: [{ id: 'alpha', context_window: 131072 }, 'beta'] })
    });
    assert.deepEqual((await add.json()) as unknown, { ok: true, added: 2 });
    assert.match(readFileSync(bridge.settingsPath, 'utf8'), /alpha/);
    assert.match(readFileSync(bridge.settingsPath, 'utf8'), /context_window: 131072/);
    assert.equal(storedApiKey(baseUrl), 'provider-key');

    const passthrough = await fetch(`${bridge.url}/v1/models?model=test-chat`, {
      headers: { 'X-Codex-Bridge-Token': TOKEN }
    });
    assert.equal(passthrough.status, 200);
    assert.deepEqual((await passthrough.json()) as unknown, { data: [{ id: 'alpha', context_length: 131072 }, { id: 'beta' }] });

    const edit = await fetch(`${bridge.url}/ui/api/models?name=alpha`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({
        name: 'alpha-renamed',
        model: 'alpha',
        base_url: baseUrl,
        api: 'responses',
        context_window: 65536,
        vision: true,
        reasoning_efforts: ['low', 'high'],
        drop_params: ['temperature'],
        params: { temperature: 0.1 }
      })
    });
    assert.deepEqual((await edit.json()) as unknown, { ok: true });
    const edited = readFileSync(bridge.settingsPath, 'utf8');
    assert.match(edited, /name: alpha-renamed/);
    assert.match(edited, /vision: true/);
    assert.match(edited, /reasoning_efforts:/);
    assert.match(edited, /temperature: 0.1/);

    const listen = await fetch(`${bridge.url}/ui/api/listen`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ listen: '127.0.0.1:9999' })
    });
    assert.deepEqual((await listen.json()) as unknown, { ok: true });
    assert.match(readFileSync(bridge.settingsPath, 'utf8'), /listen: 127\.0\.0\.1:9999/);

    const invalidListen = await fetch(`${bridge.url}/ui/api/listen`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ listen: '0.0.0.0:9999' })
    });
    assert.equal(invalidListen.status, 400);

    const remove = await fetch(`${bridge.url}/ui/api/models?name=alpha-renamed`, { method: 'DELETE', headers });
    assert.deepEqual((await remove.json()) as unknown, { ok: true });
    assert.doesNotMatch(readFileSync(bridge.settingsPath, 'utf8'), /alpha-renamed/);

    const forget = await fetch(`${bridge.url}/ui/api/credentials?base_url=${encodeURIComponent(baseUrl)}`, {
      method: 'DELETE',
      headers
    });
    assert.deepEqual((await forget.json()) as unknown, { ok: true });
    assert.equal(storedApiKey(baseUrl), '');
  } finally {
    await close(bridge.server);
    await close(upstream);
  }
});
