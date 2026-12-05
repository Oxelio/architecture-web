// @file apps/api/src/composition-root/application.module.ts

import {
  AcceptAuditEntryUseCase,
  AuditAcceptanceEventHandler,
  AuditIntegrationEventHandler,
  type AuditQueriesApplication,
  type AuditRetention,
  createAuditAccountExporter,
  createAuditEventConsumer,
  createAuditQueries,
  createAuditRetention,
} from "@architecture/audit/application";
import {
  type AuditDatabase,
  KyselyAuditRepositoryAdapter,
} from "@architecture/audit-persistence-kysely";
import { Sha256AuditPseudonymizerAdapter } from "@architecture/audit-sha256";
import type {
  IamApplication,
  PublishedConfigurationReader,
  SecurityEventRecorder,
} from "@architecture/iam/application";
import type { ProtectedResource } from "@architecture/iam/domain";
import { NodemailerEmailSenderAdapter } from "@architecture/iam-email-nodemailer";
import {
  type IamDatabase,
  KyselyAccountRecipientReader,
  KyselyDeliveryEligibilityReader,
  KyselyUserAdapter,
} from "@architecture/iam-persistence-kysely";
import {
  IntegrationEventRouter,
  OutboxWorker,
} from "@architecture/messaging/application";
import {
  KyselyOutboxRepositoryAdapter,
  KyselyOutboxWriterAdapter,
  type MessagingDatabase,
} from "@architecture/messaging-persistence-kysely";
import { startBackgroundPolling } from "@architecture/node-runtime";
import {
  createAsynchronousNotifications,
  createInteractiveNotifications,
  type InteractiveNotificationsApplication,
  type NotificationDelivery,
} from "@architecture/notifications/application";
import { NodemailerNotificationDeliveryAdapter } from "@architecture/notifications-delivery-nodemailer";
import { SlackWebhookNotificationDeliveryAdapter } from "@architecture/notifications-delivery-slack-webhook";
import { SmsWebhookNotificationDeliveryAdapter } from "@architecture/notifications-delivery-sms-webhook";
import {
  KyselyNotificationPreferenceRepositoryAdapter,
  KyselyNotificationRepositoryAdapter,
  type NotificationDatabase,
} from "@architecture/notifications-persistence-kysely";

import { IamAuditAccessAdapter } from "#adapters/audit/iam-audit-access.adapter";
import type { OAuthProvider } from "#adapters/iam/oauth-provider";
import { createMcpResource } from "#adapters/mcp/mcp-resource";
import { IamNotificationRecipientDirectoryAdapter } from "#adapters/notifications/iam-notification-recipient-directory.adapter";
import { loadConfig } from "#config/app.config";
import { loadMcpOptions, type McpOptions } from "#config/mcp.config";
import { loadOAuthOptions } from "#config/oauth.config";

import { createDatabase } from "./database.module.js";
import { buildIamModule } from "./iam.module.js";
import { createRedis } from "./redis.module.js";

export interface ApplicationModule {
  readonly iam: IamApplication;
  readonly securityEvents: SecurityEventRecorder;
  readonly configuration: PublishedConfigurationReader;
  readonly audit: AuditRetention;
  readonly auditQueries: AuditQueriesApplication;
  readonly notifications: InteractiveNotificationsApplication;
  readonly outboxWorker: OutboxWorker;
  readonly oauth?: OAuthProvider | undefined;
  readonly mcp?: McpOptions | undefined;
  readonly webOrigin: string;

  dispose(): Promise<void>;
}

export async function buildApplicationModule(
  delegatedResources: readonly ProtectedResource[] = [],
): Promise<ApplicationModule> {
  const config = loadConfig();
  const webOrigin = new URL(process.env["WEB_ORIGIN"] ?? config.smtp.verifyUrl)
    .origin;
  const oauth = loadOAuthOptions(
    process.env["DELEGATED_OAUTH_CONFIG"],
    process.env["TRUST_PROXY"] === "true",
  );
  const mcp = loadMcpOptions(process.env["MCP_CONFIG"], oauth);
  const mcpResource = mcp && createMcpResource(mcp.resourceUri);
  if (
    mcpResource &&
    delegatedResources.some(
      ({ id, uri }) => id === mcpResource.id || uri === mcpResource.uri,
    )
  ) {
    throw new Error("Invalid MCP configuration");
  }

  const db = createDatabase(config.database);
  let disconnectRedis: (() => void) | undefined;
  try {
    const redis = createRedis(config.redis);
    disconnectRedis = () => redis.disconnect();
    const email = new NodemailerEmailSenderAdapter(
      config.smtp.host,
      config.smtp.port,
      config.smtp.username,
      config.smtp.password,
      config.smtp.from,
      config.smtp.verifyUrl,
    );
    const messagingDb = db.$pickTables<keyof MessagingDatabase>();
    const auditDb = db.$pickTables<keyof AuditDatabase>();
    const notificationDb = db.$pickTables<keyof NotificationDatabase>();
    const iamDb = db.$pickTables<keyof IamDatabase>();
    const outbox = new KyselyOutboxWriterAdapter(messagingDb);
    const pseudonymizer = new Sha256AuditPseudonymizerAdapter();
    const acceptance = new AcceptAuditEntryUseCase(outbox, pseudonymizer);
    const auditRepository = new KyselyAuditRepositoryAdapter(auditDb);
    const auditEvents = createAuditEventConsumer(
      auditRepository,
      pseudonymizer,
    );
    const audit = createAuditRetention(auditRepository);
    const iamModule = await buildIamModule(
      db,
      redis,
      email,
      outbox,
      createAuditAccountExporter(auditRepository),
      acceptance,
      {
        encryptionKey: config.security.encryptionKey,
        recoveryUrl: config.smtp.recoveryUrl,
        deletionCancellationUrl: config.smtp.deletionCancellationUrl,
        oauth,
        delegatedResources: mcpResource
          ? [...delegatedResources, mcpResource]
          : delegatedResources,
      },
    );
    const deliveries: NotificationDelivery[] = [
      new NodemailerNotificationDeliveryAdapter(
        config.smtp.host,
        config.smtp.port,
        config.smtp.username,
        config.smtp.password,
        config.smtp.from,
      ),
    ];
    if (config.notifications.slackWebhookUrl) {
      deliveries.push(
        new SlackWebhookNotificationDeliveryAdapter(
          config.notifications.slackWebhookUrl,
        ),
      );
    }
    if (config.notifications.smsWebhookUrl) {
      deliveries.push(
        new SmsWebhookNotificationDeliveryAdapter(
          config.notifications.smsWebhookUrl,
        ),
      );
    }
    const notificationStores = {
      notificationRepository: new KyselyNotificationRepositoryAdapter(
        notificationDb,
      ),
      preferenceRepository: new KyselyNotificationPreferenceRepositoryAdapter(
        notificationDb,
      ),
    };
    const notifications = createInteractiveNotifications(notificationStores);
    const asynchronousNotifications = createAsynchronousNotifications({
      ...notificationStores,
      recipientDirectory: new IamNotificationRecipientDirectoryAdapter(
        new KyselyAccountRecipientReader(iamDb),
        new KyselyDeliveryEligibilityReader(iamDb),
      ),
      deliveries,
    });
    const router = new IntegrationEventRouter([
      new AuditAcceptanceEventHandler(auditEvents),
      new AuditIntegrationEventHandler(auditEvents, {
        getRetentionDays: async () =>
          (await iamModule.configuration.readPublished()).values.audit
            .retentionDays,
      }),
      asynchronousNotifications.integrationEventHandler,
    ]);
    const auditQueries = createAuditQueries({
      repository: auditRepository,
      acceptance,
      access: new IamAuditAccessAdapter(
        new KyselyUserAdapter(iamDb),
        iamModule.configuration,
      ),
    });
    const outboxWorker = new OutboxWorker(
      new KyselyOutboxRepositoryAdapter(messagingDb),
      router,
    );
    const stopping = new AbortController();
    const stopOutbox = startBackgroundPolling(
      () => outboxWorker.drain(50, stopping.signal),
      () => {
        console.error("Outbox polling failed");
      },
    );
    const stopNotifications = startBackgroundPolling(
      () =>
        asynchronousNotifications.deliverPending.execute({
          signal: stopping.signal,
        }),
      () => {
        console.error("Notification delivery polling failed");
      },
    );
    const stopAudit = startBackgroundPolling(
      () => audit.purge(),
      (error) => {
        console.error("Audit retention polling failed", error);
      },
      3_600_000,
    );
    const stopOAuthRetention =
      iamModule.oauth &&
      startBackgroundPolling(
        iamModule.oauth.purgeExpired,
        () => {
          console.error("OAuth protocol retention poll failed");
        },
        60_000,
      );

    return {
      iam: iamModule.iam,
      configuration: iamModule.configuration,
      securityEvents: iamModule.securityEvents,
      audit,
      auditQueries,
      notifications,
      outboxWorker,
      oauth: iamModule.oauth,
      mcp,
      webOrigin,

      async dispose() {
        stopping.abort();
        const stopped = await Promise.allSettled([
          stopOutbox(),
          stopNotifications(),
          stopAudit(),
          stopOAuthRetention?.(),
        ]);
        const closed = await Promise.allSettled([redis.quit(), db.destroy()]);
        const failures = [...stopped, ...closed]
          .filter((result) => result.status === "rejected")
          .map((result) => result.reason as unknown);
        if (failures.length) {
          throw new AggregateError(
            failures,
            "Application resource cleanup failed",
          );
        }
      },
    };
  } catch (error) {
    disconnectRedis?.();
    try {
      await db.destroy();
    } catch (cleanupError) {
      throw new AggregateError(
        [error, cleanupError],
        "Application initialization and cleanup failed",
      );
    }
    throw error;
  }
}
