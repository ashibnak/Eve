import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { FakeBale } from '../../../test/fake-bale';
import { FakeLlm } from '../../../test/fake-llm';
import {
  asUser,
  createPlatform,
  ensureTimeZone,
  type Platform,
  uniqueUsername,
} from '../../../test/platform';
import { BaleChannel } from '../channels/bale/bale.channel';
import { BaleClient } from '../channels/bale/bale.client';
import { messageText } from '../channels/channel';
import { InboundHandlers } from '../channels/inbound';
import { renderMessage } from '../i18n/messages';
import { LlmGateway } from '../llm/llm.gateway';
import { ConversationStore } from './conversations';
import { defineIntent, IntentRegistry } from './intents';
import { RouterService } from './router.service';
import { SampleIntent, sampleIntentHandler } from './sample/sample.intent';
import { ConversationIdleMinutesSetting, IntentThresholdSetting } from './settings';

const text = (key: Parameters<typeof renderMessage>[0], params: Record<string, string> = {}) =>
  renderMessage(key, params, 'fa');

const FailingIntent = defineIntent({
  id: 'platform.sample_failing',
  menuLabel: 'router.sample.ask',
  description: 'Always fails (test only).',
  order: 2000,
});

describe('router: menu first, model optional (S13)', () => {
  let platform: Platform;
  let llm: FakeLlm;
  let intents: IntentRegistry;
  let userId: string;
  let address: string;

  type Model = 'none' | 'local' | 'external';
  function router(model: Model = 'none', registry = intents) {
    const gateway = new LlmGateway(
      model === 'none'
        ? null
        : { url: llm.url, model: 'fake', apiKey: null, local: model === 'local', timeoutMs: 5_000 },
      platform.prisma,
      platform.usage,
      platform.clock,
    );
    return new RouterService(
      registry,
      new ConversationStore(platform.prisma),
      platform.channels,
      new InboundHandlers(),
      gateway,
      platform.config,
      platform.clock,
    );
  }
  const say = (r: RouterService, message: string) =>
    r.handle({ userId, channel: 'stub', address, text: message });
  const last = () => platform.stubChannel.lastTo(address)!;
  const labels = () => (last().choices ?? []).map((c) => messageText(c.label));

  beforeAll(async () => {
    platform = createPlatform(inject('db'));
    platform.settings.register(IntentThresholdSetting, ConversationIdleMinutesSetting);
    await ensureTimeZone(platform);
    llm = new FakeLlm();
    await llm.start();
    intents = new IntentRegistry();
    intents.register(SampleIntent, sampleIntentHandler);
  }, 60_000);

  beforeEach(async () => {
    platform.clock.reset();
    llm.requests.length = 0;
    address = `chat-${randomUUID()}`;
    userId = (
      await asUser(() =>
        platform.users.create({
          username: uniqueUsername('router'),
          password: 'a-long-enough-password',
          contactChannel: 'stub',
          contactAddress: address,
          reason: 'router test',
        }),
      )
    ).result.id;
  });

  afterAll(async () => {
    await llm.stop();
    await platform.close();
  });

  it('registers as the inbound handler for linked users', () => {
    const handlers = new InboundHandlers();
    const r = new RouterService(
      intents,
      new ConversationStore(platform.prisma),
      platform.channels,
      handlers,
      new LlmGateway(null, platform.prisma, platform.usage, platform.clock),
      platform.config,
      platform.clock,
    );
    r.onModuleInit();
    expect(handlers.current).toBe(r);
  });

  it('with no intents registered says services are coming', async () => {
    await say(router('none', new IntentRegistry()), 'سلام');
    expect(last()).toMatchObject({ template: 'channels.services_coming' });
    expect(last().choices).toBeUndefined();
  });

  it('with no model, everything works by menu', async () => {
    const r = router('none');
    await say(r, '/start');
    expect(last().template).toBe('router.menu');
    expect(labels()).toEqual([text('router.sample.menu')]);

    await say(r, text('router.sample.menu'));
    expect(last().template).toBe('router.sample.ask');
    expect(labels()).toEqual([text('router.menu_button')]);

    await say(r, 'سیب');
    expect(last()).toMatchObject({ template: 'router.sample.done', params: { word: 'سیب' } });
    // Done: the closing reply brings the menu back.
    expect(labels()).toEqual([text('router.sample.menu')]);

    // Free text with no model gets the menu; nothing is sent anywhere.
    await say(r, 'می‌خواهم نمونه را امتحان کنم');
    expect(last().template).toBe('router.use_menu');
    expect(llm.requests).toHaveLength(0);
  });

  it('resumes a conversation after a restart', async () => {
    await say(router(), '/start');
    await say(router(), text('router.sample.menu'));
    // A new router instance: as after a restart, the state comes from PostgreSQL.
    await say(router(), 'گلابی');
    expect(last()).toMatchObject({ template: 'router.sample.done', params: { word: 'گلابی' } });
  });

  it('the menu button or /menu leaves a conversation', async () => {
    const r = router();
    await say(r, '/start');
    await say(r, text('router.sample.menu'));
    await say(r, text('router.menu_button'));
    expect(last().template).toBe('router.menu');
    await say(r, 'سیب');
    expect(last().template).toBe('router.use_menu');

    await say(r, text('router.sample.menu'));
    await say(r, '/menu');
    expect(last().template).toBe('router.menu');
  });

  it('a conversation left idle goes back to the menu', async () => {
    const r = router();
    await say(r, '/start');
    await say(r, text('router.sample.menu'));
    platform.clock.advance(31 * 60_000);
    await say(r, 'سیب');
    expect(last().template).toBe('router.use_menu');
  });

  it('with a local model, free text routes to the intent', async () => {
    llm.answer = () => '{"intent":"platform.sample_echo","confidence":0.92}';
    const r = router('local');
    await say(r, 'می‌خواهم نمونه را امتحان کنم');
    expect(last().template).toBe('router.sample.ask');
    expect(llm.requests).toHaveLength(1);
    expect(FakeLlm.userText(llm.requests[0]!)).toBe('می‌خواهم نمونه را امتحان کنم');
    // Only the intents this user may use are offered to the model.
    expect(llm.requests[0]!.body.messages[0]!.content).toContain('- platform.sample_echo:');

    // Within a conversation, the handler gets the text; the model is not asked.
    await say(r, 'سیب');
    expect(last().template).toBe('router.sample.done');
    expect(llm.requests).toHaveLength(1);
  });

  it('an unsure, unknown or failed classification falls back to the menu', async () => {
    const r = router('local');
    llm.answer = () => '{"intent":"platform.sample_echo","confidence":0.4}';
    await say(r, 'شاید نمونه');
    expect(last().template).toBe('router.not_understood');
    expect(labels()).toEqual([text('router.sample.menu')]);

    llm.answer = () => '{"intent":"letters.request","confidence":0.99}';
    await say(r, 'نامه');
    expect(last().template).toBe('router.not_understood');

    llm.answer = () => '{"intent":null,"confidence":0.9}';
    await say(r, 'سلام');
    expect(last().template).toBe('router.not_understood');

    llm.answer = () => 'not json';
    await say(r, 'سلام');
    expect(last().template).toBe('router.not_understood');

    llm.failNext(503);
    await say(r, 'سلام');
    expect(last().template).toBe('router.not_understood');
  });

  it('the threshold is a customer setting', async () => {
    await asUser(() =>
      platform.config.set({
        setting: IntentThresholdSetting,
        companyId: null,
        value: 0.3,
        reason: 't',
      }),
    );
    try {
      llm.answer = () => '{"intent":"platform.sample_echo","confidence":0.4}';
      await say(router('local'), 'شاید نمونه');
      expect(last().template).toBe('router.sample.ask');
    } finally {
      await asUser(() =>
        platform.config.set({
          setting: IntentThresholdSetting,
          companyId: null,
          value: 0.7,
          reason: 't',
        }),
      );
    }
  });

  it("with an external model, a person's free text is never sent", async () => {
    llm.answer = () => '{"intent":"platform.sample_echo","confidence":0.99}';
    await say(router('external'), 'می‌خواهم نمونه را امتحان کنم');
    expect(last().template).toBe('router.use_menu');
    expect(llm.requests).toHaveLength(0);
  });

  it('a failing handler ends the conversation with an error and the menu', async () => {
    const registry = new IntentRegistry();
    registry.register(SampleIntent, sampleIntentHandler);
    registry.register(FailingIntent, {
      start: () => Promise.reject(new Error('boom')),
      continue: () => Promise.reject(new Error('boom')),
    });
    const r = router('none', registry);
    await say(r, '/start');
    expect(labels()).toEqual([text('router.sample.menu'), text('router.sample.ask')]);
    // The failing intent's button starts it, and it throws.
    const failingLabel = (last().choices ?? []).find(
      (c) => c.id === 'intent:platform.sample_failing',
    )!;
    await say(r, messageText(failingLabel.label));
    expect(last().template).toBe('router.error');
    expect(labels()).toEqual([text('router.sample.menu'), text('router.sample.ask')]);
  });

  it('an intent can be hidden from a user', async () => {
    const registry = new IntentRegistry();
    registry.register(SampleIntent, {
      ...sampleIntentHandler,
      available: () => Promise.resolve(false),
    });
    await say(router('none', registry), '/start');
    expect(last().template).toBe('channels.services_coming');
  });

  it('Bale shows the choices as a reply keyboard', async () => {
    const bale = new FakeBale();
    await bale.start();
    try {
      const channel = new BaleChannel(
        new BaleClient({ baseUrl: bale.url, token: bale.token, sleep: () => Promise.resolve() }),
      );
      await channel.send('42', {
        template: 'router.menu',
        params: {},
        choices: [
          {
            id: 'intent:platform.sample_echo',
            label: { template: 'router.sample.menu', params: {} },
          },
        ],
      });
      expect(bale.lastTo(42)).toMatchObject({
        text: text('router.menu'),
        replyMarkup: { keyboard: [[{ text: text('router.sample.menu') }]] },
      });
      await channel.send('42', { template: 'router.error', params: {} });
      expect(bale.lastTo(42)!.replyMarkup).toBeUndefined();
    } finally {
      await bale.stop();
    }
  });
});
