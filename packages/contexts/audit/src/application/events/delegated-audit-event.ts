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

function uuid(value: unknown): value is string {
  return typeof value === "string" && isUuid(value);
}

function code(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 128 &&
    Boolean(value.trim()) &&
    !Array.from(value).some(
      (character) =>
        character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
    )
  );
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]) {
  return Object.keys(value).every((key) => keys.includes(key));
}

function invalid(): never {
  throw new Error("Invalid delegated authorization audit fact");
}

export function readDelegatedAuditFact(event: IntegrationEvent) {
  if (!(delegatedAuditTopics as readonly string[]).includes(event.topic)) {
    return undefined;
  }

  const { actorType, actorId, subjectId } = event.context;
  const {
    userId,
    operationId,
    clientId,
    grantId,
    resourceId,
    permissions,
    kind,
    revision,
    reason,
    affectedGrantCount,
  } = event.payload;
  if (
    !uuid(event.eventId) ||
    !Number.isFinite(event.occurredAt.getTime()) ||
    !uuid(operationId) ||
    !uuid(subjectId) ||
    !exactKeys(event.context, ["actorType", "actorId", "subjectId"]) ||
    (actorType !== "anonymous" &&
      actorType !== "administrator" &&
      actorType !== "user") ||
    !(actorType === "anonymous"
      ? actorId === undefined
      : actorType === "administrator"
        ? uuid(actorId)
        : actorType === "user" && actorId === subjectId)
  ) {
    invalid();
  }
  const context = {
    actorType,
    subjectId,
    ...(typeof actorId === "string" && { actorId }),
  } as const;

  if (event.topic === "iam.delegated-client-changed") {
    if (
      actorType !== "administrator" ||
      actorId !== subjectId ||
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
    return { context, metadata: { operationId, clientId, kind, revision } };
  }

  if (userId !== subjectId) {
    invalid();
  }
  if (event.topic === "iam.delegated-grants-revoked") {
    if (
      event.aggregateId !== subjectId ||
      typeof reason !== "string" ||
      !(actorType === "administrator"
        ? administratorRevocations.has(reason)
        : actorType === "user"
          ? userRevocations.has(reason)
          : reason === "recovery_password_replaced") ||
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
      context,
      metadata: {
        operationId,
        reason,
        affectedGrantCount,
        ...(clientId && { clientId }),
        ...(resourceId && { resourceId }),
        ...(grantId && { grantId }),
      },
    };
  }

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
    context,
    metadata: {
      operationId,
      grantId,
      clientId,
      resourceId,
      ...(hasPermissions && { permissions }),
    },
  };
}
