import { afterEach, expect, it, vi } from "vitest";

import { buildManualOAuthClient } from "./client.js";
import { clientOrigin as origin, issuer } from "./fixture.js";
import resource from "./resource.json" with { type: "json" };

const { host } = new URL(origin);
const requestTokens = vi.fn<typeof fetch>();
const admit = vi.fn<Parameters<typeof buildManualOAuthClient>[0]["admit"]>();
const apps: Awaited<ReturnType<typeof buildManualOAuthClient>>[] = [];

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
  vi.resetAllMocks();
});

async function fixture() {
  const app = await buildManualOAuthClient({
    origin,
    issuer,
    resource,
    admit,
    fetch: requestTokens,
  });
  apps.push(app);
  const session = await app.inject({ url: "/", headers: { host } });
  const cookie = session.headers["set-cookie"]?.toString().split(";")[0] ?? "";
  const show = () => app.inject({ url: "/", headers: { host, cookie } });
  const post = (url: string, body: Record<string, string>, from = origin) =>
    app.inject({
      method: "POST",
      url,
      headers: {
        host,
        cookie,
        origin: from,
        "sec-fetch-site": "same-origin",
        "content-type": "application/x-www-form-urlencoded",
      },
      payload: new URLSearchParams(body).toString(),
    });
  async function start(clientId: string) {
    const response = await post("/authorize", {
      clientId,
      slot: "old",
      scope: "read write",
    });
    const { searchParams } = new URL(String(response.headers.location));
    expect(searchParams.get("client_id")).toBe(clientId);
    expect(searchParams.get("redirect_uri")).toBe(origin + "/callback");
    return searchParams.get("state") ?? "";
  }
  const receive = (params: Record<string, string>) =>
    app.inject({
      url: "/callback?" + new URLSearchParams({ iss: issuer, ...params }),
      headers: { host, cookie },
    });
  return { app, session, show, post, start, receive };
}

it("restricts host and form origin and keeps browser state separate from credentials", async () => {
  const { app, session, show, post, start, receive } = await fixture();
  expect(session.headers["set-cookie"]).toMatch(
    /^__Host-manual-oauth=.*Path=\/; HttpOnly; Secure; SameSite=Lax$/u,
  );
  expect(session.headers["cache-control"]).toBe("no-store");
  expect(session.headers["referrer-policy"]).toBe("strict-origin");
  expect((await app.inject("/")).statusCode).toBe(400);
  expect((await post("/authorize", {}, issuer)).statusCode).toBe(403);
  for (const path of ["/authorize", "/admit", "/refresh"]) {
    expect((await post(path, {}, "null")).statusCode).toBe(403);
  }

  await post("/authorize", {});
  expect((await show()).body).toContain(
    "Enter a registered public application ID",
  );
  await post("/admit", { slot: "old", permission: "read" });
  expect((await show()).body).toContain("Choose a credential slot");
  await post("/refresh", { slot: "new" });
  expect((await show()).body).toContain("Choose a credential slot");
  const state = await start("client<one>");
  expect((await show()).body).toContain("client&lt;one&gt;");
  const rejected = await receive({ state: "unrelated", code: "example-code" });
  expect(rejected.headers["referrer-policy"]).toBe("no-referrer");
  expect((await show()).body).toContain("The callback does not match");
  await receive({ state, error: "access_denied" });
  expect((await show()).body).toContain(
    "Authorization was refused or cancelled.",
  );
  expect(requestTokens).not.toHaveBeenCalled();
});

it("reports unavailable dependencies and failed exchanges without leaking protocol data", async () => {
  const { show, post, start, receive } = await fixture();
  const state = await start("first-client");
  requestTokens.mockResolvedValueOnce(
    Response.json({
      access_token: "fixture-access",
      refresh_token: "fixture-refresh",
      scope: "read",
    }),
  );
  await receive({ state, code: "fixture-code" });
  const page = (await show()).body;
  expect(page).toContain("Issued scope: read");
  expect(page).not.toMatch(/fixture-(?:access|refresh|code)/u);
  admit.mockRejectedValueOnce(new Error("private diagnostic"));
  await post("/admit", { slot: "old", permission: "read" });
  expect((await show()).body).toContain(
    "The authorization service is unavailable.",
  );

  requestTokens.mockResolvedValueOnce(
    new Response("private diagnostic", { status: 503 }),
  );
  await post("/refresh", { slot: "old" });
  expect((await show()).body).toContain(
    "The authorization service is unavailable.",
  );
  requestTokens.mockResolvedValueOnce(Response.json({ unexpected: true }));
  await post("/refresh", { slot: "old" });
  expect((await show()).body).toContain("The credential request failed.");
  expect((await show()).body).toContain(
    "Client first-client. Issued scope: read.",
  );
});
