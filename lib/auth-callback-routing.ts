export const AUTH_CALLBACK_PATH = "/auth/callback";
export const PROFILE_AUTH_CALLBACK_PATH = "/auth/profile-access";
export const GMAIL_OAUTH_CALLBACK_PATH = "/api/integrations/gmail/callback";

export function shouldNormalizeAuthCallback(pathname: string, hasAuthCallbackParams: boolean) {
  return hasAuthCallbackParams &&
    pathname !== AUTH_CALLBACK_PATH &&
    pathname !== PROFILE_AUTH_CALLBACK_PATH &&
    pathname !== GMAIL_OAUTH_CALLBACK_PATH;
}

export function safeAuthDestination(requested: string | null | undefined, fallback: string) {
  if (typeof requested !== "string" || !requested.startsWith("/") || requested.startsWith("//") ||
    /[\\\u0000-\u0020\u007f]/.test(requested)) return fallback;
  return requested;
}

export function signInDestination(requested: string | null | undefined) {
  const next = safeAuthDestination(requested, "/projects");
  const pathname = new URL(next, "https://prodmind.invalid").pathname;
  return /^\/(audition-workspaces\/?|projects\/[^/]+\/auditions(?:\/control|\/callbacks)?\/?)$/.test(pathname) ? next : "/projects";
}
