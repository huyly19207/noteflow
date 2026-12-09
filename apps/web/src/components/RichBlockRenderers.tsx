'use client';

import React, { useState } from 'react';
import dynamic from 'next/dynamic';
import { Check, Copy, Eye, Pencil } from 'lucide-react';

/**
 * Lazy-loaded KaTeX & Mermaid renderers so initial page JS/CSS stays minimal.
 */
export const KatexPreview = dynamic(() => import('./KatexRenderer'), {
  ssr: false,
  loading: () => (
    <div className="text-xs text-[var(--text-muted)] py-2 text-center">Đang tải KaTeX...</div>
  ),
});

export const MermaidPreview = dynamic(() => import('./MermaidRenderer'), {
  ssr: false,
  loading: () => (
    <div className="text-xs text-[var(--text-muted)] py-3 text-center">Đang tải Mermaid...</div>
  ),
});

const KEYWORD_SET = new Set([
  'import', 'export', 'from', 'const', 'let', 'var', 'function', 'async', 'await',
  'return', 'if', 'else', 'for', 'while', 'switch', 'case', 'break', 'continue',
  'class', 'interface', 'type', 'extends', 'implements', 'new', 'try', 'catch',
  'finally', 'throw', 'true', 'false', 'null', 'undefined', 'def', 'elif', 'in',
  'SELECT', 'FROM', 'WHERE', 'INSERT', 'INTO', 'UPDATE', 'DELETE', 'JOIN', 'ON',
  'CREATE', 'TABLE', 'INDEX', 'AND', 'OR', 'NOT', 'AS', 'ORDER', 'BY', 'LIMIT',
]);

function highlightLine(line: string): React.ReactNode[] {
  const commentIdx = line.indexOf('//');
  const hashCommentIdx = line.trimStart().startsWith('#') ? line.indexOf('#') : -1;
  const splitAt =
    commentIdx >= 0 && hashCommentIdx >= 0
      ? Math.min(commentIdx, hashCommentIdx)
      : Math.max(commentIdx, hashCommentIdx);

  const codePart = splitAt >= 0 ? line.slice(0, splitAt) : line;
  const commentPart = splitAt >= 0 ? line.slice(splitAt) : '';

  const tokens = codePart.split(
    /(\s+|"(?:\\.|[^"])*"|'(?:\\.|[^'])*'|`(?:\\.|[^`])*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g
  );
  const nodes: React.ReactNode[] = tokens.map((tok, i) => {
    if (!tok) return null;
    if (/^["'`]/.test(tok)) {
      return (
        <span key={i} className="text-emerald-500 dark:text-emerald-400">
          {tok}
        </span>
      );
    }
    if (/^\d/.test(tok)) {
      return (
        <span key={i} className="text-amber-500 dark:text-amber-400">
          {tok}
        </span>
      );
    }
    if (KEYWORD_SET.has(tok) || KEYWORD_SET.has(tok.toUpperCase())) {
      return (
        <span key={i} className="text-indigo-500 dark:text-indigo-400 font-semibold">
          {tok}
        </span>
      );
    }
    return <React.Fragment key={i}>{tok}</React.Fragment>;
  });

  if (commentPart) {
    nodes.push(
      <span key="comment" className="text-[var(--text-muted)] italic">
        {commentPart}
      </span>
    );
  }
  return nodes;
}

export function CodeBlockWidget({
  code,
  language,
  onChangeCode,
  onChangeLanguage,
  onFocus,
}: {
  code: string;
  language: string;
  onChangeCode: (next: string) => void;
  onChangeLanguage: (lang: string) => void;
  onFocus?: () => void;
}) {
  const [editing, setEditing] = useState(!code.trim());
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  return (
    <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] overflow-hidden">
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)]">
        <select
          value={language || 'typescript'}
          onChange={(e) => onChangeLanguage(e.target.value)}
          className="bg-transparent outline-none text-[11px] font-mono"
        >
          <option value="typescript">typescript</option>
          <option value="javascript">javascript</option>
          <option value="python">python</option>
          <option value="sql">sql</option>
          <option value="bash">bash</option>
          <option value="json">json</option>
        </select>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setEditing((v) => !v)}
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-[var(--bg-elevated)]"
            title={editing ? 'Xem highlight màu' : 'Chỉnh sửa mã'}
          >
            {editing ? <Eye className="w-3 h-3" /> : <Pencil className="w-3 h-3" />}
            {editing ? 'Highlight' : 'Sửa'}
          </button>
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-[var(--bg-elevated)]"
            title="Sao chép mã nguồn"
          >
            {copied ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
            {copied ? 'Đã copy' : 'Copy'}
          </button>
        </div>
      </div>

      {editing ? (
        <textarea
          rows={Math.max(2, code.split('\n').length)}
          value={code}
          onFocus={onFocus}
          onChange={(e) => onChangeCode(e.target.value)}
          placeholder="// Nhập mã nguồn..."
          className="w-full p-3 bg-transparent outline-none font-mono text-xs leading-relaxed resize-y"
        />
      ) : (
        <pre
          onClick={() => setEditing(true)}
          className="p-3 font-mono text-xs leading-relaxed overflow-x-auto cursor-text"
        >
          <code>
            {code.split('\n').map((line, idx) => (
              <div key={idx} className="min-h-[1.25rem]">
                <span className="inline-block w-6 text-right pr-2.5 select-none opacity-35">
                  {idx + 1}
                </span>
                {highlightLine(line)}
              </div>
            ))}
          </code>
        </pre>
      )}
    </div>
  );
}
