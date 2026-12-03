import { expect, it, vi } from "vitest";

import { AuthorizationGrant } from "#domain/delegated-authorization/authorization-grant.entity";
import {
  ClientApplication,
  type ProtectedResource,
} from "#domain/delegated-authorization/client-application.entity";

import type { DelegatedAuthorizationWriter } from "./delegated-authorization.contracts.js";
import {
  DelegatedAuthorization,
  delegatedAuthorizationApplication,
} from "./delegated-authorization.js";

const resource: ProtectedResource = {
  id: "resource",
  uri: "https://resource.example.test/",
  permissions: [
    { code: "read", description: "Read" },
    { code: "write", description: "Write" },
    { code: "other", description: "Other" },
  ],
};

function fixture() {
  const registered = ClientApplication.register("client", "Synthetic client");
  if (!registered.success) {
    throw new Error("Expected client registration");
  }
  const client = ClientApplication.rehydrate({
    ...registered.value.state,
    enabled: true,
    policies: [
      { resourceId: resource.id, required: ["read"], optional: ["write"] },
    ],
  });
  const request = {
    accountId: "account",
    clientId: client.state.id,
    resourceId: resource.id,
    clientRevision: 0,
    requested: ["read", "write"],
  };
  const initialGrant = AuthorizationGrant.authorize(
    request,
    ["read", "write"],
    new Date(),
  );
  let stored = initialGrant;
  const writer = {
    eligibleAccount: vi.fn(async (id) => id === request.accountId),
    client: vi.fn(async (id) => (id === client.state.id ? client : undefined)),
    grant: vi.fn(async (accountId, id) =>
      accountId === stored.state.accountId && id === stored.state.id
        ? stored
        : undefined,
    ),
    activeGrant: vi.fn(async () => stored),
    currentGrants: vi.fn(async () => [{ grant: stored, client }]),
    freshness: vi.fn(async () => ({ accountEpoch: "0", tupleEpoch: "0" })),
    saveClient: vi.fn(),
    saveGrant: vi.fn(async (grant) => {
      stored = grant;
    }),
    invalidateConsent: vi
      .fn<DelegatedAuthorizationWriter["invalidateConsent"]>()
      .mockResolvedValue(undefined),
    saveGrantRestriction: vi.fn<
      DelegatedAuthorizationWriter["saveGrantRestriction"]
    >(async (grant) => {
      stored = grant;
    }),
    revokeAccountGrants: vi
      .fn<DelegatedAuthorizationWriter["revokeAccountGrants"]>()
      .mockResolvedValue(undefined),
  } satisfies DelegatedAuthorizationWriter;
  const application = delegatedAuthorizationApplication({
    resources: [resource],
    store: {
      read: (run) => run(writer),
      write: (_accountId, run) => run(writer),
    },
  });
  const credential = {
    ...request,
    grantId: initialGrant.state.id,
    entitlements: initialGrant.state.permissions,
  };
  const authority = new DelegatedAuthorization([resource]);
  const evaluate = (
    overrides: Partial<
      Parameters<DelegatedAuthorization["evaluateAdmission"]>[1]
    > = {},
  ) =>
    authority.evaluateAdmission(writer, {
      credential,
      intendedResourceId: resource.id,
      permission: "read",
      scope: ["read", "write"],
      ...overrides,
    });
  return {
    application,
    request,
    writer,
    initialGrant,
    client,
    credential,
    evaluate,
  };
}

it("derives the advisory permission from the same token and grant evaluation as admission", async () => {
  const { evaluate, writer, request } = fixture();
  expect(await evaluate({ advisoryPermission: "write" })).toEqual({
    decision: {
      success: true,
      value: { accountId: request.accountId, advisoryPermissionGranted: true },
    },
    subjectId: request.accountId,
  });
  expect(writer.eligibleAccount).toHaveBeenCalledTimes(1);
  expect(writer.client).toHaveBeenCalledTimes(1);
  expect(writer.grant).toHaveBeenCalledTimes(1);
  expect(
    (await evaluate({ advisoryPermission: "write", scope: ["read"] })).decision,
  ).toEqual({
    success: true,
    value: { accountId: request.accountId, advisoryPermissionGranted: false },
  });
});

it("classifies empty effective scope by authority and current consent policy", async () => {
  const { evaluate, credential, request } = fixture();
  expect(await evaluate({ permission: "write", scope: [] })).toEqual({
    decision: {
      success: false,
      error: {
        code: "delegated_authorization.insufficient_permission",
        recoveryPermission: "write",
      },
    },
    subjectId: request.accountId,
  });
  expect((await evaluate({ permission: "other", scope: [] })).decision).toEqual(
    {
      success: false,
      error: { code: "delegated_authorization.insufficient_permission" },
    },
  );
  expect(
    await evaluate({
      credential: { ...credential, entitlements: [] },
      scope: [],
    }),
  ).toEqual({
    decision: {
      success: false,
      error: { code: "delegated_authorization.unusable_credential" },
    },
  });
});

it("distinguishes optional entitlement loss from invalid grants and failed dependencies", async () => {
  const { evaluate, writer, client, initialGrant } = fixture();
  writer.client.mockResolvedValue(
    ClientApplication.rehydrate({
      ...client.state,
      policies: [
        { resourceId: resource.id, required: [], optional: ["write"] },
      ],
    }),
  );
  writer.grant.mockResolvedValue(
    initialGrant.withdraw("write", [], new Date()),
  );
  expect((await evaluate({ permission: "write" })).decision).toEqual({
    success: false,
    error: {
      code: "delegated_authorization.insufficient_permission",
      recoveryPermission: "write",
    },
  });
  writer.grant.mockResolvedValue(initialGrant.revoke(new Date()));
  expect(await evaluate({ permission: "write" })).toEqual({
    decision: {
      success: false,
      error: { code: "delegated_authorization.unusable_credential" },
    },
  });
  const unavailable = new Error("authorization dependency unavailable");
  writer.grant.mockRejectedValue(unavailable);
  await expect(evaluate()).rejects.toBe(unavailable);
});

it("projects recognized permissions and gives a read-only family without shrinking the grant", async () => {
  const f = fixture();
  const result = await f.application.prepareConsent.execute(f.request);
  if (!result.success) {
    throw new Error(result.error.code);
  }
  expect(result.value.required.map(({ code }) => code)).toEqual(["read"]);
  expect(result.value.optional.map(({ code }) => code)).toEqual(["write"]);
  const auth = await f.application.finalizeConsent.execute({
    consent: result.value,
    selected: ["read"],
    sessionIsCurrent: async () => true,
    expiresAt: new Date(Date.now() + 30_000),
  });
  if (!auth.success) {
    throw new Error(auth.error.code);
  }
  expect(auth.value.entitlements.map(({ code }) => code)).toEqual(["read"]);
  expect(f.writer.saveGrant).not.toHaveBeenCalled();
  expect(
    await f.application.admit.execute({
      credential: auth.value,
      intendedResourceId: resource.id,
      permission: "read",
      scope: [],
    }),
  ).toMatchObject({ success: false });
});

it("rejects unsupported requests and projects only the owning account's safe grant information", async () => {
  const f = fixture();
  expect(
    await f.application.prepareConsent.execute({
      ...f.request,
      requested: ["read", "unknown"],
    }),
  ).toMatchObject({ success: false });
  expect(
    await f.application.listGrants.execute({ accountId: "other-account" }),
  ).toMatchObject({ success: false });
  const connected = await f.application.listGrants.execute({
    accountId: f.request.accountId,
  });
  expect(connected).toEqual({
    success: true,
    value: [
      {
        id: f.initialGrant.state.id,
        applicationId: "client",
        applicationName: "Synthetic client",
        resourceId: resource.id,
        permissions: ["read", "write"],
        requiredPermissions: ["read"],
        permissionDescriptions: resource.permissions,
        authorizedAt: f.initialGrant.state.authorizedAt,
        status: "active",
      },
    ],
  });
  expect(f.writer.currentGrants).toHaveBeenCalledExactlyOnceWith(
    f.request.accountId,
  );
  expect(f.writer.client).toHaveBeenCalledTimes(1);
});

it("withdraws and revokes only for the owner and invalidates consent once per actual mutation", async () => {
  const f = fixture();
  const target = {
    accountId: f.request.accountId,
    grantId: f.initialGrant.state.id,
  };
  expect(
    await f.application.revokeGrant.execute({
      ...target,
      accountId: "other-account",
    }),
  ).toMatchObject({ success: false });
  expect(
    await f.application.withdrawPermission.execute({
      ...target,
      permission: "write",
    }),
  ).toEqual({ success: true, value: true });
  expect(
    await f.application.withdrawPermission.execute({
      ...target,
      permission: "write",
    }),
  ).toEqual({ success: true, value: false });
  expect(await f.application.revokeGrant.execute(target)).toEqual({
    success: true,
    value: true,
  });
  expect(await f.application.revokeGrant.execute(target)).toEqual({
    success: true,
    value: false,
  });
  expect(f.writer.saveGrantRestriction).toHaveBeenCalledTimes(2);
});
