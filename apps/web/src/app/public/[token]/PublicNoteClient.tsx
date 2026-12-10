'use client';

import React, { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { useParams } from 'next/navigation';
import type { NoteBlock, NoteDTO } from '@note/shared-types';
import { isSafeImageUrl } from '@note/editor-core';
import { api } from '@/lib/api';
import { KatexPreview, MermaidPreview } from '@/components/RichBlockRenderers';

const WhiteboardEditor = dynamic(
  () => import('@/components/WhiteboardEditor').then((m) => m.WhiteboardEditor),
  { ssr: false }
);

const DiagramEditor = dynamic(
  () => import('@/components/DiagramEditor').then((m) => m.DiagramEditor),
  { ssr: false }
);

export function PublicNoteClient({ initialToken }: { initialToken?: string }) {
  const params = useParams<{ token?: string }>();
  const token = params?.token || initialToken || '';
  const [note, setNote] = useState<{
    title: string;
    blocks: NoteBlock[];
    tags: string[];
    updatedAt: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token || token === 'preview') return;
    api
      .getPublicNote(token)
      .then(setNote)
      .catch((err) => setError(err instanceof Error ? err.message : 'Không tìm thấy trang'));
  }, [token]);

  if (token === 'preview') {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 text-sm text-[var(--text-muted)]">
        Liên kết chia sẻ công khai chỉ khả dụng khi truy cập bằng token hợp lệ trên bản Web.
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 text-sm text-red-500">
        {error}
      </div>
    );
  }

  if (!note) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 text-sm text-[var(--text-muted)]">
        Đang tải ghi chú công khai...
      </div>
    );
  }

  return (
    <article className="max-w-[740px] mx-auto px-6 py-12">
      <div className="mb-6 pb-4 border-b border-[var(--border-subtle)]">
        <span className="inline-block px-2 py-0.5 rounded bg-indigo-500/10 text-indigo-500 text-xs font-medium mb-2">
          Public Read-only · Đã ẩn Backlinks & Workspace
        </span>
        <h1 className="text-3xl font-bold">{note.title}</h1>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {note.tags.map((t) => (
            <span key={t} className="text-xs px-2 py-0.5 rounded-full bg-[var(--bg-elevated)]">
              #{t}
            </span>
          ))}
        </div>
      </div>

      <div className="space-y-3 text-[15px] leading-relaxed">
        {note.blocks.map((b) => {
          if (b.type === 'heading1') return <h2 key={b.id} className="text-2xl font-bold">{b.content}</h2>;
          if (b.type === 'heading2') return <h3 key={b.id} className="text-xl font-semibold">{b.content}</h3>;
          if (b.type === 'heading3') return <h4 key={b.id} className="text-lg font-semibold">{b.content}</h4>;
          if (b.type === 'code') {
            return (
              <pre key={b.id} className="p-3 rounded-xl bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] font-mono text-xs overflow-x-auto">
                <code>{b.content}</code>
              </pre>
            );
          }
          if (b.type === 'math') {
            return (
              <div key={b.id} className="p-3 rounded-xl bg-[var(--bg-elevated)]">
                <KatexPreview formula={b.content} />
              </div>
            );
          }
          if (b.type === 'mermaid') {
            return (
              <div key={b.id} className="p-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)]">
                <MermaidPreview code={b.content} />
              </div>
            );
          }
          if (b.type === 'toggle') {
            return (
              <details key={b.id} className="p-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)]">
                <summary className="font-semibold cursor-pointer">{b.content}</summary>
                <p className="mt-2 text-sm text-[var(--text-muted)] whitespace-pre-wrap">{b.details}</p>
              </details>
            );
          }
          if (b.type === 'table' && Array.isArray(b.rows)) {
            return (
              <div key={b.id} className="overflow-x-auto rounded-xl border border-[var(--border-subtle)]">
                <table className="w-full border-collapse text-xs">
                  <tbody>
                    {b.rows.map((row, ri) => (
                      <tr key={ri} className={ri === 0 ? 'bg-[var(--bg-elevated)] font-semibold' : ''}>
                        {row.map((cell, ci) => (
                          <td key={ci} className="border border-[var(--border-subtle)] p-2">
                            {cell}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          }
          if (b.type === 'image' && b.url && isSafeImageUrl(b.url)) {
            return (
              <figure key={b.id} className="text-center">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={b.url}
                  alt={b.caption || 'Ảnh'}
                  className="max-h-96 mx-auto rounded-lg border border-[var(--border-subtle)]"
                />
                {b.caption && <figcaption className="text-xs text-[var(--text-muted)] mt-1">{b.caption}</figcaption>}
              </figure>
            );
          }
          if (b.type === 'quote' || b.type === 'callout') {
            return (
              <blockquote key={b.id} className="pl-4 py-1 border-l-3 border-indigo-500 text-[var(--text-muted)]">
                {b.content}
              </blockquote>
            );
          }
          if (b.type === 'todo') {
            return (
              <div key={b.id} className="flex items-center gap-2">
                <span>{b.checked ? '☑' : '☐'}</span>
                <span className={b.checked ? 'line-through opacity-60' : ''}>{b.content}</span>
              </div>
            );
          }
          if (b.type === 'bullet') {
            return (
              <div key={b.id} className="flex items-start gap-2">
                <span>•</span>
                <span>{b.content}</span>
              </div>
            );
          }
          if (b.type === 'divider') return <hr key={b.id} className="border-[var(--border-subtle)]" />;
          if (b.type === 'whiteboard' || b.type === 'diagram') {
            const syntheticNote: NoteDTO = {
              id: token,
              workspaceId: '',
              folderId: null,
              authorId: '',
              title: note.title,
              blocks: [b],
              plainText: '',
              tags: note.tags,
              isEncrypted: false,
              isPinned: false,
              isArchived: false,
              publicToken: token,
              version: 1,
              deletedAt: null,
              createdAt: note.updatedAt,
              updatedAt: note.updatedAt,
            };
            return (
              <div key={b.id} className="h-[520px] rounded-2xl overflow-hidden border border-[var(--border-subtle)]">
                {b.type === 'whiteboard' ? (
                  <WhiteboardEditor note={syntheticNote} darkMode={false} readOnly />
                ) : (
                  <DiagramEditor note={syntheticNote} darkMode={false} readOnly />
                )}
              </div>
            );
          }
          return <p key={b.id}>{b.content}</p>;
        })}
      </div>
    </article>
  );
}
