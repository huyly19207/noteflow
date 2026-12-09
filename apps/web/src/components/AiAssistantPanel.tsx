'use client';

import React, { useState } from 'react';
import type { AiSourceDTO, NoteDTO, UsageQuotaDTO } from '@note/shared-types';
import { CheckSquare, FileText, Link2, Send, Shield, Sparkles, Tag } from 'lucide-react';
import { api } from '@/lib/api';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  sources?: AiSourceDTO[];
  provider?: string;
}

interface AiAssistantPanelProps {
  workspaceId: string;
  activeNote: NoteDTO | null;
  quota: UsageQuotaDTO | null;
  offline: boolean;
  onQuotaChange: (q: UsageQuotaDTO) => void;
  onSelectNote: (noteId: string) => void;
  onApplySuggestedTags?: (tags: string[]) => void;
  onShowToast: (msg: string) => void;
}

export function AiAssistantPanel({
  workspaceId,
  activeNote,
  quota,
  offline,
  onQuotaChange,
  onSelectNote,
  onApplySuggestedTags,
  onShowToast,
}: AiAssistantPanelProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [transformBusy, setTransformBusy] = useState(false);

  const handleAsk = async (e: React.FormEvent) => {
    e.preventDefault();
    const question = input.trim();
    if (!question || streaming || offline) return;

    const userMsg: ChatMessage = { id: `u_${Date.now()}`, role: 'user', content: question };
    const assistantId = `a_${Date.now() + 1}`;
    const history = messages.slice(-6).map((m) => ({ role: m.role, content: m.content }));

    setMessages((prev) => [
      ...prev,
      userMsg,
      { id: assistantId, role: 'assistant', content: '', sources: [] },
    ]);
    setInput('');
    setStreaming(true);

    try {
      await api.askAiStream(
        { workspaceId, question, history },
        {
          onSources: (sources) => {
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, sources } : m))
            );
          },
          onToken: (chunk) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, content: `${m.content}${chunk}` } : m
              )
            );
          },
          onDone: (info) => {
            if (info.quota) onQuotaChange(info.quota);
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, provider: info.provider } : m))
            );
          },
        }
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lỗi kết nối Trợ lý AI';
      setMessages((prev) =>
        prev.map((m) => (m.id === assistantId ? { ...m, content: `⚠️ ${msg}` } : m))
      );
    } finally {
      setStreaming(false);
    }
  };

  const handleTransform = async (action: 'summarize' | 'action_items' | 'suggest_tags') => {
    if (!activeNote || transformBusy || offline) return;
    if (activeNote.isEncrypted) {
      onShowToast('Ghi chú E2EE Zero-Knowledge không gửi lên Trợ lý AI');
      return;
    }

    setTransformBusy(true);
    try {
      const res = await api.transformAi({
        workspaceId,
        noteId: activeNote.id,
        action,
      });
      if (res.quota) onQuotaChange(res.quota);

      if (action === 'suggest_tags' && res.suggestedTags.length > 0 && onApplySuggestedTags) {
        onApplySuggestedTags(res.suggestedTags);
        onShowToast(`Đã thêm ${res.suggestedTags.length} thẻ gợi ý từ AI`);
      }

      const labels = {
        summarize: `Tóm tắt "${activeNote.title}"`,
        action_items: `Trích xuất việc cần làm từ "${activeNote.title}"`,
        suggest_tags: `Gợi ý thẻ cho "${activeNote.title}"`,
      };
      setMessages((prev) => [
        ...prev,
        { id: `tu_${Date.now()}`, role: 'user', content: labels[action] },
        {
          id: `ta_${Date.now() + 1}`,
          role: 'assistant',
          content: res.result,
          provider: res.provider,
        },
      ]);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Không thể xử lý AI Transform');
    } finally {
      setTransformBusy(false);
    }
  };

  const quotaPct = quota
    ? Math.min(100, Math.round((quota.aiTokensUsed / Math.max(1, quota.aiTokensLimit)) * 100))
    : 0;

  return (
    <div className="flex flex-col h-full">
      {/* Quick AI Actions for Active Note */}
      <div className="p-3 border-b border-[var(--border-subtle)] space-y-2">
        <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
          <span className="inline-flex items-center gap-1 font-semibold text-[var(--text-primary)]">
            <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" />
            AI Copilot (RAG + pgvector)
          </span>
          {quota && (
            <span title="Hạn mức AI tokens đã dùng">
              {quota.aiTokensUsed.toLocaleString()} / {quota.aiTokensLimit.toLocaleString()} ({quotaPct}%)
            </span>
          )}
        </div>

        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            disabled={!activeNote || activeNote.isEncrypted || transformBusy || offline}
            onClick={() => void handleTransform('summarize')}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] bg-[var(--bg-elevated)] hover:border-[var(--accent)] border border-[var(--border-subtle)] disabled:opacity-40"
          >
            <FileText className="w-3 h-3" /> Tóm tắt
          </button>
          <button
            type="button"
            disabled={!activeNote || activeNote.isEncrypted || transformBusy || offline}
            onClick={() => void handleTransform('action_items')}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] bg-[var(--bg-elevated)] hover:border-[var(--accent)] border border-[var(--border-subtle)] disabled:opacity-40"
          >
            <CheckSquare className="w-3 h-3" /> Action Items
          </button>
          <button
            type="button"
            disabled={!activeNote || activeNote.isEncrypted || transformBusy || offline}
            onClick={() => void handleTransform('suggest_tags')}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] bg-[var(--bg-elevated)] hover:border-[var(--accent)] border border-[var(--border-subtle)] disabled:opacity-40"
          >
            <Tag className="w-3 h-3" /> Gợi ý #tag
          </button>
        </div>

        <div className="text-[10px] text-[var(--text-muted)] flex items-center gap-1">
          <Shield className="w-3 h-3 text-emerald-500 shrink-0" />
          Chỉ tìm trên ghi chú bạn có quyền · Tự động bỏ qua kho E2EE
        </div>
      </div>

      {/* Chat Stream */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3 text-xs">
        {messages.length === 0 ? (
          <div className="text-center py-8 text-[var(--text-muted)] space-y-2">
            <Sparkles className="w-6 h-6 mx-auto text-[var(--accent)] opacity-70" />
            <p className="font-medium text-[var(--text-primary)]">Hỏi đáp trên toàn bộ kho tri thức</p>
            <p className="text-[11px]">
              VD: &ldquo;Kiến trúc Sync CRDT và bảo mật E2EE hoạt động thế nào?&rdquo;
            </p>
          </div>
        ) : (
          messages.map((m) => (
            <div
              key={m.id}
              className={`rounded-xl p-2.5 leading-relaxed ${
                m.role === 'user'
                  ? 'bg-[var(--accent)] text-white ml-6'
                  : 'bg-[var(--bg-elevated)] border border-[var(--border-subtle)] mr-2'
              }`}
            >
              <div className="whitespace-pre-wrap">{m.content || '...'}</div>
              {m.sources && m.sources.length > 0 && (
                <div className="mt-2 pt-2 border-t border-[var(--border-subtle)] flex flex-wrap gap-1">
                  {Array.from(new Map(m.sources.map((s) => [s.noteId, s])).values()).map((src) => (
                    <button
                      key={src.noteId}
                      type="button"
                      onClick={() => onSelectNote(src.noteId)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] bg-[var(--accent-soft)] text-[var(--accent)] hover:underline"
                    >
                      <Link2 className="w-2.5 h-2.5" />
                      {src.title}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))
        )}
      </div>

      {/* Prompt Input */}
      <form
        onSubmit={(e) => void handleAsk(e)}
        className="p-2.5 border-t border-[var(--border-subtle)] flex items-center gap-1.5"
      >
        <input
          type="text"
          value={input}
          disabled={offline || streaming}
          onChange={(e) => setInput(e.target.value)}
          placeholder={offline ? 'Cần Online để hỏi AI RAG...' : 'Hỏi AI về kho ghi chú...'}
          className="flex-1 px-2.5 py-1.5 rounded-lg text-xs bg-[var(--bg-primary)] border border-[var(--border-subtle)] outline-none focus:border-[var(--accent)]"
        />
        <button
          type="submit"
          disabled={offline || streaming || !input.trim()}
          className="p-2 rounded-lg bg-[var(--accent)] text-white hover:opacity-90 disabled:opacity-40"
          title="Gửi câu hỏi RAG"
        >
          <Send className="w-3.5 h-3.5" />
        </button>
      </form>
    </div>
  );
}
