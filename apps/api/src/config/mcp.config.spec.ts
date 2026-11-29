import { describe, expect, it } from "vitest";

import { loadMcpOptions } from "./mcp.config.js";

const oauth = { issuer: "https://issuer.example.test", trustProxy: true };
const settings = {
  enabled: true,
  resource: `${oauth.issuer}/mcp`,
  trustedProxyAddress: "192.0.2.1",
};

describe("MCP opt-in", () => {
  it("is disabled by default, independently of the OAuth issuer", () => {
    expect(loadMcpOptions(undefined, oauth)).toBeUndefined();
    expect(loadMcpOptions('{"enabled":false}', undefined)).toBeUndefined();
  });

  it("pins the exact resource, issuer, authority and proxy socket address", () => {
    const options = loadMcpOptions(JSON.stringify(settings), oauth);
    expect(options).toMatchObject({
      resourceUri: settings.resource,
      issuer: oauth.issuer,
      host: "issuer.example.test",
    });
    expect(options?.isTrustedProxy(settings.trustedProxyAddress)).toBe(true);
    expect(options?.isTrustedProxy("::ffff:192.0.2.1")).toBe(true);
    expect(options?.isTrustedProxy("192.0.2.2")).toBe(false);
    const ipv6 = loadMcpOptions(
      JSON.stringify({ ...settings, trustedProxyAddress: "2001:db8::1" }),
      oauth,
    );
    expect(ipv6?.isTrustedProxy("2001:db8:0:0::1")).toBe(true);
  });

  it("fails closed without echoing invalid configuration", () => {
    for (const raw of [
      "",
      "{}",
      '{"enabled":"true"}',
      '{"enabled":false,"extra":"canary"}',
      JSON.stringify({ ...settings, resource: `${settings.resource}/` }),
      JSON.stringify({ ...settings, resource: `${settings.resource}?q=1` }),
      JSON.stringify({
        ...settings,
        resource: "https://other.example.test/mcp",
      }),
      JSON.stringify({ ...settings, trustedProxyAddress: "192.0.2.0/24" }),
      JSON.stringify({ ...settings, trustedProxyAddress: "fe80::1%eth0" }),
    ]) {
      expect(() => loadMcpOptions(raw, oauth)).toThrow(
        /^Invalid MCP configuration$/u,
      );
    }
    expect(() => loadMcpOptions(JSON.stringify(settings), undefined)).toThrow(
      /^Invalid MCP configuration$/u,
    );
    expect(() =>
      loadMcpOptions(JSON.stringify(settings), { ...oauth, trustProxy: false }),
    ).toThrow(/^Invalid MCP configuration$/u);
  });
});
