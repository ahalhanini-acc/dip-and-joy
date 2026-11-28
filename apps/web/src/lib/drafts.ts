import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Offline-safe form drafts (spec §35): what the user typed is kept on THIS device (localStorage) until it is
 * submitted or discarded. Drafts are never posted automatically — submitting always needs a live connection,
 * so nothing financial or stock-related is ever created offline.
 *
 * FE-23: drafts expire (staff forms after 7 days; the public visitor's quote request — name and phone — after
 * 24 hours) and every draft is wiped on logout, so the next person using the device never sees them.
 */
const PREFIX = 'dj.draft.';
export const DRAFT_MAX_AGE_MS = 7 * 86_400_000;
export const VISITOR_DRAFT_MAX_AGE_MS = 86_400_000;
/** Drafts typed by public visitors (personal data), kept only briefly. */
const VISITOR_KEYS = new Set(['site-quote']);

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;

function storage(): StorageLike | null {
  try {
    return localStorage;
  } catch {
    return null; // storage unavailable (private mode) — drafts simply aren't kept
  }
}

/** A draft's saved fields, or null when absent, unreadable, without a timestamp, or expired (then removed). */
export function readDraft(s: StorageLike, key: string, now = Date.now()): Record<string, unknown> | null {
  const storageKey = PREFIX + key;
  try {
    const raw = s.getItem(storageKey);
    if (!raw) return null;
    const { savedAt, ...fields } = JSON.parse(raw) as { savedAt?: unknown } & Record<string, unknown>;
    const maxAge = VISITOR_KEYS.has(key) ? VISITOR_DRAFT_MAX_AGE_MS : DRAFT_MAX_AGE_MS;
    if (typeof savedAt !== 'number' || now - savedAt > maxAge) {
      s.removeItem(storageKey);
      return null;
    }
    return fields;
  } catch {
    try {
      s.removeItem(storageKey);
    } catch {
      /* ignore */
    }
    return null;
  }
}

/** Removes every form draft on this device (called on logout). Other preferences (language, layout) stay. */
export function clearAllDrafts(s: StorageLike | null = storage()) {
  if (!s) return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < s.length; i++) {
      const k = s.key(i);
      if (k?.startsWith(PREFIX)) keys.push(k);
    }
    for (const k of keys) s.removeItem(k);
  } catch {
    /* ignore */
  }
}

export function useDraft<T extends object>(key: string, initial: T) {
  const storageKey = PREFIX + key;
  const [saved] = useState(() => {
    const s = storage();
    return s ? readDraft(s, key) : null;
  });
  const [restored, setRestored] = useState(saved !== null);
  const [value, setValue] = useState<T>(() => (saved ? { ...initial, ...(saved as Partial<T>) } : initial));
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
