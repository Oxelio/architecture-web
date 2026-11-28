import type { IntegrationEvent } from "@architecture/messaging/domain";
import { v5, validate as isUuid } from "uuid";

const revocations = new Map([
  ["password_replaced", "user"],
  ["recovery_password_replaced", "anonymous"],
  ["login_identity_replaced", "user"],
  ["mfa_activated", "user"],
  ["mfa_deactivated", "user"],
  ["backup_codes_regenerated", "user"],
  ["account_suspended", "administrator"],
  ["account_deletion_requested", "user"],
  ["client_disabled", "administrator"],
  ["client_policy_changed", "administrator"],
  ["user_revocation", "user"],
  ["required_permission_withdrawn", "user"],
]);
const groupNamespace = v5(
  "architecture-web/notifications/delegated-revocation/v1",
  v5.URL,
);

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

function matchesActor(actorType: unknown, actorId: unknown, subjectId: string) {
  switch (actorType) {
    case "user":
      return actorId === subjectId;
    case "administrator":
      return uuid(actorId);
    case "anonymous":
      return actorId === undefined;
    default:
      return false;
  }
}

export function readDelegatedNotification(event: IntegrationEvent) {
  const revoked = event.topic === "iam.delegated-grants-revoked";
  const extended = event.topic === "iam.delegated-grant-extended";
  if (!revoked && !extended && event.topic !== "iam.delegated-grant-created") {
    return undefined;
  }
  const { actorType, actorId, subjectId } = event.context;
  const {
    userId,
    operationId,
    grantId,
    clientId,
    resourceId,
    reason,
    affectedGrantCount,
    permissions,
  } = event.payload;
  const requiredActor =
    revoked && typeof reason === "string" ? revocations.get(reason) : "user";
  const invalid = () =>
    new Error("Invalid delegated authorization notification fact");
  if (
    !uuid(event.eventId) ||
    !Number.isFinite(event.occurredAt.getTime()) ||
    !uuid(userId) ||
    subjectId !== userId ||
    !uuid(operationId) ||
    !requiredActor ||
    actorType !== requiredActor ||
    !matchesActor(actorType, actorId, userId) ||
    Object.keys(event.context).some(
      (key) => !["actorType", "actorId", "subjectId"].includes(key),
    )
  ) {
    throw invalid();
  }

  const keys = ["userId", "operationId", "grantId", "clientId", "resourceId"];
  if (revoked) {
    if (
      event.aggregateId !== userId ||
      typeof reason !== "string" ||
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
      Object.keys(event.payload).some(
        (key) => ![...keys, "reason", "affectedGrantCount"].includes(key),
      )
    ) {
      throw invalid();
    }
    return {
      userId,
      operationKey: v5(`${operationId}:${userId}`, groupNamespace),
    };
  }

  if (
    !uuid(grantId) ||
    event.aggregateId !== grantId ||
    !uuid(clientId) ||
    !code(resourceId) ||
    Object.keys(event.payload).some(
      (key) => !(extended ? [...keys, "permissions"] : keys).includes(key),
    ) ||
    (extended &&
      (!Array.isArray(permissions) ||
        permissions.length === 0 ||
        permissions.length > 100 ||
        !permissions.every(code) ||
        new Set(permissions).size !== permissions.length))
  ) {
    throw invalid();
  }
  return { userId };
}
