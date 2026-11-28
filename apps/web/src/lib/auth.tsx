import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react';
import { ApiClientError, api } from './api';
import type { Me } from './types';

interface AuthValue {
  me: Me | null;
  loading: boolean;
  /** Set when the session check failed for a reason other than "not logged in" (server down, network). */
  error: unknown;
  retry: () => void;
  /** UI-only convenience. The backend is the security boundary and re-checks every request. */
  can: (permission: string) => boolean;
  refresh: () => Promise<void>;
  clear: () => void;
}

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['me'],
    queryFn: async () => {
      try {
        return await api<Me>('/api/auth/me');
      } catch (e) {
        if (e instanceof ApiClientError && e.status === 401) return null;
        throw e;
      }
    },
    staleTime: 60_000,
    retry: (count, e) => !(e instanceof ApiClientError && e.status < 500) && count < 2,
  });
  const me = q.data ?? null;
  const set = useMemo(() => new Set(me?.permissions ?? []), [me]);
  /** `a|b` = any of the keys (UI convenience only; the backend enforces each route's own key). */
  const can = useCallback((p: string) => !!me && (me.user.wildcard || p.split('|').some((k) => set.has(k))), [me, set]);
  const refresh = useCallback(async () => {
    await qc.invalidateQueries({ queryKey: ['me'] });
  }, [qc]);
  const clear = useCallback(() => {
    qc.setQueryData(['me'], null);
    qc.removeQueries({ predicate: (query) => query.queryKey[0] !== 'me' });
  }, [qc]);
  // DJ-AUDIT-0021 (FE-16): a server/network failure is NOT "logged out" — the UI shows the error with a retry.
  const error = q.isError ? q.error : null;
  const retry = useCallback(() => void q.refetch(), [q]);
  const value = useMemo(() => ({ me, loading: q.isPending, error, retry, can, refresh, clear }), [me, q.isPending, error, retry, can, refresh, clear]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const v = useContext(AuthContext);
  if (!v) throw new Error('useAuth must be used inside AuthProvider');
  return v;
}
