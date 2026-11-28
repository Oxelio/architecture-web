import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, get } from "node:http";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

import { expect, it } from "vitest";

import { loadOAuthOptions } from "#config/oauth.config";

import { fixtureEnvironment, issuer } from "./fixture.js";
import { manualWeb } from "./web.js";

it("supplies loopback-only dependencies and disposable issuer keys", () => {
  const env = fixtureEnvironment();
  expect([env.DATABASE_HOST, env.REDIS_HOST, env.SMTP_HOST]).toEqual(
    Array<string>(3).fill("127.0.0.1"),
  );
  expect(env.COOKIE_SECURE).toBe("true");
  const options = loadOAuthOptions(env.DELEGATED_OAUTH_CONFIG, false);
  expect(options?.issuer).toBe(issuer);
  expect(options?.cookieKeys).not.toEqual(
    loadOAuthOptions(fixtureEnvironment().DELEGATED_OAUTH_CONFIG, false)
      ?.cookieKeys,
  );
});

it("keeps the browser consent page separate from the API and confines static files to the Web build", async () => {
  const dist = await mkdtemp(join(tmpdir(), "manual-oauth-web-"));
  const server = createServer();
  try {
    await Promise.all([
      writeFile(join(dist, "index.html"), "<main>Real Web entry</main>"),
      writeFile(join(dist, "icons.svg"), "<svg></svg>"),
    ]);
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("Expected loopback listener");
    }
    const origin = "http://127.0.0.1:" + String(address.port);
    server.on(
      "request",
      manualWeb(origin, pathToFileURL(dist + sep), (request, response) => {
        response.end(request.url);
      }),
    );
    for (const path of [
      "/v1/iam/capabilities",
      "/auth",
      "/auth/identifier",
      "/token",
      "/.well-known/oauth-authorization-server",
      "/oauth/consent/identifier/decision",
    ]) {
      expect(await (await fetch(origin + path)).text()).toBe(path);
    }
    const page = await fetch(origin + "/oauth/consent/identifier");
    expect(await page.text()).toContain("Real Web entry");
    expect(page.headers.get("referrer-policy")).toBe("no-referrer");
    expect(
      (await fetch(origin + "/icons.svg")).headers.get("content-type"),
    ).toBe("image/svg+xml");
    expect(await (await fetch(origin + "/", { method: "HEAD" })).text()).toBe(
      "",
    );
    expect((await fetch(origin + "/assets/missing.js")).status).toBe(404);
    expect((await fetch(origin + "/profile", { method: "POST" })).status).toBe(
      404,
    );
    const status = await new Promise<number | undefined>((resolve, reject) => {
      get(origin, { headers: { host: "example.test" } }, (response) => {
        response.resume();
        resolve(response.statusCode);
      }).on("error", reject);
    });
    expect(status).toBe(400);
  } finally {
    await promisify(server.close).call(server);
    await rm(dist, { recursive: true });
  }
});
