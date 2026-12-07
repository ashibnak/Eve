import { Global, Module } from '@nestjs/common';
import { SettingsRegistry } from '../config/settings';
import { ConversationStore } from './conversations';
import { IntentRegistry } from './intents';
import { RouterService } from './router.service';
import { ConversationIdleMinutesSetting, IntentThresholdSetting } from './settings';

/** Conversations and intent routing for linked users on every channel (S13). */
@Global()
@Module({
  providers: [IntentRegistry, ConversationStore, RouterService],
  exports: [IntentRegistry],
})
export class RouterModule {
  constructor(settings: SettingsRegistry) {
    settings.register(IntentThresholdSetting, ConversationIdleMinutesSetting);
  }
}
