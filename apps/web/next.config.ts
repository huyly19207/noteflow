import type { NextConfig } from 'next';

const isTauriExport = process.env.TAURI_EXPORT === 'true';
const apiProxyTarget = process.env.API_PROXY_TARGET?.trim().replace(/\/+$/, '') || '';

function toOrigin(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    return new URL(raw.trim()).origin;
  } catch {
    return null;
  }
}

const dynamicConnectOrigins = Array.from(
  new Set(
    [
      'http://localhost:4000',
      'ws://localhost:4000',
      'http://127.0.0.1:4000',
      'ws://127.0.0.1:4000',
      'https://api.noteflow.app',
      'wss://api.noteflow.app',
      toOrigin(apiProxyTarget),
      toOrigin(process.env.NEXT_PUBLIC_API_URL),
      toOrigin(process.env.NEXT_PUBLIC_WS_URL),
    ].filter((v): v is string => Boolean(v))
  )
);

const SECURITY_HEADERS = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
  {
    key: 'Content-Security-Policy',
    value: [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' https: data: blob:",
      "font-src 'self' data:",
      `connect-src 'self' ${dynamicConnectOrigins.join(' ')}`,
      "object-src 'none'",
      "base-uri 'self'",
      "frame-ancestors 'none'",
    ].join('; '),
  },
];

const nextConfig: NextConfig = {
  ...(isTauriExport ? { output: 'export' as const } : {}),
  poweredByHeader: false,
  compress: true,
  images: {
    unoptimized: true,
  },
  transpilePackages: ['@note/shared-types', '@note/editor-core', '@note/sync-engine'],
  ...(!isTauriExport
    ? {
        async headers() {
          return [
            {
              source: '/(.*)',
              headers: SECURITY_HEADERS,
            },
          ];
        },
        async rewrites() {
          if (!apiProxyTarget) return [];
          return [
            {
              source: '/api/v1/:path*',
              destination: `${apiProxyTarget}/api/v1/:path*`,
            },
          ];
        },
      }
    : {}),
};

export default nextConfig;
