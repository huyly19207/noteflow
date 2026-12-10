'use client';

import React, {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import dynamic from 'next/dynamic';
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
import { blocksToMarkdown, blocksToPlainText } from '@note/editor-core';
import * as Y from 'yjs';
import {
  createOfflineStore,
  createYjsDoc,
  CURRENT_LOCAL_SCHEMA_VERSION,
  decodeAwarenessPayload,
  decodeSyncFrame,
  encodeSyncFrame,
  enqueueMutation,
  migrateLocalSnapshot,
  MSG_AWARENESS,
  MSG_SYNC_STEP_1,
  MSG_SYNC_STEP_2,
  MSG_YJS_UPDATE,
  readBlocksFromYDoc,
  writeBlocksToYDoc,
  type OfflineStorageAdapter,
  type PeerAwarenessState,
} from '@note/sync-engine';
import {
  Brain,
  Check,
  ChevronDown,
  Cloud,
  Command,
  Download,
  FileText,
  Folder,
  FolderPlus,
  History,
  Lock,
  LogOut,
  Menu,
  Moon,
  MoreHorizontal,
  Network,
  Palette,
  PanelLeftClose,
  PanelRightOpen,
  PenTool,
  Pin,
  Plus,
  RefreshCw,
  Rocket,
  RotateCcw,
  Search,
  Share2,
  Shield,
  Sparkles,
  Sun,
  Trash2,
  Upload,
  Users,
  WifiOff,
  Workflow,
  X,
} from 'lucide-react';
import { api, getAccessToken, WS_BASE } from '@/lib/api';
import { BlockEditor } from './BlockEditor';

const GraphView = dynamic(() => import('./GraphView').then((m) => m.GraphView), {
  ssr: false,
  loading: () => (
    <div className="p-4 text-xs text-[var(--text-muted)] text-center">Đang tải Knowledge Graph...</div>
  ),
});

const AiAssistantPanel = dynamic(
  () => import('./AiAssistantPanel').then((m) => m.AiAssistantPanel),
  {
    ssr: false,
    loading: () => (
      <div className="p-4 text-xs text-[var(--text-muted)] text-center">Đang tải Trợ lý AI RAG...</div>
    ),
  }
);

const VersionHistoryModal = dynamic(
  () => import('./VersionHistoryModal').then((m) => m.VersionHistoryModal),
  { ssr: false }
);

const TeamMembersModal = dynamic(
  () => import('./TeamMembersModal').then((m) => m.TeamMembersModal),
  { ssr: false }
);

const Security2faModal = dynamic(
  () => import('./Security2faModal').then((m) => m.Security2faModal),
  { ssr: false }
);

const WhiteboardEditor = dynamic(
  () => import('./WhiteboardEditor').then((m) => m.WhiteboardEditor),
  {
    ssr: false,
    loading: () => (
      <div className="h-full flex items-center justify-center text-xs text-[var(--text-muted)]">
        Đang khởi tạo Bảng trắng viết vẽ...
      </div>
    ),
  }
);

const DiagramEditor = dynamic(
  () => import('./DiagramEditor').then((m) => m.DiagramEditor),
  {
    ssr: false,
    loading: () => (
      <div className="h-full flex items-center justify-center text-xs text-[var(--text-muted)]">
        Đang khởi tạo Trình tạo biểu đồ (draw.io)...
      </div>
    ),
  }
);

function isWhiteboardNote(note: Pick<NoteDTO, 'blocks'> | null | undefined): boolean {
  return Boolean(note && Array.isArray(note.blocks) && note.blocks.some((b) => b.type === 'whiteboard'));
}

function isDiagramNote(note: Pick<NoteDTO, 'blocks'> | null | undefined): boolean {
  return Boolean(note && Array.isArray(note.blocks) && note.blocks.some((b) => b.type === 'diagram'));
}

const FOLDER_COLORS_26 = [
  '#FBBF24', '#F59E0B', '#EA580C', '#EF4444', '#E11D48', '#EC4899',
  '#D946EF', '#A855F7', '#8B5CF6', '#6366F1', '#4F46E5', '#3B82F6',
  '#0EA5E9', '#06B6D4', '#14B8A6', '#10B981', '#22C55E', '#84CC16',
  '#EAB308', '#F97316', '#FB7185', '#C084FC', '#60A5FA', '#2DD4BF',
  '#94A3B8', '#F4F4F5',
];

// Feature flag: set NEXT_PUBLIC_ENABLE_AI_RAG=true in Vercel env to re-enable AI RAG tab anytime
const ENABLE_AI_RAG = process.env.NEXT_PUBLIC_ENABLE_AI_RAG === 'true';

export function NoteWorkspaceApp() {
  // Auth
  const [user, setUser] = useState<UserDTO | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('demo@noteflow.app');
  const [password, setPassword] = useState('Demo@123456');
  const [fullName, setFullName] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [requires2fa, setRequires2fa] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Theme & Layout
  const [darkMode, setDarkMode] = useState(true);
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [rightTab, setRightTab] = useState<'graph' | 'ai' | 'security'>('graph');
  const importMdInputRef = useRef<HTMLInputElement | null>(null);
  const [commandOpen, setCommandOpen] = useState(false);
  const [commandQuery, setCommandQuery] = useState('');
  const deferredCommandQuery = useDeferredValue(commandQuery);

  // Smooth inline folder creator, + Ghi chú menu & workspace switcher
  const [wsDropdownOpen, setWsDropdownOpen] = useState(false);
  const wsDropdownRef = useRef<HTMLDivElement | null>(null);
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const createMenuRef = useRef<HTMLDivElement | null>(null);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const mobileMoreRef = useRef<HTMLDivElement | null>(null);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [newFolderColor, setNewFolderColor] = useState('#FBBF24');
  const newFolderInputRef = useRef<HTMLInputElement | null>(null);

  // Workspace Data
  const [workspaces, setWorkspaces] = useState<WorkspaceDTO[]>([]);
  const [activeWsId, setActiveWsId] = useState<string | null>(null);
  const [folders, setFolders] = useState<FolderDTO[]>([]);
  const [notes, setNotes] = useState<NoteDTO[]>([]);
  const [activeNoteId, setActiveNoteId] = useState<string | null>(null);
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [showTrash, setShowTrash] = useState(false);

  // Knowledge Graph & Backlinks
  const [backlinks, setBacklinks] = useState<BacklinkItemDTO[]>([]);
  const [graph, setGraph] = useState<GraphResponseDTO>({ nodes: [], edges: [] });
  const [graphMode, setGraphMode] = useState<'local' | 'global'>('global');

  // Offline-first (IndexedDB) & Realtime Yjs Sync
  const [simulatedOffline, setSimulatedOffline] = useState(false);
  const [syncState, setSyncState] = useState<'synced' | 'syncing' | 'offline'>('synced');
  const [pendingQueue, setPendingQueue] = useState<MetadataMutation[]>([]);
  const [livePeersCount, setLivePeersCount] = useState(1);
  const [remotePeers, setRemotePeers] = useState<PeerAwarenessState[]>([]);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const offlineStoreRef = useRef<OfflineStorageAdapter | null>(null);
  const yDocRef = useRef<Y.Doc | null>(null);
  const yDocNoteIdRef = useRef<string | null>(null);
  const notesRef = useRef<NoteDTO[]>(notes);
  notesRef.current = notes;

  const getOfflineStore = useCallback(() => {
    if (!offlineStoreRef.current) {
      offlineStoreRef.current = createOfflineStore();
    }
    return offlineStoreRef.current;
  }, []);

  // Security Audit & Modals
  const [quota, setQuota] = useState<UsageQuotaDTO | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogDTO[]>([]);
  const [shareModalNote, setShareModalNote] = useState<NoteDTO | null>(null);
  const [directShareEmail, setDirectShareEmail] = useState('');
  const [directSharePerm, setDirectSharePerm] = useState<'VIEW' | 'COMMENT' | 'EDIT'>('VIEW');
  const [versionModalOpen, setVersionModalOpen] = useState(false);
  const [membersModalOpen, setMembersModalOpen] = useState(false);
  const [totpModalOpen, setTotpModalOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3200);
  };

  // Sync dark class
  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  useEffect(() => {
    if (creatingFolder) {
      setTimeout(() => newFolderInputRef.current?.focus(), 60);
    }
  }, [creatingFolder]);

  // Responsive initial panel state:
  // - Laptop (>= 1024px): full 3-column desktop layout
  // - iPad/Tablet (768px - 1023px): desktop layout with Left Sidebar open & Right Drawer toggleable
  // - Phone (< 768px): full-screen editor/whiteboard with slide-over Left & Right drawers
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (window.innerWidth < 768) {
      setLeftOpen(false);
      setRightOpen(false);
    } else if (window.innerWidth < 1024) {
      setLeftOpen(true);
      setRightOpen(false);
    }
  }, []);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (wsDropdownRef.current && !wsDropdownRef.current.contains(e.target as Node)) {
        setWsDropdownOpen(false);
      }
      if (createMenuRef.current && !createMenuRef.current.contains(e.target as Node)) {
        setCreateMenuOpen(false);
      }
      if (mobileMoreRef.current && !mobileMoreRef.current.contains(e.target as Node)) {
        setMobileMoreOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  // Keyboard shortcuts (Ctrl/Cmd + K, Ctrl/Cmd + G, Ctrl/Cmd + \)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandOpen((v) => !v);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'g') {
        e.preventDefault();
        setRightOpen(true);
        setRightTab('graph');
      } else if ((e.metaKey || e.ctrlKey) && e.key === '\\') {
        e.preventDefault();
        setLeftOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Restore session on mount
  useEffect(() => {
    (async () => {
      const restored = await api.restoreSession();
      if (restored) {
        setUser(restored);
      }
      setAuthLoading(false);
    })();
  }, []);

  // Save offline cache into IndexedDB whenever notes/folders/queue change
  useEffect(() => {
    if (!activeWsId) return;
    const snapshot = migrateLocalSnapshot({
      schemaVersion: CURRENT_LOCAL_SCHEMA_VERSION,
      lastSyncedAt: new Date().toISOString(),
      pendingMutations: pendingQueue,
      notes: notes as unknown as Record<string, unknown>[],
      folders: folders as unknown as Record<string, unknown>[],
    });
    void getOfflineStore()
      .saveWorkspaceSnapshot(activeWsId, snapshot)
      .catch(() => {
        // Ignore storage quota errors
      });
  }, [activeWsId, notes, folders, pendingQueue, getOfflineStore]);

  const loadWorkspaceData = useCallback(async (wsId: string) => {
    // Instant local-first hydration from IndexedDB before/during network fetch
    try {
      const cached = await getOfflineStore().getWorkspaceSnapshot(wsId);
      if (cached && cached.notes.length > 0) {
        setFolders(cached.folders as unknown as FolderDTO[]);
        setNotes(cached.notes as unknown as NoteDTO[]);
        if (cached.pendingMutations.length > 0) {
          setPendingQueue(cached.pendingMutations);
        }
      }
    } catch {
      // Ignore IndexedDB read failures
    }

    try {
      const data = await api.getWorkspaceData(wsId);
      setFolders(data.folders);
      setNotes(data.notes);
      const firstActive = data.notes.find((n) => !n.deletedAt);
      setActiveNoteId((prev) =>
        prev && data.notes.some((n) => n.id === prev) ? prev : firstActive?.id ?? null
      );
      setSyncState('synced');
    } catch {
      const cached = await getOfflineStore().getWorkspaceSnapshot(wsId).catch(() => null);
      if (cached) {
        setFolders(cached.folders as unknown as FolderDTO[]);
        setNotes(cached.notes as unknown as NoteDTO[]);
        setPendingQueue(cached.pendingMutations);
        setSyncState('offline');
      }
    }
  }, [getOfflineStore]);

  // Load workspaces after login
  useEffect(() => {
    if (!user) return;
    (async () => {
      const res = await api.getWorkspaces();
      setWorkspaces(res.workspaces);
      if (res.workspaces.length > 0) {
        const firstId = res.workspaces[0].id;
        setActiveWsId(firstId);
        await loadWorkspaceData(firstId);
      }
    })();
  }, [user, loadWorkspaceData]);

  // Refresh Graph, Backlinks & Security Audit
  const refreshGraphAndBacklinks = useCallback(async () => {
    if (!activeWsId || simulatedOffline) return;
    try {
      const [graphData, secData] = await Promise.all([
        api.getGraph(activeWsId, graphMode === 'local' ? activeNoteId : null),
        api.getSecurityInfo(activeWsId),
      ]);
      setGraph(graphData);
      setQuota(secData.quota);
      setAuditLogs(secData.auditLogs);

      if (activeNoteId) {
        const bl = await api.getBacklinks(activeNoteId);
        setBacklinks(bl.linkedMentions);
      } else {
        setBacklinks([]);
      }
    } catch {
      // Ignore when offline
    }
  }, [activeWsId, activeNoteId, graphMode, simulatedOffline]);

  useEffect(() => {
    void refreshGraphAndBacklinks();
  }, [refreshGraphAndBacklinks]);

  // Yjs CRDT Local IndexedDB Hydration + Binary WebSocket Realtime Sync & Awareness
  useEffect(() => {
    if (!activeNoteId) {
      yDocRef.current?.destroy();
      yDocRef.current = null;
      yDocNoteIdRef.current = null;
      wsRef.current?.close();
      wsRef.current = null;
      setLivePeersCount(1);
      setRemotePeers([]);
      return;
    }

    let cancelled = false;
    const currentNote = notesRef.current.find((n) => n.id === activeNoteId);
    const isEncrypted = Boolean(currentNote?.isEncrypted);

    const doc = createYjsDoc();
    yDocRef.current?.destroy();
    yDocRef.current = doc;
    yDocNoteIdRef.current = activeNoteId;

    const store = getOfflineStore();

    void (async () => {
      if (!isEncrypted) {
        const cachedYjs = await store.getYjsState(activeNoteId).catch(() => null);
        if (cancelled) return;
        if (cachedYjs && cachedYjs.byteLength > 0) {
          Y.applyUpdate(doc, cachedYjs, 'indexeddb');
          const hydratedBlocks = readBlocksFromYDoc(doc);
          if (hydratedBlocks.length > 0 && simulatedOffline) {
            setNotes((prev) =>
              prev.map((n) =>
                n.id === activeNoteId
                  ? { ...n, blocks: hydratedBlocks, plainText: blocksToPlainText(hydratedBlocks) }
                  : n
              )
            );
          }
        } else if (currentNote && currentNote.blocks.length > 0) {
          writeBlocksToYDoc(doc, currentNote.blocks);
          void store.saveYjsState(activeNoteId, Y.encodeStateAsUpdate(doc));
        }
      }

      const token = getAccessToken();
      if (cancelled || !token || simulatedOffline) {
        wsRef.current?.close();
        wsRef.current = null;
        setLivePeersCount(1);
        setRemotePeers([]);
        return;
      }

      // Request single-use 30s WebSocket handshake ticket (never leaks JWT in URL query logs!)
      let wsEndpoint = '';
      try {
        const { ticket } = await api.createWsTicket(activeNoteId);
        if (cancelled) return;
        wsEndpoint = `${WS_BASE}?ticket=${encodeURIComponent(ticket)}&noteId=${encodeURIComponent(activeNoteId)}`;
      } catch {
        return;
      }

      const ws = new WebSocket(wsEndpoint);
      ws.binaryType = 'arraybuffer';
      wsRef.current = ws;

      ws.onopen = () => {
        if (!isEncrypted) {
          ws.send(encodeSyncFrame(MSG_SYNC_STEP_1, Y.encodeStateVector(doc)));
        }
      };

      ws.onmessage = (event) => {
        if (event.data instanceof ArrayBuffer) {
          const frame = decodeSyncFrame(event.data);
          if (!frame) return;

          if (frame.type === MSG_AWARENESS) {
            const peers = decodeAwarenessPayload(frame.payload);
            setRemotePeers(peers);
            setLivePeersCount(Math.max(1, peers.length));
            return;
          }

          if (isEncrypted) return;

          if (frame.type === MSG_SYNC_STEP_1) {
            const diff = Y.encodeStateAsUpdate(doc, frame.payload);
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(encodeSyncFrame(MSG_SYNC_STEP_2, diff));
            }
            return;
          }

          if (frame.type === MSG_SYNC_STEP_2 || frame.type === MSG_YJS_UPDATE) {
            try {
              Y.applyUpdate(doc, frame.payload, 'remote');
              const mergedBlocks = readBlocksFromYDoc(doc);
              void store.saveYjsState(activeNoteId, Y.encodeStateAsUpdate(doc));
              if (mergedBlocks.length > 0) {
                setNotes((prev) =>
                  prev.map((n) =>
                    n.id === activeNoteId
                      ? {
                          ...n,
                          blocks: mergedBlocks,
                          plainText: blocksToPlainText(mergedBlocks),
                        }
                      : n
                  )
                );
              }
            } catch {
              // Ignore malformed CRDT update
            }
          }
          return;
        }

        if (typeof event.data === 'string') {
          try {
            const msg = JSON.parse(event.data) as {
              type: string;
              peers?: PeerAwarenessState[];
            };
            if (msg.type === 'presence' && Array.isArray(msg.peers)) {
              setLivePeersCount(Math.max(1, msg.peers.length));
              setRemotePeers(msg.peers);
            } else if (msg.type === 'note-updated' && activeWsId) {
              void loadWorkspaceData(activeWsId);
            }
          } catch {
            // Ignore malformed message
          }
        }
      };
    })();

    return () => {
      cancelled = true;
      wsRef.current?.close();
      wsRef.current = null;
      doc.destroy();
    };
  }, [activeNoteId, simulatedOffline, activeWsId, loadWorkspaceData, getOfflineStore]);

  // Flush Offline Delta Sync Queue when returning Online
  useEffect(() => {
    if (simulatedOffline || pendingQueue.length === 0 || !activeWsId) return;
    (async () => {
      try {
        setSyncState('syncing');
        const res = await api.syncMetadataBatch(activeWsId, null, pendingQueue);
        setPendingQueue([]);
        setFolders(res.folders);
        setNotes(res.notes);
        setSyncState('synced');
        showToast(`Đã đồng bộ ${res.appliedMutationIds.length} thay đổi Offline lên Server!`);
        void refreshGraphAndBacklinks();
      } catch {
        setSyncState('offline');
      }
    })();
  }, [simulatedOffline, pendingQueue, activeWsId, refreshGraphAndBacklinks]);

  const activeNote = useMemo(
    () => notes.find((n) => n.id === activeNoteId) ?? null,
    [notes, activeNoteId]
  );

  const activeFolders = useMemo(
    () => folders.filter((f) => !f.deletedAt),
    [folders]
  );

  const trashedFolders = useMemo(
    () => folders.filter((f) => Boolean(f.deletedAt)),
    [folders]
  );

  const visibleNotes = useMemo(() => {
    return notes.filter((n) => {
      if (showTrash) return Boolean(n.deletedAt);
      if (n.deletedAt) return false;
      if (selectedFolderId && n.folderId !== selectedFolderId) return false;
      if (selectedTag && !n.tags.includes(selectedTag)) return false;
      return true;
    });
  }, [notes, showTrash, selectedFolderId, selectedTag]);

  const allTags = useMemo(() => {
    const map = new Map<string, number>();
    for (const n of notes) {
      if (n.deletedAt) continue;
      for (const t of n.tags) {
        map.set(t, (map.get(t) ?? 0) + 1);
      }
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [notes]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    try {
      const loggedUser =
        authMode === 'login'
          ? await api.login(email, password, requires2fa ? totpCode.trim() : undefined)
          : await api.register(email, password, fullName);
      setRequires2fa(false);
      setTotpCode('');
      setUser(loggedUser);
    } catch (err) {
      const typed = err as Error & { requires2fa?: boolean };
      if (typed.requires2fa) {
        setRequires2fa(true);
      }
      setAuthError(typed instanceof Error ? typed.message : 'Đăng nhập thất bại');
    }
  };

  const handleQuickDemoLogin = async () => {
    setAuthError(null);
    try {
      const loggedUser = await api.login('demo@noteflow.app', 'Demo@123456');
      setUser(loggedUser);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Không kết nối được tới API Server (cổng 4000)');
    }
  };

  const handleCreateNote = async (
    isEncrypted = false,
    initialTitle?: string,
    noteKind: 'text' | 'whiteboard' | 'diagram' = 'text'
  ) => {
    if (!activeWsId) return;
    setCreateMenuOpen(false);
    const isBoard = !isEncrypted && noteKind === 'whiteboard';
    const isDiagram = !isEncrypted && noteKind === 'diagram';
    const title =
      initialTitle ||
      (isEncrypted
        ? 'Ghi chú mật E2EE'
        : isBoard
          ? 'Bảng trắng mới'
          : isDiagram
            ? 'Biểu đồ mới'
            : 'Ghi chú mới');
    const localId = crypto.randomUUID();
    const now = new Date().toISOString();
    const initialBlocks: NoteBlock[] = isEncrypted
      ? []
      : isBoard
        ? [
            {
              id: `wb_${Date.now()}`,
              type: 'whiteboard',
              content: JSON.stringify({ version: 1, paper: 'dots', strokes: [] }),
            },
          ]
        : isDiagram
          ? [
              {
                id: `dia_${Date.now()}`,
                type: 'diagram',
                content: JSON.stringify({
                  version: 1,
                  showGrid: true,
                  snapToGrid: true,
                  nodes: [],
                  edges: [],
                }),
              },
            ]
          : [{ id: `blk_${Date.now()}`, type: 'paragraph', content: '' }];

    const closeLeftOnPhone = () => {
      if (typeof window !== 'undefined' && window.innerWidth < 768) {
        setLeftOpen(false);
      }
    };

    if (simulatedOffline) {
      const offlineNote: NoteDTO = {
        id: localId,
        workspaceId: activeWsId,
        folderId: selectedFolderId,
        authorId: user?.id || 'offline',
        title,
        blocks: initialBlocks,
        plainText: isBoard
          ? 'Bảng trắng viết vẽ (Whiteboard)'
          : isDiagram
            ? 'Biểu đồ (Diagram)'
            : '',
        tags: [],
        isEncrypted,
        encryptedPayload: null,
        isPinned: false,
        isArchived: false,
        publicToken: null,
        version: 1,
        deletedAt: null,
        createdAt: now,
        updatedAt: now,
      };
      setNotes((prev) => [offlineNote, ...prev]);
      setActiveNoteId(localId);
      setShowTrash(false);
      closeLeftOnPhone();
      setPendingQueue((q) =>
        enqueueMutation(q, {
          clientMutationId: crypto.randomUUID(),
          entityType: 'note',
          operation: 'upsert',
          entityId: localId,
          workspaceId: activeWsId,
          clientTimestamp: now,
          payload: { title, folderId: selectedFolderId, blocks: initialBlocks, isEncrypted },
        })
      );
      setSyncState('offline');
      return;
    }

    const res = await api.createNote({
      id: localId,
      workspaceId: activeWsId,
      folderId: selectedFolderId,
      title,
      blocks: initialBlocks,
      isEncrypted,
    });
    setNotes((prev) => [res.note, ...prev]);
    setActiveNoteId(res.note.id);
    setShowTrash(false);
    closeLeftOnPhone();
    void refreshGraphAndBacklinks();
  };

  const handleCreateFolder = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = newFolderName.trim();
    if (!activeWsId || !trimmed) return;

    const chosenColor = newFolderColor || '#FBBF24';
    setNewFolderName('');
    setNewFolderColor('#FBBF24');
    setCreatingFolder(false);

    if (simulatedOffline) {
      const folderId = crypto.randomUUID();
      const now = new Date().toISOString();
      const offlineFolder: FolderDTO = {
        id: folderId,
        workspaceId: activeWsId,
        parentId: null,
        name: trimmed,
        icon: '📁',
        color: chosenColor,
        sortOrder: folders.length,
        version: 1,
        deletedAt: null,
        updatedAt: now,
      };
      setFolders((prev) => [...prev, offlineFolder]);
      setPendingQueue((q) =>
        enqueueMutation(q, {
          clientMutationId: crypto.randomUUID(),
          entityType: 'folder',
          operation: 'upsert',
          entityId: folderId,
          workspaceId: activeWsId,
          clientTimestamp: now,
          payload: { name: trimmed, icon: '📁', color: chosenColor },
        })
      );
      setSyncState('offline');
      return;
    }

    const res = await api.createFolder({
      workspaceId: activeWsId,
      name: trimmed,
      icon: '📁',
      color: chosenColor,
    });
    setFolders((prev) => [...prev, res.folder]);
    showToast(`Đã tạo thư mục "${trimmed}"`);
  };

  const handleDeleteFolder = async (folder: FolderDTO) => {
    if (!activeWsId) return;
    if (selectedFolderId === folder.id) {
      setSelectedFolderId(null);
    }

    if (simulatedOffline) {
      const now = new Date().toISOString();
      setFolders((prev) =>
        prev.map((f) => (f.id === folder.id ? { ...f, deletedAt: now, updatedAt: now } : f))
      );
      setNotes((prev) =>
        prev.map((n) => (n.folderId === folder.id ? { ...n, folderId: null } : n))
      );
      setPendingQueue((q) =>
        enqueueMutation(q, {
          clientMutationId: crypto.randomUUID(),
          entityType: 'folder',
          operation: 'delete',
          entityId: folder.id,
          workspaceId: activeWsId,
          clientTimestamp: now,
          payload: { deletedAt: now },
        })
      );
      setSyncState('offline');
      return;
    }

    await api.deleteFolder(folder.id, false);
    const now = new Date().toISOString();
    setFolders((prev) =>
      prev.map((f) => (f.id === folder.id ? { ...f, deletedAt: now, updatedAt: now } : f))
    );
    setNotes((prev) =>
      prev.map((n) => (n.folderId === folder.id ? { ...n, folderId: null } : n))
    );
    showToast(`Đã chuyển thư mục "${folder.name}" vào Thùng rác`);
  };

  const handleRestoreFolder = async (folder: FolderDTO) => {
    if (simulatedOffline && activeWsId) {
      const now = new Date().toISOString();
      setFolders((prev) =>
        prev.map((f) => (f.id === folder.id ? { ...f, deletedAt: null, updatedAt: now } : f))
      );
      setPendingQueue((q) =>
        enqueueMutation(q, {
          clientMutationId: crypto.randomUUID(),
          entityType: 'folder',
          operation: 'upsert',
          entityId: folder.id,
          workspaceId: activeWsId,
          clientTimestamp: now,
          payload: { name: folder.name, deletedAt: null },
        })
      );
      return;
    }
    const res = await api.restoreFolder(folder.id);
    setFolders((prev) => prev.map((f) => (f.id === folder.id ? res.folder : f)));
    showToast(`Đã khôi phục thư mục "${folder.name}"`);
  };

  const handlePermanentDeleteFolder = async (folder: FolderDTO) => {
    if (simulatedOffline) {
      showToast('Vui lòng kết nối mạng để xóa vĩnh viễn thư mục');
      return;
    }
    await api.deleteFolder(folder.id, true);
    setFolders((prev) => prev.filter((f) => f.id !== folder.id));
    showToast(`Đã xóa hoàn toàn thư mục "${folder.name}"`);
  };

  const handleEmptyTrashedFolders = async () => {
    if (!activeWsId) return;
    if (simulatedOffline) {
      showToast('Vui lòng kết nối mạng để xóa hoàn toàn thư mục');
      return;
    }
    const res = await api.emptyTrashedFolders(activeWsId);
    setFolders((prev) => prev.filter((f) => !f.deletedAt));
    showToast(`Đã xóa hoàn toàn ${res.deletedCount} thư mục trong thùng rác`);
  };

  const handlePermanentDeleteNote = async (note: NoteDTO) => {
    if (simulatedOffline) {
      showToast('Vui lòng kết nối mạng để xóa vĩnh viễn ghi chú');
      return;
    }
    await api.deleteNote(note.id, true);
    setNotes((prev) => prev.filter((n) => n.id !== note.id));
    if (activeNoteId === note.id) setActiveNoteId(null);
    showToast('Đã xóa hoàn toàn ghi chú');
    void refreshGraphAndBacklinks();
  };

  const persistActiveNoteContent = (
    targetNote: NoteDTO,
    nextTitle: string,
    nextBlocks: NoteBlock[],
    encryptedPayload?: string | null
  ) => {
    if (!activeWsId) return;
    const now = new Date().toISOString();

    setNotes((prev) =>
      prev.map((n) =>
        n.id === targetNote.id
          ? {
              ...n,
              title: nextTitle,
              blocks: targetNote.isEncrypted ? [] : nextBlocks,
              plainText: targetNote.isEncrypted ? '' : blocksToPlainText(nextBlocks),
              encryptedPayload:
                encryptedPayload !== undefined ? encryptedPayload : n.encryptedPayload,
              updatedAt: now,
            }
          : n
      )
    );

    // Sync local Yjs CRDT doc -> IndexedDB + immediate binary WebSocket broadcast
    if (!targetNote.isEncrypted && yDocRef.current && yDocNoteIdRef.current === targetNote.id) {
      const doc = yDocRef.current;
      const beforeSv = Y.encodeStateVector(doc);
      writeBlocksToYDoc(doc, nextBlocks);
      const fullState = Y.encodeStateAsUpdate(doc);
      void getOfflineStore().saveYjsState(targetNote.id, fullState);

      if (!simulatedOffline && wsRef.current?.readyState === WebSocket.OPEN) {
        const delta = Y.encodeStateAsUpdate(doc, beforeSv);
        wsRef.current.send(encodeSyncFrame(MSG_YJS_UPDATE, delta));
      }
    }

    if (simulatedOffline) {
      setSyncState('offline');
      setPendingQueue((q) =>
        enqueueMutation(q, {
          clientMutationId: crypto.randomUUID(),
          entityType: 'note',
          operation: 'upsert',
          entityId: targetNote.id,
          workspaceId: activeWsId,
          clientTimestamp: now,
          payload: {
            title: nextTitle,
            blocks: targetNote.isEncrypted ? [] : nextBlocks,
            encryptedPayload:
              encryptedPayload !== undefined ? encryptedPayload : targetNote.encryptedPayload,
          },
        })
      );
      return;
    }

    setSyncState('syncing');
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(async () => {
      try {
        const res = await api.saveNoteContent(targetNote.id, {
          title: nextTitle,
          blocks: targetNote.isEncrypted ? undefined : nextBlocks,
          encryptedPayload: targetNote.isEncrypted ? encryptedPayload : undefined,
        });
        setNotes((prev) =>
          prev.map((n) => {
            if (n.id !== res.note.id) return n;
            return {
              ...res.note,
              title: n.updatedAt > now ? n.title : res.note.title,
            };
          })
        );
        setSyncState('synced');
        wsRef.current?.send(JSON.stringify({ type: 'note-updated', noteId: targetNote.id }));
        void refreshGraphAndBacklinks();
      } catch {
        setSyncState('offline');
      }
    }, 450);
  };

  const handleNavigateNoteByTitle = async (title: string) => {
    const found = notes.find(
      (n) => !n.deletedAt && n.title.trim().toLowerCase() === title.trim().toLowerCase()
    );
    if (found) {
      setActiveNoteId(found.id);
      setShowTrash(false);
      return;
    }
    await handleCreateNote(false, title);
    showToast(`Đã tạo ghi chú mới từ WikiLink: [[${title}]]`);
  };

  const handleTrashOrRestore = async (note: NoteDTO, restore = false) => {
    if (simulatedOffline && activeWsId) {
      const now = new Date().toISOString();
      setNotes((prev) =>
        prev.map((n) => (n.id === note.id ? { ...n, deletedAt: restore ? null : now } : n))
      );
      setPendingQueue((q) =>
        enqueueMutation(q, {
          clientMutationId: crypto.randomUUID(),
          entityType: 'note',
          operation: restore ? 'upsert' : 'delete',
          entityId: note.id,
          workspaceId: activeWsId,
          clientTimestamp: now,
          payload: { deletedAt: restore ? null : now },
        })
      );
      return;
    }

    if (restore) {
      const res = await api.updateNoteMetadata(note.id, { deletedAt: null });
      setNotes((prev) => prev.map((n) => (n.id === note.id ? res.note : n)));
      showToast('Đã khôi phục ghi chú');
    } else {
      await api.deleteNote(note.id, false);
      setNotes((prev) =>
        prev.map((n) => (n.id === note.id ? { ...n, deletedAt: new Date().toISOString() } : n))
      );
      showToast('Đã chuyển vào Thùng rác');
    }
    void refreshGraphAndBacklinks();
  };

  const handleExportMarkdown = () => {
    if (!activeNote) return;
    if (activeNote.isEncrypted) {
      showToast('Không thể xuất trực tiếp ghi chú đang khóa E2EE');
      return;
    }
    const md = blocksToMarkdown(activeNote.title, activeNote.blocks);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeNote.title.replace(/[^a-zA-Z0-9\u00C0-\u1EFF_-]/g, '_')}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportSafePdfHtml = async () => {
    if (!activeNote || simulatedOffline) return;
    if (activeNote.isEncrypted) {
      showToast('Không thể xuất trực tiếp ghi chú đang khóa E2EE');
      return;
    }
    try {
      const html = await api.exportNoteDocument(activeNote.id, 'pdf-html');
      const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank', 'noopener,noreferrer');
      setTimeout(() => URL.revokeObjectURL(url), 15_000);
      showToast('Đã tạo bản xem in PDF an toàn (đã chặn XSS & SSRF)');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Không thể xuất bản in PDF');
    }
  };

  const handleImportMarkdownFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (!activeWsId || fileList.length === 0) return;
    if (simulatedOffline) {
      showToast('Cần kết nối Online để nhập file Markdown (.md)');
      return;
    }
    try {
      const files = await Promise.all(
        fileList.slice(0, 30).map(async (f) => ({
          fileName: f.name,
          content: await f.text(),
        }))
      );
      const res = await api.importMarkdownFiles(activeWsId, files, selectedFolderId);
      await loadWorkspaceData(activeWsId);
      if (res.notes[0]) setActiveNoteId(res.notes[0].id);
      void refreshGraphAndBacklinks();
      showToast(`Đã nhập ${res.importedCount} ghi chú Markdown (Obsidian) thành công!`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Nhập Markdown thất bại');
    }
  };

  if (authLoading) {
    return (
      <div className="h-screen flex items-center justify-center text-sm text-[var(--text-muted)]">
        Đang khôi phục phiên làm việc an toàn...
      </div>
    );
  }

  // AUTH SCREEN
  if (!user) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-[var(--bg-primary)]">
        <div className="w-full max-w-md rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-7 shadow-2xl">
          <div className="flex items-center justify-between mb-6">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-[var(--accent)] text-white flex items-center justify-center font-bold">
                N
              </div>
              <div>
                <h1 className="font-bold text-lg leading-tight">NoteFlow</h1>
                <p className="text-xs text-[var(--text-muted)]">
                  Hybrid Notion + Obsidian · Second Brain
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              className="p-2 rounded-lg hover:bg-[var(--bg-elevated)]"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>

          <button
            type="button"
            onClick={handleQuickDemoLogin}
            className="w-full mb-5 py-2.5 px-4 rounded-xl bg-[var(--accent)] text-white font-medium text-sm hover:opacity-90 transition flex items-center justify-center gap-2 shadow-sm"
          >
            <Sparkles className="w-4 h-4" />
            Đăng nhập nhanh Tài khoản Demo
          </button>

          <div className="relative mb-5 text-center">
            <hr className="border-[var(--border-subtle)]" />
            <span className="px-2 text-[11px] text-[var(--text-muted)] bg-[var(--bg-sidebar)] relative -top-2.5">
              hoặc dùng tài khoản riêng
            </span>
          </div>

          <form onSubmit={handleAuthSubmit} className="space-y-3">
            {authMode === 'register' && (
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Họ và tên"
                className="w-full px-3.5 py-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-primary)] text-sm outline-none focus:border-[var(--accent)]"
              />
            )}
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Email"
              className="w-full px-3.5 py-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-primary)] text-sm outline-none focus:border-[var(--accent)]"
            />
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Mật khẩu (tối thiểu 8 ký tự, 1 hoa, 1 số)"
              className="w-full px-3.5 py-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-primary)] text-sm outline-none focus:border-[var(--accent)]"
            />
            {authMode === 'login' && requires2fa && (
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                required
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value)}
                placeholder="Nhập mã xác thực 2FA (6 chữ số)"
                className="w-full px-3.5 py-2.5 rounded-xl border border-emerald-500/60 bg-[var(--bg-primary)] font-mono text-sm outline-none focus:border-emerald-500"
              />
            )}
            {authError && <p className="text-xs text-red-500">{authError}</p>}
            <button
              type="submit"
              className="w-full py-2.5 px-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] font-medium text-sm hover:opacity-90"
            >
              {authMode === 'login' ? 'Đăng nhập' : 'Tạo tài khoản bảo mật'}
            </button>
          </form>

          <div className="mt-4 text-center text-xs text-[var(--text-muted)]">
            {authMode === 'login' ? 'Chưa có tài khoản?' : 'Đã có tài khoản?'}{' '}
            <button
              type="button"
              onClick={() => setAuthMode((m) => (m === 'login' ? 'register' : 'login'))}
              className="text-[var(--accent)] font-medium hover:underline"
            >
              {authMode === 'login' ? 'Đăng ký ngay' : 'Đăng nhập'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const commandResults = notes.filter(
    (n) =>
      !n.deletedAt &&
      (n.title.toLowerCase().includes(deferredCommandQuery.toLowerCase()) ||
        n.plainText.toLowerCase().includes(deferredCommandQuery.toLowerCase()))
  );

  // MAIN WORKSPACE SHELL (Laptop & iPad 3-Column Layout + Phone Slide-Over Drawers)
  return (
    <div className="h-screen flex flex-col overflow-hidden bg-[var(--bg-primary)]">
      <div className="relative flex flex-1 w-full overflow-hidden bg-[var(--bg-primary)] flex-row">
        {/* Phone backdrop when side drawers are open */}
        {(leftOpen || rightOpen) && (
          <div
            onClick={() => {
              setLeftOpen(false);
              setRightOpen(false);
            }}
            className="md:hidden fixed inset-0 z-30 bg-black/50 backdrop-blur-[1px]"
          />
        )}

        {/* LEFT SIDEBAR (Desktop & iPad inline; Phone slide-over drawer) */}
        {leftOpen && (
          <aside className="fixed md:static inset-y-0 left-0 z-40 w-64 shrink-0 border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)] flex flex-col h-full select-none shadow-2xl md:shadow-none">
            {/* Custom Sleek Workspace Switcher */}
            <div ref={wsDropdownRef} className="relative p-2.5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-1.5">
              <button
                type="button"
                onClick={() => setWsDropdownOpen((o) => !o)}
                className="flex-1 min-w-0 px-2 py-1.5 rounded-xl hover:bg-[var(--bg-elevated)] transition flex items-center justify-between gap-2 text-left"
              >
                <span className="flex items-center gap-2 min-w-0">
                  <span className="w-6 h-6 rounded-lg bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center shrink-0">
                    {(workspaces.find((w) => w.id === activeWsId)?.type ?? 'PERSONAL') === 'PERSONAL' ? (
                      <Brain className="w-3.5 h-3.5" />
                    ) : (
                      <Rocket className="w-3.5 h-3.5" />
                    )}
                  </span>
                  <span className="text-xs font-semibold truncate">
                    {workspaces.find((w) => w.id === activeWsId)?.name || 'Workspace'}
                  </span>
                </span>
                <ChevronDown
                  className={`w-3.5 h-3.5 text-[var(--text-muted)] shrink-0 transition-transform duration-200 ${
                    wsDropdownOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>
              <button
                type="button"
                onClick={() => setLeftOpen(false)}
                title="Thu gọn Sidebar (Ctrl+\)"
                className="p-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] shrink-0"
              >
                <PanelLeftClose className="w-4 h-4" />
              </button>

              {wsDropdownOpen && (
                <div className="animate-folder-in absolute left-2.5 right-2.5 top-13 z-40 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-primary)]/95 backdrop-blur-md shadow-2xl p-1.5 space-y-1">
                  <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    Chọn không gian làm việc
                  </div>
                  {workspaces.map((ws) => {
                    const isSelected = ws.id === activeWsId;
                    return (
                      <button
                        key={ws.id}
                        type="button"
                        onClick={() => {
                          setActiveWsId(ws.id);
                          setSelectedFolderId(null);
                          setSelectedTag(null);
                          setShowTrash(false);
                          setWsDropdownOpen(false);
                          void loadWorkspaceData(ws.id);
                        }}
                        className={`w-full px-2.5 py-2 rounded-lg flex items-center justify-between gap-2 text-left transition ${
                          isSelected
                            ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                            : 'hover:bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                        }`}
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          <span
                            className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 ${
                              isSelected
                                ? 'bg-[var(--accent)] text-white'
                                : 'bg-[var(--bg-elevated)] text-[var(--text-muted)]'
                            }`}
                          >
                            {ws.type === 'PERSONAL' ? (
                              <Brain className="w-3.5 h-3.5" />
                            ) : (
                              <Rocket className="w-3.5 h-3.5" />
                            )}
                          </span>
                          <span className="min-w-0">
                            <span className="block text-xs font-medium truncate">{ws.name}</span>
                            <span className="block text-[10px] text-[var(--text-muted)]">
                              {ws.type === 'PERSONAL' ? 'Cá nhân' : 'Làm việc nhóm'}
                            </span>
                          </span>
                        </span>
                        {isSelected && <Check className="w-3.5 h-3.5 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Quick Command & Create Actions */}
            <div className="p-2.5 space-y-1.5">
              <button
                type="button"
                onClick={() => setCommandOpen(true)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-primary)] text-xs text-[var(--text-muted)] flex items-center justify-between hover:border-[var(--accent)]"
              >
                <span className="flex items-center gap-1.5">
                  <Search className="w-3.5 h-3.5" /> Tìm kiếm nhanh...
                </span>
                <kbd className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg-elevated)]">⌘K</kbd>
              </button>

              <div ref={createMenuRef} className="relative grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setCreateMenuOpen((o) => !o)}
                  className="px-2 py-1.5 rounded-lg bg-[var(--accent)] text-white text-xs font-medium flex items-center justify-center gap-1 hover:opacity-90"
                >
                  <Plus className="w-3.5 h-3.5" /> Ghi chú
                  <ChevronDown
                    className={`w-3 h-3 transition-transform duration-150 ${
                      createMenuOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>
                <button
                  type="button"
                  onClick={() => void handleCreateNote(true)}
                  title="Tạo ghi chú mã hóa AES-256-GCM tại trình duyệt"
                  className="px-2 py-1.5 rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-400 text-xs font-medium flex items-center justify-center gap-1 hover:bg-amber-500/25"
                >
                  <Lock className="w-3.5 h-3.5" /> E2EE
                </button>

                {createMenuOpen && (
                  <div className="animate-folder-in absolute left-0 right-0 top-10 z-50 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-primary)] shadow-2xl p-1.5 space-y-1">
                    <button
                      type="button"
                      onClick={() => void handleCreateNote(false, undefined, 'text')}
                      className="w-full px-2.5 py-2 rounded-lg hover:bg-[var(--bg-elevated)] flex items-center gap-2.5 text-left transition"
                    >
                      <span className="w-7 h-7 rounded-lg bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center shrink-0">
                        <FileText className="w-3.5 h-3.5" />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-xs font-semibold text-[var(--text-primary)]">
                          Ghi chú văn bản
                        </span>
                        <span className="block text-[10px] text-[var(--text-muted)] truncate">
                          Block Editor, Code, Toán, WikiLinks
                        </span>
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleCreateNote(false, undefined, 'whiteboard')}
                      className="w-full px-2.5 py-2 rounded-lg hover:bg-[var(--bg-elevated)] flex items-center gap-2.5 text-left transition"
                    >
                      <span className="w-7 h-7 rounded-lg bg-emerald-500/15 text-emerald-500 flex items-center justify-center shrink-0">
                        <PenTool className="w-3.5 h-3.5" />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-xs font-semibold text-[var(--text-primary)]">
                          Bảng trắng / Viết vẽ
                        </span>
                        <span className="block text-[10px] text-[var(--text-muted)] truncate">
                          Viết tay, bút cảm ứng, tô màu, tẩy
                        </span>
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleCreateNote(false, undefined, 'diagram')}
                      className="w-full px-2.5 py-2 rounded-lg hover:bg-[var(--bg-elevated)] flex items-center gap-2.5 text-left transition"
                    >
                      <span className="w-7 h-7 rounded-lg bg-sky-500/15 text-sky-500 flex items-center justify-center shrink-0">
                        <Workflow className="w-3.5 h-3.5" />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-xs font-semibold text-[var(--text-primary)]">
                          Biểu đồ (draw.io)
                        </span>
                        <span className="block text-[10px] text-[var(--text-muted)] truncate">
                          Flowchart, sơ đồ hệ thống, mũi tên
                        </span>
                      </span>
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Scrollable Nav: Folders, Notes, Tags */}
            <div className="flex-1 overflow-y-auto px-2 py-1 space-y-4">
              {/* Folders */}
              <div>
                <div className="flex items-center justify-between px-2 mb-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  <span>Thư mục</span>
                  <button
                    type="button"
                    onClick={() => setCreatingFolder((v) => !v)}
                    className={`p-1 rounded-md transition-all duration-200 hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] ${
                      creatingFolder ? 'bg-[var(--accent-soft)] text-[var(--accent)] rotate-12' : ''
                    }`}
                    title="Tạo thư mục mới"
                  >
                    <FolderPlus className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Smooth Animated Inline Folder Creator with 26 Colors + Custom Picker */}
                <div
                  className={`overflow-hidden transition-all duration-300 ease-out ${
                    creatingFolder
                      ? 'max-h-72 opacity-100 translate-y-0 mb-2'
                      : 'max-h-0 opacity-0 -translate-y-1 pointer-events-none'
                  }`}
                >
                  <form
                    onSubmit={(e) => void handleCreateFolder(e)}
                    className="p-2.5 rounded-xl border border-[var(--accent)]/40 bg-[var(--bg-primary)] shadow-md space-y-2.5"
                  >
                    <div className="flex items-center gap-2">
                      <Folder
                        className="w-4 h-4 shrink-0 transition-colors"
                        style={{
                          color: newFolderColor,
                          fill: `${newFolderColor}33`,
                        }}
                      />
                      <input
                        ref={newFolderInputRef}
                        type="text"
                        value={newFolderName}
                        onChange={(e) => setNewFolderName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            setCreatingFolder(false);
                            setNewFolderName('');
                          }
                        }}
                        placeholder="Tên thư mục mới..."
                        className="flex-1 min-w-0 bg-transparent text-xs outline-none"
                      />
                    </div>

                    {/* 26 Preset Colors + 1 Custom Color Picker */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[10px] text-[var(--text-muted)]">
                        <span>Chọn màu thư mục (26 màu + tự chọn)</span>
                        <span className="font-mono uppercase">{newFolderColor}</span>
                      </div>
                      <div className="grid grid-cols-9 gap-1">
                        {FOLDER_COLORS_26.map((hex) => {
                          const active = newFolderColor.toLowerCase() === hex.toLowerCase();
                          return (
                            <button
                              key={hex}
                              type="button"
                              onClick={() => setNewFolderColor(hex)}
                              title={`Chọn màu ${hex}`}
                              className={`w-5 h-5 rounded-full transition-transform hover:scale-110 ${
                                active
                                  ? 'ring-2 ring-[var(--text-primary)] ring-offset-1 ring-offset-[var(--bg-primary)] scale-110'
                                  : 'opacity-85 hover:opacity-100'
                              }`}
                              style={{ backgroundColor: hex }}
                            />
                          );
                        })}
                        <label
                          title="Bảng màu tự chọn"
                          className="w-5 h-5 rounded-full cursor-pointer flex items-center justify-center ring-1 ring-[var(--border-subtle)] hover:scale-110 transition-transform"
                          style={{
                            background:
                              'conic-gradient(#ef4444, #f59e0b, #22c55e, #3b82f6, #a855f7, #ef4444)',
                          }}
                        >
                          <Palette className="w-3 h-3 text-white drop-shadow" />
                          <input
                            type="color"
                            value={newFolderColor}
                            onChange={(e) => setNewFolderColor(e.target.value)}
                            className="sr-only"
                          />
                        </label>
                      </div>
                    </div>

                    <div className="flex items-center justify-end gap-1 pt-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          setCreatingFolder(false);
                          setNewFolderName('');
                        }}
                        className="px-2 py-0.5 rounded-md text-[11px] text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] flex items-center gap-0.5"
                      >
                        <X className="w-3 h-3" /> Hủy
                      </button>
                      <button
                        type="submit"
                        disabled={!newFolderName.trim()}
                        className="px-2.5 py-0.5 rounded-md text-[11px] font-medium bg-[var(--accent)] text-white hover:opacity-90 disabled:opacity-40 flex items-center gap-0.5 transition"
                      >
                        <Check className="w-3 h-3" /> Tạo
                      </button>
                    </div>
                  </form>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setSelectedFolderId(null);
                    setSelectedTag(null);
                    setShowTrash(false);
                  }}
                  className={`w-full text-left px-2 py-1 rounded-md text-xs flex items-center gap-2 transition-colors ${
                    !selectedFolderId && !selectedTag && !showTrash
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                      : 'hover:bg-[var(--bg-elevated)]'
                  }`}
                >
                  <FileText className="w-3.5 h-3.5 shrink-0" /> Tất cả ghi chú
                </button>
                {activeFolders.map((folder) => (
                  <div
                    key={folder.id}
                    onClick={() => {
                      setSelectedFolderId(folder.id);
                      setSelectedTag(null);
                      setShowTrash(false);
                    }}
                    className={`group animate-folder-in w-full text-left px-2 py-1 rounded-md text-xs flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                      selectedFolderId === folder.id
                        ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                        : 'hover:bg-[var(--bg-elevated)]'
                    }`}
                  >
                    <span className="flex items-center gap-2 truncate">
                      {(folder.color || folder.icon === '📁') && (
                        <Folder
                          className="w-3.5 h-3.5 shrink-0"
                          style={{
                            color: folder.color || '#FBBF24',
                            fill: `${folder.color || '#FBBF24'}33`,
                          }}
                        />
                      )}
                      <span className="truncate">{folder.name}</span>
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDeleteFolder(folder);
                      }}
                      title="Xóa thư mục vào Thùng rác"
                      className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:text-red-500 transition-opacity shrink-0"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>

              {/* Trash Folders Section (when viewing Trash) */}
              {showTrash && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between px-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    <span>Thư mục đã xóa ({trashedFolders.length})</span>
                  </div>
                  {trashedFolders.length > 0 && (
                    <button
                      type="button"
                      onClick={() => void handleEmptyTrashedFolders()}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-red-500/12 border border-red-500/30 text-red-500 hover:bg-red-500/20 text-[11px] font-medium flex items-center justify-center gap-1.5 transition"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Xóa hoàn toàn các thư mục
                    </button>
                  )}
                  <div className="space-y-0.5">
                    {trashedFolders.map((folder) => (
                      <div
                        key={folder.id}
                        className="group flex items-center justify-between px-2 py-1.5 rounded-md text-xs text-[var(--text-muted)] hover:bg-[var(--bg-elevated)]"
                      >
                        <span className="flex items-center gap-2 truncate">
                          {(folder.color || folder.icon === '📁') && (
                            <Folder
                              className="w-3.5 h-3.5 shrink-0 opacity-75"
                              style={{
                                color: folder.color || '#FBBF24',
                                fill: `${folder.color || '#FBBF24'}22`,
                              }}
                            />
                          )}
                          <span className="truncate line-through">{folder.name}</span>
                        </span>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handleRestoreFolder(folder)}
                            title="Khôi phục thư mục"
                            className="p-0.5 hover:text-emerald-500"
                          >
                            <RotateCcw className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handlePermanentDeleteFolder(folder)}
                            title="Xóa hoàn toàn thư mục này"
                            className="p-0.5 hover:text-red-500"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Notes List */}
              <div>
                <div className="px-2 mb-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  {showTrash ? `Ghi chú đã xóa (${visibleNotes.length})` : `Ghi chú (${visibleNotes.length})`}
                </div>
                <div className="space-y-0.5">
                  {visibleNotes.map((n) => (
                    <div
                      key={n.id}
                      onClick={() => {
                        setActiveNoteId(n.id);
                        if (typeof window !== 'undefined' && window.innerWidth < 768) {
                          setLeftOpen(false);
                        }
                      }}
                      className={`group flex items-center justify-between px-2 py-1.5 rounded-md text-xs cursor-pointer ${
                        activeNoteId === n.id
                          ? 'bg-[var(--bg-elevated)] font-medium text-[var(--text-primary)]'
                          : 'text-[var(--text-muted)] hover:bg-[var(--bg-elevated)]'
                      }`}
                    >
                      <span className="flex items-center gap-1.5 truncate">
                        {n.isEncrypted ? (
                          <Lock className="w-3 h-3 text-amber-500 shrink-0" />
                        ) : isWhiteboardNote(n) ? (
                          <PenTool className="w-3 h-3 text-emerald-500 shrink-0" />
                        ) : isDiagramNote(n) ? (
                          <Workflow className="w-3 h-3 text-sky-500 shrink-0" />
                        ) : n.isPinned ? (
                          <Pin className="w-3 h-3 text-[var(--accent)] shrink-0" />
                        ) : (
                          <FileText className="w-3 h-3 shrink-0" />
                        )}
                        <span className="truncate">
                          {n.title || <span className="italic opacity-60">Chưa có tiêu đề</span>}
                        </span>
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleTrashOrRestore(n, showTrash);
                          }}
                          title={showTrash ? 'Khôi phục' : 'Xóa vào Thùng rác'}
                          className="opacity-0 group-hover:opacity-100 p-0.5 hover:text-emerald-500"
                        >
                          {showTrash ? (
                            <RotateCcw className="w-3 h-3" />
                          ) : (
                            <Trash2 className="w-3 h-3 hover:text-red-500" />
                          )}
                        </button>
                        {showTrash && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handlePermanentDeleteNote(n);
                            }}
                            title="Xóa hoàn toàn ghi chú"
                            className="opacity-0 group-hover:opacity-100 p-0.5 hover:text-red-500"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Tags */}
              {allTags.length > 0 && (
                <div>
                  <div className="px-2 mb-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    Thẻ (#Tags)
                  </div>
                  <div className="flex flex-wrap gap-1 px-2">
                    {allTags.map(([tag, count]) => (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => {
                          setSelectedTag((prev) => (prev === tag ? null : tag));
                          setShowTrash(false);
                        }}
                        className={`px-2 py-0.5 rounded-full text-[11px] ${
                          selectedTag === tag
                            ? 'bg-[var(--accent)] text-white'
                            : 'bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        #{tag} ({count})
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Footer Controls */}
            <div className="p-2.5 border-t border-[var(--border-subtle)] space-y-1 text-xs">
              <button
                type="button"
                onClick={() => {
                  setRightOpen(true);
                  setRightTab('graph');
                  setGraphMode('global');
                }}
                className="w-full px-2 py-1.5 rounded-md hover:bg-[var(--bg-elevated)] flex items-center gap-2"
              >
                <Network className="w-3.5 h-3.5 text-[var(--accent)]" /> Global Graph View
              </button>
              <button
                type="button"
                onClick={() => {
                  setRightOpen(true);
                  setRightTab('security');
                }}
                className="w-full px-2 py-1.5 rounded-md hover:bg-[var(--bg-elevated)] flex items-center gap-2"
              >
                <Shield className="w-3.5 h-3.5 text-emerald-500" /> Bảo mật & Audit Logs
              </button>
              <button
                type="button"
                onClick={() => setShowTrash((v) => !v)}
                className={`w-full px-2 py-1.5 rounded-md flex items-center gap-2 ${
                  showTrash ? 'bg-red-500/10 text-red-500' : 'hover:bg-[var(--bg-elevated)]'
                }`}
              >
                <Trash2 className="w-3.5 h-3.5" /> Thùng rác
              </button>

              <div className="pt-1.5 mt-1.5 border-t border-[var(--border-subtle)] flex items-center justify-between px-1">
                <span className="truncate text-[11px] text-[var(--text-muted)]">{user.email}</span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setDarkMode((d) => !d)}
                    className="p-1 rounded hover:bg-[var(--bg-elevated)]"
                    title="Đổi giao diện Sáng/Tối"
                  >
                    {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await api.logout();
                      await getOfflineStore().clearAll().catch(() => {});
                      yDocRef.current?.destroy();
                      yDocRef.current = null;
                      setNotes([]);
                      setFolders([]);
                      setPendingQueue([]);
                      setUser(null);
                    }}
                    className="p-1 rounded hover:bg-[var(--bg-elevated)] text-red-500"
                    title="Đăng xuất, thu hồi phiên & xóa sạch dữ liệu cục bộ (IndexedDB)"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          </aside>
        )}

        {/* MAIN CONTENT AREA */}
        <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
          {/* Topbar */}
          <header className="h-12 shrink-0 border-b border-[var(--border-subtle)] px-3 sm:px-4 flex items-center justify-between gap-2 bg-[var(--bg-primary)]">
            <div className="flex items-center gap-2 min-w-0">
              {!leftOpen && (
                <button
                  type="button"
                  onClick={() => setLeftOpen(true)}
                  className="p-1.5 rounded-md hover:bg-[var(--bg-elevated)]"
                >
                  <Menu className="w-4 h-4" />
                </button>
              )}
              <span className="text-xs font-medium truncate text-[var(--text-muted)]">
                {activeNote ? activeNote.title || 'Chưa có tiêu đề' : 'Chọn hoặc tạo ghi chú'}
              </span>
            </div>

            {/* Hidden shared Markdown import input (used by both Desktop & Mobile menu) */}
            <input
              ref={importMdInputRef}
              type="file"
              accept=".md,text/markdown"
              multiple
              onChange={(e) => void handleImportMarkdownFiles(e)}
              className="hidden"
            />

            {/* Compact Phone Actions (< 768px): clean sync dot + single ⋯ menu */}
            <div ref={mobileMoreRef} className="relative flex md:hidden items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setSimulatedOffline((o) => !o)}
                title={
                  simulatedOffline || syncState === 'offline'
                    ? `Offline (${pendingQueue.length})`
                    : syncState === 'syncing'
                      ? 'Đang đồng bộ'
                      : 'Đã lưu'
                }
                className={`p-1.5 rounded-full border transition ${
                  simulatedOffline || syncState === 'offline'
                    ? 'border-amber-500/40 bg-amber-500/10 text-amber-500'
                    : syncState === 'syncing'
                      ? 'border-indigo-500/40 bg-indigo-500/10 text-[var(--accent)]'
                      : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-500'
                }`}
              >
                {simulatedOffline || syncState === 'offline' ? (
                  <WifiOff className="w-3.5 h-3.5" />
                ) : syncState === 'syncing' ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Cloud className="w-3.5 h-3.5" />
                )}
              </button>

              <button
                type="button"
                onClick={() => setMobileMoreOpen((v) => !v)}
                title="Tùy chọn khác"
                className="p-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-primary)]"
              >
                <MoreHorizontal className="w-4 h-4" />
              </button>

              {mobileMoreOpen && (
                <div className="animate-folder-in absolute right-0 top-10 z-50 w-52 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-primary)] shadow-2xl p-1.5 space-y-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMoreOpen(false);
                      setRightOpen(true);
                    }}
                    className="w-full px-2.5 py-2 rounded-lg hover:bg-[var(--bg-elevated)] flex items-center gap-2 text-left"
                  >
                    <Network className="w-3.5 h-3.5 text-[var(--accent)]" /> Graph & Bảo mật
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMoreOpen(false);
                      setMembersModalOpen(true);
                    }}
                    className="w-full px-2.5 py-2 rounded-lg hover:bg-[var(--bg-elevated)] flex items-center justify-between text-left"
                  >
                    <span className="flex items-center gap-2">
                      <Users className="w-3.5 h-3.5 text-[var(--accent)]" /> Thành viên
                    </span>
                    <span className="text-[11px] text-[var(--text-muted)]">{livePeersCount}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMoreOpen(false);
                      importMdInputRef.current?.click();
                    }}
                    className="w-full px-2.5 py-2 rounded-lg hover:bg-[var(--bg-elevated)] flex items-center gap-2 text-left"
                  >
                    <Upload className="w-3.5 h-3.5 text-[var(--text-muted)]" /> Nhập file .md
                  </button>
                  {activeNote && !activeNote.isEncrypted && (
                    <>
                      <div className="my-1 border-t border-[var(--border-subtle)]" />
                      <button
                        type="button"
                        onClick={() => {
                          setMobileMoreOpen(false);
                          setVersionModalOpen(true);
                        }}
                        className="w-full px-2.5 py-2 rounded-lg hover:bg-[var(--bg-elevated)] flex items-center gap-2 text-left"
                      >
                        <History className="w-3.5 h-3.5 text-[var(--text-muted)]" /> Lịch sử phiên bản
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMobileMoreOpen(false);
                          setShareModalNote(activeNote);
                        }}
                        className="w-full px-2.5 py-2 rounded-lg hover:bg-[var(--bg-elevated)] flex items-center gap-2 text-left"
                      >
                        <Share2 className="w-3.5 h-3.5 text-[var(--text-muted)]" /> Chia sẻ (Share)
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMobileMoreOpen(false);
                          handleExportMarkdown();
                        }}
                        className="w-full px-2.5 py-2 rounded-lg hover:bg-[var(--bg-elevated)] flex items-center gap-2 text-left"
                      >
                        <Download className="w-3.5 h-3.5 text-[var(--text-muted)]" /> Xuất Markdown
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMobileMoreOpen(false);
                          void handleExportSafePdfHtml();
                        }}
                        className="w-full px-2.5 py-2 rounded-lg hover:bg-[var(--bg-elevated)] flex items-center gap-2 text-left"
                      >
                        <FileText className="w-3.5 h-3.5 text-[var(--text-muted)]" /> Xuất PDF
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Full Laptop & iPad Actions (>= 768px) */}
            <div className="hidden md:flex items-center gap-1.5 shrink-0">
              {/* Simulate Offline Mode Toggle */}
              <button
                type="button"
                onClick={() => setSimulatedOffline((o) => !o)}
                title="Bấm để giả lập mất mạng / có mạng (Test Offline-first Sync)"
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border transition ${
                  simulatedOffline || syncState === 'offline'
                    ? 'border-amber-500/40 bg-amber-500/10 text-amber-500'
                    : syncState === 'syncing'
                      ? 'border-indigo-500/40 bg-indigo-500/10 text-[var(--accent)]'
                      : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                }`}
              >
                {simulatedOffline || syncState === 'offline' ? (
                  <>
                    <WifiOff className="w-3 h-3" />
                    Offline ({pendingQueue.length})
                  </>
                ) : syncState === 'syncing' ? (
                  <>
                    <RefreshCw className="w-3 h-3 animate-spin" />
                    Đang đồng bộ
                  </>
                ) : (
                  <>
                    <Cloud className="w-3 h-3" />
                    Đã lưu
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => setMembersModalOpen(true)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:text-[var(--text-primary)] shrink-0"
                title="Quản lý thành viên Workspace (RBAC) · Số người đang online"
              >
                <Users className="w-3 h-3 text-[var(--accent)]" /> {livePeersCount}
              </button>

              <button
                type="button"
                onClick={() => importMdInputRef.current?.click()}
                title="Nhập ghi chú từ Obsidian / Markdown (.md)"
                className="px-2 py-1 rounded-md text-xs hover:bg-[var(--bg-elevated)] flex items-center gap-1 text-[var(--text-muted)]"
              >
                <Upload className="w-3.5 h-3.5" />
                <span className="hidden lg:inline">Nhập .md</span>
              </button>

              {activeNote && !activeNote.isEncrypted && (
                <>
                  <button
                    type="button"
                    onClick={() => setVersionModalOpen(true)}
                    title="Xem & khôi phục lịch sử phiên bản"
                    className="px-2 py-1 rounded-md text-xs hover:bg-[var(--bg-elevated)] flex items-center gap-1 text-[var(--text-muted)]"
                  >
                    <History className="w-3.5 h-3.5" />
                    <span className="hidden lg:inline">Lịch sử</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShareModalNote(activeNote)}
                    className="px-2.5 py-1 rounded-md text-xs hover:bg-[var(--bg-elevated)] flex items-center gap-1"
                  >
                    <Share2 className="w-3.5 h-3.5" /> Share
                  </button>
                  <button
                    type="button"
                    onClick={handleExportMarkdown}
                    title="Xuất ra Markdown (.md)"
                    className="p-1.5 rounded-md hover:bg-[var(--bg-elevated)]"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportSafePdfHtml()}
                    title="Xuất HTML / In PDF an toàn (Chặn XSS & SSRF)"
                    className="px-2 py-1 rounded-md text-xs hover:bg-[var(--bg-elevated)] text-[var(--text-muted)]"
                  >
                    PDF
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={() => setRightOpen((r) => !r)}
                title="Đóng/mở bảng Graph & Bảo mật"
                className="p-1.5 rounded-md hover:bg-[var(--bg-elevated)]"
              >
                <PanelRightOpen className="w-4 h-4" />
              </button>
            </div>
          </header>

          {/* Editor, Whiteboard, or Diagram Body */}
          <main
            className={`flex-1 ${
              activeNote && (isWhiteboardNote(activeNote) || isDiagramNote(activeNote))
                ? 'overflow-hidden'
                : 'overflow-y-auto'
            }`}
          >
            {activeNote ? (
              isWhiteboardNote(activeNote) ? (
                <WhiteboardEditor
                  note={activeNote}
                  darkMode={darkMode}
                  onChangeTitle={(title) =>
                    persistActiveNoteContent(activeNote, title, activeNote.blocks)
                  }
                  onSaveBlocks={(blocks) =>
                    persistActiveNoteContent(activeNote, activeNote.title, blocks, null)
                  }
                  onAddTag={async (tag) => {
                    const updatedTags = Array.from(new Set([...activeNote.tags, tag]));
                    setNotes((prev) =>
                      prev.map((n) => (n.id === activeNote.id ? { ...n, tags: updatedTags } : n))
                    );
                    if (!simulatedOffline) {
                      await api.updateNoteMetadata(activeNote.id, { tags: updatedTags });
                    }
                  }}
                  onRemoveTag={async (tag) => {
                    const updatedTags = activeNote.tags.filter((t) => t !== tag);
                    setNotes((prev) =>
                      prev.map((n) => (n.id === activeNote.id ? { ...n, tags: updatedTags } : n))
                    );
                    if (!simulatedOffline) {
                      await api.updateNoteMetadata(activeNote.id, { tags: updatedTags });
                    }
                  }}
                />
              ) : isDiagramNote(activeNote) ? (
                <DiagramEditor
                  note={activeNote}
                  darkMode={darkMode}
                  onChangeTitle={(title) =>
                    persistActiveNoteContent(activeNote, title, activeNote.blocks)
                  }
                  onSaveBlocks={(blocks) =>
                    persistActiveNoteContent(activeNote, activeNote.title, blocks, null)
                  }
                  onAddTag={async (tag) => {
                    const updatedTags = Array.from(new Set([...activeNote.tags, tag]));
                    setNotes((prev) =>
                      prev.map((n) => (n.id === activeNote.id ? { ...n, tags: updatedTags } : n))
                    );
                    if (!simulatedOffline) {
                      await api.updateNoteMetadata(activeNote.id, { tags: updatedTags });
                    }
                  }}
                  onRemoveTag={async (tag) => {
                    const updatedTags = activeNote.tags.filter((t) => t !== tag);
                    setNotes((prev) =>
                      prev.map((n) => (n.id === activeNote.id ? { ...n, tags: updatedTags } : n))
                    );
                    if (!simulatedOffline) {
                      await api.updateNoteMetadata(activeNote.id, { tags: updatedTags });
                    }
                  }}
                />
              ) : (
                <BlockEditor
                note={activeNote}
                allWorkspaceNotes={notes}
                backlinks={backlinks}
                remotePeers={remotePeers}
                currentUserId={user?.id ?? null}
                onActiveBlockChange={(blockId) => {
                  if (wsRef.current?.readyState === WebSocket.OPEN) {
                    wsRef.current.send(
                      JSON.stringify({ type: 'awareness', activeBlockId: blockId })
                    );
                  }
                }}
                onUploadImage={async (file) => {
                  if (simulatedOffline) {
                    return URL.createObjectURL(file);
                  }
                  try {
                    const presign = await api.requestAttachmentUpload({
                      noteId: activeNote.id,
                      fileName: file.name,
                      mimeType: file.type || 'image/png',
                      fileSize: file.size,
                    });
                    const putRes = await fetch(presign.uploadUrl, {
                      method: 'PUT',
                      headers: { 'Content-Type': file.type || 'image/png' },
                      body: file,
                    });
                    if (!putRes.ok) throw new Error('Tải ảnh lên thất bại');
                    const confirmed = await api.confirmAttachmentUpload(presign.attachmentId);
                    showToast(`Đã tải ảnh "${file.name}" lên thành công (lưu bền vững qua F5)`);
                    return confirmed.downloadUrl;
                  } catch (err) {
                    showToast(err instanceof Error ? err.message : 'Không thể tải ảnh lên');
                    return null;
                  }
                }}
                onChangeTitle={(title) =>
                  persistActiveNoteContent(activeNote, title, activeNote.blocks)
                }
                onSaveBlocks={(blocks, encryptedPayload) =>
                  persistActiveNoteContent(activeNote, activeNote.title, blocks, encryptedPayload)
                }
                onNavigateNoteByTitle={(t) => void handleNavigateNoteByTitle(t)}
                onSelectNoteId={(id) => setActiveNoteId(id)}
                onAddTag={async (tag) => {
                  const updatedTags = Array.from(new Set([...activeNote.tags, tag]));
                  setNotes((prev) =>
                    prev.map((n) => (n.id === activeNote.id ? { ...n, tags: updatedTags } : n))
                  );
                  if (!simulatedOffline) {
                    await api.updateNoteMetadata(activeNote.id, { tags: updatedTags });
                  }
                }}
                onRemoveTag={async (tag) => {
                  const updatedTags = activeNote.tags.filter((t) => t !== tag);
                  setNotes((prev) =>
                    prev.map((n) => (n.id === activeNote.id ? { ...n, tags: updatedTags } : n))
                  );
                  if (!simulatedOffline) {
                    await api.updateNoteMetadata(activeNote.id, { tags: updatedTags });
                  }
                }}
              />
              )
            ) : (
              <div className="h-full flex flex-col items-center justify-center text-center p-8 text-[var(--text-muted)]">
                <FileText className="w-10 h-10 mb-3 opacity-40" />
                <p className="text-sm mb-3">Chưa có ghi chú nào được chọn</p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCreateNote(false, undefined, 'text')}
                    className="px-4 py-2 rounded-lg bg-[var(--accent)] text-white text-xs font-medium"
                  >
                    + Ghi chú văn bản
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCreateNote(false, undefined, 'whiteboard')}
                    className="px-4 py-2 rounded-lg bg-emerald-600 text-white text-xs font-medium flex items-center gap-1.5"
                  >
                    <PenTool className="w-3.5 h-3.5" /> + Bảng trắng viết vẽ
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCreateNote(false, undefined, 'diagram')}
                    className="px-4 py-2 rounded-lg bg-sky-600 text-white text-xs font-medium flex items-center gap-1.5"
                  >
                    <Workflow className="w-3.5 h-3.5" /> + Biểu đồ (draw.io)
                  </button>
                </div>
              </div>
            )}
          </main>
        </div>

        {/* RIGHT DRAWER (Desktop & iPad inline; Phone slide-over drawer) */}
        {rightOpen && (
          <aside className="fixed md:static inset-y-0 right-0 z-40 w-80 max-w-[90vw] shrink-0 border-l border-[var(--border-subtle)] bg-[var(--bg-sidebar)] flex flex-col h-full shadow-2xl md:shadow-none">
            <div className="h-12 shrink-0 border-b border-[var(--border-subtle)] px-2 flex items-center gap-1">
              <button
                type="button"
                onClick={() => setRightTab('graph')}
                className={`flex-1 py-1.5 rounded-md text-xs font-medium flex items-center justify-center gap-1 ${
                  rightTab === 'graph'
                    ? 'bg-[var(--bg-primary)] text-[var(--accent)] shadow-sm'
                    : 'text-[var(--text-muted)]'
                }`}
              >
                <Network className="w-3.5 h-3.5" /> Graph
              </button>
              {ENABLE_AI_RAG && (
                <button
                  type="button"
                  onClick={() => setRightTab('ai')}
                  className={`flex-1 py-1.5 rounded-md text-xs font-medium flex items-center justify-center gap-1 ${
                    rightTab === 'ai'
                      ? 'bg-[var(--bg-primary)] text-indigo-500 shadow-sm'
                      : 'text-[var(--text-muted)]'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5" /> AI RAG
                </button>
              )}
              <button
                type="button"
                onClick={() => setRightTab('security')}
                className={`flex-1 py-1.5 rounded-md text-xs font-medium flex items-center justify-center gap-1 ${
                  rightTab === 'security'
                    ? 'bg-[var(--bg-primary)] text-emerald-500 shadow-sm'
                    : 'text-[var(--text-muted)]'
                }`}
              >
                <Shield className="w-3.5 h-3.5" /> Bảo mật
              </button>
              <button
                type="button"
                onClick={() => setRightOpen(false)}
                title="Đóng bảng"
                className="md:hidden p-1.5 rounded-md hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {rightTab === 'graph' && (
              <GraphView
                graph={graph}
                activeNoteId={activeNoteId}
                mode={graphMode}
                onModeChange={setGraphMode}
                onSelectNote={(id) => setActiveNoteId(id)}
              />
            )}

            {ENABLE_AI_RAG && rightTab === 'ai' && activeWsId && (
              <AiAssistantPanel
                workspaceId={activeWsId}
                activeNote={activeNote}
                quota={quota}
                offline={simulatedOffline}
                onQuotaChange={(q) => setQuota(q)}
                onSelectNote={(id) => {
                  setActiveNoteId(id);
                  setShowTrash(false);
                }}
                onApplySuggestedTags={(newTags) => {
                  if (!activeNote) return;
                  const merged = Array.from(new Set([...activeNote.tags, ...newTags]));
                  setNotes((prev) =>
                    prev.map((n) => (n.id === activeNote.id ? { ...n, tags: merged } : n))
                  );
                  if (!simulatedOffline) {
                    void api.updateNoteMetadata(activeNote.id, { tags: merged });
                  }
                }}
                onShowToast={showToast}
              />
            )}

            {rightTab === 'security' && (
              <div className="flex-1 overflow-y-auto p-3 space-y-4 text-xs">
                <div className="p-3 rounded-xl border border-emerald-500/25 bg-emerald-500/5 space-y-2">
                  <div className="font-semibold text-emerald-500 flex items-center justify-between gap-1.5">
                    <span className="flex items-center gap-1.5">
                      <Shield className="w-3.5 h-3.5" /> Hệ thống đang bảo vệ bạn
                    </span>
                    <button
                      type="button"
                      onClick={() => setTotpModalOpen(true)}
                      className="px-2 py-0.5 rounded-md bg-emerald-600 text-white text-[10px] font-medium hover:opacity-90"
                    >
                      {user.totpEnabled ? '2FA: Đang bật' : 'Bật 2FA'}
                    </button>
                  </div>
                  <ul className="text-[11px] text-[var(--text-muted)] space-y-1 list-disc pl-4">
                    <li>Tự khóa phiên nếu phát hiện token bị đánh cắp.</li>
                    <li>Ghi chú E2EE mã hóa AES-256-GCM ngay trên máy bạn.</li>
                    <li>Chống mã độc XSS & cô lập dữ liệu từng tài khoản.</li>
                  </ul>
                </div>

                {quota && (
                  <div className="p-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-primary)] space-y-2">
                    <div className="font-semibold flex items-center justify-between">
                      <span>Dung lượng Lưu trữ</span>
                      <span className="text-[var(--accent)]">
                        {Math.round(Number(quota.storageBytesUsed) / 1024)} KB /{' '}
                        {Math.round(Number(quota.storageLimit) / (1024 * 1024))} MB
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-[var(--bg-elevated)] overflow-hidden">
                      <div
                        className="h-full bg-[var(--accent)]"
                        style={{
                          width: `${Math.min(
                            100,
                            Math.max(
                              2,
                              (Number(quota.storageBytesUsed) / Number(quota.storageLimit)) * 100
                            )
                          )}%`,
                        }}
                      />
                    </div>
                    <p className="text-[11px] text-[var(--text-muted)]">
                      Kiểm soát hạn mức lưu trữ và bảo vệ tài nguyên Workspace.
                    </p>
                  </div>
                )}

                <div>
                  <div className="font-semibold mb-2 text-[var(--text-muted)] uppercase text-[11px]">
                    Nhật ký Kiểm toán (Audit Logs)
                  </div>
                  <div className="space-y-1.5">
                    {auditLogs.map((log) => (
                      <div
                        key={log.id}
                        className="p-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-primary)]"
                      >
                        <div className="font-mono font-semibold text-[11px]">{log.action}</div>
                        <div className="text-[10px] text-[var(--text-muted)]">
                          IP: {log.ipAddress || 'local'} ·{' '}
                          {new Date(log.createdAt).toLocaleTimeString('vi-VN')}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </aside>
        )}
      </div>

      {/* COMMAND PALETTE MODAL (Ctrl/Cmd + K) */}
      {commandOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-start justify-center pt-24 p-4"
          onClick={() => setCommandOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-primary)] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2 px-4 py-3 border-b border-[var(--border-subtle)]">
              <Command className="w-4 h-4 text-[var(--text-muted)]" />
              <input
                autoFocus
                type="text"
                value={commandQuery}
                onChange={(e) => setCommandQuery(e.target.value)}
                placeholder="Tìm ghi chú theo tiêu đề hoặc nội dung..."
                className="flex-1 bg-transparent outline-none text-sm"
              />
            </div>
            <div className="max-h-72 overflow-y-auto p-2 space-y-1">
              {commandResults.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => {
                    setActiveNoteId(n.id);
                    setShowTrash(false);
                    setCommandOpen(false);
                    setCommandQuery('');
                  }}
                  className="w-full text-left px-3 py-2 rounded-lg hover:bg-[var(--bg-elevated)] flex items-center justify-between text-xs"
                >
                  <span className="flex items-center gap-2 font-medium">
                    {n.isEncrypted ? (
                      <Lock className="w-3.5 h-3.5 text-amber-500" />
                    ) : (
                      <FileText className="w-3.5 h-3.5 text-[var(--accent)]" />
                    )}
                    {n.title || <span className="italic opacity-60">Chưa có tiêu đề</span>}
                  </span>
                  <span className="text-[10px] text-[var(--text-muted)]">
                    {n.tags.map((t) => `#${t}`).join(' ')}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* PUBLIC SHARE MODAL */}
      {shareModalNote && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          onClick={() => setShareModalNote(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-primary)] p-5 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="font-semibold text-base">Chia sẻ công khai (Public Read-only)</h3>
            <p className="text-xs text-[var(--text-muted)]">
              Liên kết công khai chỉ hiển thị nội dung trang này, tự động tắt Backlinks & Graph để
              chống rò rỉ các ghi chú riêng tư khác.
            </p>
            {shareModalNote.publicToken ? (
              <div className="space-y-3">
                <div className="p-2.5 rounded-lg bg-[var(--bg-elevated)] font-mono text-xs break-all select-all">
                  {`${window.location.origin}/public/${shareModalNote.publicToken}`}
                </div>
                <div className="flex gap-2">
                  <a
                    href={`/public/${shareModalNote.publicToken}`}
                    target="_blank"
                    rel="noreferrer"
                    className="flex-1 py-2 text-center rounded-lg bg-[var(--accent)] text-white text-xs font-medium"
                  >
                    Mở trang chia sẻ
                  </a>
                  <button
                    type="button"
                    onClick={async () => {
                      await api.shareNote(shareModalNote.id, false);
                      setNotes((prev) =>
                        prev.map((n) =>
                          n.id === shareModalNote.id ? { ...n, publicToken: null } : n
                        )
                      );
                      setShareModalNote({ ...shareModalNote, publicToken: null });
                    }}
                    className="px-3 py-2 rounded-lg border border-red-500/40 text-red-500 text-xs"
                  >
                    Tắt chia sẻ
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={async () => {
                  const res = await api.shareNote(shareModalNote.id, true);
                  setNotes((prev) =>
                    prev.map((n) =>
                      n.id === shareModalNote.id ? { ...n, publicToken: res.publicToken } : n
                    )
                  );
                  setShareModalNote({ ...shareModalNote, publicToken: res.publicToken });
                }}
                className="w-full py-2 rounded-lg bg-[var(--accent)] text-white text-xs font-medium"
              >
                Tạo liên kết công khai an toàn
              </button>
            )}

            {/* Direct User Share (VIEW / COMMENT / EDIT) */}
            <div className="pt-3 border-t border-[var(--border-subtle)] space-y-2">
              <div className="text-xs font-semibold">Chia sẻ trực tiếp cho tài khoản khác</div>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!directShareEmail.trim()) return;
                  try {
                    await api.shareNoteWithUser(
                      shareModalNote.id,
                      directShareEmail.trim(),
                      directSharePerm
                    );
                    setDirectShareEmail('');
                    showToast(`Đã chia sẻ quyền ${directSharePerm} cho ${directShareEmail.trim()}`);
                  } catch (err) {
                    showToast(err instanceof Error ? err.message : 'Chia sẻ thất bại');
                  }
                }}
                className="flex gap-1.5"
              >
                <input
                  type="email"
                  required
                  value={directShareEmail}
                  onChange={(e) => setDirectShareEmail(e.target.value)}
                  placeholder="Email người nhận..."
                  className="flex-1 px-2.5 py-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] text-xs outline-none"
                />
                <select
                  value={directSharePerm}
                  onChange={(e) => setDirectSharePerm(e.target.value as 'VIEW' | 'COMMENT' | 'EDIT')}
                  className="px-2 py-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] text-xs"
                >
                  <option value="VIEW">VIEW</option>
                  <option value="COMMENT">COMMENT</option>
                  <option value="EDIT">EDIT</option>
                </select>
                <button
                  type="submit"
                  className="px-2.5 py-1.5 rounded-lg bg-[var(--accent)] text-white text-xs font-medium"
                >
                  Gửi
                </button>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* VERSION HISTORY MODAL */}
      {versionModalOpen && activeNote && (
        <VersionHistoryModal
          note={activeNote}
          onClose={() => setVersionModalOpen(false)}
          onRestored={(restored) => {
            setNotes((prev) => prev.map((n) => (n.id === restored.id ? restored : n)));
            showToast('Đã khôi phục phiên bản ghi chú thành công');
            void refreshGraphAndBacklinks();
          }}
        />
      )}

      {/* TEAM MEMBERS RBAC MODAL */}
      {membersModalOpen && activeWsId && user && (
        (() => {
          const activeWs = workspaces.find((w) => w.id === activeWsId);
          if (!activeWs) return null;
          return (
            <TeamMembersModal
              workspace={activeWs}
              currentUserId={user.id}
              onClose={() => setMembersModalOpen(false)}
              onShowToast={showToast}
            />
          );
        })()
      )}

      {/* 2FA TOTP SETTINGS MODAL */}
      {totpModalOpen && user && (
        <Security2faModal
          user={user}
          onClose={() => setTotpModalOpen(false)}
          onUpdated={(enabled) => {
            setUser((prev) => (prev ? { ...prev, totpEnabled: enabled } : prev));
            showToast(enabled ? 'Đã bật bảo mật 2 lớp (2FA TOTP)' : 'Đã tắt bảo mật 2 lớp');
          }}
        />
      )}

      {/* TOAST */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-xl bg-zinc-900 text-white text-xs shadow-xl border border-zinc-700">
          {toast}
        </div>
      )}
    </div>
  );
}
