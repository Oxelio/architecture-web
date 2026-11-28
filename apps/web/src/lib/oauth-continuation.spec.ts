import { describe, expect, it } from "vitest";

import {
  oauthContinuation,
  oauthInteractionDestination,
} from "./oauth-continuation";

describe("OAuth sign-in continuation", () => {
  it("returns only the exact local consent path", () => {
    const path = "/oauth/consent/1234567890abcdef";
    expect(oauthContinuation("?continue=" + encodeURIComponent(path))).toBe(
      path,
    );
    for (const value of [
      "//example.test/oauth/consent/1234567890abcdef",
      "/oauth/consent/../account",
      path + "?extra=1",
      "https://example.test" + path,
      "/oauth/consent/short",
    ]) {
      expect(
        oauthContinuation("?continue=" + encodeURIComponent(value)),
      ).toBeUndefined();
    }
  });

  it("allows only the same interaction's sign-in route and a local provider resume", () => {
    const origin = "https://web.example.test";
    const uid = "1234567890abcdef";
    const signIn = `/signin?continue=%2Foauth%2Fconsent%2F${uid}`;
    expect(oauthInteractionDestination(signIn, uid, origin)).toBe(signIn);
    expect(
      oauthInteractionDestination(`${origin}/auth/${uid}`, uid, origin),
    ).toBe(`/auth/${uid}`);
    for (const value of [
      "/profile",
      `/auth/${uid}?next=1`,
      `${signIn}#fragment`,
      signIn.replace(uid, "differentinteraction"),
      `https://other.example.test/auth/${uid}`,
    ]) {
      expect(() => oauthInteractionDestination(value, uid, origin)).toThrow(
        "Invalid consent continuation",
      );
    }
  });
});
