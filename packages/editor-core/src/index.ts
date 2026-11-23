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
    .map((block) => block.content.trim())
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
      case 'math':
        lines.push(`$$\n${block.content}\n$$`);
        break;
      case 'divider':
        lines.push('---');
        break;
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
      const language = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      blocks.push({
        id: makeId(),
        type: 'code',
        content: codeLines.join('\n'),
        language: language || 'plaintext',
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
