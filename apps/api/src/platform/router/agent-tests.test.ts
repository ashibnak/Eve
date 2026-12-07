import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { INTENTS } from '../../intents.catalog';
import type { ChatClient } from '../llm/llm.gateway';
import { classifyText, evaluate, loadTestSets } from './evaluate';

const sets = loadTestSets(join(__dirname, '..', '..', '..', 'agent-tests'));

describe('agent test set (S13)', () => {
  it('has about 20 distinct Persian phrasings for every intent in the catalog', () => {
    for (const intent of INTENTS) {
      const set = sets.find((s) => s.intent === intent.id);
      expect(set, `agent-tests/${intent.id}.json`).toBeDefined();
      expect(new Set(set!.phrasings).size).toBeGreaterThanOrEqual(20);
    }
  });

  it('names only intents in the catalog, and has a set of messages that mean none', () => {
    for (const set of sets)
      if (set.intent !== null) expect(INTENTS.map((i) => i.id)).toContain(set.intent);
    expect(sets.some((s) => s.intent === null)).toBe(true);
  });

  it('scores a model the way the router decides', async () => {
    const answers: Record<string, string> = {
      نمونه: '{"intent":"platform.sample_echo","confidence":0.9}',
      اکو: '{"intent":"platform.sample_echo","confidence":0.5}',
      سلام: '{"intent":null,"confidence":0.9}',
      مرسی: '{"intent":"platform.sample_echo","confidence":0.95}',
    };
    const client: ChatClient = {
      chat: (messages) =>
        Promise.resolve({
          content: answers[messages.at(-1)!.content] ?? 'garbage',
          tokensIn: null,
          tokensOut: null,
        }),
    };
    const report = await evaluate(
      (t) => classifyText(client, INTENTS, t, 0.7),
      [
        { intent: 'platform.sample_echo', phrasings: ['نمونه', 'اکو'] },
        { intent: null, phrasings: ['سلام', 'مرسی', 'چی'] },
      ],
    );
    expect(report).toMatchObject({
      total: 5,
      correct: 3,
      byIntent: {
        'platform.sample_echo': { correct: 1, total: 2 },
        '(none)': { correct: 2, total: 3 },
      },
    });
    expect(report.misses).toEqual([
      { text: 'اکو', expected: 'platform.sample_echo', got: null },
      { text: 'مرسی', expected: null, got: 'platform.sample_echo' },
    ]);
  });
});
