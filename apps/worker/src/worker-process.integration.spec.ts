import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { fileURLToPath } from "node:url";

import { AUDIT_ACCEPTANCE_TOPIC } from "@architecture/audit/application";
import {
  KyselyOutboxWriterAdapter,
  type MessagingDatabase,
} from "@architecture/messaging-persistence-kysely";
import { createPostgresDatabase } from "@architecture/postgres-runtime";
import { prepareDatabase } from "@architecture/postgres-runtime/preparation";
import { sql } from "kysely";
import { expect, it, vi } from "vitest";

import { collectProgress } from "./progress.js";

const integrationUrl = process.env["IAM_INTEGRATION_DATABASE_URL"];

it.skipIf(!integrationUrl)(
  "processes durable entries with the API and Redis outside its configuration",
  async () => {
    const url = new URL(integrationUrl ?? "");
    if (!url.pathname.startsWith("/iam_refactor_test")) {
      throw new Error("Expected disposable integration database");
    }
    const suffix = randomUUID().replaceAll("-", "");
    const database = `iam_refactor_test_exec_${suffix}`;
    const api = { user: `api_${suffix}`, password: randomUUID() };
    const worker = { user: `worker_${suffix}`, password: randomUUID() };
    const admin = createPostgresDatabase({ connectionString: url.href });
    const testUrl = new URL(url);
    testUrl.pathname = "/" + database;
    const owner = createPostgresDatabase({
      connectionString: testUrl.href,
      max: 1,
    });
    try {
      await sql`create database ${sql.id(database)}`.execute(admin);
      await prepareDatabase(owner, { api, worker });
      const eventId = randomUUID();
      await new KyselyOutboxWriterAdapter(
        owner.$pickTables<keyof MessagingDatabase>(),
      ).append([
        {
          eventId,
          topic: AUDIT_ACCEPTANCE_TOPIC,
          version: 1,
          aggregateId: eventId,
          occurredAt: new Date(),
          context: { actorType: "system" },
          payload: {
            type: "fixture.independent",
            result: "success",
            metadata: { safe: "payload-sentinel" },
            retentionDays: 30,
          },
        },
      ]);
      const entry = fileURLToPath(new URL("../dist/main.js", import.meta.url));
      const child = spawn(process.execPath, [entry], {
        env: {
          SYSTEMROOT: process.env["SYSTEMROOT"],
          WORKER_DATABASE_HOST: testUrl.hostname,
          WORKER_DATABASE_PORT: testUrl.port,
          WORKER_DATABASE_NAME: database,
          WORKER_DATABASE_USER: worker.user,
          WORKER_DATABASE_PASSWORD: worker.password,
          WORKER_SMTP_HOST: "127.0.0.1",
          WORKER_SMTP_PORT: "1",
          WORKER_SMTP_USERNAME: "smtp-fixture",
          WORKER_SMTP_PASSWORD: "smtp-sentinel",
          WORKER_SMTP_FROM_ADDRESS: "fixture@example.test",
          WORKER_NOTIFICATION_CHANNELS: "email",
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      const exited = once(child, "exit");
      let output = "";
      child.stdout.on("data", (chunk) => {
        output += String(chunk);
      });
      child.stderr.on("data", (chunk) => {
        output += String(chunk);
      });
      try {
        await vi.waitFor(
          () => {
            expect(output).toContain("worker.started");
            expect(output).toContain("worker.audit.purge_succeeded");
          },
          { timeout: 8_000 },
        );
        await vi.waitFor(
          async () => {
            const settled = await owner
              .selectFrom("messaging_outbox")
              .select("status")
              .where("id", "=", eventId)
              .executeTakeFirstOrThrow();
            expect(settled.status).toBe("published");
          },
          { timeout: 8_000 },
        );
        expect(
          await owner
            .selectFrom("audit_events")
            .select("type")
            .where("id", "=", eventId)
            .executeTakeFirstOrThrow(),
        ).toEqual({ type: "fixture.independent" });
        expect(child.exitCode).toBeNull();

        const restricted = createPostgresDatabase({
          ...worker,
          host: url.hostname,
          port: Number(url.port),
          database,
          max: 1,
        });
        try {
          const progress = await collectProgress(
            restricted,
            new AbortController().signal,
          );
          expect(progress).toMatchObject({
            outbox: { succeeded: 1, due: 0 },
            notifications: { succeeded: 0, due: 0 },
          });
          expect(JSON.stringify(progress)).not.toContain("payload-sentinel");
        } finally {
          await restricted.destroy();
        }
        expect(output).not.toContain("payload-sentinel");
        expect(output).not.toContain("smtp-sentinel");
        if (process.platform !== "win32") {
          child.kill("SIGTERM");
          expect(await exited).toEqual([0, null]);
          expect(output).toContain("worker.stopped");
        }
      } finally {
        if (child.exitCode === null && child.signalCode === null) {
          child.kill("SIGKILL");
        }
        await exited;
      }
    } finally {
      await owner.destroy();
      try {
        await sql`drop database if exists ${sql.id(database)}`.execute(admin);
        await sql`drop role if exists ${sql.id(worker.user)}, ${sql.id(api.user)}`.execute(
          admin,
        );
      } finally {
        await admin.destroy();
      }
    }
  },
  30_000,
);
