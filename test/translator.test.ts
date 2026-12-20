import assert from 'node:assert/strict';
import test from 'node:test';
import { toolAlias, translateRequest } from '../src/gateway/translator.js';
import { record } from '../src/json.js';

test('translates a text conversation', () => {
  const { upstream } = translateRequest({
    model: 'm',
    instructions: 'be brief',
    input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'hello' }] }]
  });
  assert.equal(upstream.stream, true);
  assert.deepEqual(upstream.messages, [
    { role: 'system', content: 'be brief' },
    { role: 'user', content: 'hello' }
  ]);
});

test('omits reasoning effort when Codex disables reasoning', () => {
  const disabled = translateRequest({ model: 'm', input: [], reasoning: { effort: 'none' } });
  assert.equal('reasoning_effort' in disabled.upstream, false);
  const enabled = translateRequest({ model: 'm', input: [], reasoning: { effort: 'high' } });
  assert.equal(enabled.upstream.reasoning_effort, 'high');
});

test('maps tools and keeps aliases stable', () => {
  const { registry, upstream } = translateRequest({
    model: 'm',
    input: [],
    tools: [{ type: 'function', name: 'read_file', description: 'read a file', parameters: { type: 'object' } }]
  });
  assert.equal(toolAlias('', 'read_file'), 'read_file');
  assert.equal(registry.get('read_file')?.name, 'read_file');
  assert.notEqual(toolAlias('one', 'read_file'), toolAlias('two', 'read_file'));
  assert.equal((upstream.tools as unknown[]).length, 1);
});

test('replays tool calls and their outputs', () => {
  const { upstream } = translateRequest({
    model: 'm',
    input: [
      { type: 'message', role: 'user', content: 'go' },
      { type: 'function_call', call_id: 'call_1', name: 'shell', arguments: '{"cmd":"ls"}' },
      { type: 'function_call_output', call_id: 'call_1', output: 'file.txt' }
    ]
  });
  assert.ok(Array.isArray(upstream.messages));
  const call = record(upstream.messages[1]);
  assert.equal(call.role, 'assistant');
  const result = record(upstream.messages[2]);
  assert.equal(result.role, 'tool');
  assert.equal(result.tool_call_id, 'call_1');
});

test('rejects history it cannot represent', () => {
  assert.throws(() => translateRequest({ model: 'm', previous_response_id: 'resp_1', input: [] }), /previous_response_id/);
  assert.throws(() => translateRequest({ model: 'm', input: [{ type: 'function_call_output', call_id: 'x', output: 'y' }] }), /no preceding call/);
  assert.throws(
    () => translateRequest({ model: 'm', input: [], tools: [{ type: 'function', name: 'a', parameters: {} }, { type: 'function', name: 'a', parameters: {} }] }),
    /duplicate tool identity/
  );
});

test('drops hosted web search and tells the model', () => {
  const { registry, upstream } = translateRequest({ model: 'm', input: [], tools: [{ type: 'web_search' }] });
  assert.equal(registry.size, 0);
  assert.equal((upstream.messages as unknown[]).length, 1);
  assert.match(record((upstream.messages as unknown[])[0]).content as string, /Hosted web search is unavailable/);
});
