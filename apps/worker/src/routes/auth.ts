import { loginEvents, roles, sessions, users } from '@dj/db';
import {
  DUMMY_PASSWORD_HASH,
  changePasswordSchema,
  hashPassword,
  loginSchema,
  needsRehash,
  randomToken,
  sha256Hex,
  updateProfileSchema,
  verifyPassword,
  decryptSecret,
  encryptSecret,
  generateTotpSecret,
  mfaCodeSchema,
  mfaVerifySchema,
  otpauthUri,
  verifyTotp,
} from '@dj/shared';
import { and, count, desc, eq, gt, isNull, ne } from 'drizzle-orm';
import type { Context, Hono } from 'hono';
import { deleteCookie, setCookie } from 'hono/cookie';
import type { AppEnv } from '../env';
import { audit } from '../lib/audit';
import { ApiError, notFound, parseJson, uuidParam } from '../lib/errors';
import { AUTHENTICATED, PUBLIC, route } from '../lib/registry';
import { getSettings } from '../lib/settings';
import { isPrivilegedTier, signMfaChallenge, verifyMfaChallenge } from '../lib/mfa';
import { mfaEnrollmentRequired, sessionCookieName } from '../middleware/auth';

/** Max failed attempts per IP in the window before rate limiting (any account). */
const IP_FAILURE_LIMIT = 30;
const IP_WINDOW_MS = 15 * 60_000;

function isHttps(c: Context) {
  return new URL(c.req.url).protocol === 'https:';
}

export function sessionDto(s: typeof sessions.$inferSelect, currentId?: string) {
  return {
    id: s.id,
    createdAt: s.createdAt,
    lastSeenAt: s.lastSeenAt,
    expiresAt: s.expiresAt,
    ip: s.ip,
    userAgent: s.userAgent,
    revokedAt: s.revokedAt,
    revokeReason: s.revokeReason,
    current: s.id === currentId,
  };
}

async function startSession(c: Context<AppEnv>, row: { user: typeof users.$inferSelect }, emailAttempted: string, rehashWith: string | null) {
  const db = c.get('db');
  const ip = c.get('ip');
  const userAgent = c.get('userAgent');
  const settings = await getSettings(db);
  const now = new Date();
    const token = randomToken(32);
    const absoluteMs = settings['security.session_absolute_hours'] * 3_600_000;
    const expiresAt = new Date(now.getTime() + absoluteMs);
    const idleExpiresAt = new Date(Math.min(expiresAt.getTime(), now.getTime() + settings['security.session_idle_minutes'] * 60_000));
    await db.transaction(async (tx) => {
      await tx.insert(sessions).values({ userId: row.user.id, tokenHash: await sha256Hex(token), expiresAt, idleExpiresAt, ip, userAgent });
      await tx
        .update(users)
        .set({
          lastLoginAt: now,
          failedLoginCount: 0,
          lockedUntil: null,
          ...(rehashWith && needsRehash(row.user.passwordHash) ? { passwordHash: await hashPassword(rehashWith) } : {}),
        })
        .where(eq(users.id, row.user.id));
      await tx.insert(loginEvents).values({ userId: row.user.id, emailAttempted, success: true, ip, userAgent });
    });

    setCookie(c, sessionCookieName(c), token, {
      httpOnly: true,
      secure: isHttps(c),
      sameSite: 'Strict',
      path: '/',
      maxAge: Math.floor(absoluteMs / 1000),
    });
    return c.json({ ok: true, mustChangePassword: row.user.mustChangePassword });
}

export function registerAuthRoutes(app: Hono<AppEnv>) {
  route(app, 'POST', '/api/auth/login', PUBLIC, async (c) => {
    const db = c.get('db');
    const input = await parseJson(c, loginSchema);
    const ip = c.get('ip');
    const userAgent = c.get('userAgent');
    const settings = await getSettings(db);
    const now = new Date();

    if (ip) {
      const [{ n }] = (await db
        .select({ n: count() })
        .from(loginEvents)
        .where(and(eq(loginEvents.ip, ip), eq(loginEvents.success, false), gt(loginEvents.createdAt, new Date(now.getTime() - IP_WINDOW_MS))))) as [{ n: number }];
      if (n >= IP_FAILURE_LIMIT) throw new ApiError(429, 'RATE_LIMITED');
    }

    const [row] = await db
      .select({ user: users, role: roles })
      .from(users)
      .innerJoin(roles, eq(roles.id, users.roleId))
      .where(and(eq(users.email, input.email), isNull(users.deletedAt)));

    // Always run the hash (dummy for unknown e-mails) so response time does not reveal whether an account exists.
    const passwordOk = await verifyPassword(input.password, row?.user.passwordHash ?? DUMMY_PASSWORD_HASH);

    const fail = async (reason: string, code: 'INVALID_CREDENTIALS' | 'ACCOUNT_LOCKED' | 'ACCOUNT_DISABLED', status: 401 | 403 | 423) => {
      await db.insert(loginEvents).values({ userId: row?.user.id ?? null, emailAttempted: input.email, success: false, failureReason: reason, ip, userAgent });
      throw new ApiError(status, code);
    };

    if (!row) return fail('unknown_email', 'INVALID_CREDENTIALS', 401);
    if (row.user.lockedUntil && row.user.lockedUntil > now) return fail('locked', 'ACCOUNT_LOCKED', 423);
    if (!passwordOk) {
      const failures = row.user.failedLoginCount + 1;
      const max = settings['security.login_max_failures'];
      const lock = failures >= max;
      await db
        .update(users)
        .set({
          failedLoginCount: lock ? 0 : failures,
          lockedUntil: lock ? new Date(now.getTime() + settings['security.login_lockout_minutes'] * 60_000) : row.user.lockedUntil,
        })
        .where(eq(users.id, row.user.id));
      return fail(lock ? 'bad_password_locked' : 'bad_password', 'INVALID_CREDENTIALS', 401);
    }
    if (!row.user.isActive) return fail('inactive', 'ACCOUNT_DISABLED', 403);
    // DJ-AUDIT-0015: production without the MFA secret → Owner/Manager accounts are refused (fail closed).
    if (c.get('mfaFailClosed') && isPrivilegedTier(row.role.tier)) {
      await db.insert(loginEvents).values({ userId: row.user.id, emailAttempted: input.email, success: false, failureReason: 'mfa_not_configured', ip, userAgent });
      throw new ApiError(503, 'MFA_NOT_CONFIGURED');
    }

    if (row.user.mfaEnabled) {
      // Two-step verification: no session until the TOTP code is verified.
      const key = c.get('mfaKey');
      if (!key) throw new ApiError(503, 'MFA_NOT_CONFIGURED');
      if (needsRehash(row.user.passwordHash)) await db.update(users).set({ passwordHash: await hashPassword(input.password) }).where(eq(users.id, row.user.id));
      return c.json({ ok: false, mfaRequired: true, mfaToken: await signMfaChallenge(key, row.user.id) });
    }
    return startSession(c, row, input.email, input.password);
  });

  // ───────────── Two-step verification (TOTP) ─────────────
  route(app, 'POST', '/api/auth/mfa/verify', PUBLIC, async (c) => {
    const key = c.get('mfaKey');
    if (!key) throw new ApiError(503, 'MFA_NOT_CONFIGURED');
    const db = c.get('db');
    const ip = c.get('ip');
    const input = await parseJson(c, mfaVerifySchema);
    const now = new Date();
    if (ip) {
      const [{ n }] = (await db.select({ n: count() }).from(loginEvents).where(and(eq(loginEvents.ip, ip), eq(loginEvents.success, false), gt(loginEvents.createdAt, new Date(now.getTime() - IP_WINDOW_MS))))) as [{ n: number }];
      if (n >= IP_FAILURE_LIMIT) throw new ApiError(429, 'RATE_LIMITED');
    }
    const userId = await verifyMfaChallenge(key, input.mfaToken);
    const [row] = await db.select({ user: users }).from(users).where(and(eq(users.id, userId), isNull(users.deletedAt)));
    if (!row || !row.user.isActive || !row.user.mfaEnabled || !row.user.mfaSecretEncrypted) throw new ApiError(401, 'MFA_CODE_INVALID');
    if (row.user.lockedUntil && row.user.lockedUntil > now) throw new ApiError(423, 'ACCOUNT_LOCKED');
    const ok = await verifyTotp(await decryptSecret(key, row.user.mfaSecretEncrypted), input.code);
    if (!ok) {
      // Wrong codes count toward the same account lockout as wrong passwords.
      const settings = await getSettings(db);
      const failures = row.user.failedLoginCount + 1;
      const lock = failures >= settings['security.login_max_failures'];
      await db.update(users).set({ failedLoginCount: lock ? 0 : failures, lockedUntil: lock ? new Date(now.getTime() + settings['security.login_lockout_minutes'] * 60_000) : row.user.lockedUntil }).where(eq(users.id, row.user.id));
      await db.insert(loginEvents).values({ userId: row.user.id, emailAttempted: row.user.email, success: false, failureReason: lock ? 'bad_mfa_code_locked' : 'bad_mfa_code', ip, userAgent: c.get('userAgent') });
      throw new ApiError(401, 'MFA_CODE_INVALID');
    }
    return startSession(c, row, row.user.email, null);
  });
  route(app, 'POST', '/api/auth/mfa/setup', { kind: 'authenticated', allowWhilePasswordChangeRequired: true }, async (c) => {
    const key = c.get('mfaKey');
    if (!key) throw new ApiError(503, 'MFA_NOT_CONFIGURED');
    const auth = c.get('auth');
    if (auth.user.mfaEnabled) throw new ApiError(409, 'MFA_ALREADY_ENABLED');
    const secret = generateTotpSecret();
    await c.get('db').update(users).set({ mfaSecretEncrypted: await encryptSecret(key, secret) }).where(eq(users.id, auth.user.id));
    // Shown once to the user (QR / manual entry); stored only encrypted.
    return c.json({ secret, otpauthUri: otpauthUri(secret, auth.user.email) });
  });
  route(app, 'POST', '/api/auth/mfa/enable', { kind: 'authenticated', allowWhilePasswordChangeRequired: true }, async (c) => {
    const key = c.get('mfaKey');
    if (!key) throw new ApiError(503, 'MFA_NOT_CONFIGURED');
    const auth = c.get('auth');
    const { code } = await parseJson(c, mfaCodeSchema);
    const [u] = await c.get('db').select().from(users).where(eq(users.id, auth.user.id));
    if (!u?.mfaSecretEncrypted || u.mfaEnabled) throw new ApiError(409, u?.mfaEnabled ? 'MFA_ALREADY_ENABLED' : 'MFA_CODE_INVALID');
    if (!(await verifyTotp(await decryptSecret(key, u.mfaSecretEncrypted), code))) throw new ApiError(400, 'MFA_CODE_INVALID');
    await c.get('db').update(users).set({ mfaEnabled: true }).where(eq(users.id, auth.user.id));
    await audit(c, { action: 'user.mfa_enabled', entityType: 'user', entityId: auth.user.id });
    return c.json({ ok: true });
  });
  route(app, 'POST', '/api/auth/mfa/disable', AUTHENTICATED, async (c) => {
    const key = c.get('mfaKey');
    if (!key) throw new ApiError(503, 'MFA_NOT_CONFIGURED');
    const auth = c.get('auth');
    const { code } = await parseJson(c, mfaCodeSchema);
    if (isPrivilegedTier(auth.user.tier) && (await getSettings(c.get('db')))['security.mfa_required_for_managers']) throw new ApiError(409, 'MFA_REQUIRED_FOR_ROLE');
    const [u] = await c.get('db').select().from(users).where(eq(users.id, auth.user.id));
    if (!u?.mfaEnabled || !u.mfaSecretEncrypted || !(await verifyTotp(await decryptSecret(key, u.mfaSecretEncrypted), code))) throw new ApiError(400, 'MFA_CODE_INVALID');
    await c.get('db').update(users).set({ mfaEnabled: false, mfaSecretEncrypted: null }).where(eq(users.id, auth.user.id));
    await audit(c, { action: 'user.mfa_disabled', entityType: 'user', entityId: auth.user.id });
    return c.json({ ok: true });
  });

  route(app, 'POST', '/api/auth/logout', { kind: 'authenticated', allowWhilePasswordChangeRequired: true }, async (c) => {
    const auth = c.get('auth');
    await c.get('db').update(sessions).set({ revokedAt: new Date(), revokedBy: auth.user.id, revokeReason: 'logout' }).where(eq(sessions.id, auth.sessionId));
    deleteCookie(c, sessionCookieName(c), { path: '/', secure: isHttps(c) });
    return c.json({ ok: true });
  });

  route(app, 'GET', '/api/auth/me', { kind: 'authenticated', allowWhilePasswordChangeRequired: true }, async (c) => {
    const auth = c.get('auth');
    const settings = await getSettings(c.get('db'));
    return c.json({
      user: auth.user,
      mfa: { enabled: auth.user.mfaEnabled, available: !!c.get('mfaKey'), enrollmentRequired: !!c.get('mfaKey') && (await mfaEnrollmentRequired(c.get('db'), auth.user)) },
      permissions: [...auth.actor.permissions].sort(),
      settings: {
        companyNameAr: settings['company.name_ar'],
        companyNameEn: settings['company.name_en'],
        defaultLocale: settings['localization.default_locale'],
        latinDigits: settings['localization.latin_digits'],
        timezone: settings['localization.timezone'],
        currency: settings['localization.currency'],
        currencyDecimals: settings['localization.currency_decimals'],
      },
    });
  });

  route(app, 'PATCH', '/api/auth/me', AUTHENTICATED, async (c) => {
    const auth = c.get('auth');
    const input = await parseJson(c, updateProfileSchema);
    const before = { fullName: auth.user.fullName, locale: auth.user.locale };
    await c.get('db').update(users).set(input).where(eq(users.id, auth.user.id));
    await audit(c, { action: 'user.profile_updated', entityType: 'user', entityId: auth.user.id, before, after: { ...before, ...input } });
    return c.json({ ok: true });
  });

  route(app, 'POST', '/api/auth/change-password', { kind: 'authenticated', allowWhilePasswordChangeRequired: true }, async (c) => {
    const db = c.get('db');
    const auth = c.get('auth');
    const input = await parseJson(c, changePasswordSchema);
    const [u] = await db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, auth.user.id));
    if (!u || !(await verifyPassword(input.currentPassword, u.passwordHash))) throw new ApiError(400, 'CURRENT_PASSWORD_INCORRECT');
    if (input.currentPassword === input.newPassword) throw new ApiError(400, 'PASSWORD_REUSE');
    const passwordHash = await hashPassword(input.newPassword);
    await db.transaction(async (tx) => {
      await tx.update(users).set({ passwordHash, mustChangePassword: false, passwordChangedAt: new Date() }).where(eq(users.id, auth.user.id));
      // Sign out every OTHER session (e.g. a stolen session cannot survive a password change).
      await tx
        .update(sessions)
        .set({ revokedAt: new Date(), revokedBy: auth.user.id, revokeReason: 'password_changed' })
        .where(and(eq(sessions.userId, auth.user.id), ne(sessions.id, auth.sessionId), isNull(sessions.revokedAt)));
      await audit(c, { action: 'auth.password_changed', entityType: 'user', entityId: auth.user.id }, tx);
    });
    return c.json({ ok: true });
  });

  route(app, 'GET', '/api/auth/sessions', AUTHENTICATED, async (c) => {
    const auth = c.get('auth');
    const rows = await c
      .get('db')
      .select()
      .from(sessions)
      .where(and(eq(sessions.userId, auth.user.id), isNull(sessions.revokedAt), gt(sessions.expiresAt, new Date())))
      .orderBy(desc(sessions.lastSeenAt));
    return c.json({ items: rows.map((s) => sessionDto(s, auth.sessionId)) });
  });

  route(app, 'POST', '/api/auth/sessions/:id/revoke', AUTHENTICATED, async (c) => {
    const auth = c.get('auth');
    const id = uuidParam(c, 'id');
    const res = await c
      .get('db')
      .update(sessions)
      .set({ revokedAt: new Date(), revokedBy: auth.user.id, revokeReason: 'revoked_by_user' })
      .where(and(eq(sessions.id, id), eq(sessions.userId, auth.user.id), isNull(sessions.revokedAt)))
      .returning({ id: sessions.id });
    if (!res.length) throw notFound();
    await audit(c, { action: 'session.revoked_own', entityType: 'session', entityId: id });
    return c.json({ ok: true });
  });

  route(app, 'GET', '/api/auth/login-history', AUTHENTICATED, async (c) => {
    const auth = c.get('auth');
    const rows = await c
      .get('db')
      .select({ id: loginEvents.id, success: loginEvents.success, failureReason: loginEvents.failureReason, ip: loginEvents.ip, userAgent: loginEvents.userAgent, createdAt: loginEvents.createdAt })
      .from(loginEvents)
      .where(eq(loginEvents.userId, auth.user.id))
      .orderBy(desc(loginEvents.createdAt))
      .limit(20);
    return c.json({ items: rows });
  });
}
