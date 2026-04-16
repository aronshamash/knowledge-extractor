// Bedrock model IDs differ from the direct API.
// Override via LLM_MODEL env var if a specific cross-region inference profile is needed.
const BEDROCK_MODEL_MAP: Record<string, string> = {
  'claude-sonnet-4-6': 'anthropic.claude-sonnet-4-5-20250514-v1:0',
  'claude-opus-4-6': 'anthropic.claude-opus-4-5-20250514-v1:0',
  'claude-haiku-4-5': 'anthropic.claude-haiku-4-5-20251001-v1:0',
};

// Structural interface — static imports of the SDK classes cause tsc heap OOM
// due to their deeply recursive generic types being fully resolved at compile time.
// Using require() at runtime bypasses this without losing type safety at callsites.
export interface LLMClient {
  messages: {
    create(params: {
      model: string;
      max_tokens: number;
      system?: string;
      messages: Array<{ role: 'user' | 'assistant'; content: string }>;
    }): Promise<{ content: Array<{ type: string; text?: string }> }>;
  };
}

let cachedClient: LLMClient | null = null;

export function getLLMClient(): LLMClient | null {
  if (cachedClient) return cachedClient;

  const provider = process.env.LLM_PROVIDER ?? 'anthropic';

  if (provider === 'bedrock') {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { default: AnthropicBedrock } = require('@anthropic-ai/bedrock-sdk') as { default: new () => LLMClient };
    cachedClient = new AnthropicBedrock();
    return cachedClient;
  }

  if (!process.env.ANTHROPIC_API_KEY) return null;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { default: Anthropic } = require('@anthropic-ai/sdk') as { default: new () => LLMClient };
  cachedClient = new Anthropic();
  return cachedClient;
}

export function resolveModel(model: string): string {
  if (process.env.LLM_MODEL) return process.env.LLM_MODEL;

  const provider = process.env.LLM_PROVIDER ?? 'anthropic';
  if (provider === 'bedrock') {
    return BEDROCK_MODEL_MAP[model] ?? model;
  }
  return model;
}
