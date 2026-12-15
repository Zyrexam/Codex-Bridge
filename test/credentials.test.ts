import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { knownProviderUrls, removeApiKey, saveApiKey, storedApiKey } from '../src/credentials.js';

test('stores, reads, and removes provider keys', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'codex-bridge-auth-')), 'auth.json');
  saveApiKey('https://provider.example/v1/', 'secret-one', path);
  saveApiKey('https://other.example/v1', 'secret-two', path);
  assert.equal(storedApiKey('https://provider.example/v1', path), 'secret-one');
  assert.equal(storedApiKey('https://provider.example/v1///', path), 'secret-one');
  assert.deepEqual(knownProviderUrls(path), ['https://other.example/v1', 'https://provider.example/v1']);
  removeApiKey('https://provider.example/v1', path);
  assert.equal(storedApiKey('https://provider.example/v1', path), '');
});
