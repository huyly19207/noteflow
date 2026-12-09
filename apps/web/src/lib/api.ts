import type {
  AiSourceDTO,
  AiTransformAction,
  AttachmentDTO,
  AuditLogDTO,
  BacklinkItemDTO,
  FolderDTO,
  GraphResponseDTO,
  MetadataMutation,
  NoteBlock,
  NoteDTO,
  NoteShareDTO,
  NoteSuggestionsDTO,
  NoteVersionDTO,
  SharePermission,
  UsageQuotaDTO,
  UserDTO,
  WorkspaceDTO,
  WorkspaceMemberDTO,
  WorkspaceRole,
  WorkspaceType,
} from '@note/shared-types';

export const API_BASE =
  process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api/v1';

export const WS_BASE =
  process.env.NEXT_PUBLIC_WS_URL || 'ws://localhost:4000/ws/sync';

const REFRESH_STORAGE_KEY = 'noteflow_refresh_token';

// Access token kept strictly in RAM (protected from localStorage/sessionStorage XSS scraping).
// On Web (http/https), Refresh Token is stored strictly in an HttpOnly SameSite=Strict cookie set by the API.
// Only Tauri desktop protocol (`tauri:`) uses sessionStorage fallback because cross-origin cookies aren't sent.
let inMemoryAccessToken: string | null = null;

function isTauriWebview(): boolean {
  return typeof window !== 'undefined' && window.location.protocol === 'tauri:';
}

export function setTokens(accessToken: string | null, refreshToken?: string | null): void {
  inMemoryAccessToken = accessToken;
  if (typeof window !== 'undefined' && refreshToken !== undefined) {
    if (isTauriWebview() && refreshToken) {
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
  if (!isTauriWebview()) return null;
  return sessionStorage.getItem(REFRESH_STORAGE_KEY);
}

async function refreshSession(): Promise<boolean> {
  const fallbackRt = getStoredRefreshToken();
  try {
    const res = await fetch(`${API_BASE}/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(fallbackRt ? { refreshToken: fallbackRt } : {}),
    });
    if (!res.ok) {
      setTokens(null, null);
      return false;
    }
    const data = (await res.json()) as { accessToken: string; refreshToken?: string };
    setTokens(data.accessToken, data.refreshToken ?? null);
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

  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    credentials: 'include',
    headers,
  });

  if (res.status === 401 && retry) {
    const refreshed = await refreshSession();
    if (refreshed) {
      return apiFetch<T>(path, init, false);
    }
  }

  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string; requires2fa?: boolean };
    const err = new Error(errBody.error || `HTTP ${res.status}`) as Error & { requires2fa?: boolean };
    if (errBody.requires2fa) err.requires2fa = true;
    throw err;
  }

  return res.json() as Promise<T>;
}

export const api = {
  async login(email: string, password: string, totpCode?: string) {
    const data = await apiFetch<{ user: UserDTO; accessToken: string; refreshToken: string }>(
      '/auth/login',
      { method: 'POST', body: JSON.stringify({ email, password, ...(totpCode ? { totpCode } : {}) }) },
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
    if (!inMemoryAccessToken) {
      const ok = await refreshSession();
      if (!ok) return null;
    }
    try {
      const data = await apiFetch<{ user: UserDTO }>('/auth/me');
      return data.user;
    } catch {
      return null;
    }
  },

  setup2fa() {
    return apiFetch<{ secret: string; otpauthUri: string }>('/auth/2fa/setup', {
      method: 'POST',
    });
  },

  verify2fa(code: string) {
    return apiFetch<{ ok: boolean; totpEnabled: boolean; backupCodes?: string[] }>('/auth/2fa/verify', {
      method: 'POST',
      body: JSON.stringify({ code }),
    });
  },

  disable2fa(code: string) {
    return apiFetch<{ ok: boolean; totpEnabled: boolean }>('/auth/2fa/disable', {
      method: 'POST',
      body: JSON.stringify({ code }),
    });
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

  getWorkspaceData(workspaceId: string, summary = false) {
    const q = summary ? '?summary=true' : '';
    return apiFetch<{ folders: FolderDTO[]; notes: NoteDTO[]; serverTime: string }>(
      `/workspaces/${workspaceId}/data${q}`
    );
  },

  getNote(noteId: string) {
    return apiFetch<{ note: NoteDTO; access: string }>(`/notes/${noteId}`);
  },

  createWsTicket(noteId: string) {
    return apiFetch<{ ticket: string; expiresAt: string }>('/ws/ticket', {
      method: 'POST',
      body: JSON.stringify({ noteId }),
    });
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

  searchNotes(
    workspaceId: string,
    q: string,
    tag?: string,
    mode: 'hybrid' | 'fulltext' | 'semantic' = 'hybrid'
  ) {
    const params = new URLSearchParams({ workspaceId, q, mode });
    if (tag) params.set('tag', tag);
    return apiFetch<{ results: NoteDTO[]; mode: string; engine: string }>(
      `/search?${params.toString()}`
    );
  },

  async askAiStream(
    payload: {
      workspaceId: string;
      question: string;
      history?: { role: 'user' | 'assistant'; content: string }[];
    },
    handlers: {
      onSources?: (sources: AiSourceDTO[]) => void;
      onToken?: (text: string) => void;
      onDone?: (info: { quota?: UsageQuotaDTO | null; provider?: string }) => void;
    }
  ): Promise<void> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (inMemoryAccessToken) headers.Authorization = `Bearer ${inMemoryAccessToken}`;
    const res = await fetch(`${API_BASE}/ai/ask`, {
      method: 'POST',
      credentials: 'include',
      headers,
      body: JSON.stringify(payload),
    });
    if (!res.ok || !res.body) {
      const errBody = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(errBody.error || `HTTP ${res.status}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let sepIdx: number;
      while ((sepIdx = buffer.indexOf('\n\n')) !== -1) {
        const rawBlock = buffer.slice(0, sepIdx);
        buffer = buffer.slice(sepIdx + 2);
        let eventName = 'message';
        let dataLine = '';
        for (const line of rawBlock.split('\n')) {
          if (line.startsWith('event:')) eventName = line.slice(6).trim();
          if (line.startsWith('data:')) dataLine += line.slice(5).trim();
        }
        if (!dataLine) continue;
        try {
          const parsed = JSON.parse(dataLine);
          if (eventName === 'sources') handlers.onSources?.(parsed as AiSourceDTO[]);
          else if (eventName === 'token') handlers.onToken?.(String(parsed.text ?? ''));
          else if (eventName === 'done') handlers.onDone?.(parsed);
        } catch {
          // Ignore malformed SSE chunk
        }
      }
    }
  },

  transformAi(payload: {
    workspaceId: string;
    noteId?: string;
    text?: string;
    action: AiTransformAction;
  }) {
    return apiFetch<{
      result: string;
      suggestedTags: string[];
      actionItems: string[];
      tokensUsed: number;
      quota: UsageQuotaDTO | null;
      provider: string;
    }>('/ai/transform', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getNoteSuggestions(noteId: string) {
    return apiFetch<NoteSuggestionsDTO>(`/notes/${noteId}/suggestions`);
  },

  importMarkdownFiles(
    workspaceId: string,
    files: { fileName: string; content: string }[],
    folderId?: string | null
  ) {
    return apiFetch<{ importedCount: number; notes: NoteDTO[] }>(
      `/workspaces/${workspaceId}/import/markdown`,
      {
        method: 'POST',
        body: JSON.stringify({ files, folderId: folderId ?? null }),
      }
    );
  },

  async exportNoteDocument(noteId: string, format: 'markdown' | 'html' | 'pdf-html'): Promise<string> {
    const headers: Record<string, string> = {};
    if (inMemoryAccessToken) headers.Authorization = `Bearer ${inMemoryAccessToken}`;
    const res = await fetch(`${API_BASE}/notes/${noteId}/export?format=${format}`, {
      credentials: 'include',
      headers,
    });
    if (!res.ok) {
      const errBody = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(errBody.error || `HTTP ${res.status}`);
    }
    return res.text();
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

  createWorkspace(name: string, type: WorkspaceType = 'TEAM') {
    return apiFetch<{ workspace: WorkspaceDTO }>('/workspaces', {
      method: 'POST',
      body: JSON.stringify({ name, type }),
    });
  },

  getWorkspaceMembers(workspaceId: string) {
    return apiFetch<{ members: WorkspaceMemberDTO[] }>(`/workspaces/${workspaceId}/members`);
  },

  inviteWorkspaceMember(workspaceId: string, email: string, role: 'ADMIN' | 'MEMBER' = 'MEMBER') {
    return apiFetch<{ member: WorkspaceMemberDTO }>(`/workspaces/${workspaceId}/members`, {
      method: 'POST',
      body: JSON.stringify({ email, role }),
    });
  },

  updateWorkspaceMemberRole(workspaceId: string, userId: string, role: WorkspaceRole) {
    return apiFetch<{ member: WorkspaceMemberDTO }>(
      `/workspaces/${workspaceId}/members/${userId}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ role }),
      }
    );
  },

  removeWorkspaceMember(workspaceId: string, userId: string) {
    return apiFetch<{ ok: boolean }>(`/workspaces/${workspaceId}/members/${userId}`, {
      method: 'DELETE',
    });
  },

  getNoteVersions(noteId: string) {
    return apiFetch<{ versions: NoteVersionDTO[] }>(`/notes/${noteId}/versions`);
  },

  restoreNoteVersion(noteId: string, versionId: string) {
    return apiFetch<{ note: NoteDTO }>(`/notes/${noteId}/versions/${versionId}/restore`, {
      method: 'POST',
    });
  },

  getNoteShares(noteId: string) {
    return apiFetch<{ shares: NoteShareDTO[] }>(`/notes/${noteId}/shares`);
  },

  shareNoteWithUser(
    noteId: string,
    sharedWithEmail: string,
    permission: SharePermission = 'VIEW',
    expiresAt?: string | null
  ) {
    return apiFetch<{ share: NoteShareDTO }>(`/notes/${noteId}/share`, {
      method: 'POST',
      body: JSON.stringify({ sharedWithEmail, permission, expiresAt }),
    });
  },

  revokeNoteShare(noteId: string, shareId: string) {
    return apiFetch<{ ok: boolean }>(`/notes/${noteId}/shares/${shareId}`, {
      method: 'DELETE',
    });
  },

  requestAttachmentUpload(payload: {
    noteId: string;
    fileName: string;
    mimeType: string;
    fileSize: number;
  }) {
    return apiFetch<{
      attachment: AttachmentDTO;
      attachmentId: string;
      storageKey: string;
      uploadUrl: string;
      expiresAt: string;
    }>('/attachments/presigned-url', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  confirmAttachmentUpload(attachmentId: string) {
    return apiFetch<{ attachment: AttachmentDTO; downloadUrl: string; expiresAt?: string }>(
      `/attachments/${attachmentId}/confirm`,
      {
        method: 'POST',
      }
    );
  },

  refreshAttachmentSignedUrl(attachmentId: string) {
    return apiFetch<{ attachmentId: string; downloadUrl: string; expiresAt: string }>(
      `/attachments/${attachmentId}/signed-url`
    );
  },

  getNoteAttachments(noteId: string) {
    return apiFetch<{ attachments: AttachmentDTO[] }>(`/notes/${noteId}/attachments`);
  },

  deleteAttachment(attachmentId: string) {
    return apiFetch<{ ok: boolean }>(`/attachments/${attachmentId}`, {
      method: 'DELETE',
    });
  },
};
