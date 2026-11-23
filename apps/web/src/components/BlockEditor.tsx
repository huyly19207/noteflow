'use client';

import React, { useEffect, useState } from 'react';
import type { BacklinkItemDTO, BlockType, NoteBlock, NoteDTO } from '@note/shared-types';
import { decryptVaultPayload, encryptVaultPayload, generateRecoveryKey } from '@note/sync-engine';
import {
  CheckSquare,
  Code2,
  Heading1,
  Heading2,
  Link2,
  Lock,
  Minus,
  Plus,
  Quote,
  ShieldCheck,
  Sigma,
  Sparkles,
  Square,
  Trash2,
  Unlock,
} from 'lucide-react';

interface BlockEditorProps {
  note: NoteDTO;
  allWorkspaceNotes: NoteDTO[];
  backlinks: BacklinkItemDTO[];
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
  { type: 'callout', label: 'Callout nổi bật', hint: 'Hộp ghi chú quan trọng' },
  { type: 'quote', label: 'Trích dẫn (Quote)', hint: 'Trích dẫn câu nói' },
  { type: 'code', label: 'Code Block', hint: 'Mã nguồn (TS, JS, Python...)' },
  { type: 'math', label: 'Công thức (LaTeX)', hint: 'Toán học & ký hiệu' },
  { type: 'divider', label: 'Đường phân cách', hint: 'Kẻ ngang ---' },
];

export function BlockEditor({
  note,
  allWorkspaceNotes,
  backlinks,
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

  // E2EE Personal Vault State
  const [vaultPassphrase, setVaultPassphrase] = useState('');
  const [vaultUnlocked, setVaultUnlocked] = useState(!note.isEncrypted);
  const [vaultError, setVaultError] = useState<string | null>(null);
  const [recoveryKeyHint, setRecoveryKeyHint] = useState<string | null>(null);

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
      const encryptedPayload = await encryptVaultPayload(JSON.stringify(nextBlocks), vaultPassphrase);
      onSaveBlocks([], encryptedPayload);
      return;
    }
    onSaveBlocks(nextBlocks, null);
  };

  const handleUnlockVault = async (e: React.FormEvent) => {
    e.preventDefault();
    setVaultError(null);
    if (!vaultPassphrase.trim()) {
      setVaultError('Vui lòng nhập Master Password');
      return;
    }
    if (!note.encryptedPayload) {
      const initial: NoteBlock[] = [
        {
          id: `blk_${Date.now()}`,
          type: 'callout',
          content: 'Kho E2EE đã mở khóa! Nội dung được mã hóa AES-256-GCM ngay trên trình duyệt.',
        },
      ];
      const encrypted = await encryptVaultPayload(JSON.stringify(initial), vaultPassphrase);
      setBlocks(initial);
      setVaultUnlocked(true);
      setRecoveryKeyHint(generateRecoveryKey());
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
    const newBlock: NoteBlock = {
      id: `blk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      type,
      content: '',
      checked: type === 'todo' ? false : undefined,
      language: type === 'code' ? 'typescript' : undefined,
    };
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
          {vaultError && <p className="text-xs text-red-500">{vaultError}</p>}
          <button
            type="submit"
            className="w-full py-2 px-4 rounded-lg bg-[var(--accent)] text-white text-sm font-medium hover:opacity-90 flex items-center justify-center gap-2"
          >
            <Unlock className="w-4 h-4" />
            {note.encryptedPayload ? 'Mở khóa ghi chú' : 'Khởi tạo & Mã hóa AES-256-GCM'}
          </button>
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

  return (
    <div className="max-w-[740px] mx-auto px-5 sm:px-8 py-8 pb-24">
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
        className="w-full text-3xl font-bold bg-transparent outline-none tracking-tight mb-3"
      />

      {/* Properties / Tags Row */}
      <div className="flex flex-wrap items-center gap-1.5 mb-6 pb-4 border-b border-[var(--border-subtle)]">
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

      {/* Simple Visual Toolbar for Everyday Users */}
      <div className="mb-5 p-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] flex flex-wrap items-center gap-1.5 relative">
        <button
          type="button"
          onClick={() => insertBlockAfter(blocks[blocks.length - 1].id, 'heading1')}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs hover:bg-[var(--bg-elevated)] transition"
          title="Thêm tiêu đề lớn"
        >
          <Heading1 className="w-3.5 h-3.5" /> Tiêu đề lớn
        </button>
        <button
          type="button"
          onClick={() => insertBlockAfter(blocks[blocks.length - 1].id, 'heading2')}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs hover:bg-[var(--bg-elevated)] transition"
          title="Thêm tiêu đề vừa"
        >
          <Heading2 className="w-3.5 h-3.5" /> Tiêu đề nhỏ
        </button>
        <button
          type="button"
          onClick={() => insertBlockAfter(blocks[blocks.length - 1].id, 'todo')}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs hover:bg-[var(--bg-elevated)] transition"
          title="Thêm danh sách việc cần làm"
        >
          <CheckSquare className="w-3.5 h-3.5 text-[var(--accent)]" /> Việc cần làm
        </button>
        <button
          type="button"
          onClick={() => insertBlockAfter(blocks[blocks.length - 1].id, 'bullet')}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs hover:bg-[var(--bg-elevated)] transition"
          title="Thêm gạch đầu dòng"
        >
          • Danh sách
        </button>
        <button
          type="button"
          onClick={() => insertBlockAfter(blocks[blocks.length - 1].id, 'callout')}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs hover:bg-[var(--bg-elevated)] transition"
          title="Thêm hộp ghi chú nổi bật"
        >
          <Sparkles className="w-3.5 h-3.5 text-amber-400" /> Ghi chú nổi bật
        </button>
        <button
          type="button"
          onClick={() => insertBlockAfter(blocks[blocks.length - 1].id, 'quote')}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs hover:bg-[var(--bg-elevated)] transition"
          title="Thêm trích dẫn"
        >
          <Quote className="w-3.5 h-3.5" /> Trích dẫn
        </button>
        <button
          type="button"
          onClick={() => insertBlockAfter(blocks[blocks.length - 1].id, 'divider')}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs hover:bg-[var(--bg-elevated)] transition"
          title="Thêm đường kẻ ngang"
        >
          <Minus className="w-3.5 h-3.5" /> Đường kẻ
        </button>

        {!note.isEncrypted && (
          <div className="relative">
            <button
              type="button"
              onClick={() => setLinkPickerOpen((v) => !v)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs bg-[var(--accent-soft)] text-[var(--accent)] font-medium hover:opacity-90 transition"
              title="Chọn một ghi chú khác để gắn liên kết"
            >
              <Link2 className="w-3.5 h-3.5" /> Liên kết ghi chú
            </button>
            {linkPickerOpen && (
              <div className="absolute left-0 top-9 z-30 w-64 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-primary)] shadow-xl p-1.5 max-h-56 overflow-y-auto">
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

      {/* Blocks Canvas */}
      <div className="space-y-2.5">
        {blocks.map((block) => (
          <div key={block.id} className="group relative flex items-start gap-2">
            {/* Block Controls */}
            <div className="opacity-0 group-hover:opacity-100 transition flex items-center gap-0.5 pt-1.5 select-none">
              <button
                type="button"
                onClick={() => insertBlockAfter(block.id, 'paragraph')}
                title="Thêm block bên dưới"
                className="p-1 rounded hover:bg-[var(--bg-elevated)] text-[var(--text-muted)]"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => removeBlock(block.id)}
                title="Xóa block"
                className="p-1 rounded hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:text-red-500"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex-1 min-w-0 relative">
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
              ) : block.type === 'callout' ? (
                <div className="flex items-start gap-3 p-3.5 rounded-xl bg-[var(--accent-soft)] border border-indigo-500/20">
                  <Sparkles className="w-4 h-4 text-[var(--accent)] mt-1 shrink-0" />
                  <textarea
                    rows={Math.max(1, Math.ceil(block.content.length / 72))}
                    value={block.content}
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
                    onChange={(e) => handleContentChange(block, e.target.value)}
                    placeholder="Trích dẫn..."
                    className="w-full bg-transparent outline-none resize-none italic text-[15px] text-[var(--text-muted)]"
                  />
                </div>
              ) : block.type === 'code' ? (
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] overflow-hidden">
                  <div className="flex items-center justify-between px-3 py-1.5 border-b border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)]">
                    <span className="flex items-center gap-1.5 font-mono">
                      <Code2 className="w-3.5 h-3.5" />
                      {block.language || 'typescript'}
                    </span>
                    <select
                      value={block.language || 'typescript'}
                      onChange={(e) => updateBlock(block.id, { language: e.target.value })}
                      className="bg-transparent outline-none text-[11px]"
                    >
                      <option value="typescript">typescript</option>
                      <option value="javascript">javascript</option>
                      <option value="python">python</option>
                      <option value="sql">sql</option>
                      <option value="bash">bash</option>
                    </select>
                  </div>
                  <textarea
                    rows={Math.max(2, block.content.split('\n').length)}
                    value={block.content}
                    onChange={(e) => handleContentChange(block, e.target.value)}
                    placeholder="// Nhập mã nguồn..."
                    className="w-full p-3 bg-transparent outline-none font-mono text-xs leading-relaxed resize-y"
                  />
                </div>
              ) : block.type === 'math' ? (
                <div className="p-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] font-mono text-xs">
                  <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)] mb-1">
                    <Sigma className="w-3.5 h-3.5" />
                    LaTeX / KaTeX Formula
                  </div>
                  <input
                    type="text"
                    value={block.content}
                    onChange={(e) => handleContentChange(block, e.target.value)}
                    placeholder="E = mc^2"
                    className="w-full bg-transparent outline-none"
                  />
                </div>
              ) : (
                <textarea
                  rows={Math.max(1, Math.ceil(Math.max(1, block.content.length) / 76))}
                  value={block.content}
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
                        : 'Viết nội dung ghi chú của bạn tại đây...'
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
                <div className="absolute left-0 top-9 z-30 w-64 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-primary)] shadow-xl p-1.5 max-h-64 overflow-y-auto">
                  <div className="px-2 py-1 text-[10px] font-semibold uppercase text-[var(--text-muted)]">
                    Chèn khối nội dung
                  </div>
                  {SLASH_OPTIONS.map((opt) => (
                    <button
                      key={opt.type}
                      type="button"
                      onClick={() => {
                        updateBlock(block.id, {
                          type: opt.type,
                          content: '',
                          checked: opt.type === 'todo' ? false : undefined,
                        });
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
        ))}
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
              <span className="font-medium text-[var(--accent)]">Liên kết ghi chú</span> ở thanh
              công cụ phía trên để nối các ghi chú lại với nhau.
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
