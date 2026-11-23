import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractWikiLinks,
  extractInlineTags,
  blocksToMarkdown,
  markdownToBlocks,
  escapeHtml,
  isSafeUrl,
  buildBacklinkSnippet,
} from '../dist/index.js';

test('extractWikiLinks parses unique links and aliases', () => {
  const text = 'Xem [[Kiến trúc Hệ thống]] và [[Bảo mật E2EE|Mã hóa đầu cuối]] cùng [[Kiến trúc Hệ thống]].';
  const links = extractWikiLinks(text);
  assert.equal(links.length, 2);
  assert.deepEqual(links[0], { targetTitle: 'Kiến trúc Hệ thống', alias: null });
  assert.deepEqual(links[1], { targetTitle: 'Bảo mật E2EE', alias: 'Mã hóa đầu cuối' });
});

test('extractInlineTags supports Vietnamese and nested tags', () => {
  const text = 'Ghi chú #hoc-tap/ai và #kiến-thức #BackEnd';
  const tags = extractInlineTags(text);
  assert.deepEqual(tags, ['hoc-tap/ai', 'kiến-thức', 'backend']);
});

test('blocksToMarkdown and markdownToBlocks round-trip basic structures', () => {
  const blocks = markdownToBlocks('# Tiêu đề\n- [x] Việc đã xong\n> Trích dẫn\n```ts\nconst x = 1;\n```');
  assert.equal(blocks[0].type, 'heading1');
  assert.equal(blocks[1].type, 'todo');
  assert.equal(blocks[1].checked, true);
  assert.equal(blocks[2].type, 'quote');
  assert.equal(blocks[3].type, 'code');

  const md = blocksToMarkdown('Note Test', blocks);
  assert.ok(md.includes('- [x] Việc đã xong'));
  assert.ok(md.includes('```ts'));
});

test('XSS sanitization blocks dangerous URLs and escapes script tags', () => {
  assert.equal(isSafeUrl('javascript:alert(1)'), false);
  assert.equal(isSafeUrl('data:text/html,<script>alert(1)</script>'), false);
  assert.equal(isSafeUrl('https://noteflow.app/docs'), true);

  const escaped = escapeHtml('<img src=x onerror="alert(1)">');
  assert.equal(escaped.includes('<'), false);
  assert.equal(escaped, '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
});

test('buildBacklinkSnippet extracts surrounding context', () => {
  const snippet = buildBacklinkSnippet('Đây là ghi chú về [[Graph View]] rất hữu ích.', 'Graph View', 10);
  assert.ok(snippet.includes('[[Graph View]]'));
});
