import { createConnection } from 'node:net';
import { isDeepStrictEqual } from 'node:util';
import WebSocket from 'ws';
import { errorMessage } from '../errors.js';
import { JsonRecord, integer, isRecord, record, text } from '../json.js';
import { BridgeSettings } from '../settings.js';
import { VERSION } from '../version.js';
import { runCodex } from './catalog.js';
import { codexConfigStatus } from './configuration.js';

export async function codexSyncStatus(settingsPath: string, settings: BridgeSettings): Promise<string> {
  const reason = await codexConfigStatus(settingsPath, settings);
  if (reason !== '') return reason;
  const socketPath = await codexDaemonSocket();
  let models: JsonRecord[];
  try {
    models = await codexModels(socketPath);
  } catch (error) {
    throw new Error(`could not read the running Codex model list: ${errorMessage(error)}`);
  }
  return compareCodexModels(models, settings);
}

async function codexDaemonSocket(): Promise<string> {
  let daemon: JsonRecord;
  try {
    const result = await runCodex(['app-server', 'daemon', 'version']);
    const parsed: unknown = JSON.parse(result.stdout);
    if (!isRecord(parsed)) throw new Error('invalid daemon response');
    daemon = parsed;
  } catch {
    throw new Error('could not inspect the Codex server');
  }
  if (daemon.status === 'notRunning') throw new Error('the Codex server is not running');
  if (daemon.status !== 'running' || text(daemon.socketPath) === '') throw new Error('Codex did not report a running server socket');
  return text(daemon.socketPath);
}

async function codexModels(socketPath: string): Promise<JsonRecord[]> {
  const socket = new WebSocket('ws://localhost/', {
    maxPayload: 4 << 20,
    createConnection: () => createConnection(socketPath)
  });
  const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  let nextId = 0;
  const rejectPending = (message: string): void => {
    for (const entry of pending.values()) entry.reject(new Error(message));
    pending.clear();
  };
  socket.on('error', () => rejectPending('Codex server connection failed'));
  socket.on('close', () => rejectPending('Codex server connection closed'));
  socket.on('message', (data) => {
    let message: JsonRecord;
    try {
      const parsed: unknown = JSON.parse(data.toString());
      if (!isRecord(parsed)) return;
      message = parsed;
    } catch {
      return;
    }
    if (typeof message.id !== 'number') return;
    const entry = pending.get(message.id);
    if (entry === undefined) return;
    pending.delete(message.id);
    if (isRecord(message.error)) entry.reject(new Error(`Codex rejected request (code ${integer(message.error.code)})`));
    else if (message.result === undefined || message.result === null) entry.reject(new Error('Codex returned no result'));
    else entry.resolve(message.result);
  });
  const deadline = setTimeout(() => {
    rejectPending('Codex server check timed out');
    socket.terminate();
  }, 10_000);
  try {
    await new Promise<void>((resolve, reject) => {
      socket.once('open', resolve);
      socket.once('error', reject);
    });
    const request = (method: string, params: JsonRecord): Promise<unknown> => {
      const id = ++nextId;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        socket.send(JSON.stringify({ id, method, params }), (error) => {
          if (error) {
            pending.delete(id);
            reject(error);
          }
        });
      });
    };
    await request('initialize', { clientInfo: { name: 'codex_bridge', version: VERSION } });
    socket.send(JSON.stringify({ method: 'initialized' }));
    const models: JsonRecord[] = [];
    let cursor = '';
    const seen = new Set<string>();
    for (;;) {
      const params: JsonRecord = { limit: 100, includeHidden: true };
      if (cursor !== '') params.cursor = cursor;
      const page = record(await request('model/list', params));
      if (!Array.isArray(page.data)) throw new Error('Codex returned an invalid model list');
      for (const raw of page.data) {
        const model = record(raw);
        if (text(model.model) === '') throw new Error('Codex returned a model without a name');
        for (const field of ['displayName', 'description', 'defaultReasoningEffort']) {
          if (typeof model[field] !== 'string') throw new Error('Codex returned invalid model metadata');
        }
        if (typeof model.hidden !== 'boolean') throw new Error('Codex returned invalid model visibility');
        for (const field of ['inputModalities', 'supportedReasoningEfforts']) {
          if (!Array.isArray(model[field])) throw new Error('Codex returned invalid model capabilities');
        }
        models.push(model);
      }
      const next = page.nextCursor;
      if (next === undefined || next === null) return models;
      if (typeof next !== 'string' || next === '' || seen.has(next) || models.length > 10000) {
        throw new Error('Codex returned invalid model pagination');
      }
      seen.add(next);
      cursor = next;
    }
  } finally {
    clearTimeout(deadline);
    socket.terminate();
  }
}

export function compareCodexModels(models: JsonRecord[], settings: BridgeSettings): string {
  const wanted = new Set<string>();
  for (const [index, model] of settings.models.entries()) {
    wanted.add(model.name);
    if (index >= models.length || models[index]?.model !== model.name) return 'the running Codex model list differs; run sync --force';
    const modalities = model.vision ? ['text', 'image'] : ['text'];
    const efforts = (model.reasoning_efforts ?? []).map((effort) => ({ reasoningEffort: effort, description: effort }));
    const expected: JsonRecord = {
      displayName: model.name,
      description: `${model.model} via ${model.api} (codex-bridge)`,
      hidden: false,
      inputModalities: modalities,
      supportedReasoningEfforts: efforts,
      defaultReasoningEffort: (model.reasoning_efforts ?? [])[0] ?? 'none'
    };
    for (const [field, value] of Object.entries(expected)) {
      if (!isDeepStrictEqual(models[index]?.[field], value)) return `the running Codex settings for ${model.name} differ; run sync --force`;
    }
  }
  for (const model of models.slice(settings.models.length)) {
    if (text(model.description).endsWith('(codex-bridge)') || wanted.has(text(model.model))) {
      return 'the running Codex list contains extra bridge models; run sync --force';
    }
  }
  return '';
}
