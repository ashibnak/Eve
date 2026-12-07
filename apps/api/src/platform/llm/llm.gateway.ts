import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { Clock } from '../context/clock';
import { currentActor, currentContext } from '../context/request-context';
import { PrismaService } from '../db/prisma.service';
import { UsageService } from '../usage/usage.service';
import { type LlmEndpoint, OpenAiCompatibleClient } from './client';
import {
  type ChatMessage,
  LlmRefusedError,
  parseJsonAnswer,
  type PromptDefinition,
  promptHash,
  promptKey,
  refusal,
} from './prompt';

/** The configured model endpoint, or null when no model is configured (then nothing is sent). */
export const LLM_ENDPOINT = Symbol('LlmEndpoint');
/** Optional replacement for the HTTP client (tests). */
export const LLM_CHAT_CLIENT = Symbol('LlmChatClient');

export interface ChatClient {
  chat(messages: readonly ChatMessage[]): Promise<{
    content: string;
    tokensIn: number | null;
    tokensOut: number | null;
  }>;
}

export type LlmResult<T> =
  | { status: 'ok'; output: T }
  /** No model configured. */
  | { status: 'unavailable' }
  /** The model answered with something that is not the expected JSON. */
  | { status: 'invalid_output' }
  /** Network error, timeout or error status. */
  | { status: 'failed' };

type Outcome = 'ok' | 'invalid_output' | 'failed' | 'refused';

/**
 * The only way to a model (CLAUDE.md rule 13). Checks every input against its sensitivity label
 * before anything leaves; counts tokens in the usage ledger (ADR-014); keeps a trace of each call
 * (prompt id, version, hash, model, outcome) without the text. Callers get a result, not an
 * exception, for model failures, so they can fall back (e.g. to the menu).
 */
@Injectable()
export class LlmGateway {
  private readonly logger = new Logger(LlmGateway.name);
  private readonly client: ChatClient | null;

  constructor(
    @Inject(LLM_ENDPOINT) private readonly endpoint: LlmEndpoint | null,
    private readonly prisma: PrismaService,
    private readonly usage: UsageService,
    private readonly clock: Clock,
    @Optional() @Inject(LLM_CHAT_CLIENT) client?: ChatClient,
  ) {
    this.client = endpoint ? (client ?? new OpenAiCompatibleClient(endpoint)) : null;
  }

  get configured(): boolean {
    return this.endpoint !== null;
  }

  /** Whether a person's own free text may be sent (local model only). */
  get acceptsUserText(): boolean {
    return this.endpoint?.local === true;
  }

  async run<TInputs extends Record<string, unknown>, TOutput>(
    prompt: PromptDefinition<TInputs, TOutput>,
    inputs: TInputs,
    caller: { userId: string | null },
  ): Promise<LlmResult<TOutput>> {
    if (!this.endpoint || !this.client) return { status: 'unavailable' };
    const key = promptKey(prompt);
    const reason = refusal(prompt.inputs, inputs, this.endpoint.local);
    if (reason) {
      await this.trace(prompt, 'refused', '', null, null, null, caller.userId);
      throw new LlmRefusedError(key, reason);
    }
    const messages = prompt.render(inputs);
    const hash = promptHash(this.endpoint.model, messages);
    const started = this.clock.now().getTime();
    let answer: Awaited<ReturnType<ChatClient['chat']>>;
    try {
      answer = await this.client.chat(messages);
    } catch (error) {
      const durationMs = this.clock.now().getTime() - started;
      this.logger.warn(`${key}: ${error instanceof Error ? error.message : String(error)}`);
      await this.trace(prompt, 'failed', hash, null, null, durationMs, caller.userId);
      return { status: 'failed' };
    }
    const durationMs = Math.max(0, this.clock.now().getTime() - started);
    await this.usage.recordModelCall({
      module: prompt.module,
      skill: prompt.id,
      model: this.endpoint.model,
      tokensIn: answer.tokensIn,
      tokensOut: answer.tokensOut,
      durationMs,
      userId: caller.userId,
    });
    let output: TOutput | undefined;
    try {
      const parsed = prompt.output.safeParse(parseJsonAnswer(answer.content));
      if (parsed.success) output = parsed.data;
    } catch {
      // not JSON
    }
    await this.trace(
      prompt,
      output === undefined ? 'invalid_output' : 'ok',
      hash,
      answer.tokensIn,
      answer.tokensOut,
      durationMs,
      caller.userId,
    );
    return output === undefined ? { status: 'invalid_output' } : { status: 'ok', output };
  }

  private async trace(
    prompt: { id: string; version: number },
    outcome: Outcome,
    hash: string,
    tokensIn: number | null,
    tokensOut: number | null,
    durationMs: number | null,
    userId: string | null,
  ): Promise<void> {
    await this.prisma.llmCall.create({
      data: {
        occurredAt: this.clock.now(),
        promptId: prompt.id,
        promptVersion: prompt.version,
        promptHash: hash,
        model: this.endpoint?.model ?? null,
        outcome,
        tokensIn,
        tokensOut,
        durationMs: durationMs === null ? null : Math.max(0, durationMs),
        userId,
        correlationId: currentActor() ? currentContext().correlationId : null,
      },
    });
  }
}
