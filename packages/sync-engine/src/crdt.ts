import * as Y from 'yjs';
import type { NoteBlock } from '@note/shared-types';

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
 * Replaces the 'blocks' Y.Array inside a Y.Doc transactionally with structured NoteBlocks.
 */
export function writeBlocksToYDoc(doc: Y.Doc, blocks: NoteBlock[]): void {
  const yBlocks = doc.getArray<Y.Map<unknown>>('blocks');
  doc.transact(() => {
    if (yBlocks.length > 0) {
      yBlocks.delete(0, yBlocks.length);
    }
    const items = blocks.map((block) => {
      const m = new Y.Map<unknown>();
      m.set('id', block.id);
      m.set('type', block.type);
      m.set('content', block.content);
      if (block.checked !== undefined) m.set('checked', block.checked);
      if (block.language !== undefined) m.set('language', block.language);
      return m;
    });
    yBlocks.insert(0, items);
  });
}

/**
 * Reads NoteBlocks out of a Y.Doc.
 */
export function readBlocksFromYDoc(doc: Y.Doc): NoteBlock[] {
  const yBlocks = doc.getArray<Y.Map<unknown>>('blocks');
  const result: NoteBlock[] = [];
  yBlocks.forEach((m) => {
    result.push({
      id: String(m.get('id') ?? ''),
      type: (m.get('type') as NoteBlock['type']) ?? 'paragraph',
      content: String(m.get('content') ?? ''),
      checked: m.get('checked') !== undefined ? Boolean(m.get('checked')) : undefined,
      language: m.get('language') !== undefined ? String(m.get('language')) : undefined,
    });
  });
  return result;
}

/**
 * Compacts Yjs document updates into a single clean snapshot update.
 */
export function compactYjsState(updates: Uint8Array[]): Uint8Array {
  return Y.mergeUpdates(updates);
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
