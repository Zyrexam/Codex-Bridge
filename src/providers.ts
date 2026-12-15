import { ApiKind, endpointURL, providerRoot } from './settings.js';

export interface ProviderRequest {
  baseUrl: string;
  apiKey: string;
}

export interface ProviderPreset {
  id: string;
  name: string;
  base_url: string;
  api: ApiKind;
  local?: boolean;
  requiresKey: boolean;
  modelsUrl(request: ProviderRequest): string;
  headers(request: ProviderRequest): Record<string, string>;
}

function standardModelsUrl({ baseUrl }: ProviderRequest): string {
  return endpointURL(providerRoot(baseUrl), '/models');
}

function bearerHeaders({ apiKey }: ProviderRequest): Record<string, string> {
  return apiKey === '' ? {} : { Authorization: `Bearer ${apiKey}` };
}

function noHeaders(): Record<string, string> {
  return {};
}

function openRouterHeaders(request: ProviderRequest): Record<string, string> {
  return { ...bearerHeaders(request), 'X-Title': 'codex-bridge' };
}

export const PROVIDER_PRESETS: ProviderPreset[] = [
  { id: 'openrouter', name: 'OpenRouter', base_url: 'https://openrouter.ai/api/v1', api: 'chat', requiresKey: true, modelsUrl: standardModelsUrl, headers: openRouterHeaders },
  { id: 'together', name: 'Together', base_url: 'https://api.together.xyz/v1', api: 'chat', requiresKey: true, modelsUrl: standardModelsUrl, headers: bearerHeaders },
  { id: 'fireworks', name: 'Fireworks', base_url: 'https://api.fireworks.ai/inference/v1', api: 'chat', requiresKey: true, modelsUrl: standardModelsUrl, headers: bearerHeaders },
  { id: 'openai', name: 'OpenAI', base_url: 'https://api.openai.com/v1', api: 'responses', requiresKey: true, modelsUrl: standardModelsUrl, headers: bearerHeaders },
  { id: 'deepseek', name: 'DeepSeek', base_url: 'https://api.deepseek.com/v1', api: 'chat', requiresKey: true, modelsUrl: standardModelsUrl, headers: bearerHeaders },
  { id: 'groq', name: 'Groq', base_url: 'https://api.groq.com/openai/v1', api: 'chat', requiresKey: true, modelsUrl: standardModelsUrl, headers: bearerHeaders },
  { id: 'mistral', name: 'Mistral', base_url: 'https://api.mistral.ai/v1', api: 'chat', requiresKey: true, modelsUrl: standardModelsUrl, headers: bearerHeaders },
  { id: 'xai', name: 'xAI', base_url: 'https://api.x.ai/v1', api: 'chat', requiresKey: true, modelsUrl: standardModelsUrl, headers: bearerHeaders },
  { id: 'google', name: 'Google Gemini', base_url: 'https://generativelanguage.googleapis.com/v1beta/openai', api: 'chat', requiresKey: true, modelsUrl: standardModelsUrl, headers: bearerHeaders },
  { id: 'cerebras', name: 'Cerebras', base_url: 'https://api.cerebras.ai/v1', api: 'chat', requiresKey: true, modelsUrl: standardModelsUrl, headers: bearerHeaders },
  { id: 'agent-zero', name: 'Agent Zero', base_url: 'https://llm.agent-zero.ai/v1', api: 'chat', requiresKey: true, modelsUrl: standardModelsUrl, headers: bearerHeaders },
  { id: 'ollama', name: 'Ollama', base_url: 'http://127.0.0.1:11434/v1', api: 'chat', local: true, requiresKey: false, modelsUrl: standardModelsUrl, headers: noHeaders },
  { id: 'lm-studio', name: 'LM Studio', base_url: 'http://127.0.0.1:1234/v1', api: 'chat', local: true, requiresKey: false, modelsUrl: standardModelsUrl, headers: noHeaders }
];

export function findProvider(id: string): ProviderPreset | undefined {
  return PROVIDER_PRESETS.find((provider) => provider.id === id);
}
