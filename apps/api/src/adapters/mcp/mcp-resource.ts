import type { ProtectedResource } from "@architecture/iam/domain";

const account = "account.read";
const read = "notifications.preferences.read";
const write = "notifications.preferences.write";

export const mcpResourceId = "mcp";
export const mcpBootstrapPermission = read;

export const mcpToolPolicy = {
  get_my_account: { permission: account },
  get_notification_preferences: {
    permission: read,
    advisoryPermission: write,
  },
  set_notification_preference: { permission: write },
} as const;

export type McpToolName = keyof typeof mcpToolPolicy;

export function createMcpResource(uri: string): ProtectedResource {
  return {
    id: mcpResourceId,
    uri,
    requiredClientPermissions: [mcpBootstrapPermission],
    permissions: [
      { code: read, description: "Read notification preferences" },
      { code: account, description: "Read account summary" },
      { code: write, description: "Change notification preferences" },
    ],
  };
}
