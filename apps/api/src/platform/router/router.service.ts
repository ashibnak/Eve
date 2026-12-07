import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import {
  ChannelRegistry,
  type MessageChoice,
  messageText,
  type OutboundMessage,
} from '../channels/channel';
import { type InboundHandler, InboundHandlers, type InboundMessage } from '../channels/inbound';
import { ConfigService } from '../config/config.service';
import { Clock } from '../context/clock';
import { newCorrelationId, runWithContext } from '../context/request-context';
import { LlmGateway } from '../llm/llm.gateway';
import { ClassifyIntentV1 } from './classify.prompt';
import { type Conversation, ConversationStore, type OfferedChoice } from './conversations';
import {
  type IntentDefinition,
  type IntentInput,
  IntentRegistry,
  type IntentStep,
} from './intents';
import { ConversationIdleMinutesSetting, IntentThresholdSetting } from './settings';

const MENU_CHOICE = 'router:menu';
const INTENT_CHOICE = 'intent:';
/** Typed commands that always bring the menu back. */
const MENU_COMMANDS = new Set(['/start', '/menu']);

const menuButton: MessageChoice = {
  id: MENU_CHOICE,
  label: { template: 'router.menu_button', params: {} },
};

/**
 * Answers linked users on every channel (S13). Menu first: everything works by buttons with no
 * model. With a model configured (and local, for free text) typed text is classified into one of
 * the user's intents; anything unsure falls back to the menu. Conversation state is in PostgreSQL,
 * so a conversation survives a restart.
 */
@Injectable()
export class RouterService implements InboundHandler, OnModuleInit {
  private readonly logger = new Logger(RouterService.name);

  constructor(
    private readonly intents: IntentRegistry,
    private readonly conversations: ConversationStore,
    private readonly channels: ChannelRegistry,
    private readonly handlers: InboundHandlers,
    private readonly gateway: LlmGateway,
    private readonly config: ConfigService,
    private readonly clock: Clock,
  ) {}

  onModuleInit(): void {
    this.handlers.use(this);
  }

  handle(message: InboundMessage): Promise<void> {
    return runWithContext(
      {
        actor: { kind: 'user', id: message.userId },
        source: 'manual',
        correlationId: newCorrelationId(),
        causationId: null,
        requestId: null,
        actionId: null,
      },
      () => this.route(message),
    );
  }

  private async route(message: InboundMessage): Promise<void> {
    const conversation = await this.current(message);
    const text = message.text.trim();
    const choice = conversation?.offered.find((c) => c.label === text)?.id ?? null;
    let reply: OutboundMessage;
    let next: Omit<Conversation, 'updatedAt'>;
    try {
      if (MENU_COMMANDS.has(text.toLowerCase()) || choice === MENU_CHOICE) {
        ({ reply, next } = await this.menu(message.userId, 'router.menu'));
      } else if (conversation?.intent && this.intents.get(conversation.intent)) {
        const { handler } = this.intents.get(conversation.intent)!;
        const input = this.input(message, text, choice);
        ({ reply, next } = await this.step(
          conversation.intent,
          await handler.continue(input, conversation.state),
          message.userId,
        ));
      } else {
        const intent = choice?.startsWith(INTENT_CHOICE)
          ? choice.slice(INTENT_CHOICE.length)
          : await this.classify(message.userId, text);
        const entry = intent ? this.intents.get(intent) : undefined;
        if (entry) {
          ({ reply, next } = await this.step(
            entry.definition.id,
            await entry.handler.start(this.input(message, text, null)),
            message.userId,
          ));
        } else {
          ({ reply, next } = await this.menu(
            message.userId,
            this.gateway.configured && this.gateway.acceptsUserText
              ? 'router.not_understood'
              : 'router.use_menu',
          ));
        }
      }
    } catch (error) {
      this.logger.error(
        `Conversation step failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      ({ reply, next } = await this.menu(message.userId, 'router.error'));
    }
    await this.conversations.save(message.userId, message.channel, next, this.clock.now());
    await this.send(message, reply);
  }

  /** The stored conversation, or null when there is none or it has been idle too long. */
  private async current(message: InboundMessage): Promise<Conversation | null> {
    const conversation = await this.conversations.load(message.userId, message.channel);
    if (!conversation) return null;
    const idleMinutes = await this.config.get(ConversationIdleMinutesSetting);
    const idleMs = this.clock.now().getTime() - conversation.updatedAt.getTime();
    return idleMs > idleMinutes * 60_000 ? null : conversation;
  }

  private input(message: InboundMessage, text: string, choice: string | null): IntentInput {
    return { userId: message.userId, channel: message.channel, text, choice };
  }

  /** The intent free text means, when a model may read it and is sure enough; otherwise null. */
  private async classify(userId: string, text: string): Promise<string | null> {
    if (!text || !this.gateway.configured || !this.gateway.acceptsUserText) return null;
    const available = await this.intents.availableTo(userId);
    if (available.length === 0) return null;
    const result = await this.gateway.run(
      ClassifyIntentV1,
      { intents: available.map(({ id, description }) => ({ id, description })), text },
      { userId },
    );
    if (result.status !== 'ok' || !result.output.intent) return null;
    if (!available.some((intent) => intent.id === result.output.intent)) return null;
    const threshold = await this.config.get(IntentThresholdSetting);
    return result.output.confidence >= threshold ? result.output.intent : null;
  }

  private async step(
    intent: string,
    step: IntentStep,
    userId: string,
  ): Promise<{ reply: OutboundMessage; next: Omit<Conversation, 'updatedAt'> }> {
    if (step.done) {
      // Back to the menu: the closing reply carries the menu's buttons.
      const choices = this.menuChoices(await this.intents.availableTo(userId));
      return {
        reply: { ...step.reply, choices },
        next: { intent: null, state: null, offered: offered(choices) },
      };
    }
    const choices = [...(step.reply.choices ?? []), menuButton];
    return {
      reply: { ...step.reply, choices },
      next: { intent, state: step.state, offered: offered(choices) },
    };
  }

  private async menu(
    userId: string,
    template: 'router.menu' | 'router.not_understood' | 'router.use_menu' | 'router.error',
  ): Promise<{ reply: OutboundMessage; next: Omit<Conversation, 'updatedAt'> }> {
    const available = await this.intents.availableTo(userId);
    if (available.length === 0) {
      return {
        reply: { template: 'channels.services_coming', params: {} },
        next: { intent: null, state: null, offered: [] },
      };
    }
    const choices = this.menuChoices(available);
    return {
      reply: { template, params: {}, choices },
      next: { intent: null, state: null, offered: offered(choices) },
    };
  }

  private menuChoices(available: readonly IntentDefinition[]): MessageChoice[] {
    return available.map((intent) => ({
      id: `${INTENT_CHOICE}${intent.id}`,
      label: { template: intent.menuLabel, params: {} },
    }));
  }

  private async send(message: InboundMessage, reply: OutboundMessage): Promise<void> {
    try {
      await this.channels.get(message.channel).send(message.address, reply);
    } catch (error) {
      this.logger.warn(
        `Could not reply on ${message.channel}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}

function offered(choices: readonly MessageChoice[]): OfferedChoice[] {
  return choices.map((choice) => ({ id: choice.id, label: messageText(choice.label) }));
}
