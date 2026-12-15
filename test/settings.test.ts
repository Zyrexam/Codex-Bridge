import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { endpointURL, loadSettings, parseListen, providerRoot } from '../src/settings.js';

function configFile(contents: string): string {
  const path = join(mkdtempSync(join(tmpdir(), 'codex-bridge-settings-')), 'config.yaml');
  writeFileSync(path, contents);
  return path;
}

test('fills defaults for a minimal model', () => {
  const settings = loadSettings(
    configFile(`
models:
  - name: demo
    base_url: https://provider.example/v1
    api: chat
`)
  );
  assert.equal(settings.listen, '127.0.0.1:8787');
  assert.equal(settings.models[0]?.model, 'demo');
  assert.equal(settings.models[0]?.unknown_endpoints, 'auto');
  assert.equal(settings.models[0]?.context_window, 32768);
});

test('accepts only loopback listeners', () => {
  assert.deepEqual(parseListen('127.0.0.1:8787'), { host: '127.0.0.1', port: 8787 });
  assert.deepEqual(parseListen('[::1]:9090'), { host: '::1', port: 9090 });
  assert.throws(() => parseListen('0.0.0.0:8787'), /loopback/);
  assert.throws(() => parseListen('127.0.0.1:0'), /loopback/);
  assert.throws(() => parseListen('example.com:8787'), /loopback/);
});

test('rejects unknown fields and duplicate names', () => {
  assert.throws(() => loadSettings(configFile('nope: true\n')), /unknown setting/);
  assert.throws(
    () =>
      loadSettings(
        configFile(`
models:
  - name: same
    base_url: https://a.example/v1
    api: chat
  - name: same
    base_url: https://b.example/v1
    api: chat
`)
      ),
    /model names/
  );
});

test('rejects reserved params and invalid apis', () => {
  assert.throws(
    () =>
      loadSettings(
        configFile(`
models:
  - name: demo
    base_url: https://provider.example/v1
    api: completions
`)
      ),
    /api must be chat or responses/
  );
  assert.throws(
    () =>
      loadSettings(
        configFile(`
models:
  - name: demo
    base_url: https://provider.example/v1
    api: chat
    params:
      stream: true
`)
      ),
    /controlled by the bridge/
  );
});

test('joins endpoint paths consistently', () => {
  assert.equal(endpointURL('https://x.example/v1', '/chat/completions'), 'https://x.example/v1/chat/completions');
  assert.equal(endpointURL('https://x.example/v1/chat/completions', '/chat/completions'), 'https://x.example/v1/chat/completions');
  assert.equal(endpointURL('https://x.example/v1/responses', '/responses/compact'), 'https://x.example/v1/responses/compact');
  assert.equal(providerRoot('https://x.example/v1/chat/completions'), 'https://x.example/v1');
  assert.equal(providerRoot('https://x.example/v1/responses'), 'https://x.example/v1');
});
