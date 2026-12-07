import type { IntentDefinition } from './platform/router/intents';
import { SampleIntent } from './platform/router/sample/sample.intent';

/**
 * Every intent a channel user can ask for. Each has an agent test set in `agent-tests/` (about 20
 * Persian phrasings, S13); `pnpm agent:eval` measures the configured model against them. Packs add
 * theirs here as they ship them.
 */
export const INTENTS: readonly IntentDefinition[] = [
  // Test-only sample that proves the mechanism; not registered in the running application.
  SampleIntent,
];
