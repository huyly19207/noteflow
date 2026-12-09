import crypto from 'node:crypto';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function base32Decode(input: string): Buffer {
  const clean = input.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of clean) {
    const idx = BASE32_ALPHABET.indexOf(char);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/**
 * Generates a cryptographically strong 20-byte Base32 TOTP secret (RFC 6238).
 */
export function generateTotpSecret(): string {
  return base32Encode(crypto.randomBytes(20));
}

/**
 * Builds an otpauth:// URI compatible with Google Authenticator, Microsoft Authenticator, and 1Password.
 */
export function buildOtpAuthUri(email: string, secret: string, issuer = 'NoteFlow'): string {
  const label = encodeURIComponent(`${issuer}:${email}`);
  const iss = encodeURIComponent(issuer);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${iss}&algorithm=SHA1&digits=6&period=30`;
}

/**
 * Computes a 6-digit RFC 6238 TOTP code for a given Base32 secret and timestamp.
 */
export function generateTotpCode(secret: string, timestampMs = Date.now(), periodSec = 30): string {
  const key = base32Decode(secret);
  const counter = Math.floor(timestampMs / 1000 / periodSec);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  counterBuf.writeUInt32BE(counter >>> 0, 4);

  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);

  return String(binary % 1_000_000).padStart(6, '0');
}

/**
 * Verifies a 6-digit TOTP code allowing ±1 time window (30s drift tolerance) using constant-time compare,
 * and rejects replay of codes from the same or older 30-second time step (RFC 6238 §5.2).
 */
export function verifyTotpCodeWithStep(
  secret: string,
  code: string,
  lastUsedStep: number | null = null,
  timestampMs = Date.now(),
  periodSec = 30
): { valid: boolean; step: number | null } {
  const normalized = code.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(normalized)) return { valid: false, step: null };

  const provided = Buffer.from(normalized, 'utf8');
  for (const offset of [-1, 0, 1]) {
    const candidateMs = timestampMs + offset * periodSec * 1000;
    const step = Math.floor(candidateMs / 1000 / periodSec);
    const candidate = Buffer.from(generateTotpCode(secret, candidateMs, periodSec), 'utf8');
    if (candidate.length === provided.length && crypto.timingSafeEqual(candidate, provided)) {
      if (lastUsedStep !== null && step <= lastUsedStep) {
        return { valid: false, step: null };
      }
      return { valid: true, step };
    }
  }
  return { valid: false, step: null };
}

export function verifyTotpCode(secret: string, code: string, timestampMs = Date.now()): boolean {
  return verifyTotpCodeWithStep(secret, code, null, timestampMs).valid;
}

/**
 * Generates high-entropy one-time 2FA recovery codes (40-bit Base32 formatted as XXXX-XXXX).
 */
export function generateBackupCodes(count = 10): string[] {
  const codes: string[] = [];
  for (let i = 0; i < count; i++) {
    const raw = base32Encode(crypto.randomBytes(5)).slice(0, 8);
    codes.push(`${raw.slice(0, 4)}-${raw.slice(4, 8)}`);
  }
  return codes;
}

export function hashBackupCode(code: string): string {
  const normalized = code.toUpperCase().replace(/[^A-Z2-7]/g, '');
  return crypto
    .createHash('sha256')
    .update(`noteflow:2fa-backup:v1:${normalized}`)
    .digest('hex');
}

/**
 * Checks a provided recovery code against stored SHA-256 hashes in constant time
 * and consumes it (one-time use) on match.
 */
export function consumeBackupCode(
  providedCode: string,
  storedHashes: string[]
): { matched: boolean; remainingHashes: string[] } {
  const normalized = providedCode.toUpperCase().replace(/[^A-Z2-7]/g, '');
  if (normalized.length !== 8 || storedHashes.length === 0) {
    return { matched: false, remainingHashes: storedHashes };
  }
  const providedBuf = Buffer.from(hashBackupCode(normalized), 'hex');
  let matchedIndex = -1;
  for (let i = 0; i < storedHashes.length; i++) {
    const candidateBuf = Buffer.from(storedHashes[i], 'hex');
    if (candidateBuf.length === providedBuf.length && crypto.timingSafeEqual(candidateBuf, providedBuf)) {
      matchedIndex = i;
    }
  }
  if (matchedIndex === -1) {
    return { matched: false, remainingHashes: storedHashes };
  }
  const remainingHashes = storedHashes.filter((_, idx) => idx !== matchedIndex);
  return { matched: true, remainingHashes };
}
