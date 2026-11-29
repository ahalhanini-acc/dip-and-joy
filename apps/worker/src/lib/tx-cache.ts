/**
 * Per-transaction (or per-request) memo for lookups that cannot change underneath us during one unit of work —
 * stock locations, posting-account mappings, open accounting periods, products, settings. Keyed by the database /
 * transaction OBJECT, so it never leaks across requests or transactions. Failed lookups are not cached.
 * Step 2 (performance): on Neon every repeated lookup is a network round trip.
 */
const caches = new WeakMap<object, Map<string, Promise<unknown>>>();

export function memo<T>(scope: object, key: string, load: () => Promise<T>): Promise<T> {
  let m = caches.get(scope);
  if (!m) caches.set(scope, (m = new Map()));
  const hit = m.get(key);
  if (hit) return hit as Promise<T>;
  const p = load().catch((e: unknown) => {
    m!.delete(key);
    throw e;
  });
  m.set(key, p);
  return p;
}

/** Drop cached entries of a scope (after a write that changes what was cached). */
export function forget(scope: object, prefix = '') {
  const m = caches.get(scope);
  if (!m) return;
  for (const k of [...m.keys()]) if (k.startsWith(prefix)) m.delete(k);
}

/** Store an already-known value (e.g. a row just inserted) so later lookups in this scope need no query. */
export function remember<T>(scope: object, key: string, value: T) {
  let m = caches.get(scope);
  if (!m) caches.set(scope, (m = new Map()));
  m.set(key, Promise.resolve(value));
}
