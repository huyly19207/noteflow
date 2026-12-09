import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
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
import { blocksToMarkdown, extractInlineTags, markdownToBlocks } from '@note/editor-core';
import {
  getMobileApiBaseUrl,
  mobileApi,
  setMobileApiBaseUrl,
} from './src/lib/mobile-api';
import { mobileDb } from './src/storage/sqlite-store';
import { VietnameseImeEditor } from './src/components/VietnameseImeEditor';
import { MobileGraphPanel } from './src/components/MobileGraphPanel';

type ActiveTab = 'home' | 'editor' | 'graph' | 'ai';

export default function NoteFlowMobileApp() {
  // Auth & Server Config
  const [authLoading, setAuthLoading] = useState(true);
  const [user, setUser] = useState<UserDTO | null>(null);
  const [email, setEmail] = useState('demo@noteflow.app');
  const [password, setPassword] = useState('Demo@123456');
  const [serverUrl, setServerUrl] = useState(getMobileApiBaseUrl());
  const [authError, setAuthError] = useState<string | null>(null);

  // Workspace & Offline SQLite Data
  const [workspaces, setWorkspaces] = useState<WorkspaceDTO[]>([]);
  const [activeWsId, setActiveWsId] = useState<string | null>(null);
  const [folders, setFolders] = useState<FolderDTO[]>([]);
  const [notes, setNotes] = useState<NoteDTO[]>([]);
  const [pendingQueue, setPendingQueue] = useState<MetadataMutation[]>([]);
  const [syncStatus, setSyncStatus] = useState<'synced' | 'syncing' | 'offline'>('synced');
  const [statusBanner, setStatusBanner] = useState<string | null>(null);

  // Navigation & Editor State
  const [activeTab, setActiveTab] = useState<ActiveTab>('home');
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editorTitle, setEditorTitle] = useState('');
  const [editorBody, setEditorBody] = useState('');
  const [backlinks, setBacklinks] = useState<BacklinkItemDTO[]>([]);

  // Graph & Hybrid Search
  const [graph, setGraph] = useState<GraphResponseDTO>({ nodes: [], edges: [] });
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<NoteDTO[]>([]);

  // AI RAG Chat
  const [aiQuestion, setAiQuestion] = useState('');
  const [aiAnswer, setAiAnswer] = useState<string | null>(null);
  const [aiSources, setAiSources] = useState<AiSourceDTO[]>([]);
  const [aiBusy, setAiBusy] = useState(false);

  const flashBanner = (msg: string) => {
    setStatusBanner(msg);
    setTimeout(() => setStatusBanner(null), 3000);
  };

  // Restore session from iOS Keychain / Android Keystore on launch
  useEffect(() => {
    (async () => {
      try {
        const restored = await mobileApi.restoreSession();
        setServerUrl(getMobileApiBaseUrl());
        if (restored) setUser(restored);
      } finally {
        setAuthLoading(false);
      }
    })();
  }, []);

  const hydrateAndSyncWorkspace = useCallback(async (wsId: string) => {
    // 1. Instant <50ms read from local SQLite
    const cached = await mobileDb.loadWorkspaceCache(wsId).catch(() => null);
    if (cached) {
      setFolders(cached.folders);
      setNotes(cached.notes);
      setPendingQueue(cached.pendingMutations);
    }

    // 2. Sync pending offline mutations & pull latest data from server
    try {
      setSyncStatus('syncing');
      const queue = cached?.pendingMutations ?? [];
      if (queue.length > 0) {
        const synced = await mobileApi.syncMetadataBatch(wsId, queue);
        await mobileDb.removeAppliedMutations(synced.appliedMutationIds);
        await mobileDb.saveWorkspaceCache(wsId, synced.folders, synced.notes);
        setFolders(synced.folders);
        setNotes(synced.notes);
        setPendingQueue([]);
        flashBanner(`Đã đồng bộ ${synced.appliedMutationIds.length} thay đổi Offline!`);
      } else {
        const data = await mobileApi.getWorkspaceData(wsId);
        await mobileDb.saveWorkspaceCache(wsId, data.folders, data.notes);
        setFolders(data.folders);
        setNotes(data.notes);
      }
      const g = await mobileApi.getGraph(wsId);
      setGraph(g);
      setSyncStatus('synced');
    } catch {
      setSyncStatus('offline');
    }
  }, []);

  useEffect(() => {
    if (!user) return;
    (async () => {
      try {
        const res = await mobileApi.getWorkspaces();
        setWorkspaces(res.workspaces);
        if (res.workspaces[0]) {
          setActiveWsId(res.workspaces[0].id);
          await hydrateAndSyncWorkspace(res.workspaces[0].id);
        }
      } catch {
        setSyncStatus('offline');
      }
    })();
  }, [user, hydrateAndSyncWorkspace]);

  // Debounced Hybrid Search
  useEffect(() => {
    if (!activeWsId || !searchQuery.trim()) {
      setSearchResults([]);
      return;
    }
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const res = await mobileApi.searchNotes(activeWsId, searchQuery.trim());
          setSearchResults(res.results);
        } catch {
          // Local SQLite fallback filter when offline
          const q = searchQuery.trim().toLowerCase();
          setSearchResults(
            notes.filter(
              (n) =>
                !n.deletedAt &&
                (n.title.toLowerCase().includes(q) ||
                  (!n.isEncrypted && n.plainText.toLowerCase().includes(q)))
            )
          );
        }
      })();
    }, 250);
    return () => clearTimeout(timer);
  }, [activeWsId, searchQuery, notes]);

  const handleLogin = async () => {
    setAuthError(null);
    try {
      await setMobileApiBaseUrl(serverUrl);
      const loggedIn = await mobileApi.login(email.trim(), password);
      setUser(loggedIn);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Đăng nhập thất bại');
    }
  };

  const handleLogout = async () => {
    await mobileApi.logout();
    setUser(null);
    setWorkspaces([]);
    setActiveWsId(null);
    setNotes([]);
    setFolders([]);
    setPendingQueue([]);
  };

  const openNoteInEditor = async (note: NoteDTO) => {
    setEditingNoteId(note.id);
    setEditorTitle(note.title);
    const md = blocksToMarkdown(note.title, note.blocks)
      .replace(new RegExp(`^#\\s+${note.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\n?`), '')
      .trim();
    setEditorBody(md);
    setBacklinks([]);
    setActiveTab('editor');

    if (!note.isEncrypted) {
      try {
        const res = await mobileApi.getBacklinks(note.id);
        setBacklinks(res.linkedMentions);
      } catch {
        // Offline: keep empty backlinks
      }
    }
  };

  const openQuickCapture = () => {
    setEditingNoteId(null);
    setEditorTitle('');
    setEditorBody('');
    setBacklinks([]);
    setActiveTab('editor');
  };

  const handleSaveEditor = async () => {
    if (!activeWsId) return;
    if (!editorTitle.trim() && !editorBody.trim()) return;

    const now = new Date().toISOString();
    const id = editingNoteId ?? `mob_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const blocks = markdownToBlocks(editorBody);
    const tags = extractInlineTags(editorBody);
    const title = editorTitle.trim() || 'Quick Note';

    const localNote: NoteDTO = {
      id,
      workspaceId: activeWsId,
      folderId: null,
      authorId: user?.id ?? 'mobile-user',
      title,
      blocks,
      plainText: editorBody,
      tags,
      isEncrypted: false,
      isPinned: false,
      isArchived: false,
      publicToken: null,
      version: 1,
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
    };

    // 1. Save immediately to SQLite (Offline-first)
    await mobileDb.upsertLocalNote(localNote);
    setNotes((prev) => {
      const exists = prev.some((n) => n.id === id);
      return exists ? prev.map((n) => (n.id === id ? localNote : n)) : [localNote, ...prev];
    });

    // 2. Enqueue Delta Sync mutation in SQLite
    const mutation: MetadataMutation = {
      clientMutationId: `mob_mut_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      entityType: 'note',
      operation: 'upsert',
      entityId: id,
      workspaceId: activeWsId,
      clientTimestamp: now,
      payload: { title, blocks, tags },
    };
    await mobileDb.enqueueOfflineMutation(mutation);
    const updatedQueue = await mobileDb.getPendingMutations(activeWsId);
    setPendingQueue(updatedQueue);

    setActiveTab('home');
    // 3. Attempt immediate background sync
    void hydrateAndSyncWorkspace(activeWsId);
  };

  const handleAskAi = async () => {
    if (!activeWsId || !aiQuestion.trim() || aiBusy) return;
    setAiBusy(true);
    try {
      const res = await mobileApi.askAiQuestion(activeWsId, aiQuestion.trim());
      setAiAnswer(res.answer);
      setAiSources(res.sources);
    } catch (err) {
      setAiAnswer(`⚠️ ${err instanceof Error ? err.message : 'Không thể kết nối AI RAG'}`);
    } finally {
      setAiBusy(false);
    }
  };

  if (authLoading) {
    return (
      <SafeAreaView style={styles.center}>
        <ActivityIndicator size="large" color="#6366f1" />
        <Text style={styles.muted}>Đang khôi phục phiên từ Keychain/Keystore...</Text>
      </SafeAreaView>
    );
  }

  if (!user) {
    return (
      <SafeAreaView style={styles.loginContainer}>
        <Text style={styles.loginBrand}>NoteFlow Mobile</Text>
        <Text style={styles.loginSubtitle}>
          Offline-first SQLite · Native IME Tiếng Việt · Knowledge Graph · AI RAG
        </Text>

        <Text style={styles.inputLabel}>API Server URL</Text>
        <TextInput
          style={styles.input}
          value={serverUrl}
          onChangeText={setServerUrl}
          autoCapitalize="none"
          placeholder="http://10.0.2.2:4000/api/v1"
          placeholderTextColor="#71717a"
        />

        <Text style={styles.inputLabel}>Email</Text>
        <TextInput
          style={styles.input}
          value={email}
          onChangeText={setEmail}
          autoCapitalize="none"
          keyboardType="email-address"
          placeholderTextColor="#71717a"
        />

        <Text style={styles.inputLabel}>Mật khẩu</Text>
        <TextInput
          style={styles.input}
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          placeholderTextColor="#71717a"
        />

        {authError && <Text style={styles.errorText}>{authError}</Text>}

        <TouchableOpacity onPress={() => void handleLogin()} style={styles.primaryBtn}>
          <Text style={styles.primaryBtnText}>Đăng nhập (Tài khoản Demo)</Text>
        </TouchableOpacity>
      </SafeAreaView>
    );
  }

  const activeNotes = notes.filter((n) => !n.deletedAt);

  return (
    <SafeAreaView style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <View>
          <Text style={styles.brand}>NoteFlow Mobile</Text>
          <Text style={styles.subBrand}>
            {workspaces.find((w) => w.id === activeWsId)?.name || 'Workspace'} · {folders.filter((f) => !f.deletedAt).length} thư mục
          </Text>
        </View>
        <TouchableOpacity
          onPress={() => activeWsId && void hydrateAndSyncWorkspace(activeWsId)}
          style={styles.syncPill}
        >
          <Text style={styles.syncPillText}>
            {syncStatus === 'syncing'
              ? 'Đang đồng bộ...'
              : syncStatus === 'offline'
                ? `Offline (${pendingQueue.length})`
                : `Đã đồng bộ ✓`}
          </Text>
        </TouchableOpacity>
      </View>

      {statusBanner && (
        <View style={styles.banner}>
          <Text style={styles.bannerText}>{statusBanner}</Text>
        </View>
      )}

      {/* Main Content */}
      {activeTab === 'editor' ? (
        <VietnameseImeEditor
          title={editorTitle}
          markdownBody={editorBody}
          allNotes={activeNotes}
          backlinks={backlinks}
          isEditingExisting={Boolean(editingNoteId)}
          onChangeTitle={setEditorTitle}
          onChangeBody={setEditorBody}
          onSave={() => void handleSaveEditor()}
          onCancel={() => setActiveTab('home')}
          onSelectNoteByTitle={(targetTitle) => {
            const match = activeNotes.find(
              (n) => n.title.trim().toLowerCase() === targetTitle.trim().toLowerCase()
            );
            if (match) void openNoteInEditor(match);
          }}
          onSelectNoteById={(noteId) => {
            const match = activeNotes.find((n) => n.id === noteId);
            if (match) void openNoteInEditor(match);
          }}
        />
      ) : activeTab === 'graph' ? (
        <MobileGraphPanel
          graph={graph}
          searchQuery={searchQuery}
          searchResults={searchResults}
          onChangeSearch={setSearchQuery}
          onSelectNote={(noteId) => {
            const match = activeNotes.find((n) => n.id === noteId);
            if (match) void openNoteInEditor(match);
          }}
        />
      ) : activeTab === 'ai' ? (
        <ScrollView style={styles.list}>
          <Text style={styles.sectionTitle}>Trợ lý AI RAG (pgvector)</Text>
          <TextInput
            style={styles.input}
            placeholder="Hỏi AI về kho ghi chú của bạn..."
            placeholderTextColor="#71717a"
            value={aiQuestion}
            onChangeText={setAiQuestion}
          />
          <TouchableOpacity
            onPress={() => void handleAskAi()}
            disabled={aiBusy}
            style={styles.primaryBtn}
          >
            <Text style={styles.primaryBtnText}>
              {aiBusy ? 'Đang truy vấn RAG...' : 'Hỏi Trợ lý AI'}
            </Text>
          </TouchableOpacity>

          {aiAnswer && (
            <View style={styles.aiBox}>
              <Text style={styles.aiAnswer}>{aiAnswer}</Text>
              {aiSources.length > 0 && (
                <View style={styles.sourceRow}>
                  {aiSources.map((s) => (
                    <TouchableOpacity
                      key={`${s.noteId}-${s.chunkIndex}`}
                      onPress={() => {
                        const target = activeNotes.find((n) => n.id === s.noteId);
                        if (target) void openNoteInEditor(target);
                      }}
                      style={styles.sourceChip}
                    >
                      <Text style={styles.sourceChipText}>[[{s.title}]]</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              )}
            </View>
          )}

          <TouchableOpacity onPress={() => void handleLogout()} style={styles.logoutBtn}>
            <Text style={styles.logoutText}>Đăng xuất & Xóa sạch SQLite cục bộ</Text>
          </TouchableOpacity>
        </ScrollView>
      ) : (
        <ScrollView style={styles.list}>
          {activeNotes.length === 0 ? (
            <Text style={styles.empty}>
              Bấm &ldquo;+&rdquo; bên dưới để ghi chú nhanh (Lưu tức thì vào SQLite)
            </Text>
          ) : (
            activeNotes.map((n) => (
              <TouchableOpacity
                key={n.id}
                onPress={() => void openNoteInEditor(n)}
                style={styles.card}
              >
                <Text style={styles.cardTitle}>
                  {n.isEncrypted ? `🔒 ${n.title}` : n.title}
                </Text>
                <Text style={styles.cardBody} numberOfLines={2}>
                  {n.isEncrypted ? 'Ghi chú mã hóa E2EE' : n.plainText || '(Trống)'}
                </Text>
              </TouchableOpacity>
            ))
          )}
        </ScrollView>
      )}

      {/* Bottom Tab Bar */}
      <View style={styles.bottomBar}>
        <TouchableOpacity onPress={() => setActiveTab('home')}>
          <Text style={[styles.navText, activeTab === 'home' && styles.navActive]}>Ghi chú</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => setActiveTab('graph')}>
          <Text style={[styles.navText, activeTab === 'graph' && styles.navActive]}>Graph</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={openQuickCapture} style={styles.fab}>
          <Text style={styles.fabText}>+</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => setActiveTab('ai')}>
          <Text style={[styles.navText, activeTab === 'ai' && styles.navActive]}>AI & Cài đặt</Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#121214' },
  center: { flex: 1, backgroundColor: '#121214', alignItems: 'center', justifyContent: 'center', gap: 12 },
  muted: { color: '#a1a1aa', fontSize: 13 },
  loginContainer: { flex: 1, backgroundColor: '#121214', justifyContent: 'center', padding: 24 },
  loginBrand: { color: '#f4f4f5', fontSize: 28, fontWeight: '800', marginBottom: 6 },
  loginSubtitle: { color: '#a1a1aa', fontSize: 13, marginBottom: 24 },
  inputLabel: { color: '#a1a1aa', fontSize: 12, marginBottom: 6, fontWeight: '600' },
  input: {
    backgroundColor: '#18181b',
    borderWidth: 1,
    borderColor: '#27272a',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    color: '#e4e4e7',
    fontSize: 14,
    marginBottom: 14,
  },
  errorText: { color: '#f87171', fontSize: 12, marginBottom: 12 },
  primaryBtn: {
    backgroundColor: '#6366f1',
    paddingVertical: 13,
    borderRadius: 10,
    alignItems: 'center',
  },
  primaryBtnText: { color: '#ffffff', fontWeight: '700', fontSize: 14 },
  header: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#27272a',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  brand: { color: '#f4f4f5', fontSize: 17, fontWeight: '700' },
  subBrand: { color: '#a1a1aa', fontSize: 11 },
  syncPill: {
    backgroundColor: 'rgba(99, 102, 241, 0.16)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  syncPillText: { color: '#818cf8', fontSize: 11, fontWeight: '600' },
  banner: { backgroundColor: '#1e1b4b', paddingVertical: 6, paddingHorizontal: 16 },
  bannerText: { color: '#c7d2fe', fontSize: 12 },
  list: { flex: 1, padding: 16 },
  empty: { color: '#a1a1aa', textAlign: 'center', marginTop: 48 },
  card: {
    padding: 14,
    borderRadius: 12,
    backgroundColor: '#18181b',
    borderWidth: 1,
    borderColor: '#27272a',
    marginBottom: 10,
  },
  cardTitle: { color: '#f4f4f5', fontWeight: '600', fontSize: 15, marginBottom: 4 },
  cardBody: { color: '#a1a1aa', fontSize: 13 },
  sectionTitle: { color: '#f4f4f5', fontSize: 16, fontWeight: '700', marginBottom: 12 },
  aiBox: {
    marginTop: 14,
    padding: 14,
    borderRadius: 12,
    backgroundColor: '#18181b',
    borderWidth: 1,
    borderColor: '#27272a',
  },
  aiAnswer: { color: '#e4e4e7', fontSize: 13, lineHeight: 20 },
  sourceRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 },
  sourceChip: {
    backgroundColor: 'rgba(99, 102, 241, 0.18)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  sourceChipText: { color: '#a5b4fc', fontSize: 11, fontWeight: '600' },
  logoutBtn: {
    marginTop: 28,
    paddingVertical: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.4)',
    alignItems: 'center',
  },
  logoutText: { color: '#f87171', fontSize: 13, fontWeight: '600' },
  bottomBar: {
    height: 62,
    borderTopWidth: 1,
    borderTopColor: '#27272a',
    backgroundColor: '#18181b',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
  },
  navText: { color: '#a1a1aa', fontSize: 12, fontWeight: '500' },
  navActive: { color: '#818cf8', fontWeight: '700' },
  fab: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#6366f1',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: -20,
  },
  fabText: { color: '#ffffff', fontSize: 24, fontWeight: '600' },
});
