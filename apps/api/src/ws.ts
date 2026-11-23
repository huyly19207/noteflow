import type http from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import { verifyAccessToken } from './security.js';
import { db } from './store.js';

const MAX_WS_FRAME_BYTES = 1024 * 1024; // 1MB DoS protection

interface RoomClient {
  ws: WebSocket;
  userId: string;
  email: string;
}

/**
 * Attaches an authenticated WebSocket Yjs/Presence relay to the HTTP server.
 * Validates JWT and workspace membership on connection handshake.
 */
export function attachRealtimeWebSocket(server: http.Server): void {
  const wss = new WebSocketServer({
    server,
    path: '/ws/sync',
    maxPayload: MAX_WS_FRAME_BYTES,
  });

  const rooms = new Map<string, Set<RoomClient>>();

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url || '/ws/sync', 'http://localhost');
    const token = url.searchParams.get('token') || '';
    const noteId = url.searchParams.get('noteId') || '';

    const user = verifyAccessToken(token);
    if (!user || !noteId) {
      ws.close(4001, 'Unauthorized or missing noteId');
      return;
    }

    const note = db.state.notes.find((n) => n.id === noteId);
    const hasAccess =
      note &&
      db.state.members.some((m) => m.workspaceId === note.workspaceId && m.userId === user.sub);
    if (!hasAccess) {
      ws.close(4003, 'Forbidden');
      return;
    }

    const client: RoomClient = { ws, userId: user.sub, email: user.email };
    if (!rooms.has(noteId)) {
      rooms.set(noteId, new Set());
    }
    const room = rooms.get(noteId)!;
    room.add(client);

    const broadcastPresence = () => {
      const peers = Array.from(room).map((c) => ({ userId: c.userId, email: c.email }));
      const msg = JSON.stringify({ type: 'presence', noteId, peers });
      for (const peer of room) {
        if (peer.ws.readyState === peer.ws.OPEN) {
          peer.ws.send(msg);
        }
      }
    };

    broadcastPresence();

    ws.on('message', (data, isBinary) => {
      if (Buffer.byteLength(data as Buffer) > MAX_WS_FRAME_BYTES) {
        ws.close(1009, 'Frame too large');
        return;
      }

      // Relay update/awareness to other peers in the same authorized note room
      for (const peer of room) {
        if (peer !== client && peer.ws.readyState === peer.ws.OPEN) {
          peer.ws.send(data, { binary: isBinary });
        }
      }
    });

    ws.on('close', () => {
      room.delete(client);
      if (room.size === 0) {
        rooms.delete(noteId);
      } else {
        broadcastPresence();
      }
    });
  });
}
