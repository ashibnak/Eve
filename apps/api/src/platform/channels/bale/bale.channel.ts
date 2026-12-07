import { type Channel, messageText, type OutboundDocument, type OutboundMessage } from '../channel';
import type { BaleClient, ReplyMarkup } from './bale.client';

export { messageText };

/** Choices as a reply keyboard, one button per row (Persian labels can be long). */
export function choicesKeyboard(message: OutboundMessage): ReplyMarkup | undefined {
  if (!message.choices?.length) return undefined;
  return {
    keyboard: message.choices.map((choice) => [{ text: messageText(choice.label) }]),
    resize_keyboard: true,
  };
}

/** Bale (S12): the address is the user's private chat id with the bot. */
export class BaleChannel implements Channel {
  readonly kind = 'bale';

  constructor(private readonly client: BaleClient) {}

  async send(address: string, message: OutboundMessage): Promise<void> {
    await this.client.sendMessage(address, messageText(message), choicesKeyboard(message));
  }

  async sendDocument(address: string, document: OutboundDocument): Promise<void> {
    await this.client.sendDocument(
      address,
      document.content,
      document.fileName,
      document.caption ? messageText(document.caption) : undefined,
    );
  }
}
