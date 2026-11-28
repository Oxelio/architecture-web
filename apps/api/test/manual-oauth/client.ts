import { createHash, randomBytes } from "node:crypto";

import type { ProtectedResource } from "@architecture/iam/domain";
import cookie from "@fastify/cookie";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import { z } from "zod";

const slot = z.enum(["old", "new"]);
const permission = z.enum(["read", "write"]);
const authorization = z.strictObject({
  clientId: z.string().trim().min(1).max(128),
  slot,
  scope: z.enum(["read", "read write"]),
});
const probe = z.strictObject({ slot, permission });
const refresh = z.strictObject({ slot });
const tokenReply = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  scope: z.string(),
});
const callback = z.object({
  state: z.string(),
  iss: z.string(),
  code: z.string().min(1).optional(),
  error: z.string().optional(),
});
const cookieName = "__Host-manual-oauth";
const slots = ["old", "new"] as const;
type Slot = z.infer<typeof slot>;
type Permission = z.infer<typeof permission>;
type Tokens = z.infer<typeof tokenReply>;
interface Pending {
  clientId: string;
  slot: Slot;
  state: string;
  verifier: string;
}
interface Family {
  clientId: string;
  tokens: Tokens;
}
interface ClientSession {
  clientId: string;
  families: Partial<Record<Slot, Family>>;
  pending?: Pending;
  result?: { success: boolean; description: string };
}

interface ClientOptions {
  readonly origin: string;
  readonly issuer: string;
  readonly resource: ProtectedResource;
  readonly admit: (input: {
    token: string;
    resourceId: string;
    permission: Permission;
  }) => Promise<boolean>;
  readonly fetch?: typeof fetch;
}

function randomValue() {
  return randomBytes(32).toString("base64url");
}

function escapeHtml(value: string): string {
  const entities: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  };
  return value.replace(/[&<>"']/gu, (character) => entities[character] ?? "");
}

function credentialControls(name: Slot, family?: Family) {
  const loaded = family
    ? `Client ${escapeHtml(family.clientId)}. Issued scope: ${escapeHtml(family.tokens.scope)}.`
    : "Empty slot.";
  const disabled = family ? "" : "disabled";
  return `<section><h2>${name === "old" ? "Old family" : "New family"}</h2><p>${loaded}</p>
    <form action="/admit" method="post">
      <input type="hidden" name="slot" value="${name}">
      <button name="permission" value="read" ${disabled}>Test read</button>
      <button name="permission" value="write" ${disabled}>Test write</button>
    </form>
    <form action="/refresh" method="post">
      <input type="hidden" name="slot" value="${name}">
      <button ${disabled}>Refresh this family</button>
    </form>
  </section>`;
}

function dashboard(session: ClientSession) {
  const result = session.result;
  let feedback = "";
  if (result) {
    const role = result.success ? "status" : "alert";
    const label = result.success ? "Success" : "Error";
    feedback = `<p role="${role}"><strong>${label}:</strong> ${escapeHtml(result.description)}</p>`;
  }

  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Manual OAuth client</title></head><body><main>
    <h1>Manual OAuth client</h1>
    ${feedback}
    <form action="/authorize" method="post">
      <fieldset><legend>Authorize a registered application</legend>
      <label>Public application ID <input name="clientId" value="${escapeHtml(session.clientId)}" maxlength="128" required></label>
      <label>Store credentials in <select name="slot"><option value="old">Old family</option><option value="new">New family</option></select></label>
      <p><button name="scope" value="read">Authorize read</button>
      <button name="scope" value="read write">Request read and optional write</button></p>
      </fieldset>
    </form>
    ${slots.map((name) => credentialControls(name, session.families[name])).join("")}
    </main></body></html>`;
}

function startAuthorization(
  options: ClientOptions,
  session: ClientSession,
  input: z.infer<typeof authorization>,
) {
  const state = randomValue();
  const verifier = randomValue();
  session.clientId = input.clientId;
  session.pending = {
    clientId: input.clientId,
    slot: input.slot,
    state,
    verifier,
  };
  delete session.result;
  const url = new URL("/auth", options.issuer);
  url.search = new URLSearchParams({
    client_id: input.clientId,
    redirect_uri: options.origin + "/callback",
    response_type: "code",
    resource: options.resource.uri,
    scope: input.scope,
    code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    state,
  }).toString();
  return url.href;
}

type Exchange = { tokens: Tokens } | { description: string };

async function requestTokens(
  options: ClientOptions,
  parameters: Record<string, string>,
): Promise<Exchange> {
  try {
    const response = await (options.fetch ?? fetch)(
      new URL("/token", options.issuer),
      {
        method: "POST",
        body: new URLSearchParams({
          ...parameters,
          resource: options.resource.uri,
        }),
        redirect: "error",
        signal: AbortSignal.timeout(8_000),
      },
    );
    if (response.status >= 500) {
      return { description: "The authorization service is unavailable." };
    }
    if (!response.ok) {
      return {
        description:
          "The authorization service refused the credential request.",
      };
    }
    return { tokens: tokenReply.parse(await response.json()) };
  } catch {
    return { description: "The credential request failed." };
  }
}

function result(
  reply: FastifyReply,
  session: ClientSession,
  success: boolean,
  description: string,
) {
  session.result = { success, description };
  return reply.redirect("/", 303);
}

function completeExchange(
  reply: FastifyReply,
  session: ClientSession,
  name: Slot,
  clientId: string,
  exchange: Exchange,
) {
  if ("description" in exchange) {
    return result(reply, session, false, exchange.description);
  }
  session.families[name] = { clientId, tokens: exchange.tokens };
  return result(reply, session, true, `Credentials saved in the ${name} slot.`);
}

export async function buildManualOAuthClient(options: ClientOptions) {
  const app = Fastify({ logger: false });
  const sessions = new Map<string, ClientSession>();
  await app.register(cookie);
  app.addContentTypeParser(
    "application/x-www-form-urlencoded",
    { parseAs: "string", bodyLimit: 2048 },
    (_request, body, done) =>
      done(null, Object.fromEntries(new URLSearchParams(String(body)))),
  );
  const host = new URL(options.origin).host;
  app.addHook("onRequest", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    reply.header("Referrer-Policy", "no-referrer");
    reply.header(
      "Content-Security-Policy",
      `default-src 'none'; form-action 'self' ${options.issuer}; frame-ancestors 'none'; base-uri 'none'`,
    );
    if (request.headers.host !== host) {
      return reply.code(400).send("Unexpected client host.");
    }
    if (
      request.method === "POST" &&
      request.headers.origin !== options.origin
    ) {
      return reply
        .code(403)
        .send("Open the local client before submitting a form.");
    }
  });
  app.setErrorHandler((_error, _request, reply) => {
    reply
      .code(500)
      .send("The local validation client could not complete the request.");
  });

  function findSession(request: FastifyRequest) {
    return sessions.get(request.cookies[cookieName] ?? "");
  }

  app.get("/", (request, reply) => {
    let session = findSession(request);
    if (!session) {
      const id = randomValue();
      session = { clientId: "", families: {} };
      sessions.set(id, session);
      reply.setCookie(cookieName, id, {
        secure: true,
        httpOnly: true,
        sameSite: "lax",
        path: "/",
      });
    }
    // A no-referrer form navigation sends Origin: null, which the POST guard rejects.
    return reply
      .header("Referrer-Policy", "strict-origin")
      .type("text/html; charset=utf-8")
      .send(dashboard(session));
  });

  app.post("/authorize", (request, reply) => {
    const session = findSession(request);
    if (!session) {
      return reply.redirect("/", 303);
    }
    const input = authorization.safeParse(request.body);
    if (!input.success) {
      return result(
        reply,
        session,
        false,
        "Enter a registered public application ID and choose a credential slot.",
      );
    }
    return reply.redirect(
      startAuthorization(options, session, input.data),
      303,
    );
  });

  app.get("/callback", async (request, reply) => {
    const session = findSession(request);
    if (!session) {
      return reply.redirect("/", 303);
    }
    const pending = session.pending;
    const received = callback.safeParse(request.query);
    if (
      !pending ||
      !received.success ||
      received.data.state !== pending.state ||
      received.data.iss !== options.issuer
    ) {
      return result(
        reply,
        session,
        false,
        "The callback does not match the authorization in this browser session.",
      );
    }
    delete session.pending;
    if (!received.data.code || received.data.error) {
      return result(
        reply,
        session,
        false,
        "Authorization was refused or cancelled.",
      );
    }
    const exchange = await requestTokens(options, {
      grant_type: "authorization_code",
      client_id: pending.clientId,
      redirect_uri: options.origin + "/callback",
      code: received.data.code,
      code_verifier: pending.verifier,
    });
    return completeExchange(
      reply,
      session,
      pending.slot,
      pending.clientId,
      exchange,
    );
  });

  app.post("/admit", async (request, reply) => {
    const session = findSession(request);
    if (!session) {
      return reply.redirect("/", 303);
    }
    const input = probe.safeParse(request.body);
    const family = input.success && session.families[input.data.slot];
    if (!input.success || !family) {
      return result(
        reply,
        session,
        false,
        "Choose a credential slot with a completed authorization.",
      );
    }
    try {
      const allowed = await options.admit({
        token: family.tokens.access_token,
        resourceId: options.resource.id,
        permission: input.data.permission,
      });
      return result(
        reply,
        session,
        allowed,
        `${input.data.permission === "read" ? "Read" : "Write"} admission ${allowed ? "allowed" : "denied"} for the ${input.data.slot} slot.`,
      );
    } catch {
      return result(
        reply,
        session,
        false,
        "The authorization service is unavailable.",
      );
    }
  });

  app.post("/refresh", async (request, reply) => {
    const session = findSession(request);
    if (!session) {
      return reply.redirect("/", 303);
    }
    const input = refresh.safeParse(request.body);
    const family = input.success && session.families[input.data.slot];
    if (!input.success || !family) {
      return result(
        reply,
        session,
        false,
        "Choose a credential slot with a completed authorization.",
      );
    }
    const exchange = await requestTokens(options, {
      grant_type: "refresh_token",
      client_id: family.clientId,
      refresh_token: family.tokens.refresh_token,
    });
    return completeExchange(
      reply,
      session,
      input.data.slot,
      family.clientId,
      exchange,
    );
  });
  return app;
}
