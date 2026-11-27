import { describe, expect, it } from 'vitest';
import { DUMMY_PASSWORD_HASH, PBKDF2_ITERATIONS, generateTemporaryPassword, hashPassword, needsRehash, randomToken, sha256Hex, verifyPassword } from '../src';

describe('password hashing (PBKDF2-SHA256, WebCrypto)', () => {
  it('hashes with a random salt and verifies', async () => {
    const a = await hashPassword('Correct horse 42');
    const b = await hashPassword('Correct horse 42');
    expect(a).not.toBe(b);
    expect(a.startsWith(`pbkdf2-sha256$${PBKDF2_ITERATIONS}$`)).toBe(true);
    expect(await verifyPassword('Correct horse 42', a)).toBe(true);
    expect(await verifyPassword('correct horse 42', a)).toBe(false);
  });

  it('never contains the plaintext and rejects tampered/malformed hashes', async () => {
    const h = await hashPassword('SuperSecret123');
    expect(h).not.toContain('SuperSecret123');
    expect(await verifyPassword('SuperSecret123', h.replace(/.$/, h.endsWith('A') ? 'B' : 'A'))).toBe(false);
    expect(await verifyPassword('x', 'garbage')).toBe(false);
    expect(await verifyPassword('x', 'pbkdf2-sha256$999999999$AA==$AA==')).toBe(false);
  });

  it('dummy hash never verifies (used to equalize timing for unknown users)', async () => {
    expect(await verifyPassword('', DUMMY_PASSWORD_HASH)).toBe(false);
    expect(await verifyPassword('password123', DUMMY_PASSWORD_HASH)).toBe(false);
  });

  it('detects hashes needing an upgrade', async () => {
    expect(needsRehash(await hashPassword('abcdefgh12'))).toBe(false);
    expect(needsRehash('pbkdf2-sha256$50000$AA==$AA==')).toBe(true);
  });
});

describe('tokens', () => {
  it('random tokens are URL-safe and unique', () => {
    const t = randomToken();
    expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(new Set(Array.from({ length: 200 }, () => randomToken())).size).toBe(200);
  });

  it('sha256Hex is deterministic', async () => {
    expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('temporary passwords contain letters and digits and avoid ambiguous characters', () => {
    for (let i = 0; i < 100; i++) {
      const p = generateTemporaryPassword();
      expect(p).toHaveLength(14);
      expect(p).toMatch(/\d/);
      expect(p).toMatch(/[A-Za-z]/);
      expect(p).not.toMatch(/[0O1lI]/);
    }
  });
});
