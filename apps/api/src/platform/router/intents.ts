import { Injectable } from '@nestjs/common';
import type { OutboundMessage } from '../channels/channel';

/** JSON a handler keeps between steps of a conversation (stored in PostgreSQL). */
export type ConversationState =
  string | number | boolean | null | ConversationState[] | { [key: string]: ConversationState };

/**
 * Something a person can ask for through a channel, e.g. a certificate. Static, so the agent test
 * set and the eval script can list intents without starting the application (`intents.catalog.ts`).
 */
export interface IntentDefinition {
  /** `<slug>.<name>`, e.g. `letters.request`. */
  id: string;
  /** Message key of the menu button. */
  menuLabel: string;
  /**
   * One English line for the classifier: what a person wants when they mean this. Part of the
   * prompt, so changing it changes routing: rerun the agent test set.
   */
  description: string;
  /** Menu position; lower first. */
  order: number;
}

export function defineIntent(definition: IntentDefinition): IntentDefinition {
  if (!/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(definition.id))
    throw new Error(`Invalid intent id "${definition.id}"`);
  return definition;
}

/** What the person sent, as the handler sees it. */
export interface IntentInput {
  userId: string;
  channel: string;
  text: string;
  /** Id of the offered choice the text matches (a tapped button), or null for typed text. */
  choice: string | null;
}

/** The handler's answer: a reply, and either the end of the conversation or state to keep. */
export type IntentStep =
  | { done: true; reply: OutboundMessage }
  | { done: false; reply: OutboundMessage; state: ConversationState };

/**
 * The pack side of an intent. Runs as the requesting user (rule 11); checks its own business
 * rules (e.g. still employed) on every step. Writes only through its module's commands.
 */
export interface IntentHandler {
  /** Whether the intent is in this user's menu (default: yes). */
  available?(userId: string): Promise<boolean>;
  start(input: IntentInput): Promise<IntentStep>;
  continue(input: IntentInput, state: ConversationState): Promise<IntentStep>;
}

/** Intents by id. Packs register theirs as they register approval types; the platform knows none. */
@Injectable()
export class IntentRegistry {
  private readonly intents = new Map<
    string,
    { definition: IntentDefinition; handler: IntentHandler }
  >();

  register(definition: IntentDefinition, handler: IntentHandler): void {
    if (this.intents.has(definition.id))
      throw new Error(`Intent ${definition.id} is already registered`);
    this.intents.set(definition.id, { definition, handler });
  }

  get(id: string): { definition: IntentDefinition; handler: IntentHandler } | undefined {
    return this.intents.get(id);
  }

  /** The intents this user may use, in menu order. */
  async availableTo(userId: string): Promise<IntentDefinition[]> {
    const entries = [...this.intents.values()].sort(
      (a, b) =>
        a.definition.order - b.definition.order || a.definition.id.localeCompare(b.definition.id),
    );
    const available: IntentDefinition[] = [];
    for (const { definition, handler } of entries) {
      if (!handler.available || (await handler.available(userId))) available.push(definition);
    }
    return available;
  }
}
