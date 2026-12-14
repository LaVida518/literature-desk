const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { LibraryStore } = require('../lib/store.cjs');

const cacheDirectory = path.resolve(__dirname, '..', '.cache');
async function fixture(t) {
  await fs.mkdir(cacheDirectory, { recursive: true });
  const directory = await fs.mkdtemp(path.join(cacheDirectory, 'store-test-'));
  t.after(async () => {
    const absolute = path.resolve(directory);
    assert.ok(absolute.startsWith(`${cacheDirectory}${path.sep}`));
    assert.equal((await fs.lstat(absolute)).isSymbolicLink(), false);
    await fs.rm(absolute, { recursive: true, force: true });
  });
  return path.join(directory, 'library-tags.json');
}

test('标签、聚类和颜色持久化，并按文献库隔离同名阅读卡', async (t) => {
  const filePath = await fixture(t);
  const store = await new LibraryStore(filePath).load();
  await store.registerLibrary('A', '/A');
  await store.updatePaper('A', 'paper.md', ['# 综述', '历史'], '历史');
  await store.setTagColor('A', '历史', '#AABBCC');
  await store.createTag('A', '未使用标签');
  await store.registerLibrary('B', '/B');
  await store.updatePaper('B', 'paper.md', [], null);
  const reloaded = await new LibraryStore(filePath).load();
  assert.deepEqual(reloaded.getLibrary('A').overrides['paper.md'], { tags: ['综述', '历史'], groupTag: '历史' });
  assert.deepEqual(reloaded.getLibrary('B').overrides['paper.md'], { tags: [], groupTag: null });
  assert.equal(reloaded.getLibrary('A').tagColors['历史'], '#aabbcc');
  assert.deepEqual(reloaded.getLibrary('A').customTags, ['未使用标签']);
  assert.equal(reloaded.getState().lastRoot, '/B');
  assert.deepEqual(await fs.readdir(path.dirname(filePath)), ['library-tags.json']);
});

test('并发操作按序持久化，不丢失独立标签变更', async (t) => {
  const store = await new LibraryStore(await fixture(t)).load();
  await store.registerLibrary('A', '/A');
  await Promise.all(Array.from({ length: 12 }, (_, i) => store.createTag('A', `标签${i}`)));
  assert.equal(store.getLibrary('A').customTags.length, 12);
  const reloaded = await new LibraryStore(store.filePath).load();
  assert.equal(reloaded.getLibrary('A').customTags.length, 12);
});

test('写入失败时内存和磁盘都保留最后成功状态，后续仍可保存', async (t) => {
  const filePath = await fixture(t);
  const store = await new LibraryStore(filePath).load();
  await store.registerLibrary('A', '/A');
  await store.updatePaper('A', 'paper.md', ['原标签'], '原标签');
  const originalWrite = store.write;
  store.write = async () => { throw new Error('模拟磁盘写入失败'); };
  await assert.rejects(store.updatePaper('A', 'paper.md', [], null), /模拟磁盘/);
  assert.deepEqual(store.getLibrary('A').overrides['paper.md'].tags, ['原标签']);
  assert.deepEqual((await new LibraryStore(filePath).load()).getLibrary('A').overrides['paper.md'].tags, ['原标签']);
  store.write = originalWrite;
  await store.updatePaper('A', 'paper.md', [], null);
  assert.deepEqual(store.getLibrary('A').overrides['paper.md'].tags, []);
});

test('损坏存储文件明确报错，不会覆盖或静默重置', async (t) => {
  const filePath = await fixture(t);
  await fs.writeFile(filePath, '{ broken JSON');
  await assert.rejects(new LibraryStore(filePath).load(), /原文件已保留/);
  assert.equal(await fs.readFile(filePath, 'utf8'), '{ broken JSON');
});

test('特殊标签名称不改变对象原型，读取快照不能修改内部状态', async (t) => {
  const store = await new LibraryStore(await fixture(t)).load();
  await store.registerLibrary('A', '/A');
  await store.setTagColor('A', '__proto__', '#112233');
  assert.equal(Object.getOwnPropertyDescriptor(store.getLibrary('A').tagColors, '__proto__').value, '#112233');
  const snapshot = store.getLibrary('A');
  snapshot.customTags.push('不应保存');
  assert.deepEqual(store.getLibrary('A').customTags, []);
});

test('文件夹和分类视图独立持久化，不丢失已有标签覆盖', async (t) => {
  const filePath = await fixture(t);
  const store = await new LibraryStore(filePath).load();
  await store.registerLibrary('A', '/A');
  await store.updatePaper('A', 'paper.md', ['综述'], '综述');
  const folderConfig = { columns: ['title', 'year'], sortField: 'year', sortDirection: 'desc' };
  const collectionConfig = { columns: ['title', 'journal', 'fields:volume'], sortField: 'title', sortDirection: 'asc' };
  await store.saveView('A', 'folder:历史', folderConfig);
  await store.saveView('A', 'collection:历史', collectionConfig);
  await store.registerLibrary('B', '/B');
  await store.saveView('B', 'folder:历史', collectionConfig);
  const reloaded = await new LibraryStore(filePath).load();
  assert.deepEqual(reloaded.getLibrary('A').viewConfigs['folder:历史'], folderConfig);
  assert.deepEqual(reloaded.getLibrary('A').viewConfigs['collection:历史'], collectionConfig);
  assert.deepEqual(reloaded.getLibrary('B').viewConfigs['folder:历史'], collectionConfig);
  assert.deepEqual(reloaded.getLibrary('A').overrides['paper.md'], { tags: ['综述'], groupTag: '综述' });
});

test('旧存储无 viewConfigs 时可继续加载并保存，非法视图不修改现有数据', async (t) => {
  const filePath = await fixture(t);
  await fs.writeFile(filePath, JSON.stringify({ version: 1, lastRoot: '/A', libraries: { A: { root: '/A', overrides: { 'a.md': { tags: [], groupTag: null } }, tagColors: {}, customTags: [] } } }));
  const store = await new LibraryStore(filePath).load();
  assert.deepEqual(store.getLibrary('A').viewConfigs, {});
  await assert.rejects(store.saveView('A', 'folder:', { columns: [], sortField: 'title', sortDirection: 'asc' }), /配置无效/);
  await assert.rejects(store.saveView('A', 'folder:', { columns: ['title'], sortField: 'title', sortDirection: 'random' }), /配置无效/);
  await assert.rejects(store.saveView('A', 'x'.repeat(2049), { columns: ['title'], sortField: 'title', sortDirection: 'asc' }), /范围标识无效/);
  assert.deepEqual(store.getLibrary('A').overrides['a.md'].tags, []);
  assert.deepEqual(store.getLibrary('A').viewConfigs, {});
  const config = { columns: ['title'], sortField: 'title', sortDirection: 'asc' };
  await store.saveView('A', '__proto__', config);
  assert.deepEqual(Object.getOwnPropertyDescriptor(store.getLibrary('A').viewConfigs, '__proto__').value, config);
});


test('面板大小与标签并发保存后均保留，旧文件及未知字段可继续使用', async (t) => {
  const filePath = await fixture(t);
  await fs.writeFile(filePath, JSON.stringify({ version: 1, lastRoot: null, libraries: {}, futureSetting: { preserve: true } }));
  const store = await new LibraryStore(filePath).load();
  await store.registerLibrary('A', '/A');
  const layout = { sidebarWidth: 320, inspectorWidth: 400, folderRatio: 0.6 };
  await Promise.all([store.saveLayout(layout), store.updatePaper('A', 'a.md', ['原有标签'], '原有标签')]);
  const reloaded = await new LibraryStore(filePath).load();
  assert.deepEqual(reloaded.getState().layout, layout);
  assert.deepEqual(reloaded.getState().futureSetting, { preserve: true });
  assert.deepEqual(reloaded.getLibrary('A').overrides['a.md'].tags, ['原有标签']);
});

test('非法面板配置拒绝写入，磁盘与上次有效尺寸不受影响', async (t) => {
  const filePath = await fixture(t);
  const store = await new LibraryStore(filePath).load();
  const layout = { sidebarWidth: 252, inspectorWidth: 335, folderRatio: 0.52 };
  await store.saveLayout(layout);
  const before = await fs.readFile(filePath, 'utf8');
  for (const invalid of [null, [], {}, { ...layout, sidebarWidth: 10000 }, { ...layout, inspectorWidth: NaN }, { ...layout, folderRatio: -1 }, { ...layout, folderRatio: '0.5' }]) {
    await assert.rejects(store.saveLayout(invalid), /尺寸设置无效/);
  }
  assert.equal(await fs.readFile(filePath, 'utf8'), before);
  assert.deepEqual(store.getState().layout, layout);
});


test('列宽按字段保存且保留隐藏列，特殊字段名安全，旧配置不增加字段', async (t) => {
  const filePath = await fixture(t);
  const store = await new LibraryStore(filePath).load();
  await store.registerLibrary('A', '/A');
  const config = { columns: ['title'], sortField: 'title', sortDirection: 'asc' };
  const columnWidths = JSON.parse('{"title":410.6,"authors":210,"__proto__":120}');
  const saved = await store.saveView('A', 'collection:研究', { ...config, columnWidths });
  assert.deepEqual(saved.columnWidths, JSON.parse('{"title":411,"authors":210,"__proto__":120}'));
  assert.equal(Object.getOwnPropertyDescriptor(saved.columnWidths, '__proto__').value, 120);
  assert.equal(Object.getPrototypeOf(saved.columnWidths), Object.prototype);
  const reloaded = await new LibraryStore(filePath).load();
  assert.deepEqual(reloaded.getLibrary('A').viewConfigs['collection:研究'], saved);
  assert.deepEqual(await store.saveView('A', 'folder:', config), config);
  assert.deepEqual(await store.saveView('A', 'collection:', { ...config, columnWidths: {} }), config);
});

test('非法列宽拒绝整次保存，不改变磁盘和已保存视图', async (t) => {
  const filePath = await fixture(t);
  const store = await new LibraryStore(filePath).load();
  await store.registerLibrary('A', '/A');
  const config = { columns: ['title'], sortField: 'title', sortDirection: 'asc', columnWidths: { title: 400 } };
  await store.saveView('A', 'collection:', config);
  const before = await fs.readFile(filePath, 'utf8');
  const invalid = [null, [], '400', { title: 63.9 }, { title: 2400.1 }, { title: NaN }, { title: Infinity }, { title: '400' }, { '': 100 }, { ['x'.repeat(121)]: 100 }, { ['bad\nfield']: 100 }, Object.create({ title: 100 }), Object.fromEntries(Array.from({ length: 257 }, (_, i) => ['field' + i, 100]))];
  for (const columnWidths of invalid) await assert.rejects(store.saveView('A', 'collection:', { ...config, columnWidths }), /列宽设置无效/);
  assert.equal(await fs.readFile(filePath, 'utf8'), before);
  assert.deepEqual(store.getLibrary('A').viewConfigs['collection:'], config);
});

test('空自定义分类、层级名称和批量归类可保存，标签、分组、未知字段与原分类不丢失', async (t) => {
  const filePath = await fixture(t);
  const existing = { tags: ['保留标签'], groupTag: '保留标签', collections: ['已有分类'], extra: { preserve: true } };
  const view = { columns: ['title'], sortField: 'title', sortDirection: 'asc', columnWidths: { title: 450 } };
  await fs.writeFile(filePath, JSON.stringify({ version: 1, lastRoot: '/A', future: true, libraries: {
    A: { root: '/A', overrides: { 'a.md': existing }, customTags: ['未用标签'], tagColors: { '保留标签': '#123456' }, viewConfigs: { 'collection:': view } },
  } }));
  const store = await new LibraryStore(filePath).load();
  await store.createCollection('A', '  空分类 / 子分类  ');
  await store.createCollection('A', '空分类/子分类');
  assert.deepEqual(store.getLibrary('A').customCollections, ['空分类/子分类']);
  const papers = [
    { id: 'a.md', tags: ['保留标签'], groupTag: '保留标签', collections: ['原分类', '已有分类'] },
    { id: 'b.md', tags: ['阅读卡标签'], groupTag: null, collections: ['原分类'] },
  ];
  const originalWrite = store.write;
  let writes = 0;
  store.write = async (...args) => { writes += 1; await originalWrite(...args); };
  const result = await store.bulkUpdatePapers('A', [...papers, papers[0]], { addTags: [' 新标签 ', '新标签'], addCollections: ['课题 / 第一章', '课题/第一章', '第二课题'] });
  assert.equal(writes, 1);
  assert.equal(result.updates.length, 2);
  let library = store.getLibrary('A');
  assert.deepEqual(library.overrides['a.md'], { ...existing, tags: ['保留标签', '新标签'], collections: ['已有分类', '课题/第一章', '第二课题'] });
  assert.deepEqual(library.overrides['b.md'], { tags: ['阅读卡标签', '新标签'], groupTag: null, collections: ['课题/第一章', '第二课题'] });
  assert.deepEqual(library.customCollections, ['空分类/子分类', '课题/第一章', '第二课题']);
  assert.deepEqual(library.tagColors, { '保留标签': '#123456' });
  assert.deepEqual(library.customTags, ['未用标签']);
  assert.deepEqual(library.viewConfigs['collection:'], view);
  assert.equal(store.getState().future, true);
  await store.updatePaper('A', 'a.md', ['改过的标签'], null);
  library = (await new LibraryStore(filePath).load()).getLibrary('A');
  assert.deepEqual(library.overrides['a.md'].collections, ['已有分类', '课题/第一章', '第二课题']);
  assert.deepEqual(library.overrides['a.md'].extra, { preserve: true });
  assert.deepEqual(library.customCollections, ['空分类/子分类', '课题/第一章', '第二课题']);
});

test('批量修改后项超限、无效输入及写入失败都不留下部分结果', async (t) => {
  const filePath = await fixture(t);
  const store = await new LibraryStore(filePath).load();
  await store.registerLibrary('A', '/A');
  const papers = [{ id: 'a.md', tags: ['原标签'], groupTag: '原标签' }, { id: 'b.md', tags: Array.from({ length: 200 }, (_, i) => '标签' + i), groupTag: null }];
  const before = await fs.readFile(filePath, 'utf8');
  await assert.rejects(store.bulkUpdatePapers('A', papers, { addTags: ['新标签'], addCollections: ['不应出现'] }), /200/);
  for (const invalid of [{}, { addTags: ['bad\nvalue'] }, { addTags: null }, { addCollections: ['a//b'] }, { addCollections: '分类' }]) {
    await assert.rejects(store.bulkUpdatePapers('A', [papers[0]], invalid));
  }
  for (const invalid of ['', '/a', 'a/', 'a//b', '.', '..', 'a/../b', 'a\\b', 'bad\nname', 'x'.repeat(241)]) {
    await assert.rejects(store.createCollection('A', invalid), /分类名称无效/);
  }
  assert.deepEqual(store.getLibrary('A').overrides, {});
  assert.equal(store.getLibrary('A').customCollections, undefined);
  assert.equal(await fs.readFile(filePath, 'utf8'), before);
  const originalWrite = store.write;
  store.write = async () => { throw new Error('模拟批量磁盘写入失败'); };
  await assert.rejects(store.bulkUpdatePapers('A', [papers[0]], { addTags: ['新标签'], addCollections: ['不应出现'] }), /模拟批量/);
  assert.deepEqual(store.getLibrary('A').overrides, {});
  assert.equal(await fs.readFile(filePath, 'utf8'), before);
  store.write = originalWrite;
  await store.bulkUpdatePapers('A', [papers[0]], { addCollections: ['成功分类'] });
  assert.deepEqual(store.getLibrary('A').overrides['a.md'], { collections: ['成功分类'] });
});

test('待读星级单独保存、跨库隔离，标签和分类修改均保留星级，清除后重启仍为零', async (t) => {
  const filePath = await fixture(t);
  const store = await new LibraryStore(filePath).load();
  await store.registerLibrary('A', '/A');
  await store.registerLibrary('B', '/B');
  assert.deepEqual(await store.setReadingPriority('A', 'paper.md', 5), { readingPriority: 5 });
  await store.setReadingPriority('B', 'paper.md', 2);
  let reloaded = await new LibraryStore(filePath).load();
  assert.deepEqual(reloaded.getLibrary('A').overrides['paper.md'], { readingPriority: 5 });
  assert.deepEqual(reloaded.getLibrary('B').overrides['paper.md'], { readingPriority: 2 });
  await reloaded.updatePaper('A', 'paper.md', ['自选标签'], '自选标签');
  await reloaded.bulkUpdatePapers('A', [{ id: 'paper.md', tags: ['自选标签'], collections: ['原分类'] }], { addTags: ['新标签'], addCollections: ['待读课题'] });
  assert.deepEqual(reloaded.getLibrary('A').overrides['paper.md'], { readingPriority: 5, tags: ['自选标签', '新标签'], groupTag: '自选标签', collections: ['待读课题'] });
  await reloaded.setReadingPriority('A', 'paper.md', 0);
  reloaded = await new LibraryStore(filePath).load();
  assert.deepEqual(reloaded.getLibrary('A').overrides['paper.md'], { readingPriority: 0, tags: ['自选标签', '新标签'], groupTag: '自选标签', collections: ['待读课题'] });
  assert.equal(reloaded.getLibrary('B').overrides['paper.md'].readingPriority, 2);
  const readingView = { columns: ['readingPriority', 'title'], sortField: 'readingPriority', sortDirection: 'desc' };
  for (const key of ['reading:collection:课题', 'reading:folder:资料']) await reloaded.saveView('A', key, readingView);
  const views = (await new LibraryStore(filePath).load()).getLibrary('A').viewConfigs;
  assert.deepEqual(views['reading:collection:课题'], readingView);
  assert.deepEqual(views['reading:folder:资料'], readingView);
});

test('待读星级拒绝非法值，写入失败保留内存与磁盘状态，队列仍可继续保存', async (t) => {
  const filePath = await fixture(t);
  const store = await new LibraryStore(filePath).load();
  await store.registerLibrary('A', '/A');
  await store.setReadingPriority('A', 'paper.md', 3);
  const before = await fs.readFile(filePath, 'utf8');
  for (const value of [undefined, null, '5', 1.5, -1, 6, NaN, Infinity, true, {}, []]) {
    await assert.rejects(store.setReadingPriority('A', 'paper.md', value), /待读星级无效/);
  }
  await assert.rejects(store.setReadingPriority('missing', 'paper.md', 5), /请先打开/);
  assert.equal(await fs.readFile(filePath, 'utf8'), before);
  assert.deepEqual(store.getLibrary('A').overrides['paper.md'], { readingPriority: 3 });
  const originalWrite = store.write;
  store.write = async () => { throw new Error('模拟星级写入失败'); };
  await assert.rejects(store.setReadingPriority('A', 'paper.md', 0), /模拟星级写入失败/);
  assert.equal(await fs.readFile(filePath, 'utf8'), before);
  assert.deepEqual(store.getLibrary('A').overrides['paper.md'], { readingPriority: 3 });
  store.write = originalWrite;
  await store.setReadingPriority('A', 'paper.md', 4);
  assert.equal((await new LibraryStore(filePath).load()).getLibrary('A').overrides['paper.md'].readingPriority, 4);
});

test('加载待读数据逐字段校验，非法星级或其他覆盖不会被合法星级掩盖', async (t) => {
  const filePath = await fixture(t);
  const overrides = [
    ...[null, '5', -1, 6, 2.5, true].map(readingPriority => ({ readingPriority })),
    { readingPriority: 4, tags: null }, { readingPriority: 4, collections: null },
    { readingPriority: 4, collections: ['a//b'] }, {},
  ];
  for (const override of overrides) {
    const content = JSON.stringify({ version: 1, lastRoot: '/A', libraries: { A: { root: '/A', overrides: { 'paper.md': override }, tagColors: {}, customTags: [] } } });
    await fs.writeFile(filePath, content);
    await assert.rejects(new LibraryStore(filePath).load(), /原文件已保留/);
    assert.equal(await fs.readFile(filePath, 'utf8'), content);
  }
});
