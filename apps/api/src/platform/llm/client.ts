import { z } from 'zod';
import type { ChatMessage } from './prompt';

/** Where the model is. From the environment: a deployment fact, like the Bale token. */
export interface LlmEndpoint {
  /** Base URL of an OpenAI-compatible API, e.g. `http://gpu-host:8000/v1` (vLLM). */
  url: string;
  model: string;
  apiKey: string | null;
  /**
   * The model runs on the customer's or our own server (ADR-013). Only then may a person's free
   * text be sent to it. Off unless set explicitly.
   */
  local: boolean;
  timeoutMs: number;
}

export function llmEndpointFromEnv(env: NodeJS.ProcessEnv = process.env): LlmEndpoint | null {
  const url = env.EVE_LLM_URL?.trim();
  const model = env.EVE_LLM_MODEL?.trim();
  if (!url) return null;
  if (!model) throw new Error('EVE_LLM_URL is set but EVE_LLM_MODEL is not');
  const timeoutMs = Number(env.EVE_LLM_TIMEOUT_MS ?? 15_000);
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0)
    throw new Error('EVE_LLM_TIMEOUT_MS must be a positive integer');
  return {
    url: url.replace(/\/+$/, ''),
    model,
    apiKey: env.EVE_LLM_API_KEY?.trim() || null,
    local: env.EVE_LLM_LOCAL === 'true',
    timeoutMs,
  };
}

export class LlmCallError extends Error {
  constructor(
    readonly status: number | null,
    detail: string,
  ) {
    // Never the request: it may carry the API key or the prompt.
    super(`Model call failed${status === null ? '' : ` (${status})`}: ${detail}`);
  }
}

const Completion = z.object({
  choices: z.array(z.object({ message: z.object({ content: z.string().nullable() }) })).min(1),
  usage: z
    .object({
      prompt_tokens: z.number().int().optional(),
      completion_tokens: z.number().int().optional(),
    })
    .optional(),
});

export interface ChatAnswer {
  content: string;
  tokensIn: number | null;
  tokensOut: number | null;
}

/** Minimal OpenAI-compatible chat client (native fetch; no SDK). One attempt, bounded by a timeout. */
export class OpenAiCompatibleClient {
  constructor(private readonly endpoint: LlmEndpoint) {}

  async chat(messages: readonly ChatMessage[]): Promise<ChatAnswer> {
    let response: Response;
    try {
      response = await fetch(`${this.endpoint.url}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(this.endpoint.apiKey ? { authorization: `Bearer ${this.endpoint.apiKey}` } : {}),
        },
        body: JSON.stringify({
          model: this.endpoint.model,
          messages,
          temperature: 0,
          response_format: { type: 'json_object' },
        }),
        signal: AbortSignal.timeout(this.endpoint.timeoutMs),
      });
    } catch (error) {
      const name = error instanceof Error ? error.name : 'Error';
      throw new LlmCallError(null, name === 'TimeoutError' ? 'timed out' : 'network error');
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new LlmCallError(response.status, 'unexpected status');
    }
    const parsed = Completion.safeParse(await response.json().catch(() => null));
    if (!parsed.success) throw new LlmCallError(response.status, 'unexpected response shape');
    return {
      content: parsed.data.choices[0]!.message.content ?? '',
      tokensIn: parsed.data.usage?.prompt_tokens ?? null,
      tokensOut: parsed.data.usage?.completion_tokens ?? null,
    };
  }
}
