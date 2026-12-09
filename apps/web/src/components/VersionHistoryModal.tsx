'use client';

import React, { useEffect, useState } from 'react';
import type { NoteDTO, NoteVersionDTO } from '@note/shared-types';
import { History, RotateCcw, X } from 'lucide-react';
import { api } from '@/lib/api';

interface VersionHistoryModalProps {
  note: NoteDTO;
  onClose: () => void;
  onRestored: (note: NoteDTO) => void;
}

export function VersionHistoryModal({ note, onClose, onRestored }: VersionHistoryModalProps) {
  const [versions, setVersions] = useState<NoteVersionDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const res = await api.getNoteVersions(note.id);
        setVersions(res.versions);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Không tải được lịch sử phiên bản');
      } finally {
        setLoading(false);
      }
    })();
  }, [note.id]);

  const handleRestore = async (versionId: string) => {
    setBusyId(versionId);
    setError(null);
    try {
      const res = await api.restoreNoteVersion(note.id, versionId);
      onRestored(res.note);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Khôi phục thất bại');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-primary)] shadow-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between">
          <div className="flex items-center gap-2 font-semibold text-sm">
            <History className="w-4 h-4 text-[var(--accent)]" />
            Lịch sử phiên bản — {note.title || 'Ghi chú'}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded hover:bg-[var(--bg-elevated)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 max-h-[65vh] overflow-y-auto space-y-2.5 text-xs">
          {error && <p className="text-red-500">{error}</p>}
          {loading ? (
            <p className="text-[var(--text-muted)] text-center py-6">Đang tải lịch sử...</p>
          ) : versions.length === 0 ? (
            <p className="text-[var(--text-muted)] text-center py-6">
              Chưa có bản sao lưu cũ nào. Mỗi lần bạn lưu chỉnh sửa nội dung, hệ thống sẽ tự động tạo snapshot.
            </p>
          ) : (
            versions.map((v) => (
              <div
                key={v.id}
                className="p-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] flex items-start justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="font-semibold truncate">{v.title}</div>
                  <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                    {new Date(v.createdAt).toLocaleString('vi-VN')} · {v.blocks.length} khối nội dung
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)] line-clamp-2 mt-1">
                    {v.blocks.map((b) => b.content).filter(Boolean).join(' ') || '(Trống)'}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busyId === v.id}
                  onClick={() => void handleRestore(v.id)}
                  className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[var(--accent)] text-white font-medium hover:opacity-90 disabled:opacity-40"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  {busyId === v.id ? 'Đang khôi phục...' : 'Khôi phục'}
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
