'use client';

import React, { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import type { NoteBlock } from '@note/shared-types';
import { api } from '@/lib/api';

export default function PublicNotePage() {
  const params = useParams<{ token: string }>();
  const [note, setNote] = useState<{
    title: string;
    blocks: NoteBlock[];
    tags: string[];
    updatedAt: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!params?.token) return;
    api
      .getPublicNote(params.token)
      .then(setNote)
      .catch((err) => setError(err instanceof Error ? err.message : 'Không tìm thấy trang'));
  }, [params?.token]);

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
    <article className="max-w-[720px] mx-auto px-6 py-12">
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
          if (b.type === 'code') {
            return (
              <pre key={b.id} className="p-3 rounded-xl bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] font-mono text-xs overflow-x-auto">
                <code>{b.content}</code>
              </pre>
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
          if (b.type === 'divider') return <hr key={b.id} className="border-[var(--border-subtle)]" />;
          return <p key={b.id}>{b.content}</p>;
        })}
      </div>
    </article>
  );
}
