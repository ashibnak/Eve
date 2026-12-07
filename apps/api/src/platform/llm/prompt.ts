import { createHash } from 'node:crypto';
import type { platformV1 } from '@eve/contracts';
import type { z } from 'zod';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/**
 * What an input of a prompt may carry, checked by the gateway before anything is sent:
 * - a field sensitivity (contracts): `sensitive` is always refused;
 * - `user_text`: what a person typed themselves. It has no label and may hold anything (a name,
 *   a salary), so it goes only to a model the deployment marks local (ADR-013, S13 decision);
 * - a map of field → sensitivity for an object or a list of objects, e.g. a contract's
 *   `PERSON_FIELD_SENSITIVITY`: every field present must be labelled and not `sensitive`.
 */
export type InputLabel =
  platformV1.FieldSensitivity | 'user_text' | Readonly<Record<string, platformV1.FieldSensitivity>>;

/**
 * A prompt is code with an id and a version, like a rule template (ADR-005): changing what it
 * asks means a new version. Its id is the usage "skill" and goes into the call trace.
 */
export interface PromptDefinition<TInputs extends Record<string, unknown>, TOutput> {
  /** `<component-or-slug>.<name>`, e.g. `router.classify_intent`. */
  id: string;
  version: number;
  /** Usage module the tokens are counted under (ADR-014). */
  module: string;
  inputs: { readonly [K in keyof TInputs]: InputLabel };
  render(inputs: TInputs): ChatMessage[];
  /** Validates the model's JSON answer; an answer that does not parse is `invalid_output`. */
  output: z.ZodType<TOutput>;
}

export function definePrompt<TInputs extends Record<string, unknown>, TOutput>(
  definition: PromptDefinition<TInputs, TOutput>,
): PromptDefinition<TInputs, TOutput> {
  if (!/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(definition.id))
    throw new Error(`Invalid prompt id "${definition.id}"`);
  if (!Number.isInteger(definition.version) || definition.version < 1)
    throw new Error(`Prompt ${definition.id} needs a version ≥ 1`);
  return definition;
}

export const promptKey = (prompt: { id: string; version: number }) =>
  `${prompt.id}@${prompt.version}`;

/** Thrown when a call would send something the gateway must not send; nothing was sent. */
export class LlmRefusedError extends Error {
  constructor(prompt: string, reason: string) {
    super(`Model call ${prompt} refused: ${reason}`);
  }
}

/**
 * Checks every input against its label (CLAUDE.md rule 13). Returns the refusal reason, or null.
 * Names the input and field, never the value.
 */
export function refusal(
  labels: Readonly<Record<string, InputLabel>>,
  inputs: Readonly<Record<string, unknown>>,
  modelIsLocal: boolean,
): string | null {
  for (const [name, value] of Object.entries(inputs)) {
    const label = labels[name];
    if (label === undefined) return `input "${name}" has no sensitivity label`;
    if (label === 'sensitive') return `input "${name}" is sensitive`;
    if (label === 'user_text') {
      if (!modelIsLocal) return `input "${name}" is free text and the model is not local`;
      continue;
    }
    if (typeof label === 'string') continue;
    const items = Array.isArray(value) ? (value as unknown[]) : [value];
    for (const item of items) {
      if (item === null || typeof item !== 'object')
        return `input "${name}" must be an object or a list of objects`;
      for (const field of Object.keys(item)) {
        const fieldLabel = label[field];
        if (fieldLabel === undefined) return `field "${name}.${field}" has no sensitivity label`;
        if (fieldLabel === 'sensitive') return `field "${name}.${field}" is sensitive`;
      }
    }
  }
  return null;
}

/** Hash of exactly what is sent, for the trace; the text itself is never stored. */
export function promptHash(model: string, messages: readonly ChatMessage[]): string {
  return createHash('sha256').update(JSON.stringify({ model, messages })).digest('hex');
}

/** The JSON object in a model's answer, tolerating a Markdown code fence around it. */
export function parseJsonAnswer(content: string): unknown {
  const fenced = /^\s*```(?:json)?\s*([\s\S]*?)\s*```\s*$/.exec(content);
  return JSON.parse(fenced ? fenced[1]! : content);
}
