import { ApiError } from './errors';

/** Short-lived (5 min) proof that the password step succeeded; required to submit the TOTP code. */
const TTL_SECONDS = 300;
const enc = new TextEncoder();
const b64u = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function mac(key: string, data: string) {
  const k = await crypto.subtle.importKey('raw', enc.encode(`mfa-challenge:${key}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64u(await crypto.subtle.sign('HMAC', k, enc.encode(data)));
}

export async function signMfaChallenge(key: string, userId: string, now = Date.now()) {
  const payload = `${userId}.${Math.floor(now / 1000) + TTL_SECONDS}`;
  return `${payload}.${await mac(key, payload)}`;
}

export async function verifyMfaChallenge(key: string, token: string, now = Date.now()): Promise<string> {
  const [userId, exp, sig] = token.split('.');
  if (!userId || !exp || !sig) throw new ApiError(401, 'MFA_CODE_INVALID');
  const expected = await mac(key, `${userId}.${exp}`);
  if (expected.length !== sig.length || [...expected].reduce((d, ch, i) => d | (ch.charCodeAt(0) ^ sig.charCodeAt(i)), 0) !== 0) throw new ApiError(401, 'MFA_CODE_INVALID');
  if (Number(exp) * 1000 < now) throw new ApiError(401, 'LINK_EXPIRED');
  return userId;
}

export const isPrivilegedTier = (tier: string) => tier === 'owner' || tier === 'manager';
