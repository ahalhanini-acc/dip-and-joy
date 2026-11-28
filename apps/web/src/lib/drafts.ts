import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Offline-safe form drafts (spec §35): what the user typed is kept on THIS device (localStorage) until it is
 * submitted or discarded. Drafts are never posted automatically — submitting always needs a live connection,
 * so nothing financial or stock-related is ever created offline.
 */
const PREFIX = 'dj.draft.';

export function useDraft<T extends object>(key: string, initial: T) {
  const storageKey = PREFIX + key;
  const [restored, setRestored] = useState(() => {
    try {
      return localStorage.getItem(storageKey) !== null;
    } catch {
      return false;
    }
  });
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) return { ...initial, ...(JSON.parse(raw) as Partial<T>) };
    } catch {
      /* storage unavailable (private mode) — drafts simply aren't kept */
    }
    return initial;
  });
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    try {
      localStorage.setItem(storageKey, JSON.stringify({ ...value, savedAt: Date.now() }));
    } catch {
      /* ignore */
    }
  }, [storageKey, value]);
  const clear = useCallback(() => {
    try {
      localStorage.removeItem(storageKey);
    } catch {
      /* ignore */
    }
    setRestored(false);
  }, [storageKey]);
  return [value, setValue, clear, restored] as const;
}
