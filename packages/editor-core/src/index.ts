import type { NoteBlock } from '@note/shared-types';

const WIKILINK_REGEX = /\[\[([^[\]|]+)(?:\|([^[\]]+))?\]\]/g;
const INLINE_TAG_REGEX = /(?:^|\s)#([a-zA-Z0-9_\-\/\u00C0-\u024F\u1E00-\u1EFF]+)/g;

export interface WikiLinkMatch {
  targetTitle: string;
  alias: string | null;
}

/**
 * Extracts [[WikiLink]] and [[WikiLink|Alias]] references from plain text.
 */
export function extractWikiLinks(text: string): WikiLinkMatch[] {
  const matches: WikiLinkMatch[] = [];
  const seen = new Set<string>();
  let match: RegExpExecArray | null;

  WIKILINK_REGEX.lastIndex = 0;
  while ((match = WIKILINK_REGEX.exec(text)) !== null) {
    const targetTitle = match[1].trim();
    const alias = match[2] ? match[2].trim() : null;
    if (!targetTitle) continue;
    const key = targetTitle.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      matches.push({ targetTitle, alias });
    }
  }
  return matches;
}

/**
 * Extracts #tags and #nested/tags from text.
 */
export function extractInlineTags(text: string): string[] {
  const tags = new Set<string>();
  let match: RegExpExecArray | null;

  INLINE_TAG_REGEX.lastIndex = 0;
  while ((match = INLINE_TAG_REGEX.exec(text)) !== null) {
    const tag = match[1].trim().toLowerCase();
    if (tag) {
      tags.add(tag);
    }
  }
  return Array.from(tags);
}

/**
 * Converts structured NoteBlocks to searchable plain text.
 */
export function blocksToPlainText(blocks: NoteBlock[]): string {
  return blocks
    .map((block) => {
      if (block.type === 'toggle') {
        return [block.content, block.details ?? ''].map((s) => s.trim()).filter(Boolean).join('\n');
      }
      if (block.type === 'table' && Array.isArray(block.rows)) {
        return block.rows.map((row) => row.join(' ')).join('\n').trim();
      }
      if (block.type === 'image') {
        return (block.caption || block.content || '').trim();
      }
      if (block.type === 'whiteboard') {
        return 'Bảng trắng viết vẽ (Whiteboard)';
      }
      if (block.type === 'diagram') {
        try {
          const parsed = JSON.parse(block.content) as {
            nodes?: { label?: string; details?: string }[];
            edges?: { label?: string }[];
          };
          const labels = [
            ...(parsed.nodes ?? []).flatMap((n) => [n.label || '', n.details || '']),
            ...(parsed.edges ?? []).map((e) => e.label || ''),
          ]
            .map((s) => s.replace(/---/g, ' ').replace(/\s+/g, ' ').trim())
            .filter(Boolean);
          return labels.length > 0 ? `Biểu đồ: ${labels.join(' · ')}` : 'Biểu đồ (Diagram)';
        } catch {
          return 'Biểu đồ (Diagram)';
        }
      }
      return block.content.trim();
    })
    .filter(Boolean)
    .join('\n');
}

/**
 * Exports a note's title and blocks into standard Obsidian-compatible Markdown.
 */
export function blocksToMarkdown(title: string, blocks: NoteBlock[]): string {
  const lines: string[] = [`# ${title}`, ''];

  for (const block of blocks) {
    switch (block.type) {
      case 'heading1':
        lines.push(`# ${block.content}`);
        break;
      case 'heading2':
        lines.push(`## ${block.content}`);
        break;
      case 'heading3':
        lines.push(`### ${block.content}`);
        break;
      case 'todo':
        lines.push(`- [${block.checked ? 'x' : ' '}] ${block.content}`);
        break;
      case 'bullet':
        lines.push(`- ${block.content}`);
        break;
      case 'quote':
        lines.push(`> ${block.content}`);
        break;
      case 'callout':
        lines.push(`> [!NOTE]\n> ${block.content}`);
        break;
      case 'code':
        lines.push(`\`\`\`${block.language ?? ''}\n${block.content}\n\`\`\``);
        break;
      case 'mermaid':
        lines.push(`\`\`\`mermaid\n${block.content}\n\`\`\``);
        break;
      case 'math':
        lines.push(`$$\n${block.content}\n$$`);
        break;
      case 'toggle':
        lines.push(`<details>\n<summary>${escapeHtml(block.content)}</summary>\n\n${block.details ?? ''}\n</details>`);
        break;
      case 'table': {
        const rows = block.rows && block.rows.length > 0 ? block.rows : [['Cột 1', 'Cột 2'], ['', '']];
        const header = `| ${rows[0].join(' | ')} |`;
        const sep = `| ${rows[0].map(() => '---').join(' | ')} |`;
        const body = rows.slice(1).map((r) => `| ${r.join(' | ')} |`);
        lines.push([header, sep, ...body].join('\n'));
        break;
      }
      case 'image': {
        const safeUrl = block.url && isSafeImageUrl(block.url) ? block.url : '';
        const alt = (block.caption || block.content || 'image').replace(/[\[\]]/g, '');
        if (safeUrl) {
          lines.push(`![${alt}](${safeUrl})`);
        }
        break;
      }
      case 'divider':
        lines.push('---');
        break;
      case 'whiteboard':
        lines.push('> [Bảng trắng viết vẽ — mở trên NoteFlow để xem & chỉnh sửa]');
        break;
      case 'diagram': {
        let summary = 'Biểu đồ (draw.io)';
        try {
          const parsed = JSON.parse(block.content) as { nodes?: unknown[]; edges?: unknown[] };
          const nCount = Array.isArray(parsed.nodes) ? parsed.nodes.length : 0;
          const eCount = Array.isArray(parsed.edges) ? parsed.edges.length : 0;
          summary = `Biểu đồ (draw.io — ${nCount} khối, ${eCount} kết nối)`;
        } catch {
          // Keep default summary
        }
        lines.push(`> [${summary} — mở trên NoteFlow để xem & chỉnh sửa]`);
        break;
      }
      default:
        lines.push(block.content);
        break;
    }
    lines.push('');
  }

  return lines.join('\n').trim() + '\n';
}

/**
 * Parses Markdown into structured NoteBlocks.
 */
export function markdownToBlocks(markdown: string): NoteBlock[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const blocks: NoteBlock[] = [];
  let index = 0;

  const makeId = () => `blk_${Date.now().toString(36)}_${index++}`;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) continue;

    if (trimmed.startsWith('```')) {
      const language = trimmed.slice(3).trim().toLowerCase();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      if (language === 'mermaid') {
        blocks.push({
          id: makeId(),
          type: 'mermaid',
          content: codeLines.join('\n'),
        });
      } else {
        blocks.push({
          id: makeId(),
          type: 'code',
          content: codeLines.join('\n'),
          language: language || 'plaintext',
        });
      }
      continue;
    }

    if (trimmed === '$$') {
      const mathLines: string[] = [];
      i++;
      while (i < lines.length && lines[i].trim() !== '$$') {
        mathLines.push(lines[i]);
        i++;
      }
      blocks.push({ id: makeId(), type: 'math', content: mathLines.join('\n') });
      continue;
    }

    if (trimmed.startsWith('|') && trimmed.endsWith('|') && i + 1 < lines.length && /^\|[\s\-:|]+\|$/.test(lines[i + 1].trim())) {
      const parseRow = (r: string) =>
        r
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim());
      const rows: string[][] = [parseRow(trimmed)];
      i += 2; // skip header + separator
      while (i < lines.length && lines[i].trim().startsWith('|') && lines[i].trim().endsWith('|')) {
        rows.push(parseRow(lines[i]));
        i++;
      }
      i--;
      blocks.push({ id: makeId(), type: 'table', content: '', rows });
      continue;
    }

    const imgMatch = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(trimmed);
    if (imgMatch && isSafeImageUrl(imgMatch[2])) {
      blocks.push({
        id: makeId(),
        type: 'image',
        content: imgMatch[1],
        caption: imgMatch[1],
        url: imgMatch[2],
      });
      continue;
    }

    if (trimmed === '---' || trimmed === '***') {
      blocks.push({ id: makeId(), type: 'divider', content: '' });
      continue;
    }

    if (trimmed.startsWith('### ')) {
      blocks.push({ id: makeId(), type: 'heading3', content: trimmed.slice(4) });
    } else if (trimmed.startsWith('## ')) {
      blocks.push({ id: makeId(), type: 'heading2', content: trimmed.slice(3) });
    } else if (trimmed.startsWith('# ')) {
      blocks.push({ id: makeId(), type: 'heading1', content: trimmed.slice(2) });
    } else if (/^- \[[xX ]\] /.test(trimmed)) {
      const checked = trimmed[3].toLowerCase() === 'x';
      blocks.push({ id: makeId(), type: 'todo', content: trimmed.slice(6), checked });
    } else if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
      blocks.push({ id: makeId(), type: 'bullet', content: trimmed.slice(2) });
    } else if (trimmed.startsWith('> ')) {
      blocks.push({ id: makeId(), type: 'quote', content: trimmed.slice(2) });
    } else {
      blocks.push({ id: makeId(), type: 'paragraph', content: line });
    }
  }

  return blocks.length > 0 ? blocks : [{ id: makeId(), type: 'paragraph', content: '' }];
}

/**
 * Escapes HTML special characters to prevent Stored XSS when rendering untrusted note content.
 */
export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Validates that a URL uses safe protocols (http/https/mailto) and blocks javascript:/data: XSS vectors.
 */
export function isSafeUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/')) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'mailto:';
  } catch {
    return false;
  }
}

/**
 * Validates safe image sources (http/https/relative/blob/static raster data URLs) while blocking SVG/HTML XSS.
 */
export function isSafeImageUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/') || trimmed.startsWith('blob:')) return true;
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[a-zA-Z0-9+/=]+$/i.test(trimmed)) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Builds a short context snippet showing where [[targetTitle]] is mentioned in plainText.
 */
export function buildBacklinkSnippet(plainText: string, targetTitle: string, radius = 60): string {
  const lower = plainText.toLowerCase();
  const needle = `[[${targetTitle.toLowerCase()}`;
  const idx = lower.indexOf(needle);
  if (idx === -1) {
    return plainText.slice(0, radius * 2);
  }
  const start = Math.max(0, idx - radius);
  const end = Math.min(plainText.length, idx + needle.length + radius);
  const prefix = start > 0 ? '...' : '';
  const suffix = end < plainText.length ? '...' : '';
  return `${prefix}${plainText.slice(start, end).replace(/\n+/g, ' ')}${suffix}`;
}
