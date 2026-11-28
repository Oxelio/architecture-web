import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

import {
  discoverAuthorizationServerMetadata,
  exchangeAuthorization,
  refreshAuthorization,
  startAuthorization,
  validateAuthorizationResponseIssuer,
} from "@modelcontextprotocol/client";
import { z } from "zod";

import { clientId, redirectUri } from "./fixture.mjs";

const tokens = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  scope: z.string(),
});
export type TokenSet = z.infer<typeof tokens>;
const location = z.object({ location: z.string().min(1) });

export function browser(issuer: string, sid: string) {
  const cookies = new Map<
    string,
    { key: string; value: string; path: string }
  >();
  cookies.set("/sid", { key: "sid", value: sid, path: "/" });
  return async function request(path: string, data?: Record<string, unknown>) {
    const url = new URL(path, issuer);
    assert.equal(url.origin, issuer, "Only follow a local issuer URL");
    if (/^\/oauth\/consent\/[\w-]+$/u.test(url.pathname))
      url.pathname += "/decision";
    const cookie = [...cookies.values()]
      .filter(
        (entry) =>
          url.pathname === entry.path ||
          url.pathname.startsWith(
            entry.path.endsWith("/") ? entry.path : entry.path + "/",
          ),
      )
      .map(({ key, value }) => key + "=" + value)
      .join("; ");
    const response = await fetch(url, {
      redirect: "manual",
      method: data ? "POST" : "GET",
      headers: {
        cookie,
        ...(data && { origin: issuer, "content-type": "application/json" }),
      },
      ...(data && { body: JSON.stringify(data) }),
    });
    for (const header of response.headers.getSetCookie()) {
      const [pair, ...attributes] = header.split(";");
      if (!pair) continue;
      const equal = pair.indexOf("=");
      const key = pair.slice(0, equal);
      const value = pair.slice(equal + 1);
      const cookiePath =
        attributes
          .map((attr) => attr.trim())
          .find((attr) => attr.toLowerCase().startsWith("path="))
          ?.slice(5) ?? url.pathname.replace(/\/[^/]*$/u, "");
      if (value)
        cookies.set(cookiePath + key, { key, value, path: cookiePath });
      else cookies.delete(cookiePath + key);
    }
    return response;
  };
}

async function protocolRedirect(response: Response) {
  assert.equal(response.status, 303, "Expected a provider redirect");
  const value = response.headers.get("location");
  assert(value, "Provider sent a redirect location");
  return value;
}

async function decisionRedirect(response: Response) {
  assert.equal(response.status, 200, "Expected an accepted consent decision");
  return location.parse(await response.json()).location;
}

export async function tokenRequest(
  issuer: string,
  data: Record<string, string>,
) {
  return fetch(issuer + "/token", {
    method: "POST",
    redirect: "error",
    body: new URLSearchParams({ client_id: clientId, ...data }),
  });
}

export async function authorize(input: {
  issuer: string;
  resource: string;
  sid: string;
  publicId?: string;
  requested: string[];
  selected: string[] | null;
}) {
  const {
    issuer,
    resource,
    sid,
    publicId = clientId,
    requested,
    selected,
  } = input;
  const request = browser(issuer, sid);
  const state = randomBytes(24).toString("base64url");
  const metadata = await discoverAuthorizationServerMetadata(issuer);
  assert(
    metadata && metadata.issuer === issuer,
    "The SDK discovered the exact issuer",
  );
  const clientInformation = {
    client_id: publicId,
    token_endpoint_auth_method: "none",
  };
  const { authorizationUrl, codeVerifier } = await startAuthorization(issuer, {
    metadata,
    clientInformation,
    redirectUrl: redirectUri,
    resource,
    scope: requested.join(" "),
    state,
  });
  assert.equal(
    authorizationUrl.searchParams.get("code_challenge_method"),
    "S256",
  );
  const start = await protocolRedirect(await request(authorizationUrl.href));
  const login = await decisionRedirect(await request(start, { confirm: true }));
  const consent = await protocolRedirect(await request(login));
  const resume = await decisionRedirect(
    await request(consent, selected ? { selected } : { deny: true }),
  );
  const callback = new URL(await protocolRedirect(await request(resume)));
  assert.equal(callback.origin + callback.pathname, redirectUri);
  assert(
    callback.searchParams.get("state") === state,
    "Callback matches the request state",
  );
  const iss = callback.searchParams.get("iss") ?? undefined;
  validateAuthorizationResponseIssuer({
    iss,
    expectedIssuer: metadata.issuer,
    issParameterSupported:
      metadata.authorization_response_iss_parameter_supported === true,
  });
  if (!selected) {
    assert.equal(callback.searchParams.get("error"), "access_denied");
    return null;
  }
  const code = callback.searchParams.get("code");
  assert(code, "An accepted callback contains a code");
  const result = await exchangeAuthorization(issuer, {
    metadata,
    clientInformation,
    authorizationCode: code,
    iss,
    codeVerifier,
    redirectUri,
    resource,
  });
  return tokens.parse(result);
}

export async function refresh(issuer: string, resource: string, token: string) {
  const metadata = await discoverAuthorizationServerMetadata(issuer);
  const result = await refreshAuthorization(issuer, {
    metadata,
    clientInformation: {
      client_id: clientId,
      token_endpoint_auth_method: "none",
    },
    refreshToken: token,
    resource,
  });
  return tokens.parse(result);
}
