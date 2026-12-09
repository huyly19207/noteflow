import type http from 'node:http';
import { WebSocketServer, type RawData, type WebSocket } from 'ws';
import * as Y from 'yjs';
import {
  colorForUserId,
  compactYjsDoc,
  createYjsDoc,
  decodeSyncFrame,
  DEFAULT_COMPACTION_THRESHOLD_BYTES,
  encodeAwarenessFrame,
  encodeSyncFrame,
  MSG_AWARENESS,
  MSG_E2EE_RELAY,
  MSG_SYNC_STEP_1,
  MSG_SYNC_STEP_2,
  MSG_YJS_UPDATE,
  uint8ArrayToBase64,
  writeBlocksToYDoc,
  type PeerAwarenessState,
} from '@note/sync-engine';
import { verifyAccessToken, type WsTicketStore } from './security.js';
import type { DistributedSecurityStore } from './services/redis-store.js';
import type { StorageRepository } from './repository/types.js';

const MAX_WS_FRAME_BYTES = 1024 * 1024; // 1MB DoS protection
const DEFAULT_MAX_WS_MSGS_PER_SEC = 60;

export interface RealtimeWsOptions {
  persistDebounceMs?: number;
  compactionThresholdBytes?: number;
  maxMessagesPerSecond?: number;
  wsTickets?: WsTicketStore;
  securityStore?: DistributedSecurityStore;
  requireTicket?: boolean;
}

interface RoomClient {
  ws: WebSocket;
  userId: string;
  email: string;
  color: string;
  canWrite: boolean;
  activeBlockId: string | null;
  updatedAt: number;
}

interface NoteRoom {
  noteId: string;
  isEncrypted: boolean;
  doc: Y.Doc | null;
  clients: Set<RoomClient>;
  dirty: boolean;
  lastEditorId: string | null;
  persistTimer: ReturnType<typeof setTimeout> | null;
}

function rawDataToUint8Array(data: RawData): Uint8Array {
  if (Buffer.isBuffer(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  if (Array.isArray(data)) {
    const merged = Buffer.concat(data);
    return new Uint8Array(merged.buffer, merged.byteOffset, merged.byteLength);
  }
  return new Uint8Array(data);
}

/**
 * Attaches an authenticated WebSocket Yjs CRDT Sync + Awareness + E2EE Dumb Relay server.
 * - Standard notes: maintains authoritative in-memory Y.Doc, syncs binary frames, debounces DB persistence,
 *   and compacts tombstones when all peers disconnect if state exceeds threshold.
 * - E2EE notes: strict Dumb Relay (server never parses or mutates encrypted payloads).
 */
export function attachRealtimeWebSocket(
  server: http.Server,
  repo: StorageRepository,
  options?: RealtimeWsOptions
): { closeAll: () => Promise<void> } {
  const persistDebounceMs = options?.persistDebounceMs ?? 1500;
  const compactionThresholdBytes =
    options?.compactionThresholdBytes ?? DEFAULT_COMPACTION_THRESHOLD_BYTES;
  const maxMessagesPerSecond = options?.maxMessagesPerSecond ?? DEFAULT_MAX_WS_MSGS_PER_SEC;

  const wss = new WebSocketServer({
    server,
    path: '/ws/sync',
    maxPayload: MAX_WS_FRAME_BYTES,
  });

  const rooms = new Map<string, NoteRoom>();

  const persistRoom = async (room: NoteRoom, compactIfLarge = false): Promise<void> => {
    if (room.persistTimer) {
      clearTimeout(room.persistTimer);
      room.persistTimer = null;
    }
    if (room.isEncrypted || !room.doc) return;

    let stateBytes = Y.encodeStateAsUpdate(room.doc);
    let compacted = false;

    if (compactIfLarge && stateBytes.byteLength > compactionThresholdBytes) {
      const result = compactYjsDoc(room.doc);
      room.doc.destroy();
      room.doc = result.compactedDoc;
      stateBytes = result.stateUpdate;
      compacted = true;
    }

    if (!room.dirty && !compacted) return;
    const editorId = room.lastEditorId;
    room.dirty = false;
    if (!editorId) return;

    try {
      await repo.saveNoteContent(room.noteId, editorId, {
        yjsStateBase64: uint8ArrayToBase64(stateBytes),
      });
    } catch (err) {
      console.error(`[NoteFlow WS] Failed to persist note ${room.noteId}:`, err);
    }
  };

  const schedulePersist = (room: NoteRoom) => {
    if (room.isEncrypted) return;
    if (room.persistTimer) clearTimeout(room.persistTimer);
    room.persistTimer = setTimeout(() => {
      void persistRoom(room, false);
    }, persistDebounceMs);
  };

  const broadcastPresenceAndAwareness = (room: NoteRoom) => {
    const peers: PeerAwarenessState[] = Array.from(room.clients).map((c) => ({
      userId: c.userId,
      email: c.email,
      color: c.color,
      activeBlockId: c.activeBlockId,
      updatedAt: c.updatedAt,
    }));

    const jsonPresence = JSON.stringify({ type: 'presence', noteId: room.noteId, peers });
    const binaryAwareness = encodeAwarenessFrame(peers);

    for (const peer of room.clients) {
      if (peer.ws.readyState === peer.ws.OPEN) {
        peer.ws.send(jsonPresence);
        peer.ws.send(binaryAwareness, { binary: true });
      }
    }
  };

  wss.on('connection', (ws, req) => {
    const pendingMessages: { data: RawData; isBinary: boolean }[] = [];
    let readyClient: RoomClient | null = null;
    let readyNoteId: string | null = null;
    let closedEarly = false;
    let msgWindowStart = Date.now();
    let msgWindowCount = 0;

    const handleIncomingMessage = (data: RawData, isBinary: boolean) => {
      const now = Date.now();
      if (now - msgWindowStart >= 1000) {
        msgWindowStart = now;
        msgWindowCount = 0;
      }
      msgWindowCount += 1;
      if (msgWindowCount > maxMessagesPerSecond) {
        ws.close(1008, 'WebSocket rate limit exceeded');
        return;
      }

      if (!readyClient || !readyNoteId) {
        if (pendingMessages.length < 64) {
          pendingMessages.push({ data, isBinary });
        }
        return;
      }

      const client = readyClient;
      const noteId = readyNoteId;
      const currentRoom = rooms.get(noteId);
      if (!currentRoom) return;

      const bytes = rawDataToUint8Array(data);
      if (bytes.byteLength > MAX_WS_FRAME_BYTES) {
        ws.close(1009, 'Frame too large');
        return;
      }

      if (isBinary) {
        const frame = decodeSyncFrame(bytes);
        if (!frame) return;

        if (frame.type === MSG_SYNC_STEP_1) {
          if (!currentRoom.isEncrypted && currentRoom.doc && ws.readyState === ws.OPEN) {
            try {
              const diff = Y.encodeStateAsUpdate(currentRoom.doc, frame.payload);
              ws.send(encodeSyncFrame(MSG_SYNC_STEP_2, diff), { binary: true });
            } catch {
              // Ignore malformed state vector
            }
          }
          return;
        }

        if (frame.type === MSG_SYNC_STEP_2 || frame.type === MSG_YJS_UPDATE) {
          if (!client.canWrite || currentRoom.isEncrypted || !currentRoom.doc) return;
          try {
            Y.applyUpdate(currentRoom.doc, frame.payload);
            currentRoom.dirty = true;
            currentRoom.lastEditorId = client.userId;
            schedulePersist(currentRoom);

            const outbound = encodeSyncFrame(MSG_YJS_UPDATE, frame.payload);
            for (const peer of currentRoom.clients) {
              if (peer !== client && peer.ws.readyState === peer.ws.OPEN) {
                peer.ws.send(outbound, { binary: true });
              }
            }
          } catch {
            // Ignore invalid Yjs update frame
          }
          return;
        }

        if (frame.type === MSG_E2EE_RELAY) {
          if (!client.canWrite) return;
          // Strict Dumb Relay: forward encrypted payload untouched
          for (const peer of currentRoom.clients) {
            if (peer !== client && peer.ws.readyState === peer.ws.OPEN) {
              peer.ws.send(bytes, { binary: true });
            }
          }
          return;
        }

        if (frame.type === MSG_AWARENESS) {
          try {
            const parsed = JSON.parse(new TextDecoder().decode(frame.payload)) as {
              activeBlockId?: string | null;
            };
            client.activeBlockId =
              typeof parsed.activeBlockId === 'string' ? parsed.activeBlockId : null;
            client.updatedAt = Date.now();
            broadcastPresenceAndAwareness(currentRoom);
          } catch {
            // Ignore malformed awareness payload
          }
          return;
        }
        return;
      }

      // JSON control messages (awareness cursor focus / legacy note-updated signal)
      try {
        const msg = JSON.parse(Buffer.from(bytes).toString('utf8')) as {
          type?: string;
          activeBlockId?: string | null;
        };
        if (msg.type === 'awareness') {
          client.activeBlockId = typeof msg.activeBlockId === 'string' ? msg.activeBlockId : null;
          client.updatedAt = Date.now();
          broadcastPresenceAndAwareness(currentRoom);
          return;
        }
        if (msg.type === 'note-updated' && client.canWrite) {
          const payload = JSON.stringify({ type: 'note-updated', noteId });
          for (const peer of currentRoom.clients) {
            if (peer !== client && peer.ws.readyState === peer.ws.OPEN) {
              peer.ws.send(payload);
            }
          }
        }
      } catch {
        // Ignore malformed JSON control messages
      }
    };

    // Attach listeners synchronously BEFORE async auth/DB queries to prevent race conditions
    ws.on('message', handleIncomingMessage);
    ws.on('close', () => {
      closedEarly = true;
      if (!readyClient || !readyNoteId) return;
      const currentRoom = rooms.get(readyNoteId);
      if (!currentRoom) return;
      currentRoom.clients.delete(readyClient);
      if (currentRoom.clients.size === 0) {
        void persistRoom(currentRoom, true).finally(() => {
          if (currentRoom.clients.size === 0) {
            currentRoom.doc?.destroy();
            rooms.delete(readyNoteId!);
          }
        });
      } else {
        broadcastPresenceAndAwareness(currentRoom);
      }
    });

    void (async () => {
      const url = new URL(req.url || '/ws/sync', 'http://localhost');
      const ticket = url.searchParams.get('ticket') || '';
      const token = url.searchParams.get('token') || '';
      const noteId = url.searchParams.get('noteId') || '';

      if (!noteId) {
        ws.close(4001, 'Missing noteId');
        return;
      }

      let authUserId = '';
      let authEmail = '';
      let canWrite = false;
      const requireTicketOnly =
        options?.requireTicket ?? process.env.NODE_ENV === 'production';

      if (ticket && (options?.securityStore || options?.wsTickets)) {
        const consumed = options.securityStore
          ? await options.securityStore.consumeWsTicket(ticket, noteId)
          : options.wsTickets!.consume(ticket, noteId);
        if (!consumed) {
          ws.close(4001, 'Invalid or expired WS ticket');
          return;
        }
        authUserId = consumed.userId;
        authEmail = consumed.email;
        canWrite = consumed.canWrite;
      } else {
        if (requireTicketOnly) {
          ws.close(4001, 'One-time WS ticket required');
          return;
        }
        const user = verifyAccessToken(token);
        if (!user) {
          ws.close(4001, 'Unauthorized');
          return;
        }
        authUserId = user.sub;
        authEmail = user.email;
      }

      const note = await repo.findNoteById(noteId);
      if (!note) {
        ws.close(4004, 'Note not found');
        return;
      }

      if (!ticket) {
        const member = await repo.getWorkspaceMember(note.workspaceId, authUserId);
        const sharePerm = member
          ? null
          : await repo.getUserNoteSharePermission(note.id, authUserId);
        if (!member && !sharePerm) {
          ws.close(4003, 'Forbidden');
          return;
        }
        canWrite = Boolean(member) || sharePerm === 'EDIT';
      }

      if (closedEarly || ws.readyState !== ws.OPEN) {
        return;
      }

      let room = rooms.get(noteId);
      if (!room) {
        let doc: Y.Doc | null = null;
        if (!note.isEncrypted) {
          doc = createYjsDoc(note.yjsStateBase64);
          if (!note.yjsStateBase64 && note.blocks.length > 0) {
            writeBlocksToYDoc(doc, note.blocks);
          }
        }
        room = {
          noteId,
          isEncrypted: note.isEncrypted,
          doc,
          clients: new Set(),
          dirty: false,
          lastEditorId: null,
          persistTimer: null,
        };
        rooms.set(noteId, room);
      }

      const client: RoomClient = {
        ws,
        userId: authUserId,
        email: authEmail,
        color: colorForUserId(authUserId),
        canWrite,
        activeBlockId: null,
        updatedAt: Date.now(),
      };
      room.clients.add(client);
      readyClient = client;
      readyNoteId = noteId;

      // Initial Yjs Sync handshake for standard notes
      if (!room.isEncrypted && room.doc && ws.readyState === ws.OPEN) {
        const fullState = Y.encodeStateAsUpdate(room.doc);
        const stateVector = Y.encodeStateVector(room.doc);
        ws.send(encodeSyncFrame(MSG_SYNC_STEP_2, fullState), { binary: true });
        ws.send(encodeSyncFrame(MSG_SYNC_STEP_1, stateVector), { binary: true });
      }

      broadcastPresenceAndAwareness(room);

      // Flush any messages that arrived during async DB authentication
      while (pendingMessages.length > 0) {
        const item = pendingMessages.shift()!;
        handleIncomingMessage(item.data, item.isBinary);
      }
    })().catch(() => {
      ws.close(1011, 'Internal server error');
    });
  });

  return {
    async closeAll() {
      for (const room of rooms.values()) {
        await persistRoom(room, false);
        room.doc?.destroy();
      }
      rooms.clear();
      await new Promise<void>((resolve) => wss.close(() => resolve()));
    },
  };
}
