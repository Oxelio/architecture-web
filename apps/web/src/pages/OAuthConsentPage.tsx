import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router-dom";

import { oauthInteractionDestination } from "#app/lib/oauth-continuation";
interface Permission {
  code: string;
  description: string;
}
type Prompt = { accountLabel: string | null } & (
  | { phase: "login" }
  | {
      phase: "consent";
      applicationId: string;
      applicationName: string;
      resourceUri: string;
      required: Permission[];
      optional: Permission[];
    }
);
type Decision =
  | { confirm: true }
  | { selected: string[] }
  | { deny: true }
  | { cancel: true };

async function interactionRequest(
  uid: string,
  decision?: Decision,
): Promise<Prompt | null> {
  const response = await fetch(`/oauth/consent/${uid}/decision`, {
    credentials: "same-origin",
    redirect: "error",
    ...(decision && {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(decision),
    }),
  });
  if (!response.ok) {
    throw new Error(response.status >= 500 ? "unavailable" : "expired");
  }
  const payload = (await response.json()) as Prompt | { location: string };
  if ("location" in payload) {
    window.location.assign(
      oauthInteractionDestination(
        payload.location,
        uid,
        window.location.origin,
      ),
    );
    return null;
  }
  return payload;
}

export function OAuthConsentPage() {
  const { uid } = useParams();
  const { t } = useTranslation();
  if (!uid || !/^[A-Za-z0-9_-]{16,128}$/u.test(uid)) {
    return <p role="alert">{t("delegatedConsent.expired")}</p>;
  }
  return <ConsentInteraction key={uid} uid={uid} />;
}

function ConsentInteraction({ uid }: { readonly uid: string }) {
  const { t } = useTranslation();
  const [choices, setChoices] = useState<string[]>([]);
  const prompt = useQuery({
    queryKey: ["oauth-consent", uid],
    queryFn: () => interactionRequest(uid),
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const decision = useMutation({
    mutationFn: (value: Decision) => interactionRequest(uid, value),
  });
  const pending = decision.isPending || decision.isSuccess;
  const problem = decision.error ?? prompt.error;
  const consent = prompt.data;

  return (
    <section className="mx-auto max-w-xl space-y-6 rounded-3xl border border-slate-800 bg-slate-900 p-8">
      <h2 className="text-2xl font-semibold">{t("delegatedConsent.title")}</h2>
      {consent?.accountLabel && (
        <p>
          {t("delegatedConsent.account", { account: consent.accountLabel })}
        </p>
      )}
      {problem && (
        <p role="alert">
          {problem.message === "expired"
            ? t("delegatedConsent.expired")
            : t("delegatedConsent.unavailable")}
        </p>
      )}
      {prompt.isPending && (
        <output className="block">{t("common.loading")}</output>
      )}
      {consent?.phase === "login" && (
        <button
          type="button"
          className="rounded-full bg-indigo-600 px-5 py-2"
          disabled={pending}
          onClick={() => decision.mutate({ confirm: true })}
        >
          {t("delegatedConsent.continue")}
        </button>
      )}
      {consent?.phase === "consent" && (
        <form
          className="space-y-5"
          onSubmit={(event) => {
            event.preventDefault();
            decision.mutate({
              selected: [
                ...consent.required.map(({ code }) => code),
                ...choices,
              ],
            });
          }}
        >
          <div>
            <h3 className="text-lg font-semibold">{consent.applicationName}</h3>
            <p className="break-all text-sm text-slate-300">
              {t("delegatedConsent.applicationId", {
                id: consent.applicationId,
              })}
            </p>
            <p className="break-all text-sm text-slate-300">
              {t("delegatedConsent.resource", {
                resource: consent.resourceUri,
              })}
            </p>
          </div>
          {consent.required.length > 0 && (
            <div>
              <h4 className="font-medium">{t("delegatedConsent.required")}</h4>
              <ul className="list-disc pl-5">
                {consent.required.map(({ code, description }) => (
                  <li key={code}>{description}</li>
                ))}
              </ul>
            </div>
          )}
          {consent.optional.length > 0 && (
            <fieldset disabled={pending} className="space-y-2">
              <legend className="font-medium">
                {t("delegatedConsent.optional")}
              </legend>
              {consent.optional.map(({ code, description }) => (
                <label key={code} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={choices.includes(code)}
                    onChange={(event) => {
                      const checked = event.currentTarget.checked;
                      setChoices((previous) =>
                        checked
                          ? [...previous, code]
                          : previous.filter((item) => item !== code),
                      );
                    }}
                  />
                  {description}
                </label>
              ))}
            </fieldset>
          )}
          <div className="flex flex-wrap gap-3">
            <button
              type="submit"
              disabled={
                pending ||
                (consent.required.length === 0 && choices.length === 0)
              }
              className="rounded-full bg-indigo-600 px-5 py-2"
            >
              {t("delegatedConsent.allow")}
            </button>
            <button
              type="button"
              disabled={pending}
              className="rounded-full border border-slate-600 px-5 py-2"
              onClick={() => decision.mutate({ deny: true })}
            >
              {t("delegatedConsent.deny")}
            </button>
            <button
              type="button"
              disabled={pending}
              className="rounded-full px-5 py-2"
              onClick={() => decision.mutate({ cancel: true })}
            >
              {t("delegatedConsent.cancel")}
            </button>
          </div>
        </form>
      )}
      {!consent && problem && (
        <Link className="text-sky-300 underline" to="/">
          {t("nav.home")}
        </Link>
      )}
    </section>
  );
}
