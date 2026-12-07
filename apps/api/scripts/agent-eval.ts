/**
 * Measures the configured model on the agent test set (S13):
 *   EVE_LLM_URL=... EVE_LLM_MODEL=... pnpm agent:eval [--threshold 0.7]
 * Sends only the test phrasings and intent descriptions; writes nothing to the database. Prints
 * accuracy per intent and every miss. Run it when choosing a model (ADR-013) or after changing an
 * intent description.
 */
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { INTENTS } from '../src/intents.catalog';
import { llmEndpointFromEnv, OpenAiCompatibleClient } from '../src/platform/llm/client';
import { classifyText, evaluate, loadTestSets } from '../src/platform/router/evaluate';

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { threshold: { type: 'string', default: '0.7' } } });
  const threshold = Number(values.threshold);
  const endpoint = llmEndpointFromEnv();
  if (!endpoint) throw new Error('Set EVE_LLM_URL and EVE_LLM_MODEL');
  const client = new OpenAiCompatibleClient(endpoint);
  const sets = loadTestSets(join(__dirname, '..', 'agent-tests'));
  const report = await evaluate((text) => classifyText(client, INTENTS, text, threshold), sets);
  console.log(`model ${endpoint.model}, threshold ${threshold}`);
  for (const [intent, row] of Object.entries(report.byIntent))
    console.log(`  ${intent}: ${row.correct}/${row.total}`);
  console.log(`total ${report.correct}/${report.total}`);
  for (const miss of report.misses)
    console.log(
      `  miss: "${miss.text}" expected ${miss.expected ?? '(none)'}, got ${miss.got ?? '(none)'}`,
    );
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
