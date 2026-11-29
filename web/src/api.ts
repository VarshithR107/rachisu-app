import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

export async function api<T = any>(path: string, opts: { method?: string; body?: any } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/${path}`, {
      method: opts.method || (opts.body ? 'POST' : 'GET'),
      headers: opts.body ? { 'Content-Type': 'application/json' } : undefined,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
  } catch {
    throw new Error('The server is not answering. Start it with START.cmd and try again.');
  }
  const data = await res.json().catch(() => ({}));
  // the session ran out or was ended elsewhere: the app swaps back to the sign-in screen
  if (res.status === 401 && data.signed_out) window.dispatchEvent(new Event('rachisu:signed-out'));
  if (!res.ok) throw Object.assign(new Error(data.error || `The server answered ${res.status}.`), { field: data.field as string | undefined, expired: Boolean(data.expired) });
  return data as T;
}

/** Fetches a path and refetches when it changes. Pass null to skip. */
export function useApi<T = any>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(Boolean(path));
  const seq = useRef(0);
  const load = useCallback(() => {
    if (!path) { setData(null); setLoading(false); return; }
    const mine = ++seq.current;
    setLoading(true);
    api<T>(path)
      .then((d) => { if (mine === seq.current) { setData(d); setError(null); } })
      .catch((e) => { if (mine === seq.current) setError(e.message); })
      .finally(() => { if (mine === seq.current) setLoading(false); });
  }, [path]);
  useEffect(load, [load]);
  return { data, error, loading, reload: load };
}

export interface User { id: number; name: string; username: string; role: string; email: string; phone: string }

export interface Scope {
  meta: any;
  user: User;
  signOut: () => void;
  project: number | null;
  setProject: (id: number | null) => void;
  /** appends the current project scope to an API path */
  q: (path: string) => string;
  reloadMeta: () => void;
  toast: (msg: string, kind?: 'ok' | 'bad') => void;
}
export const ScopeContext = createContext<Scope>(null as any);
export const useScope = () => useContext(ScopeContext);
