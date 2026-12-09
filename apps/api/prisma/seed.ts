import 'dotenv/config';
import { Prisma, PrismaClient } from '@prisma/client';
import { blocksToPlainText, extractInlineTags, extractWikiLinks } from '@note/editor-core';
import { createYjsDoc, writeBlocksToYDoc } from '@note/sync-engine';
import * as Y from 'yjs';
import { hashPassword } from '../src/security.js';
import {
  DEMO_FOLDERS_SEED,
  DEMO_NOTES_SEED,
  DEMO_PERSONAL_WS_ID,
  DEMO_TEAM_WS_ID,
  DEMO_USER_ID,
} from '../src/repository/seed-data.js';

const prisma = new PrismaClient();

async function seed() {
  console.log('[Seed] Seeding NoteFlow PostgreSQL database...');

  // Ensure demo user exists
  await prisma.user.upsert({
    where: { email: 'demo@noteflow.app' },
    update: {},
    create: {
      id: DEMO_USER_ID,
      email: 'demo@noteflow.app',
      passwordHash: await hashPassword('Demo@123456'),
      fullName: 'Kỹ sư Demo',
      avatarUrl: null,
    },
  });

  // Workspaces
  await prisma.workspace.upsert({
    where: { id: DEMO_PERSONAL_WS_ID },
    update: {},
    create: {
      id: DEMO_PERSONAL_WS_ID,
      name: 'Second Brain Cá nhân',
      type: 'PERSONAL',
      ownerId: DEMO_USER_ID,
    },
  });

  await prisma.workspace.upsert({
    where: { id: DEMO_TEAM_WS_ID },
    update: {},
    create: {
      id: DEMO_TEAM_WS_ID,
      name: 'Dự án NoteFlow Team',
      type: 'TEAM',
      ownerId: DEMO_USER_ID,
    },
  });

  // Memberships
  for (const wsId of [DEMO_PERSONAL_WS_ID, DEMO_TEAM_WS_ID]) {
    await prisma.workspaceMember.upsert({
      where: { workspaceId_userId: { workspaceId: wsId, userId: DEMO_USER_ID } },
      update: {},
      create: { workspaceId: wsId, userId: DEMO_USER_ID, role: 'OWNER' },
    });
  }

  // Quotas
  await prisma.usageQuota.upsert({
    where: { workspaceId: DEMO_PERSONAL_WS_ID },
    update: {},
    create: {
      workspaceId: DEMO_PERSONAL_WS_ID,
      aiTokensUsed: 1200,
      aiTokensLimit: 100000,
      storageBytesUsed: BigInt(0),
      storageLimit: BigInt(1073741824),
      resetAt: new Date(Date.now() + 30 * 86400_000),
    },
  });

  await prisma.usageQuota.upsert({
    where: { workspaceId: DEMO_TEAM_WS_ID },
    update: {},
    create: {
      workspaceId: DEMO_TEAM_WS_ID,
      aiTokensUsed: 0,
      aiTokensLimit: 250000,
      storageBytesUsed: BigInt(0),
      storageLimit: BigInt(5368709120),
      resetAt: new Date(Date.now() + 30 * 86400_000),
    },
  });

  // Folders (parent first)
  for (const folder of DEMO_FOLDERS_SEED) {
    await prisma.folder.upsert({
      where: { id: folder.id },
      update: {},
      create: {
        id: folder.id,
        workspaceId: folder.workspaceId,
        parentId: folder.parentId,
        name: folder.name,
        icon: folder.icon,
        color: folder.color,
        sortOrder: folder.sortOrder,
      },
    });
  }

  // Notes & Tags
  for (const spec of DEMO_NOTES_SEED) {
    const plainText = blocksToPlainText(spec.blocks);
    const inlineTags = extractInlineTags(plainText);
    const mergedTags = Array.from(new Set([...spec.tags, ...inlineTags]));
    const doc = createYjsDoc();
    writeBlocksToYDoc(doc, spec.blocks);

    await prisma.note.upsert({
      where: { id: spec.id },
      update: {},
      create: {
        id: spec.id,
        workspaceId: spec.workspaceId,
        folderId: spec.folderId,
        authorId: spec.authorId,
        title: spec.title,
        contentBlocks: spec.blocks as unknown as Prisma.InputJsonValue,
        plainText,
        yjsState: Buffer.from(Y.encodeStateAsUpdate(doc)),
        isPinned: spec.isPinned ?? false,
      },
    });

    for (const name of mergedTags) {
      const tag = await prisma.tag.upsert({
        where: { workspaceId_name: { workspaceId: spec.workspaceId, name } },
        update: {},
        create: { workspaceId: spec.workspaceId, name },
      });
      await prisma.noteTag.upsert({
        where: { noteId_tagId: { noteId: spec.id, tagId: tag.id } },
        update: {},
        create: { noteId: spec.id, tagId: tag.id },
      });
    }
  }

  // Rebuild WikiLinks for seeded notes
  const allNotes = await prisma.note.findMany({ where: { deletedAt: null } });
  for (const note of allNotes) {
    const matches = extractWikiLinks(`${note.title}\n${note.plainText}`);
    for (const m of matches) {
      const target = allNotes.find(
        (n) =>
          n.workspaceId === note.workspaceId &&
          n.id !== note.id &&
          n.title.trim().toLowerCase() === m.targetTitle.toLowerCase()
      );
      if (target) {
        await prisma.noteLink.upsert({
          where: { sourceNoteId_targetNoteId: { sourceNoteId: note.id, targetNoteId: target.id } },
          update: { anchorText: m.alias ?? m.targetTitle },
          create: {
            sourceNoteId: note.id,
            targetNoteId: target.id,
            anchorText: m.alias ?? m.targetTitle,
          },
        });
      }
    }
  }

  await prisma.auditLog.create({
    data: {
      workspaceId: DEMO_PERSONAL_WS_ID,
      actorId: DEMO_USER_ID,
      action: 'WORKSPACE_SEEDED',
      targetType: 'workspace',
      targetId: DEMO_PERSONAL_WS_ID,
      ipAddress: '127.0.0.1',
    },
  });

  // Ensure pgvector HNSW index exists for fast cosine similarity search
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS idx_note_embeddings_hnsw ON note_embeddings USING hnsw (embedding vector_cosine_ops);`
  );

  console.log('[Seed] Done! Demo login: demo@noteflow.app / Demo@123456');
}

seed()
  .catch((err) => {
    console.error('[Seed] Failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
