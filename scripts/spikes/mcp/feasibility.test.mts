import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import {
  Client,
  discoverOAuthServerInfo,
  extractResourceMetadataUrl,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { createMcpFastifyApp } from "@modelcontextprotocol/fastify";
import { build } from "esbuild";
import { chromium } from "playwright-core";

import { mountProbe, viewUri } from "./adapter.mjs";
import { permissions, startFixture, writeOnlyClientId } from "./fixture.mjs";
import { authorize, refresh, tokenRequest } from "./oauth.mjs";

const source = (file: string) => fileURLToPath(new URL(file, import.meta.url));
const browserPath = process.env["MCP_SPIKE_BROWSER"];
const view = async () => {
  const buildResult = await build({
    entryPoints: [source("./view.tsx")],
    write: false,
    bundle: true,
    format: "iife",
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
  });
  const script = buildResult.outputFiles[0]?.text;
  assert(script, "The React view bundle was built");
  return (
    '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'"><div id="root"></div><script>' +
    script.replace(/<\/script/giu, "<\\/script") +
    "</script>"
  );
};

function safeResult(result: {
  structuredContent?: unknown;
  isError?: boolean;
}) {
  assert(result.isError !== true, "Expected a confirmed tool result");
  assert(
    result.structuredContent && typeof result.structuredContent === "object",
  );
  return result.structuredContent as Record<string, unknown>;
}

test(
  "existing Fastify, OAuth, PostgreSQL and Redis support the synthetic MCP journey",
  { timeout: 90_000 },
  async (t) => {
    const fixture = await startFixture((close) => t.after(close));
    const { api, server, issuer, resource, other, module, db } = fixture;
    const html = await view();
    await mountProbe(fixture, html);
    await api.ready();
    server.on("request", api.routing);
    const direct = createMcpFastifyApp();
    assert.notEqual(
      direct,
      api,
      "The optional SDK factory creates its own Fastify application",
    );
    await direct.close();

    const suffix = randomBytes(4).toString("hex");
    const email = "private-" + suffix + "@example.test";
    const alice = await fixture.account("fixture-alice-" + suffix, email);
    const bobEmail = "private-bob-" + suffix + "@example.test";
    const bob = await fixture.account(null, bobEmail);
    const discovered = await fetch(
      issuer + "/.well-known/oauth-protected-resource/mcp",
    );
    assert.equal(discovered.status, 200);
    const resourceMetadata = await discovered.json();
    assert.equal(resourceMetadata.resource, resource.uri);
    assert.deepEqual(resourceMetadata.authorization_servers, [issuer]);
    const authorizationMetadata = await (
      await fetch(issuer + "/.well-known/oauth-authorization-server")
    ).json();
    assert.equal(authorizationMetadata.issuer, issuer);
    assert.equal(
      authorizationMetadata.authorization_response_iss_parameter_supported,
      true,
    );
    assert.deepEqual(
      authorizationMetadata.token_endpoint_auth_methods_supported,
      ["none"],
    );
    assert.deepEqual(authorizationMetadata.code_challenge_methods_supported, [
      "S256",
    ]);

    async function raw(name: string, token?: string, origin?: string) {
      return fetch(resource.uri, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "x-spike-auth-mode": "http",
          ...(token && { authorization: "Bearer " + token }),
          ...(origin && { origin }),
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name, arguments: {} },
        }),
      });
    }
    async function connection(token?: string) {
      const client = new Client({
        name: "work-214-text-client",
        version: "0.0.0",
      });
      t.after(() => client.close());
      await client.connect(
        new StreamableHTTPClientTransport(new URL(resource.uri), {
          requestInit: token
            ? { headers: { authorization: "Bearer " + token } }
            : undefined,
        }),
      );
      return client;
    }

    const challenge = await raw("get_notification_preferences");
    assert.equal(challenge.status, 401);
    assert.match(
      challenge.headers.get("www-authenticate") ?? "",
      /resource_metadata="https:[^"]+\/\.well-known\/oauth-protected-resource\/mcp"/u,
    );
    const metadataUrl = extractResourceMetadataUrl(challenge);
    assert(
      metadataUrl,
      "The SDK extracts the advertised protected-resource metadata URL",
    );
    const discovery = await discoverOAuthServerInfo(resource.uri, {
      resourceMetadataUrl: metadataUrl,
    });
    assert.equal(discovery.resourceMetadata?.resource, resource.uri);
    assert.equal(discovery.authorizationServerMetadata?.issuer, issuer);
    assert.equal(
      (await raw("get_notification_preferences", "invalid-fixture-token"))
        .status,
      401,
    );
    assert.equal(
      (
        await raw(
          "get_notification_preferences",
          undefined,
          "https://unapproved.example.test",
        )
      ).status,
      403,
    );
    assert.equal(
      (await fetch(resource.uri, { headers: { accept: "text/event-stream" } }))
        .status,
      405,
    );

    const anonymous = await connection();
    const descriptors = await anonymous.listTools();
    assert.deepEqual(descriptors.tools.map(({ name }) => name).sort(), [
      "get_my_account",
      "get_notification_preferences",
      "set_notification_preference",
    ]);
    assert(
      descriptors.tools.every(({ _meta }) =>
        Array.isArray(_meta?.["securitySchemes"]),
      ),
    );
    assert(
      (await anonymous.callTool({ name: "get_my_account", arguments: {} }))
        .isError,
    );
    const staticResource = await anonymous.readResource({ uri: viewUri });
    assert(
      staticResource.contents.some(
        (item) => "text" in item && item.text === html,
      ),
    );
    assert(
      !JSON.stringify(staticResource).includes(email),
      "The static UI has no account data",
    );

    const request = { issuer, resource: resource.uri, sid: alice.sid };
    const all = Object.values(permissions);
    const grant = await authorize({
      ...request,
      requested: all,
      selected: [permissions.read],
    });
    assert(grant);
    assert.equal(grant.scope, permissions.read);
    const partial = await connection(grant.access_token);
    const preferences = safeResult(
      await partial.callTool({
        name: "get_notification_preferences",
        arguments: {},
      }),
    );
    assert.equal(preferences.canChange, false);
    assert.deepEqual(
      preferences.preferences,
      ["email", "slack", "sms"].map((channel) => ({ channel, enabled: true })),
    );
    assert.equal((await raw("get_my_account", grant.access_token)).status, 403);
    const limited = await partial.callTool({
      name: "get_my_account",
      arguments: {},
    });
    assert(limited.isError);
    assert.match(
      JSON.stringify(limited._meta),
      /mcp\/www_authenticate.*insufficient_scope/u,
    );
    assert(
      (
        await partial.callTool({
          name: "set_notification_preference",
          arguments: { channel: "email", enabled: false },
        })
      ).isError,
    );
    assert.equal(
      await authorize({ ...request, requested: all, selected: null }),
      null,
    );

    const extended = await authorize({
      ...request,
      requested: all,
      selected: all,
    });
    assert(extended);
    assert.deepEqual(new Set(extended.scope.split(" ")), new Set(all));
    assert(
      (await partial.callTool({ name: "get_my_account", arguments: {} }))
        .isError,
      "Old token cannot gain additional permissions",
    );
    const allowed = await connection(extended.access_token);
    const summary = safeResult(
      await allowed.callTool({ name: "get_my_account", arguments: {} }),
    );
    assert.deepEqual(Object.keys(summary).sort(), [
      "createdAt",
      "emailVerified",
      "identifier",
    ]);
    assert.equal(summary.identifier, "fixture-alice-" + suffix);
    assert.equal(summary.emailVerified, true);
    assert(!JSON.stringify(summary).includes(email));
    const foreignInput = await allowed.callTool({
      name: "get_my_account",
      arguments: { accountId: bob.id },
    });
    assert(foreignInput.isError);
    assert(!JSON.stringify(foreignInput).includes(bob.id));
    const malformed = await allowed.callTool({
      name: "set_notification_preference",
      arguments: { channel: "pager", enabled: false },
    });
    assert(malformed.isError);
    assert(!malformed._meta?.["mcp/www_authenticate"]);
    const mutation = {
      name: "set_notification_preference",
      arguments: { channel: "email", enabled: false },
    };
    for (const iteration of [1, 2]) {
      assert.deepEqual(
        safeResult(await allowed.callTool(mutation)),
        { channel: "email", enabled: false },
        "Explicit desired state " + iteration,
      );
    }

    const rotated = await refresh(issuer, resource.uri, extended.refresh_token);
    assert(
      rotated.refresh_token !== extended.refresh_token,
      "Refresh token rotates",
    );
    const rotatedClient = await connection(rotated.access_token);
    assert.deepEqual(
      safeResult(
        await rotatedClient.callTool({
          name: "get_notification_preferences",
          arguments: {},
        }),
      ).preferences,
      [
        { channel: "email", enabled: false },
        { channel: "slack", enabled: true },
        { channel: "sms", enabled: true },
      ],
    );
    const foreignResource = await authorize({
      issuer,
      resource: other.uri,
      sid: bob.sid,
      requested: all,
      selected: all,
    });
    assert(foreignResource);
    assert.equal(
      (await raw("get_my_account", foreignResource.access_token)).status,
      401,
    );
    const foreignAccount = await authorize({
      ...request,
      sid: bob.sid,
      requested: all,
      selected: all,
    });
    assert(foreignAccount);
    const bobClient = await connection(foreignAccount.access_token);
    const bobSummary = safeResult(
      await bobClient.callTool({ name: "get_my_account", arguments: {} }),
    );
    assert.equal(bobSummary.identifier, "••••@••••");
    assert(!JSON.stringify(bobSummary).includes(bobEmail));
    assert.deepEqual(
      safeResult(
        await bobClient.callTool({
          name: "get_notification_preferences",
          arguments: {},
        }),
      ).preferences,
      preferences.preferences,
    );
    const writeOnly = await authorize({
      ...request,
      sid: bob.sid,
      publicId: writeOnlyClientId,
      requested: [permissions.write],
      selected: [permissions.write],
    });
    assert(writeOnly);
    const writeOnlyConnection = await connection(writeOnly.access_token);
    assert(
      (
        await writeOnlyConnection.callTool({
          name: "get_notification_preferences",
          arguments: {},
        })
      ).isError,
    );
    assert.deepEqual(safeResult(await writeOnlyConnection.callTool(mutation)), {
      channel: "email",
      enabled: false,
    });
    await fixture.withFence(async () => {
      const failed = await raw(
        "get_notification_preferences",
        rotated.access_token,
      );
      assert.equal(failed.status, 503, "Dependency lock timeout fails closed");
      assert.equal(failed.headers.get("www-authenticate"), null);
    });

    await t.test(
      "Inspector CLI lists and invokes a text-only tool with a pre-authorized public-client credential",
      async () => {
        const file = join(dirname(fixture.certFile), "inspector-session.json");
        await writeFile(
          file,
          JSON.stringify({
            mcpServers: {
              fixture: {
                type: "http",
                url: resource.uri,
                headers: { Authorization: "Bearer " + rotated.access_token },
              },
            },
          }),
          { mode: 0o600 },
        );
        const invoke = async (method: string, args: string[] = []) => {
          try {
            const result = await promisify(execFile)(
              process.execPath,
              [
                source(
                  "./node_modules/@modelcontextprotocol/inspector/clients/launcher/build/index.js",
                ),
                "--cli",
                "--config",
                file,
                "--server",
                "fixture",
                "--method",
                method,
                "--format",
                "json",
                ...args,
              ],
              {
                env: { ...process.env, NODE_EXTRA_CA_CERTS: fixture.certFile },
                timeout: 20_000,
              },
            );
            const envelope = JSON.parse(result.stdout);
            assert(
              !result.stdout.includes(rotated.access_token),
              "Inspector output is secret-free",
            );
            return envelope;
          } catch (error) {
            const code =
              error && typeof error === "object" && "code" in error
                ? String(error.code)
                : "invalid-output";
            throw new Error(
              "Pinned Inspector CLI did not complete " +
                method +
                " (" +
                code +
                ")",
            );
          }
        };
        assert.match(
          JSON.stringify(await invoke("tools/list")),
          /get_notification_preferences/u,
        );
        const called = await invoke("tools/call", [
          "--tool-name",
          "get_notification_preferences",
        ]);
        assert.match(JSON.stringify(called), /preferences/u);
        assert.match(
          JSON.stringify(called),
          /"channel":"email","enabled":false/u,
        );
      },
    );

    await t.test(
      "Chromium renders React through the official Apps bridge and sends only explicit changes",
      { skip: !browserPath },
      async () => {
        const browser = await chromium.launch({
          executablePath: browserPath,
          args: ["--ignore-certificate-errors-spki-list=" + fixture.pin],
        });
        try {
          const host = await build({
            entryPoints: [source("./view-host.mts")],
            write: false,
            bundle: true,
            format: "iife",
          });
          const hostCode = host.outputFiles[0]?.text;
          assert(hostCode);
          async function openView(client: Client) {
            const page = await browser.newPage();
            let changes = 0;
            await page.route("**/*", (route) => route.abort());
            const hostUrl = issuer + "/spike-view-host";
            await page.route(hostUrl, (route) =>
              route.fulfill({
                contentType: "text/html",
                body: "<!doctype html><title>Synthetic MCP Apps host</title>",
              }),
            );
            await page.exposeBinding(
              "invokeFixtureTool",
              ({ frame }, name: string, args: Record<string, unknown>) => {
                assert(
                  frame === page.mainFrame(),
                  "The binding belongs to the test host only",
                );
                if (name === "set_notification_preference") changes += 1;
                return client.callTool({ name, arguments: args });
              },
            );
            await page.goto(hostUrl);
            await page.addScriptTag({ content: hostCode });
            const result = await client.readResource({ uri: viewUri });
            const appContent = result.contents[0];
            assert(appContent && "text" in appContent);
            await page.evaluate(
              (content) => window.mountFixtureView(content),
              appContent.text,
            );
            const frame = page.frameLocator("iframe");
            await frame.getByText("email disabled", { exact: true }).waitFor();
            return { page, frame, changes: () => changes };
          }
          const readOnly = await openView(partial);
          assert.equal(
            await readOnly.frame
              .getByRole("button", { name: "Enable email" })
              .count(),
            0,
          );
          assert.equal(readOnly.changes(), 0);
          await readOnly.page.close();
          const writable = await openView(rotatedClient);
          assert.equal(writable.changes(), 0);
          await writable.frame
            .getByRole("button", { name: "Enable email" })
            .click();
          await writable.frame
            .getByText("Preference saved", { exact: true })
            .waitFor();
          await writable.frame
            .getByText("email enabled", { exact: true })
            .waitFor();
          assert.equal(writable.changes(), 1);
          const persisted = safeResult(
            await rotatedClient.callTool({
              name: "get_notification_preferences",
              arguments: {},
            }),
          );
          assert.deepEqual(persisted.preferences, preferences.preferences);
          await writable.frame
            .getByRole("button", { name: "Show account summary" })
            .click();
          await writable.frame
            .getByText("fixture-alice-" + suffix, { exact: true })
            .waitFor();
          await writable.page.close();
        } finally {
          await browser.close();
        }
      },
    );

    assert(
      (
        await module.iam.delegatedAuthorization.revokeAllGrants.execute({
          accountId: alice.id,
        })
      ).success,
    );
    assert.equal(
      (await raw("get_notification_preferences", rotated.access_token)).status,
      401,
    );
    assert.equal(
      (
        await tokenRequest(issuer, {
          grant_type: "refresh_token",
          resource: resource.uri,
          refresh_token: rotated.refresh_token,
        })
      ).status,
      400,
    );
    const stillAllowed = await raw(
      "get_notification_preferences",
      foreignAccount.access_token,
    );
    assert.equal(stillAllowed.status, 200);
    assert.equal(stillAllowed.headers.get("mcp-session-id"), null);
    await db
      .updateTable("iam_oauth_artifacts")
      .set({ expires_at: new Date(0) })
      .where("account_id", "=", bob.id)
      .where("model", "=", "AccessToken")
      .execute();
    assert.equal(
      (await raw("get_notification_preferences", foreignAccount.access_token))
        .status,
      401,
    );
  },
);
