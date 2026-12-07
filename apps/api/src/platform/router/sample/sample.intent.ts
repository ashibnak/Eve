import { defineIntent, type IntentHandler } from '../intents';

/**
 * Test-only intent that proves the router (S13): asks for one word, then echoes it. Not
 * registered in the running application; real intents come with their packs (S15–S17).
 */
export const SampleIntent = defineIntent({
  id: 'platform.sample_echo',
  menuLabel: 'router.sample.menu',
  description: 'The person wants to try the sample echo action (test only).',
  order: 1000,
});

export const sampleIntentHandler: IntentHandler = {
  start: () =>
    Promise.resolve({
      done: false,
      reply: { template: 'router.sample.ask', params: {} },
      state: { asked: true },
    }),
  continue: (input) =>
    Promise.resolve({
      done: true,
      reply: { template: 'router.sample.done', params: { word: input.text } },
    }),
};
