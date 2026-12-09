import * as Y from 'yjs';
import type { NoteBlock } from '@note/shared-types';

export const DEFAULT_COMPACTION_THRESHOLD_BYTES = 512 * 1024; // 512KB per audit spec

/**
 * Applies a minimal prefix/suffix string delta to a Y.Text so concurrent edits on different
 * positions inside the same block merge cleanly without clobbering or duplicating text.
 */
function syncYText(yText: Y.Text, nextValue: string): void {
  const prev = yText.toString();
  if (prev === nextValue) return;

  let start = 0;
  const minLen = Math.min(prev.length, nextValue.length);
  while (start < minLen && prev.charCodeAt(start) === nextValue.charCodeAt(start)) {
    start++;
  }

  let prevEnd = prev.length;
  let nextEnd = nextValue.length;
  while (
    prevEnd > start &&
    nextEnd > start &&
    prev.charCodeAt(prevEnd - 1) === nextValue.charCodeAt(nextEnd - 1)
  ) {
    prevEnd--;
    nextEnd--;
  }

  const deleteCount = prevEnd - start;
  const insertStr = nextValue.slice(start, nextEnd);
  if (deleteCount > 0) yText.delete(start, deleteCount);
  if (insertStr.length > 0) yText.insert(start, insertStr);
}

/**
 * Creates a Y.Doc initialized with an optional base64-encoded Yjs state.
 */
export function createYjsDoc(base64State?: string | null): Y.Doc {
  const doc = new Y.Doc();
  if (base64State) {
    const bytes = base64ToUint8Array(base64State);
    if (bytes.length > 0) {
      Y.applyUpdate(doc, bytes);
    }
  }
  return doc;
}

/**
 * Syncs structured NoteBlocks into a Y.Doc using true block-level CRDT diffing:
 * - `blocksById` (Y.Map<Y.Map>): each block lives under its stable `block.id`
 * - `content` & `details`: stored as real `Y.Text` with minimal delta updates
 * - `blockOrder` (Y.Array<string>): updated minimally only when order/membership changes
 *
 * This guarantees concurrent edits by two users on different blocks (or different parts of
 * the same block) merge cleanly without ever duplicating blocks.
 */
export function writeBlocksToYDoc(doc: Y.Doc, blocks: NoteBlock[]): void {
  const blocksById = doc.getMap<Y.Map<unknown>>('blocksById');
  const blockOrder = doc.getArray<string>('blockOrder');

  doc.transact(() => {
    const nextIds: string[] = [];
    const seenIds = new Set<string>();

    for (const block of blocks) {
      if (!block.id || seenIds.has(block.id)) continue;
      seenIds.add(block.id);
      nextIds.push(block.id);

      let yBlock = blocksById.get(block.id);
      if (!yBlock) {
        yBlock = new Y.Map<unknown>();
        yBlock.set('id', block.id);
        const yContent = new Y.Text();
        yContent.insert(0, block.content);
        yBlock.set('content', yContent);
        blocksById.set(block.id, yBlock);
      } else {
        const existingContent = yBlock.get('content');
        if (existingContent instanceof Y.Text) {
          syncYText(existingContent, block.content);
        } else {
          const yContent = new Y.Text();
          yContent.insert(0, block.content);
          yBlock.set('content', yContent);
        }
      }

      if (yBlock.get('type') !== block.type) yBlock.set('type', block.type);

      if (block.checked !== undefined) {
        if (yBlock.get('checked') !== block.checked) yBlock.set('checked', block.checked);
      } else if (yBlock.has('checked')) {
        yBlock.delete('checked');
      }

      if (block.language !== undefined) {
        if (yBlock.get('language') !== block.language) yBlock.set('language', block.language);
      } else if (yBlock.has('language')) {
        yBlock.delete('language');
      }

      if (block.details !== undefined) {
        const existingDetails = yBlock.get('details');
        if (existingDetails instanceof Y.Text) {
          syncYText(existingDetails, block.details);
        } else {
          const yDetails = new Y.Text();
          yDetails.insert(0, block.details);
          yBlock.set('details', yDetails);
        }
      } else if (yBlock.has('details')) {
        yBlock.delete('details');
      }

      if (block.collapsed !== undefined) {
        if (yBlock.get('collapsed') !== block.collapsed) yBlock.set('collapsed', block.collapsed);
      } else if (yBlock.has('collapsed')) {
        yBlock.delete('collapsed');
      }

      if (block.rows !== undefined) {
        const serialized = JSON.stringify(block.rows);
        if (yBlock.get('rows') !== serialized) yBlock.set('rows', serialized);
      } else if (yBlock.has('rows')) {
        yBlock.delete('rows');
      }

      if (block.url !== undefined) {
        if (yBlock.get('url') !== block.url) yBlock.set('url', block.url);
      } else if (yBlock.has('url')) {
        yBlock.delete('url');
      }

      if (block.caption !== undefined) {
        if (yBlock.get('caption') !== block.caption) yBlock.set('caption', block.caption);
      } else if (yBlock.has('caption')) {
        yBlock.delete('caption');
      }
    }

    // Remove deleted blocks from blocksById
    for (const existingId of Array.from(blocksById.keys())) {
      if (!seenIds.has(existingId)) {
        blocksById.delete(existingId);
      }
    }

    // Update blockOrder ONLY if order or membership actually changed (avoids concurrent array clobber!)
    const currentOrder = blockOrder.toArray();
    const orderIdentical =
      currentOrder.length === nextIds.length &&
      currentOrder.every((id, idx) => id === nextIds[idx]);

    if (!orderIdentical) {
      // Remove stale or duplicate entries first
      const kept = new Set<string>();
      for (let i = blockOrder.length - 1; i >= 0; i--) {
        const id = blockOrder.get(i);
        if (!seenIds.has(id) || kept.has(id)) {
          blockOrder.delete(i, 1);
        } else {
          kept.add(id);
        }
      }

      // Check if remaining order already matches prefix/subsequence or needs reordering
      const afterClean = blockOrder.toArray();
      const isSimpleInsertOnly =
        afterClean.length <= nextIds.length &&
        (() => {
          let cursor = 0;
          for (const id of nextIds) {
            if (cursor < afterClean.length && afterClean[cursor] === id) {
              cursor++;
            }
          }
          return cursor === afterClean.length;
        })();

      if (isSimpleInsertOnly) {
        // Insert new block IDs at their exact positions without deleting existing IDs
        let arrIdx = 0;
        for (const id of nextIds) {
          if (arrIdx < blockOrder.length && blockOrder.get(arrIdx) === id) {
            arrIdx++;
          } else {
            blockOrder.insert(arrIdx, [id]);
            arrIdx++;
          }
        }
      } else {
        // Explicit reorder (e.g., Drag & Drop)
        if (blockOrder.length > 0) blockOrder.delete(0, blockOrder.length);
        if (nextIds.length > 0) blockOrder.insert(0, nextIds);
      }
    }
  });
}

function readBlockFromYMap(m: Y.Map<unknown>): NoteBlock {
  let rows: string[][] | undefined = undefined;
  const rawRows = m.get('rows');
  if (typeof rawRows === 'string') {
    try {
      const parsed = JSON.parse(rawRows);
      if (Array.isArray(parsed)) rows = parsed as string[][];
    } catch {
      rows = undefined;
    }
  } else if (Array.isArray(rawRows)) {
    rows = rawRows as string[][];
  }

  const rawContent = m.get('content');
  const content = rawContent instanceof Y.Text ? rawContent.toString() : String(rawContent ?? '');

  const rawDetails = m.get('details');
  const details =
    rawDetails instanceof Y.Text
      ? rawDetails.toString()
      : rawDetails !== undefined
        ? String(rawDetails)
        : undefined;

  return {
    id: String(m.get('id') ?? ''),
    type: (m.get('type') as NoteBlock['type']) ?? 'paragraph',
    content,
    checked: m.get('checked') !== undefined ? Boolean(m.get('checked')) : undefined,
    language: m.get('language') !== undefined ? String(m.get('language')) : undefined,
    details,
    collapsed: m.get('collapsed') !== undefined ? Boolean(m.get('collapsed')) : undefined,
    rows,
    url: m.get('url') !== undefined ? String(m.get('url')) : undefined,
    caption: m.get('caption') !== undefined ? String(m.get('caption')) : undefined,
  };
}

/**
 * Reads NoteBlocks out of a Y.Doc (supports both v2 block-level CRDT map/order
 * and legacy v1 Y.Array<Y.Map> snapshots seamlessly, deduplicating IDs).
 */
export function readBlocksFromYDoc(doc: Y.Doc): NoteBlock[] {
  const blocksById = doc.getMap<Y.Map<unknown>>('blocksById');
  const blockOrder = doc.getArray<string>('blockOrder');

  if (blocksById.size > 0 || blockOrder.length > 0) {
    const result: NoteBlock[] = [];
    const seen = new Set<string>();

    for (const id of blockOrder.toArray()) {
      if (seen.has(id)) continue;
      const yBlock = blocksById.get(id);
      if (yBlock) {
        seen.add(id);
        result.push(readBlockFromYMap(yBlock));
      }
    }

    // Include any concurrently inserted block present in blocksById not yet listed in blockOrder
    for (const [id, yBlock] of blocksById.entries()) {
      if (!seen.has(id)) {
        seen.add(id);
        result.push(readBlockFromYMap(yBlock));
      }
    }
    return result;
  }

  // Backward compatibility for legacy v1 Y.Array<Y.Map>('blocks')
  const legacyBlocks = doc.getArray<Y.Map<unknown>>('blocks');
  const legacyResult: NoteBlock[] = [];
  legacyBlocks.forEach((m) => {
    legacyResult.push(readBlockFromYMap(m));
  });
  return legacyResult;
}

/**
 * Compacts Yjs document updates into a single clean snapshot update.
 */
export function compactYjsState(updates: Uint8Array[]): Uint8Array {
  return Y.mergeUpdates(updates);
}

/**
 * Rebuilds a bloated Y.Doc (accumulated tombstones) into a fresh compacted binary snapshot
 * while preserving the exact structured NoteBlocks.
 */
export function compactYjsDoc(doc: Y.Doc): {
  compactedDoc: Y.Doc;
  stateUpdate: Uint8Array;
  beforeBytes: number;
  afterBytes: number;
} {
  const beforeBytes = Y.encodeStateAsUpdate(doc).byteLength;
  const blocks = readBlocksFromYDoc(doc);
  const compactedDoc = new Y.Doc();
  writeBlocksToYDoc(compactedDoc, blocks);
  const stateUpdate = Y.encodeStateAsUpdate(compactedDoc);
  return {
    compactedDoc,
    stateUpdate,
    beforeBytes,
    afterBytes: stateUpdate.byteLength,
  };
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function base64ToUint8Array(base64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(base64, 'base64'));
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}
