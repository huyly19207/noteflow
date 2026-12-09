import 'dotenv/config';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import type { Request, Response, NextFunction } from 'express';

const IS_PROD = process.env.NODE_ENV === 'production';

function resolveSecret(envName: string, devFallback: string): string {
  const value = process.env[envName]?.trim();
  if (value && value.length >= 16) return value;
  if (IS_PROD) {
    throw new Error(`Missing required environment variable ${envName} in production.`);
  }
  return devFallback;
}

const ACCESS_SECRET = resolveSecret(
  'JWT_ACCESS_SECRET',
  'noteflow_dev_access_secret_9a8f2c71e3b44d9081c6f2a57d3e1b48'
);
const REFRESH_SECRET = resolveSecret(
  'JWT_REFRESH_SECRET',
  'noteflow_dev_refresh_secret_4e1b8d30f5a742c693e8b1d4a7c2f905'
);
const UPLOAD_SECRET = resolveSecret(
  'UPLOAD_SIGNING_SECRET',
  'noteflow_dev_upload_secret_7c3e9a12b6d84f5082e4c9a1d5b7f306'
);
const APP_ENC_KEY = crypto
  .createHash('sha256')
  .update(resolveSecret('APP_ENCRYPTION_KEY', ACCESS_SECRET))
  .digest();

/**
 * Encrypts sensitive server-side secrets (such as TOTP 2FA secrets) at rest using AES-256-GCM.
 */
export function encryptAppSecret(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', APP_ENC_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptAppSecret(stored: string): string {
  if (!stored.startsWith('enc:v1:')) {
    // Backward compatibility with legacy plaintext secret
    return stored;
  }
  const parts = stored.split(':');
  if (parts.length !== 5) throw new Error('Malformed encrypted secret');
  const iv = Buffer.from(parts[2], 'hex');
  const tag = Buffer.from(parts[3], 'hex');
  const ciphertext = Buffer.from(parts[4], 'hex');
  const decipher = crypto.createDecipheriv('aes-256-gcm', APP_ENC_KEY, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

export interface AccessTokenPayload {
  sub: string;
  email: string;
  type: 'access';
}

export interface RefreshTokenPayload {
  sub: string;
  jti: string;
  familyId: string;
  type: 'refresh';
}

const SCRYPT_OPTIONS = { N: 16384, r: 8, p: 1 } as const;

function scryptAsync(password: string, salt: string, keylen = 64): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, keylen, SCRYPT_OPTIONS, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey);
    });
  });
}

/**
 * Synchronous scrypt strictly for static dev seed initialization (never use in request handlers).
 */
export function hashPasswordSync(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64, SCRYPT_OPTIONS).toString('hex');
  return `${salt}:${derived}`;
}

/**
 * Precomputed dummy hash evaluated when an email does not exist on login,
 * ensuring constant-work timing to prevent account enumeration timing attacks.
 */
export const DUMMY_PASSWORD_HASH = hashPasswordSync('noteflow_dummy_timing_guard_secret_!@#');

/**
 * Hashes password asynchronously on libuv worker threads using crypto.scrypt (non-blocking Event Loop).
 */
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = (await scryptAsync(password, salt, 64)).toString('hex');
  return `${salt}:${derived}`;
}

/**
 * Verifies a password asynchronously in constant time to prevent timing attacks & Event-Loop DoS.
 */
export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const derived = await scryptAsync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export function signAccessToken(userId: string, email: string): string {
  return jwt.sign({ sub: userId, email, type: 'access' } satisfies AccessTokenPayload, ACCESS_SECRET, {
    algorithm: 'HS256',
    expiresIn: '15m',
  });
}

export function signRefreshToken(
  userId: string,
  familyId: string
): { token: string; jti: string; expiresAt: string } {
  const jti = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + 7 * 86400_000).toISOString();
  const token = jwt.sign(
    { sub: userId, jti, familyId, type: 'refresh' } satisfies RefreshTokenPayload,
    REFRESH_SECRET,
    { algorithm: 'HS256', expiresIn: '7d' }
  );
  return { token, jti, expiresAt };
}

export function verifyAccessToken(token: string): AccessTokenPayload | null {
  try {
    const payload = jwt.verify(token, ACCESS_SECRET, {
      algorithms: ['HS256'],
    }) as AccessTokenPayload;
    return payload.type === 'access' ? payload : null;
  } catch {
    return null;
  }
}

export function verifyRefreshToken(token: string): RefreshTokenPayload | null {
  try {
    const payload = jwt.verify(token, REFRESH_SECRET, {
      algorithms: ['HS256'],
    }) as RefreshTokenPayload;
    return payload.type === 'refresh' ? payload : null;
  } catch {
    return null;
  }
}

/**
 * Generates an HMAC-signed upload token for presigned attachment uploads (10 min expiry).
 */
export function signAttachmentUploadToken(attachmentId: string, expUnixMs: number): string {
  return crypto
    .createHmac('sha256', UPLOAD_SECRET)
    .update(`${attachmentId}:${expUnixMs}`)
    .digest('hex');
}

export function verifyAttachmentUploadToken(
  attachmentId: string,
  expUnixMs: number,
  signature: string
): boolean {
  if (!Number.isFinite(expUnixMs) || Date.now() > expUnixMs) return false;
  const expected = signAttachmentUploadToken(attachmentId, expUnixMs);
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(signature, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Generates an HMAC-signed download token for persistent attachment/image rendering across page reloads.
 */
export function signAttachmentDownloadToken(attachmentId: string, expUnixMs: number): string {
  return crypto
    .createHmac('sha256', UPLOAD_SECRET)
    .update(`dl:${attachmentId}:${expUnixMs}`)
    .digest('hex');
}

export function verifyAttachmentDownloadToken(
  attachmentId: string,
  expUnixMs: number,
  signature: string
): boolean {
  if (!Number.isFinite(expUnixMs) || Date.now() > expUnixMs) return false;
  const expected = signAttachmentDownloadToken(attachmentId, expUnixMs);
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(signature, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export interface WsTicketPayload {
  userId: string;
  email: string;
  noteId: string;
  canWrite: boolean;
  expiresAt: number;
}

/**
 * Bounded, single-use WebSocket handshake ticket store (30s TTL).
 * Eliminates passing long-lived JWT Access Tokens in WebSocket URL query strings.
 */
export class WsTicketStore {
  private readonly tickets = new Map<string, WsTicketPayload>();
  private readonly maxEntries = 10_000;

  issue(payload: Omit<WsTicketPayload, 'expiresAt'>, ttlMs = 30_000): { ticket: string; expiresAt: string } {
    this.sweep();
    if (this.tickets.size >= this.maxEntries) {
      const oldestKey = this.tickets.keys().next().value;
      if (oldestKey) this.tickets.delete(oldestKey);
    }
    const ticket = `wst_${crypto.randomBytes(24).toString('hex')}`;
    const expiresAt = Date.now() + ttlMs;
    this.tickets.set(ticket, { ...payload, expiresAt });
    return { ticket, expiresAt: new Date(expiresAt).toISOString() };
  }

  consume(ticket: string, noteId: string): WsTicketPayload | null {
    const rec = this.tickets.get(ticket);
    if (!rec) return null;
    this.tickets.delete(ticket); // Strict single-use!
    if (Date.now() > rec.expiresAt || rec.noteId !== noteId) {
      return null;
    }
    return rec;
  }

  private sweep(): void {
    const now = Date.now();
    for (const [key, val] of this.tickets.entries()) {
      if (now > val.expiresAt) this.tickets.delete(key);
    }
  }
}

/**
 * Strict MIME allowlist blocking active XSS file types (SVG, HTML, JS).
 */
const ALLOWED_ATTACHMENT_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'application/pdf',
  'text/plain',
  'text/markdown',
  'audio/mpeg',
  'audio/wav',
  'audio/ogg',
  'video/mp4',
  'video/webm',
]);

export function isAllowedAttachmentMimeType(mimeType: string): boolean {
  return ALLOWED_ATTACHMENT_MIME_TYPES.has(mimeType.trim().toLowerCase());
}

/**
 * Sanitizes filename to prevent path traversal or header injection.
 */
export function sanitizeFileName(raw: string): string {
  const base = raw.replace(/[\\/\0<>:"|?*]+/g, '_').trim();
  return (base || 'attachment.bin').slice(0, 120);
}

export const REFRESH_COOKIE_NAME = 'noteflow_rt';

/**
 * Parses Cookie header into a key-value map.
 */
export function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.cookie;
  if (!header) return {};
  const result: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) result[key] = decodeURIComponent(val);
  }
  return result;
}

function resolveCookieSameSite(): 'Strict' | 'Lax' | 'None' {
  const raw = process.env.COOKIE_SAMESITE?.trim().toLowerCase();
  if (raw === 'none') return 'None';
  if (raw === 'lax') return 'Lax';
  return 'Strict';
}

/**
 * Sets an HttpOnly Refresh Token cookie (invisible to JS/XSS).
 * Defaults to SameSite=Strict (works natively with Vercel /api/v1 same-origin proxy).
 */
export function setRefreshTokenCookie(res: Response, refreshToken: string): void {
  const sameSite = resolveCookieSameSite();
  const parts = [
    `${REFRESH_COOKIE_NAME}=${encodeURIComponent(refreshToken)}`,
    'HttpOnly',
    `SameSite=${sameSite}`,
    'Path=/api/v1/auth',
    `Max-Age=${7 * 86400}`,
  ];
  if (IS_PROD || sameSite === 'None') parts.push('Secure');
  res.append('Set-Cookie', parts.join('; '));
}

export function clearRefreshTokenCookie(res: Response): void {
  const sameSite = resolveCookieSameSite();
  const parts = [
    `${REFRESH_COOKIE_NAME}=`,
    'HttpOnly',
    `SameSite=${sameSite}`,
    'Path=/api/v1/auth',
    'Max-Age=0',
  ];
  if (IS_PROD || sameSite === 'None') parts.push('Secure');
  res.append('Set-Cookie', parts.join('; '));
}

/**
 * Inspects actual binary Magic Bytes of an uploaded file to verify it matches the declared MIME type.
 * Prevents extension/Content-Type spoofing (e.g. HTML/SVG/EXE disguised as image/png).
 */
export function verifyAttachmentMagicBytes(buf: Buffer, declaredMime: string): boolean {
  const mime = declaredMime.trim().toLowerCase();
  if (buf.length < 4) return false;

  if (mime === 'image/png') {
    return (
      buf.length >= 8 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    );
  }
  if (mime === 'image/jpeg') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mime === 'image/gif') {
    const sig = buf.subarray(0, 6).toString('ascii');
    return sig === 'GIF87a' || sig === 'GIF89a';
  }
  if (mime === 'image/webp') {
    return (
      buf.length >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  if (mime === 'application/pdf') {
    return buf.subarray(0, 5).toString('ascii') === '%PDF-';
  }
  if (mime === 'audio/mpeg') {
    return (
      buf.subarray(0, 3).toString('ascii') === 'ID3' ||
      (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)
    );
  }
  if (mime === 'audio/wav') {
    return (
      buf.length >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WAVE'
    );
  }
  if (mime === 'audio/ogg') {
    return buf.subarray(0, 4).toString('ascii') === 'OggS';
  }
  if (mime === 'video/mp4') {
    return buf.length >= 8 && buf.subarray(4, 8).toString('ascii') === 'ftyp';
  }
  if (mime === 'video/webm') {
    return buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
  }
  if (mime === 'text/plain' || mime === 'text/markdown') {
    // Reject binary null bytes and active HTML/SVG script payloads disguised as text
    if (buf.includes(0x00)) return false;
    const sample = buf.subarray(0, 512).toString('utf8').toLowerCase();
    if (/<script[\s>]|<!doctype\s+html|<html[\s>]|<svg[\s>]/i.test(sample)) {
      return false;
    }
    return true;
  }
  return false;
}

/**
 * Per-email login brute-force protection with exponential backoff lockout.
 * Defends against distributed credential stuffing across rotating IPs.
 */
export class LoginBruteForceGuard {
  private readonly records = new Map<string, { failures: number; lockedUntil: number }>();
  private readonly maxFailures: number;
  private readonly baseLockMs: number;

  constructor(maxFailures = 5, baseLockMs = 30_000) {
    this.maxFailures = maxFailures;
    this.baseLockMs = baseLockMs;
  }

  checkLocked(email: string): { locked: boolean; retryAfterSec: number } {
    const key = email.trim().toLowerCase();
    const rec = this.records.get(key);
    if (!rec) return { locked: false, retryAfterSec: 0 };
    const remaining = rec.lockedUntil - Date.now();
    if (remaining > 0) {
      return { locked: true, retryAfterSec: Math.ceil(remaining / 1000) };
    }
    return { locked: false, retryAfterSec: 0 };
  }

  recordFailure(email: string): { newlyLocked: boolean; failures: number } {
    const now = Date.now();
    if (this.records.size > 10_000) {
      for (const [k, v] of this.records.entries()) {
        if (v.lockedUntil > 0 && now > v.lockedUntil) this.records.delete(k);
      }
      if (this.records.size > 10_000) this.records.clear();
    }
    const key = email.trim().toLowerCase();
    const rec = this.records.get(key) ?? { failures: 0, lockedUntil: 0 };
    rec.failures += 1;
    let newlyLocked = false;
    if (rec.failures >= this.maxFailures) {
      const exponent = Math.min(4, rec.failures - this.maxFailures);
      rec.lockedUntil = now + this.baseLockMs * Math.pow(2, exponent);
      newlyLocked = true;
    }
    this.records.set(key, rec);
    return { newlyLocked, failures: rec.failures };
  }

  recordSuccess(email: string): void {
    this.records.delete(email.trim().toLowerCase());
  }
}

export interface RateLimitBackend {
  incrementRateLimit(
    bucketKey: string,
    windowMs: number
  ): Promise<{ count: number; retryAfterSec: number }>;
}

/**
 * Distributed rate limiter middleware backed by Redis (with automatic in-memory fallback).
 */
export function createDistributedRateLimiter(
  store: RateLimitBackend,
  bucketName: string,
  maxRequests: number,
  windowMs: number
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${bucketName}:${ip}`;
    void store
      .incrementRateLimit(key, windowMs)
      .then(({ count, retryAfterSec }) => {
        res.setHeader('X-RateLimit-Limit', String(maxRequests));
        res.setHeader('X-RateLimit-Remaining', String(Math.max(0, maxRequests - count)));
        if (count > maxRequests) {
          res.setHeader('Retry-After', String(retryAfterSec));
          res.status(429).json({
            error: 'Quá nhiều yêu cầu. Vui lòng thử lại sau ít phút.',
          });
          return;
        }
        next();
      })
      .catch(() => next());
  };
}

/**
 * Bounded sliding-window rate limiter per IP + route group (prevents Map memory leaks).
 */
export function createRateLimiter(maxRequests: number, windowMs: number) {
  const hits = new Map<string, number[]>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    if (hits.size > 10_000) {
      for (const [k, timestamps] of hits.entries()) {
        if (timestamps.length === 0 || now - timestamps[timestamps.length - 1] >= windowMs) {
          hits.delete(k);
        }
      }
    }
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${ip}:${req.baseUrl}`;
    const recent = (hits.get(key) ?? []).filter((ts) => now - ts < windowMs);

    if (recent.length >= maxRequests) {
      res.status(429).json({
        error: 'Quá nhiều yêu cầu. Vui lòng thử lại sau ít phút.',
      });
      return;
    }

    recent.push(now);
    hits.set(key, recent);
    next();
  };
}

/**
 * Blocks SSRF attempts targeting loopback, link-local cloud metadata, or private RFC1918 networks.
 */
export function isSafeExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '0.0.0.0' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export interface AuthenticatedRequest extends Request {
  user?: AccessTokenPayload;
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  if (!token) {
    res.status(401).json({ error: 'Yêu cầu xác thực (Missing Bearer Token)' });
    return;
  }
  const payload = verifyAccessToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Access Token không hợp lệ hoặc đã hết hạn' });
    return;
  }
  req.user = payload;
  next();
}
