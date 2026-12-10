import type { NoteBlock, NoteDTO } from '@note/shared-types';
import {
  escapeHtml,
  extractInlineTags,
  isSafeImageUrl,
  markdownToBlocks,
} from '@note/editor-core';
import { isSafeExternalUrl } from '../security.js';

export interface ParsedMarkdownImport {
  title: string;
  blocks: NoteBlock[];
  tags: string[];
}

/**
 * Parses an Obsidian / Notion Markdown file including optional YAML frontmatter (`title`, `tags`).
 */
export function parseObsidianMarkdown(fileName: string, rawContent: string): ParsedMarkdownImport {
  const normalized = rawContent.replace(/\r\n/g, '\n');
  let body = normalized;
  let frontmatterTitle: string | null = null;
  const frontmatterTags: string[] = [];

  if (normalized.startsWith('---\n')) {
    const endIdx = normalized.indexOf('\n---\n', 4);
    if (endIdx !== -1) {
      const yaml = normalized.slice(4, endIdx);
      body = normalized.slice(endIdx + 5).trimStart();

      for (const line of yaml.split('\n')) {
        const titleMatch = /^title:\s*(.+)$/i.exec(line.trim());
        if (titleMatch) {
          frontmatterTitle = titleMatch[1].trim().replace(/^["']|["']$/g, '');
        }
        const inlineTagsMatch = /^tags:\s*\[([^\]]+)\]/i.exec(line.trim());
        if (inlineTagsMatch) {
          for (const rawTag of inlineTagsMatch[1].split(',')) {
            const clean = rawTag.trim().replace(/^["'#]|["']$/g, '').toLowerCase();
            if (clean) frontmatterTags.push(clean);
          }
        }
        const listTagMatch = /^-\s+([a-zA-Z0-9_\-\/\u00C0-\u024F\u1E00-\u1EFF]+)$/.exec(line.trim());
        if (listTagMatch) {
          frontmatterTags.push(listTagMatch[1].toLowerCase());
        }
      }
    }
  }

  const blocks = markdownToBlocks(body);
  let title = frontmatterTitle;
  if (!title && blocks[0]?.type === 'heading1' && blocks[0].content.trim()) {
    title = blocks[0].content.trim();
    blocks.shift();
  }
  if (!title) {
    title = fileName.replace(/\.md$/i, '').trim() || 'Ghi chú nhập từ Markdown';
  }

  const inlineTags = extractInlineTags(body);
  const tags = Array.from(new Set([...frontmatterTags, ...inlineTags]));

  return {
    title: title.slice(0, 200),
    blocks: blocks.length > 0 ? blocks : [{ id: `blk_${Date.now()}`, type: 'paragraph', content: '' }],
    tags,
  };
}

/**
 * Validates that an image URL embedded in exported HTML/PDF is BOTH XSS-safe AND SSRF-safe:
 * blocks localhost, 127.0.0.1, ::1, 169.254.169.254 (cloud metadata), RFC1918 private IPs, and SVG/JS.
 */
export function isSafeExportImageUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!isSafeImageUrl(trimmed)) return false;
  if (trimmed.startsWith('data:image/')) return true;
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return isSafeExternalUrl(trimmed);
  }
  // Reject relative or blob URLs in standalone PDF export to prevent local/internal SSRF resolution
  return false;
}

/**
 * Renders a Note into strictly sanitized standalone HTML / Print-to-PDF document.
 * Security hardening (per architecture_security_audit.md):
 * - Escapes all text to prevent Stored XSS (<script>, <iframe>, event handlers)
 * - Strips all private/loopback/metadata URLs to prevent SSRF during PDF rendering
 * - Embeds strict Content-Security-Policy blocking scripts, iframes, and internal network calls
 */
export function renderSafeNoteHtml(
  note: Pick<NoteDTO, 'title' | 'blocks' | 'tags' | 'updatedAt'>,
  options?: { printMode?: boolean }
): string {
  const safeTitle = escapeHtml(note.title || 'Ghi chú');
  const safeTags = note.tags
    .map((t) => `<span class="tag">#${escapeHtml(t)}</span>`)
    .join(' ');

  const bodyHtml = note.blocks
    .map((b) => {
      const content = escapeHtml(b.content || '');
      switch (b.type) {
        case 'heading1':
          return `<h2>${content}</h2>`;
        case 'heading2':
          return `<h3>${content}</h3>`;
        case 'heading3':
          return `<h4>${content}</h4>`;
        case 'todo':
          return `<div class="todo"><span>${b.checked ? '☑' : '☐'}</span> <span class="${b.checked ? 'done' : ''}">${content}</span></div>`;
        case 'bullet':
          return `<ul><li>${content}</li></ul>`;
        case 'quote':
        case 'callout':
          return `<blockquote>${content}</blockquote>`;
        case 'code':
        case 'mermaid':
          return `<pre><code>${content}</code></pre>`;
        case 'math':
          return `<div class="math">${content}</div>`;
        case 'toggle':
          return `<details open><summary>${content}</summary><p>${escapeHtml(b.details || '')}</p></details>`;
        case 'table': {
          const rows = Array.isArray(b.rows) ? b.rows : [];
          const trHtml = rows
            .map((row, ri) => {
              const cellTag = ri === 0 ? 'th' : 'td';
              return `<tr>${row.map((c) => `<${cellTag}>${escapeHtml(c)}</${cellTag}>`).join('')}</tr>`;
            })
            .join('');
          return `<table><tbody>${trHtml}</tbody></table>`;
        }
        case 'image': {
          if (!b.url || !isSafeExportImageUrl(b.url)) {
            return `<p class="blocked-media">[Ảnh bị chặn vì chính sách bảo mật SSRF/XSS]</p>`;
          }
          const caption = escapeHtml(b.caption || b.content || '');
          return `<figure><img src="${escapeHtml(b.url)}" alt="${caption}" />${caption ? `<figcaption>${caption}</figcaption>` : ''}</figure>`;
        }
        case 'divider':
          return `<hr />`;
        case 'whiteboard':
          return `<blockquote>[Bảng trắng viết vẽ — hãy dùng nút Xuất PNG trực tiếp trên bảng trắng]</blockquote>`;
        case 'diagram':
          return `<blockquote>[Biểu đồ (draw.io) — hãy dùng nút Xuất SVG/PNG trực tiếp trên trình tạo biểu đồ]</blockquote>`;
        default:
          return `<p>${content}</p>`;
      }
    })
    .join('\n');

  const printBanner = options?.printMode
    ? `<div class="print-hint">Chế độ xuất PDF an toàn (Chặn XSS & SSRF) · Nhấn Ctrl+P / Cmd+P để lưu PDF</div>`
    : '';

  return `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src https: data:; script-src 'none'; frame-src 'none'; connect-src 'none';" />
  <title>${safeTitle} — NoteFlow Export</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; max-width: 760px; margin: 32px auto; padding: 0 24px; color: #18181b; line-height: 1.65; }
    h1 { font-size: 2rem; margin-bottom: 8px; }
    .meta { color: #71717a; font-size: 12px; margin-bottom: 24px; padding-bottom: 12px; border-bottom: 1px solid #e4e4e7; }
    .tag { display: inline-block; background: #f4f4f5; padding: 2px 8px; border-radius: 999px; margin-right: 4px; }
    blockquote { border-left: 3px solid #6366f1; margin: 12px 0; padding: 6px 14px; background: #f8fafc; color: #3f3f46; }
    pre { background: #18181b; color: #e4e4e7; padding: 14px; border-radius: 8px; overflow-x: auto; font-size: 12px; }
    table { width: 100%; border-collapse: collapse; margin: 12px 0; font-size: 13px; }
    th, td { border: 1px solid #d4d4d8; padding: 6px 10px; text-align: left; }
    th { background: #f4f4f5; }
    img { max-width: 100%; border-radius: 8px; }
    .done { text-decoration: line-through; color: #71717a; }
    .blocked-media { font-size: 12px; color: #b91c1c; background: #fef2f2; padding: 6px 10px; border-radius: 6px; }
    .print-hint { font-size: 12px; background: #eef2ff; color: #4338ca; padding: 8px 12px; border-radius: 8px; margin-bottom: 16px; }
    @media print { .print-hint { display: none; } }
  </style>
</head>
<body>
  ${printBanner}
  <h1>${safeTitle}</h1>
  <div class="meta">Cập nhật: ${escapeHtml(note.updatedAt)} · ${safeTags}</div>
  ${bodyHtml}
</body>
</html>`;
}
