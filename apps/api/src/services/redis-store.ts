import crypto from 'node:crypto';
import { Redis } from 'ioredis';
import type { WsTicketPayload } from '../security.js';

export interface DistributedStoreOptions {
  redisUrl?: string | null;
  keyPrefix?: string;
  disableRedis?: boolean;
}

const RATE_LIMIT_LUA = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
local pttl = redis.call('PTTL', KEYS[1])
if pttl < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  pttl = tonumber(ARGV[1])
end
return {current, pttl}
`;

/**
 * Production-grade distributed security state store backed by Redis (ioredis),
 * with automatic bounded in-memory fallback when Redis is unavailable or disabled.
 *
 * Powers:
 * - Atomic fixed/sliding-window Rate Limiting (Lua INCR + PEXPIRE)
 * - Distributed Login Brute-Force Lockout (exponential backoff across cluster nodes)
 * - Atomic One-Time WebSocket Handshake Tickets (SET PX + GETDEL)
 */
export class DistributedSecurityStore {
  private redis: Redis | null = null;
  private redisReady = false;
  private readonly keyPrefix: string;

  // Bounded in-memory fallback stores
  private readonly memRateHits = new Map<string, number[]>();
  private readonly memBruteForce = new Map<string, { failures: number; lockedUntil: number }>();
  private readonly memWsTickets = new Map<string, WsTicketPayload>();
  private readonly maxMemEntries = 10_000;

  constructor(options?: DistributedStoreOptions) {
    this.keyPrefix = options?.keyPrefix ?? 'noteflow:sec:';
    const rawUrl = options?.disableRedis ? null : (options?.redisUrl ?? process.env.REDIS_URL ?? null);
    const redisUrl = rawUrl?.trim() || null;

    if (redisUrl) {
      try {
        const client = new Redis(redisUrl, {
          lazyConnect: false,
          maxRetriesPerRequest: 1,
          connectTimeout: 1500,
          enableOfflineQueue: false,
          retryStrategy(times) {
            if (times > 2) return null;
            return Math.min(times * 200, 1000);
          },
        });

        client.on('ready', () => {
          this.redisReady = true;
        });
        client.on('close', () => {
          this.redisReady = false;
        });
        client.on('end', () => {
          this.redisReady = false;
        });
        client.on('error', () => {
          this.redisReady = false;
        });

        this.redis = client;
      } catch {
        this.redis = null;
        this.redisReady = false;
      }
    }
  }

  get backend(): 'redis' | 'memory' {
    return this.redis && this.redisReady && this.redis.status === 'ready' ? 'redis' : 'memory';
  }

  private getActiveRedis(): Redis | null {
    if (this.redis && this.redisReady && this.redis.status === 'ready') {
      return this.redis;
    }
    return null;
  }

  async incrementRateLimit(
    bucketKey: string,
    windowMs: number
  ): Promise<{ count: number; retryAfterSec: number }> {
    const r = this.getActiveRedis();
    if (r) {
      try {
        const res = (await r.eval(
          RATE_LIMIT_LUA,
          1,
          `${this.keyPrefix}rl:${bucketKey}`,
          String(windowMs)
        )) as [number, number];
        const count = Number(res[0] || 1);
        const pttl = Math.max(1000, Number(res[1] || windowMs));
        return { count, retryAfterSec: Math.ceil(pttl / 1000) };
      } catch {
        // Fallback to memory on transient Redis error
      }
    }

    const now = Date.now();
    if (this.memRateHits.size > this.maxMemEntries) {
      for (const [k, timestamps] of this.memRateHits.entries()) {
        if (timestamps.length === 0 || now - timestamps[timestamps.length - 1] >= windowMs) {
          this.memRateHits.delete(k);
        }
      }
    }

    const recent = (this.memRateHits.get(bucketKey) ?? []).filter((ts) => now - ts < windowMs);
    recent.push(now);
    this.memRateHits.set(bucketKey, recent);
    const oldest = recent[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
    return { count: recent.length, retryAfterSec };
  }

  async checkBruteForceLock(email: string): Promise<{ locked: boolean; retryAfterSec: number }> {
    const key = email.trim().toLowerCase();
    const r = this.getActiveRedis();
    if (r) {
      try {
        const pttl = await r.pttl(`${this.keyPrefix}bf:lock:${key}`);
        if (pttl > 0) {
          return { locked: true, retryAfterSec: Math.ceil(pttl / 1000) };
        }
        return { locked: false, retryAfterSec: 0 };
      } catch {
        // Fallback to memory
      }
    }

    const rec = this.memBruteForce.get(key);
    if (!rec) return { locked: false, retryAfterSec: 0 };
    const remaining = rec.lockedUntil - Date.now();
    if (remaining > 0) {
      return { locked: true, retryAfterSec: Math.ceil(remaining / 1000) };
    }
    return { locked: false, retryAfterSec: 0 };
  }

  async recordBruteForceFailure(
    email: string,
    maxFailures = 5,
    baseLockMs = 30_000
  ): Promise<{ newlyLocked: boolean; failures: number }> {
    const key = email.trim().toLowerCase();
    const r = this.getActiveRedis();
    if (r) {
      try {
        const failKey = `${this.keyPrefix}bf:fail:${key}`;
        const failures = await r.incr(failKey);
        await r.pexpire(failKey, 15 * 60_000);
        let newlyLocked = false;
        if (failures >= maxFailures) {
          const exponent = Math.min(4, failures - maxFailures);
          const lockMs = baseLockMs * Math.pow(2, exponent);
          await r.set(`${this.keyPrefix}bf:lock:${key}`, '1', 'PX', lockMs);
          newlyLocked = true;
        }
        return { newlyLocked, failures };
      } catch {
        // Fallback to memory
      }
    }

    const now = Date.now();
    if (this.memBruteForce.size > this.maxMemEntries) {
      for (const [k, v] of this.memBruteForce.entries()) {
        if (v.lockedUntil > 0 && now > v.lockedUntil) this.memBruteForce.delete(k);
      }
      if (this.memBruteForce.size > this.maxMemEntries) this.memBruteForce.clear();
    }
    const rec = this.memBruteForce.get(key) ?? { failures: 0, lockedUntil: 0 };
    rec.failures += 1;
    let newlyLocked = false;
    if (rec.failures >= maxFailures) {
      const exponent = Math.min(4, rec.failures - maxFailures);
      rec.lockedUntil = now + baseLockMs * Math.pow(2, exponent);
      newlyLocked = true;
    }
    this.memBruteForce.set(key, rec);
    return { newlyLocked, failures: rec.failures };
  }

  async recordBruteForceSuccess(email: string): Promise<void> {
    const key = email.trim().toLowerCase();
    this.memBruteForce.delete(key);
    const r = this.getActiveRedis();
    if (r) {
      try {
        await r.del(`${this.keyPrefix}bf:fail:${key}`, `${this.keyPrefix}bf:lock:${key}`);
      } catch {
        // Ignore
      }
    }
  }

  async issueWsTicket(
    payload: Omit<WsTicketPayload, 'expiresAt'>,
    ttlMs = 30_000
  ): Promise<{ ticket: string; expiresAt: string }> {
    const ticket = `wst_${crypto.randomBytes(24).toString('hex')}`;
    const expiresAt = Date.now() + ttlMs;
    const record: WsTicketPayload = { ...payload, expiresAt };

    const r = this.getActiveRedis();
    if (r) {
      try {
        await r.set(`${this.keyPrefix}wst:${ticket}`, JSON.stringify(record), 'PX', ttlMs);
        return { ticket, expiresAt: new Date(expiresAt).toISOString() };
      } catch {
        // Fallback to memory
      }
    }

    const now = Date.now();
    for (const [k, val] of this.memWsTickets.entries()) {
      if (now > val.expiresAt) this.memWsTickets.delete(k);
    }
    if (this.memWsTickets.size >= this.maxMemEntries) {
      const oldestKey = this.memWsTickets.keys().next().value;
      if (oldestKey) this.memWsTickets.delete(oldestKey);
    }
    this.memWsTickets.set(ticket, record);
    return { ticket, expiresAt: new Date(expiresAt).toISOString() };
  }

  async consumeWsTicket(ticket: string, noteId: string): Promise<WsTicketPayload | null> {
    const r = this.getActiveRedis();
    if (r) {
      try {
        // Atomic GETDEL guarantees strict single-use across horizontal replicas
        const raw = await r.getdel(`${this.keyPrefix}wst:${ticket}`);
        if (raw) {
          const parsed = JSON.parse(raw) as WsTicketPayload;
          if (Date.now() > parsed.expiresAt || parsed.noteId !== noteId) {
            return null;
          }
          return parsed;
        }
      } catch {
        // Fallback to memory check
      }
    }

    const rec = this.memWsTickets.get(ticket);
    if (!rec) return null;
    this.memWsTickets.delete(ticket);
    if (Date.now() > rec.expiresAt || rec.noteId !== noteId) {
      return null;
    }
    return rec;
  }

  async close(): Promise<void> {
    if (this.redis) {
      const client = this.redis;
      this.redis = null;
      this.redisReady = false;
      try {
        await client.quit();
      } catch {
        client.disconnect();
      }
    }
  }
}
