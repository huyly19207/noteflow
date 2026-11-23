import React, { useState } from 'react';
import {
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import type { MetadataMutation, NoteDTO } from '@note/shared-types';
import { enqueueMutation } from '@note/sync-engine';

/**
 * Mobile App Demo Screen (React Native / Expo):
 * - Quick Capture (+)
 * - Offline Sync Queue with @note/sync-engine
 * - Bottom Navigation Bar & Keyboard Shortcut Toolbar ([[, /, Todo)
 */
export default function NoteFlowMobileApp() {
  const [notes, setNotes] = useState<NoteDTO[]>([]);
  const [queue, setQueue] = useState<MetadataMutation[]>([]);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [activeTab, setActiveTab] = useState<'home' | 'capture' | 'graph'>('home');

  const handleQuickCapture = () => {
    if (!title.trim() && !body.trim()) return;
    const now = new Date().toISOString();
    const id = `mob_${Date.now()}`;
    const newNote: NoteDTO = {
      id,
      workspaceId: 'ws-personal-1',
      folderId: null,
      authorId: 'user-demo-1',
      title: title.trim() || 'Quick Note',
      blocks: [{ id: `b_${Date.now()}`, type: 'paragraph', content: body }],
      plainText: body,
      tags: ['mobile-capture'],
      isEncrypted: false,
      isPinned: false,
      isArchived: false,
      publicToken: null,
      version: 1,
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
    };

    setNotes((prev) => [newNote, ...prev]);
    setQueue((q) =>
      enqueueMutation(q, {
        clientMutationId: `mut_${Date.now()}`,
        entityType: 'note',
        operation: 'upsert',
        entityId: id,
        workspaceId: 'ws-personal-1',
        clientTimestamp: now,
        payload: { title: newNote.title, blocks: newNote.blocks, tags: newNote.tags },
      })
    );
    setTitle('');
    setBody('');
    setActiveTab('home');
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.brand}>NoteFlow Mobile</Text>
        <Text style={styles.syncBadge}>Offline Queue: {queue.length}</Text>
      </View>

      {activeTab === 'capture' ? (
        <View style={styles.captureBox}>
          <TextInput
            style={styles.titleInput}
            placeholder="Tiêu đề ghi chú..."
            placeholderTextColor="#71717a"
            value={title}
            onChangeText={setTitle}
          />
          <TextInput
            style={styles.bodyInput}
            multiline
            placeholder="Gõ nội dung, [[WikiLink]] hoặc #tag..."
            placeholderTextColor="#71717a"
            value={body}
            onChangeText={setBody}
          />
          <View style={styles.keyboardToolbar}>
            <TouchableOpacity onPress={() => setBody((b) => `${b}[[`)}>
              <Text style={styles.toolBtn}>[[ Link</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => setBody((b) => `${b}\n- [ ] `)}>
              <Text style={styles.toolBtn}>☑ Todo</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={handleQuickCapture} style={styles.saveBtn}>
              <Text style={styles.saveBtnText}>Lưu nhanh</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : (
        <ScrollView style={styles.list}>
          {notes.length === 0 ? (
            <Text style={styles.empty}>Bấm "+" bên dưới để ghi chú nhanh (Quick Capture)</Text>
          ) : (
            notes.map((n) => (
              <View key={n.id} style={styles.card}>
                <Text style={styles.cardTitle}>{n.title}</Text>
                <Text style={styles.cardBody} numberOfLines={2}>
                  {n.plainText}
                </Text>
              </View>
            ))
          )}
        </ScrollView>
      )}

      <View style={styles.bottomBar}>
        <TouchableOpacity onPress={() => setActiveTab('home')}>
          <Text style={styles.navText}>Trang chủ</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => setActiveTab('capture')} style={styles.fab}>
          <Text style={styles.fabText}>+</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => setActiveTab('graph')}>
          <Text style={styles.navText}>Graph</Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#121214' },
  header: {
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#27272a',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  brand: { color: '#e4e4e7', fontSize: 18, fontWeight: '700' },
  syncBadge: { color: '#818cf8', fontSize: 12 },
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
  cardTitle: { color: '#e4e4e7', fontWeight: '600', marginBottom: 4 },
  cardBody: { color: '#a1a1aa', fontSize: 13 },
  captureBox: { flex: 1, padding: 16 },
  titleInput: { color: '#e4e4e7', fontSize: 20, fontWeight: '700', marginBottom: 12 },
  bodyInput: { flex: 1, color: '#e4e4e7', fontSize: 15, textAlignVertical: 'top' },
  keyboardToolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#27272a',
  },
  toolBtn: { color: '#e4e4e7', backgroundColor: '#27272a', padding: 8, borderRadius: 8 },
  saveBtn: { backgroundColor: '#6366f1', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 8 },
  saveBtnText: { color: '#ffffff', fontWeight: '600' },
  bottomBar: {
    height: 60,
    borderTopWidth: 1,
    borderTopColor: '#27272a',
    backgroundColor: '#18181b',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
  },
  navText: { color: '#a1a1aa', fontSize: 12 },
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
