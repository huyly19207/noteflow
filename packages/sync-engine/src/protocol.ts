/**
 * Compact binary WebSocket framing protocol for Yjs CRDT sync, E2EE Dumb Relay, and Awareness.
 * Frame format: [1-byte message type][...payload bytes]
 */

export const MSG_SYNC_STEP_1 = 0x00; // Payload: Yjs State Vector
export const MSG_SYNC_STEP_2 = 0x01; // Payload: Yjs Missing State Update
export const MSG_YJS_UPDATE = 0x02; // Payload: Incremental Yjs Update
export const MSG_E2EE_RELAY = 0x03; // Payload: Opaque encrypted blob (server never parses)
export const MSG_AWARENESS = 0x04; // Payload: UTF-8 JSON PeerAwarenessPayload

export type SyncMessageType =
  | typeof MSG_SYNC_STEP_1
  | typeof MSG_SYNC_STEP_2
  | typeof MSG_YJS_UPDATE
  | typeof MSG_E2EE_RELAY
  | typeof MSG_AWARENESS;

export interface PeerAwarenessState {
  userId: string;
  email: string;
  color: string;
  activeBlockId: string | null;
  updatedAt: number;
}

export interface DecodedSyncFrame {
  type: SyncMessageType;
  payload: Uint8Array;
}

const PEER_COLORS = [
  '#6366F1',
  '#10B981',
  '#F59E0B',
  '#EC4899',
  '#06B6D4',
  '#8B5CF6',
  '#EF4444',
  '#14B8A6',
];

export function colorForUserId(userId: string): string {
  let hash = 0;
  for (let i = 0; i < userId.length; i++) {
    hash = (hash * 31 + userId.charCodeAt(i)) >>> 0;
  }
  return PEER_COLORS[hash % PEER_COLORS.length];
}

export function encodeSyncFrame(type: SyncMessageType, payload: Uint8Array): Uint8Array {
  const frame = new Uint8Array(1 + payload.byteLength);
  frame[0] = type;
  frame.set(payload, 1);
  return frame;
}

export function decodeSyncFrame(raw: Uint8Array | ArrayBuffer): DecodedSyncFrame | null {
  const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
  if (bytes.byteLength < 1) return null;
  const type = bytes[0];
  if (
    type !== MSG_SYNC_STEP_1 &&
    type !== MSG_SYNC_STEP_2 &&
    type !== MSG_YJS_UPDATE &&
    type !== MSG_E2EE_RELAY &&
    type !== MSG_AWARENESS
  ) {
    return null;
  }
  return {
    type,
    payload: bytes.subarray(1),
  };
}

export function encodeAwarenessFrame(peers: PeerAwarenessState[]): Uint8Array {
  const json = JSON.stringify({ peers });
  const encoded = new TextEncoder().encode(json);
  return encodeSyncFrame(MSG_AWARENESS, encoded);
}

export function decodeAwarenessPayload(payload: Uint8Array): PeerAwarenessState[] {
  try {
    const text = new TextDecoder().decode(payload);
    const parsed = JSON.parse(text) as { peers?: PeerAwarenessState[] };
    return Array.isArray(parsed.peers) ? parsed.peers : [];
  } catch {
    return [];
  }
}
