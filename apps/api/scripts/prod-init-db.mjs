import 'dotenv/config';
import { execSync } from 'node:child_process';
import { PrismaClient } from '@prisma/client';

async function main() {
  const driver = (process.env.STORAGE_DRIVER || 'prisma').toLowerCase();
  if (driver === 'json' || !process.env.DATABASE_URL) {
    console.log('[Prod Init] Skipping PostgreSQL init (STORAGE_DRIVER=json or DATABASE_URL unset).');
    return;
  }

  const prisma = new PrismaClient();
  try {
    console.log('[Prod Init] Ensuring pgvector extension exists...');
    await prisma.$executeRawUnsafe('CREATE EXTENSION IF NOT EXISTS vector;').catch((err) => {
      console.warn('[Prod Init] Warning enabling vector extension (may already exist):', err.message);
    });
  } finally {
    await prisma.$disconnect();
  }

  console.log('[Prod Init] Syncing Prisma schema to PostgreSQL...');
  execSync('npx prisma db push --skip-generate', { stdio: 'inherit' });

  const prismaPost = new PrismaClient();
  try {
    await prismaPost
      .$executeRawUnsafe(
        'CREATE INDEX IF NOT EXISTS idx_note_embeddings_hnsw ON note_embeddings USING hnsw (embedding vector_cosine_ops);'
      )
      .catch(() => {});

    const userCount = await prismaPost.user.count();
    if (userCount === 0 && process.env.SEED_DEMO_ON_EMPTY !== 'false') {
      console.log('[Prod Init] Empty database detected — seeding initial Demo workspace...');
      execSync('npx tsx prisma/seed.ts', { stdio: 'inherit' });
    } else {
      console.log(`[Prod Init] Database ready (${userCount} existing users).`);
    }
  } finally {
    await prismaPost.$disconnect();
  }
}

main().catch((err) => {
  console.error('[Prod Init] Failed:', err);
  process.exit(1);
});
