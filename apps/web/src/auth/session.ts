import { useSyncExternalStore } from 'react';

export interface Session {
  token: string;
  expiresAt: string;
}

const STORAGE_KEY = 'ledgerly.session';

// The session token lives in sessionStorage: it is scoped to this tab and gone when the tab
// closes. It is sent as an Authorization header, never as a cookie, so there is no CSRF surface;
// the strict Content-Security-Policy is what keeps injected scripts away from it.
function load(): Session | null {
  try {
    const stored: unknown = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null');
    if (typeof stored !== 'object' || stored === null) return null;
    const { token, expiresAt } = stored as Partial<Session>;
    if (typeof token !== 'string' || typeof expiresAt !== 'string') return null;
    return Date.parse(expiresAt) > Date.now() ? { token, expiresAt } : null;
  } catch {
    return null;
  }
}

let current = load();
const listeners = new Set<() => void>();

export function getSession(): Session | null {
  return current;
}

export function setSession(session: Session | null): void {
  current = session;
  if (session) sessionStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  else sessionStorage.removeItem(STORAGE_KEY);
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// Re-renders the caller whenever the user signs in, signs out, or the session expires.
export function useSession(): Session | null {
  return useSyncExternalStore(subscribe, getSession);
}
