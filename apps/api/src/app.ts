import crypto from 'node:crypto';
import http from 'node:http';
import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { createCompressionMiddleware } from './middleware/compression.js';
import { createApiRouter } from './routes.js';
import { createDistributedRateLimiter, parseCookies, REFRESH_COOKIE_NAME } from './security.js';
import { DistributedSecurityStore } from './services/redis-store.js';
import { attachRealtimeWebSocket, type RealtimeWsOptions } from './ws.js';
import type { StorageRepository } from './repository/types.js';

function extractOriginFromReferer(referer: string | undefined): string | null {
  if (!referer) return null;
  try {
    return new URL(referer).origin;
  } catch {
    return null;
  }
}

function isOriginAllowed(origin: string, allowedPatterns: string[]): boolean {
  for (const pattern of allowedPatterns) {
    if (pattern === origin) return true;
    if (pattern.includes('*')) {
      const escaped = pattern
        .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
        .replace(/\\\*/g, '[a-zA-Z0-9-]+');
      if (new RegExp(`^${escaped}$`).test(origin)) return true;
    }
  }
  return false;
}

export function createNoteFlowServer(
  repo: StorageRepository,
  options?: {
    allowedOrigin?: string;
    disableRateLimit?: boolean;
    disableRedis?: boolean;
    disableRequestLog?: boolean;
    securityStore?: DistributedSecurityStore;
    ws?: RealtimeWsOptions;
  }
): {
  app: express.Express;
  server: http.Server;
  securityStore: DistributedSecurityStore;
  closeRealtime: () => Promise<void>;
} {
  const rawOrigins = options?.allowedOrigin || process.env.WEB_ORIGIN || 'http://localhost:3000';
  const configuredOrigins = rawOrigins
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  const allowedOriginList = Array.from(
    new Set([
      ...configuredOrigins,
      ...(process.env.NODE_ENV === 'production' ? [] : ['http://localhost:3000', 'http://127.0.0.1:3000']),
      'tauri://localhost',
    ])
  );
  const securityStore =
    options?.securityStore ??
    new DistributedSecurityStore({ disableRedis: options?.disableRedis });
  const app = express();

  // Accurate client IP behind Nginx / Cloudflare / ALB reverse proxies
  app.set('trust proxy', Number(process.env.TRUST_PROXY || 1));

  // X-Request-Id correlation + structured request logging (zero secret/cookie/query leakage)
  app.use((req: Request, res: Response, next: NextFunction) => {
    const incoming = req.headers['x-request-id'];
    const requestId =
      typeof incoming === 'string' && /^[a-zA-Z0-9._-]{8,64}$/.test(incoming)
        ? incoming
        : crypto.randomUUID();
    req.headers['x-request-id'] = requestId;
    res.setHeader('X-Request-Id', requestId);

    const startedAt = Date.now();
    if (!options?.disableRequestLog && process.env.NODE_ENV !== 'test') {
      res.on('finish', () => {
        const entry = {
          level: res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
          requestId,
          method: req.method,
          path: req.path,
          status: res.statusCode,
          durationMs: Date.now() - startedAt,
          ip: req.ip || req.socket.remoteAddress || 'unknown',
        };
        if (process.env.LOG_FORMAT === 'json' || process.env.NODE_ENV === 'production') {
          console.log(JSON.stringify(entry));
        }
      });
    }
    next();
  });

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );

  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || isOriginAllowed(origin, allowedOriginList)) {
          callback(null, true);
          return;
        }
        callback(null, false);
      },
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id'],
      exposedHeaders: ['X-Request-Id', 'X-RateLimit-Limit', 'X-RateLimit-Remaining', 'Retry-After'],
      credentials: true,
    })
  );

  // Tightened CSRF Guard for cookie-authenticated state-changing requests (no Bearer token):
  // - Applies only when a non-empty refresh cookie is sent on cookie-authenticated endpoints
  //   (skips credential-based /auth/login & /auth/register which never authenticate via cookie)
  // - Rejects `Origin: null` (sandboxed iframe / data: / file: CSRF vector)
  // - Requires either a valid whitelisted `Origin` or a valid whitelisted `Referer` origin
  app.use((req: Request, res: Response, next: NextFunction) => {
    const isMutating = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
    const isCredentialAuthRoute =
      req.path === '/api/v1/auth/login' || req.path === '/api/v1/auth/register';
    const cookies = parseCookies(req);
    const hasRefreshCookie = Boolean(cookies[REFRESH_COOKIE_NAME]?.trim());
    const hasBearer = Boolean(req.headers.authorization?.startsWith('Bearer '));

    if (isMutating && !isCredentialAuthRoute && hasRefreshCookie && !hasBearer) {
      const origin = req.headers.origin;
      if (origin === 'null') {
        res.status(403).json({ error: 'CSRF Origin không hợp lệ (null origin)' });
        return;
      }
      if (origin) {
        if (!isOriginAllowed(origin, allowedOriginList)) {
          res.status(403).json({ error: 'CSRF Origin không hợp lệ' });
          return;
        }
      } else {
        const refererOrigin = extractOriginFromReferer(req.headers.referer);
        if (!refererOrigin || !isOriginAllowed(refererOrigin, allowedOriginList)) {
          res.status(403).json({ error: 'Thiếu hoặc sai Origin/Referer cho yêu cầu xác thực bằng Cookie' });
          return;
        }
      }
    }
    next();
  });

  app.use(createCompressionMiddleware());
  app.use(express.json({ limit: '2mb' }));

  // Global distributed API rate limiter (120 req/min/IP across all endpoints)
  if (!options?.disableRateLimit) {
    app.use('/api/v1', createDistributedRateLimiter(securityStore, 'global', 120, 60_000));
  }

  app.use(
    '/api/v1',
    createApiRouter(repo, { disableRateLimit: options?.disableRateLimit, securityStore })
  );

  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    const requestId = req.headers['x-request-id'];
    console.error(`[NoteFlow API Error] requestId=${String(requestId || '-')}`, err);
    res.status(500).json({ error: 'Lỗi hệ thống nội bộ', requestId });
  });

  const server = http.createServer(app);
  // Anti-Slowloris HTTP timeouts
  server.headersTimeout = 15_000;
  server.requestTimeout = 30_000;
  server.keepAliveTimeout = 5_000;

  const wsHandle = attachRealtimeWebSocket(server, repo, {
    ...options?.ws,
    securityStore,
  });

  return {
    app,
    server,
    securityStore,
    closeRealtime: async () => {
      await wsHandle.closeAll();
      await securityStore.close();
    },
  };
}
