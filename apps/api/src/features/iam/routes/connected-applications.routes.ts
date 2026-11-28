import type {
  ConnectedAuthorization,
  DelegatedAuthorizationError,
  IamApplication,
} from "@architecture/iam/application";
import { Type } from "@sinclair/typebox";
import type { FastifyPluginAsync, FastifyReply } from "fastify";

const base = "/me/connected-applications";
const grantId = Type.String({ format: "uuid" });
const permission = Type.String({ minLength: 1, maxLength: 128 });
const error = Type.Object({ error: Type.Object({ code: Type.String() }) });
const failures = { 400: error, 401: error, 403: error, 404: error, 409: error };
const deletion = { ...failures, 204: Type.Null() };
const status = {
  "delegated_authorization.ineligible_account": 403,
  "delegated_authorization.ineligible_client": 409,
  "delegated_authorization.grant_not_found": 404,
  "delegated_authorization.invalid_permission": 400,
  "delegated_authorization.stale_consent": 409,
  "delegated_authorization.access_denied": 403,
} satisfies Record<DelegatedAuthorizationError["code"], number>;

function failure(
  reply: FastifyReply,
  code: DelegatedAuthorizationError["code"],
) {
  return reply.code(status[code]).send({ error: { code } });
}

function projectGrant(grant: ConnectedAuthorization) {
  return {
    id: grant.id,
    applicationId: grant.applicationId,
    applicationName: grant.applicationName,
    resourceId: grant.resourceId,
    permissions: grant.permissions.map((code) => ({
      code,
      description:
        grant.permissionDescriptions.find((item) => item.code === code)
          ?.description ?? code,
      required: grant.requiredPermissions.includes(code),
    })),
    authorizedAt: grant.authorizedAt.toISOString(),
    status: grant.status,
  };
}

export function buildConnectedApplicationsRoutes(
  authority: IamApplication["delegatedAuthorization"],
  origin: string,
): FastifyPluginAsync {
  return async (app) => {
    app.addHook("onRequest", async (request, reply) => {
      reply.header("Cache-Control", "no-store");
      if (request.method === "DELETE" && request.headers.origin !== origin) {
        return failure(reply, "delegated_authorization.access_denied");
      }
    });
    app.addHook("preValidation", app.authenticate);

    app.get(
      base,
      {
        schema: {
          response: {
            ...failures,
            200: Type.Object({
              data: Type.Array(
                Type.Object({
                  id: grantId,
                  applicationId: Type.String(),
                  applicationName: Type.String(),
                  resourceId: Type.String(),
                  permissions: Type.Array(
                    Type.Object({
                      code: permission,
                      description: Type.String(),
                      required: Type.Boolean(),
                    }),
                  ),
                  authorizedAt: Type.String({ format: "date-time" }),
                  status: Type.Literal("active"),
                }),
              ),
            }),
          },
        },
      },
      async ({ auth }, reply) => {
        if (!auth) {
          return reply
            .code(401)
            .send({ error: { code: "authentication.required" } });
        }
        const result = await authority.listGrants.execute({
          accountId: auth.userId,
        });
        if (!result.success) {
          return failure(reply, result.error.code);
        }
        return reply.send({ data: result.value.map(projectGrant) });
      },
    );

    app.delete(
      base,
      { schema: { response: deletion } },
      async ({ auth }, reply) => {
        if (!auth) {
          return reply
            .code(401)
            .send({ error: { code: "authentication.required" } });
        }
        const result = await authority.revokeAllGrants.execute({
          accountId: auth.userId,
        });
        return result.success
          ? reply.code(204).send()
          : failure(reply, result.error.code);
      },
    );

    app.delete<{ Params: { grantId: string } }>(
      `${base}/:grantId`,
      {
        schema: { params: Type.Object({ grantId }), response: deletion },
      },
      async ({ auth, params }, reply) => {
        if (!auth) {
          return reply
            .code(401)
            .send({ error: { code: "authentication.required" } });
        }
        const result = await authority.revokeGrant.execute({
          accountId: auth.userId,
          grantId: params.grantId,
        });
        return result.success
          ? reply.code(204).send()
          : failure(reply, result.error.code);
      },
    );

    app.delete<{ Params: { grantId: string; permission: string } }>(
      `${base}/:grantId/permissions/:permission`,
      {
        schema: {
          params: Type.Object({ grantId, permission }),
          response: deletion,
        },
      },
      async ({ auth, params }, reply) => {
        if (!auth) {
          return reply
            .code(401)
            .send({ error: { code: "authentication.required" } });
        }
        const result = await authority.withdrawPermission.execute({
          accountId: auth.userId,
          ...params,
        });
        return result.success
          ? reply.code(204).send()
          : failure(reply, result.error.code);
      },
    );
  };
}
