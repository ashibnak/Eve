import { Module } from '@nestjs/common';
import { jurisdiction as ir } from '@eve/jurisdiction-ir';
import { ApprovalsModule } from './platform/approvals/approvals.module';
import { AuditModule } from './platform/audit/audit.module';
import { AuthModule } from './platform/auth/auth.module';
import { ChannelLinkingModule } from './platform/channels/channel-linking.module';
import { ChannelsModule } from './platform/channels/channels.module';
import { CompanyModule } from './platform/company/company.module';
import { ConnectorsModule } from './platform/connectors/connectors.module';
import { PlatformConfigModule } from './platform/config/config.module';
import { ContextModule } from './platform/context/context.module';
import { DbModule } from './platform/db/db.module';
import { DocumentsModule } from './platform/documents/documents.module';
import { EventsModule } from './platform/events/events.module';
import { FilesModule } from './platform/files/files.module';
import { HealthModule } from './platform/health/health.module';
import { JobsModule } from './platform/jobs/jobs.module';
import { JurisdictionModule } from './platform/jurisdiction/jurisdiction.module';
import { LlmModule } from './platform/llm/llm.module';
import { LoggingModule } from './platform/logging/logging.module';
import { RouterModule } from './platform/router/router.module';
import { RulesModule } from './platform/rules/rules.module';
import { ScopeModule } from './platform/scope/scope.module';
import { UsageModule } from './platform/usage/usage.module';
import { OrgModule } from './packs/hr/org/org.module';
import { PeopleModule } from './packs/hr/people/people.module';

@Module({
  imports: [
    LoggingModule,
    DbModule,
    ContextModule,
    AuditModule,
    JobsModule,
    EventsModule,
    PlatformConfigModule,
    // R1 ships the Iran pack only; more countries are more packs (ADR-010).
    JurisdictionModule.forRoot([ir]),
    CompanyModule,
    ChannelsModule,
    ScopeModule,
    AuthModule,
    ChannelLinkingModule,
    ApprovalsModule,
    RulesModule,
    FilesModule,
    ConnectorsModule,
    DocumentsModule,
    UsageModule,
    LlmModule,
    RouterModule,
    HealthModule,
    // HR Ops pack (ADR-001): domain modules on top of the platform.
    PeopleModule,
    OrgModule,
  ],
})
export class AppModule {}
