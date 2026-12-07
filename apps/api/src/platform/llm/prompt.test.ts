import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { llmEndpointFromEnv } from './client';
import { definePrompt, parseJsonAnswer, refusal } from './prompt';

/** Shaped like a module's contract labels, e.g. people's PERSON_FIELD_SENSITIVITY. */
const PERSON_LABELS = {
  personnelCode: 'internal',
  status: 'internal',
  name: 'sensitive',
} as const;

describe('model gateway: sensitivity check (rule 13)', () => {
  const labels = {
    question: 'public',
    unit: 'internal',
    name: 'sensitive',
    text: 'user_text',
    people: PERSON_LABELS,
  } as const;

  it('allows public and internal inputs', () => {
    expect(refusal(labels, { question: 'q', unit: 'u' }, false)).toBeNull();
  });

  it('refuses a sensitive input whatever the model', () => {
    expect(refusal(labels, { name: 'x' }, true)).toMatch(/"name" is sensitive/);
    expect(refusal(labels, { name: 'x' }, false)).toMatch(/"name" is sensitive/);
  });

  it('refuses an input with no label', () => {
    expect(refusal(labels, { salary: 1 } as never, true)).toMatch(/no sensitivity label/);
  });

  it('sends free text only to a local model', () => {
    expect(refusal(labels, { text: 'hi' }, true)).toBeNull();
    expect(refusal(labels, { text: 'hi' }, false)).toMatch(/not local/);
  });

  it('checks every field of objects against the contract labels', () => {
    expect(
      refusal(labels, { people: [{ personnelCode: 'P1', status: 'active' }] }, true),
    ).toBeNull();
    expect(
      refusal(
        labels,
        { people: [{ personnelCode: 'P1' }, { personnelCode: 'P2', name: 'x' }] },
        true,
      ),
    ).toMatch(/"people.name" is sensitive/);
    expect(refusal(labels, { people: { personnelCode: 'P1', salary: 5 } }, true)).toMatch(
      /"people.salary" has no sensitivity label/,
    );
    expect(refusal(labels, { people: 'text' }, true)).toMatch(/object/);
  });

  it('never names the value in the reason', () => {
    expect(refusal(labels, { name: 'Secret Person' }, true)).not.toContain('Secret');
  });
});

describe('model gateway: prompts and configuration', () => {
  it('validates prompt ids and versions', () => {
    const base = { module: 'platform', inputs: {}, render: () => [], output: z.object({}) };
    expect(() => definePrompt({ ...base, id: 'Bad', version: 1 })).toThrow(/Invalid prompt id/);
    expect(() => definePrompt({ ...base, id: 'router.x', version: 0 })).toThrow(/version/);
  });

  it('reads JSON answers, with or without a code fence', () => {
    expect(parseJsonAnswer('{"a":1}')).toEqual({ a: 1 });
    expect(parseJsonAnswer('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(() => parseJsonAnswer('not json')).toThrow();
  });

  it('has no model without EVE_LLM_URL, and is external unless marked local', () => {
    expect(llmEndpointFromEnv({})).toBeNull();
    expect(() => llmEndpointFromEnv({ EVE_LLM_URL: 'http://x' })).toThrow(/EVE_LLM_MODEL/);
    expect(llmEndpointFromEnv({ EVE_LLM_URL: 'http://x/v1/', EVE_LLM_MODEL: 'm' })).toEqual({
      url: 'http://x/v1',
      model: 'm',
      apiKey: null,
      local: false,
      timeoutMs: 15_000,
    });
    expect(
      llmEndpointFromEnv({ EVE_LLM_URL: 'http://x', EVE_LLM_MODEL: 'm', EVE_LLM_LOCAL: 'true' })
        ?.local,
    ).toBe(true);
  });
});
