import { Global, Logger, Module } from '@nestjs/common';
import { llmEndpointFromEnv } from './client';
import { LLM_ENDPOINT, LlmGateway } from './llm.gateway';

/** The model gateway (S13). With no `EVE_LLM_URL` there is no model and everything works by menu. */
@Global()
@Module({
  providers: [
    {
      provide: LLM_ENDPOINT,
      useFactory: () => {
        const endpoint = llmEndpointFromEnv();
        if (endpoint)
          new Logger('LlmModule').log(
            `Model gateway enabled (${endpoint.model}, ${endpoint.local ? 'local' : 'external'})`,
          );
        return endpoint;
      },
    },
    LlmGateway,
  ],
  exports: [LlmGateway],
})
export class LlmModule {}
