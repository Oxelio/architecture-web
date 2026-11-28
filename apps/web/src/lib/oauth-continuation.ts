export function oauthContinuation(search: string): string | undefined {
  const continuation = new URLSearchParams(search).get("continue");
  if (
    continuation &&
    /^\/oauth\/consent\/[A-Za-z0-9_-]{16,128}$/u.test(continuation)
  ) {
    return continuation;
  }
  return undefined;
}

export function oauthInteractionDestination(
  location: string,
  uid: string,
  origin: string,
) {
  const next = new URL(location, origin);
  if (next.origin !== origin || next.hash) {
    throw new Error("Invalid consent continuation");
  }
  if (
    next.pathname === "/signin" &&
    oauthContinuation(next.search) === `/oauth/consent/${uid}`
  ) {
    return next.pathname + next.search;
  }
  if (next.pathname === `/auth/${uid}` && !next.search) {
    return next.pathname;
  }
  throw new Error("Invalid consent continuation");
}
