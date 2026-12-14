const test = require('node:test');
const assert = require('node:assert/strict');
const { escapeBibtex, renderBibtex } = require('../lib/bibtex.cjs');

function entryKeys(source) {
  let depth = 0;
  const keys = [];
  for (let index = 0; index < source.length; index++) {
    if (source[index] === '@' && depth === 0) {
      const match = source.slice(index).match(/^@(article|misc)\{([^,]+),/);
      assert.ok(match, '顶层条目必须具有已知类型和有效引用键');
      keys.push(match[2]);
    }
    if (source[index] === '{') depth++;
    if (source[index] === '}') depth--;
    assert.ok(depth >= 0, 'BibTeX 不能出现未配对的右大括号');
  }
  assert.equal(depth, 0, 'BibTeX 的所有大括号必须配对，包括转义字符中的括号');
  return keys;
}

test('BibTeX 导出元数据与作者分隔，不补造缺失年份、DOI 或期刊', () => {
  const bib = renderBibtex([
    { id: 'a.md', citekey: 'Demo2024', title: '历史综述', authors: ['Demo, A', 'Alice Doe'], year: '2024', journal: 'Test Journal', doi: '10.1/test', fields: { volume: 12 } },
    { id: 'b.pdf', title: '未录入元数据的附件', authors: [], fields: {} },
  ]);
  assert.match(bib, /@article\{Demo2024,/);
  assert.match(bib, /author = \{Demo, A and Alice Doe\}/);
  assert.match(bib, /volume = \{12\}/);
  const second = bib.slice(bib.indexOf('@misc'));
  assert.doesNotMatch(second, /author =|year =|journal =|doi =/);
  assert.equal(entryKeys(bib).length, 2);
  assert.ok(Buffer.from(bib, 'utf8').toString('utf8').includes('历史综述'));
});

test('字面大括号、反斜杠和 LaTeX 特殊字符经过转义，恶意文本不能注入新条目', () => {
  assert.equal(escapeBibtex('a{b}\\c'), 'a\\textbraceleft{}b\\textbraceright{}\\textbackslash{}c');
  assert.equal(escapeBibtex('&%$#_~^'), '\\&\\%\\$\\#\\_\\textasciitilde{}\\textasciicircum{}');
  const bib = renderBibtex([{ id: 'a.md', title: '未配对 { 与 }}} @misc{injected, title={bad} demo\\File\n<script>', authors: ['Research and Development', 'Doe, Alice'], fields: {} }]);
  assert.equal(entryKeys(bib).length, 1);
  assert.match(bib, /Research \{and\} Development and Doe, Alice/);
  assert.ok(!bib.includes('\\File'));
});

test('重复或非法引用键得到唯一有效键，重复文献只导出一次', () => {
  const papers = [
    { id: 'a.md', citekey: 'Same', title: 'A' },
    { id: 'b.md', citekey: 'same', title: 'B' },
    { id: 'c.md', citekey: 'bad,key}\n@article{hack', title: 'C' },
    { id: 'd.md', title: 'D' },
  ];
  const bib = renderBibtex([...papers, papers[0]]);
  const keys = entryKeys(bib);
  assert.equal(keys.length, 4);
  assert.equal(new Set(keys.map((key) => key.toLowerCase())).size, 4);
  assert.ok(keys.every((key) => /^[A-Za-z0-9][A-Za-z0-9:_.+/-]*$/.test(key)));
  assert.match(keys[2], /^paper[0-9a-f]{16}$/);
  assert.equal(renderBibtex([]), '');
});
