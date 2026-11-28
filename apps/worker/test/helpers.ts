import type { Database } from '@dj/db';
import { roleIdsByKey, roles, users } from '@dj/db';
import { createTestDatabase } from '@dj/db/testing';
import { hashPassword } from '@dj/shared';
import { eq } from 'drizzle-orm';
import { createApp } from '../src/app';
import { memoryStore } from '../src/lib/files';
import type { WhatsAppProvider } from '../src/lib/whatsapp';

export const PASSWORD = 'Test-password-123';
const BASE = 'http://localhost';

export async function setup(opts: { whatsapp?: WhatsAppProvider | null } = {}) {
  const t = await createTestDatabase();
  const files = { store: memoryStore(), signingKey: 'test-only-signing-key' };
  const app = createApp({ getDb: () => ({ db: t.db, close: async () => {} }), getFiles: () => files, getWhatsApp: () => opts.whatsapp ?? null });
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
  async function createUser(roleKey: string, opts: { mustChangePassword?: boolean; email?: string; roleId?: string } = {}) {
    n++;
    const email = opts.email ?? `${roleKey.replace(/_/g, '-')}-${n}@test.dipandjoy.test`;
    const [u] = await t.db
      .insert(users)
      .values({ email, fullName: `${roleKey} ${n}`, passwordHash, roleId: opts.roleId ?? roleIds[roleKey]!, mustChangePassword: opts.mustChangePassword ?? false })
      .returning();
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
    const res = await app.request(`${BASE}${path}`, { method, headers, body });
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
    const res = await request('POST', '/api/auth/login', { body: { email, password } });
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

  return { ...t, db: t.db as Database, app, roleIds, createUser, createEmptyRole, request, login, as, setActive };
}

export type Harness = Awaited<ReturnType<typeof setup>>;
