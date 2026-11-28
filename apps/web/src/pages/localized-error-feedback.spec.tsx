// @vitest-environment jsdom

import {
  notifyManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { act, type ReactElement, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import i18n, { changeLanguage, type Language } from "#app/i18n";
import { AdminDelegatedClients } from "#components/AdminDelegatedClients";
import { AdminSecurityCenter } from "#components/AdminSecurityCenter";
import { ConnectedApplications } from "#components/ConnectedApplications";
import { SecurityCenter } from "#components/SecurityCenter";
import type { AdminUser } from "#services/api";

import { AdminPage } from "./AdminPage";
import { CancelDeletionPage } from "./CancelDeletionPage";
import { OAuthConsentPage } from "./OAuthConsentPage";
import { ProfilePage } from "./ProfilePage";
import { RecoveryPage } from "./RecoveryPage";
import { SignInPage } from "./SignInPage";
import { SignUpPage } from "./SignUpPage";
import { VerifyEmailPage } from "./VerifyEmailPage";

vi.hoisted(() => {
  // Node's Web Storage global can shadow jsdom's storage during i18n initialization.
  const { jsdom } = globalThis as typeof globalThis & {
    jsdom: { window: Pick<Window, "localStorage"> };
  };
  vi.stubGlobal("localStorage", jsdom.window.localStorage);
});

const loginPassword = "12345678";
const newPassword = "a unique registration passphrase";
const privateDetail = "internal traceback with private data";
const user: AdminUser = {
  userId: "member-id",
  email: "member@example.invalid",
  role: "user",
  status: "active",
  loginIdentifiers: [
    {
      kind: "email",
      value: "member@example.invalid",
      verificationStatus: "verified",
    },
  ],
  isEmailVerified: true,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
};
const fetchApi = vi.fn<typeof fetch>();
let container: HTMLDivElement;
let client: QueryClient;
let root: Root;

beforeAll(() => {
  notifyManager.setNotifyFunction((callback) => {
    void act(callback);
  });
});

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", fetchApi);
  fetchApi.mockReset();
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  client.setQueryData(["public-capabilities"], {
    publicRegistration: true,
    allowedLoginIdentifiers: ["email"],
  });
  client.setQueryData(["password-policy"], { minLength: 16, maxLength: 48 });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await i18n.changeLanguage("en");
});

afterEach(async () => {
  await act(() => root.unmount());
  client.clear();
  container.remove();
  vi.useRealTimers();
});

afterAll(() => {
  notifyManager.setNotifyFunction((callback) => callback());
  vi.unstubAllGlobals();
});

async function render(page: ReactElement, path = "/") {
  await act(() => {
    root.render(
      <StrictMode>
        <QueryClientProvider client={client}>
          <MemoryRouter
            initialEntries={[path]}
            future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
          >
            <Routes>
              <Route path="/profile" element={<p>Profile destination</p>} />
              <Route path="/signin" element={<p>Sign-in destination</p>} />
              <Route
                path="/oauth/consent/:uid"
                element={
                  path.startsWith("/oauth/consent/") ? (
                    page
                  ) : (
                    <p>Consent destination</p>
                  )
                }
              />
              <Route path="*" element={page} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      </StrictMode>,
    );
  });
}

function element<T extends HTMLElement>(selector: string): T {
  const match = container.querySelector<T>(selector);
  if (!match) {
    throw new Error(`Missing element ${selector}`);
  }
  return match;
}

async function enter(selector: string, value: string) {
  const input = element<HTMLInputElement | HTMLTextAreaElement>(selector);
  const prototype =
    input instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const setValue = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
  await act(() => {
    setValue?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function submit() {
  await act(() => {
    element("form").dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    );
  });
}

async function click(selector: string) {
  await act(() => element(selector).click());
}

async function clickButton(label: string) {
  const button = Array.from(container.querySelectorAll("button")).find(
    (node) => node.textContent?.trim() === label,
  );
  if (!button) {
    throw new Error(`Missing button ${label}`);
  }
  await act(() => button.click());
}

describe("delegated authorization pages", () => {
  const uid = "1234567890abcdef";
  const path = `/oauth/consent/${uid}`;
  const prompt = {
    phase: "consent",
    accountLabel: "member@example.invalid",
    applicationName: "Calendar application",
    applicationId: "calendar-client-a",
    resourceUri: "https://resource.example.test/calendar",
    required: [{ code: "read", description: "Read calendar" }],
    optional: [{ code: "write", description: "Edit calendar" }],
  };

  it.each([
    ["Allow access", { selected: ["read"] }],
    ["Deny access", { deny: true }],
    ["Cancel", { cancel: true }],
  ])(
    "submits the explicit decision from %s and explains a stale interaction",
    async (button, decision) => {
      fetchApi.mockResolvedValueOnce(Response.json(prompt));
      await render(<OAuthConsentPage />, path);
      await vi.waitFor(() =>
        expect(container.textContent).toContain("Required permissions"),
      );
      expect(container.textContent).toContain(prompt.accountLabel);
      expect(container.textContent).toContain(prompt.applicationName);
      expect(container.textContent).toContain(
        "Public application ID: calendar-client-a",
      );
      expect(container.textContent).toContain(prompt.resourceUri);
      expect(element<HTMLInputElement>('input[type="checkbox"]').checked).toBe(
        false,
      );
      fetchApi.mockResolvedValueOnce(
        Response.json({ error: "access_denied" }, { status: 403 }),
      );
      await clickButton(button);
      await vi.waitFor(() =>
        expect(container.textContent).toContain("This request has expired"),
      );
      expect(fetchApi).toHaveBeenLastCalledWith(
        `${path}/decision`,
        expect.objectContaining({
          credentials: "same-origin",
          redirect: "error",
          method: "POST",
          body: JSON.stringify(decision),
        }),
      );
      await changeLocale("fr");
      expect(container.textContent).toContain("Cette demande est expirée");
    },
  );

  it("includes explicitly selected optional permissions and leaves technical failures retryable", async () => {
    fetchApi.mockResolvedValueOnce(Response.json(prompt));
    await render(<OAuthConsentPage />, path);
    await vi.waitFor(() =>
      expect(container.textContent).toContain("Optional permissions"),
    );
    await click('input[type="checkbox"]');
    fetchApi.mockResolvedValueOnce(
      Response.json({ error: "server_error" }, { status: 503 }),
    );
    await clickButton("Allow access");
    await vi.waitFor(() =>
      expect(container.textContent).toContain(
        "Could not process the authorization",
      ),
    );
    expect(fetchApi).toHaveBeenLastCalledWith(
      `${path}/decision`,
      expect.objectContaining({
        body: JSON.stringify({ selected: ["read", "write"] }),
      }),
    );
  });

  it("requires confirmation before withdrawing permissions or revoking a connected application", async () => {
    const grant = {
      id: "account-owned-grant",
      applicationId: "calendar-client-a",
      applicationName: "Calendar application",
      status: "active",
      resourceId: "calendar",
      authorizedAt: "2026-01-01T00:00:00Z",
      permissions: [
        { code: "read", description: "Read calendar", required: true },
        { code: "write", description: "Edit calendar", required: false },
      ],
    };
    fetchApi.mockResolvedValueOnce(Response.json({ data: [grant] }));
    await render(<ConnectedApplications userId={user.userId} />);
    await vi.waitFor(() =>
      expect(container.textContent).toContain(grant.applicationName),
    );
    expect(container.textContent).not.toContain("Withdraw Read calendar");
    await clickButton("Withdraw Edit calendar");
    await clickButton("Cancel");
    expect(fetchApi).toHaveBeenCalledTimes(1);
    await clickButton("Withdraw Edit calendar");
    fetchApi.mockResolvedValueOnce(new Response(null, { status: 204 }));
    fetchApi.mockResolvedValueOnce(
      Response.json({
        data: [{ ...grant, permissions: grant.permissions.slice(0, 1) }],
      }),
    );
    await clickButton("Confirm");
    await vi.waitFor(() =>
      expect(container.textContent).toContain("Access updated."),
    );
    expect(fetchApi.mock.calls[1]?.[0]).toMatch(
      /\/connected-applications\/account-owned-grant\/permissions\/write$/u,
    );
    await clickButton("Revoke access for Calendar application");
    expect(container.textContent).toContain(
      "The application will need a new authorization.",
    );
    await clickButton("Cancel");
    await clickButton("Revoke all access");
    fetchApi.mockResolvedValueOnce(new Response(null, { status: 204 }));
    fetchApi.mockResolvedValueOnce(Response.json({ data: [] }));
    await clickButton("Confirm");
    await vi.waitFor(() =>
      expect(container.textContent).toContain("No connected applications."),
    );
    expect(fetchApi.mock.calls[3]?.[0]).toMatch(/\/connected-applications$/u);
  });

  it("shows the stable public ID and active status for connected applications with the same name", async () => {
    const grants = ["calendar-client-a", "calendar-client-b"].map(
      (applicationId) => ({
        id: `grant-${applicationId}`,
        applicationId,
        applicationName: "Calendar application",
        resourceId: "calendar",
        authorizedAt: "2026-01-01T00:00:00Z",
        status: "active",
        permissions: [
          { code: "read", description: "Read calendar", required: true },
        ],
      }),
    );
    fetchApi.mockResolvedValueOnce(Response.json({ data: grants }));
    await render(<ConnectedApplications userId={user.userId} />);
    await vi.waitFor(() =>
      expect(container.querySelectorAll("article")).toHaveLength(2),
    );
    for (const [index, card] of Array.from(
      container.querySelectorAll("article"),
    ).entries()) {
      expect(card.textContent).toContain("Calendar application");
      expect(card.textContent).toContain(
        `Public application ID: ${grants[index]?.applicationId}`,
      );
      expect(card.textContent).toContain("Active authorization");
    }
  });
});

async function expectFeedback(selector: string, message: string) {
  await vi.waitFor(async () => {
    await act(() => undefined);
    expect(element(selector).textContent).toContain(message);
  });
}

async function changeLocale(locale: Language) {
  await act(() => changeLanguage(locale));
}

function fieldFeedback(name: string) {
  const input = element<HTMLInputElement>(`input[name="${name}"]`);
  expect(input.getAttribute("aria-invalid")).toBe("true");
  const id = input.getAttribute("aria-describedby");
  expect(id).toBeTruthy();
  return document.getElementById(id ?? "")?.textContent;
}

describe("approved client administration", () => {
  it("reviews only an actual redirect or permission change and resets after save", async () => {
    const resource = {
      id: "synthetic",
      uri: "https://resource.example.test/account",
      permissions: [
        { code: "read", description: "Read" },
        { code: "write", description: "Write" },
      ],
    };
    const old = {
      id: "client-id",
      publicId: "synthetic-client",
      displayName: "Synthetic app",
      enabled: true,
      revision: 7,
      redirectUris: [
        "https://client.example.test/callback-A",
        "https://client.example.test/callback-a",
      ],
      policies: [
        { resourceId: resource.id, required: ["read"], optional: ["write"] },
      ],
    };
    const newUri = "https://client.example.test/callback-B";
    const updated = { ...old, revision: 8, redirectUris: [newUri] };
    fetchApi
      .mockResolvedValueOnce(
        Response.json({ data: { clients: [old], resources: [resource] } }),
      )
      .mockResolvedValueOnce(Response.json({ data: updated }))
      .mockResolvedValueOnce(
        Response.json({ data: { clients: [updated], resources: [resource] } }),
      );
    await render(<AdminDelegatedClients />);
    await vi.waitFor(() =>
      expect(container.textContent).toContain(old.displayName),
    );
    await click('button[aria-pressed="false"]');
    const reviewButton = () =>
      Array.from(container.querySelectorAll("button")).find(
        (entry) => entry.textContent?.trim() === "Review configuration",
      );
    expect(reviewButton()?.disabled).toBe(true);
    await enter(
      "textarea",
      `  ${old.redirectUris[1]} \n\n ${old.redirectUris[0]} `,
    );
    expect(reviewButton()?.disabled).toBe(true);
    const write = Array.from(
      container.querySelectorAll<HTMLSelectElement>("fieldset select"),
    ).at(1);
    if (!write) {
      throw new Error("Missing optional permission field");
    }
    async function choose(value: string) {
      await act(() => {
        write.value = value;
        write.dispatchEvent(new Event("change", { bubbles: true }));
      });
    }
    await choose("required");
    expect(reviewButton()?.disabled).toBe(false);
    await choose("optional");
    expect(reviewButton()?.disabled).toBe(true);
    expect(fetchApi).toHaveBeenCalledTimes(1);
    await enter("textarea", newUri);
    expect(reviewButton()?.disabled).toBe(false);
    await clickButton("Review configuration");
    await enter('input[type="password"]', loginPassword);
    await click('input[type="checkbox"]');
    await submit();
    await expectFeedback("output", "Configuration saved.");
    expect(reviewButton()?.disabled).toBe(true);
    expect(fetchApi).toHaveBeenNthCalledWith(
      2,
      expect.stringMatching(/\/client-id\/change$/u),
      expect.objectContaining({
        body: JSON.stringify({
          expectedRevision: 7,
          command: {
            kind: "configure",
            redirectUris: [newUri],
            policies: old.policies,
          },
          confirmation: { password: loginPassword },
        }),
      }),
    );
  });

  it("places registration errors inside the registration form", async () => {
    fetchApi
      .mockResolvedValueOnce(
        Response.json({ data: { clients: [], resources: [] } }),
      )
      .mockResolvedValueOnce(
        failure("delegated_clients.public_id_conflict", 409),
      );
    await render(<AdminDelegatedClients />);
    await clickButton("Register an application");
    await enter("form label:nth-of-type(1) input", "existing-client");
    await enter("form label:nth-of-type(2) input", "Synthetic app");
    await submit();
    await expectFeedback("form [role='alert']", "already");
    expect(container.querySelector("output")).toBeNull();
  });

  it("shows the permanent effect and submits only the confirmed operation at the selected revision", async () => {
    const old = {
      id: "client-id",
      publicId: "synthetic-client",
      displayName: "Synthetic app",
      enabled: true,
      revision: 7,
      redirectUris: ["https://client.example.test/callback"],
      policies: [],
    };
    const updated = { ...old, enabled: false, revision: 8 };
    fetchApi
      .mockResolvedValueOnce(
        Response.json({ data: { clients: [old], resources: [] } }),
      )
      .mockResolvedValueOnce(
        failure("delegated_clients.confirmation_refused", 403),
      )
      .mockResolvedValueOnce(Response.json({ data: updated }))
      .mockResolvedValueOnce(
        Response.json({ data: { clients: [updated], resources: [] } }),
      );
    await render(<AdminDelegatedClients />);
    await vi.waitFor(() =>
      expect(container.textContent).toContain("Synthetic app"),
    );
    await click('button[aria-pressed="false"]');
    await clickButton("Disable");
    expect(container.textContent).toContain("Disabling permanently revokes");
    expect(element<HTMLButtonElement>('button[type="submit"]').disabled).toBe(
      true,
    );
    await enter('input[type="password"]', loginPassword);
    await click('input[type="checkbox"]');
    await submit();
    await expectFeedback(
      'form [role="alert"]',
      "The confirmation was refused or expired.",
    );
    expect(element('form [role="alert"] svg').getAttribute("aria-hidden")).toBe(
      "true",
    );
    expect(fetchApi).toHaveBeenNthCalledWith(
      2,
      expect.stringMatching(/\/client-id\/change$/u),
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          expectedRevision: 7,
          command: { kind: "disable" },
          confirmation: { password: loginPassword },
        }),
      }),
    );
    expect(element<HTMLInputElement>('input[type="password"]').value).toBe("");
    await changeLocale("fr");
    expect(element('form [role="alert"]').textContent).toContain(
      "La confirmation a été refusée ou a expiré.",
    );
    await enter('input[type="password"]', loginPassword);
    await click('input[type="checkbox"]');
    await submit();
    await expectFeedback("output", "Application désactivée.");
    expect(element("output svg").getAttribute("aria-hidden")).toBe("true");
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.textContent).toContain("Désactivée");
  });

  it("registers a disabled client without sending an identity or confirmation proof", async () => {
    const registered = {
      id: "client-id",
      publicId: "synthetic-client",
      displayName: "Synthetic app",
      enabled: false,
      revision: 0,
      redirectUris: [],
      policies: [],
    };
    fetchApi
      .mockResolvedValueOnce(
        Response.json({ data: { clients: [], resources: [] } }),
      )
      .mockResolvedValueOnce(
        Response.json({ data: registered }, { status: 201 }),
      )
      .mockResolvedValueOnce(
        Response.json({ data: { clients: [registered], resources: [] } }),
      );
    await render(<AdminDelegatedClients />);
    await clickButton("Register an application");
    await enter("form label:nth-of-type(1) input", "synthetic-client");
    await enter("form label:nth-of-type(2) input", "Synthetic app");
    await submit();
    await expectFeedback("output", "Application saved.");
    expect(fetchApi).toHaveBeenNthCalledWith(
      2,
      expect.stringMatching(/\/admin\/delegated-clients$/u),
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          publicId: "synthetic-client",
          displayName: "Synthetic app",
        }),
      }),
    );
  });
});

function failure(code: string, status = 400) {
  return Response.json({ error: { code, message: privateDetail } }, { status });
}

async function fillRegistration(identifier = "member@example.invalid") {
  await enter('input[name="loginValue"]', identifier);
  await enter('input[name="password"]', newPassword);
  await enter('input[name="passwordConfirmation"]', newPassword);
}

it.each([
  ["sign-in", SignInPage],
  ["registration", SignUpPage],
] as const)(
  "labels both identifier controls in %s with both types enabled",
  async (_name, Page) => {
    client.setQueryData(["public-capabilities"], {
      publicRegistration: true,
      allowedLoginIdentifiers: ["username", "email"],
    });
    await render(<Page />);

    const identifier = element<HTMLInputElement>('input[name="loginValue"]');
    const kind = element<HTMLSelectElement>('select[name="loginKind"]');
    const identifierLabels = () =>
      Array.from(identifier.labels ?? [], (label) => label.textContent?.trim());
    const kindLabels = () =>
      Array.from(kind.labels ?? [], (label) => label.textContent?.trim());

    expect(identifierLabels()).toEqual(["Sign-in identifier"]);
    expect(kindLabels()).toEqual(["Identifier type"]);
    await act(() => {
      kind.value = "username";
      kind.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await submit();

    const errorId = identifier.getAttribute("aria-describedby");
    expect(fieldFeedback("loginValue")).toBe("Enter your sign-in identifier.");
    expect(identifierLabels()).toEqual(["Sign-in identifier"]);
    expect(kind.hasAttribute("aria-describedby")).toBe(false);

    await changeLocale("fr");
    expect(identifierLabels()).toEqual(["Identifiant de connexion"]);
    expect(kindLabels()).toEqual(["Type d’identifiant"]);
    expect(identifier.getAttribute("aria-describedby")).toBe(errorId);
    expect(fieldFeedback("loginValue")).toBe(
      "Saisissez votre identifiant de connexion.",
    );
    expect(kind.value).toBe("username");
    expect(fetchApi).not.toHaveBeenCalled();
  },
);

describe("sign-in feedback", () => {
  it("localizes the required identifier and interpolates the existing password minimum without resubmitting", async () => {
    await render(<SignInPage />);
    await enter('input[name="password"]', "1234567");
    await submit();

    expect(fieldFeedback("loginValue")).toBe("Enter your sign-in identifier.");
    expect(fieldFeedback("password")).toBe(
      "Password must be at least 8 characters long",
    );
    await changeLocale("fr");
    expect(fieldFeedback("loginValue")).toBe(
      "Saisissez votre identifiant de connexion.",
    );
    expect(fieldFeedback("password")).toBe(
      "Le mot de passe doit contenir au moins 8 caractères",
    );
    expect(fetchApi).not.toHaveBeenCalled();
    expect(container.textContent).not.toMatch(
      /\{\{count\}\}|Invalid input|ZodError/u,
    );

    fetchApi.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await enter('input[name="loginValue"]', "member@example.invalid");
    await enter('input[name="password"]', loginPassword);
    await submit();
    expect(container.textContent).toContain("Profile destination");
    expect(fetchApi).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/\/iam\/signin$/u),
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          login: { kind: "email", value: "member@example.invalid" },
          password: loginPassword,
        }),
      }),
    );
  });

  it("keeps the established identifier rule and masks credential and account-state errors", async () => {
    await render(<SignInPage />);
    await enter('input[name="loginValue"]', "nonempty-but-not-email");
    await enter('input[name="password"]', loginPassword);

    fetchApi.mockResolvedValueOnce(
      failure("authentication.invalid_credentials", 401),
    );
    await submit();
    expect(element('[role="alert"]').textContent).toContain(
      "Unable to sign in",
    );
    await changeLocale("fr");
    const frenchError = element('[role="alert"]').textContent;
    expect(frenchError).toContain("Impossible de vous connecter");
    expect(fetchApi).toHaveBeenCalledTimes(1);

    fetchApi.mockResolvedValueOnce(failure("user.suspended", 403));
    await submit();
    expect(element('[role="alert"]').textContent).toBe(frenchError);
    expect(container.textContent).not.toMatch(
      /suspend|invalid_credentials|internal traceback/u,
    );
  });

  it("masks rejected second factors and keeps the success path", async () => {
    fetchApi.mockResolvedValueOnce(
      Response.json({
        data: {
          mfaRequired: true,
          challengeId: "private-challenge",
          expiresAt: "",
        },
      }),
    );
    await render(<SignInPage />);
    await enter('input[name="loginValue"]', "member@example.invalid");
    await enter('input[name="password"]', loginPassword);
    await submit();
    await enter('input[autocomplete="one-time-code"]', "123456");
    expect(container.textContent).toContain("Authenticator app or backup code");
    expect(container.textContent).toContain("Verify second factor");

    fetchApi.mockResolvedValueOnce(failure("mfa.invalid_code", 401));
    await click("button");
    const englishError = element('[role="alert"]').textContent;
    expect(englishError).toContain("Unable to verify the second factor");
    fetchApi.mockResolvedValueOnce(failure("mfa.not_enabled", 401));
    await click("button");
    expect(element('[role="alert"]').textContent).toBe(englishError);
    await changeLocale("fr");
    expect(element('[role="alert"]').textContent).toContain(
      "Impossible de vérifier le second facteur",
    );
    expect(container.textContent).toContain(
      "Code de l’application ou code de secours",
    );
    expect(container.textContent).toContain("Vérifier le second facteur");
    expect(container.textContent).not.toMatch(
      /private-challenge|mfa\.not_enabled|internal traceback/u,
    );
    expect(fetchApi).toHaveBeenCalledTimes(3);

    fetchApi.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await click("button");
    expect(container.textContent).toContain("Profile destination");
  });

  it("continues to the original local consent page only after MFA succeeds", async () => {
    fetchApi.mockResolvedValueOnce(
      Response.json({
        data: {
          mfaRequired: true,
          challengeId: "mfa-test-challenge",
          expiresAt: "",
        },
      }),
    );
    await render(
      <SignInPage />,
      "/?continue=%2Foauth%2Fconsent%2F1234567890abcdef",
    );
    await enter('input[name="loginValue"]', "member@example.invalid");
    await enter('input[name="password"]', loginPassword);
    await submit();
    expect(container.textContent).not.toContain("Consent destination");
    await enter('input[autocomplete="one-time-code"]', "123456");
    fetchApi.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await click("button");
    expect(container.textContent).toContain("Consent destination");
  });
});

describe("registration feedback", () => {
  it("associates localized email and password errors with their fields", async () => {
    await render(<SignUpPage />);
    await enter('input[name="password"]', "short");
    await submit();
    expect(fieldFeedback("loginValue")).toBe("Enter your sign-in identifier.");
    expect(fieldFeedback("password")).toBe(
      "Password must be at least 16 characters long",
    );
    expect(fieldFeedback("passwordConfirmation")).toBe(
      "Password confirmation does not match",
    );

    await enter('input[name="loginValue"]', "not-an-email");
    await enter('input[name="password"]', "x".repeat(49));
    await submit();
    expect(fieldFeedback("loginValue")).toBe("Invalid email");
    expect(fieldFeedback("password")).toBe(
      "Password must be at most 48 characters long",
    );
    await changeLocale("fr");
    expect(fieldFeedback("loginValue")).toBe("Email invalide");
    expect(fieldFeedback("password")).toBe(
      "Le mot de passe doit contenir au maximum 48 caractères",
    );
    expect(fieldFeedback("passwordConfirmation")).toBe(
      "La confirmation ne correspond pas au mot de passe",
    );
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it("separately localizes username validation and a username conflict", async () => {
    client.setQueryData(["public-capabilities"], {
      publicRegistration: true,
      allowedLoginIdentifiers: ["username"],
    });
    await render(<SignUpPage />);
    await fillRegistration("ab");
    await submit();
    expect(fieldFeedback("loginValue")).toContain("Use 3 to 32 characters");
    await changeLocale("fr");
    expect(fieldFeedback("loginValue")).toContain("Le pseudonyme");
    expect(fetchApi).not.toHaveBeenCalled();

    await enter('input[name="loginValue"]', "member-name");
    fetchApi.mockResolvedValueOnce(failure("user.already_exists", 409));
    await submit();
    expect(element('[role="alert"]').textContent).toBe(
      "Cet identifiant de connexion est déjà utilisé.",
    );
    await changeLocale("en");
    expect(element('[role="alert"]').textContent).toBe(
      "This sign-in identifier is already in use.",
    );
    expect(fetchApi).toHaveBeenCalledOnce();
  });

  it("uses actionable server-authoritative password feedback and still registers on success", async () => {
    await render(<SignUpPage />);
    await fillRegistration();
    fetchApi.mockResolvedValueOnce(failure("password.too_weak"));
    await submit();
    expect(element('[role="alert"]').textContent).toContain(
      "unique passphrase",
    );
    await changeLocale("fr");
    expect(element('[role="alert"]').textContent).toContain(
      "phrase de passe plus longue et unique",
    );
    expect(fetchApi).toHaveBeenCalledOnce();

    fetchApi.mockResolvedValueOnce(failure("password.too_common"));
    await submit();
    expect(element('[role="alert"]').textContent).toBe(
      "Ce mot de passe est trop courant.",
    );

    vi.useFakeTimers();
    fetchApi.mockResolvedValueOnce(
      Response.json({ data: { userId: "user-123" } }, { status: 201 }),
    );
    await submit();
    expect(container.textContent).toContain("Inscription réussie");
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(fetchApi).toHaveBeenLastCalledWith(
      expect.stringMatching(/\/iam\/signup$/u),
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          login: { kind: "email", value: "member@example.invalid" },
          password: newPassword,
          passwordConfirmation: newPassword,
        }),
      }),
    );
    await act(() => vi.advanceTimersByTimeAsync(2500));
    expect(container.textContent).toContain("Sign-in destination");
  });

  it.each([
    ["unknown API code", () => failure("password.future_private_code")],
    [
      "malformed code",
      () =>
        Response.json(
          { error: { code: ["password.too_weak"], message: privateDetail } },
          { status: 400 },
        ),
    ],
    ["non-JSON reply", () => new Response(privateDetail, { status: 502 })],
    [
      "network failure",
      () => {
        throw new TypeError(privateDetail);
      },
    ],
    [
      "unexpected exception",
      () => {
        throw new Error("password.too_weak");
      },
    ],
  ] as const)("falls back safely for %s", async (_label, respond) => {
    fetchApi.mockImplementationOnce(async () => respond());
    await render(<SignUpPage />);
    await fillRegistration();
    await submit();
    expect(element('[role="alert"]').textContent).toContain(
      "Please try again later.",
    );
    await changeLocale("fr");
    expect(element('[role="alert"]').textContent).toContain(
      "Réessaie plus tard.",
    );
    expect(container.textContent).not.toMatch(
      /password\.|internal traceback|HTTP_502/u,
    );
    expect(fetchApi).toHaveBeenCalledOnce();
  });
});

it("localizes the sign-in recovery link without altering form values or making a request", async () => {
  await render(<SignInPage />);
  const recoveryLink = element<HTMLAnchorElement>('a[href="/recovery"]');
  expect(recoveryLink.textContent?.trim()).toBe("Forgot password?");
  await enter('input[name="loginValue"]', "member@example.invalid");

  await changeLocale("fr");
  expect(recoveryLink.textContent?.trim()).toBe("Mot de passe oublié");
  expect(element<HTMLInputElement>('input[name="loginValue"]').value).toBe(
    "member@example.invalid",
  );
  expect(fetchApi).not.toHaveBeenCalled();

  await changeLocale("en");
  expect(recoveryLink.textContent?.trim()).toBe("Forgot password?");
});

it("localizes the recovery request, pending state, and generic success without retrying", async () => {
  await render(<RecoveryPage />, "/recovery");
  expect(element("h2").textContent).toBe("Recover your account");
  expect(container.textContent).toContain(
    "The response is the same for every address.",
  );
  const email = element<HTMLInputElement>('input[type="email"]');
  expect(email.placeholder).toBe("Email address");
  expect(email.getAttribute("aria-label")).toBe("Email address");
  expect(element("button").textContent?.trim()).toBe("Send instructions");

  await enter('input[type="email"]', "member@example.invalid");
  let completeRequest: ((response: Response) => void) | undefined;
  fetchApi.mockImplementationOnce(
    () =>
      new Promise<Response>((resolve) => {
        completeRequest = resolve;
      }),
  );
  await click("button");
  expect(element("button").textContent?.trim()).toBe("Processing…");
  expect(element<HTMLButtonElement>("button").disabled).toBe(true);
  await changeLocale("fr");
  expect(element("h2").textContent).toBe("Retrouver votre compte");
  expect(email.placeholder).toBe("Adresse e-mail");
  expect(email.getAttribute("aria-label")).toBe("Adresse e-mail");
  expect(email.value).toBe("member@example.invalid");
  expect(element("button").textContent?.trim()).toBe("Traitement…");
  expect(fetchApi).toHaveBeenCalledOnce();

  await act(async () => {
    completeRequest?.(new Response(null, { status: 204 }));
  });
  expect(container.textContent).toContain(
    "Si le compte est éligible, les instructions ont été envoyées.",
  );
  expect(container.textContent).toContain("Retour à la connexion");
  await changeLocale("en");
  expect(container.textContent).toContain(
    "If the account is eligible, instructions have been sent.",
  );
  expect(container.textContent).toContain("Back to sign in");
  expect(fetchApi).toHaveBeenCalledOnce();
});

it("localizes the token reset view without changing entered passwords or token requests", async () => {
  await render(<RecoveryPage />, "/recovery?token=private-token");
  expect(element("h2").textContent).toBe("Choose a new password");
  expect(container.textContent).toContain(
    "This link is temporary and can only be used once.",
  );
  const password = element<HTMLInputElement>('input[type="password"]');
  const confirmation = element<HTMLInputElement>(
    'input[type="password"]:nth-of-type(2)',
  );
  expect(password.placeholder).toBe("New password");
  expect(password.getAttribute("aria-label")).toBe("New password");
  expect(confirmation.getAttribute("aria-label")).toBe("Confirmation");
  expect(element("button").textContent?.trim()).toBe("Reset password");

  await enter('input[type="password"]', newPassword);
  await enter('input[type="password"]:nth-of-type(2)', newPassword);
  await changeLocale("fr");
  expect(element("h2").textContent).toBe("Choisir un nouveau mot de passe");
  expect(password.placeholder).toBe("Nouveau mot de passe");
  expect(password.value).toBe(newPassword);
  expect(confirmation.value).toBe(newPassword);
  expect(element("button").textContent?.trim()).toBe("Réinitialiser");
  expect(fetchApi).not.toHaveBeenCalled();

  fetchApi.mockResolvedValueOnce(new Response(null, { status: 204 }));
  await click("button");
  expect(container.textContent).toContain(
    "Mot de passe remplacé. Toutes les sessions ont été révoquées.",
  );
  await changeLocale("en");
  expect(container.textContent).toContain(
    "Your password has been reset. All sessions have been revoked.",
  );
  expect(container.textContent).not.toContain("private-token");
  expect(fetchApi).toHaveBeenCalledOnce();
});

it("keeps recovery request success indistinguishable and masks account-sensitive errors", async () => {
  await render(<RecoveryPage />);
  await enter('input[type="email"]', "member@example.invalid");
  fetchApi.mockResolvedValueOnce(failure("user.not_found", 404));
  await click("button");
  expect(element('[role="alert"]').textContent).toContain(
    "temporarily unavailable",
  );
  await changeLocale("fr");
  expect(element('[role="alert"]').textContent).toContain(
    "momentanément indisponible",
  );
  expect(fetchApi).toHaveBeenCalledOnce();

  fetchApi.mockResolvedValueOnce(new Response(null, { status: 204 }));
  await click("button");
  const knownAccount = container.textContent;
  expect(knownAccount).toContain(
    "Si le compte est éligible, les instructions ont été envoyées.",
  );

  await render(<RecoveryPage key="another-request" />);
  await enter('input[type="email"]', "missing@example.invalid");
  fetchApi.mockResolvedValueOnce(new Response(null, { status: 204 }));
  await click("button");
  expect(container.textContent).toBe(knownAccount);
});

it("retranslates an expired token after manual confirmation", async () => {
  window.history.replaceState(null, "", "/verify#token=private-token");
  fetchApi.mockResolvedValueOnce(failure("email_verification.expired_token"));
  await render(<VerifyEmailPage />, "/verify");
  expect(window.location.hash).toBe("");
  expect(fetchApi).not.toHaveBeenCalled();

  await click("button");
  expect(element('[role="alert"]').textContent).toBe(
    "The verification link is invalid.",
  );
  await changeLocale("fr");
  expect(element('[role="alert"]').textContent).toBe(
    "Le lien de vérification est invalide.",
  );
  expect(container.textContent).not.toMatch(
    /private-token|expired_token|internal traceback/u,
  );
  expect(fetchApi).toHaveBeenCalledExactlyOnceWith(
    expect.stringMatching(/\/iam\/verify$/u),
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ token: "private-token" }),
    }),
  );
});

it("never verifies on passive page renders or locale switches", async () => {
  window.history.replaceState(null, "", "/verify#token=preview-token");
  await render(<VerifyEmailPage />, "/verify");
  expect(window.location.hash).toBe("");
  expect(container.textContent).toContain("Confirm my email address");
  expect(fetchApi).not.toHaveBeenCalled();
  await changeLocale("fr");
  expect(container.textContent).toContain("Confirmer mon adresse e-mail");
  await render(<VerifyEmailPage />, "/verify");
  expect(fetchApi).not.toHaveBeenCalled();
});

it("rejects legacy query-only links and missing tokens", async () => {
  window.history.replaceState(null, "", "/verify?token=old-query-token");
  await render(<VerifyEmailPage />, "/verify?token=old-query-token");
  expect(element('[role="alert"]').textContent).toContain(
    "The verification link is invalid.",
  );
  expect(fetchApi).not.toHaveBeenCalled();
  expect(container.querySelector("button")).toBeNull();
});

it("sends one POST for double clicks and shows success", async () => {
  window.history.replaceState(null, "", "/verify#token=single-use-token");
  fetchApi.mockResolvedValueOnce(new Response(null, { status: 204 }));
  await render(<VerifyEmailPage />, "/verify");
  const button = element<HTMLButtonElement>("button");
  await act(() => {
    button.click();
    button.click();
  });
  expect(fetchApi).toHaveBeenCalledOnce();
  expect(fetchApi).toHaveBeenCalledWith(
    expect.stringMatching(/\/iam\/verify$/u),
    expect.objectContaining({ method: "POST" }),
  );
  expect(container.textContent).toContain(
    "Your email address has been verified",
  );
  expect(container.querySelector("button")).toBeNull();
});

it("does not silently retry a failed network request", async () => {
  window.history.replaceState(null, "", "/verify#token=network-token");
  fetchApi.mockRejectedValueOnce(new TypeError("Network unavailable"));
  await render(<VerifyEmailPage />, "/verify");
  await click("button");
  expect(element('[role="alert"]').textContent).toContain(
    "Verification failed",
  );
  await changeLocale("fr");
  expect(element('[role="alert"]').textContent).toContain(
    "La vérification a échoué",
  );
  expect(fetchApi).toHaveBeenCalledOnce();
  expect(container.textContent).not.toContain("network-token");
});

it("masks the reason for a failed account-deletion cancellation in both locales", async () => {
  await render(<CancelDeletionPage />, "/cancel-deletion?token=private-token");
  await enter('input[type="password"]', loginPassword);
  fetchApi.mockResolvedValueOnce(failure("mfa.code_required"));
  await click("button");
  expect(element('[role="alert"]').textContent).toBe(
    "This link is no longer usable or verification failed.",
  );
  await changeLocale("fr");
  expect(element('[role="alert"]').textContent).toBe(
    "Ce lien n’est plus utilisable ou la vérification a échoué.",
  );
  expect(fetchApi).toHaveBeenCalledOnce();
});

it("localizes native email constraints and profile API feedback without retrying", async () => {
  for (const key of [
    "currentUserSessions",
    "account-exports",
    "security-events",
  ]) {
    client.setQueryData([key], []);
  }
  client.setQueryData(["mfa"], { enabled: false, backupCodesRemaining: 0 });
  await render(<ProfilePage user={user} />);

  const email = element<HTMLInputElement>('input[type="email"]');
  await enter('input[type="email"]', "");
  await click('form button[type="submit"]');
  const validationAlert = element('[role="alert"]');
  expect(validationAlert.textContent).toBe("Enter your new email address.");
  expect(email.getAttribute("aria-invalid")).toBe("true");
  expect(email.getAttribute("aria-describedby")).toBe(validationAlert.id);
  expect(document.activeElement).toBe(email);
  await changeLocale("fr");
  expect(validationAlert.textContent).toBe(
    "Saisissez votre nouvelle adresse e-mail.",
  );

  await enter('input[type="email"]', "invalid-email");
  expect(email.hasAttribute("aria-describedby")).toBe(false);
  await click('form button[type="submit"]');
  expect(element('[role="alert"]').textContent).toBe("Email invalide");
  await changeLocale("en");
  expect(element('[role="alert"]').textContent).toBe("Invalid email");
  expect(fetchApi).not.toHaveBeenCalled();

  await enter('input[type="email"]', "replacement@example.invalid");
  fetchApi.mockResolvedValueOnce(failure("email_change.disabled", 403));
  await click('form button[type="submit"]');
  await expectFeedback(
    '[role="status"]',
    "Changing your email address is currently disabled.",
  );
  await changeLocale("fr");
  expect(element('[role="status"]').textContent).toContain(
    "La modification de l’adresse e-mail est actuellement désactivée.",
  );
  expect(container.textContent).not.toMatch(
    /email_change\.disabled|internal traceback/u,
  );
  expect(fetchApi).toHaveBeenCalledOnce();
});

it("retranslates an authorized user-administration error in its existing notice", async () => {
  client.setQueryData(["admin", "users", { page: 1, pageSize: 25 }], {
    users: [user],
    pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
  });
  client.setQueryData(["admin", "users-overview"], null);
  client.setQueryData(["admin", "sessions", user.userId], []);
  client.setQueryData(["admin-security-config"], null);
  client.setQueryData(["admin-security-events"], []);
  client.setQueryData(["admin-delegated-clients"], {
    clients: [],
    resources: [],
  });
  await render(<AdminPage currentUserId="admin-id" />);
  const row = Array.from(container.querySelectorAll("button")).find((node) =>
    node.textContent?.includes("member@example.invalid"),
  );
  expect(row).toBeDefined();
  await act(() => row?.click());

  fetchApi.mockResolvedValueOnce(
    failure("administrator.last_active_access", 409),
  );
  await clickButton("Suspend");
  await expectFeedback(
    '[role="alert"]',
    "This action must leave at least one usable administrator access path.",
  );
  await changeLocale("fr");
  expect(element('[role="alert"]').textContent).toContain(
    "Cette action doit laisser au moins un accès administrateur utilisable.",
  );
  expect(container.textContent).not.toMatch(
    /administrator\.last_active_access|internal traceback/u,
  );
  expect(fetchApi).toHaveBeenCalledOnce();
});

it("announces a successful user-administration action in an output element", async () => {
  client.setQueryData(["admin", "users", { page: 1, pageSize: 25 }], {
    users: [user],
    pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
  });
  client.setQueryData(["admin", "users-overview"], null);
  client.setQueryData(["admin", "sessions", user.userId], []);
  client.setQueryData(["admin-security-config"], null);
  client.setQueryData(["admin-security-events"], []);
  await render(<AdminPage currentUserId="admin-id" />);
  const row = Array.from(container.querySelectorAll("button")).find((node) =>
    node.textContent?.includes("member@example.invalid"),
  );
  expect(row).toBeDefined();
  await act(() => row?.click());

  fetchApi.mockResolvedValueOnce(new Response(null, { status: 204 }));
  await clickButton("Suspend");
  await expectFeedback("output", "The user was suspended.");
  expect(element("output").getAttribute("role")).toBeNull();

  await changeLocale("fr");
  expect(element("output").textContent).toContain(
    "L’utilisateur a été suspendu.",
  );
  await click("output button[aria-label]");
  expect(container.querySelector("output")).toBeNull();
});

const configurationConfirmationFeedback = {
  en: "Confirmation was refused. Check your password and, if required, enter a new MFA code or an unused recovery code.",
  fr: "La confirmation a été refusée. Vérifiez votre mot de passe et, si nécessaire, saisissez un nouveau code MFA ou un code de récupération inutilisé.",
};

it.each([
  {
    code: "security_configuration.version_conflict",
    status: 409,
    en: "The configuration has changed. Refresh it before trying again.",
    fr: "La configuration a changé. Actualisez-la avant de réessayer.",
  },
  {
    code: "security_configuration.confirmation_refused",
    status: 403,
    ...configurationConfirmationFeedback,
  },
  {
    code: "security_configuration.confirmation_attempts_exhausted",
    status: 429,
    en: "You reached the confirmation attempt limit. Wait a few minutes before trying again.",
    fr: "Vous avez atteint la limite de tentatives. Patientez quelques minutes avant de confirmer à nouveau.",
  },
  {
    code: "internal.unexpected_error",
    status: 500,
    en: "The service could not confirm the outcome. Refresh the published version before trying again.",
    fr: "Le service n’a pas pu confirmer le résultat. Actualisez la version publiée avant de réessayer.",
  },
])(
  "localizes a configuration restoration failure for $code without resubmitting",
  async ({ code, status, en, fr }) => {
    client.setQueryData(["admin-security-config"], {
      effectiveRevision: { version: 2 },
      effective: {},
      catalog: [],
      revisions: [
        {
          id: "previous",
          version: 1,
          status: "superseded",
          created_at: "2026-01-01T00:00:00Z",
        },
      ],
    });
    client.setQueryData(["admin-security-events"], []);
    await render(<AdminSecurityCenter />);
    await clickButton("History");
    const reason = "textarea";
    await enter(reason, "Restore the previous settings");
    fetchApi.mockResolvedValueOnce(
      Response.json({
        data: {
          expectedVersion: 2,
          impact: "critical",
          changes: [
            { key: "accounts.deletionGraceDays", before: 14, after: 30 },
          ],
          changedKeys: ["accounts.deletionGraceDays"],
          warnings: [],
        },
      }),
    );
    await clickButton("Restore");
    await expectFeedback("form", "Restore version 1");
    await enter('input[autocomplete="current-password"]', loginPassword);
    await enter('input[autocomplete="one-time-code"]', "EXAMPLEBACKUP");
    await click('form input[type="checkbox"]');
    fetchApi.mockResolvedValueOnce(failure(code, status));
    await clickButton("Apply restoration");
    await expectFeedback('[role="alert"]', en);
    expect(element('[role="alert"]').textContent).toBe(en);

    await changeLocale("fr");
    expect(element('[role="alert"]').textContent).toBe(fr);
    expect(element<HTMLInputElement>(reason).value).toBe(
      "Restore the previous settings",
    );
    expect(container.textContent).not.toContain(code);
    expect(container.textContent).not.toContain(privateDetail);
    expect(
      element<HTMLInputElement>('input[autocomplete="current-password"]').value,
    ).toBe("");
    expect(
      element<HTMLInputElement>('input[autocomplete="one-time-code"]').value,
    ).toBe("");
    expect(fetchApi).toHaveBeenCalledTimes(2);
    expect(fetchApi).toHaveBeenLastCalledWith(
      expect.stringMatching(
        /\/iam\/admin\/security\/config\/previous\/rollback$/u,
      ),
      expect.objectContaining({ method: "POST" }),
    );
  },
);

it("clears credentials and preserves the critical publication draft after a refused attempt", async () => {
  const deletionGraceDays = "#security-accounts-deletionGraceDays";
  const confirmation = 'input[type="checkbox"]';
  client.setQueryData(["admin-security-config"], {
    effectiveRevision: { version: 2 },
    effective: { accounts: { deletionGraceDays: 14 } },
    catalog: [
      {
        key: "accounts.deletionGraceDays",
        category: "accounts",
        control: "number",
        impact: "critical",
        availability: { available: true, readOnly: false },
      },
    ],
    revisions: [],
  });
  client.setQueryData(["admin-security-events"], []);
  await render(<AdminSecurityCenter />);
  await enter(deletionGraceDays, "30");
  await enter("textarea", "Update the deletion grace period");
  fetchApi.mockResolvedValueOnce(
    Response.json({
      data: {
        valid: true,
        expectedVersion: 2,
        impact: "critical",
        changedKeys: ["accounts.deletionGraceDays"],
        changes: [{ key: "accounts.deletionGraceDays", before: 14, after: 30 }],
        warnings: [],
      },
    }),
  );
  await clickButton("Preview impact");
  await expectFeedback("form", "1 option changed · Critical impact");
  const confirmationGroup = element("form fieldset");
  const confirmationHeading = element("form h2");
  expect(confirmationGroup.getAttribute("aria-labelledby")).toBe(
    confirmationHeading.id,
  );
  expect(confirmationHeading.textContent).toBe(
    "Critical changes and restoration",
  );
  await enter('input[autocomplete="current-password"]', loginPassword);
  await enter('input[autocomplete="one-time-code"]', "EXAMPLEBACKUP");
  await click(confirmation);
  expect(document.activeElement).toBe(element("form fieldset"));
  await enter("textarea", "Review the deletion grace period");
  expect(element<HTMLInputElement>(confirmation).checked).toBe(false);
  expect(
    element<HTMLInputElement>('input[autocomplete="current-password"]').value,
  ).toBe("");
  await enter("textarea", "Update the deletion grace period");
  await enter('input[autocomplete="current-password"]', loginPassword);
  await enter('input[autocomplete="one-time-code"]', "EXAMPLEBACKUP");
  await click(confirmation);

  const code = "security_configuration.confirmation_refused";
  let completeRequest: ((response: Response) => void) | undefined;
  fetchApi.mockImplementationOnce(
    () =>
      new Promise<Response>((resolve) => {
        completeRequest = resolve;
      }),
  );
  await submit();
  await submit();
  expect(element<HTMLFieldSetElement>("form fieldset").disabled).toBe(true);
  expect(fetchApi).toHaveBeenCalledTimes(2);
  await act(() => completeRequest?.(failure(code, 403)));
  await expectFeedback('[role="alert"]', configurationConfirmationFeedback.en);
  expect(element('[role="alert"]').textContent).toBe(
    configurationConfirmationFeedback.en,
  );

  await changeLocale("fr");
  expect(element('[role="alert"]').textContent).toBe(
    configurationConfirmationFeedback.fr,
  );
  expect(element<HTMLInputElement>(deletionGraceDays).value).toBe("30");
  expect(element<HTMLTextAreaElement>("textarea").value).toBe(
    "Update the deletion grace period",
  );
  expect(element<HTMLInputElement>(confirmation).checked).toBe(false);
  expect(
    element<HTMLInputElement>('input[autocomplete="current-password"]').value,
  ).toBe("");
  expect(
    element<HTMLInputElement>('input[autocomplete="one-time-code"]').value,
  ).toBe("");
  expect(container.textContent).not.toContain(code);
  expect(container.textContent).not.toContain(privateDetail);
  expect(fetchApi).toHaveBeenCalledTimes(2);
  expect(fetchApi).toHaveBeenLastCalledWith(
    expect.stringMatching(/\/iam\/admin\/security\/config$/u),
    expect.objectContaining({ method: "PUT" }),
  );
});

it("previews only intended edits against a newer version after explicit reconciliation", async () => {
  const catalog = [
    {
      key: "accounts.deletionGraceDays",
      category: "accounts",
      control: "number",
      impact: "critical",
      availability: { available: true, readOnly: false },
    },
    {
      key: "accounts.publicRegistration",
      category: "accounts",
      control: "switch",
      impact: "medium",
      availability: { available: true, readOnly: false },
    },
  ];
  client.setQueryData(["admin-security-config"], {
    effectiveRevision: { version: 2 },
    effective: {
      accounts: { deletionGraceDays: 14, publicRegistration: true },
    },
    catalog,
    revisions: [],
  });
  client.setQueryData(["admin-security-events"], []);
  await render(<AdminSecurityCenter />);
  await enter("#security-accounts-deletionGraceDays", "30");
  await enter("textarea", "Preserve my reason");
  await act(() => {
    client.setQueryData(["admin-security-config"], {
      effectiveRevision: { version: 3 },
      effective: {
        accounts: { deletionGraceDays: 14, publicRegistration: false },
      },
      catalog,
      revisions: [],
    });
  });
  await expectFeedback('[role="alert"]', "The configuration has changed.");
  expect(fetchApi).not.toHaveBeenCalled();
  expect(
    element<HTMLInputElement>("#security-accounts-deletionGraceDays").value,
  ).toBe("30");
  fetchApi.mockResolvedValueOnce(
    Response.json({
      data: {
        expectedVersion: 3,
        impact: "critical",
        changedKeys: ["accounts.deletionGraceDays"],
        changes: [{ key: "accounts.deletionGraceDays", before: 14, after: 30 }],
        warnings: [],
      },
    }),
  );
  await clickButton("Preview my edits on the latest version");
  await expectFeedback("form", "Reviewed published version 3");
  expect(fetchApi).toHaveBeenCalledExactlyOnceWith(
    expect.stringMatching(/\/admin\/security\/config\/preview$/u),
    expect.objectContaining({
      body: JSON.stringify({
        values: {
          accounts: { deletionGraceDays: 30, publicRegistration: false },
        },
      }),
    }),
  );
  expect(element<HTMLTextAreaElement>("textarea").value).toBe(
    "Preserve my reason",
  );
});

it.each([
  [
    "publication",
    "Configuration published. Version 3.",
    "Configuration publiée. Version 3.",
  ],
  [
    "restoration",
    "Configuration restored. Version 3.",
    "Configuration restaurée. Version 3.",
  ],
] as const)(
  "announces a successful configuration %s",
  async (operation, en, fr) => {
    const center = {
      effectiveRevision: { version: 2 },
      effective: { accounts: { publicRegistration: true } },
      catalog: [
        {
          key: "accounts.publicRegistration",
          category: "accounts",
          control: "switch",
          impact: "medium",
          availability: { available: true, readOnly: false },
        },
      ],
      revisions: [
        {
          id: "historical",
          version: 1,
          status: "superseded",
          created_at: "2026-01-01T00:00:00Z",
        },
      ],
    };
    client.setQueryData(["admin-security-config"], center);
    client.setQueryData(["admin-security-events"], []);
    await render(<AdminSecurityCenter />);
    fetchApi.mockResolvedValueOnce(
      Response.json({
        data: {
          expectedVersion: 2,
          impact: "standard",
          changedKeys: ["accounts.publicRegistration"],
          changes: [],
          warnings: [],
        },
      }),
    );
    if (operation === "publication") {
      await click('[role="switch"]');
      await clickButton("Preview impact");
    } else {
      await clickButton("History");
      await clickButton("Restore");
    }
    await expectFeedback("form", "Reviewed published version 2");
    await enter("textarea", "Record this change");
    fetchApi.mockResolvedValueOnce(
      Response.json({ data: { id: "published", version: 3 } }),
    );
    fetchApi.mockResolvedValueOnce(
      Response.json({
        data: { ...center, effectiveRevision: { version: 3 } },
      }),
    );
    await clickButton(
      operation === "publication"
        ? "Publish without restart"
        : "Apply restoration",
    );
    await expectFeedback("output", en);
    await changeLocale("fr");
    await expectFeedback("output", fr);
    expect(element<HTMLTextAreaElement>("textarea").value).toBe("");
  },
);

it("shows a failed configuration preview after an earlier publication failure", async () => {
  client.setQueryData(["admin-security-config"], {
    effectiveRevision: { version: 2 },
    effective: { accounts: { publicRegistration: true } },
    catalog: [
      {
        key: "accounts.publicRegistration",
        category: "accounts",
        control: "switch",
        impact: "medium",
        availability: { available: true, readOnly: false },
      },
    ],
    revisions: [],
  });
  client.setQueryData(["admin-security-events"], []);
  await render(<AdminSecurityCenter />);
  await click('[role="switch"]');
  await enter("textarea", "Validate the change");
  fetchApi.mockResolvedValueOnce(
    Response.json({
      data: {
        expectedVersion: 2,
        impact: "medium",
        changedKeys: ["accounts.publicRegistration"],
        changes: [],
        warnings: [
          "Disabling MFA availability does not erase existing encrypted MFA settings.",
        ],
      },
    }),
  );
  await clickButton("Preview impact");
  await expectFeedback("form", "1 option changed · Medium impact");
  await changeLocale("fr");
  expect(container.textContent).toContain(
    "Désactiver la disponibilité du MFA ne supprime pas les paramètres MFA",
  );
  await changeLocale("en");

  fetchApi.mockResolvedValueOnce(
    failure("security_configuration.version_conflict", 409),
  );
  await clickButton("Publish without restart");
  await expectFeedback('[role="alert"]', "The configuration has changed.");

  fetchApi.mockResolvedValueOnce(
    failure("security_configuration.invalid", 400),
  );
  await clickButton("Preview impact");
  await expectFeedback('[role="alert"]', "Check the configuration settings.");
  await changeLocale("fr");
  expect(element('[role="alert"]').textContent).toBe(
    "Vérifiez les paramètres de la configuration.",
  );
  expect(fetchApi).toHaveBeenCalledTimes(3);
});

it("preserves MFA backup-code acknowledgment and user-entered values during locale changes", async () => {
  client.setQueryData(["mfa"], { enabled: false, backupCodesRemaining: 0 });
  client.setQueryData(["account-exports"], []);
  client.setQueryData(["security-events"], []);
  await render(<SecurityCenter />);

  await enter('input[type="password"]', loginPassword);
  fetchApi.mockResolvedValueOnce(
    Response.json({
      data: {
        secret: "SAMPLE-SECRET",
        otpauthUri: "otpauth://totp/Sample",
        qrCodeDataUrl: "data:image/png;base64,AAAA",
        expiresAt: "2026-01-02T13:00:00Z",
      },
    }),
  );
  await clickButton("Set up MFA");
  await expectFeedback("article", "Confirm enrollment");
  expect(element<HTMLImageElement>("img").alt).toBe("TOTP setup QR code");

  await changeLocale("fr");
  expect(element<HTMLImageElement>("img").alt).toBe(
    "Code QR de configuration TOTP",
  );
  expect(container.textContent).toContain("Valider l’enrôlement");
  expect(element<HTMLInputElement>('input[type="password"]').value).toBe(
    loginPassword,
  );
  await enter('input[placeholder="Code TOTP ou de secours"]', "123456");

  fetchApi.mockResolvedValueOnce(
    Response.json({
      data: {
        backupCodes: ["SAMPLE-BACKUP-CODE"],
        confirmationId: "sample-confirmation",
      },
    }),
  );
  await clickButton("Valider l’enrôlement");
  await expectFeedback("article", "Enregistrez ces codes maintenant");
  expect(container.textContent).toContain("SAMPLE-BACKUP-CODE");
  expect(container.textContent).not.toContain("SAMPLE-SECRET");
  expect(container.textContent).toContain(
    "J’ai enregistré ces codes, activer le MFA",
  );

  await changeLocale("en");
  expect(container.textContent).toContain("Save these codes now");
  expect(container.textContent).toContain("I saved these codes, enable MFA");
  expect(container.textContent).toContain("SAMPLE-BACKUP-CODE");
  expect(fetchApi).toHaveBeenCalledTimes(2);
});

it("localizes cancellation pending state without retrying or clearing credentials", async () => {
  await render(<CancelDeletionPage />, "/cancel-deletion?token=private-token");
  await enter('input[type="password"]', loginPassword);
  await enter('input[placeholder="MFA code, if enabled"]', "123456");

  let completeRequest: ((response: Response) => void) | undefined;
  fetchApi.mockImplementationOnce(
    () =>
      new Promise<Response>((resolve) => {
        completeRequest = resolve;
      }),
  );
  await clickButton("Confirm cancellation");

  const button = element<HTMLButtonElement>("button");
  expect(button.textContent?.trim()).toBe("Cancelling…");
  expect(button.disabled).toBe(true);
  expect(fetchApi).toHaveBeenCalledOnce();
  expect(fetchApi.mock.calls[0]?.[1]?.method).toBe("POST");
  expect(fetchApi.mock.calls[0]?.[0]).toContain("/iam/deletion/cancel");

  await changeLocale("fr");
  expect(button.textContent?.trim()).toBe("Annulation en cours…");
  expect(button.disabled).toBe(true);
  expect(element<HTMLInputElement>('input[type="password"]').value).toBe(
    loginPassword,
  );
  expect(
    element<HTMLInputElement>('input[placeholder="Code MFA si activé"]').value,
  ).toBe("123456");
  button.click();
  expect(fetchApi).toHaveBeenCalledOnce();
  expect(container.textContent).not.toContain("private-token");

  await act(async () => {
    completeRequest?.(new Response(null, { status: 204 }));
  });
  expect(container.textContent).toContain(
    "La demande de suppression a été annulée.",
  );
  expect(container.textContent).toContain(
    "Le compte retrouve son statut précédent.",
  );
  expect(container.textContent).toContain(
    "Les sessions révoquées restent révoquées.",
  );
  expect(container.textContent).not.toContain("Le compte est réactivé");
  await changeLocale("en");
  expect(container.textContent).toContain(
    "The deletion request has been cancelled.",
  );
  expect(container.textContent).toContain(
    "The account returns to its previous status.",
  );
  expect(container.textContent).toContain(
    "Previously revoked sessions remain revoked.",
  );
  expect(container.textContent).not.toContain(
    "The account has been reactivated",
  );
  expect(fetchApi).toHaveBeenCalledOnce();
});

it("localizes account-deletion cancellation copy and retains credentials on locale changes", async () => {
  await render(<CancelDeletionPage />, "/cancel-deletion?token=private-token");
  expect(element("h2").textContent).toBe("Cancel deletion");
  expect(element<HTMLInputElement>('input[type="password"]').placeholder).toBe(
    "Password",
  );
  await enter('input[type="password"]', loginPassword);
  await changeLocale("fr");
  expect(element("h2").textContent).toBe("Annuler la suppression");
  expect(element<HTMLInputElement>('input[type="password"]').value).toBe(
    loginPassword,
  );
  expect(fetchApi).not.toHaveBeenCalled();

  fetchApi.mockResolvedValueOnce(new Response(null, { status: 204 }));
  await clickButton("Confirmer l’annulation");
  expect(container.textContent).toContain(
    "La demande de suppression a été annulée.",
  );
  expect(container.textContent).toContain(
    "Le compte retrouve son statut précédent.",
  );
  expect(container.textContent).toContain(
    "Les sessions révoquées restent révoquées.",
  );
  expect(container.textContent).not.toContain("Le compte est réactivé");
  await changeLocale("en");
  expect(container.textContent).toContain(
    "The deletion request has been cancelled.",
  );
  expect(container.textContent).toContain(
    "The account returns to its previous status.",
  );
  expect(container.textContent).toContain(
    "Previously revoked sessions remain revoked.",
  );
  expect(container.textContent).not.toContain(
    "The account has been reactivated",
  );
  expect(container.textContent).not.toContain("private-token");
  expect(fetchApi).toHaveBeenCalledOnce();
});

it("localizes MFA and account-security copy without restarting operations", async () => {
  client.setQueryData(["mfa"], { enabled: true, backupCodesRemaining: 1 });
  client.setQueryData(["account-exports"], []);
  client.setQueryData(["security-events"], []);
  await render(<SecurityCenter />);
  expect(container.textContent).toContain("Multifactor authentication");
  expect(container.textContent).toContain("Enabled · 1 backup code remaining");
  expect(container.textContent).toContain("Disable MFA");
  expect(container.textContent).toContain("Request account deletion");

  await changeLocale("fr");
  expect(container.textContent).toContain("Authentification multifacteur");
  expect(container.textContent).toContain("Active · 1 code de secours restant");
  expect(container.textContent).toContain("Désactiver le MFA");
  expect(container.textContent).toContain("Demander la suppression du compte");
  expect(fetchApi).not.toHaveBeenCalled();
});

it("localizes administrator security configuration, history and audit without changing state", async () => {
  client.setQueryData(["admin-security-config"], {
    effectiveRevision: { id: "effective", version: 2 },
    effective: { accounts: { publicRegistration: true } },
    catalog: [
      {
        key: "accounts.publicRegistration",
        category: "accounts",
        control: "switch",
        impact: "medium",
        recommendedValue: true,
        availability: { available: true, readOnly: false },
      },
    ],
    revisions: [
      {
        id: "previous",
        version: 1,
        status: "superseded",
        created_by: "operator",
        created_at: "2026-01-01T00:00:00Z",
        published_at: "2026-01-01T00:00:00Z",
      },
    ],
  });
  client.setQueryData(["admin-security-events"], []);
  await render(<AdminSecurityCenter />);
  expect(element("h2").textContent).toBe("Security configuration");
  expect(container.textContent).toContain("Public sign-up");
  expect(element("nav").getAttribute("aria-label")).toBe("Security navigation");

  await clickButton("History");
  expect(container.textContent).toContain("Revision history");
  expect(container.textContent).toContain("Superseded");
  expect(container.textContent).toContain("Restore");
  await changeLocale("fr");
  expect(container.textContent).toContain("Historique des révisions");
  expect(container.textContent).toContain("Remplacée");
  await clickButton("Journal d’audit");
  expect(container.textContent).toContain("Journal de sécurité");
  expect(fetchApi).not.toHaveBeenCalled();
});

it("keeps an unpublished security configuration draft across locale and view changes", async () => {
  client.setQueryData(["admin-security-config"], {
    effectiveRevision: { id: "current", version: 2 },
    effective: { accounts: { publicRegistration: true } },
    catalog: [
      {
        key: "accounts.publicRegistration",
        category: "accounts",
        control: "switch",
        impact: "medium",
        recommendedValue: true,
        availability: { available: true, readOnly: false },
      },
    ],
    revisions: [
      {
        id: "current",
        version: 2,
        status: "effective",
        created_by: "admin",
        created_at: "2026-01-02T13:04:05Z",
      },
    ],
  });
  client.setQueryData(["admin-security-events"], []);
  await render(<AdminSecurityCenter />);

  await click('[role="switch"]');
  await enter("textarea", "Keep this unpublished reason");
  await changeLocale("fr");
  expect(element<HTMLInputElement>('[role="switch"]').checked).toBe(false);
  expect(element<HTMLTextAreaElement>("textarea").value).toBe(
    "Keep this unpublished reason",
  );

  await clickButton("Historique");
  expect(container.textContent).toContain("En vigueur");
  expect(container.textContent).toContain(
    new Date("2026-01-02T13:04:05Z").toLocaleString("fr"),
  );
  await clickButton("Configuration");
  expect(element<HTMLInputElement>('[role="switch"]').checked).toBe(false);
  expect(element<HTMLTextAreaElement>("textarea").value).toBe(
    "Keep this unpublished reason",
  );
  await changeLocale("en");
  expect(container.textContent).toContain("Public sign-up");
  expect(element<HTMLInputElement>('[role="switch"]').checked).toBe(false);
  expect(fetchApi).not.toHaveBeenCalled();
});

it("synchronizes the document language and existing metadata with the selected locale", async () => {
  const meta = document.createElement("meta");
  meta.name = "description";
  document.head.append(meta);
  try {
    await changeLocale("en");
    expect(document.documentElement.lang).toBe("en");
    expect(window.localStorage.getItem("locale")).toBe("en");
    expect(meta.content).toContain("Modern React frontend");
    await changeLocale("fr");
    expect(document.documentElement.lang).toBe("fr");
    expect(window.localStorage.getItem("locale")).toBe("fr");
    expect(meta.content).toContain("Front React moderne");
    expect(fetchApi).not.toHaveBeenCalled();
  } finally {
    meta.remove();
  }
});

it("renders translated export and security-event statuses with localized counts and dates", async () => {
  client.setQueryData(["mfa"], { enabled: true, backupCodesRemaining: 2 });
  client.setQueryData(
    ["account-exports"],
    [
      { id: "export-ready", status: "ready" },
      { id: "export-expired", status: "expired" },
      { id: "export-unknown", status: "unknown_status" },
    ],
  );
  client.setQueryData(
    ["security-events"],
    [
      {
        id: "security-one",
        type: "mfa.enabled",
        result: "success",
        occurred_at: "2026-01-02T13:04:05Z",
      },
      {
        id: "security-other",
        type: "security.unknown",
        result: "unknown_result",
        occurred_at: "2026-01-02T13:04:05Z",
      },
    ],
  );
  await render(<SecurityCenter />);
  expect(container.textContent).toContain("2 backup codes remaining");
  expect(container.textContent).toContain("Ready");
  expect(container.textContent).toContain("Expired");
  expect(container.textContent).toContain("Download");
  expect(container.textContent).toContain("Success");
  expect(container.textContent).toContain("unknown_result");

  await changeLocale("fr");
  expect(container.textContent).toContain("2 codes de secours restants");
  expect(container.textContent).toContain("Prêt");
  expect(container.textContent).toContain("Expiré");
  expect(container.textContent).toContain("Télécharger");
  expect(container.textContent).toContain("Succès");
  expect(container.textContent).toContain("unknown_status");
  expect(container.textContent).toContain("unknown_result");
  expect(container.textContent).toContain(
    new Date("2026-01-02T13:04:05Z").toLocaleString("fr"),
  );
  expect(fetchApi).not.toHaveBeenCalled();
});

it("localizes security-configuration select, multi-select, slider, units and read-only help", async () => {
  client.setQueryData(["admin-security-config"], {
    effectiveRevision: { id: "effective", version: 1 },
    effective: {
      passwords: { standardLevel: "standard" },
      authentication: { mfaRequiredRoles: ["admin"] },
      accounts: {
        deletionGraceDays: 14,
        publicRegistration: true,
        emailVerification: false,
      },
      audit: { retentionDays: 90 },
    },
    catalog: [
      {
        key: "accounts.publicRegistration",
        category: "accounts",
        control: "switch",
        impact: "medium",
        recommendedValue: true,
        availability: { available: true, readOnly: false },
      },
      {
        key: "accounts.emailVerification",
        category: "accounts",
        control: "switch",
        impact: "medium",
        recommendedValue: false,
        availability: { available: true, readOnly: false },
      },
      {
        key: "passwords.standardLevel",
        category: "passwords",
        control: "select",
        constraints: { choices: ["standard", "elevated", "critical"] },
        impact: "medium",
        recommendedValue: "elevated",
        availability: { available: true, readOnly: false },
      },
      {
        key: "authentication.mfaRequiredRoles",
        category: "authentication",
        control: "multi-select",
        constraints: { choices: ["user", "admin"] },
        impact: "high",
        recommendedValue: ["admin", "user"],
        availability: { available: true, readOnly: false },
      },
      {
        key: "accounts.deletionGraceDays",
        category: "accounts",
        control: "slider-number",
        constraints: { min: 1, max: 30, unit: "days" },
        impact: "critical",
        recommendedValue: 14,
        availability: { available: true, readOnly: false },
      },
      {
        key: "audit.retentionDays",
        category: "audit",
        control: "number",
        constraints: { min: 30, max: 365, unit: "days" },
        impact: "high",
        recommendedValue: 90,
        availability: { available: false, readOnly: true },
      },
    ],
    revisions: [],
  });
  client.setQueryData(["admin-security-events"], []);
  await render(<AdminSecurityCenter />);
  expect(container.textContent).toContain("Standard level");
  expect(container.textContent).toContain("Elevated");
  expect(container.textContent).toContain("Administrators");
  expect(container.textContent).toContain("Deletion grace period");
  expect(container.textContent).toContain("Read-only: no executable consumer");
  expect(container.textContent).toContain("Recommended : Enabled");
  expect(container.textContent).toContain("Recommended : Disabled");
  expect(container.textContent).toContain("Recommended : Elevated");
  expect(container.textContent).toContain(
    "Recommended : Administrators, Users",
  );
  expect(
    element<HTMLInputElement>('input[type="range"]').getAttribute("aria-label"),
  ).toContain("slider");
  await changeLocale("fr");
  expect(container.textContent).toContain("Niveau standard");
  expect(container.textContent).toContain("Renforcé");
  expect(container.textContent).toContain("Administrateurs");
  expect(container.textContent).toContain("Délai avant suppression");
  expect(container.textContent).toContain("Lecture seule");
  expect(container.textContent).toContain("Recommandé : Activé");
  expect(container.textContent).toContain("Recommandé : Désactivé");
  expect(container.textContent).toContain("Recommandé : Renforcé");
  expect(container.textContent).toContain(
    "Recommandé : Administrateurs, Utilisateurs",
  );
  expect(
    element<HTMLInputElement>('input[type="range"]').getAttribute("aria-label"),
  ).toContain("curseur");
  expect(fetchApi).not.toHaveBeenCalled();
});

it("localizes known revision origins while preserving unknown audit history values", async () => {
  const origins = [
    "administration",
    "initialization",
    "restoration",
    "operations",
    "external_provider",
  ];
  client.setQueryData(["admin-security-config"], {
    effectiveRevision: { id: "current", version: 6 },
    effective: {},
    catalog: [],
    revisions: origins.map((origin, index) => ({
      id: `revision-${index}`,
      version: index + 1,
      status: "superseded",
      created_by: "operator",
      created_at: "2026-01-02T13:04:05Z",
      origin,
      justification: "Preserve original reason",
    })),
  });
  client.setQueryData(["admin-security-events"], []);
  await render(<AdminSecurityCenter />);
  await clickButton("History");

  for (const label of [
    "Administration",
    "Initialization",
    "Restoration",
    "Operations",
    "external_provider",
  ]) {
    expect(container.textContent).toContain(label);
  }
  await changeLocale("fr");
  for (const label of [
    "Administration",
    "Initialisation",
    "Restauration",
    "Opérations",
    "external_provider",
  ]) {
    expect(container.textContent).toContain(label);
  }
  expect(container.textContent).toContain("Preserve original reason");
  expect(fetchApi).not.toHaveBeenCalled();
});

it("preserves unknown security preview warnings without translating investigative values", async () => {
  client.setQueryData(["admin-security-config"], {
    effectiveRevision: { id: "effective", version: 2 },
    effective: { accounts: { publicRegistration: true } },
    catalog: [
      {
        key: "accounts.publicRegistration",
        category: "accounts",
        control: "switch",
        impact: "medium",
        recommendedValue: true,
        availability: { available: true, readOnly: false },
      },
    ],
    revisions: [],
  });
  client.setQueryData(["admin-security-events"], []);
  await render(<AdminSecurityCenter />);
  await click('[role="switch"]');
  fetchApi.mockResolvedValueOnce(
    Response.json({
      data: {
        impact: "standard",
        expectedVersion: 2,
        changedKeys: ["accounts.publicRegistration"],
        changes: [],
        warnings: [
          "The next maintenance run may purge older audit events.",
          "Unrecognized operational warning.",
        ],
      },
    }),
  );
  await clickButton("Preview impact");
  await expectFeedback("form", "1 option changed · Standard impact");
  expect(container.textContent).toContain(
    "The next maintenance run may purge older audit events.",
  );
  expect(container.textContent).toContain("Unrecognized operational warning.");
  await changeLocale("fr");
  expect(container.textContent).toContain("La prochaine maintenance");
  expect(container.textContent).toContain("Unrecognized operational warning.");
  expect(container.textContent).toContain("impact Standard");
  expect(fetchApi).toHaveBeenCalledOnce();
});
