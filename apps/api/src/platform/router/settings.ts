import { z } from 'zod';
import { defineSetting } from '../config/settings';

/** Below this confidence the classifier's answer is ignored and the person gets the menu. */
export const IntentThresholdSetting = defineSetting({
  key: 'platform.router.intent_threshold',
  schema: z.number().min(0).max(1),
  scope: 'customer',
  default: 0.7,
});

/** A conversation left this long goes back to the menu; the next message starts afresh. */
export const ConversationIdleMinutesSetting = defineSetting({
  key: 'platform.router.idle_minutes',
  schema: z.number().int().min(1).max(1440),
  scope: 'customer',
  default: 30,
});
