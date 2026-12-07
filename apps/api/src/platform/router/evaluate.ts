import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { ChatClient } from '../llm/llm.gateway';
import { parseJsonAnswer, refusal } from '../llm/prompt';
import { ClassifyIntentV1 } from './classify.prompt';
import type { IntentDefinition } from './intents';

/** One file of `agent-tests/`: phrasings that mean `intent` (null: mean none). */
const TestSetSchema = z.object({
  intent: z.string().nullable(),
  note: z.string().optional(),
  phrasings: z.array(z.string().min(1)).min(1),
});
export type TestSet = z.infer<typeof TestSetSchema>;

export function loadTestSets(dir: string): TestSet[] {
  return readdirSync(dir)
    .filter((file) => file.endsWith('.json'))
    .sort()
    .map((file) => TestSetSchema.parse(JSON.parse(readFileSync(join(dir, file), 'utf8'))));
}

/** Classifies with the router's prompt and threshold, as the router does; null when unsure. */
export async function classifyText(
  client: ChatClient,
  intents: readonly IntentDefinition[],
  text: string,
  threshold: number,
): Promise<string | null> {
  const inputs = { intents: intents.map(({ id, description }) => ({ id, description })), text };
  // Test phrasings are not personal data, so the local-only rule for free text does not apply.
  const reason = refusal(ClassifyIntentV1.inputs, inputs, true);
  if (reason) throw new Error(reason);
  const answer = await client.chat(ClassifyIntentV1.render(inputs));
  let parsed;
  try {
    parsed = ClassifyIntentV1.output.safeParse(parseJsonAnswer(answer.content));
  } catch {
    return null;
  }
  if (!parsed.success || !parsed.data.intent) return null;
  if (!intents.some((intent) => intent.id === parsed.data.intent)) return null;
  return parsed.data.confidence >= threshold ? parsed.data.intent : null;
}

export interface EvalReport {
  total: number;
  correct: number;
  /** Per expected intent (`(none)` for null): correct / total. */
  byIntent: Record<string, { correct: number; total: number }>;
  misses: { text: string; expected: string | null; got: string | null }[];
}

export async function evaluate(
  classify: (text: string) => Promise<string | null>,
  sets: readonly TestSet[],
): Promise<EvalReport> {
  const report: EvalReport = { total: 0, correct: 0, byIntent: {}, misses: [] };
  for (const set of sets) {
    const key = set.intent ?? '(none)';
    const row = (report.byIntent[key] ??= { correct: 0, total: 0 });
    for (const text of set.phrasings) {
      const got = await classify(text);
      report.total += 1;
      row.total += 1;
      if (got === set.intent) {
        report.correct += 1;
        row.correct += 1;
      } else {
        report.misses.push({ text, expected: set.intent, got });
      }
    }
  }
  return report;
}
