import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Cross-platform Tauri static export build script (Windows / macOS / Linux).
 * Runs `next build` with TAURI_EXPORT=true and verifies `out/index.html` exists.
 */
const env = { ...process.env, TAURI_EXPORT: 'true' };
const nextBin = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const res = spawnSync(nextBin, ['next', 'build'], {
  stdio: 'inherit',
  env,
  shell: process.platform === 'win32',
});

if (res.status !== 0) {
  process.exit(res.status ?? 1);
}

const outIndex = path.resolve(process.cwd(), 'out', 'index.html');
if (!fs.existsSync(outIndex)) {
  console.error('[build:tauri] Static export completed but out/index.html was not generated.');
  process.exit(1);
}
console.log(`[build:tauri] Static bundle ready for Tauri: ${outIndex}`);
