import test from 'node:test';
import assert from 'node:assert/strict';
import MarkdownIt from 'markdown-it';
import katex from 'katex';
import { createMarkdownRenderer, noteBody } from '../renderer/reading.js';
import { comparisonValue, comparisonPapers, COMPARISON_GROUPS } from '../renderer/comparison.js';

const render = createMarkdownRenderer(MarkdownIt, katex);
test('reading hides closed frontmatter and renders Markdown structure without changing symbols', () => {
  const source = '---\ntitle: title\n---\n# 精读笔记\n\n- 一个假设\n\n| 决策 | 内容 |\n| --- | --- |\n| 容量 | 分配 |\n\n**保留**';
  const html = render(source);
  assert(!html.includes('title:')); assert.match(html, /<h1>精读笔记<\/h1>/); assert.match(html, /<table>/); assert.match(html, /<li>一个假设<\/li>/); assert.match(html, /<strong>保留<\/strong>/);
  assert.equal(noteBody('---\n未闭合属性'), '---\n未闭合属性');
  assert.equal(noteBody('\uFEFF---\r\nx: 1\r\n...\r\n正文'), '正文');
});
test('inline, display, aligned mathematics render as real offline KaTeX with source annotations', () => {
  const html = render('行内 $p_t x_t$ 和 \\(q_i\\)。\n\n$$\n\\begin{aligned} \\max_x &\\; \\sum_i p_i x_i \\\\ \\text{s.t.} &\\; \\sum_i x_i \\le C \\end{aligned}\n$$\n\n\\[z^*=1\\]');
  assert.equal((html.match(/class="katex"/g) || []).length, 4);
  assert.match(html, /<math/); assert.match(html, /annotation encoding="application\/x-tex"/); assert(!html.includes('公式待核'));
  assert.match(render('$\\invalidCommand$'), /公式待核/);
  assert.match(render('价格 $5 和 $10 保持金额'), /\$5 和 \$10/);
});
test('untrusted HTML, links, images and TeX cannot execute or request resources', () => {
  const html = render('<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n[x](javascript:alert(1))\n\n[链接](https://example.com)\n\n![图](https://example.com/x.png)\n\n$\\href{javascript:alert(1)}{x}$');
  assert(!/<script|<img|<a\s|<[^>]*(?:\sonerror=|\shref=)/i.test(html));
  assert.match(html, /&lt;script&gt;/); assert.match(html, /reading-image-reference/); assert.match(html, /reading-link/);
});

test('knowledge links carry inert escaped destinations without enabling Markdown HTML', () => {
  const linked = createMarkdownRenderer(MarkdownIt, katex, { interactiveLinks: true });
  const html = linked('[下一卡](#example-topic) [来源](https://example.com/a?x=1&y=2)\n\n<script>bad()</script>\n\n[执行](javascript:bad())');
  assert.match(html, /href="#" data-knowledge-href="#example-topic"/);
  assert.match(html, /data-knowledge-href="https:\/\/example.com\/a\?x=1&amp;y=2"/);
  assert(!html.includes('<script>'));
  assert(!/data-knowledge-href="javascript:/i.test(html));
  assert(!/<a[^>]*\shref="https?:/i.test(html));
});
test('LR fields preserve unknown, absent and negative distinctions and intersect checked scope', () => {
  const p = { id: 'a', fields: { 综述: '未涉及', 设计: '待核实：缺页', 公开: false, 次数: 0 } };
  assert.equal(comparisonValue(p, '样本'), '未整理'); assert.equal(comparisonValue(p, '综述'), '未涉及');
  assert.equal(comparisonValue(p, '设计'), '待核实：缺页'); assert.equal(comparisonValue(p, '公开'), '否'); assert.equal(comparisonValue(p, '次数'), '0');
  assert.deepEqual(comparisonPapers([p, { id: 'b' }], ['a', 'outside-scope'], true), [p]);
  assert.deepEqual(comparisonPapers([p], [], true), []); assert.deepEqual(comparisonPapers([p], [], false), [p]);
  assert(COMPARISON_GROUPS['研究设计'].includes('研究方法'));
});
