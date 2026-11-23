import type { NextConfig } from 'next';

const isTauriExport = process.env.TAURI_EXPORT === 'true';

const nextConfig: NextConfig = {
  ...(isTauriExport ? { output: 'export' as const } : {}),
  images: {
    unoptimized: true,
  },
  transpilePackages: ['@note/shared-types', '@note/editor-core', '@note/sync-engine'],
};

export default nextConfig;
