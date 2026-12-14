const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { scanLibrary, securePath, normalizeTags, parseNote, libraryIdForRoot } = require('../lib/library.cjs');

const cacheDirectory = path.resolve(__dirname, '..', '.cache');
async function fixture(t) {
  await fs.mkdir(cacheDirectory, { recursive: true });
  const directory = await fs.mkdtemp(path.join(cacheDirectory, 'library-test-'));
  t.after(async () => {
    const absolute = path.resolve(directory);
    assert.ok(absolute.startsWith(`${cacheDirectory}${path.sep}`));
    assert.equal((await fs.lstat(absolute)).isSymbolicLink(), false);
    await fs.rm(absolute, { recursive: true, force: true });
  });
  return directory;
}

test('扫描合并同名 PDF、相对 PDF 属性、独立 PDF，同时跳过隐藏目录和 README', async (t) => {
  const root = await fixture(t);
  await fs.mkdir(path.join(root, '综述'));
  await fs.mkdir(path.join(root, '.obsidian'));
  const original = '---\ntitle: 示例综述\nauthors: [Alice, Bob]\nyear: 2024\njournal: Test Journal\ndoi: 10.1/example\ntags: ["# 综述", "主题/历史"]\n---\n\n# 标题\n#方法/访谈\n\n```js\n#不导入\n```\n';
  await fs.writeFile(path.join(root, '综述', '论文.md'), original);
  await fs.writeFile(path.join(root, '综述', '论文.pdf'), 'PDF');
  await fs.writeFile(path.join(root, '综述', '阅读卡.md'), '---\npdf: ../附件.pdf\n---\n# 自定义阅读卡\n');
  await fs.writeFile(path.join(root, '附件.pdf'), 'PDF');
  await fs.writeFile(path.join(root, '独立.pdf'), 'PDF');
  await fs.writeFile(path.join(root, 'README.md'), '# 不导入');
  await fs.writeFile(path.join(root, '.obsidian', '隐藏.md'), '# 不导入');
  const library = await scanLibrary(root);
  assert.equal(library.papers.length, 3);
  const paper = library.papers.find((item) => item.id === '综述/论文.md');
  assert.deepEqual(paper.sourceTags, ['综述', '主题/历史', '方法/访谈']);
  assert.equal(paper.pdfPath, '综述/论文.pdf');
  assert.equal(paper.folder, '综述');
  assert.equal(paper.title, '示例综述');
  assert.equal(paper.year, '2024');
  assert.deepEqual(paper.authors, ['Alice', 'Bob']);
  assert.equal(library.papers.find((item) => item.id === '综述/阅读卡.md').pdfPath, '附件.pdf');
  assert.equal(library.papers.find((item) => item.id === '独立.pdf').notePath, null);
  assert.deepEqual(library.warnings, []);
  assert.equal(await fs.readFile(path.join(root, '综述', '论文.md'), 'utf8'), original);
});

test('明确保存的空标签不会回退到原阅读卡标签', async (t) => {
  const root = await fixture(t);
  await fs.writeFile(path.join(root, '论文.md'), '---\ntags: [原标签]\n---\n# 标题');
  const library = await scanLibrary(root, { overrides: { '论文.md': { tags: [], groupTag: '原标签' } } });
  assert.deepEqual(library.papers[0].tags, []);
  assert.deepEqual(library.papers[0].sourceTags, ['原标签']);
  assert.equal(library.papers[0].groupTag, null);
});

test('YAML 解析失败以警告呈现，保留原文并仍能索引标题', async (t) => {
  const root = await fixture(t);
  const original = '---\ntags: [broken\n---\n# 可读标题\n#正文标签';
  await fs.writeFile(path.join(root, '损坏属性.md'), original);
  const library = await scanLibrary(root);
  assert.equal(library.papers[0].title, '可读标题');
  assert.deepEqual(library.papers[0].tags, ['正文标签']);
  assert.equal(library.warnings.length, 1);
  assert.equal(await fs.readFile(path.join(root, '损坏属性.md'), 'utf8'), original);
});

test('PDF 相对路径不能越出文献库，文件打开也重新检查路径', async (t) => {
  const parent = await fixture(t);
  const root = path.join(parent, '库');
  await fs.mkdir(root);
  await fs.writeFile(path.join(parent, '外部.pdf'), 'PDF');
  await fs.writeFile(path.join(root, '阅读卡.md'), '---\npdf: ../外部.pdf\n---\n# 标题');
  const library = await scanLibrary(root);
  assert.equal(library.papers[0].pdfPath, null);
  assert.equal(library.warnings.length, 1);
  await assert.rejects(securePath(root, '../外部.pdf', ['.pdf']), /超出/);
  await assert.rejects(securePath(root, path.join(parent, '外部.pdf'), ['.pdf']), /路径无效/);
});

test('扫描跳过目录链接，读取阻止指向库外的链接', async (t) => {
  const parent = await fixture(t);
  const root = path.join(parent, '库');
  const outside = path.join(parent, '外部');
  await fs.mkdir(root);
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, '文件.pdf'), 'PDF');
  await fs.symlink(outside, path.join(root, '外部链接'), process.platform === 'win32' ? 'junction' : 'dir');
  const library = await scanLibrary(root);
  assert.equal(library.papers.length, 0);
  await assert.rejects(securePath(root, '外部链接/文件.pdf', ['.pdf']), /库之外/);
});

test('标签规范化与内联代码排除，库 ID 对独立根目录隔离', () => {
  assert.deepEqual(normalizeTags([' # 示例综述 ', '#主题/历史', '示例综述', '', 'a\nb', 1]), ['示例综述', '主题/历史']);
  assert.deepEqual(parseNote('~~~\n#跳过\n~~~\n`#不算` #保留 #2024', 'note.md').sourceTags, ['保留']);
  assert.notEqual(libraryIdForRoot(path.resolve('库A')), libraryIdForRoot(path.resolve('库B')));
});

test('读取原始分类、引用键、阅读状态和可展示属性，排除嵌套数据与危险属性', () => {
  const source = '---\ntitle: 标题\ncollections: [" /综述//历史/ ", "综述/历史", "方法\\\\访谈"]\ncitation_key: Demo2024\nreading_status: 已读\nvolume: 12\nreviewed: true\nkeywords: [note, 2024, false]\nunsafe: {nested: object}\nnull_value: null\nnonfinite: .inf\n__proto__: hidden\nconstructor: hidden\n---\n';
  const paper = parseNote(source, 'paper.md');
  assert.deepEqual(paper.collections, ['综述/历史', '方法/访谈']);
  assert.equal(paper.citekey, 'Demo2024');
  assert.equal(paper.readingStatus, '已读');
  assert.equal(paper.fields.volume, 12);
  assert.equal(paper.fields.reviewed, true);
  assert.deepEqual(paper.fields.keywords, ['note', 2024, false]);
  for (const name of ['title', 'collections', 'unsafe', 'null_value', 'nonfinite', '__proto__', 'constructor']) assert.equal(Object.hasOwn(paper.fields, name), false);
  assert.equal(parseNote('---\ncitation-key: Alternative\nstatus: 待读\n---', 'a.md').citekey, 'Alternative');
  assert.equal(parseNote('---\ncitekey: ShortKey\nstatus: 待读\n---', 'a.md').readingStatus, '待读');
});

test('扫描汇总自定义列、返回视图配置，独立 PDF 保持空元数据', async (t) => {
  const root = await fixture(t);
  await fs.writeFile(path.join(root, 'paper.md'), '---\nvolume: 3\ncollections: [研究/历史]\n---\n# 论文');
  await fs.writeFile(path.join(root, 'standalone.pdf'), 'PDF');
  const config = { columns: ['title', 'year'], sortField: 'year', sortDirection: 'desc' };
  const library = await scanLibrary(root, { viewConfigs: { 'collection:研究': config } });
  assert.deepEqual(library.fieldNames, ['volume']);
  assert.deepEqual(library.viewConfigs['collection:研究'], config);
  const standalone = library.papers.find((paper) => paper.id === 'standalone.pdf');
  assert.deepEqual(standalone.collections, []);
  assert.deepEqual(standalone.fields, {});
  assert.equal(standalone.citekey, '');
  assert.equal(standalone.readingStatus, '');
});


test('应用分类与阅读卡分类相加，重复归类不重复计数，刷新读取原分类最新值且文件保持只读', async (t) => {
  const root = await fixture(t);
  const { applyPaperOverride } = require('../lib/library.cjs');
  const note = path.join(root, 'paper.md');
  const original = '---\ntags: [原标签]\ncollections: [原分类, 共同分类]\n---\n# 论文';
  await fs.writeFile(note, original);
  await fs.writeFile(path.join(root, 'standalone.pdf'), 'PDF');
  const saved = { customCollections: ['空分类/下级'], overrides: {
    'paper.md': { tags: ['自选标签'], groupTag: '自选标签', collections: ['共同分类', '第一课题', '第二课题'] },
    'standalone.pdf': { tags: [], groupTag: null, collections: ['第一课题'] },
  } };
  const library = await scanLibrary(root, saved);
  const paper = library.papers.find((item) => item.id === 'paper.md');
  assert.deepEqual(paper.collections, ['原分类', '共同分类', '第一课题', '第二课题']);
  assert.deepEqual(paper.tags, ['自选标签']);
  assert.equal(paper.groupTag, '自选标签');
  assert.deepEqual(library.customCollections, ['空分类/下级']);
  assert.deepEqual(library.papers.find((item) => item.id === 'standalone.pdf').collections, ['第一课题']);
  assert.deepEqual(applyPaperOverride(paper, saved.overrides['paper.md']).collections, paper.collections);
  assert.equal(await fs.readFile(note, 'utf8'), original);
  assert.equal(await fs.readFile(path.join(root, 'standalone.pdf'), 'utf8'), 'PDF');
  await fs.writeFile(note, original.replace('原分类, 共同分类', '修改后的原分类'));
  const refreshed = await scanLibrary(root, saved);
  assert.deepEqual(refreshed.papers.find((item) => item.id === 'paper.md').collections, ['修改后的原分类', '共同分类', '第一课题', '第二课题']);
  assert.deepEqual((await scanLibrary(root)).customCollections, []);
});


test('仅加入分类不固定原标签，超过标签编辑上限也可归类，显式改标签后才建立覆盖', async (t) => {
  const root = await fixture(t);
  const { LibraryStore } = require('../lib/store.cjs');
  const note = path.join(root, 'paper.md');
  const original = '---\ntags: [旧原标签]\ncollections: [原分类]\n---\n# 论文';
  await fs.writeFile(note, original);
  const stateFile = path.join(root, '.app-data', 'library-tags.json');
  const store = await new LibraryStore(stateFile).load();
  const scanned = await scanLibrary(root);
  await store.registerLibrary(scanned.libraryId, root);
  await store.bulkUpdatePapers(scanned.libraryId, scanned.papers, { addCollections: ['我的课题'] });
  assert.equal(await fs.readFile(note, 'utf8'), original);
  assert.deepEqual(store.getLibrary(scanned.libraryId).overrides['paper.md'], { collections: ['我的课题'] });
  const reloaded = await new LibraryStore(stateFile).load();
  await fs.writeFile(note, original.replace('旧原标签', '新原标签'));
  const refreshed = await scanLibrary(root, reloaded.getLibrary(scanned.libraryId));
  assert.deepEqual(refreshed.papers[0].tags, ['新原标签']);
  assert.deepEqual(refreshed.papers[0].collections, ['原分类', '我的课题']);
  await reloaded.bulkUpdatePapers(scanned.libraryId, [{ ...refreshed.papers[0], tags: Array.from({ length: 201 }, (_, i) => '原标签' + i) }], { addCollections: ['第二课题'] });
  assert.deepEqual(reloaded.getLibrary(scanned.libraryId).overrides['paper.md'], { collections: ['我的课题', '第二课题'] });
  await reloaded.updatePaper(scanned.libraryId, 'paper.md', ['自定义标签'], '自定义标签');
  assert.deepEqual(reloaded.getLibrary(scanned.libraryId).overrides['paper.md'], { collections: ['我的课题', '第二课题'], tags: ['自定义标签'], groupTag: '自定义标签' });
  assert.deepEqual((await scanLibrary(root, reloaded.getLibrary(scanned.libraryId))).papers[0].tags, ['自定义标签']);
});

test('待读星级默认零，标星不固定源标签或分类，刷新、重启和移出列表保留原文件', async (t) => {
  const root = await fixture(t);
  const { LibraryStore } = require('../lib/store.cjs');
  const note = path.join(root, 'paper.md');
  const pdf = path.join(root, 'standalone.pdf');
  const original = '---\ntags: [旧原标签]\ncollections: [旧分类]\n---\n# 论文';
  await fs.writeFile(note, original);
  await fs.writeFile(pdf, 'PDF');
  const stateFile = path.join(root, '.app-data', 'library-tags.json');
  const store = await new LibraryStore(stateFile).load();
  const scanned = await scanLibrary(root);
  assert.ok(scanned.papers.every(paper => paper.readingPriority === 0));
  await store.registerLibrary(scanned.libraryId, root);
  await store.setReadingPriority(scanned.libraryId, 'paper.md', 5);
  await store.setReadingPriority(scanned.libraryId, 'standalone.pdf', 2);
  assert.deepEqual(store.getLibrary(scanned.libraryId).overrides['paper.md'], { readingPriority: 5 });
  assert.equal(await fs.readFile(note, 'utf8'), original);
  assert.equal(await fs.readFile(pdf, 'utf8'), 'PDF');
  const edited = original.replace('旧原标签', '新原标签').replace('旧分类', '新分类');
  await fs.writeFile(note, edited);
  const reloaded = await new LibraryStore(stateFile).load();
  const refreshed = await scanLibrary(root, reloaded.getLibrary(scanned.libraryId));
  const paper = refreshed.papers.find(paper => paper.id === 'paper.md');
  assert.equal(paper.readingPriority, 5);
  assert.deepEqual(paper.tags, ['新原标签']);
  assert.deepEqual(paper.collections, ['新分类']);
  assert.equal(refreshed.papers.find(paper => paper.id === 'standalone.pdf').readingPriority, 2);
  await reloaded.setReadingPriority(scanned.libraryId, 'paper.md', 0);
  const clearedStore = await new LibraryStore(stateFile).load();
  const cleared = await scanLibrary(root, clearedStore.getLibrary(scanned.libraryId));
  assert.equal(cleared.papers.find(paper => paper.id === 'paper.md').readingPriority, 0);
  assert.equal(await fs.readFile(note, 'utf8'), edited);
  assert.equal(await fs.readFile(pdf, 'utf8'), 'PDF');
});
