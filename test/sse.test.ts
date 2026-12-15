import assert from 'node:assert/strict';
import test from 'node:test';
import { readSSE } from '../src/gateway/sse.js';

function stream(chunks: string[]): AsyncIterable<Uint8Array> {
  return {
    async *[Symbol.asyncIterator]() {
      for (const chunk of chunks) yield Buffer.from(chunk);
    }
  };
}

test('reassembles fragmented events', async () => {
  const events: string[] = [];
  await readSSE(stream(['data: {"a"', ':1}\n\n', 'data: second\n', '\n']), (data) => {
    events.push(Buffer.from(data).toString());
  });
  assert.deepEqual(events, ['{"a":1}', 'second']);
});

test('dispatches a final event without a trailing newline', async () => {
  const events: string[] = [];
  await readSSE(stream(['data: last']), (data) => {
    events.push(Buffer.from(data).toString());
  });
  assert.deepEqual(events, ['last']);
});

test('joins multi-line data fields', async () => {
  const events: string[] = [];
  await readSSE(stream(['data: one\ndata: two\n\n']), (data) => {
    events.push(Buffer.from(data).toString());
  });
  assert.deepEqual(events, ['one\ntwo']);
});
