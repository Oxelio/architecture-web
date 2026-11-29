import {
  DelegatedAdmissionErrors,
  type DelegatedAdmissionEvaluation,
  type DelegatedAdmissionOutput,
  type DelegatedAuthorization,
  type SecurityEventRecorder,
} from "@architecture/iam/application";

import type { createOAuthArtifacts } from "./oauth-artifacts.js";
import type { OAuthTransaction } from "./oauth-transaction.js";

export interface ResourceAdmissionInput {
  readonly token: string | undefined;
  readonly resourceId: string;
  readonly permission: string;
  readonly advisoryPermission?: string;
  /** Absolute deadline on the performance.now() clock. */
  readonly deadline: number;
}

export function createOAuthResourceAdmission(
  transactions: {
    run(
      mode: "shared",
      deadline: number,
      evaluate: (
        transaction: Pick<OAuthTransaction, "reader">,
      ) => Promise<DelegatedAdmissionEvaluation>,
    ): Promise<DelegatedAdmissionEvaluation>;
  },
  artifacts: Pick<
    ReturnType<typeof createOAuthArtifacts>,
    "accessTokenAuthority"
  >,
  authority: Pick<DelegatedAuthorization, "evaluateAdmission">,
  audit?: SecurityEventRecorder,
) {
  return async ({
    token,
    resourceId,
    permission,
    advisoryPermission,
    deadline,
  }: ResourceAdmissionInput): Promise<DelegatedAdmissionOutput> => {
    const { decision, subjectId } = await transactions.run(
      "shared",
      deadline,
      async (tx) => {
        if (token === undefined) {
          return {
            decision: {
              success: false,
              error: DelegatedAdmissionErrors.missingCredential,
            },
          };
        }
        const verified = await artifacts.accessTokenAuthority(token);
        if (!verified) {
          return {
            decision: {
              success: false,
              error: DelegatedAdmissionErrors.unusableCredential,
            },
          };
        }
        return authority.evaluateAdmission(tx.reader, {
          ...verified,
          intendedResourceId: resourceId,
          permission,
          ...(advisoryPermission !== undefined && { advisoryPermission }),
        });
      },
    );
    if (!decision.success) {
      await audit?.record(
        "iam.delegated-authorization-denied",
        "denied",
        {
          actorType: subjectId ? "user" : "anonymous",
          ...(subjectId && { actorId: subjectId, subjectId }),
        },
        { reason: "resource_admission_denied" },
      );
    }
    return decision;
  };
}
