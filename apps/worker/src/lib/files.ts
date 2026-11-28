import { ApiError } from './errors';

/**
 * Sensitive document storage (Section 0.10): a separate PRIVATE bucket, never a public URL.
 * Downloads go through short-lived links signed with FILE_SIGNING_KEY, bound to the requesting user,
 * and the permission is checked again (and audited) when the link is used.
 */
export interface FileStore {
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  get(key: string): Promise<{ body: ReadableStream | Uint8Array; contentType: string } | null>;
}
export interface FilesDeps { store: FileStore; signingKey: string }

export const LINK_TTL_SECONDS = 300;

export function r2Store(bucket: R2Bucket): FileStore {
  return {
    async put(key, bytes, contentType) {
      await bucket.put(key, bytes, { httpMetadata: { contentType } });
    },
    async get(key) {
      const o = await bucket.get(key);
      return o ? { body: o.body, contentType: o.httpMetadata?.contentType ?? 'application/octet-stream' } : null;
    },
  };
}

/** In-memory store for tests and local development without a bucket. */
export function memoryStore(): FileStore {
  const m = new Map<string, { bytes: Uint8Array; contentType: string }>();
  return {
    async put(key, bytes, contentType) {
      m.set(key, { bytes, contentType });
    },
    async get(key) {
      const v = m.get(key);
      return v ? { body: v.bytes, contentType: v.contentType } : null;
    },
  };
}

const enc = new TextEncoder();
const b64url = (bytes: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function hmac(key: string, data: string) {
  const k = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(await crypto.subtle.sign('HMAC', k, enc.encode(data)));
}

export async function signLink(key: string, attachmentId: string, userId: string, now = Date.now()) {
  const exp = Math.floor(now / 1000) + LINK_TTL_SECONDS;
  const payload = `${attachmentId}.${exp}.${userId}`;
  return { token: `${payload}.${await hmac(key, payload)}`, expiresAt: new Date(exp * 1000).toISOString() };
}

export async function verifyLink(key: string, token: string, userId: string, now = Date.now()) {
  const parts = token.split('.');
  if (parts.length !== 4) throw new ApiError(404, 'NOT_FOUND');
  const [attachmentId, exp, uid, sig] = parts as [string, string, string, string];
  const expected = await hmac(key, `${attachmentId}.${exp}.${uid}`);
  // constant-time compare
  if (expected.length !== sig.length || [...expected].reduce((d, ch, i) => d | (ch.charCodeAt(0) ^ sig.charCodeAt(i)), 0) !== 0) throw new ApiError(404, 'NOT_FOUND');
  if (uid !== userId) throw new ApiError(403, 'FORBIDDEN');
  if (Number(exp) * 1000 < now) throw new ApiError(410, 'LINK_EXPIRED');
  return attachmentId;
}

export function decodeBase64(b64: string): Uint8Array {
  try {
    const bin = atob(b64.replace(/\s/g, ''));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    throw new ApiError(400, 'VALIDATION_FAILED', [{ path: 'contentBase64', code: 'invalid_base64' }]);
  }
}

/** Light magic-number check so the declared type matches the content. */
export function sniffMatches(bytes: Uint8Array, mime: string) {
  const h = (n: number) => bytes[n];
  if (mime === 'application/pdf') return h(0) === 0x25 && h(1) === 0x50 && h(2) === 0x44 && h(3) === 0x46;
  if (mime === 'image/png') return h(0) === 0x89 && h(1) === 0x50 && h(2) === 0x4e && h(3) === 0x47;
  if (mime === 'image/jpeg') return h(0) === 0xff && h(1) === 0xd8;
  if (mime === 'image/webp') return h(0) === 0x52 && h(1) === 0x49 && h(8) === 0x57 && h(9) === 0x45;
  return false;
}
