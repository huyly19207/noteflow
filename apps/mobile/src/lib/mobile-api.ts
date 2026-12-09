import { Platform } from 'react-native';
import type {
  AiSourceDTO,
  BacklinkItemDTO,
  FolderDTO,
  GraphResponseDTO,
  MetadataMutation,
  NoteDTO,
  UserDTO,
  WorkspaceDTO,
} from '@note/shared-types';
import {
  clearMobileTokens,
  getMobileAccessToken,
  getStoredMobileRefreshToken,
  setMobileTokens,
} from '../storage/secure-auth';
import { mobileDb } from '../storage/sqlite-store';

let apiBaseUrl =
  process.env.EXPO_PUBLIC_API_URL ||
  (Platform.OS === 'android' ? 'http://10.0.2.2:4000/api/v1' : 'http://localhost:4000/api/v1');

export function getMobileApiBaseUrl(): string {
  return apiBaseUrl;
}

export async function setMobileApiBaseUrl(url: string): Promise<void> {
  const cleaned = url.trim().replace(/\/$/, '');
  if (!cleaned) return;
  apiBaseUrl = cleaned.endsWith('/api/v1') ? cleaned : `${cleaned}/api/v1`;
  await mobileDb.setMeta('api_base_url', apiBaseUrl).catch(() => {});
}

export async function loadSavedApiBaseUrl(): Promise<string> {
  const saved = await mobileDb.getMeta('api_base_url').catch(() => null);
  if (saved) apiBaseUrl = saved;
  return apiBaseUrl;
}

async function refreshMobileSession(): Promise<boolean> {
  const rt = await getStoredMobileRefreshToken();
  if (!rt) return false;
  try {
    const res = await fetch(`${apiBaseUrl}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: rt }),
    });
    if (!res.ok) {
      await clearMobileTokens();
      return false;
    }
    const data = (await res.json()) as { accessToken: string; refreshToken: string };
    await setMobileTokens(data.accessToken, data.refreshToken);
    return true;
  } catch {
    return false;
  }
}

async function mobileFetch<T>(path: string, init: RequestInit = {}, retry = true): Promise<T> {
  const headers: Record<string, string> = {
    ...(init.headers as Record<string, string> | undefined),
  };
  if (init.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  const token = getMobileAccessToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`${apiBaseUrl}${path}`, { ...init, headers });

  if (res.status === 401 && retry) {
    const refreshed = await refreshMobileSession();
    if (refreshed) {
      return mobileFetch<T>(path, init, false);
    }
  }

  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || `HTTP ${res.status}`);
  }

  return res.json() as Promise<T>;
}

export const mobileApi = {
  async login(email: string, password: string): Promise<UserDTO> {
    const data = await mobileFetch<{ user: UserDTO; accessToken: string; refreshToken: string }>(
      '/auth/login',
      { method: 'POST', body: JSON.stringify({ email, password }) },
      false
    );
    await setMobileTokens(data.accessToken, data.refreshToken);
    return data.user;
  },

  async restoreSession(): Promise<UserDTO | null> {
    await loadSavedApiBaseUrl();
    if (!getMobileAccessToken()) {
      const ok = await refreshMobileSession();
      if (!ok) return null;
    }
    try {
      const data = await mobileFetch<{ user: UserDTO }>('/auth/me');
      return data.user;
    } catch {
      return null;
    }
  },

  async logout(): Promise<void> {
    try {
      if (getMobileAccessToken()) {
        await mobileFetch('/auth/logout', { method: 'POST' });
      }
    } catch {
      // Proceed with local wipe even when offline
    } finally {
      await clearMobileTokens();
      await mobileDb.wipeAllLocalData().catch(() => {});
    }
  },

  getWorkspaces() {
    return mobileFetch<{ workspaces: WorkspaceDTO[] }>('/workspaces');
  },

  getWorkspaceData(workspaceId: string) {
    return mobileFetch<{ folders: FolderDTO[]; notes: NoteDTO[]; serverTime: string }>(
      `/workspaces/${workspaceId}/data`
    );
  },

  syncMetadataBatch(workspaceId: string, mutations: MetadataMutation[]) {
    return mobileFetch<{
      appliedMutationIds: string[];
      folders: FolderDTO[];
      notes: NoteDTO[];
      serverTime: string;
    }>('/sync/metadata', {
      method: 'POST',
      body: JSON.stringify({ workspaceId, lastSyncedAt: null, mutations }),
    });
  },

  getBacklinks(noteId: string) {
    return mobileFetch<{ linkedMentions: BacklinkItemDTO[] }>(`/notes/${noteId}/backlinks`);
  },

  getGraph(workspaceId: string, centerNoteId?: string | null) {
    const q = centerNoteId ? `?centerNoteId=${encodeURIComponent(centerNoteId)}` : '';
    return mobileFetch<GraphResponseDTO>(`/workspaces/${workspaceId}/graph${q}`);
  },

  searchNotes(workspaceId: string, q: string) {
    const params = new URLSearchParams({ workspaceId, q, mode: 'hybrid' });
    return mobileFetch<{ results: NoteDTO[]; engine: string }>(`/search?${params.toString()}`);
  },

  async askAiQuestion(
    workspaceId: string,
    question: string
  ): Promise<{ answer: string; sources: AiSourceDTO[] }> {
    const token = getMobileAccessToken();
    const res = await fetch(`${apiBaseUrl}/ai/ask`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ workspaceId, question }),
    });
    if (!res.ok) {
      const errBody = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(errBody.error || `HTTP ${res.status}`);
    }
    const raw = await res.text();
    let answer = '';
    let sources: AiSourceDTO[] = [];
    for (const block of raw.split('\n\n')) {
      let ev = '';
      let data = '';
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) ev = line.slice(6).trim();
        if (line.startsWith('data:')) data += line.slice(5).trim();
      }
      if (!data) continue;
      try {
        const parsed = JSON.parse(data);
        if (ev === 'sources') sources = parsed as AiSourceDTO[];
        if (ev === 'token') answer += String(parsed.text ?? '');
      } catch {
        // Ignore malformed SSE line
      }
    }
    return { answer: answer.trim(), sources };
  },
};
