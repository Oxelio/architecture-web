import { z } from "zod";

export const notificationChannels = ["email", "slack", "sms"] as const;

export const preferenceState = z.strictObject({
  channel: z.enum(notificationChannels),
  enabled: z.boolean(),
});

export const preferenceSnapshot = z.strictObject({
  preferences: z
    .array(preferenceState)
    .length(notificationChannels.length)
    .refine(
      (items) =>
        new Set(items.map(({ channel }) => channel)).size === items.length,
    ),
  canChange: z.boolean(),
});

export const accountSummary = z.strictObject({
  identifier: z.string(),
  emailVerified: z.boolean().optional(),
  creationDate: z.iso.date(),
});

export type Preference = z.infer<typeof preferenceState>;
export type PreferenceSnapshot = z.infer<typeof preferenceSnapshot>;
export type AccountSummary = z.infer<typeof accountSummary>;
