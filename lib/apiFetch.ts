// Client-side fetch for the app's own API. Kept free of server imports.

/** Route that clears a session whose user no longer exists, then sends the browser to /login. */
export const CLEAR_SESSION_PATH = "/api/session/clear";

/**
 * fetch() that sends the browser to sign in again when the API answers 401: the session
 * expired (guest trial over) or its user was deleted while the tab stayed open. The clear
 * route drops a stale cookie and lands on /login.
 */
export async function apiFetch(input: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(input, init);
  if (res.status === 401 && typeof window !== "undefined") {
    window.location.assign(CLEAR_SESSION_PATH);
  }
  return res;
}
