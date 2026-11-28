import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import {
  getConnectedApplications,
  revokeConnectedApplication,
  withdrawConnectedPermission,
} from "#services/api";

type Change =
  | { kind: "all" }
  | { kind: "one"; id: string; application: string }
  | { kind: "permission"; id: string; code: string; description: string };

export function ConnectedApplications({ userId }: { readonly userId: string }) {
  const { t, i18n } = useTranslation();
  const client = useQueryClient();
  const key = ["connected-applications", userId];
  const apps = useQuery({
    queryKey: key,
    queryFn: getConnectedApplications,
    retry: false,
  });
  const [confirmation, setConfirmation] = useState<Change | null>(null);
  const change = useMutation({
    mutationFn: (action: Change) => {
      if (action.kind === "permission") {
        return withdrawConnectedPermission(action.id, action.code);
      }
      return revokeConnectedApplication(
        action.kind === "one" ? action.id : undefined,
      );
    },
    onSuccess: async () => {
      setConfirmation(null);
      await client.invalidateQueries({ queryKey: key });
    },
  });
  function confirm(action: Change) {
    change.reset();
    setConfirmation(action);
  }
  function confirmationText(action: Change) {
    switch (action.kind) {
      case "all":
        return t("connectedApps.confirmAll");
      case "one":
        return t("connectedApps.confirmOne", {
          application: action.application,
        });
      case "permission":
        return t("connectedApps.confirmPermission", {
          permission: action.description,
        });
    }
  }

  return (
    <section className="space-y-4 rounded-3xl border border-slate-800 bg-slate-900/80 p-6">
      <h2 className="text-xl font-semibold">{t("connectedApps.title")}</h2>
      {apps.isPending && (
        <output className="block">{t("common.loading")}</output>
      )}
      {apps.isError && <p role="alert">{t("connectedApps.loadError")}</p>}
      {apps.data?.length === 0 && <p>{t("connectedApps.empty")}</p>}
      {change.isSuccess && (
        <output className="block">{t("connectedApps.saved")}</output>
      )}
      {change.isError && <p role="alert">{t("connectedApps.changeError")}</p>}
      {apps.data?.map((app) => (
        <article
          key={app.id}
          className="space-y-3 rounded-2xl border border-slate-700 p-4"
        >
          <h3 className="font-semibold">{app.applicationName}</h3>
          <p className="break-all text-sm text-slate-300">
            {t("delegatedConsent.applicationId", { id: app.applicationId })}
          </p>
          <p className="text-sm text-slate-300">
            {t(`connectedApps.status.${app.status}`)}
          </p>
          <p className="break-all text-sm text-slate-300">
            {t("delegatedConsent.resource", { resource: app.resourceId })}
          </p>
          <p className="text-sm text-slate-300">
            {t("connectedApps.since", {
              date: new Intl.DateTimeFormat(i18n.resolvedLanguage).format(
                new Date(app.authorizedAt),
              ),
            })}
          </p>
          <ul className="space-y-2">
            {app.permissions.map(({ code, description, required }) => (
              <li key={code} className="flex flex-wrap items-center gap-3">
                <span>{description}</span>
                {required ? (
                  <span className="text-sm text-slate-300">
                    {t("connectedApps.required")}
                  </span>
                ) : (
                  <button
                    type="button"
                    className="text-sm text-sky-300 underline"
                    disabled={change.isPending}
                    onClick={() =>
                      confirm({
                        kind: "permission",
                        id: app.id,
                        code,
                        description,
                      })
                    }
                  >
                    {t("connectedApps.withdraw", { permission: description })}
                  </button>
                )}
              </li>
            ))}
          </ul>
          {app.permissions.some(({ required }) => required) && (
            <p className="text-sm text-slate-300">
              {t("connectedApps.requiredConsequence")}
            </p>
          )}
          <button
            type="button"
            disabled={change.isPending}
            className="rounded-full border border-rose-700 px-4 py-2 text-sm text-rose-300"
            onClick={() =>
              confirm({
                kind: "one",
                id: app.id,
                application: app.applicationName,
              })
            }
          >
            {t("connectedApps.revoke", { application: app.applicationName })}
          </button>
        </article>
      ))}
      {Boolean(apps.data?.length) && (
        <button
          type="button"
          disabled={change.isPending}
          className="rounded-full border border-rose-700 px-4 py-2 text-sm text-rose-300"
          onClick={() => confirm({ kind: "all" })}
        >
          {t("connectedApps.revokeAll")}
        </button>
      )}
      {confirmation && (
        <div className="space-y-3 rounded-2xl border border-slate-700 p-4">
          <output className="block">{confirmationText(confirmation)}</output>
          <div className="flex gap-3">
            <button
              type="button"
              disabled={change.isPending}
              className="rounded-full bg-rose-700 px-4 py-2"
              onClick={() => change.mutate(confirmation)}
            >
              {t("connectedApps.confirm")}
            </button>
            <button
              type="button"
              disabled={change.isPending}
              className="rounded-full border border-slate-600 px-4 py-2"
              onClick={() => setConfirmation(null)}
            >
              {t("delegatedConsent.cancel")}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
