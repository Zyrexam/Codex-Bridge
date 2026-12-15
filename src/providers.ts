import { ApiKind, endpointURL, providerRoot } from './settings.js';

export interface ProviderRequest {
  baseUrl: string;
  apiKey: string;
}

export type ProviderCategory = 'gateway' | 'lab' | 'local';

export interface ProviderPreset {
  id: string;
  name: string;
  base_url: string;
  api: ApiKind;
  category: ProviderCategory;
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
  { id: 'openrouter', name: 'OpenRouter', base_url: 'https://openrouter.ai/api/v1', api: 'chat', category: 'gateway', requiresKey: true, modelsUrl: standardModelsUrl, headers: openRouterHeaders },
  { id: 'together', name: 'Together', base_url: 'https://api.together.xyz/v1', api: 'chat', category: 'gateway', requiresKey: true, modelsUrl: standardModelsUrl, headers: bearerHeaders },
  { id: 'fireworks', name: 'Fireworks', base_url: 'https://api.fireworks.ai/inference/v1', api: 'chat', category: 'gateway', requiresKey: true, modelsUrl: standardModelsUrl, headers: bearerHeaders },
  { id: 'novita', name: 'Novita AI', base_url: 'https://api.novita.ai/openai/v1', api: 'chat', category: 'gateway', requiresKey: true, modelsUrl: standardModelsUrl, headers: bearerHeaders },
  { id: 'deepinfra', name: 'DeepInfra', base_url: 'https://api.deepinfra.com/v1', api: 'chat', category: 'gateway', requiresKey: true, modelsUrl: standardModelsUrl, headers: bearerHeaders },
  { id: 'siliconflow', name: 'SiliconFlow', base_url: 'https://api.siliconflow.com/v1', api: 'chat', category: 'gateway', requiresKey: true, modelsUrl: standardModelsUrl, headers: bearerHeaders },
  { id: 'huggingface', name: 'Hugging Face', base_url: 'https://router.huggingface.co/v1', api: 'chat', category: 'gateway', requiresKey: true, modelsUrl: standardModelsUrl, headers: bearerHeaders },
  { id: 'vercel', name: 'Vercel AI Gateway', base_url: 'https://ai-gateway.vercel.sh/codex/v1', api: 'chat', category: 'gateway', requiresKey: true, modelsUrl: standardModelsUrl, headers: bearerHeaders },
  { id: 'nebius', name: 'Nebius', base_url: 'https://api.tokenfactory.nebius.com/v1', api: 'chat', category: 'gateway', requiresKey: true, modelsUrl: standardModelsUrl, headers: bearerHeaders },
  { id: 'aihubmix', name: 'AiHubMix', base_url: 'https://aihubmix.com/v1', api: 'chat', category: 'gateway', requiresKey: true, modelsUrl: standardModelsUrl, headers: bearerHeaders },
  { id: 'opencode-zen', name: 'OpenCode Zen', base_url: 'https://opencode.ai/zen/v1', api: 'chat', category: 'gateway', requiresKey: true, modelsUrl: standardModelsUrl, headers: bearerHeaders },
  { id: 'ppio', name: 'PPIO', base_url: 'https://api.ppio.com/openai/v1', api: 'chat', category: 'gateway', requiresKey: true, modelsUrl: standardModelsUrl, headers: bearerHeaders },
  { id: 'sambanova', name: 'SambaNova', base_url: 'https://api.sambanova.ai/v1', api: 'chat', category: 'gateway', requiresKey: true, modelsUrl: standardModelsUrl, headers: bearerHeaders },
  { id: 'digitalocean', name: 'DigitalOcean', base_url: 'https://inference.do-ai.run/v1', api: 'chat', category: 'gateway', requiresKey: true, modelsUrl: standardModelsUrl, headers: bearerHeaders },
  { id: 'baseten', name: 'Baseten', base_url: 'https://inference.baseten.co/v1', api: 'chat', category: 'gateway', requiresKey: true, modelsUrl: standardModelsUrl, headers: bearerHeaders },
  { id: 'modelscope', name: 'ModelScope', base_url: 'https://api-inference.modelscope.cn/v1', api: 'chat', category: 'gateway', requiresKey: true, modelsUrl: standardModelsUrl, headers: bearerHeaders },
  { id: 'ollama-cloud', name: 'Ollama Cloud', base_url: 'https://ollama.com/v1', api: 'chat', category: 'gateway', requiresKey: true, modelsUrl: standardModelsUrl, headers: bearerHeaders },
  { id: 'agent-zero', name: 'Agent Zero', base_url: 'https://llm.agent-zero.ai/v1', api: 'chat', category: 'gateway', requiresKey: true, modelsUrl: standardModelsUrl, headers: bearerHeaders },

  { id: 'openai', name: 'OpenAI', base_url: 'https://api.openai.com/v1', api: 'responses', category: 'lab', requiresKey: true, modelsUrl: standardModelsUrl, headers: bearerHeaders },
  { id: 'deepseek', name: 'DeepSeek', base_url: 'https://api.deepseek.com/v1', api: 'chat', category: 'lab', requiresKey: true, modelsUrl: standardModelsUrl, headers: bearerHeaders },
  { id: 'groq', name: 'Groq', base_url: 'https://api.groq.com/openai/v1', api: 'chat', category: 'lab', requiresKey: true, modelsUrl: standardModelsUrl, headers: bearerHeaders },
  { id: 'mistral', name: 'Mistral', base_url: 'https://api.mistral.ai/v1', api: 'chat', category: 'lab', requiresKey: true, modelsUrl: standardModelsUrl, headers: bearerHeaders },
  { id: 'xai', name: 'xAI', base_url: 'https://api.x.ai/v1', api: 'chat', category: 'lab', requiresKey: true, modelsUrl: standardModelsUrl, headers: bearerHeaders },
  { id: 'google', name: 'Google Gemini', base_url: 'https://generativelanguage.googleapis.com/v1beta/openai', api: 'chat', category: 'lab', requiresKey: true, modelsUrl: standardModelsUrl, headers: bearerHeaders },
  { id: 'cerebras', name: 'Cerebras', base_url: 'https://api.cerebras.ai/v1', api: 'chat', category: 'lab', requiresKey: true, modelsUrl: standardModelsUrl, headers: bearerHeaders },
  { id: 'moonshot', name: 'Moonshot Kimi', base_url: 'https://api.moonshot.ai/v1', api: 'chat', category: 'lab', requiresKey: true, modelsUrl: standardModelsUrl, headers: bearerHeaders },
  { id: 'zhipu', name: 'Zhipu GLM', base_url: 'https://api.z.ai/api/v1', api: 'chat', category: 'lab', requiresKey: true, modelsUrl: standardModelsUrl, headers: bearerHeaders },
  { id: 'qwen', name: 'Qwen', base_url: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', api: 'chat', category: 'lab', requiresKey: true, modelsUrl: standardModelsUrl, headers: bearerHeaders },
  { id: 'minimax', name: 'MiniMax', base_url: 'https://api.minimax.io/v1', api: 'chat', category: 'lab', requiresKey: true, modelsUrl: standardModelsUrl, headers: bearerHeaders },
  { id: 'stepfun', name: 'StepFun', base_url: 'https://api.stepfun.com/v1', api: 'chat', category: 'lab', requiresKey: true, modelsUrl: standardModelsUrl, headers: bearerHeaders },
  { id: 'longcat', name: 'Longcat', base_url: 'https://api.longcat.chat/openai/v1', api: 'chat', category: 'lab', requiresKey: true, modelsUrl: standardModelsUrl, headers: bearerHeaders },
  { id: 'qianfan', name: 'Baidu Qianfan', base_url: 'https://qianfan.baidubce.com/v2', api: 'chat', category: 'lab', requiresKey: true, modelsUrl: standardModelsUrl, headers: bearerHeaders },
  { id: 'hunyuan', name: 'Tencent Hunyuan', base_url: 'https://tokenhub.tencentmaas.com/v1', api: 'chat', category: 'lab', requiresKey: true, modelsUrl: standardModelsUrl, headers: bearerHeaders },
  { id: 'meta', name: 'Meta Model API', base_url: 'https://api.meta.ai/v1', api: 'chat', category: 'lab', requiresKey: true, modelsUrl: standardModelsUrl, headers: bearerHeaders },

  { id: 'ollama', name: 'Ollama', base_url: 'http://127.0.0.1:11434/v1', api: 'chat', category: 'local', local: true, requiresKey: false, modelsUrl: standardModelsUrl, headers: noHeaders },
  { id: 'lm-studio', name: 'LM Studio', base_url: 'http://127.0.0.1:1234/v1', api: 'chat', category: 'local', local: true, requiresKey: false, modelsUrl: standardModelsUrl, headers: noHeaders },
  { id: 'llama-cpp', name: 'llama.cpp', base_url: 'http://127.0.0.1:8080/v1', api: 'chat', category: 'local', local: true, requiresKey: false, modelsUrl: standardModelsUrl, headers: noHeaders },
  { id: 'vllm', name: 'vLLM', base_url: 'http://127.0.0.1:8000/v1', api: 'chat', category: 'local', local: true, requiresKey: false, modelsUrl: standardModelsUrl, headers: noHeaders }
];

export function findProvider(id: string): ProviderPreset | undefined {
  return PROVIDER_PRESETS.find((provider) => provider.id === id);
}
