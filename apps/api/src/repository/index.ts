import 'dotenv/config';
import { JsonStorageRepository } from './json-repository.js';
import { PrismaStorageRepository } from './prisma-repository.js';
import type { StorageRepository } from './types.js';

export type { StorageRepository } from './types.js';
export { JsonStorageRepository } from './json-repository.js';
export { PrismaStorageRepository } from './prisma-repository.js';

/**
 * Resolves the storage repository based on STORAGE_DRIVER:
 * - "prisma": strictly connects to PostgreSQL via Prisma (fails fast if unreachable)
 * - "json": uses local file-backed JSON store
 * - "auto" (default): attempts PostgreSQL via Prisma if DATABASE_URL is set, falls back to JSON
 */
export async function createStorageRepository(): Promise<StorageRepository> {
  const driver = (process.env.STORAGE_DRIVER || 'auto').toLowerCase();

  if (driver === 'json') {
    const repo = new JsonStorageRepository();
    await repo.init();
    return repo;
  }

  if (driver === 'prisma') {
    const repo = new PrismaStorageRepository();
    await repo.init();
    return repo;
  }

  // auto mode
  if (process.env.DATABASE_URL) {
    try {
      const repo = new PrismaStorageRepository();
      await repo.init();
      return repo;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`[NoteFlow API] PostgreSQL unavailable (${msg.split('\n')[0]}). Falling back to JSON store.`);
    }
  }

  const fallback = new JsonStorageRepository();
  await fallback.init();
  return fallback;
}
