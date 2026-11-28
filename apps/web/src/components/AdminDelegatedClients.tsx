import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, CircleAlert } from "lucide-react";
import { type SubmitEvent, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  ApiRequestError,
  changeDelegatedClient,
  type DelegatedClient,
  type DelegatedClientCommand,
  type DelegatedClientPolicy,
  type DelegatedResource,
  getDelegatedClients,
  registerDelegatedClient,
} from "#services/api";

const field =
  "w-full rounded-xl border border-slate-600 bg-slate-950 px-3 py-2 text-slate-100";
const button =
  "rounded-xl border border-slate-600 px-4 py-2 font-medium text-slate-100 hover:bg-slate-800 disabled:opacity-50";
const queryKey = ["admin-delegated-clients"];
type CriticalChange = Exclude<DelegatedClientCommand, { kind: "rename" }>;
type Access = "unavailable" | "required" | "optional";
type Operation = DelegatedClientCommand["kind"] | "register";
interface Notice {
  readonly operation: Operation | "list";
  readonly error: boolean;
  readonly key: string;
}

function compareExact(left: string, right: string) {
  return (
    left.localeCompare(right, "en") ||
    Number(left > right) - Number(left < right)
  );
}

function configurationSignature(
  redirectUris: readonly string[],
  policies: readonly DelegatedClientPolicy[],
) {
  return JSON.stringify([
    redirectUris.toSorted(compareExact),
    policies
      .map(({ resourceId, required, optional }) => ({
        resourceId,
        required: required.toSorted(compareExact),
        optional: optional.toSorted(compareExact),
      }))
      .sort((left, right) => compareExact(left.resourceId, right.resourceId)),
  ]);
}

function ClientFeedback({ notice }: Readonly<{ notice: Notice }>) {
  const { t } = useTranslation();
  const layout =
    "flex w-full items-start gap-2 rounded-xl border px-3 py-2 text-sm";
  if (notice.error) {
    return (
      <p
        role="alert"
        className={`${layout} border-rose-500/40 bg-rose-950/30 text-rose-200`}
      >
        <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        {t(notice.key)}
      </p>
    );
  }
  return (
    <output
      className={`${layout} border-emerald-500/30 bg-emerald-950/30 text-emerald-100`}
    >
      <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      {t(notice.key)}
    </output>
  );
}

export function AdminDelegatedClients() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey, queryFn: getDelegatedClients });
  const [selected, setSelected] = useState<DelegatedClient>();
  const [registrationOpen, setRegistrationOpen] = useState(false);
  const [publicId, setPublicId] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>();
  const submitting = useRef(false);

  async function perform(
    operation: Operation,
    action: () => Promise<DelegatedClient>,
  ) {
    if (submitting.current) {
      return false;
    }
    submitting.current = true;
    setBusy(true);
    setNotice(undefined);
    try {
      const client = await action();
      await queryClient.invalidateQueries({ queryKey });
      setSelected(client);
      setRegistrationOpen(false);
      setPublicId("");
      setName("");
      setNotice({
        operation,
        error: false,
        key:
          operation === "register"
            ? "delegatedClients.saved"
            : `delegatedClients.success.${operation}`,
      });
      return true;
    } catch (error) {
      const code =
        error instanceof ApiRequestError &&
        error.code.startsWith("delegated_clients.")
          ? error.code.split(".")[1]
          : "unexpected";
      if (code === "revision_conflict") {
        await queryClient.invalidateQueries({ queryKey });
        setSelected(undefined);
      }
      setNotice({
        operation: code === "revision_conflict" ? "list" : operation,
        error: true,
        key: `delegatedClients.errors.${code}`,
      });
      return false;
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <section
      aria-labelledby="delegated-clients-title"
      className="space-y-4 rounded-3xl border border-slate-700 bg-slate-900/80 p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2
          id="delegated-clients-title"
          className="text-xl font-semibold text-white"
        >
          {t("delegatedClients.title")}
        </h2>
        <button
          className={button}
          type="button"
          disabled={busy}
          onClick={() => {
            setRegistrationOpen(!registrationOpen);
            setSelected(undefined);
            setNotice(undefined);
          }}
        >
          {t(
            registrationOpen
              ? "delegatedClients.cancel"
              : "delegatedClients.register",
          )}
        </button>
      </div>
      {query.isPending && <p>{t("common.loading")}</p>}
      {query.isError && (
        <ClientFeedback
          notice={{
            operation: "list",
            error: true,
            key: "delegatedClients.errors.unexpected",
          }}
        />
      )}
      {notice &&
        (notice.operation === "list" ||
          (notice.operation === "register" && !registrationOpen)) && (
          <ClientFeedback notice={notice} />
        )}
      {registrationOpen && (
        <form
          className="grid gap-3 md:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            void perform("register", () =>
              registerDelegatedClient({ publicId, displayName: name }),
            );
          }}
        >
          <label>
            {t("delegatedClients.publicId")}
            <input
              className={field}
              value={publicId}
              onChange={(event) => setPublicId(event.target.value)}
              required
              maxLength={128}
              disabled={busy}
            />
          </label>
          <label>
            {t("delegatedClients.displayName")}
            <input
              className={field}
              value={name}
              onChange={(event) => setName(event.target.value)}
              required
              maxLength={160}
              disabled={busy}
            />
          </label>
          <button className={button} type="submit" disabled={busy}>
            {t("delegatedClients.createDisabled")}
          </button>
          {notice?.operation === "register" && (
            <div className="md:col-span-2">
              <ClientFeedback notice={notice} />
            </div>
          )}
        </form>
      )}
      {!registrationOpen && query.data && (
        <>
          {query.data.clients.length === 0 ? (
            <p>{t("delegatedClients.empty")}</p>
          ) : (
            <ul className="grid gap-2 md:grid-cols-2">
              {query.data.clients.map((client) => (
                <li key={client.id}>
                  <button
                    type="button"
                    className={`${button} w-full text-left`}
                    aria-pressed={client.id === selected?.id}
                    disabled={busy}
                    onClick={() => {
                      setSelected(client);
                      setNotice(undefined);
                    }}
                  >
                    <span className="block">{client.displayName}</span>
                    <span className="block break-all text-sm text-slate-400">
                      {client.publicId} ·{" "}
                      {t(
                        client.enabled
                          ? "delegatedClients.enabled"
                          : "delegatedClients.disabled",
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {selected && (
            <ClientEditor
              key={`${selected.id}:${selected.revision}`}
              client={selected}
              resources={query.data.resources}
              busy={busy}
              notice={notice}
              clearNotice={() => setNotice(undefined)}
              save={(command, confirmation) =>
                perform(command.kind, () =>
                  changeDelegatedClient(
                    selected.id,
                    selected.revision,
                    command,
                    confirmation,
                  ),
                )
              }
            />
          )}
        </>
      )}
    </section>
  );
}

function ClientEditor({
  client,
  resources,
  busy,
  notice,
  clearNotice,
  save,
}: Readonly<{
  client: DelegatedClient;
  resources: DelegatedResource[];
  busy: boolean;
  notice: Notice | undefined;
  clearNotice: () => void;
  save: (
    command: DelegatedClientCommand,
    confirmation?: { password: string; mfaCode?: string },
  ) => Promise<boolean>;
}>) {
  const { t } = useTranslation();
  const [name, setName] = useState(client.displayName);
  const [uris, setUris] = useState(client.redirectUris.join("\n"));
  const [policies, setPolicies] = useState(client.policies);
  const [confirmation, setConfirmation] = useState<CriticalChange>();
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [explicit, setExplicit] = useState(false);
  const redirectUris = uris
    .split(/\r?\n/u)
    .map((uri) => uri.trim())
    .filter(Boolean);
  const configurationChanged =
    configurationSignature(redirectUris, policies) !==
    configurationSignature(client.redirectUris, client.policies);

  function review(change: CriticalChange) {
    clearNotice();
    setConfirmation(change);
  }

  function updatePolicy(
    resourceId: string,
    permission: string,
    choice: Access,
  ) {
    const current = policies.find((entry) => entry.resourceId === resourceId);
    const next: DelegatedClientPolicy = {
      resourceId,
      required: (current?.required ?? []).filter((item) => item !== permission),
      optional: (current?.optional ?? []).filter((item) => item !== permission),
    };
    if (choice !== "unavailable") {
      next[choice].push(permission);
    }
    setPolicies([
      ...policies.filter((entry) => entry.resourceId !== resourceId),
      ...(next.required.length || next.optional.length ? [next] : []),
    ]);
  }

  function confirm(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (confirmation && explicit) {
      void save(confirmation, {
        password,
        ...(code ? { mfaCode: code } : {}),
      }).then((saved) => {
        if (saved) {
          setConfirmation(undefined);
        }
      });
      setPassword("");
      setCode("");
      setExplicit(false);
    }
  }

  if (confirmation) {
    return (
      <form
        className="space-y-3 rounded-2xl border border-slate-600 p-4"
        onSubmit={confirm}
      >
        <h3 className="font-semibold text-white">
          {t(`delegatedClients.confirm.${confirmation.kind}`, {
            name: client.displayName,
          })}
        </h3>
        {confirmation.kind === "disable" && (
          <p>{t("delegatedClients.permanentRevocation")}</p>
        )}
        {confirmation.kind === "configure" && (
          <dl className="space-y-2">
            <div>
              <dt>{t("delegatedClients.redirectUris")}</dt>
              <dd className="break-all">
                {confirmation.redirectUris.join(", ") || "–"}
              </dd>
            </div>
            {confirmation.policies.map(({ resourceId, required, optional }) => (
              <div key={resourceId}>
                <dt>{resources.find(({ id }) => id === resourceId)?.uri}</dt>
                <dd>
                  {t("delegatedClients.required")} {required.join(", ") || "–"}{" "}
                  · {t("delegatedClients.optional")}{" "}
                  {optional.join(", ") || "–"}
                </dd>
              </div>
            ))}
          </dl>
        )}
        <label className="block">
          {t("delegatedClients.password")}
          <input
            className={field}
            type="password"
            autoComplete="current-password"
            required
            value={password}
            disabled={busy}
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>
        <label className="block">
          {t("delegatedClients.mfa")}
          <input
            className={field}
            autoComplete="one-time-code"
            value={code}
            disabled={busy}
            onChange={(event) => setCode(event.target.value)}
          />
        </label>
        <label className="flex gap-2">
          <input
            type="checkbox"
            checked={explicit}
            disabled={busy}
            onChange={(event) => setExplicit(event.target.checked)}
          />
          {t("delegatedClients.explicit")}
        </label>
        {notice?.operation === confirmation.kind && (
          <ClientFeedback notice={notice} />
        )}
        <div className="flex gap-2">
          <button
            className={button}
            type="submit"
            disabled={busy || !explicit || !password}
          >
            {t("delegatedClients.apply")}
          </button>
          <button
            className={button}
            type="button"
            disabled={busy}
            onClick={() => {
              clearNotice();
              setConfirmation(undefined);
              setPassword("");
              setCode("");
              setExplicit(false);
            }}
          >
            {t("delegatedClients.cancel")}
          </button>
        </div>
      </form>
    );
  }

  return (
    <div className="space-y-4 rounded-2xl border border-slate-600 p-4">
      <h3 className="text-lg font-semibold text-white">{client.displayName}</h3>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void save({ kind: "rename", displayName: name });
        }}
      >
        <label className="grow">
          {t("delegatedClients.displayName")}
          <input
            className={field}
            value={name}
            onChange={(event) => setName(event.target.value)}
            required
            maxLength={160}
            disabled={busy}
          />
        </label>
        <button
          className={button}
          type="submit"
          disabled={busy || name.trim() === client.displayName}
        >
          {t("delegatedClients.rename")}
        </button>
        {notice?.operation === "rename" && <ClientFeedback notice={notice} />}
      </form>
      <label className="block">
        {t("delegatedClients.redirectUris")}
        <textarea
          className={field}
          rows={3}
          value={uris}
          disabled={busy}
          onChange={(event) => setUris(event.target.value)}
        />
      </label>
      {resources.map((resource) => (
        <fieldset
          key={resource.id}
          className="space-y-2 rounded-xl border border-slate-700 p-3"
        >
          <legend className="break-all px-1">{resource.uri}</legend>
          {resource.permissions.map(({ code: permission, description }) => {
            const policy = policies.find(
              (entry) => entry.resourceId === resource.id,
            );
            const optionalAccess = policy?.optional.includes(permission)
              ? "optional"
              : "unavailable";
            const access = policy?.required.includes(permission)
              ? "required"
              : optionalAccess;
            return (
              <label key={permission} className="grid gap-1 md:grid-cols-2">
                {description}
                <select
                  className={field}
                  value={access}
                  disabled={busy}
                  onChange={(event) =>
                    updatePolicy(
                      resource.id,
                      permission,
                      event.target.value as Access,
                    )
                  }
                >
                  {(["unavailable", "required", "optional"] as const).map(
                    (option) => (
                      <option key={option} value={option}>
                        {t(`delegatedClients.${option}`)}
                      </option>
                    ),
                  )}
                </select>
              </label>
            );
          })}
        </fieldset>
      ))}
      {!resources.length && <p>{t("delegatedClients.noResources")}</p>}
      {notice &&
        ["configure", "enable", "disable"].includes(notice.operation) && (
          <ClientFeedback notice={notice} />
        )}
      <div className="flex flex-wrap gap-2">
        <button
          className={button}
          type="button"
          disabled={busy || !configurationChanged}
          onClick={() => review({ kind: "configure", redirectUris, policies })}
        >
          {t("delegatedClients.configure")}
        </button>
        <button
          className={button}
          type="button"
          disabled={
            busy ||
            (!client.enabled &&
              (!client.redirectUris.length || !client.policies.length))
          }
          onClick={() =>
            review({ kind: client.enabled ? "disable" : "enable" })
          }
        >
          {t(
            client.enabled
              ? "delegatedClients.disable"
              : "delegatedClients.enable",
          )}
        </button>
      </div>
    </div>
  );
}
