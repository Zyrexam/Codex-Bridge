import { randomBytes } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import { JsonRecord, isRecord, list, merge, record, text } from '../json.js';
import { apiError, errorMessage, readWebBody } from './http.js';
import { readSSE } from './sse.js';
import { ToolRegistry } from './translator.js';

const MAX_RESPONSE_BYTES = 32 << 20;

function newIdentifier(prefix: string): string {
  return `${prefix}bridge_${randomBytes(16).toString('hex')}`;
}

interface CallDelta {
  id: string;
  name: string;
  arguments: string;
}

class StreamEncoder {
  private readonly response: JsonRecord;
  private readonly output: unknown[] = [];
  private readonly calls = new Map<number, CallDelta>();
  private message: JsonRecord | null = null;
  private reasoning: JsonRecord | null = null;
  private messageIndex = 0;
  private reasoningIndex = 0;
  private text = '';
  private thought = '';
  private finish = '';
  private size = 0;
  private sequence = 0;

  constructor(
    private readonly target: ServerResponse,
    private readonly streaming: boolean,
    model: string,
    private readonly registry: ToolRegistry
  ) {
    this.response = {
      id: newIdentifier('resp_'),
      object: 'response',
      created_at: Math.floor(Date.now() / 1000),
      model,
      status: 'in_progress',
      output: [],
      error: null,
      incomplete_details: null
    };
  }

  private event(kind: string, fields: JsonRecord): void {
    if (!this.streaming) return;
    fields.type = kind;
    fields.sequence_number = this.sequence;
    this.sequence += 1;
    this.target.write(`event: ${kind}\ndata: ${JSON.stringify(fields)}\n\n`);
  }

  start(): void {
    if (this.streaming) {
      this.target.setHeader('Content-Type', 'text/event-stream');
      this.target.setHeader('Cache-Control', 'no-cache');
      this.target.flushHeaders();
    }
    this.event('response.created', { response: this.response });
    this.event('response.in_progress', { response: this.response });
  }

  private addItem(item: JsonRecord): number {
    const index = this.output.length;
    this.output.push(item);
    this.event('response.output_item.added', { output_index: index, item });
    return index;
  }

  private textDelta(delta: string, reasoning: boolean): void {
    if (delta === '') return;
    this.size += Buffer.byteLength(delta);
    if (this.size > MAX_RESPONSE_BYTES) throw new Error('upstream response exceeds 32 MiB');
    if (reasoning) {
      if (this.reasoning === null) {
        this.reasoning = { type: 'reasoning', id: newIdentifier('rs_'), summary: [] };
        this.reasoningIndex = this.addItem(this.reasoning);
        this.event('response.reasoning_summary_part.added', {
          item_id: this.reasoning.id,
          output_index: this.reasoningIndex,
          summary_index: 0,
          part: { type: 'summary_text', text: '' }
        });
      }
      this.thought += delta;
      this.event('response.reasoning_summary_text.delta', {
        item_id: this.reasoning.id,
        output_index: this.reasoningIndex,
        summary_index: 0,
        delta
      });
      return;
    }
    if (this.message === null) {
      this.message = { type: 'message', id: newIdentifier('msg_'), role: 'assistant', status: 'in_progress', content: [] };
      this.messageIndex = this.addItem(this.message);
      this.event('response.content_part.added', {
        item_id: this.message.id,
        output_index: this.messageIndex,
        content_index: 0,
        part: { type: 'output_text', text: '', annotations: [] }
      });
    }
    this.text += delta;
    this.event('response.output_text.delta', {
      item_id: this.message.id,
      output_index: this.messageIndex,
      content_index: 0,
      delta
    });
  }

  chunk(chunk: JsonRecord): void {
    if (chunk.error !== undefined && chunk.error !== null) throw new Error('upstream stream returned an error');
    if (isRecord(chunk.usage)) this.response.usage = responsesUsage(chunk.usage);
    for (const raw of list(chunk.choices)) {
      const choice = record(raw);
      const choiceIndex = choice.index === undefined ? 0 : Number(choice.index);
      if (choiceIndex !== 0) continue;
      const delta = isRecord(choice.delta) ? choice.delta : record(choice.message);
      let thought = text(delta.reasoning_content);
      if (thought === '') thought = text(delta.reasoning);
      this.textDelta(thought, true);
      this.textDelta(text(delta.content), false);
      const refusal = text(delta.refusal);
      if (refusal !== '') this.textDelta(refusal, false);
      for (const [position, rawCall] of list(delta.tool_calls).entries()) {
        const call = record(rawCall);
        const index = 'index' in call ? Number(call.index) : position;
        if (!Number.isInteger(index) || index < 0 || index > 1024) throw new Error('invalid tool call index');
        let accumulator = this.calls.get(index);
        if (accumulator === undefined) {
          accumulator = { id: '', name: '', arguments: '' };
          this.calls.set(index, accumulator);
        }
        const id = text(call.id);
        if (id !== '') {
          if (accumulator.id !== '' && accumulator.id !== id) throw new Error('upstream changed a tool call ID');
          accumulator.id = id;
        }
        const fn = record(call.function);
        accumulator.name += text(fn.name);
        accumulator.arguments += text(fn.arguments);
        this.size += Buffer.byteLength(text(fn.arguments)) + Buffer.byteLength(text(fn.name)) + Buffer.byteLength(text(call.id));
        if (this.size > MAX_RESPONSE_BYTES) throw new Error('upstream response exceeds 32 MiB');
      }
      const finish = text(choice.finish_reason);
      if (finish !== '') this.finish = finish;
    }
  }

  complete(): void {
    if (this.finish === '') throw new Error('upstream stream ended without a finish reason');
    let status = 'completed';
    switch (this.finish) {
      case 'stop':
      case 'tool_calls':
      case 'function_call':
        break;
      case 'length':
        status = 'incomplete';
        this.response.incomplete_details = { reason: 'max_output_tokens' };
        break;
      case 'content_filter':
        status = 'incomplete';
        this.response.incomplete_details = { reason: 'content_filter' };
        break;
      default:
        throw new Error(`unknown upstream finish reason ${JSON.stringify(this.finish)}`);
    }
    if (status !== 'completed' && this.calls.size > 0) throw new Error(`upstream truncated tool arguments (${this.finish})`);
    const indices = [...this.calls.keys()].sort((left, right) => left - right);
    const calls: JsonRecord[] = [];
    for (const index of indices) {
      const call = this.calls.get(index);
      if (call === undefined) continue;
      const identity = this.registry.get(call.name);
      if (identity === undefined) throw new Error(`upstream called unknown tool ${JSON.stringify(call.name)}`);
      try {
        JSON.parse(call.arguments);
      } catch {
        throw new Error(`upstream returned invalid JSON arguments for ${identity.name}`);
      }
      const item: JsonRecord = {
        type: 'function_call',
        id: newIdentifier('fc_'),
        call_id: call.id === '' ? newIdentifier('call_') : call.id,
        name: identity.name,
        arguments: call.arguments,
        status: 'completed'
      };
      if (identity.namespace !== '') item.namespace = identity.namespace;
      if (identity.custom) {
        const parsed: unknown = JSON.parse(call.arguments);
        const input = isRecord(parsed) ? parsed.input : undefined;
        if (typeof input !== 'string') throw new Error(`custom tool ${identity.name} requires a string input`);
        item.type = 'custom_tool_call';
        item.input = input;
        delete item.arguments;
      }
      calls.push(item);
    }
    if (this.reasoning !== null) {
      const part = { type: 'summary_text', text: this.thought };
      this.reasoning.summary = [part];
      for (const kind of ['response.reasoning_summary_text.done', 'response.reasoning_summary_part.done']) {
        this.event(kind, {
          item_id: this.reasoning.id,
          output_index: this.reasoningIndex,
          summary_index: 0,
          text: this.thought,
          part
        });
      }
      this.event('response.output_item.done', { output_index: this.reasoningIndex, item: this.reasoning });
    }
    if (this.message !== null) {
      const part = { type: 'output_text', text: this.text, annotations: [] };
      this.message.content = [part];
      this.message.status = status;
      this.event('response.output_text.done', {
        item_id: this.message.id,
        output_index: this.messageIndex,
        content_index: 0,
        text: this.text
      });
      this.event('response.content_part.done', {
        item_id: this.message.id,
        output_index: this.messageIndex,
        content_index: 0,
        part
      });
      this.event('response.output_item.done', { output_index: this.messageIndex, item: this.message });
    }
    for (const item of calls) {
      const done: JsonRecord = structuredClone(item);
      item.status = 'in_progress';
      const custom = item.type === 'custom_tool_call';
      const field = custom ? 'input' : 'arguments';
      const kind = custom ? 'custom_tool_call_input' : 'function_call_arguments';
      item[field] = '';
      const index = this.addItem(item);
      this.event(`response.${kind}.delta`, { item_id: item.id, output_index: index, delta: done[field] });
      this.event(`response.${kind}.done`, { item_id: item.id, output_index: index, [field]: done[field] });
      this.output[index] = done;
      this.event('response.output_item.done', { output_index: index, item: done });
    }
    this.response.status = status;
    this.response.output = this.output;
    if (this.streaming) {
      this.event(`response.${status}`, { response: this.response });
      this.target.end();
      return;
    }
    this.target.setHeader('Content-Type', 'application/json');
    this.target.end(JSON.stringify(this.response));
  }

  fail(error: unknown): void {
    const message = errorMessage(error);
    this.response.status = 'failed';
    this.response.error = { code: 'upstream_error', message };
    this.response.output = this.output;
    if (this.streaming) {
      this.event('response.failed', { response: this.response });
      this.target.end();
      return;
    }
    apiError(this.target, 502, message);
  }
}

function responsesUsage(usage: JsonRecord): JsonRecord {
  const inputDetails: JsonRecord = {};
  const outputDetails: JsonRecord = {};
  merge(inputDetails, record(usage.prompt_tokens_details));
  merge(outputDetails, record(usage.completion_tokens_details));
  if (inputDetails.cached_tokens === undefined || inputDetails.cached_tokens === null) {
    inputDetails.cached_tokens = Number(usage.prompt_cache_hit_tokens ?? 0);
  }
  if (outputDetails.reasoning_tokens === undefined || outputDetails.reasoning_tokens === null) outputDetails.reasoning_tokens = 0;
  return {
    input_tokens: usage.prompt_tokens,
    output_tokens: usage.completion_tokens,
    total_tokens: usage.total_tokens,
    input_tokens_details: inputDetails,
    output_tokens_details: outputDetails
  };
}

export async function translateResponse(
  target: ServerResponse,
  upstream: Response,
  streaming: boolean,
  model: string,
  registry: ToolRegistry
): Promise<boolean> {
  const encoder = new StreamEncoder(target, streaming, model, registry);
  try {
    encoder.start();
  } catch {
    return false;
  }
  const done = new Error('done');
  try {
    const contentType = upstream.headers.get('content-type') ?? '';
    if (contentType.includes('text/event-stream') && upstream.body !== null) {
      try {
        await readSSE(upstream.body, (data) => {
          const payload = Buffer.from(data).toString('utf8');
          if (payload === '[DONE]') throw done;
          let chunk: unknown;
          try {
            chunk = JSON.parse(payload);
          } catch (error) {
            throw new Error(`invalid upstream SSE JSON: ${errorMessage(error)}`);
          }
          encoder.chunk(record(chunk));
        });
      } catch (error) {
        if (error !== done) throw error;
      }
    } else {
      const body = await readWebBody(upstream.body, MAX_RESPONSE_BYTES);
      encoder.chunk(record(JSON.parse(body.toString('utf8'))));
    }
    encoder.complete();
    return true;
  } catch (error) {
    encoder.fail(error);
    return false;
  }
}
