import { describe, expect, it } from 'vitest';
import { base32Decode, base32Encode, decryptSecret, encryptSecret, hotp, totp, verifyTotp } from '../src/crypto/totp';

describe('TOTP', () => {
  it('matches the RFC 4226 / 6238 test vectors', async () => {
    const secret = base32Encode(new TextEncoder().encode('12345678901234567890'));
    expect(await hotp(secret, 0)).toBe('755224');
    expect(await hotp(secret, 9)).toBe('520489');
    // RFC 6238 SHA-1, T = 59 s → 94287082 (8 digits) → last 6 = 287082
    expect(await totp(secret, 59_000)).toBe('287082');
  });
  it('accepts ±1 step and rejects others', async () => {
    const secret = base32Encode(crypto.getRandomValues(new Uint8Array(20)));
    const now = 1_800_000_000_000;
    expect(await verifyTotp(secret, await totp(secret, now - 30_000), now)).toBe(true);
    expect(await verifyTotp(secret, await totp(secret, now - 90_000), now)).toBe(false);
    expect(await verifyTotp(secret, 'abcdef', now)).toBe(false);
  });
  it('base32 round-trips and secrets encrypt/decrypt only with the right key', async () => {
    const bytes = crypto.getRandomValues(new Uint8Array(20));
    expect(base32Decode(base32Encode(bytes))).toEqual(bytes);
    const enc = await encryptSecret('k1', 'JBSWY3DPEHPK3PXP');
    expect(enc).not.toContain('JBSWY3DPEHPK3PXP');
    expect(await decryptSecret('k1', enc)).toBe('JBSWY3DPEHPK3PXP');
    await expect(decryptSecret('k2', enc)).rejects.toThrow();
  });
});
