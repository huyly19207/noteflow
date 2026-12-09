import type { NoteDTO } from '@note/shared-types';
import type { StorageRepository } from '../repository/types.js';
import { stripVietnameseDiacritics } from './text-utils.js';

const MEILI_INDEX = 'noteflow_notes';

interface MeiliDocument {
  id: string;
  workspaceId: string;
  title: string;
  titleNormalized: string;
  plainText: string;
  plainTextNormalized: string;
  tags: string[];
  isEncrypted: boolean;
  deletedAt: string | null;
  updatedAt: string;
}

export class MeilisearchService {
  private readonly baseUrl: string | null;
  private readonly apiKey: string | null;
  private initialized = false;

  constructor(options?: { url?: string | null; apiKey?: string | null }) {
    const rawUrl = options?.url !== undefined ? options.url : process.env.MEILISEARCH_URL;
    this.baseUrl = rawUrl ? rawUrl.replace(/\/$/, '') : null;
    this.apiKey = options?.apiKey !== undefined ? options.apiKey : (process.env.MEILISEARCH_API_KEY ?? null);
  }

  public isConfigured(): boolean {
    return Boolean(this.baseUrl);
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = { 'Content-Type': 'application/json' };
    if (this.apiKey) h.Authorization = `Bearer ${this.apiKey}`;
    return h;
  }

  private async ensureIndex(): Promise<boolean> {
    if (!this.baseUrl) return false;
    if (this.initialized) return true;
    try {
      await fetch(`${this.baseUrl}/indexes`, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify({ uid: MEILI_INDEX, primaryKey: 'id' }),
        signal: AbortSignal.timeout(2000),
      });
      await fetch(`${this.baseUrl}/indexes/${MEILI_INDEX}/settings`, {
        method: 'PATCH',
        headers: this.headers(),
        body: JSON.stringify({
          searchableAttributes: [
            'title',
            'titleNormalized',
            'tags',
            'plainText',
            'plainTextNormalized',
          ],
          filterableAttributes: ['workspaceId', 'tags', 'isEncrypted', 'deletedAt'],
          sortableAttributes: ['updatedAt'],
        }),
        signal: AbortSignal.timeout(2000),
      });
      this.initialized = true;
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Indexes a note into Meilisearch.
   * Security: E2EE encrypted notes NEVER expose plainText to Meilisearch.
   */
  public async indexNote(note: NoteDTO): Promise<void> {
    if (!(await this.ensureIndex()) || !this.baseUrl) return;
    if (note.deletedAt) {
      await this.removeNote(note.id);
      return;
    }

    const doc: MeiliDocument = {
      id: note.id,
      workspaceId: note.workspaceId,
      title: note.title,
      titleNormalized: stripVietnameseDiacritics(note.title),
      plainText: note.isEncrypted ? '' : note.plainText,
      plainTextNormalized: note.isEncrypted ? '' : stripVietnameseDiacritics(note.plainText),
      tags: note.isEncrypted ? [] : note.tags,
      isEncrypted: note.isEncrypted,
      deletedAt: note.deletedAt,
      updatedAt: note.updatedAt,
    };

    try {
      await fetch(`${this.baseUrl}/indexes/${MEILI_INDEX}/documents`, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify([doc]),
        signal: AbortSignal.timeout(2500),
      });
    } catch {
      // Non-fatal: DB fallback always remains available
    }
  }

  public async removeNote(noteId: string): Promise<void> {
    if (!this.baseUrl) return;
    try {
      await fetch(`${this.baseUrl}/indexes/${MEILI_INDEX}/documents/${encodeURIComponent(noteId)}`, {
        method: 'DELETE',
        headers: this.headers(),
        signal: AbortSignal.timeout(2000),
      });
    } catch {
      // Non-fatal
    }
  }

  public async searchNoteIds(workspaceId: string, q: string, tag?: string): Promise<string[] | null> {
    if (!(await this.ensureIndex()) || !this.baseUrl) return null;
    try {
      const filters = [`workspaceId = "${workspaceId.replace(/"/g, '')}"`];
      if (tag?.trim()) {
        filters.push(`tags = "${tag.trim().toLowerCase().replace(/"/g, '')}"`);
      }

      const queryNormalized = stripVietnameseDiacritics(q.trim());
      const res = await fetch(`${this.baseUrl}/indexes/${MEILI_INDEX}/search`, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify({
          q: queryNormalized || q.trim(),
          filter: filters.join(' AND '),
          limit: 30,
          attributesToRetrieve: ['id'],
        }),
        signal: AbortSignal.timeout(2500),
      });
      if (!res.ok) return null;
      const body = (await res.json()) as { hits?: { id: string }[] };
      return Array.isArray(body.hits) ? body.hits.map((h) => h.id) : null;
    } catch {
      return null;
    }
  }
}

/**
 * Reciprocal Rank Fusion (RRF) combining full-text & pgvector semantic search results.
 */
export async function hybridSearchNotes(
  repo: StorageRepository,
  meili: MeilisearchService,
  embedQuery: (q: string) => Promise<number[]>,
  input: {
    workspaceId: string;
    q: string;
    tag?: string;
    mode?: 'hybrid' | 'fulltext' | 'semantic';
  }
): Promise<{ results: NoteDTO[]; engine: 'meilisearch+pgvector' | 'db+pgvector' | 'fulltext' }> {
  const mode = input.mode || 'hybrid';
  const query = input.q.trim();
  const tag = (input.tag || '').trim().toLowerCase();

  // Always load workspace notes for clean hydration & strict tenant check
  const dbFulltext = await repo.searchNotes(input.workspaceId, query, tag);
  if (!query) {
    return { results: dbFulltext, engine: 'fulltext' };
  }

  const rrfScores = new Map<string, number>();
  const noteById = new Map<string, NoteDTO>(dbFulltext.map((n) => [n.id, n]));
  const K = 60;

  let usedMeili = false;
  if (mode === 'fulltext' || mode === 'hybrid') {
    const meiliIds = await meili.searchNoteIds(input.workspaceId, query, tag);
    if (meiliIds && meiliIds.length > 0) {
      usedMeili = true;
      meiliIds.forEach((id, rank) => {
        rrfScores.set(id, (rrfScores.get(id) ?? 0) + 1 / (K + rank + 1));
      });
    }
    dbFulltext.forEach((note, rank) => {
      rrfScores.set(note.id, (rrfScores.get(note.id) ?? 0) + 1 / (K + rank + 1));
    });
  }

  if (mode === 'semantic' || mode === 'hybrid') {
    const queryVec = await embedQuery(query);
    const semanticHits = await repo.searchNoteEmbeddings({
      workspaceId: input.workspaceId,
      queryEmbedding: queryVec,
      topK: 15,
    });

    // Hydrate any semantic-matched notes that weren't in fulltext subset
    const missingIds = semanticHits.map((h) => h.noteId).filter((id) => !noteById.has(id));
    if (missingIds.length > 0) {
      const wsData = await repo.getWorkspaceData(input.workspaceId);
      for (const n of wsData.notes) {
        if (!n.deletedAt && (!tag || n.tags.includes(tag))) {
          noteById.set(n.id, n);
        }
      }
    }

    const seenSemanticNotes = new Set<string>();
    let rank = 0;
    for (const hit of semanticHits) {
      if (seenSemanticNotes.has(hit.noteId)) continue;
      const note = noteById.get(hit.noteId);
      if (!note || note.deletedAt || note.isEncrypted) continue;
      if (tag && !note.tags.includes(tag)) continue;
      seenSemanticNotes.add(hit.noteId);
      const weight = mode === 'semantic' ? 2.0 : 1.1;
      rrfScores.set(hit.noteId, (rrfScores.get(hit.noteId) ?? 0) + weight / (K + rank + 1));
      rank++;
    }
  }

  const ranked = Array.from(rrfScores.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([id]) => noteById.get(id))
    .filter((n): n is NoteDTO => Boolean(n && !n.deletedAt));

  return {
    results: ranked,
    engine: mode === 'fulltext' ? 'fulltext' : usedMeili ? 'meilisearch+pgvector' : 'db+pgvector',
  };
}
