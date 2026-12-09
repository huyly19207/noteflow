import zlib from 'node:zlib';
import type { NextFunction, Request, Response } from 'express';

const COMPRESSIBLE_CONTENT_TYPES = /^(application\/json|text\/(html|plain|markdown|css|javascript)|application\/javascript)/i;
const MIN_COMPRESS_BYTES = 1024;

/**
 * Zero-dependency HTTP response compression middleware (Brotli / Gzip).
 * Skips SSE streams (`text/event-stream`), binary downloads, and tiny payloads (< 1KB).
 */
export function createCompressionMiddleware() {
  return (req: Request, res: Response, next: NextFunction): void => {
    const acceptEncoding = String(req.headers['accept-encoding'] || '');
    const supportsBr = acceptEncoding.includes('br');
    const supportsGzip = acceptEncoding.includes('gzip');
    if (!supportsBr && !supportsGzip) {
      next();
      return;
    }

    const originalSend = res.send.bind(res);
    res.send = ((body?: unknown) => {
      if (res.headersSent) return originalSend(body);
      const contentType = String(res.getHeader('Content-Type') || '');
      if (
        contentType.includes('text/event-stream') ||
        res.getHeader('Content-Encoding') ||
        !COMPRESSIBLE_CONTENT_TYPES.test(contentType)
      ) {
        return originalSend(body);
      }

      const buf = Buffer.isBuffer(body)
        ? body
        : typeof body === 'string'
          ? Buffer.from(body, 'utf8')
          : null;

      if (!buf || buf.byteLength < MIN_COMPRESS_BYTES) {
        return originalSend(body);
      }

      try {
        const compressed = supportsBr
          ? zlib.brotliCompressSync(buf, {
              params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 },
            })
          : zlib.gzipSync(buf, { level: 6 });

        res.setHeader('Content-Encoding', supportsBr ? 'br' : 'gzip');
        res.setHeader('Vary', 'Accept-Encoding');
        res.removeHeader('Content-Length');
        return originalSend(compressed);
      } catch {
        return originalSend(body);
      }
    }) as Response['send'];

    next();
  };
}
