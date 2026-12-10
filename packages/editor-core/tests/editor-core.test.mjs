import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractWikiLinks,
  extractInlineTags,
  blocksToMarkdown,
  blocksToPlainText,
  markdownToBlocks,
  escapeHtml,
  isSafeUrl,
  isSafeImageUrl,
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

test('table, mermaid, toggle, and image blocks serialize cleanly and block unsafe image URLs', () => {
  const md = [
    '| Tên | Vai trò |',
    '| --- | --- |',
    '| Alice | Owner |',
    '',
    '```mermaid',
    'flowchart LR',
    '  A --> B',
    '```',
    '',
    '![Sơ đồ](https://example.com/diagram.png)',
    '![XSS](javascript:alert(1))',
  ].join('\n');

  const blocks = markdownToBlocks(md);
  assert.equal(blocks[0].type, 'table');
  assert.deepEqual(blocks[0].rows, [
    ['Tên', 'Vai trò'],
    ['Alice', 'Owner'],
  ]);
  assert.equal(blocks[1].type, 'mermaid');
  assert.ok(blocks[1].content.includes('A --> B'));
  assert.equal(blocks[2].type, 'image');
  assert.equal(blocks[2].url, 'https://example.com/diagram.png');
  // Unsafe javascript: image must NOT be parsed as an image block
  assert.notEqual(blocks[3].type, 'image');

  assert.equal(isSafeImageUrl('data:image/svg+xml;base64,PHN2Zz4='), false);
  assert.equal(isSafeImageUrl('data:image/png;base64,iVBORw0KGgo='), true);

  const toggleBlock = { id: 't1', type: 'toggle', content: 'Chi tiết', details: 'Nội dung ẩn' };
  const plain = blocksToPlainText([blocks[0], toggleBlock]);
  assert.ok(plain.includes('Alice Owner'));
  assert.ok(plain.includes('Nội dung ẩn'));

  const outMd = blocksToMarkdown('Rich Blocks', [...blocks.slice(0, 3), toggleBlock]);
  assert.ok(outMd.includes('| Alice | Owner |'));
  assert.ok(outMd.includes('```mermaid'));
  assert.ok(outMd.includes('<details>'));
});

test('whiteboard block exports clean human-readable plainText and Markdown without raw stroke JSON', () => {
  const wbBlock = {
    id: 'wb_1',
    type: 'whiteboard',
    content: JSON.stringify({ version: 1, paper: 'dots', strokes: [{ id: 's1', tool: 'pen', color: 'adaptive', size: 5, points: [{ x: 10, y: 20 }] }] }),
  };
  const plain = blocksToPlainText([wbBlock]);
  assert.equal(plain, 'Bảng trắng viết vẽ (Whiteboard)');
  assert.equal(plain.includes('"strokes"'), false);

  const md = blocksToMarkdown('Phác thảo ý tưởng', [wbBlock]);
  assert.ok(md.includes('Bảng trắng viết vẽ'));
  assert.equal(md.includes('"strokes"'), false);
});

test('diagram block extracts searchable node/edge labels in plainText and clean summary in Markdown', () => {
  const diaBlock = {
    id: 'dia_1',
    type: 'diagram',
    content: JSON.stringify({
      version: 1,
      showGrid: true,
      snapToGrid: true,
      nodes: [
        { id: 'n1', shape: 'rounded', x: 0, y: 0, width: 120, height: 50, label: 'Đăng nhập', fill: 'indigo', stroke: '#6366F1' },
        { id: 'n2', shape: 'database', x: 200, y: 0, width: 120, height: 80, label: 'PostgreSQL', fill: 'emerald', stroke: '#10B981' },
      ],
      edges: [{ id: 'e1', sourceId: 'n1', targetId: 'n2', label: 'Xác thực' }],
    }),
  };
  const plain = blocksToPlainText([diaBlock]);
  assert.ok(plain.includes('Đăng nhập'));
  assert.ok(plain.includes('PostgreSQL'));
  assert.ok(plain.includes('Xác thực'));
  assert.equal(plain.includes('"sourceId"'), false);

  const md = blocksToMarkdown('Sơ đồ hệ thống', [diaBlock]);
  assert.ok(md.includes('2 khối, 1 kết nối'));
});
