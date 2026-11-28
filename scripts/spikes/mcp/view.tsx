import { App, PostMessageTransport } from "@modelcontextprotocol/ext-apps";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { z } from "zod";

const preference = z.object({
  channel: z.enum(["email", "slack", "sms"]),
  enabled: z.boolean(),
});
const preferences = z.object({
  preferences: z.array(preference),
  canChange: z.boolean(),
});
const summary = z.object({
  identifier: z.string(),
  emailVerified: z.boolean().optional(),
  createdAt: z.string(),
});
const bridge = new App({
  name: "Account preferences feasibility",
  version: "0.0.0",
});
const connected = bridge.connect(
  new PostMessageTransport(window.parent, window.parent),
);

export function AccountView() {
  const [data, setData] = useState<z.infer<typeof preferences>>();
  const [account, setAccount] = useState<z.infer<typeof summary>>();
  const [feedback, setFeedback] = useState("Loading preferences");
  const [busy, setBusy] = useState(false);

  async function loadPreferences() {
    const result = await bridge.callServerTool({
      name: "get_notification_preferences",
      arguments: {},
    });
    if (result.isError) {
      throw new Error("Preferences unavailable");
    }
    setData(preferences.parse(result.structuredContent));
  }

  useEffect(() => {
    void connected
      .then(loadPreferences)
      .then(() => setFeedback(""))
      .catch(() => setFeedback("Preferences unavailable"));
  }, []);

  async function setPreference(item: z.infer<typeof preference>) {
    setBusy(true);
    try {
      const result = await bridge.callServerTool({
        name: "set_notification_preference",
        arguments: { channel: item.channel, enabled: !item.enabled },
      });
      if (result.isError) {
        throw new Error("Change declined");
      }
      const saved = preference.parse(result.structuredContent);
      setData(
        (current) =>
          current && {
            ...current,
            preferences: current.preferences.map((entry) =>
              entry.channel === saved.channel ? saved : entry,
            ),
          },
      );
      setFeedback("Preference saved");
    } catch {
      setFeedback("Preference could not be changed");
    } finally {
      setBusy(false);
    }
  }

  async function showSummary() {
    try {
      const result = await bridge.callServerTool({
        name: "get_my_account",
        arguments: {},
      });
      if (result.isError) {
        throw new Error("Summary unavailable");
      }
      setAccount(summary.parse(result.structuredContent));
    } catch {
      setFeedback("Account summary unavailable");
    }
  }

  return (
    <main>
      <h1>Optional notification preferences</h1>
      <p>
        Delivery depends on destination and policy. Mandatory security
        notifications remain active.
      </p>
      <ul>
        {data?.preferences.map((item) => (
          <li key={item.channel}>
            <span>
              {item.channel} {item.enabled ? "enabled" : "disabled"}
            </span>{" "}
            {data.canChange && (
              <button
                disabled={busy}
                onClick={() => {
                  void setPreference(item);
                }}
              >
                {item.enabled ? "Disable" : "Enable"} {item.channel}
              </button>
            )}
          </li>
        ))}
      </ul>
      {data && (
        <button
          onClick={() => {
            void showSummary();
          }}
        >
          Show account summary
        </button>
      )}
      {account && (
        <section>
          <h2>Account summary</h2>
          <p>{account.identifier}</p>
          {account.emailVerified !== undefined && (
            <p>Email {account.emailVerified ? "verified" : "unverified"}</p>
          )}
          <p>
            Created{" "}
            <time dateTime={account.createdAt}>
              {account.createdAt.slice(0, 10)}
            </time>
          </p>
        </section>
      )}
      <output aria-live="polite">{feedback}</output>
    </main>
  );
}

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(<AccountView />);
}
