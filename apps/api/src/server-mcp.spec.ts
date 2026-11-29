import { describe, expect, it, vi } from "vitest";

import { loadMcpOptions, mcpMetadataPath, mcpPath } from "#config/mcp.config";

const state = vi.hoisted(() => ({ buildModule: vi.fn() }));
vi.mock("./composition-root/application.module.js", () => ({
  buildApplicationModule: state.buildModule,
}));

import { buildServer } from "./server.js";

const issuer = "https://issuer.example.test";
const mcp = loadMcpOptions(
  JSON.stringify({
    enabled: true,
    resource: issuer + mcpPath,
    trustedProxyAddress: "127.0.0.1",
  }),
  { issuer, trustProxy: true },
);
const container = () => ({
  iam: { accounts: {}, authentication: {}, administration: {} },
  audit: {},
  configuration: {},
  notifications: {},
  securityEvents: {},
  dispose: vi.fn(),
});

describe("MCP composition in the API runtime", () => {
  it("mounts only the opt-in MCP and discovery routes alongside existing OAuth", async () => {
    state.buildModule.mockResolvedValueOnce(container());
    const disabled = await buildServer();
    try {
      expect(disabled.hasRoute({ method: "POST", url: mcpPath })).toBe(false);
      expect(disabled.hasRoute({ method: "GET", url: mcpMetadataPath })).toBe(
        false,
      );
    } finally {
      await disabled.close();
    }
    state.buildModule.mockResolvedValueOnce({
      ...container(),
      oauth: { issuer, admitResource: vi.fn() },
      mcp,
    });
    const enabled = await buildServer();
    try {
      expect(enabled.hasRoute({ method: "POST", url: mcpPath })).toBe(true);
      expect(enabled.hasRoute({ method: "GET", url: mcpMetadataPath })).toBe(
        true,
      );
      expect(
        enabled.hasRoute({
          method: "GET",
          url: "/.well-known/oauth-authorization-server",
        }),
      ).toBe(true);
    } finally {
      await enabled.close();
    }
  });

  it("fails closed and cleans up if a matching provider was not built", async () => {
    for (const oauth of [
      undefined,
      { issuer: "https://different.example.test" },
    ]) {
      const module = { ...container(), oauth, mcp };
      state.buildModule.mockResolvedValueOnce(module);
      await expect(buildServer()).rejects.toThrow("Invalid MCP configuration");
      expect(module.dispose).toHaveBeenCalledOnce();
    }
  });
});
