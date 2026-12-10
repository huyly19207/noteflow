'use client';

import React, { useEffect, useRef, useState } from 'react';
import type { BacklinkItemDTO, BlockType, NoteBlock, NoteDTO } from '@note/shared-types';
import { isSafeImageUrl } from '@note/editor-core';
import {
  decryptVaultPayload,
  encryptVaultPayload,
  generateRecoveryKey,
  resetVaultPassphraseWithRecoveryKey,
  type PeerAwarenessState,
} from '@note/sync-engine';
import {
  ArrowDown,
  ArrowUp,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Code2,
  GitBranch,
  GripVertical,
  Heading1,
  Heading2,
  Image as ImageIcon,
  Link2,
  Lock,
  Minus,
  Plus,
  Quote,
  ShieldCheck,
  Sigma,
  Sparkles,
  Square,
  Table as TableIcon,
  Trash2,
  Unlock,
  Upload,
} from 'lucide-react';
import { CodeBlockWidget, KatexPreview, MermaidPreview } from './RichBlockRenderers';

interface BlockEditorProps {
  note: NoteDTO;
  allWorkspaceNotes: NoteDTO[];
  backlinks: BacklinkItemDTO[];
  remotePeers?: PeerAwarenessState[];
  currentUserId?: string | null;
  onActiveBlockChange?: (blockId: string | null) => void;
  onUploadImage?: (file: File) => Promise<string | null>;
  onChangeTitle: (title: string) => void;
  onSaveBlocks: (blocks: NoteBlock[], encryptedPayload?: string | null) => void;
  onNavigateNoteByTitle: (title: string) => void;
  onSelectNoteId: (noteId: string) => void;
  onAddTag: (tag: string) => void;
  onRemoveTag: (tag: string) => void;
}

const SLASH_OPTIONS: { type: BlockType; label: string; hint: string }[] = [
  { type: 'paragraph', label: 'Văn bản (Text)', hint: 'Đoạn văn bình thường' },
  { type: 'heading1', label: 'Tiêu đề lớn (H1)', hint: 'Mục chính' },
  { type: 'heading2', label: 'Tiêu đề vừa (H2)', hint: 'Mục con' },
  { type: 'todo', label: 'Checklist (To-do)', hint: 'Danh sách việc cần làm' },
  { type: 'bullet', label: 'Danh sách (Bullet)', hint: 'Gạch đầu dòng' },
  { type: 'toggle', label: 'Danh sách thu gọn (Toggle)', hint: 'Ẩn/hiện nội dung chi tiết' },
  { type: 'table', label: 'Bảng dữ liệu (Table)', hint: 'Bảng hàng & cột tương tác' },
  { type: 'callout', label: 'Callout nổi bật', hint: 'Hộp ghi chú quan trọng' },
  { type: 'quote', label: 'Trích dẫn (Quote)', hint: 'Trích dẫn câu nói' },
  { type: 'code', label: 'Code Block', hint: 'Highlight mã nguồn & Copy nhanh' },
  { type: 'math', label: 'Công thức (LaTeX/KaTeX)', hint: 'Hiển thị công thức toán học' },
  { type: 'mermaid', label: 'Sơ đồ (Mermaid)', hint: 'Flowchart, Sequence, ERD...' },
  { type: 'image', label: 'Hình ảnh (Image)', hint: 'Dán URL ảnh hoặc tải ảnh lên' },
  { type: 'divider', label: 'Đường phân cách', hint: 'Kẻ ngang ---' },
];

function createDefaultBlock(type: BlockType): NoteBlock {
  const id = `blk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  if (type === 'todo') return { id, type, content: '', checked: false };
  if (type === 'code') return { id, type, content: '', language: 'typescript' };
  if (type === 'toggle') return { id, type, content: '', details: '', collapsed: false };
  if (type === 'table') {
    return {
      id,
      type,
      content: '',
      rows: [
        ['Cột 1', 'Cột 2'],
        ['', ''],
      ],
    };
  }
  if (type === 'mermaid') {
    return {
      id,
      type,
      content: 'flowchart LR\n  A[Ý tưởng] --> B[Ghi chú]\n  B --> C[Tri thức]',
    };
  }
  if (type === 'image') return { id, type, content: '', url: '', caption: '' };
  return { id, type, content: '' };
}

export function BlockEditor({
  note,
  allWorkspaceNotes,
  backlinks,
  remotePeers = [],
  currentUserId = null,
  onActiveBlockChange,
  onUploadImage,
  onChangeTitle,
  onSaveBlocks,
  onNavigateNoteByTitle,
  onSelectNoteId,
  onAddTag,
  onRemoveTag,
}: BlockEditorProps) {
  const [blocks, setBlocks] = useState<NoteBlock[]>(note.blocks);
  const [slashBlockId, setSlashBlockId] = useState<string | null>(null);
  const [wikiBlockId, setWikiBlockId] = useState<string | null>(null);
  const [wikiQuery, setWikiQuery] = useState('');
  const [newTagInput, setNewTagInput] = useState('');
  const [linkPickerOpen, setLinkPickerOpen] = useState(false);

  // Drag-and-drop state
  const [dragBlockId, setDragBlockId] = useState<string | null>(null);
  const [dragOverBlockId, setDragOverBlockId] = useState<string | null>(null);
  const [uploadingImageBlockId, setUploadingImageBlockId] = useState<string | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const pendingUploadTargetBlockRef = useRef<string | null>(null);

  // E2EE Personal Vault State (with real v2 Recovery Key wrapping)
  const [vaultPassphrase, setVaultPassphrase] = useState('');
  const [vaultUnlocked, setVaultUnlocked] = useState(!note.isEncrypted);
  const [vaultError, setVaultError] = useState<string | null>(null);
  const [recoveryKeyHint, setRecoveryKeyHint] = useState<string | null>(null);
  const [recoveryMode, setRecoveryMode] = useState(false);
  const [recoveryKeyInput, setRecoveryKeyInput] = useState('');
  const [newPassphraseInput, setNewPassphraseInput] = useState('');

  useEffect(() => {
    setSlashBlockId(null);
    setWikiBlockId(null);
    setVaultError(null);
    if (note.isEncrypted) {
      setVaultUnlocked(false);
      setBlocks([]);
    } else {
      setVaultUnlocked(true);
      setBlocks(
        note.blocks.length > 0
          ? note.blocks
          : [{ id: `blk_${Date.now()}`, type: 'paragraph', content: '' }]
      );
    }
  }, [note.id, note.isEncrypted]);

  useEffect(() => {
    if (!note.isEncrypted) {
      setBlocks(
        note.blocks.length > 0
          ? note.blocks
          : [{ id: `blk_${Date.now()}`, type: 'paragraph', content: '' }]
      );
    }
  }, [note.blocks, note.isEncrypted]);

  const commitBlocks = async (nextBlocks: NoteBlock[]) => {
    setBlocks(nextBlocks);
    if (note.isEncrypted) {
      if (!vaultUnlocked || !vaultPassphrase) return;
      const encryptedPayload = await encryptVaultPayload(JSON.stringify(nextBlocks), vaultPassphrase, {
        existingEnvelope: note.encryptedPayload ?? null,
        recoveryKey: recoveryKeyHint ?? undefined,
      });
      onSaveBlocks([], encryptedPayload);
      return;
    }
    onSaveBlocks(nextBlocks, null);
  };

  const handleUnlockVault = async (e: React.FormEvent) => {
    e.preventDefault();
    setVaultError(null);

    if (recoveryMode && note.encryptedPayload) {
      if (!recoveryKeyInput.trim() || newPassphraseInput.trim().length < 6) {
        setVaultError('Vui lòng nhập Recovery Key và Master Password mới (tối thiểu 6 ký tự)');
        return;
      }
      try {
        const { plaintext, updatedEnvelope } = await resetVaultPassphraseWithRecoveryKey(
          note.encryptedPayload,
          recoveryKeyInput.trim(),
          newPassphraseInput.trim()
        );
        const parsed = JSON.parse(plaintext) as NoteBlock[];
        setBlocks(parsed);
        setVaultPassphrase(newPassphraseInput.trim());
        setRecoveryKeyHint(recoveryKeyInput.trim().toUpperCase());
        setVaultUnlocked(true);
        setRecoveryMode(false);
        setRecoveryKeyInput('');
        setNewPassphraseInput('');
        onSaveBlocks([], updatedEnvelope);
      } catch {
        setVaultError('Recovery Key không khớp hoặc dữ liệu mã hóa không hỗ trợ khôi phục v2.');
      }
      return;
    }

    if (!vaultPassphrase.trim()) {
      setVaultError('Vui lòng nhập Master Password');
      return;
    }
    if (!note.encryptedPayload) {
      const initial: NoteBlock[] = [
        {
          id: `blk_${Date.now()}`,
          type: 'callout',
          content: 'Kho E2EE v2 đã mở khóa! Nội dung mã hóa AES-256-GCM và đã bọc khóa dự phòng bằng Recovery Key.',
        },
      ];
      const generatedKey = generateRecoveryKey();
      const encrypted = await encryptVaultPayload(JSON.stringify(initial), vaultPassphrase, {
        recoveryKey: generatedKey,
      });
      setBlocks(initial);
      setVaultUnlocked(true);
      setRecoveryKeyHint(generatedKey);
      onSaveBlocks([], encrypted);
      return;
    }

    try {
      const plainJson = await decryptVaultPayload(note.encryptedPayload, vaultPassphrase);
      const parsed = JSON.parse(plainJson) as NoteBlock[];
      setBlocks(parsed);
      setVaultUnlocked(true);
    } catch {
      setVaultError('Master Password không đúng hoặc dữ liệu mã hóa không hợp lệ.');
    }
  };

  const updateBlock = (id: string, patch: Partial<NoteBlock>) => {
    const next = blocks.map((b) => (b.id === id ? { ...b, ...patch } : b));
    void commitBlocks(next);
  };

  const moveBlock = (fromIndex: number, toIndex: number) => {
    if (fromIndex === toIndex || toIndex < 0 || toIndex >= blocks.length) return;
    const next = [...blocks];
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);
    void commitBlocks(next);
  };

  const handleDropOnBlock = (targetId: string) => {
    if (!dragBlockId || dragBlockId === targetId) {
      setDragBlockId(null);
      setDragOverBlockId(null);
      return;
    }
    const fromIdx = blocks.findIndex((b) => b.id === dragBlockId);
    const toIdx = blocks.findIndex((b) => b.id === targetId);
    if (fromIdx !== -1 && toIdx !== -1) {
      moveBlock(fromIdx, toIdx);
    }
    setDragBlockId(null);
    setDragOverBlockId(null);
  };

  const handleContentChange = (block: NoteBlock, value: string) => {
    if (value === '/') {
      setSlashBlockId(block.id);
    } else if (slashBlockId === block.id && !value.startsWith('/')) {
      setSlashBlockId(null);
    }

    const lastWikiStart = value.lastIndexOf('[[');
    const lastWikiClose = value.lastIndexOf(']]');
    if (lastWikiStart !== -1 && lastWikiStart > lastWikiClose) {
      setWikiBlockId(block.id);
      setWikiQuery(value.slice(lastWikiStart + 2));
    } else if (wikiBlockId === block.id) {
      setWikiBlockId(null);
    }

    // Markdown quick auto-convert
    if (block.type === 'paragraph') {
      if (value.startsWith('# ')) {
        updateBlock(block.id, { type: 'heading1', content: value.slice(2) });
        return;
      }
      if (value.startsWith('## ')) {
        updateBlock(block.id, { type: 'heading2', content: value.slice(3) });
        return;
      }
      if (value.startsWith('[] ') || value.startsWith('- [ ] ')) {
        updateBlock(block.id, {
          type: 'todo',
          checked: false,
          content: value.replace(/^(\[\] |- \[ \] )/, ''),
        });
        return;
      }
      if (value.startsWith('- ')) {
        updateBlock(block.id, { type: 'bullet', content: value.slice(2) });
        return;
      }
      if (value.startsWith('> ')) {
        updateBlock(block.id, { type: 'quote', content: value.slice(2) });
        return;
      }
      if (value === '---') {
        updateBlock(block.id, { type: 'divider', content: '' });
        return;
      }
    }

    updateBlock(block.id, { content: value });
  };

  const insertBlockAfter = (afterId: string, type: BlockType = 'paragraph') => {
    const idx = blocks.findIndex((b) => b.id === afterId);
    const newBlock = createDefaultBlock(type);
    const next = [...blocks];
    next.splice(idx + 1, 0, newBlock);
    void commitBlocks(next);
  };

  const removeBlock = (id: string) => {
    if (blocks.length <= 1) {
      updateBlock(id, { type: 'paragraph', content: '' });
      return;
    }
    void commitBlocks(blocks.filter((b) => b.id !== id));
  };

  const applyWikiLink = (block: NoteBlock, targetTitle: string) => {
    const idx = block.content.lastIndexOf('[[');
    const prefix = idx >= 0 ? block.content.slice(0, idx) : block.content;
    updateBlock(block.id, { content: `${prefix}[[${targetTitle}]] ` });
    setWikiBlockId(null);
  };

  const triggerImageUpload = (blockId: string) => {
    pendingUploadTargetBlockRef.current = blockId;
    imageInputRef.current?.click();
  };

  const handleImageFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const targetBlockId = pendingUploadTargetBlockRef.current;
    if (!file || !targetBlockId || !onUploadImage) return;

    setUploadingImageBlockId(targetBlockId);
    try {
      const uploadedUrl = await onUploadImage(file);
      if (uploadedUrl && isSafeImageUrl(uploadedUrl)) {
        updateBlock(targetBlockId, {
          url: uploadedUrl,
          caption: file.name,
          content: file.name,
        });
      }
    } finally {
      setUploadingImageBlockId(null);
      pendingUploadTargetBlockRef.current = null;
    }
  };

  const renderWikiPills = (text: string) => {
    const matches = Array.from(text.matchAll(/\[\[([^[\]|]+)(?:\|([^[\]]+))?\]\]/g));
    if (matches.length === 0) return null;
    return (
      <div className="flex flex-wrap gap-1.5 mt-1">
        {matches.map((m, i) => {
          const targetTitle = m[1].trim();
          return (
            <button
              key={`${targetTitle}-${i}`}
              type="button"
              onClick={() => onNavigateNoteByTitle(targetTitle)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium bg-[var(--accent-soft)] text-[var(--accent)] hover:underline"
            >
              <Link2 className="w-3 h-3" />
              {m[2]?.trim() || targetTitle}
            </button>
          );
        })}
      </div>
    );
  };

  if (note.isEncrypted && !vaultUnlocked) {
    return (
      <div className="max-w-md mx-auto mt-16 p-6 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] shadow-sm">
        <div className="flex items-center gap-3 mb-4">
          <div className="p-2.5 rounded-xl bg-amber-500/15 text-amber-500">
            <Lock className="w-6 h-6" />
          </div>
          <div>
            <h2 className="font-semibold text-base">Ghi chú E2EE Zero-Knowledge</h2>
            <p className="text-xs text-[var(--text-muted)]">
              Mã hóa AES-256-GCM tại trình duyệt · Server không đọc được nội dung
            </p>
          </div>
        </div>

        <form onSubmit={handleUnlockVault} className="space-y-3">
          {recoveryMode && note.encryptedPayload ? (
            <>
              <input
                type="text"
                value={recoveryKeyInput}
                onChange={(e) => setRecoveryKeyInput(e.target.value)}
                placeholder="Nhập Recovery Key (XXXX-XXXX-...)"
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-primary)] outline-none focus:border-[var(--accent)]"
              />
              <input
                type="password"
                value={newPassphraseInput}
                onChange={(e) => setNewPassphraseInput(e.target.value)}
                placeholder="Đặt Master Password mới..."
                className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-primary)] outline-none focus:border-[var(--accent)]"
              />
            </>
          ) : (
            <input
              type="password"
              value={vaultPassphrase}
              onChange={(e) => setVaultPassphrase(e.target.value)}
              placeholder={
                note.encryptedPayload
                  ? 'Nhập Master Password để giải mã...'
                  : 'Đặt Master Password cho ghi chú mật này...'
              }
              className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-primary)] outline-none focus:border-[var(--accent)]"
            />
          )}
          {vaultError && <p className="text-xs text-red-500">{vaultError}</p>}
          <button
            type="submit"
            className="w-full py-2 px-4 rounded-lg bg-[var(--accent)] text-white text-sm font-medium hover:opacity-90 flex items-center justify-center gap-2"
          >
            <Unlock className="w-4 h-4" />
            {recoveryMode
              ? 'Khôi phục & Đặt lại Master Password'
              : note.encryptedPayload
                ? 'Mở khóa ghi chú'
                : 'Khởi tạo & Mã hóa AES-256-GCM'}
          </button>
          {note.encryptedPayload && (
            <button
              type="button"
              onClick={() => {
                setRecoveryMode((m) => !m);
                setVaultError(null);
              }}
              className="w-full text-center text-xs text-[var(--accent)] hover:underline pt-1"
            >
              {recoveryMode
                ? '← Quay lại mở bằng Master Password'
                : 'Quên Master Password? Khôi phục bằng Recovery Key'}
            </button>
          )}
        </form>
      </div>
    );
  }

  const wikiCandidates = allWorkspaceNotes
    .filter(
      (n) =>
        n.id !== note.id &&
        !n.deletedAt &&
        n.title.toLowerCase().includes(wikiQuery.trim().toLowerCase())
    )
    .slice(0, 6);

  const peersByBlock = new Map<string, PeerAwarenessState[]>();
  for (const peer of remotePeers) {
    if (peer.userId === currentUserId || !peer.activeBlockId) continue;
    const list = peersByBlock.get(peer.activeBlockId) ?? [];
    list.push(peer);
    peersByBlock.set(peer.activeBlockId, list);
  }

  const lastBlockId = blocks[blocks.length - 1]?.id;

  return (
    <div className="max-w-[780px] mx-auto px-4 sm:px-8 py-4 md:py-8 pb-24">
      <input
        ref={imageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        onChange={(e) => void handleImageFileSelected(e)}
        className="hidden"
      />

      {note.isEncrypted && (
        <div className="mb-4 px-3 py-2 rounded-lg bg-amber-500/10 border border-amber-500/30 flex items-center justify-between text-xs text-amber-600 dark:text-amber-400">
          <span className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4" />
            Đang mở khóa E2EE Vault (Tắt Search để bảo vệ tuyệt đối)
          </span>
          <button
            type="button"
            onClick={() => {
              setVaultUnlocked(false);
              setVaultPassphrase('');
            }}
            className="underline font-medium"
          >
            Khóa lại
          </button>
        </div>
      )}

      {recoveryKeyHint && (
        <div className="mb-4 p-3 rounded-lg bg-indigo-500/10 border border-indigo-500/30 text-xs">
          <div className="font-semibold mb-1">Recovery Key dự phòng (Hãy lưu ở nơi an toàn):</div>
          <code className="font-mono select-all">{recoveryKeyHint}</code>
        </div>
      )}

      {/* Note Title */}
      <input
        type="text"
        value={note.title}
        onChange={(e) => onChangeTitle(e.target.value)}
        placeholder="Nhập tiêu đề..."
        className="w-full text-2xl md:text-3xl font-bold bg-transparent outline-none tracking-tight mb-2 md:mb-3"
      />

      {/* Properties / Tags Row */}
      <div className="flex flex-wrap items-center gap-1.5 mb-3 md:mb-6 pb-3 md:pb-4 border-b border-[var(--border-subtle)]">
        {note.tags.map((tag) => (
          <span
            key={tag}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-[var(--bg-elevated)] text-[var(--text-muted)]"
          >
            #{tag}
            <button
              type="button"
              onClick={() => onRemoveTag(tag)}
              className="hover:text-red-500 ml-0.5"
              title="Xóa thẻ"
            >
              ×
            </button>
          </span>
        ))}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const clean = newTagInput.trim().replace(/^#/, '').toLowerCase();
            if (clean) {
              onAddTag(clean);
              setNewTagInput('');
            }
          }}
          className="inline-flex items-center"
        >
          <input
            type="text"
            value={newTagInput}
            onChange={(e) => setNewTagInput(e.target.value)}
            placeholder="+ Thêm nhãn"
            className="text-xs px-2 py-0.5 rounded bg-transparent outline-none text-[var(--text-muted)] focus:bg-[var(--bg-elevated)] w-28"
          />
        </form>
      </div>

      {/* Visual One-Tap Toolbar (single clean horizontal row on Phone; wrapped on iPad/Laptop) */}
      <div className="mb-4 md:mb-5 p-1.5 md:p-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] flex items-center gap-1.5 relative">
        <div className="flex items-center gap-1 overflow-x-auto md:flex-wrap flex-1 min-w-0">
          <button
            type="button"
            onClick={() => lastBlockId && insertBlockAfter(lastBlockId, 'heading1')}
            className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs hover:bg-[var(--bg-elevated)] transition"
            title="Thêm tiêu đề lớn"
          >
            <Heading1 className="w-3.5 h-3.5" /> H1
          </button>
          <button
            type="button"
            onClick={() => lastBlockId && insertBlockAfter(lastBlockId, 'heading2')}
            className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs hover:bg-[var(--bg-elevated)] transition"
            title="Thêm tiêu đề nhỏ"
          >
            <Heading2 className="w-3.5 h-3.5" /> H2
          </button>
          <button
            type="button"
            onClick={() => lastBlockId && insertBlockAfter(lastBlockId, 'todo')}
            className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs hover:bg-[var(--bg-elevated)] transition"
            title="Thêm danh sách việc cần làm"
          >
            <CheckSquare className="w-3.5 h-3.5 text-[var(--accent)]" /> Todo
          </button>
          <button
            type="button"
            onClick={() => lastBlockId && insertBlockAfter(lastBlockId, 'toggle')}
            className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs hover:bg-[var(--bg-elevated)] transition"
            title="Thêm danh sách thu gọn (Toggle)"
          >
            <ChevronRight className="w-3.5 h-3.5" /> Toggle
          </button>
          <button
            type="button"
            onClick={() => lastBlockId && insertBlockAfter(lastBlockId, 'table')}
            className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs hover:bg-[var(--bg-elevated)] transition"
            title="Thêm bảng dữ liệu"
          >
            <TableIcon className="w-3.5 h-3.5" /> Bảng
          </button>
          <button
            type="button"
            onClick={() => lastBlockId && insertBlockAfter(lastBlockId, 'code')}
            className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs hover:bg-[var(--bg-elevated)] transition"
            title="Thêm Code Block"
          >
            <Code2 className="w-3.5 h-3.5" /> Code
          </button>
          <button
            type="button"
            onClick={() => lastBlockId && insertBlockAfter(lastBlockId, 'math')}
            className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs hover:bg-[var(--bg-elevated)] transition"
            title="Thêm công thức KaTeX"
          >
            <Sigma className="w-3.5 h-3.5" /> KaTeX
          </button>
          <button
            type="button"
            onClick={() => lastBlockId && insertBlockAfter(lastBlockId, 'mermaid')}
            className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs hover:bg-[var(--bg-elevated)] transition"
            title="Thêm sơ đồ Mermaid"
          >
            <GitBranch className="w-3.5 h-3.5 text-emerald-500" /> Mermaid
          </button>
          <button
            type="button"
            onClick={() => lastBlockId && insertBlockAfter(lastBlockId, 'image')}
            className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs hover:bg-[var(--bg-elevated)] transition"
            title="Thêm hình ảnh"
          >
            <ImageIcon className="w-3.5 h-3.5" /> Ảnh
          </button>
          <button
            type="button"
            onClick={() => lastBlockId && insertBlockAfter(lastBlockId, 'callout')}
            className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs hover:bg-[var(--bg-elevated)] transition"
            title="Thêm hộp ghi chú nổi bật"
          >
            <Sparkles className="w-3.5 h-3.5 text-amber-400" /> Callout
          </button>
          <button
            type="button"
            onClick={() => lastBlockId && insertBlockAfter(lastBlockId, 'quote')}
            className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs hover:bg-[var(--bg-elevated)] transition"
            title="Thêm trích dẫn"
          >
            <Quote className="w-3.5 h-3.5" /> Quote
          </button>
          <button
            type="button"
            onClick={() => lastBlockId && insertBlockAfter(lastBlockId, 'divider')}
            className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs hover:bg-[var(--bg-elevated)] transition"
            title="Thêm đường kẻ ngang"
          >
            <Minus className="w-3.5 h-3.5" /> Kẻ ngang
          </button>
        </div>

        {!note.isEncrypted && (
          <div className="relative shrink-0">
            <button
              type="button"
              onClick={() => setLinkPickerOpen((v) => !v)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs bg-[var(--accent-soft)] text-[var(--accent)] font-medium hover:opacity-90 transition"
              title="Chọn một ghi chú khác để gắn liên kết"
            >
              <Link2 className="w-3.5 h-3.5" /> <span className="hidden sm:inline">Liên kết</span>
            </button>
            {linkPickerOpen && (
              <div className="absolute right-0 md:left-0 top-9 z-30 w-64 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-primary)] shadow-xl p-1.5 max-h-56 overflow-y-auto">
                <div className="px-2 py-1 text-[10px] font-semibold uppercase text-[var(--text-muted)]">
                  Chọn ghi chú để liên kết
                </div>
                {allWorkspaceNotes
                  .filter((n) => n.id !== note.id && !n.deletedAt)
                  .map((cand) => (
                    <button
                      key={cand.id}
                      type="button"
                      onClick={() => {
                        const lastBlock = blocks[blocks.length - 1];
                        const sep = lastBlock.content.trim() ? ' ' : '';
                        updateBlock(lastBlock.id, {
                          content: `${lastBlock.content}${sep}[[${cand.title || 'Ghi chú'}]] `,
                        });
                        setLinkPickerOpen(false);
                      }}
                      className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-xs flex items-center gap-2"
                    >
                      <Link2 className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                      <span className="truncate">{cand.title || 'Chưa có tiêu đề'}</span>
                    </button>
                  ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Blocks Canvas with Drag & Drop + Live Awareness */}
      <div className="space-y-2.5">
        {blocks.map((block, blockIndex) => {
          const activeRemotePeers = peersByBlock.get(block.id) ?? [];
          const isDropTarget = dragOverBlockId === block.id && dragBlockId !== block.id;

          return (
            <div
              key={block.id}
              draggable
              onDragStart={(e) => {
                setDragBlockId(block.id);
                e.dataTransfer.effectAllowed = 'move';
              }}
              onDragOver={(e) => {
                e.preventDefault();
                if (dragOverBlockId !== block.id) setDragOverBlockId(block.id);
              }}
              onDragLeave={() => {
                if (dragOverBlockId === block.id) setDragOverBlockId(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                handleDropOnBlock(block.id);
              }}
              onDragEnd={() => {
                setDragBlockId(null);
                setDragOverBlockId(null);
              }}
              className={`group relative flex items-start gap-1.5 rounded-xl transition ${
                isDropTarget ? 'border-t-2 border-[var(--accent)] pt-1' : ''
              } ${
                activeRemotePeers.length > 0
                  ? 'ring-1 ring-indigo-500/40 bg-indigo-500/[0.03] px-1.5 py-1'
                  : ''
              }`}
            >
              {/* Block Controls: Drag Handle + Reorder + Add + Delete */}
              <div className="opacity-0 group-hover:opacity-100 transition flex items-center gap-0.5 pt-1.5 select-none shrink-0">
                <span
                  title="Kéo thả để sắp xếp block"
                  className="p-0.5 rounded cursor-grab active:cursor-grabbing text-[var(--text-muted)] hover:bg-[var(--bg-elevated)]"
                >
                  <GripVertical className="w-3.5 h-3.5" />
                </span>
                <button
                  type="button"
                  onClick={() => moveBlock(blockIndex, blockIndex - 1)}
                  disabled={blockIndex === 0}
                  title="Di chuyển lên"
                  className="p-0.5 rounded hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] disabled:opacity-25"
                >
                  <ArrowUp className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => moveBlock(blockIndex, blockIndex + 1)}
                  disabled={blockIndex === blocks.length - 1}
                  title="Di chuyển xuống"
                  className="p-0.5 rounded hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] disabled:opacity-25"
                >
                  <ArrowDown className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => insertBlockAfter(block.id, 'paragraph')}
                  title="Thêm block bên dưới"
                  className="p-0.5 rounded hover:bg-[var(--bg-elevated)] text-[var(--text-muted)]"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => removeBlock(block.id)}
                  title="Xóa block"
                  className="p-0.5 rounded hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:text-red-500"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="flex-1 min-w-0 relative">
                {/* Live Peer Awareness Badges */}
                {activeRemotePeers.length > 0 && (
                  <div className="flex flex-wrap gap-1 mb-1">
                    {activeRemotePeers.map((peer) => (
                      <span
                        key={peer.userId}
                        style={{ backgroundColor: peer.color }}
                        className="text-[10px] font-medium text-white px-1.5 py-0.5 rounded-full"
                      >
                        {peer.email} đang sửa...
                      </span>
                    ))}
                  </div>
                )}

                {block.type === 'divider' ? (
                  <div className="py-3">
                    <hr className="border-[var(--border-subtle)]" />
                  </div>
                ) : block.type === 'todo' ? (
                  <div className="flex items-start gap-2.5 py-0.5">
                    <button
                      type="button"
                      onClick={() => updateBlock(block.id, { checked: !block.checked })}
                      className="mt-1 text-[var(--accent)]"
                    >
                      {block.checked ? (
                        <CheckSquare className="w-4 h-4" />
                      ) : (
                        <Square className="w-4 h-4 text-[var(--text-muted)]" />
                      )}
                    </button>
                    <input
                      type="text"
                      value={block.content}
                      onFocus={() => onActiveBlockChange?.(block.id)}
                      onChange={(e) => handleContentChange(block, e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          insertBlockAfter(block.id, 'todo');
                        }
                      }}
                      placeholder="Việc cần làm..."
                      className={`w-full bg-transparent outline-none text-[15px] leading-relaxed ${
                        block.checked ? 'line-through text-[var(--text-muted)]' : ''
                      }`}
                    />
                  </div>
                ) : block.type === 'bullet' ? (
                  <div className="flex items-start gap-2.5 py-0.5">
                    <span className="mt-2 w-1.5 h-1.5 rounded-full bg-[var(--text-muted)] shrink-0" />
                    <input
                      type="text"
                      value={block.content}
                      onFocus={() => onActiveBlockChange?.(block.id)}
                      onChange={(e) => handleContentChange(block, e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          insertBlockAfter(block.id, 'bullet');
                        }
                      }}
                      placeholder="Mục danh sách..."
                      className="w-full bg-transparent outline-none text-[15px] leading-relaxed"
                    />
                  </div>
                ) : block.type === 'toggle' ? (
                  <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-2.5">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => updateBlock(block.id, { collapsed: !block.collapsed })}
                        className="p-0.5 rounded hover:bg-[var(--bg-elevated)] text-[var(--text-muted)]"
                        title={block.collapsed ? 'Mở rộng' : 'Thu gọn'}
                      >
                        {block.collapsed ? (
                          <ChevronRight className="w-4 h-4" />
                        ) : (
                          <ChevronDown className="w-4 h-4" />
                        )}
                      </button>
                      <input
                        type="text"
                        value={block.content}
                        onFocus={() => onActiveBlockChange?.(block.id)}
                        onChange={(e) => handleContentChange(block, e.target.value)}
                        placeholder="Tiêu đề mục thu gọn..."
                        className="w-full bg-transparent outline-none text-sm font-semibold"
                      />
                    </div>
                    {!block.collapsed && (
                      <textarea
                        rows={Math.max(2, (block.details || '').split('\n').length)}
                        value={block.details ?? ''}
                        onFocus={() => onActiveBlockChange?.(block.id)}
                        onChange={(e) => updateBlock(block.id, { details: e.target.value })}
                        placeholder="Nội dung chi tiết bên trong mục thu gọn..."
                        className="w-full mt-2 pl-6 bg-transparent outline-none resize-y text-sm leading-relaxed text-[var(--text-muted)]"
                      />
                    )}
                  </div>
                ) : block.type === 'table' ? (
                  (() => {
                    const rows =
                      block.rows && block.rows.length > 0
                        ? block.rows
                        : [
                            ['Cột 1', 'Cột 2'],
                            ['', ''],
                          ];
                    const updateCell = (rIdx: number, cIdx: number, val: string) => {
                      const nextRows = rows.map((row, ri) =>
                        ri === rIdx ? row.map((cell, ci) => (ci === cIdx ? val : cell)) : row
                      );
                      updateBlock(block.id, { rows: nextRows });
                    };
                    const addRow = () => {
                      const cols = rows[0]?.length || 2;
                      updateBlock(block.id, { rows: [...rows, Array(cols).fill('')] });
                    };
                    const addCol = () => {
                      updateBlock(block.id, {
                        rows: rows.map((r, ri) => [...r, ri === 0 ? `Cột ${r.length + 1}` : '']),
                      });
                    };
                    const removeLastRow = () => {
                      if (rows.length <= 2) return;
                      updateBlock(block.id, { rows: rows.slice(0, -1) });
                    };
                    return (
                      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] overflow-hidden">
                        <div className="overflow-x-auto">
                          <table className="w-full border-collapse text-xs">
                            <tbody>
                              {rows.map((row, rIdx) => (
                                <tr
                                  key={rIdx}
                                  className={rIdx === 0 ? 'bg-[var(--bg-elevated)] font-semibold' : ''}
                                >
                                  {row.map((cell, cIdx) => (
                                    <td
                                      key={cIdx}
                                      className="border border-[var(--border-subtle)] p-1.5 min-w-[110px]"
                                    >
                                      <input
                                        type="text"
                                        value={cell}
                                        onFocus={() => onActiveBlockChange?.(block.id)}
                                        onChange={(e) => updateCell(rIdx, cIdx, e.target.value)}
                                        placeholder={rIdx === 0 ? `Cột ${cIdx + 1}` : '...'}
                                        className="w-full bg-transparent outline-none"
                                      />
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                        <div className="flex items-center gap-2 px-2.5 py-1.5 border-t border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)]">
                          <button
                            type="button"
                            onClick={addRow}
                            className="px-2 py-0.5 rounded hover:bg-[var(--bg-elevated)]"
                          >
                            + Thêm hàng
                          </button>
                          <button
                            type="button"
                            onClick={addCol}
                            className="px-2 py-0.5 rounded hover:bg-[var(--bg-elevated)]"
                          >
                            + Thêm cột
                          </button>
                          {rows.length > 2 && (
                            <button
                              type="button"
                              onClick={removeLastRow}
                              className="px-2 py-0.5 rounded hover:bg-[var(--bg-elevated)] text-red-400"
                            >
                              - Xóa hàng cuối
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })()
                ) : block.type === 'callout' ? (
                  <div className="flex items-start gap-3 p-3.5 rounded-xl bg-[var(--accent-soft)] border border-indigo-500/20">
                    <Sparkles className="w-4 h-4 text-[var(--accent)] mt-1 shrink-0" />
                    <textarea
                      rows={Math.max(1, Math.ceil(block.content.length / 72))}
                      value={block.content}
                      onFocus={() => onActiveBlockChange?.(block.id)}
                      onChange={(e) => handleContentChange(block, e.target.value)}
                      placeholder="Nội dung ghi chú nổi bật..."
                      className="w-full bg-transparent outline-none resize-none text-sm leading-relaxed"
                    />
                  </div>
                ) : block.type === 'quote' ? (
                  <div className="flex items-start gap-3 pl-3.5 py-1 border-l-3 border-[var(--accent)]">
                    <Quote className="w-3.5 h-3.5 text-[var(--text-muted)] mt-1 shrink-0" />
                    <textarea
                      rows={Math.max(1, Math.ceil(block.content.length / 72))}
                      value={block.content}
                      onFocus={() => onActiveBlockChange?.(block.id)}
                      onChange={(e) => handleContentChange(block, e.target.value)}
                      placeholder="Trích dẫn..."
                      className="w-full bg-transparent outline-none resize-none italic text-[15px] text-[var(--text-muted)]"
                    />
                  </div>
                ) : block.type === 'code' ? (
                  <CodeBlockWidget
                    code={block.content}
                    language={block.language || 'typescript'}
                    onFocus={() => onActiveBlockChange?.(block.id)}
                    onChangeCode={(next) => handleContentChange(block, next)}
                    onChangeLanguage={(lang) => updateBlock(block.id, { language: lang })}
                  />
                ) : block.type === 'math' ? (
                  <div className="p-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] space-y-2">
                    <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                      <Sigma className="w-3.5 h-3.5 text-[var(--accent)]" />
                      LaTeX / KaTeX Formula (Live Preview)
                    </div>
                    <input
                      type="text"
                      value={block.content}
                      onFocus={() => onActiveBlockChange?.(block.id)}
                      onChange={(e) => handleContentChange(block, e.target.value)}
                      placeholder="E = mc^2"
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--bg-primary)] border border-[var(--border-subtle)] font-mono text-xs outline-none focus:border-[var(--accent)]"
                    />
                    <div className="rounded-lg bg-[var(--bg-elevated)] px-3 py-1">
                      <KatexPreview formula={block.content} />
                    </div>
                  </div>
                ) : block.type === 'mermaid' ? (
                  <div className="p-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] space-y-2">
                    <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                      <GitBranch className="w-3.5 h-3.5 text-emerald-500" />
                      Sơ đồ Mermaid (Strict Safe Render)
                    </div>
                    <textarea
                      rows={Math.max(3, block.content.split('\n').length)}
                      value={block.content}
                      onFocus={() => onActiveBlockChange?.(block.id)}
                      onChange={(e) => handleContentChange(block, e.target.value)}
                      placeholder="flowchart LR&#10;  A --> B"
                      className="w-full p-2.5 rounded-lg bg-[var(--bg-primary)] border border-[var(--border-subtle)] font-mono text-xs outline-none focus:border-[var(--accent)] resize-y"
                    />
                    <div className="rounded-lg bg-[var(--bg-primary)] border border-[var(--border-subtle)] p-2">
                      <MermaidPreview code={block.content} />
                    </div>
                  </div>
                ) : block.type === 'image' ? (
                  <div className="p-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="url"
                        value={block.url ?? ''}
                        onFocus={() => onActiveBlockChange?.(block.id)}
                        onChange={(e) => updateBlock(block.id, { url: e.target.value })}
                        placeholder="Dán đường dẫn ảnh (https://...) hoặc bấm Tải ảnh lên"
                        className="flex-1 min-w-[200px] px-2.5 py-1.5 rounded-lg bg-[var(--bg-primary)] border border-[var(--border-subtle)] text-xs outline-none focus:border-[var(--accent)]"
                      />
                      {onUploadImage && (
                        <button
                          type="button"
                          onClick={() => triggerImageUpload(block.id)}
                          disabled={uploadingImageBlockId === block.id}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[var(--accent)] text-white text-xs font-medium hover:opacity-90 disabled:opacity-50"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          {uploadingImageBlockId === block.id ? 'Đang tải...' : 'Tải ảnh lên'}
                        </button>
                      )}
                    </div>
                    {block.url && !isSafeImageUrl(block.url) && (
                      <p className="text-xs text-red-500">
                        URL ảnh không hợp lệ hoặc bị chặn vì lý do bảo mật (chặn SVG/javascript).
                      </p>
                    )}
                    {block.url && isSafeImageUrl(block.url) && (
                      <div className="space-y-1.5">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={block.url}
                          alt={block.caption || 'Ảnh đính kèm'}
                          className="max-h-96 rounded-lg border border-[var(--border-subtle)] mx-auto object-contain"
                        />
                        <input
                          type="text"
                          value={block.caption ?? ''}
                          onChange={(e) =>
                            updateBlock(block.id, { caption: e.target.value, content: e.target.value })
                          }
                          placeholder="Chú thích ảnh..."
                          className="w-full text-center text-xs bg-transparent outline-none text-[var(--text-muted)]"
                        />
                      </div>
                    )}
                  </div>
                ) : (
                  <textarea
                    rows={Math.max(1, Math.ceil(Math.max(1, block.content.length) / 76))}
                    value={block.content}
                    onFocus={() => onActiveBlockChange?.(block.id)}
                    onChange={(e) => handleContentChange(block, e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        insertBlockAfter(block.id, 'paragraph');
                      }
                    }}
                    placeholder={
                      block.type === 'heading1'
                        ? 'Tiêu đề lớn...'
                        : block.type === 'heading2'
                          ? 'Tiêu đề vừa...'
                          : 'Viết nội dung hoặc gõ "/" để chèn khối...'
                    }
                    className={`w-full bg-transparent outline-none resize-none leading-relaxed ${
                      block.type === 'heading1'
                        ? 'text-2xl font-bold mt-3'
                        : block.type === 'heading2'
                          ? 'text-xl font-semibold mt-2'
                          : block.type === 'heading3'
                            ? 'text-lg font-semibold mt-1'
                            : 'text-[15px]'
                    }`}
                  />
                )}

                {/* Clickable [[WikiLink]] pills */}
                {!note.isEncrypted && renderWikiPills(block.content)}

                {/* Slash Command Popup */}
                {slashBlockId === block.id && (
                  <div className="absolute left-0 top-9 z-30 w-68 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-primary)] shadow-xl p-1.5 max-h-72 overflow-y-auto">
                    <div className="px-2 py-1 text-[10px] font-semibold uppercase text-[var(--text-muted)]">
                      Chèn khối nội dung
                    </div>
                    {SLASH_OPTIONS.map((opt) => (
                      <button
                        key={opt.type}
                        type="button"
                        onClick={() => {
                          const fresh = createDefaultBlock(opt.type);
                          updateBlock(block.id, { ...fresh, id: block.id });
                          setSlashBlockId(null);
                        }}
                        className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-elevated)] flex flex-col"
                      >
                        <span className="text-xs font-medium">{opt.label}</span>
                        <span className="text-[11px] text-[var(--text-muted)]">{opt.hint}</span>
                      </button>
                    ))}
                  </div>
                )}

                {/* [[WikiLink]] Autocomplete Popup */}
                {wikiBlockId === block.id && (
                  <div className="absolute left-0 top-9 z-30 w-72 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-primary)] shadow-xl p-1.5">
                    <div className="px-2 py-1 text-[10px] font-semibold uppercase text-[var(--text-muted)]">
                      Liên kết tới ghi chú (Backlink)
                    </div>
                    {wikiCandidates.length === 0 ? (
                      <div className="px-2.5 py-2 text-xs text-[var(--text-muted)]">
                        Không tìm thấy ghi chú phù hợp
                      </div>
                    ) : (
                      wikiCandidates.map((cand) => (
                        <button
                          key={cand.id}
                          type="button"
                          onClick={() => applyWikiLink(block, cand.title)}
                          className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-xs flex items-center gap-2"
                        >
                          <Link2 className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                          <span className="truncate">{cand.title}</span>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Friendly Related Notes Footer */}
      {!note.isEncrypted && (
        <div className="mt-10 pt-6 border-t border-[var(--border-subtle)]">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-3 flex items-center gap-1.5">
            <Link2 className="w-3.5 h-3.5" />
            {backlinks.length} Ghi chú liên quan
          </h3>
          {backlinks.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)]">
              Chưa có ghi chú nào liên kết tới trang này. Bấm nút{' '}
              <span className="font-medium text-[var(--accent)]">Liên kết</span> ở thanh công cụ
              phía trên để nối các ghi chú lại với nhau.
            </p>
          ) : (
            <div className="space-y-2">
              {backlinks.map((bl) => (
                <button
                  key={bl.sourceNoteId}
                  type="button"
                  onClick={() => onSelectNoteId(bl.sourceNoteId)}
                  className="w-full text-left p-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] hover:border-[var(--accent)] transition"
                >
                  <div className="text-sm font-medium text-[var(--accent)] mb-1">{bl.title}</div>
                  <div className="text-xs text-[var(--text-muted)] line-clamp-2">{bl.snippet}</div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
