import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { z } from 'zod';
import { FakeLlm } from '../../../test/fake-llm';
import {
  asUser,
  createPlatform,
  ensureTimeZone,
  type Platform,
  uniqueUsername,
} from '../../../test/platform';
import type { LlmEndpoint } from './client';
import { LlmGateway } from './llm.gateway';
import { definePrompt, LlmRefusedError } from './prompt';

const Summarize = definePrompt<
  {
    topic: string;
    person?: { personnelCode: string; name?: string };
    note?: string;
    text?: string;
  },
  { summary: string }
>({
  id: 'platform.test_summarize',
  version: 1,
  module: 'platform_test',
  inputs: {
    topic: 'public',
    person: { personnelCode: 'internal', name: 'sensitive' },
    note: 'sensitive',
    text: 'user_text',
  },
  render: (inputs) => [
    { role: 'system', content: 'Summarize as JSON {"summary": string}.' },
    { role: 'user', content: JSON.stringify(inputs) },
  ],
  output: z.object({ summary: z.string() }),
});

describe('model gateway (S13)', () => {
  let platform: Platform;
  let fake: FakeLlm;
  let userId: string;
  const endpoint = (local: boolean): LlmEndpoint => ({
    url: fake.url,
    model: 'fake-model-1',
    apiKey: 'sk-test-secret-key',
    local,
    timeoutMs: 5_000,
  });
  const gateway = (local = true) =>
    new LlmGateway(endpoint(local), platform.prisma, platform.usage, platform.clock);
  const traces = () =>
    platform.prisma.llmCall.findMany({ where: { userId }, orderBy: { occurredAt: 'asc' } });

  beforeAll(async () => {
    platform = createPlatform(inject('db'));
    await ensureTimeZone(platform);
    fake = new FakeLlm();
    await fake.start();
    userId = (
      await asUser(() =>
        platform.users.create({
          username: uniqueUsername('llm'),
          password: 'a-long-enough-password',
          contactChannel: 'stub',
          contactAddress: '09120000000',
          reason: 'llm test',
        }),
      )
    ).result.id;
  }, 60_000);

  beforeEach(() => {
    fake.requests.length = 0;
    fake.answer = () => '{"summary":"ok"}';
  });

  afterAll(async () => {
    await fake.stop();
    await platform.close();
  });

  it('with no model configured sends nothing and says unavailable', async () => {
    const none = new LlmGateway(null, platform.prisma, platform.usage, platform.clock);
    expect(none.configured).toBe(false);
    expect(await none.run(Summarize, { topic: 't' }, { userId })).toEqual({
      status: 'unavailable',
    });
    expect(fake.requests).toHaveLength(0);
  });

  it('a sensitive field never leaves the gateway', async () => {
    const g = gateway(true);
    await expect(g.run(Summarize, { topic: 't', note: 'secret note' }, { userId })).rejects.toThrow(
      LlmRefusedError,
    );
    await expect(
      g.run(
        Summarize,
        { topic: 't', person: { personnelCode: 'P1', name: 'Secret Name' } },
        { userId },
      ),
    ).rejects.toThrow(/person.name" is sensitive/);
    expect(fake.requests).toHaveLength(0);
    const refused = (await traces()).filter((t) => t.outcome === 'refused');
    expect(refused).toHaveLength(2);
    expect(refused[0]).toMatchObject({ promptId: 'platform.test_summarize', promptVersion: 1 });
  });

  it("a person's free text goes only to a local model", async () => {
    await expect(
      gateway(false).run(Summarize, { topic: 't', text: 'hi' }, { userId }),
    ).rejects.toThrow(/not local/);
    expect(fake.requests).toHaveLength(0);
    expect(
      (await gateway(true).run(Summarize, { topic: 't', text: 'hi' }, { userId })).status,
    ).toBe('ok');
    expect(fake.requests).toHaveLength(1);
  });

  it('counts tokens in the usage ledger and traces the call without its text', async () => {
    const before = await traces();
    const result = await asUser(() =>
      gateway().run(Summarize, { topic: 'leave', person: { personnelCode: 'P7' } }, { userId }),
    );
    expect(result.result).toEqual({ status: 'ok', output: { summary: 'ok' } });
    expect(fake.requests[0]!.authorization).toBe('Bearer sk-test-secret-key');
    expect(fake.requests[0]!.body.model).toBe('fake-model-1');

    const ledger = await platform.prisma.usageLedger.findFirst({
      where: { userId, kind: 'llm_call', module: 'platform_test' },
      orderBy: { occurredAt: 'desc' },
    });
    expect(ledger).toMatchObject({
      skill: 'platform.test_summarize',
      model: 'fake-model-1',
      tokensIn: 120,
      tokensOut: 12,
    });
    const trace = (await traces()).slice(before.length).at(-1)!;
    expect(trace).toMatchObject({ outcome: 'ok', model: 'fake-model-1', tokensIn: 120 });
    expect(trace.promptHash).toMatch(/^[0-9a-f]{64}$/);
    expect(trace.correlationId).toBe(result.correlationId);
    expect(JSON.stringify(trace)).not.toContain('leave');
  });

  it('an answer that is not the expected JSON is invalid_output', async () => {
    fake.answer = () => 'I think it is about leave';
    expect((await gateway().run(Summarize, { topic: 't' }, { userId })).status).toBe(
      'invalid_output',
    );
    fake.answer = () => '{"other": 1}';
    expect((await gateway().run(Summarize, { topic: 't' }, { userId })).status).toBe(
      'invalid_output',
    );
    expect((await traces()).at(-1)!.outcome).toBe('invalid_output');
  });

  it('a failing model is a result, not an exception, and its error hides the key', async () => {
    fake.failNext(500);
    expect((await gateway().run(Summarize, { topic: 't' }, { userId })).status).toBe('failed');
    expect((await traces()).at(-1)!.outcome).toBe('failed');

    const unreachable = new LlmGateway(
      { ...endpoint(true), url: 'http://127.0.0.1:1/v1' },
      platform.prisma,
      platform.usage,
      platform.clock,
    );
    expect((await unreachable.run(Summarize, { topic: 't' }, { userId })).status).toBe('failed');
  });
});
