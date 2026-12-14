'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { loadPlugins, savePlugin, matchesFilter } = require('../lib/plugins.cjs');
const example = require('../examples/quality.json');
const { apiVersion, ...loaded } = example;
const review = require('../examples/review.json');

test('表单可安全新增及原位更新，更新保留原始文件名并防止外部修改被覆盖', async t => {
  const { directory, write } = await fixture(t);
  await write('my-name.json', example);
  const first = await loadPlugins(directory);
  assert.equal(Object.keys(first).includes('sources'), false);
  const created = await savePlugin(directory, first, { originalId: null, plugin: review });
  assert.equal(created.plugins.length, 2);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(directory, 'review.json'), 'utf8')), review);
  const next = { ...example, name: '修改后' };
  const updated = await savePlugin(directory, created, { originalId: 'quality', plugin: next });
  assert.deepEqual((await fs.readdir(directory)).sort(), ['my-name.json', 'review.json']);
  const external = { ...next, name: '其他程序刚保存' };
  await write('my-name.json', external);
  await assert.rejects(savePlugin(directory, updated, { originalId: 'quality', plugin: example }), /外部变更/);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(directory, 'my-name.json'), 'utf8')), external);
});

test('不允许指定文件路径、覆写已有插件、改 ID、插入脚本或编辑未加载的文件', async t => {
  const { directory, write } = await fixture(t);
  await write('keep.json', example);
  await write('other.json', '{');
  const old = await loadPlugins(directory);
  const invalid = [
    { originalId: null, plugin: example },
    { originalId: null, plugin: { ...review, id: 'other' } },
    { originalId: null, plugin: { ...review, id: '../bad' } },
    { originalId: null, plugin: { ...review, id: 'con' } },
    { originalId: null, plugin: { ...review, script: 'ignored' } },
    { originalId: null, plugin: review, file: 'another.json' },
    { originalId: 'quality', plugin: review }, { originalId: 'review', plugin: review },
  ];
  for (const request of invalid) await assert.rejects(savePlugin(directory, old, request));
  assert.deepEqual((await fs.readdir(directory)).sort(), ['keep.json', 'other.json']);
  assert.equal(await fs.readFile(path.join(directory, 'other.json'), 'utf8'), '{');
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(directory, 'keep.json'), 'utf8')), example);
});

test('原子替换失败后保留已有插件并清理临时文件', async t => {
  const { directory, write } = await fixture(t);
  await write('test.json', review);
  const old = await loadPlugins(directory);
  t.mock.method(fs, 'rename', async () => { throw new Error('test failure'); });
  await assert.rejects(savePlugin(directory, old, { originalId: review.id, plugin: { ...review, name: '新名称' } }), /test failure/);
  assert.deepEqual(await fs.readdir(directory), ['test.json']);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(directory, 'test.json'), 'utf8')), review);
});

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'literature-desk-plugin-'));
  t.after(() => fs.rm(root, { force: true, recursive: true }));
  const directory = path.join(root, 'plugins');
  assert.deepEqual(await loadPlugins(directory), { plugins: [], warnings: [] });
  const write = (name, data) => fs.writeFile(path.join(directory, name),
    typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data));
  return { root, directory, write };
}

test('示例可用，插件只对指定的元数据做判断', async (t) => {
  const { directory, write } = await fixture(t);
  await write('quality.json', '\uFEFF' + JSON.stringify(example));
  const result = await loadPlugins(directory);
  assert.equal(apiVersion, 1);
  assert.deepEqual(result, { plugins: [loaded], warnings: [] });
  const [doi, note, findings] = result.plugins[0].filters;
  assert.equal(matchesFilter({ doi: '  ' }, doi), true);
  assert.equal(matchesFilter({ doi: '10.1000/example' }, doi), false);
  assert.equal(matchesFilter({ notePath: null }, note), true);
  assert.equal(matchesFilter({ notePath: 'card.md' }, note), false);
  assert.equal(matchesFilter({ fields: { 主要发现: [null, ' '] } }, findings), false);
  assert.equal(matchesFilter({ fields: { 主要发现: '有内容' } }, findings), true);
  assert.equal(matchesFilter({ fields: Object.create({ 主要发现: '忽略继承属性' }) }, findings), false);
});

test('比较时忽略大小写与首尾空格，数组只需匹配一项，保留数字和布尔值的类型', () => {
  const paper = { title: 'The Paper', tags: ['reading', ' Methods '], year: '2024', readingPriority: 0, pdfPath: 'book.pdf', fields: { 'a.b': false } };
  const matches = (field, op, value) => matchesFilter(paper, { field, op, value });
  assert.equal(matches('title', 'contains', 'PAP'), true);
  assert.equal(matches('tags', 'equals', 'methods'), true);
  assert.equal(matches('tags', 'contains', 'method'), true);
  assert.equal(matches('year', 'equals', 2024), false);
  assert.equal(matches('year', 'equals', '2024'), true);
  assert.equal(matches('readingPriority', 'equals', 0), true);
  assert.equal(matches('readingPriority', 'missing'), false);
  assert.equal(matches('hasPdf', 'equals', true), true);
  assert.equal(matches('fields.a.b', 'present'), true);
  assert.equal(matches('fields.a.b', 'equals', false), true);
  assert.equal(matches('fields.a.b', 'equals', 'false'), false);
  assert.equal(matches('pdfPath', 'contains', 'book'), false);
});

test('重载读取新内容，允许只声明一类功能，忽略其他文件和子目录', async (t) => {
  const { directory, write } = await fixture(t);
  await fs.mkdir(path.join(directory, 'sub'));
  await write('sub/skipped.json', example);
  await write('skipped.js', 'throw new Error()');
  await write('a.json', { ...example, comparisons: undefined });
  await write('b.JSON', { ...example, id: 'columns', filters: undefined });
  const result = await loadPlugins(directory);
  assert.deepEqual(result, { plugins: [
    { ...loaded, comparisons: [] }, { ...loaded, id: 'columns', filters: [] },
  ], warnings: [] });
  await write('a.json', { ...example, id: 'changed' });
  assert.equal((await loadPlugins(directory)).plugins[0].id, 'changed');
});

test('异常、重复和超限插件逐一跳过，保留其他有效插件', async (t) => {
  const { directory, write } = await fixture(t);
  const filter = example.filters[0];
  const invalid = [
    '{', Buffer.from([255]), ' '.repeat(65537), null, [],
    { ...example, apiVersion: 2 }, { ...example, id: '../dir' },
    { ...example, name: '重复' }, { ...example, script: 'untrusted' },
    { ...example, filters: [], comparisons: [] },
    { ...example, filters: [filter, filter] },
    { ...example, comparisons: [example.comparisons[0], example.comparisons[0]] },
    { ...example, comparisons: [{ label: '列', fields: ['重复', '重复'] }] },
    { ...example, comparisons: [{ label: '列', fields: ['__proto__'] }] },
    { ...example, comparisons: Array(9).fill(example.comparisons[0]) },
    ...[{ field: 'pdfPath' }, { field: 'fields.' }, { field: 'fields.constructor' },
      { op: 'contains' }, { op: 'equals', value: {} }, { op: 'run' },
      { value: 'extra' }, { url: 'https://example.invalid' },
    ].map(patch => ({ ...example, filters: [{ ...filter, ...patch }] })),
  ];
  await write('a.json', example);
  await Promise.all(invalid.map((data, i) => write('b' + i + '.json', data)));
  const { plugins, warnings } = await loadPlugins(directory);
  assert.deepEqual(plugins, [loaded]);
  assert.equal(warnings.length, invalid.length);
});

test('拒绝链接文件和链接目录', async (t) => {
  const { root, directory, write } = await fixture(t);
  // Simulate file attributes on systems where creating links requires extra privileges.
  await write('hard.json', example);
  await write('symlink.json', example);
  const lstat = fs.lstat;
  t.mock.method(fs, 'lstat', async file => {
    if (path.basename(file) === 'alias') return { isDirectory: () => false };
    if (path.basename(file) === 'hard.json') return { isFile: () => true, nlink: 2 };
    if (path.basename(file) === 'symlink.json') return { isFile: () => false };
    return lstat(file);
  });
  const redirected = await loadPlugins(path.join(root, 'alias'));
  assert.equal(redirected.warnings.length, 1);
  assert.deepEqual(redirected.plugins, []);
  await write('good.json', example);
  const result = await loadPlugins(directory);
  assert.equal(result.warnings.length, 2);
  assert.deepEqual(result.plugins, [loaded]);
});

test('最多检查 64 个 JSON 文件', async (t) => {
  const { directory, write } = await fixture(t);
  await Promise.all(Array.from({ length: 65 }, (_, i) => write('p' + i + '.json', { ...example, id: 'p' + i })));
  const result = await loadPlugins(directory);
  assert.equal(result.plugins.length, 64);
  assert.equal(result.warnings.length, 1);
});
