import type { IntegrationEvent } from "@architecture/messaging/domain";
import { validate as isUuid } from "uuid";

export const delegatedAuditTopics = [
  "iam.delegated-client-changed",
  "iam.delegated-grant-created",
  "iam.delegated-grant-extended",
  "iam.delegated-permission-withdrawn",
  "iam.delegated-grants-revoked",
] as const;

const clientChanges = new Set([
  "registered",
  "activated",
  "disabled",
  "metadata_changed",
  "policy_changed",
]);
const userRevocations = new Set([
  "password_replaced",
  "login_identity_replaced",
  "mfa_activated",
  "mfa_deactivated",
  "backup_codes_regenerated",
  "account_deletion_requested",
  "user_revocation",
  "required_permission_withdrawn",
]);
const administratorRevocations = new Set([
  "client_disabled",
  "client_policy_changed",
  "account_suspended",
]);
const revocationReasons = {
  administrator: administratorRevocations,
  user: userRevocations,
  anonymous: new Set(["recovery_password_replaced"]),
};

function uuid(value: unknown): value is string {
  return typeof value === "string" && isUuid(value);
}

function code(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 128 &&
    Boolean(value.trim()) &&
    Array.from(value).every((character) => {
      const point = character.codePointAt(0) ?? 0;
      return point >= 32 && point !== 127;
    })
  );
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]) {
  return Object.keys(value).every((key) => keys.includes(key));
}

function invalid(): never {
  throw new Error("Invalid delegated authorization audit fact");
}

function matchesActor(
  actorType: unknown,
  actorId: unknown,
  subjectId: string,
): actorType is keyof typeof revocationReasons {
  switch (actorType) {
    case "anonymous":
      return actorId === undefined;
    case "administrator":
      return uuid(actorId);
    case "user":
      return actorId === subjectId;
    default:
      return false;
  }
}

function readContext(event: IntegrationEvent) {
  const { actorType, actorId, subjectId } = event.context;
  if (
    !uuid(subjectId) ||
    !exactKeys(event.context, ["actorType", "actorId", "subjectId"]) ||
    !matchesActor(actorType, actorId, subjectId)
  ) {
    invalid();
  }
  return {
    actorType,
    subjectId,
    ...(typeof actorId === "string" && { actorId }),
  } as const;
}

function clientMetadata(
  event: IntegrationEvent,
  context: ReturnType<typeof readContext>,
  operationId: string,
) {
  const { clientId, kind, revision } = event.payload;
  if (
    context.actorType !== "administrator" ||
    context.actorId !== context.subjectId ||
    !uuid(clientId) ||
    event.aggregateId !== clientId ||
    typeof kind !== "string" ||
    !clientChanges.has(kind) ||
    typeof revision !== "number" ||
    !Number.isSafeInteger(revision) ||
    revision < 0 ||
    !exactKeys(event.payload, ["operationId", "clientId", "kind", "revision"])
  ) {
    invalid();
  }
  return { operationId, clientId, kind, revision };
}

function revocationMetadata(
  event: IntegrationEvent,
  context: ReturnType<typeof readContext>,
  operationId: string,
) {
  const { clientId, grantId, resourceId, reason, affectedGrantCount } =
    event.payload;
  if (
    event.aggregateId !== context.subjectId ||
    typeof reason !== "string" ||
    !revocationReasons[context.actorType].has(reason) ||
    typeof affectedGrantCount !== "number" ||
    !Number.isSafeInteger(affectedGrantCount) ||
    affectedGrantCount < 1 ||
    (clientId !== undefined && !uuid(clientId)) ||
    (resourceId !== undefined && !code(resourceId)) ||
    (grantId !== undefined &&
      (!uuid(grantId) ||
        !clientId ||
        !resourceId ||
        affectedGrantCount !== 1)) ||
    !exactKeys(event.payload, [
      "operationId",
      "userId",
      "reason",
      "affectedGrantCount",
      "clientId",
      "resourceId",
      "grantId",
    ])
  ) {
    invalid();
  }
  return {
    operationId,
    reason,
    affectedGrantCount,
    ...(clientId && { clientId }),
    ...(resourceId && { resourceId }),
    ...(grantId && { grantId }),
  };
}

function grantMetadata(
  event: IntegrationEvent,
  actorType: keyof typeof revocationReasons,
  operationId: string,
) {
  const { clientId, grantId, resourceId, permissions } = event.payload;
  const hasPermissions = event.topic !== "iam.delegated-grant-created";
  const keys = ["operationId", "userId", "grantId", "clientId", "resourceId"];
  if (
    !uuid(grantId) ||
    event.aggregateId !== grantId ||
    !uuid(clientId) ||
    !code(resourceId) ||
    !(
      actorType === "user" ||
      (actorType === "administrator" &&
        event.topic === "iam.delegated-permission-withdrawn")
    ) ||
    !exactKeys(
      event.payload,
      hasPermissions ? [...keys, "permissions"] : keys,
    ) ||
    (hasPermissions &&
      (!Array.isArray(permissions) ||
        permissions.length < 1 ||
        permissions.length > 100 ||
        !permissions.every(code) ||
        new Set(permissions).size !== permissions.length))
  ) {
    invalid();
  }
  return {
    operationId,
    grantId,
    clientId,
    resourceId,
    ...(hasPermissions && { permissions }),
  };
}

export function readDelegatedAuditFact(event: IntegrationEvent) {
  if (!(delegatedAuditTopics as readonly string[]).includes(event.topic)) {
    return undefined;
  }
  const { operationId, userId } = event.payload;
  if (
    !uuid(event.eventId) ||
    !Number.isFinite(event.occurredAt.getTime()) ||
    !uuid(operationId)
  ) {
    invalid();
  }
  const context = readContext(event);
  if (event.topic === "iam.delegated-client-changed") {
    return { context, metadata: clientMetadata(event, context, operationId) };
  }
  if (userId !== context.subjectId) {
    invalid();
  }
  const metadata =
    event.topic === "iam.delegated-grants-revoked"
      ? revocationMetadata(event, context, operationId)
      : grantMetadata(event, context.actorType, operationId);
  return { context, metadata };
}
