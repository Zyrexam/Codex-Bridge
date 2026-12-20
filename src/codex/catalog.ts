import { execFileSync, spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { errorMessage } from '../errors.js';
import { JsonRecord, integer, isRecord, list, merge, record, text } from '../json.js';
import { BridgeSettings } from '../settings.js';
import { codexHome } from './paths.js';

interface CodexResult {
  stdout: string;
  stderr: string;
}

// The Codex daemon refuses to detach from a launcher such as cmd.exe, so on Windows
// prefer the real codex.exe over a shell or .cmd shim when one is on PATH.
function codexCommand(): { file: string; shell: boolean } {
  if (process.platform !== 'win32') return { file: 'codex', shell: false };
  try {
    const found = execFileSync('where.exe', ['codex'], { encoding: 'utf8' })
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.toLowerCase().endsWith('.exe'));
    if (found !== undefined) return { file: found, shell: false };
  } catch {
    void 0;
  }
  return { file: 'codex', shell: true };
}

export function runCodex(args: string[], timeoutMs = 30_000): Promise<CodexResult> {
  const { file, shell } = codexCommand();
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { shell, windowsHide: true });
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`codex ${args.join(' ')} timed out`));
    }, timeoutMs);
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`codex ${args.join(' ')} failed${stderr.trim() === '' ? '' : `: ${stderr.trim()}`}`));
    });
  });
}

export async function codexCatalog(): Promise<JsonRecord> {
  let result: CodexResult;
  try {
    result = await runCodex(['debug', 'models', '--bundled']);
  } catch (error) {
    throw new Error(`codex debug models --bundled failed (requires Codex 0.164.0): ${errorMessage(error)}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(result.stdout);
  } catch (error) {
    throw new Error(`invalid Codex model catalog: ${errorMessage(error)}`);
  }
  if (!isRecord(parsed)) throw new Error('invalid Codex model catalog');
  const models = list(parsed.models);
  if (models.length === 0) throw new Error('Codex returned an empty catalog');
  const known = new Set(models.map((entry) => text(record(entry).slug)));
  for (const model of await subscriptionModels()) {
    const slug = text(record(model).slug);
    if (!known.has(slug)) {
      models.push(model);
      known.add(slug);
    }
  }
  parsed.models = models;
  return parsed;
}

async function subscriptionModels(): Promise<unknown[]> {
  let versionOutput: string;
  try {
    versionOutput = (await runCodex(['--version'])).stdout;
  } catch {
    return [];
  }
  const fields = versionOutput.trim().split(/\s+/);
  if (fields.length === 0) return [];
  let auth: unknown;
  try {
    auth = JSON.parse(readFileSync(join(codexHome(), 'auth.json'), 'utf8'));
  } catch {
    return [];
  }
  const tokens = record(record(auth).tokens);
  const accessToken = text(tokens.access_token);
  if (accessToken === '') return [];
  try {
    const response = await fetch(`https://chatgpt.com/backend-api/codex/models?client_version=${encodeURIComponent(fields[fields.length - 1] ?? '')}`, {
      headers: { Authorization: `Bearer ${accessToken}`, 'ChatGPT-Account-ID': text(tokens.account_id) },
      signal: AbortSignal.timeout(30_000)
    });
    if (!response.ok) return [];
    const payload: unknown = await response.json();
    return list(record(payload).models);
  } catch {
    return [];
  }
}

export function makeCatalog(base: JsonRecord, settings: BridgeSettings): JsonRecord {
  const models = list(base.models);
  const names = new Set<string>();
  let priority = 0;
  let template: JsonRecord = record(models[0]);
  for (const raw of models) {
    const model = record(raw);
    names.add(text(model.slug));
    const value = integer(model.priority);
    if (value < priority) priority = value;
    if (model.slug === 'gpt-5.5') template = model;
  }
  for (const [index, model] of settings.models.entries()) {
    if (names.has(model.name)) throw new Error(`model name ${model.name} collides with a built-in model; choose an alias`);
    const cloned: unknown = JSON.parse(JSON.stringify(template));
    if (!isRecord(cloned)) throw new Error('invalid model template');
    const entry = cloned;
    merge(entry, {
      slug: model.name,
      display_name: model.name,
      description: `${model.model} via ${model.api} (codex-bridge)`,
      visibility: 'list',
      supported_in_api: true,
      priority: priority - settings.models.length + index,
      context_window: model.context_window,
      max_context_window: model.context_window,
      auto_compact_token_limit: null,
      upgrade: null,
      availability_nux: null,
      default_reasoning_level: null,
      supported_reasoning_levels: [],
      additional_speed_tiers: [],
      service_tiers: [],
      default_service_tier: null,
      tool_mode: 'direct',
      multi_agent_version: null,
      multi_agent_reasoning_effort: null,
      supports_search_tool: false,
      supports_experimental_context: false,
      use_responses_lite: false,
      supports_reasoning_effort_updates: false,
      node_repl_auto_review_required: false,
      node_repl_disabled: true,
      experimental_supported_tools: [],
      support_verbosity: false,
      default_verbosity: null,
      supports_reasoning_summary_parameter: false,
      supports_image_detail_original: false,
      comp_hash: null,
      input_modalities: ['text']
    });
    if (model.vision) entry.input_modalities = ['text', 'image'];
    const efforts = model.reasoning_efforts ?? [];
    if (efforts.length > 0) {
      entry.supported_reasoning_levels = efforts.map((effort) => ({ effort, description: effort }));
      entry.default_reasoning_level = efforts[0];
    }
    models.push(entry);
  }
  return { models };
}
