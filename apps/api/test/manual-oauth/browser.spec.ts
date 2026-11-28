import { execFile } from "node:child_process";
import { createHash, X509Certificate } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { chromium, type Locator } from "playwright-core";
import { expect, it, vi } from "vitest";

import { buildManualOAuthClient } from "./client.js";
import resource from "./resource.json" with { type: "json" };

const browserPath = process.env["MANUAL_OAUTH_BROWSER"];

async function fixtureTLS(directory: string) {
  const keyFile = join(directory, "key.pem");
  const certFile = join(directory, "cert.pem");
  await promisify(execFile)(process.env["MANUAL_OAUTH_OPENSSL"] ?? "openssl", [
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-days",
    "1",
    "-subj",
    "/CN=localhost",
    "-addext",
    "subjectAltName=DNS:localhost,IP:127.0.0.1",
    "-keyout",
    keyFile,
    "-out",
    certFile,
  ]);
  const [key, cert] = await Promise.all([
    readFile(keyFile),
    readFile(certFile),
  ]);
  const spki = new X509Certificate(cert).publicKey.export({
    type: "spki",
    format: "der",
  });
  return { key, cert, pin: createHash("sha256").update(spki).digest("base64") };
}

it.skipIf(!browserPath)(
  "submits the authorization, admission and refresh forms in Chromium with an exact same-origin Origin header",
  { timeout: 30_000 },
  async ({ onTestFinished }) => {
    const directory = await mkdtemp(join(tmpdir(), "manual-oauth-browser-"));
    onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const { key, cert, pin } = await fixtureTLS(directory);
    const server = createServer({ key, cert });
    onTestFinished(() => promisify(server.close).call(server));
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    if (!address || typeof address === "string" || !browserPath) {
      throw new Error("Expected a loopback listener and a Chromium binary");
    }
    const origin = "https://localhost:" + String(address.port);
    const issuer = "https://127.0.0.1:" + String(address.port);
    const admit = vi.fn<Parameters<typeof buildManualOAuthClient>[0]["admit"]>(
      async ({ permission }) => permission === "read",
    );
    const tokenRequests: URLSearchParams[] = [];
    let authorizationRequest: URLSearchParams | undefined;
    const app = await buildManualOAuthClient({
      origin,
      issuer,
      resource,
      admit,
      async fetch(_url, init) {
        if (!(init?.body instanceof URLSearchParams)) {
          throw new Error("Expected an OAuth token form");
        }
        tokenRequests.push(init.body);
        return Response.json({
          access_token: "fixture-access-" + String(tokenRequests.length),
          refresh_token: "fixture-refresh-" + String(tokenRequests.length),
          scope: "read",
        });
      },
    });
    onTestFinished(() => app.close());
    await app.ready();
    const clientHost = new URL(origin).host;
    server.on("request", (request, response) => {
      if (request.headers.host === clientHost) {
        app.routing(request, response);
        return;
      }
      const url = new URL(request.url ?? "/", issuer);
      if (url.pathname === "/auth") {
        authorizationRequest = url.searchParams;
        const callback = new URL("/callback", origin);
        callback.search = new URLSearchParams({
          state: url.searchParams.get("state") ?? "",
          code: "fixture-code",
          iss: issuer,
        }).toString();
        response.writeHead(303, { location: callback.href }).end();
        return;
      }
      response
        .writeHead(200, { "Content-Type": "text/html" })
        .end(
          '<form method="post" action="' +
            origin +
            '/authorize">' +
            "<button>Cross-origin submit</button></form>",
        );
    });

    // Trust only the disposable certificate in this isolated browser process.
    const browser = await chromium.launch({
      executablePath: browserPath,
      args: ["--ignore-certificate-errors-spki-list=" + pin],
    });
    onTestFinished(() => browser.close());
    const page = await browser.newPage();
    page.setDefaultTimeout(5_000);

    async function submit(
      path: string,
      button: Locator,
      expectedOrigin = origin,
      status = 303,
    ) {
      const [response] = await Promise.all([
        page.waitForResponse(
          (response) =>
            response.url() === origin + path &&
            response.request().method() === "POST",
        ),
        button.click(),
      ]);
      const headers = await response.request().allHeaders();
      expect(headers["origin"]).toBe(expectedOrigin);
      expect(response.status()).toBe(status);
      return headers;
    }

    await page.goto(origin + "/?private=fixture-query");
    await page
      .getByRole("textbox", { name: "Public application ID" })
      .fill("browser-fixture");
    const authorizationHeaders = await submit(
      "/authorize",
      page.getByRole("button", { name: "Authorize read" }),
    );
    expect(authorizationHeaders["sec-fetch-site"]).toBe("same-origin");
    expect(authorizationHeaders["referer"]).toBe(origin + "/");
    const old = page.locator("section").filter({
      has: page.getByRole("heading", { name: "Old family", exact: true }),
    });
    await page
      .getByRole("status")
      .filter({ hasText: "Credentials saved in the old slot." })
      .waitFor();
    const exchange = tokenRequests[0];
    expect(exchange?.get("grant_type")).toBe("authorization_code");
    expect(exchange?.get("code")).toBe("fixture-code");
    expect(authorizationRequest?.get("code_challenge_method")).toBe("S256");
    expect(authorizationRequest?.get("code_challenge")).toBe(
      createHash("sha256")
        .update(exchange?.get("code_verifier") ?? "")
        .digest("base64url"),
    );

    await submit("/admit", old.getByRole("button", { name: "Test read" }));
    await page
      .getByRole("status")
      .filter({ hasText: "Read admission allowed for the old slot." })
      .waitFor();
    await submit("/admit", old.getByRole("button", { name: "Test write" }));
    await page
      .getByRole("alert")
      .filter({ hasText: "Write admission denied for the old slot." })
      .waitFor();
    expect(admit).toHaveBeenCalledTimes(2);
    await submit(
      "/refresh",
      old.getByRole("button", { name: "Refresh this family" }),
    );
    await page
      .getByRole("status")
      .filter({ hasText: "Credentials saved in the old slot." })
      .waitFor();
    expect(tokenRequests[1]?.get("grant_type")).toBe("refresh_token");
    expect(tokenRequests[1]?.get("refresh_token")).toBe("fixture-refresh-1");
    await submit("/admit", old.getByRole("button", { name: "Test read" }));
    await page
      .getByRole("status")
      .filter({ hasText: "Read admission allowed for the old slot." })
      .waitFor();
    expect(admit).toHaveBeenLastCalledWith({
      token: "fixture-access-2",
      resourceId: resource.id,
      permission: "read",
    });
    expect(await page.content()).not.toMatch(
      /fixture-(?:access|refresh|code)/u,
    );

    await page.goto(issuer + "/foreign");
    await submit(
      "/authorize",
      page.getByRole("button", { name: "Cross-origin submit" }),
      issuer,
      403,
    );
    expect(tokenRequests).toHaveLength(2);
  },
);
