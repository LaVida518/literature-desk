import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_VIEW, getCellValue, sortPapers, normalizeViewConfig } from '../renderer/table.js';

test('column config keeps requested order, forces title, and only accepts available custom fields', () => {
  assert.deepEqual(normalizeViewConfig(), DEFAULT_VIEW);
  assert.deepEqual(normalizeViewConfig({ columns: ['year', 'field:模型', 'year', 'field:虚构', 'invalid'], sortField: 'field:模型', sortDirection: 'asc' }, ['模型']), {
    columns: ['title', 'year', 'field:模型'], sortField: 'field:模型', sortDirection: 'asc',
  });
  assert.deepEqual(normalizeViewConfig({ columns: ['year', 'title'] }).columns, ['year', 'title']);
  assert.deepEqual(normalizeViewConfig(null).columns, DEFAULT_VIEW.columns);
});

test('frontmatter fields, arrays and booleans display without inherited object values', () => {
  const paper = { authors: ['张三', '李四'], fields: { 模型: ['MIP', 'LP'], checked: false, details: { n: 2 } }, pdfPath: '论文.pdf', folder: '' };
  assert.equal(getCellValue(paper, 'authors'), '张三；李四');
  assert.equal(getCellValue(paper, 'field:模型'), 'MIP；LP');
  assert.equal(getCellValue(paper, 'field:checked'), '否');
  assert.equal(getCellValue(paper, 'field:details'), '{"n":2}');
  assert.equal(getCellValue(paper, 'field:__proto__'), '');
  assert.equal(getCellValue(paper, 'pdfPath'), '有 PDF');
  assert.equal(getCellValue(paper, 'folder'), '根目录');
});

test('year sorts numerically with missing values always last and stable title tie-breaks', () => {
  const papers = [{ id: 'a', title: '文献10', year: '2024' }, { id: 'b', title: '文献2', year: '2024' }, { id: 'c', title: '文献1', year: '' }, { id: 'd', title: '文献0', year: '1999' }];
  assert.deepEqual(sortPapers(papers).map(paper => paper.id), ['b', 'a', 'd', 'c']);
  assert.deepEqual(sortPapers(papers, { sortField: 'year', sortDirection: 'asc' }).map(paper => paper.id), ['d', 'b', 'a', 'c']);
  assert.equal(papers[0].id, 'a');
  assert.deepEqual(sortPapers(papers, { sortField: 'title', sortDirection: 'asc' }).map(paper => paper.id), ['d', 'c', 'b', 'a']);
});

test('column widths round valid known fields and preserve hidden widths when columns change', () => {
  const widths = { title: 320.6, authors: 143, journal: 222, 'field:模型': 201.4, 'field:不存在': 180, unknown: 180 };
  const normalized = normalizeViewConfig({ columns: ['title', 'field:模型'], columnWidths: widths }, ['模型']);
  assert.deepEqual(normalized.columnWidths, { title: 321, authors: 143, journal: 222, 'field:模型': 201 });
  assert.deepEqual(normalizeViewConfig({ ...normalized, columns: ['journal', 'title'] }, ['模型']).columnWidths, normalized.columnWidths);
  assert.equal(widths.title, 320.6, 'normalization must not mutate saved settings');
});

test('column width boundaries reject malformed values and maps without changing legacy configs', () => {
  const widths = { title: 64, authors: 2400, year: 63.9, journal: 2400.1, tags: '180', doi: NaN, citekey: Infinity, folder: -1, collections: null, pdfPath: true };
  assert.deepEqual(normalizeViewConfig({ columnWidths: widths }).columnWidths, { title: 64, authors: 2400 });
  for (const columnWidths of [undefined, null, {}, [], [100], 180, '180', new Date(), Object.create({ title: 200 })]) {
    assert.equal(Object.hasOwn(normalizeViewConfig({ columnWidths }), 'columnWidths'), false);
  }
  assert.deepEqual(normalizeViewConfig({ columnWidths: Object.assign(Object.create(null), { title: 164 }) }).columnWidths, { title: 164 });
});

test('column width normalization ignores inherited keys and treats custom field names as own data', () => {
  const columnWidths = JSON.parse('{"__proto__":150,"constructor":160,"field:__proto__":200}');
  assert.deepEqual(normalizeViewConfig({ columnWidths }, ['__proto__']).columnWidths, { 'field:__proto__': 200 });
  assert.equal({}.polluted, undefined);
});

test('reading priority displays one to five stars and treats old records as unqueued', () => {
  assert.equal(getCellValue({ readingPriority: 1 }, 'readingPriority'), '★');
  assert.equal(getCellValue({ readingPriority: 5 }, 'readingPriority'), '★★★★★');
  for (const readingPriority of [undefined, null, 0, -1, 6, 2.5, '5', Infinity]) {
    assert.equal(getCellValue({ readingPriority }, 'readingPriority'), '—');
  }
});

test('reading list always places higher priorities first and uses configured sorting within each priority', () => {
  const papers = [
    { id: 'low', title: 'Newest Paper', year: 2026, readingPriority: 2 },
    { id: 'high-new', title: 'Beta Paper', year: 2024, readingPriority: 5 },
    { id: 'high-old', title: 'Alpha Paper', year: 2020, readingPriority: 5 },
  ];
  assert.deepEqual(sortPapers(papers, DEFAULT_VIEW, { readingList: true }).map(paper => paper.id), ['high-new', 'high-old', 'low']);
  assert.deepEqual(sortPapers(papers, { sortField: 'year', sortDirection: 'asc' }, { readingList: true }).map(paper => paper.id), ['high-old', 'high-new', 'low']);
  assert.deepEqual(sortPapers(papers, { sortField: 'title', sortDirection: 'desc' }, { readingList: true }).map(paper => paper.id), ['high-new', 'high-old', 'low']);
  assert.deepEqual(sortPapers(papers, { sortField: 'readingPriority', sortDirection: 'asc' }, { readingList: true }).map(paper => paper.id), ['high-old', 'high-new', 'low'], 'an old ascending priority config cannot reverse the reading list');
  assert.deepEqual(papers.map(paper => paper.id), ['low', 'high-new', 'high-old'], 'sorting does not mutate library records');
});

test('reading list gives missing priorities zero and retains missing-year and stable tie behavior', () => {
  const papers = [
    { id: 'old', title: 'Old Record', year: 2030 },
    { id: 'zero', title: 'Zero Record', year: 2029, readingPriority: 0 },
    { id: 'missing-year', title: '文献0', readingPriority: 3 },
    { id: 'ten', title: '文献10', year: 2024, readingPriority: 3 },
    { id: 'two', title: '文献2', year: 2024, readingPriority: 3 },
  ];
  assert.deepEqual(sortPapers(papers, DEFAULT_VIEW, { readingList: true }).map(paper => paper.id), ['two', 'ten', 'missing-year', 'old', 'zero']);
  assert.deepEqual(sortPapers(papers).map(paper => paper.id), ['old', 'zero', 'two', 'ten', 'missing-year'], 'ordinary lists keep their existing sorting');
});

test('ordinary lists can sort priorities numerically in either direction', () => {
  const papers = [
    { id: 'five', title: 'Five', readingPriority: 5 },
    { id: 'old', title: 'Old' },
    { id: 'zero', title: 'Zero', readingPriority: 0 },
    { id: 'two', title: 'Two', readingPriority: 2 },
  ];
  assert.deepEqual(sortPapers(papers, { sortField: 'readingPriority', sortDirection: 'asc' }).map(paper => paper.id), ['old', 'zero', 'two', 'five']);
  assert.deepEqual(sortPapers(papers, { sortField: 'readingPriority', sortDirection: 'desc' }).map(paper => paper.id), ['five', 'two', 'old', 'zero']);
});

test('priority columns and widths round-trip without changing default columns', () => {
  const config = { columns: ['title', 'readingPriority', 'year'], columnWidths: { readingPriority: 118 }, sortField: 'readingPriority', sortDirection: 'desc' };
  assert.deepEqual(normalizeViewConfig(config), config);
  assert.deepEqual(normalizeViewConfig(), DEFAULT_VIEW);
  assert.equal(DEFAULT_VIEW.columns.includes('readingPriority'), false);
});
