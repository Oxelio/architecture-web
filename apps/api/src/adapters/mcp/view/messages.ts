const en = {
  title: "Account and notifications",
  account: "Account summary",
  loadAccount: "Show account summary",
  identifier: "Account",
  verification: "Email verification",
  verified: "Verified",
  unverified: "Unverified",
  creationDate: "Created on",
  preferences: "Optional notification preferences",
  readPreferences: "Read current preferences",
  delivery:
    "Delivery depends on configured destinations, providers and eligibility. Mandatory security notifications remain governed by their existing policy.",
  readonly: "These preferences are read-only with the current connection.",
  email: "Email",
  slack: "Slack",
  sms: "SMS",
  enabled: "Enabled",
  disabled: "Disabled",
  enable: "Enable",
  disable: "Disable",
  connecting: "Connecting to the host…",
  busy: "Waiting for the operation…",
  saved: "Preference change confirmed.",
  refreshed: "Current preferences retrieved.",
  authentication: "Reconnect the application to continue.",
  permission: "The current connection does not allow this operation.",
  channel: "This notification channel is not supported.",
  unavailable: "The operation is temporarily unavailable.",
  unconfirmed:
    "The outcome of the change is unknown. Read the current preferences to check the resulting state.",
} as const;

const fr: Record<keyof typeof en, string> = {
  title: "Compte et notifications",
  account: "Résumé du compte",
  loadAccount: "Afficher le résumé du compte",
  identifier: "Compte",
  verification: "Vérification de l’adresse e-mail",
  verified: "Vérifiée",
  unverified: "Non vérifiée",
  creationDate: "Date de création",
  preferences: "Préférences de notification facultatives",
  readPreferences: "Lire les préférences actuelles",
  delivery:
    "La livraison dépend des destinations, des fournisseurs configurés et de l’éligibilité. Les notifications de sécurité obligatoires restent régies par leur politique.",
  readonly: "Ces préférences sont en lecture seule avec la connexion actuelle.",
  email: "E-mail",
  slack: "Slack",
  sms: "SMS",
  enabled: "Activé",
  disabled: "Désactivé",
  enable: "Activer",
  disable: "Désactiver",
  connecting: "Connexion à l’hôte…",
  busy: "Opération en cours…",
  saved: "Modification de la préférence confirmée.",
  refreshed: "Préférences actuelles récupérées.",
  authentication: "Reconnectez l’application pour continuer.",
  permission: "La connexion actuelle ne permet pas cette opération.",
  channel: "Ce canal de notification n’est pas pris en charge.",
  unavailable: "L’opération est temporairement indisponible.",
  unconfirmed:
    "Le résultat de la modification est inconnu. Lisez les préférences actuelles pour vérifier leur état.",
};

export function viewLanguage(locale?: string): keyof typeof messages {
  return locale?.toLowerCase().split("-")[0] === "en" ? "en" : "fr";
}

export const messages = { en, fr };
