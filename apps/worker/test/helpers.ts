import type { Database } from '@dj/db';
import { roleIdsByKey, roles, users } from '@dj/db';
import { createTestDatabase } from '@dj/db/testing';
import { encryptSecret, generateTotpSecret, hashPassword, totp } from '@dj/shared';
import { eq } from 'drizzle-orm';
import { createApp } from '../src/app';
import { memoryStore } from '../src/lib/files';
import type { WhatsAppProvider } from '../src/lib/whatsapp';
import type { RetryQueue } from '../src/lib/whatsapp-delivery';

export const PASSWORD = 'Test-password-123';
export const MFA_KEY = 'test-only-mfa-key';
const BASE = 'http://localhost';

export async function setup(opts: { whatsapp?: WhatsAppProvider | null; whatsappQueue?: RetryQueue | null; production?: boolean } = {}) {
  const t = await createTestDatabase();
  /**
   * Database round-trip counter (Step 2 performance work): every SQL statement the app sends is counted, and a
   * transaction counts BEGIN and COMMIT as two more — on Neon each of these is one network round trip.
   */
  const queryLog: { method: string; path: string; status: number; statements: number }[] = [];
  let statements = 0;
  const sqlTrace: string[] = [];
  {
    const client = t.client as unknown as { query: (...a: unknown[]) => Promise<unknown>; exec: (...a: unknown[]) => Promise<unknown>; transaction: (cb: (tx: { query: (...a: unknown[]) => Promise<unknown>; exec: (...a: unknown[]) => Promise<unknown> }) => Promise<unknown>) => Promise<unknown> };
    const q = client.query.bind(client);
    client.query = (...a) => { statements++; if (process.env.DJ_SQL_TRACE) sqlTrace.push(String(a[0]).slice(0, 110)); return q(...a); };
    const ex = client.exec.bind(client);
    client.exec = (...a) => { statements++; return ex(...a); };
    const tr = client.transaction.bind(client);
    client.transaction = (cb) => {
      statements += 2;
      return tr((tx) => {
        const tq = tx.query.bind(tx);
        tx.query = (...a) => { statements++; if (process.env.DJ_SQL_TRACE) sqlTrace.push(String(a[0]).slice(0, 110)); return tq(...a); };
        const te = tx.exec.bind(tx);
        tx.exec = (...a) => { statements++; return te(...a); };
        return cb(tx);
      });
    };
  }
  const files = { store: memoryStore(), signingKey: 'test-only-signing-key' };
  /** Mutable so a test can simulate a deployment whose MFA secret is missing (DJ-AUDIT-0015). */
  const mfa = { key: MFA_KEY as string | null };
  const app = createApp({ getDb: () => ({ db: t.db, close: async () => {} }), getFiles: () => files, getWhatsApp: () => opts.whatsapp ?? null, getWhatsAppQueue: () => opts.whatsappQueue ?? null, getMfaKey: () => mfa.key, isProductionBuild: () => opts.production ?? false });
  /** TOTP secrets of test users with two-step verification (by e-mail). */
  const totpSecrets = new Map<string, string>();
  // One hash reused for every test user (PBKDF2 is intentionally slow).
  const passwordHash = await hashPassword(PASSWORD);
  const roleIds = await roleIdsByKey(t.db, [
    'owner',
    'general_manager',
    'operations_manager',
    'sales_cs',
    'warehouse_keeper',
    'accountant',
    'hr_officer',
    'event_supervisor',
    'event_employee',
    'driver',
  ]);

  let n = 0;
  async function createUser(roleKey: string, opts: { mustChangePassword?: boolean; email?: string; roleId?: string; mfa?: boolean } = {}) {
    n++;
    const email = opts.email ?? `${roleKey.replace(/_/g, '-')}-${n}@test.dipandjoy.test`;
    const roleId = opts.roleId ?? roleIds[roleKey]!;
    const [role] = await t.db.select({ tier: roles.tier }).from(roles).where(eq(roles.id, roleId));
    // Decision D1: Owner/Manager accounts use two-step verification — test users are enrolled unless told otherwise.
    const mfa = opts.mfa ?? (role?.tier === 'owner' || role?.tier === 'manager');
    const secret = mfa ? generateTotpSecret() : null;
    const [u] = await t.db
      .insert(users)
      .values({ email, fullName: `${roleKey} ${n}`, passwordHash, roleId, mustChangePassword: opts.mustChangePassword ?? false, mfaEnabled: mfa, mfaSecretEncrypted: secret ? await encryptSecret(MFA_KEY, secret) : null })
      .returning();
    if (secret) totpSecrets.set(email, secret);
    return u!;
  }

  /** A staff role holding NO permissions at all — for proving every route is permission-gated. */
  async function createEmptyRole() {
    const [r] = await t.db.insert(roles).values({ key: `empty_${Date.now()}_${n++}`, nameAr: 'فارغ', nameEn: 'Empty', tier: 'staff' }).returning();
    return r!;
  }

  async function request(method: string, path: string, opts: { cookie?: string; body?: unknown; headers?: Record<string, string> } = {}) {
    const headers: Record<string, string> = { 'x-dj-request': '1', ...(opts.headers ?? {}) };
    if (opts.cookie) headers.cookie = opts.cookie;
    let body: string | undefined;
    if (opts.body !== undefined) {
      body = JSON.stringify(opts.body);
      headers['content-type'] = 'application/json';
    }
    const before = statements;
    if (process.env.DJ_SQL_TRACE && path.includes(process.env.DJ_SQL_TRACE)) sqlTrace.length = 0;
    const res = await app.request(`${BASE}${path}`, { method, headers, body });
    if (process.env.DJ_SQL_TRACE && path.includes(process.env.DJ_SQL_TRACE)) console.log('SQLTRACE', method, path, JSON.stringify(sqlTrace));
    queryLog.push({ method, path: path.split('?')[0]!.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, ':id'), status: res.status, statements: statements - before });
    const text = await res.text();
    let json: any;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = text;
    }
    return { status: res.status, json, headers: res.headers };
  }

  async function login(email: string, password = PASSWORD) {
    let res = await request('POST', '/api/auth/login', { body: { email, password } });
    const secret = totpSecrets.get(email);
    if (res.status === 200 && res.json?.mfaRequired && secret) res = await request('POST', '/api/auth/mfa/verify', { body: { mfaToken: res.json.mfaToken, code: await totp(secret) } });
    const setCookie = res.headers.get('set-cookie') ?? '';
    const cookie = setCookie.split(';')[0] ?? '';
    return { ...res, cookie, setCookie };
  }

  /** Create a user of the role and return an authenticated client for them. */
  async function as(roleKey: string, opts: Parameters<typeof createUser>[1] = {}) {
    const user = await createUser(roleKey, opts);
    const { cookie, status } = await login(user.email);
    if (status !== 200) throw new Error(`login failed for ${roleKey}: ${status}`);
    const call = (method: string, path: string, body?: unknown) => request(method, path, { cookie, body });
    return { user, cookie, call };
  }

  async function setActive(id: string, isActive: boolean) {
    await t.db.update(users).set({ isActive }).where(eq(users.id, id));
  }

  return { ...t, db: t.db as Database, app, mfa, queryLog, roleIds, totpSecrets, createUser, createEmptyRole, request, login, as, setActive };
}

export type Harness = Awaited<ReturnType<typeof setup>>;
