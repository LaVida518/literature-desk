const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { LibraryStore, atomicWrite } = require('../lib/store.cjs');
const { scanLibrary, fileVersion } = require('../lib/library.cjs');
const { moveIntoCollection, recoverCollectionMove } = require('../lib/collection-move.cjs');

const accept = async () => true;
const pdf = Buffer.from([37, 80, 68, 70, 0, 255, 13, 10]);
const card = '\ufeff---\r\ntitle: 示例\r\ncollections: [原文归属]\r\n---\r\n# 记录\r\n';
const missing = async file => assert.rejects(fs.lstat(file), { code: 'ENOENT' });

async function fixture(t, inputs = { 'A/p.md': card, 'A/p.pdf': pdf }) {
  const cache = path.resolve(__dirname, '../.cache');
  await fs.mkdir(cache, { recursive: true });
  const dir = await fs.mkdtemp(path.join(cache, 'move-'));
  t.after(async () => {
    assert.equal(path.dirname(await fs.realpath(dir)), await fs.realpath(cache));
    assert.equal((await fs.lstat(dir)).isSymbolicLink(), false);
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  const root = path.join(dir, '库');
  const file = name => path.join(root, name);
  for (const [name, bytes] of Object.entries(inputs)) {
    await fs.mkdir(path.dirname(file(name)), { recursive: true });
    await fs.writeFile(file(name), bytes);
  }
  const state = path.join(dir, 'settings.json');
  const store = new LibraryStore(state);
  const library = await scanLibrary(root, {}, { trackFiles: true });
  assert.equal(Object.keys(library).includes('fileVersions'), false);
  const id = library.libraryId;
  await store.registerLibrary(id, root);
  const scan = async () => scanLibrary(root, (await new LibraryStore(state).load()).getLibrary(id), { trackFiles: true });
  const move = (target, ids, confirm = accept, extra = {}) => moveIntoCollection({
    library, papers: ids ? library.papers.filter(p => ids.includes(p.id)) : library.papers,
    changes: { addCollections: [target], moveFiles: true, ...extra }, store, confirm,
  });
  return { dir, root, file, store, state, library, id, scan, move };
}

test('PDF, note and paired records move as one batch with byte-identical contents and all local overrides', async t => {
  const files = { 'A/p.md': card, 'A/p.pdf': pdf, 'B/Other.PDF': pdf, 'C/独立.md': card, 'x.md': 'keep' };
  const { file, store, state, library, id, move, scan } = await fixture(t, files);
  await store.updatePaper(id, 'A/p.md', ['标记/分组'], '标记/分组');
  await store.setReadingPriority(id, 'A/p.md', 5);
  await store.bulkUpdatePapers(id, library.papers, { addCollections: ['已有'] });
  await store.setTagColor(id, '标记/分组', '#334455');
  await store.saveView(id, 'folder:A', { columns: ['title'], sortField: 'title', sortDirection: 'asc' });
  await store.commit(s => { s.libraries[id].overrides['A/p.md'].extra = 10; });
  const before = store.getLibrary(id);
  const target = '专题/综述';
  const result = await move(' 专题 / 综述 ', ['A/p.md', 'B/Other.PDF', 'C/独立.md'], async request => {
    assert.equal(request.target, file(target));
    assert.deepEqual([request.changed, request.total, request.pdfs, request.notes], [3, 3, 2, 2]);
    await missing(file('专题'));
    return true;
  });
  assert.equal(result.movement.files, 4);
  assert.equal(result.movement.count, 3);
  assert.equal(result.refreshed.papers.length, 4);
  for (const [name, bytes] of Object.entries(files)) {
    if (name === 'x.md') continue;
    await missing(file(name));
    assert.deepEqual(await fs.readFile(file(target + '/' + path.basename(name))), Buffer.from(bytes));
  }
  const reopened = (await new LibraryStore(state).load()).getLibrary(id);
  assert.equal(reopened.pendingCollectionMove, undefined);
  assert.equal(reopened.overrides['A/p.md'], undefined);
  assert.deepEqual(reopened.overrides['专题/综述/p.md'], { ...before.overrides['A/p.md'], collections: ['已有', target] });
  assert.deepEqual(reopened.overrides['x.md'], before.overrides['x.md']);
  assert.deepEqual(reopened.viewConfigs, before.viewConfigs);
  assert.deepEqual(reopened.tagColors, before.tagColors);
  const fresh = await scan();
  assert.deepEqual(result.refreshed.papers, fresh.papers);
  const moved = fresh.papers.find(p => p.id.endsWith('/p.md'));
  assert.equal(moved.pdfPath, '专题/综述/p.pdf');
  assert.equal(moved.groupTag, '标记/分组');
  assert.equal(moved.readingPriority, 5);
  assert.deepEqual(moved.collections, ['原文归属', '已有', target]);
  assert.deepEqual(await fs.readdir(file('A')), []);
});

test('cancel, invalid flags, tags and invalid targets do not create any file or membership', async t => {
  const { file, state, move } = await fixture(t);
  const before = await fs.readFile(state);
  assert.equal(await move('目标', null, async () => false), null);
  for (const extra of [{ moveFiles: 'true' }, { moveFiles: false }, { addTags: ['标签'] }, { addCollections: ['X', 'Y'] }]) {
    await assert.rejects(move('目标', null, accept, extra));
  }
  for (const name of ['', '../outside', 'CON', 'A//B', '.hidden', 'A/..']) await assert.rejects(move(name));
  await missing(file('目标'));
  assert.deepEqual(await fs.readFile(state), before);
  assert.deepEqual(await fs.readFile(file('A/p.pdf')), pdf);
});

test('already in place is a membership-only no-op, even when selected with a second file', async t => {
  const { library, move, scan, store, file } = await fixture(t, { '目标/x.pdf': pdf, 'B/y.md': card });
  const original = library.fileVersions.get('目标/x.pdf');
  const result = await move('目标', null, async info => { assert.equal(info.changed, 1); return true; });
  assert.equal(result.movement.files, 1);
  const fresh = await scan();
  const again = await moveIntoCollection({ library: fresh, papers: fresh.papers, store,
    changes: { moveFiles: true, addCollections: ['目标'] }, confirm: () => assert.fail('no files to move') });
  assert.equal(again.movement.count, 0);
  assert.equal(again.refreshed.fileVersions.get('目标/x.pdf'), original);
  assert.deepEqual((await fs.readdir(file('目标'))).sort(), ['x.pdf', 'y.md']);
});

test('an existing file, duplicate basename or earlier metadata blocks the entire batch before confirmation', async t => {
  const { id, file, move, store } = await fixture(t, { 'A/x.pdf': pdf, 'B/x.pdf': 'other', 'A/p.md': card, 'C/x.pdf': 'keep' });
  const never = () => assert.fail('preflight should stop');
  await assert.rejects(move('C', ['A/p.md', 'A/x.pdf'], never), /同名/);
  await assert.rejects(move('D', ['A/x.pdf', 'B/x.pdf'], never), /重名/);
  await store.setReadingPriority(id, 'D/p.md', 2);
  await assert.rejects(move('D', ['A/p.md'], never), /标记/);
  assert.equal(await fs.readFile(file('C/x.pdf'), 'utf8'), 'keep');
  assert.equal(await fs.readFile(file('B/x.pdf'), 'utf8'), 'other');
  await missing(file('C/p.md'));
  await missing(file('D'));
  assert.equal(store.getLibrary(id).customCollections, undefined);
});

test('a PDF arriving beside a standalone note may not silently merge the records', async t => {
  const { file, move, state } = await fixture(t, { 'A/x.pdf': pdf, 'B/x.md': card });
  const before = await fs.readFile(state);
  await assert.rejects(move('B', ['A/x.pdf']), /配对/);
  await assert.rejects(move('C'), /配对/);
  assert.deepEqual(await fs.readFile(state), before);
  await missing(file('C'));
  await missing(file('B/x.pdf'));
  assert.deepEqual(await fs.readFile(file('A/x.pdf')), pdf);
});

test('cross-directory references retain their relative layout and shared PDFs require all owners', async t => {
  const note = '---\npdf: "../附件/full.pdf"\n---\n# 原样';
  const { file, move, scan, id, store } = await fixture(t, {
    'A/笔记/一.md': note, 'A/笔记/二.md': note, 'A/附件/full.pdf': pdf,
    'B/别名.md': '---\npdf: "paper.pdf"\n---\n', 'B/paper.pdf': pdf,
  });
  await assert.rejects(move('目录', ['A/笔记/一.md']), /共用/);
  await missing(file('目录'));
  const result = await move('目录');
  assert.equal(result.movement.files, 5);
  assert.deepEqual((await scan()).papers, result.refreshed.papers);
  assert.equal(await fs.readFile(file('目录/笔记/一.md'), 'utf8'), note);
  assert.deepEqual(await fs.readFile(file('目录/附件/full.pdf')), pdf);
  assert.equal(result.refreshed.papers.filter(p => p.pdfPath === '目录/附件/full.pdf').length, 2);
  assert.equal(result.refreshed.papers.find(p => p.id === '目录/别名.md').pdfPath, '目录/paper.pdf');
  assert.deepEqual(store.getLibrary(id).customCollections, ['目录']);
});

test('replacement after selection or collision during confirmation cannot overwrite either file', async t => {
  const { file, move } = await fixture(t);
  await assert.rejects(move('目标', null, async () => {
    await fs.mkdir(file('目标'));
    await fs.writeFile(file('目标/p.md'), 'new owner');
    return true;
  }), /同名/);
  assert.equal(await fs.readFile(file('目标/p.md'), 'utf8'), 'new owner');
  await missing(file('目标/p.pdf'));
  await assert.rejects(move('其他', null, async () => {
    await fs.writeFile(file('A/p.md'), 'edited reading card');
    return true;
  }), /变化/);
  assert.equal(await fs.readFile(file('A/p.md'), 'utf8'), 'edited reading card');
  await assert.rejects(move('其他'), /变化/);
  await missing(file('其他'));
});

test('junctions cannot redirect source or destination, even when inserted during confirmation', async t => {
  const { dir, file, move } = await fixture(t);
  const external = path.join(dir, 'outside');
  await fs.mkdir(external);
  const link = async name => fs.symlink(external, file(name), process.platform === 'win32' ? 'junction' : 'dir');
  await link('dest');
  try { await assert.rejects(move('dest/sub'), /联接|链接/); }
  finally { await fs.unlink(file('dest')); }
  await assert.rejects(move('dest', null, async () => { await link('dest'); return true; }), /联接|链接/);
  await fs.unlink(file('dest'));
  await fs.rename(file('A'), file('original'));
  await link('A');
  try { await assert.rejects(move('dest'), /联接|链接/); }
  finally { await fs.unlink(file('A')); }
  assert.deepEqual(await fs.readdir(external), []);
  assert.deepEqual(await fs.readFile(file('original/p.pdf')), pdf);
});

test('a late lock on one source restores earlier names and preserves the exact old settings', async t => {
  const { file, move, state } = await fixture(t);
  const before = await fs.readFile(state);
  const unlink = fs.unlink;
  t.mock.method(fs, 'unlink', async name => {
    if (name === file('A/p.md')) throw Object.assign(new Error('locked'), { code: 'EBUSY' });
    return unlink(name);
  });
  await assert.rejects(move('目标/子目录'), /占用/);
  assert.deepEqual(await fs.readFile(file('A/p.pdf')), pdf);
  assert.equal(await fs.readFile(file('A/p.md'), 'utf8'), card);
  await missing(file('目标'));
  assert.deepEqual(await fs.readFile(state), before);
});

test('a final settings-write failure rolls back every file, including its original file identity', async t => {
  const { file, library, store, state, move } = await fixture(t);
  const before = await fs.readFile(state);
  let writes = 0;
  store.write = async (target, value) => {
    if (++writes === 2) throw new Error('test final write');
    return atomicWrite(target, value);
  };
  await assert.rejects(move('创建/回退'), /test final write/);
  assert.equal(writes, 3);
  assert.deepEqual(await fs.readFile(state), before);
  for (const [name, version] of library.fileVersions) {
    assert.equal(fileVersion(await fs.lstat(file(name), { bigint: true })), version);
  }
  await missing(file('创建'));
});

test('interruption recovery handles staged, detached and unstarted files without overwriting a new occupant', async t => {
  const { root, id, library, file, store, state } = await fixture(t, { 'A/p.md': card, 'A/p.pdf': pdf, 'A/x.pdf': 'x' });
  const entries = [...library.fileVersions].map(([from, version]) => ({ from, to: 'B/' + path.basename(from), version }));
  await fs.mkdir(file('B'));
  await store.beginCollectionMove(id, { token: 'test', folder: 'B', entries });
  await fs.link(file('A/p.md'), file('B/p.md'));
  await fs.link(file('A/p.pdf'), file('B/p.pdf'));
  await fs.unlink(file('A/p.pdf'));
  await fs.writeFile(file('B/x.pdf'), 'unrelated');
  const reopened = await new LibraryStore(state).load();
  await assert.rejects(recoverCollectionMove(root, reopened, async () => false), /取消恢复/);
  await missing(file('A/p.pdf'));
  await recoverCollectionMove(root, reopened, accept);
  assert.deepEqual(await fs.readFile(file('A/p.pdf')), pdf);
  assert.equal(await fs.readFile(file('A/p.md'), 'utf8'), card);
  assert.equal(await fs.readFile(file('B/x.pdf'), 'utf8'), 'unrelated');
  await missing(file('B/p.md'));
  await missing(file('B/p.pdf'));
  assert.equal((await new LibraryStore(state).load()).getLibrary(id).pendingCollectionMove, undefined);
});

test('a failed rollback never replaces a different original and leaves the recovery record intact', async t => {
  const { root, id, library, file, store, move } = await fixture(t, { 'A/x.pdf': pdf });
  const write = store.write;
  let call = 0;
  store.write = async (...args) => {
    if (++call === 2) {
      await fs.writeFile(file('A/x.pdf'), 'new owner', { flag: 'wx' });
      throw new Error('failure');
    }
    return write(...args);
  };
  await assert.rejects(move('B'), /未能完整恢复/);
  assert.equal(await fs.readFile(file('A/x.pdf'), 'utf8'), 'new owner');
  assert.deepEqual(await fs.readFile(file('B/x.pdf')), pdf);
  assert.ok(store.getLibrary(id).pendingCollectionMove);
  await assert.rejects(recoverCollectionMove(root, store, accept), /未能完整恢复/);
  await fs.rename(file('A/x.pdf'), file('A/other.pdf'));
  await recoverCollectionMove(root, store, accept);
  assert.equal(await fs.readFile(file('A/other.pdf'), 'utf8'), 'new owner');
  assert.equal(fileVersion(await fs.lstat(file('A/x.pdf'), { bigint: true })), library.fileVersions.get('A/x.pdf'));
  await missing(file('B/x.pdf'));
});

test('a concurrent in-place edit aborts a move but keeps the new bytes at the original path', async t => {
  const { file, move, id, store } = await fixture(t);
  const link = fs.link;
  t.mock.method(fs, 'link', async (src, dest) => {
    await link(src, dest);
    if (src === file('A/p.md')) await fs.appendFile(src, 'addendum');
  });
  await assert.rejects(move('B'), /变化/);
  assert.equal(await fs.readFile(file('A/p.md'), 'utf8'), card + 'addendum');
  assert.deepEqual(await fs.readFile(file('A/p.pdf')), pdf);
  assert.equal(store.getLibrary(id).pendingCollectionMove, undefined);
  await missing(file('B'));
});

test('a volume without hard-link support cannot trigger destructive copying', async t => {
  const { file, move, state } = await fixture(t);
  const original = await fs.readFile(state);
  t.mock.method(fs, 'link', async () => { throw Object.assign(new Error('unsupported'), { code: 'EXDEV' }); });
  await assert.rejects(move('B'), /硬链接/);
  await missing(file('B'));
  assert.deepEqual(await fs.readFile(state), original);
  assert.equal(await fs.readFile(file('A/p.md'), 'utf8'), card);
  assert.deepEqual(await fs.readFile(file('A/p.pdf')), pdf);
});

test('unsafe recovery records cannot move other files or cross a library boundary', async t => {
  const { id, library, store, root, file } = await fixture(t);
  for (const to of ['../B/p.md', 'B/../p.md', 'C/p.md', 'B/q.md', 'B/p.pdf']) {
    const token = 'invalid';
    await store.beginCollectionMove(id, { token, folder: 'B', entries: [{ from: 'A/p.md', to, version: library.fileVersions.get('A/p.md') }] });
    await assert.rejects(recoverCollectionMove(root, store, () => assert.fail('invalid records must not prompt')), /路径|变化/);
    await store.cancelCollectionMove(id, token);
  }
  assert.equal(await fs.readFile(file('A/p.md'), 'utf8'), card);
});
