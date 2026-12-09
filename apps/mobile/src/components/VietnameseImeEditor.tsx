import React, { useMemo } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import type { BacklinkItemDTO, NoteDTO } from '@note/shared-types';
import { extractInlineTags, extractWikiLinks } from '@note/editor-core';

interface VietnameseImeEditorProps {
  title: string;
  markdownBody: string;
  allNotes: NoteDTO[];
  backlinks: BacklinkItemDTO[];
  isEditingExisting: boolean;
  onChangeTitle: (value: string) => void;
  onChangeBody: (value: string) => void;
  onSave: () => void;
  onCancel?: () => void;
  onSelectNoteByTitle: (title: string) => void;
  onSelectNoteById: (noteId: string) => void;
}

/**
 * Native React Native TextInput Editor optimized for Vietnamese IME (Telex / VNI) on iOS & Android.
 * Avoids WebView/ProseMirror composition glitches (cursor jumps, duplicated diacritics)
 * while supporting [[WikiLinks]], #tags, and quick Markdown block insertion.
 */
export function VietnameseImeEditor({
  title,
  markdownBody,
  allNotes,
  backlinks,
  isEditingExisting,
  onChangeTitle,
  onChangeBody,
  onSave,
  onCancel,
  onSelectNoteByTitle,
  onSelectNoteById,
}: VietnameseImeEditorProps) {
  const inlineTags = useMemo(() => extractInlineTags(markdownBody), [markdownBody]);
  const wikiLinks = useMemo(() => extractWikiLinks(markdownBody), [markdownBody]);

  // Detect active `[[...` query at end of body for instant WikiLink suggestions
  const activeWikiQuery = useMemo(() => {
    const start = markdownBody.lastIndexOf('[[');
    const close = markdownBody.lastIndexOf(']]');
    if (start !== -1 && start > close) {
      return markdownBody.slice(start + 2).trim().toLowerCase();
    }
    return null;
  }, [markdownBody]);

  const wikiSuggestions = useMemo(() => {
    if (activeWikiQuery === null) return [];
    return allNotes
      .filter(
        (n) =>
          !n.deletedAt &&
          n.title.toLowerCase().includes(activeWikiQuery)
      )
      .slice(0, 5);
  }, [activeWikiQuery, allNotes]);

  const appendSnippet = (snippet: string) => {
    onChangeBody(`${markdownBody}${snippet}`);
  };

  const applyWikiSuggestion = (targetTitle: string) => {
    const start = markdownBody.lastIndexOf('[[');
    const prefix = start >= 0 ? markdownBody.slice(0, start) : markdownBody;
    onChangeBody(`${prefix}[[${targetTitle}]] `);
  };

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={80}
    >
      <ScrollView style={styles.scroll} keyboardShouldPersistTaps="handled">
        <View style={styles.imeBadge}>
          <Text style={styles.imeBadgeText}>
            Native IME-Safe Editor (Hỗ trợ Telex / VNI mượt mà)
          </Text>
        </View>

        <TextInput
          style={styles.titleInput}
          placeholder="Tiêu đề ghi chú..."
          placeholderTextColor="#71717a"
          value={title}
          onChangeText={onChangeTitle}
          autoCorrect={true}
          returnKeyType="next"
        />

        {inlineTags.length > 0 && (
          <View style={styles.pillRow}>
            {inlineTags.map((tag) => (
              <Text key={tag} style={styles.tagPill}>
                #{tag}
              </Text>
            ))}
          </View>
        )}

        <TextInput
          style={styles.bodyInput}
          multiline
          textAlignVertical="top"
          placeholder="Gõ ghi chú bằng tiếng Việt, dùng [[Tên ghi chú]] để liên kết hoặc #tag để phân loại..."
          placeholderTextColor="#71717a"
          value={markdownBody}
          onChangeText={onChangeBody}
          autoCorrect={true}
        />

        {/* [[WikiLink]] Autocomplete Bar */}
        {wikiSuggestions.length > 0 && (
          <View style={styles.suggestBox}>
            <Text style={styles.suggestTitle}>Gợi ý liên kết [[WikiLink]]:</Text>
            {wikiSuggestions.map((cand) => (
              <TouchableOpacity
                key={cand.id}
                onPress={() => applyWikiSuggestion(cand.title)}
                style={styles.suggestItem}
              >
                <Text style={styles.suggestText}>[[{cand.title}]]</Text>
              </TouchableOpacity>
            ))}
          </View>
        )}

        {/* Clickable Outgoing WikiLinks */}
        {wikiLinks.length > 0 && (
          <View style={styles.section}>
            <Text style={styles.sectionLabel}>Liên kết trong ghi chú ({wikiLinks.length})</Text>
            <View style={styles.pillRow}>
              {wikiLinks.map((lnk) => (
                <TouchableOpacity
                  key={lnk.targetTitle}
                  onPress={() => onSelectNoteByTitle(lnk.targetTitle)}
                  style={styles.linkPill}
                >
                  <Text style={styles.linkPillText}>{lnk.alias || lnk.targetTitle}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        )}

        {/* Incoming Backlinks */}
        {isEditingExisting && backlinks.length > 0 && (
          <View style={styles.section}>
            <Text style={styles.sectionLabel}>Ghi chú liên quan ({backlinks.length})</Text>
            {backlinks.map((bl) => (
              <TouchableOpacity
                key={bl.sourceNoteId}
                onPress={() => onSelectNoteById(bl.sourceNoteId)}
                style={styles.backlinkCard}
              >
                <Text style={styles.backlinkTitle}>{bl.title}</Text>
                <Text style={styles.backlinkSnippet} numberOfLines={2}>
                  {bl.snippet}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        )}
      </ScrollView>

      {/* Keyboard Accessory Toolbar */}
      <View style={styles.toolbar}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.toolItems}>
          <TouchableOpacity onPress={() => appendSnippet('[[')} style={styles.toolBtn}>
            <Text style={styles.toolBtnText}>[[ Link</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => appendSnippet('\n- [ ] ')} style={styles.toolBtn}>
            <Text style={styles.toolBtnText}>☑ Todo</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => appendSnippet('\n## ')} style={styles.toolBtn}>
            <Text style={styles.toolBtnText}>H2</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => appendSnippet('\n> ')} style={styles.toolBtn}>
            <Text style={styles.toolBtnText}>Quote</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => appendSnippet(' #')} style={styles.toolBtn}>
            <Text style={styles.toolBtnText}>#Tag</Text>
          </TouchableOpacity>
        </ScrollView>

        <View style={styles.actionBtns}>
          {onCancel && (
            <TouchableOpacity onPress={onCancel} style={styles.cancelBtn}>
              <Text style={styles.cancelBtnText}>Đóng</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity onPress={onSave} style={styles.saveBtn}>
            <Text style={styles.saveBtnText}>Lưu</Text>
          </TouchableOpacity>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  scroll: { flex: 1, paddingHorizontal: 16, paddingTop: 12 },
  imeBadge: {
    alignSelf: 'flex-start',
    backgroundColor: 'rgba(99, 102, 241, 0.14)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    marginBottom: 10,
  },
  imeBadgeText: { color: '#818cf8', fontSize: 11, fontWeight: '600' },
  titleInput: {
    color: '#f4f4f5',
    fontSize: 22,
    fontWeight: '700',
    marginBottom: 10,
    paddingVertical: 4,
  },
  bodyInput: {
    color: '#e4e4e7',
    fontSize: 15,
    lineHeight: 23,
    minHeight: 220,
    paddingBottom: 24,
  },
  pillRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 10 },
  tagPill: {
    color: '#a1a1aa',
    backgroundColor: '#27272a',
    fontSize: 11,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  linkPill: {
    backgroundColor: 'rgba(99, 102, 241, 0.18)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
  },
  linkPillText: { color: '#a5b4fc', fontSize: 12, fontWeight: '600' },
  suggestBox: {
    backgroundColor: '#18181b',
    borderWidth: 1,
    borderColor: '#3f3f46',
    borderRadius: 10,
    padding: 10,
    marginBottom: 12,
  },
  suggestTitle: { color: '#a1a1aa', fontSize: 11, marginBottom: 6, fontWeight: '600' },
  suggestItem: { paddingVertical: 6 },
  suggestText: { color: '#818cf8', fontSize: 13, fontWeight: '600' },
  section: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#27272a',
    marginBottom: 16,
  },
  sectionLabel: {
    color: '#a1a1aa',
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    marginBottom: 8,
  },
  backlinkCard: {
    backgroundColor: '#18181b',
    borderWidth: 1,
    borderColor: '#27272a',
    borderRadius: 10,
    padding: 10,
    marginBottom: 8,
  },
  backlinkTitle: { color: '#818cf8', fontWeight: '600', fontSize: 13, marginBottom: 3 },
  backlinkSnippet: { color: '#a1a1aa', fontSize: 12 },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: '#27272a',
    backgroundColor: '#18181b',
  },
  toolItems: { gap: 6, paddingRight: 8 },
  toolBtn: { backgroundColor: '#27272a', paddingHorizontal: 10, paddingVertical: 7, borderRadius: 8 },
  toolBtnText: { color: '#e4e4e7', fontSize: 12, fontWeight: '600' },
  actionBtns: { flexDirection: 'row', gap: 6 },
  cancelBtn: { paddingHorizontal: 10, paddingVertical: 7, borderRadius: 8, backgroundColor: '#27272a' },
  cancelBtnText: { color: '#a1a1aa', fontSize: 12, fontWeight: '600' },
  saveBtn: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 8, backgroundColor: '#6366f1' },
  saveBtnText: { color: '#ffffff', fontSize: 12, fontWeight: '700' },
});
