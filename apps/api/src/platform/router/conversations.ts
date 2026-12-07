import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../db/prisma.service';
import type { ConversationState } from './intents';

/** A choice as offered: its id and the label exactly as the person saw it. */
export interface OfferedChoice {
  id: string;
  label: string;
}

export interface Conversation {
  intent: string | null;
  state: ConversationState;
  offered: OfferedChoice[];
  updatedAt: Date;
}

const OfferedSchema = z.array(z.object({ id: z.string(), label: z.string() }));

/** Where each user's conversation on a channel stands (table `router_conversation`). */
@Injectable()
export class ConversationStore {
  constructor(private readonly prisma: PrismaService) {}

  async load(userId: string, channel: string): Promise<Conversation | null> {
    const row = await this.prisma.routerConversation.findUnique({
      where: { userId_channel: { userId, channel } },
    });
    if (!row) return null;
    const offered = OfferedSchema.safeParse(row.offered);
    return {
      intent: row.intent,
      state: (row.state ?? null) as ConversationState,
      offered: offered.success ? offered.data : [],
      updatedAt: row.updatedAt,
    };
  }

  async save(
    userId: string,
    channel: string,
    conversation: Omit<Conversation, 'updatedAt'>,
    now: Date,
  ): Promise<void> {
    const state =
      conversation.state === null ? Prisma.DbNull : (conversation.state as Prisma.InputJsonValue);
    const data = {
      intent: conversation.intent,
      state,
      offered: conversation.offered as unknown as Prisma.InputJsonValue,
      updatedAt: now,
    };
    await this.prisma.routerConversation.upsert({
      where: { userId_channel: { userId, channel } },
      create: { userId, channel, ...data },
      update: data,
    });
  }
}
