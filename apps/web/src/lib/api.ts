import type {
  AuditLogDTO,
  BacklinkItemDTO,
  FolderDTO,
  GraphResponseDTO,
  MetadataMutation,
  NoteBlock,
  NoteDTO,
  UsageQuotaDTO,
  UserDTO,
  WorkspaceDTO,
} from '@note/shared-types';

export const API_BASE =
  process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api/v1';

export const WS_BASE =
  process.env.NEXT_PUBLIC_WS_URL || 'ws://localhost:4000/ws/sync';

const REFRESH_STORAGE_KEY = 'noteflow_refresh_token';

// Access token kept strictly in RAM (protected from localStorage XSS scraping)
let inMemoryAccessToken: string | null = null;

export function setTokens(accessToken: string | null, refreshToken?: string | null): void {
  inMemoryAccessToken = accessToken;
  if (typeof window !== 'undefined' && refreshToken !== undefined) {
    if (refreshToken) {
      sessionStorage.setItem(REFRESH_STORAGE_KEY, refreshToken);
    } else {
      sessionStorage.removeItem(REFRESH_STORAGE_KEY);
    }
  }
}

export function getAccessToken(): string | null {
  return inMemoryAccessToken;
}

export function getStoredRefreshToken(): string | null {
  if (typeof window === 'undefined') return null;
  return sessionStorage.getItem(REFRESH_STORAGE_KEY);
}

async function refreshSession(): Promise<boolean> {
  const rt = getStoredRefreshToken();
  if (!rt) return false;
  try {
    const res = await fetch(`${API_BASE}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: rt }),
    });
    if (!res.ok) {
      setTokens(null, null);
      return false;
    }
    const data = (await res.json()) as { accessToken: string; refreshToken: string };
    setTokens(data.accessToken, data.refreshToken);
    return true;
  } catch {
    return false;
  }
}

async function apiFetch<T>(path: string, init: RequestInit = {}, retry = true): Promise<T> {
  const headers = new Headers(init.headers);
  if (!headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (inMemoryAccessToken) {
    headers.set('Authorization', `Bearer ${inMemoryAccessToken}`);
  }

  const res = await fetch(`${API_BASE}${path}`, { ...init, headers });

  if (res.status === 401 && retry && getStoredRefreshToken()) {
    const refreshed = await refreshSession();
    if (refreshed) {
      return apiFetch<T>(path, init, false);
    }
  }

  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || `HTTP ${res.status}`);
  }

  return res.json() as Promise<T>;
}

export const api = {
  async login(email: string, password: string) {
    const data = await apiFetch<{ user: UserDTO; accessToken: string; refreshToken: string }>(
      '/auth/login',
      { method: 'POST', body: JSON.stringify({ email, password }) },
      false
    );
    setTokens(data.accessToken, data.refreshToken);
    return data.user;
  },

  async register(email: string, password: string, fullName: string) {
    const data = await apiFetch<{ user: UserDTO; accessToken: string; refreshToken: string }>(
      '/auth/register',
      { method: 'POST', body: JSON.stringify({ email, password, fullName }) },
      false
    );
    setTokens(data.accessToken, data.refreshToken);
    return data.user;
  },

  async restoreSession(): Promise<UserDTO | null> {
    if (!inMemoryAccessToken && getStoredRefreshToken()) {
      const ok = await refreshSession();
      if (!ok) return null;
    }
    if (!inMemoryAccessToken) return null;
    try {
      const data = await apiFetch<{ user: UserDTO }>('/auth/me');
      return data.user;
    } catch {
      return null;
    }
  },

  async logout() {
    try {
      if (inMemoryAccessToken) {
        await apiFetch('/auth/logout', { method: 'POST' });
      }
    } finally {
      setTokens(null, null);
    }
  },

  getWorkspaces() {
    return apiFetch<{ workspaces: WorkspaceDTO[] }>('/workspaces');
  },

  getWorkspaceData(workspaceId: string) {
    return apiFetch<{ folders: FolderDTO[]; notes: NoteDTO[]; serverTime: string }>(
      `/workspaces/${workspaceId}/data`
    );
  },

  createFolder(payload: {
    workspaceId: string;
    name: string;
    icon?: string;
    color?: string;
    parentId?: string | null;
  }) {
    return apiFetch<{ folder: FolderDTO }>('/folders', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateFolder(
    folderId: string,
    payload: { name?: string; color?: string; deletedAt?: string | null }
  ) {
    return apiFetch<{ folder: FolderDTO }>(`/folders/${folderId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  restoreFolder(folderId: string) {
    return apiFetch<{ folder: FolderDTO }>(`/folders/${folderId}`, {
      method: 'PATCH',
      body: JSON.stringify({ deletedAt: null }),
    });
  },

  deleteFolder(folderId: string, permanent = false) {
    return apiFetch<{ ok: boolean }>(`/folders/${folderId}${permanent ? '?permanent=true' : ''}`, {
      method: 'DELETE',
    });
  },

  emptyTrashedFolders(workspaceId: string) {
    return apiFetch<{ ok: boolean; deletedCount: number }>(
      `/workspaces/${workspaceId}/trash/folders`,
      { method: 'DELETE' }
    );
  },

  createNote(payload: {
    id?: string;
    workspaceId: string;
    folderId?: string | null;
    title: string;
    blocks?: NoteBlock[];
    tags?: string[];
    isEncrypted?: boolean;
    encryptedPayload?: string | null;
  }) {
    return apiFetch<{ note: NoteDTO }>('/notes', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateNoteMetadata(
    noteId: string,
    payload: {
      title?: string;
      folderId?: string | null;
      isPinned?: boolean;
      isArchived?: boolean;
      tags?: string[];
      deletedAt?: string | null;
    }
  ) {
    return apiFetch<{ note: NoteDTO }>(`/notes/${noteId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  saveNoteContent(
    noteId: string,
    payload: {
      title?: string;
      blocks?: NoteBlock[];
      encryptedPayload?: string | null;
    }
  ) {
    return apiFetch<{ note: NoteDTO }>(`/notes/${noteId}/content`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  deleteNote(noteId: string, permanent = false) {
    return apiFetch<{ ok: boolean }>(`/notes/${noteId}${permanent ? '?permanent=true' : ''}`, {
      method: 'DELETE',
    });
  },

  syncMetadataBatch(workspaceId: string, lastSyncedAt: string | null, mutations: MetadataMutation[]) {
    return apiFetch<{
      appliedMutationIds: string[];
      folders: FolderDTO[];
      notes: NoteDTO[];
      serverTime: string;
    }>('/sync/metadata', {
      method: 'POST',
      body: JSON.stringify({ workspaceId, lastSyncedAt, mutations }),
    });
  },

  getBacklinks(noteId: string) {
    return apiFetch<{ linkedMentions: BacklinkItemDTO[] }>(`/notes/${noteId}/backlinks`);
  },

  getGraph(workspaceId: string, centerNoteId?: string | null) {
    const query = centerNoteId ? `?centerNoteId=${encodeURIComponent(centerNoteId)}` : '';
    return apiFetch<GraphResponseDTO>(`/workspaces/${workspaceId}/graph${query}`);
  },

  searchNotes(workspaceId: string, q: string, tag?: string) {
    const params = new URLSearchParams({ workspaceId, q });
    if (tag) params.set('tag', tag);
    return apiFetch<{ results: NoteDTO[] }>(`/search?${params.toString()}`);
  },

  shareNote(noteId: string, enabled: boolean) {
    return apiFetch<{ publicToken: string | null }>(`/notes/${noteId}/share`, {
      method: 'POST',
      body: JSON.stringify({ enabled }),
    });
  },

  getPublicNote(token: string) {
    return apiFetch<{
      id: string;
      title: string;
      blocks: NoteBlock[];
      tags: string[];
      updatedAt: string;
    }>(`/public/notes/${token}`, {}, false);
  },

  getSecurityInfo(workspaceId: string) {
    return apiFetch<{ quota: UsageQuotaDTO | null; auditLogs: AuditLogDTO[] }>(
      `/workspaces/${workspaceId}/security`
    );
  },
};
