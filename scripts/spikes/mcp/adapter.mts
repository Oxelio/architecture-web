import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from "@modelcontextprotocol/ext-apps/server";
import { NodeStreamableHTTPServerTransport } from "@modelcontextprotocol/node";
import { McpServer } from "@modelcontextprotocol/server";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";

import type { ApplicationModule } from "../../../apps/api/src/composition-root/application.module.js";

import {
  initialClientPermission,
  permissions,
  type startFixture,
} from "./fixture.mjs";

type Fixture = Awaited<ReturnType<typeof startFixture>>;
type Permission = (typeof permissions)[keyof typeof permissions];
type Denial =
  | "invalid_token"
  | "insufficient_scope"
  | "permission_unavailable"
  | "temporarily_unavailable";
type Admission = { accountId: string } | Denial;
type AdmissionChallenge = (
  permission: Permission,
  reason: Denial,
) => string | undefined;

export const toolPermissions = new Map<string, Permission>([
  ["get_my_account", permissions.account],
  ["get_notification_preferences", permissions.read],
  ["set_notification_preference", permissions.write],
]);
export const viewUri = "ui://mcp-feasibility/preferences.html";
const channels = ["email", "slack", "sms"] as const;
const noArguments = z.strictObject(
  {},
  { error: "This tool accepts no arguments." },
);
const preferenceInput = z.strictObject(
  {
    channel: z.enum(channels, { error: "Choose email, Slack or SMS." }),
    enabled: z.boolean({ error: "Supply the desired enabled state." }),
  },
  { error: "Supply only the channel and desired enabled state." },
);

// Feasibility seam only. A production classification belongs inside the OAuth adapter.
async function classify(
  { module, resource }: Fixture,
  bearer: string | undefined,
  permission: Permission,
  audit = true,
): Promise<Admission> {
  if (!bearer) return "invalid_token";
  const oauth = module.oauth;
  try {
    let subjectId: string | undefined;
    const outcome = await oauth.transactions.run(
      "shared",
      performance.now() + 4_000,
      async (tx) => {
        const token = await new oauth.artifacts.adapter("AccessToken").find(
          bearer,
        );
        if (!token?.grantId || token.aud !== resource.uri)
          return "invalid_token";
        const family = await oauth.artifacts.family(token.grantId);
        if (
          !family ||
          token.accountId !== family.account_id ||
          family.resource.id !== resource.id ||
          family.resource.uri !== resource.uri
        ) {
          return "invalid_token";
        }
        subjectId = family.account_id;
        const scope =
          typeof token.scope === "string" ? token.scope.split(/\s+/u) : [];
        // The IAM authority evaluates current generations once under its shared fence.
        const current = await oauth.authority.currentEntitlements(
          tx.reader,
          family.authority,
        );
        const effective = current.filter(({ code }) => scope.includes(code));
        if (effective.length === 0) return "invalid_token";
        if (effective.some(({ code }) => code === permission)) {
          return { accountId: family.authority.accountId };
        }
        const client = await tx.reader.client(family.authority.clientId);
        return client?.policyFor(resource)?.optional.includes(permission)
          ? "insufficient_scope"
          : "permission_unavailable";
      },
    );
    if (audit && typeof outcome === "string") {
      await module.securityEvents.record(
        "iam.delegated-authorization-denied",
        "denied",
        {
          actorType: subjectId ? "user" : "anonymous",
          ...(subjectId && { actorId: subjectId, subjectId }),
        },
        { reason: "resource_admission_denied" },
      );
    }
    return outcome;
  } catch {
    return "temporarily_unavailable";
  }
}

const descriptions = {
  invalid_token: "Connect an authorized account to continue.",
  insufficient_scope: "The connection does not have the requested permission.",
  permission_unavailable:
    "The connection does not have the requested permission.",
  temporarily_unavailable: "The account service is temporarily unavailable.",
} as const;

function challenge(
  metadata: string,
  permission: Permission,
  reason: Denial,
  credentialPresented: boolean,
) {
  if (reason !== "invalid_token" && reason !== "insufficient_scope")
    return undefined;
  const scope =
    reason === "invalid_token" ? initialClientPermission : permission;
  const hint = `Bearer resource_metadata="${metadata}", scope="${scope}"`;
  if (reason === "invalid_token" && !credentialPresented) return hint;
  return `${hint}, error="${reason}", error_description="${descriptions[reason]}"`;
}

function denied(reason: Denial, hint?: string) {
  return {
    isError: true,
    content: [{ type: "text" as const, text: descriptions[reason] }],
    ...(hint && {
      _meta: {
        "mcp/www_authenticate": [hint],
      },
    }),
  };
}

function success(data: Record<string, unknown>) {
  return {
    structuredContent: data,
    content: [{ type: "text" as const, text: JSON.stringify(data) }],
  };
}

function declaredScope(permission: Permission) {
  return [{ type: "oauth2", scopes: [permission] }] as const;
}

function buildMcpServer(
  module: ApplicationModule,
  html: string,
  authorize: (permission: Permission) => Promise<Admission>,
  canChangePreferences: () => Promise<boolean>,
  authorizationChallenge: AdmissionChallenge,
) {
  const mcp = new McpServer({
    name: "architecture-web-mcp-feasibility",
    version: "0.0.0",
  });
  function guarded<Input>(
    permission: Permission,
    execute: (
      accountId: string,
      input: Input,
    ) => Promise<Record<string, unknown>>,
  ) {
    return async (input: Input) => {
      try {
        const result = await authorize(permission);
        if (typeof result === "string")
          return denied(result, authorizationChallenge(permission, result));
        return success(await execute(result.accountId, input));
      } catch {
        return denied("temporarily_unavailable");
      }
    };
  }
  registerAppResource(
    mcp,
    "Preferences",
    viewUri,
    {
      mimeType: RESOURCE_MIME_TYPE,
      _meta: { ui: { csp: { connectDomains: [], resourceDomains: [] } } },
    },
    () => ({
      contents: [{ uri: viewUri, mimeType: RESOURCE_MIME_TYPE, text: html }],
    }),
  );

  mcp.registerTool(
    "get_my_account",
    {
      description: "Read a minimal summary of your own account.",
      inputSchema: noArguments,
      annotations: { readOnlyHint: true },
      _meta: { securitySchemes: declaredScope(permissions.account) },
    },
    guarded(permissions.account, async (accountId) => {
      const result = await module.iam.accounts.getCurrentAccount.execute({
        actorUserId: accountId,
      });
      if (!result.success) throw new Error("Account unavailable");
      const { loginIdentifiers, email, isEmailVerified, createdAt } =
        result.value;
      const username = loginIdentifiers.find(
        ({ kind }) => kind === "username",
      )?.value;
      return {
        identifier: username ?? "••••@••••",
        ...(email && { emailVerified: isEmailVerified }),
        creationDate: createdAt.slice(0, 10),
      };
    }),
  );

  registerAppTool(
    mcp,
    "get_notification_preferences",
    {
      description:
        "Read your optional notification preferences. Preferences do not promise delivery or suppress mandatory notices.",
      inputSchema: noArguments,
      annotations: { readOnlyHint: true },
      _meta: {
        securitySchemes: declaredScope(permissions.read),
        ui: { resourceUri: viewUri },
      },
    },
    guarded(permissions.read, async (accountId) => {
      const result = await module.notifications.getPreferences.execute({
        actorUserId: accountId,
      });
      if (!result.success) throw new Error("Preferences unavailable");
      return {
        canChange: await canChangePreferences(),
        preferences: channels.map((channel) => ({
          channel,
          enabled:
            result.value.find((item) => item.channel === channel)?.enabled ??
            true,
        })),
      };
    }),
  );

  mcp.registerTool(
    "set_notification_preference",
    {
      description:
        "Only when the user asks, set one optional channel to the explicit desired state.",
      inputSchema: preferenceInput,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
      },
      _meta: { securitySchemes: declaredScope(permissions.write) },
    },
    guarded(
      permissions.write,
      async (accountId, input: z.infer<typeof preferenceInput>) => {
        const result = await module.notifications.updatePreference.execute({
          actorUserId: accountId,
          ...input,
        });
        if (!result.success) throw new Error("Preference save failed");
        return { channel: input.channel, enabled: input.enabled };
      },
    ),
  );

  return mcp;
}

const namedCall = z.object({
  method: z.literal("tools/call"),
  params: z.object({ name: z.string() }),
});
const initializeCall = z.object({ method: z.literal("initialize") });
const httpStatus = {
  invalid_token: 401,
  insufficient_scope: 403,
  permission_unavailable: 403,
  temporarily_unavailable: 503,
};

function createEndpointHandler(
  fixture: Fixture,
  metadata: string,
  html: string,
  httpErrors: boolean,
) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const authorization = request.headers.authorization;
    const bearer = /^[Bb][Ee][Aa][Rr][Ee][Rr] ([A-Za-z\d._~-]{1,2048})$/u.exec(
      authorization ?? "",
    )?.[1];
    const call = namedCall.safeParse(request.body);
    const requested = call.success
      ? toolPermissions.get(call.data.params.name)
      : undefined;
    const protectedPermission =
      requested ??
      (initializeCall.safeParse(request.body).success
        ? initialClientPermission
        : undefined);
    const authorizationChallenge: AdmissionChallenge = (permission, reason) =>
      challenge(metadata, permission, reason, authorization !== undefined);
    const admission =
      httpErrors && protectedPermission
        ? await classify(fixture, bearer, protectedPermission)
        : undefined;
    if (protectedPermission && typeof admission === "string") {
      const hint = authorizationChallenge(protectedPermission, admission);
      if (hint) reply.header("WWW-Authenticate", hint);
      return reply.code(httpStatus[admission]).send({ error: admission });
    }
    const mcp = buildMcpServer(
      fixture.module,
      html,
      (permission) =>
        requested === permission && admission !== undefined
          ? Promise.resolve(admission)
          : classify(fixture, bearer, permission),
      async () =>
        typeof (await classify(fixture, bearer, permissions.write, false)) !==
        "string",
      authorizationChallenge,
    );
    const transport = new NodeStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    reply.hijack();
    reply.raw.setHeader("Cache-Control", "no-store");
    reply.raw.once("close", () => {
      void mcp.close().catch(() => undefined);
    });
    await mcp.connect(transport);
    await transport.handleRequest(request.raw, reply.raw, request.body);
  };
}

export async function mountProbe(
  fixture: Fixture,
  html: string,
  {
    challengeProfile = "tool-result",
    toolResultDiagnostic = false,
  }: {
    challengeProfile?: "http" | "tool-result";
    toolResultDiagnostic?: boolean;
  } = {},
) {
  const { api, issuer, resource } = fixture;
  const host = new URL(issuer).host;
  const metadataPath = "/.well-known/oauth-protected-resource/mcp";
  const metadata = issuer + metadataPath;
  await api.register((app, _options, registered) => {
    app.addHook("onRequest", (request, reply, done) => {
      reply.header("Cache-Control", "no-store");
      if (
        request.headers.host !== host ||
        request.protocol !== "https" ||
        (request.headers.origin !== undefined &&
          request.headers.origin !== issuer)
      ) {
        reply.code(403).send({ error: "invalid_origin" });
        return;
      }
      done();
    });
    app.get(metadataPath, { config: { cors: false } }, () => ({
      resource: resource.uri,
      authorization_servers: [issuer],
      scopes_supported: [initialClientPermission],
      bearer_methods_supported: ["header"],
    }));
    app.route({
      method: ["GET", "DELETE"],
      url: "/mcp",
      config: { cors: false },
      handler: (_request, reply) =>
        reply.header("Allow", "POST").code(405).send(),
    });
    const routeOptions = { bodyLimit: 8192, config: { cors: false } };
    app.post(
      "/mcp",
      routeOptions,
      createEndpointHandler(
        fixture,
        metadata,
        html,
        challengeProfile === "http",
      ),
    );
    // The local test compares the tool-result envelope on a fixed diagnostic route.
    if (toolResultDiagnostic) {
      app.post(
        "/spike-tool-result",
        routeOptions,
        createEndpointHandler(fixture, metadata, html, false),
      );
    }
    registered();
  });
}
