import assert from 'node:assert/strict';
import test from 'node:test';
import { findProvider, PROVIDER_PRESETS } from '../src/providers.js';
import { cleanBaseUrl } from '../src/settings.js';

test('every provider preset is well formed', () => {
  const ids = new Set<string>();
  for (const preset of PROVIDER_PRESETS) {
    assert.equal(ids.has(preset.id), false, `duplicate provider id ${preset.id}`);
    ids.add(preset.id);
    assert.doesNotThrow(() => cleanBaseUrl(preset.base_url));
    assert.ok(preset.api === 'chat' || preset.api === 'responses');
    assert.ok(preset.category === 'gateway' || preset.category === 'lab' || preset.category === 'local');
    if (preset.local === true) {
      assert.equal(preset.category, 'local');
      assert.equal(preset.requiresKey, false);
    }
    assert.match(preset.modelsUrl({ baseUrl: preset.base_url, apiKey: '' }), /\/models$/);
    assert.equal(preset.headers({ baseUrl: preset.base_url, apiKey: '' }).Authorization, undefined);
    if (preset.requiresKey) {
      assert.equal(preset.headers({ baseUrl: preset.base_url, apiKey: 'k' }).Authorization, 'Bearer k');
    } else {
      assert.equal(preset.headers({ baseUrl: preset.base_url, apiKey: 'k' }).Authorization, undefined);
    }
  }
  assert.ok(ids.has('openrouter'));
  assert.ok(ids.has('openai'));
  assert.ok(ids.has('moonshot'));
  assert.ok(ids.has('zhipu'));
  assert.ok(ids.has('huggingface'));
  assert.ok(ids.has('ollama'));
  assert.ok(ids.has('vllm'));
});

test('openrouter identifies the app in its headers', () => {
  const provider = findProvider('openrouter');
  assert.ok(provider);
  const headers = provider.headers({ baseUrl: provider.base_url, apiKey: 'k' });
  assert.equal(headers['X-Title'], 'codex-bridge');
  assert.equal(headers.Authorization, 'Bearer k');
});
