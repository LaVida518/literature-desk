const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { scanLibrary, normalizeCollection } = require('../lib/library.cjs');
const { LibraryStore } = require('../lib/store.cjs');
const { folderForCollection } = require('../lib/collection-name.js');
const { saveWithFolder } = require('../lib/collection-folder.cjs');

async function fixture(t) {
  const cache = path.resolve(__dirname, '../.cache');
  await fs.mkdir(cache, { recursive: true });
  const work = await fs.mkdtemp(path.join(cache, 'folders-'));
  t.after(async () => {
    assert.equal(path.dirname(await fs.realpath(work)), await fs.realpath(cache));
    assert.equal((await fs.lstat(work)).isSymbolicLink(), false);
    await fs.rm(work, { recursive: true, force: true });
  });
  const root = path.join(work, 'library');
  await fs.mkdir(root);
  const file = path.join(work, 'state.json');
  const store = new LibraryStore(file);
  await store.registerLibrary('one', root);
  const create = (name, enabled) => saveWithFolder(root, enabled, [name], () => store.createCollection('one', name));
  return { work, root, file, store, create };
}

test('only an explicit boolean true can create folders, and virtual labels keep their old rules', async t => {
  const { root, create, store } = await fixture(t);
  await create('虚拟/分类');
  await create('项目:草稿', false);
  await create('CON', false);
  for (const flag of [null, 1, 'true', [], {}]) await assert.rejects(create('不应创建', flag));
  assert.deepEqual(await fs.readdir(root), []);
  assert.deepEqual(store.getLibrary('one').customCollections, ['虚拟/分类', '项目:草稿', 'CON']);
});

test('folder names match normalized classification paths and validate every segment before writing', async t => {
  const { root, create, file } = await fixture(t);
  const before = await fs.readFile(file, 'utf8');
  assert.equal(folderForCollection('  专题 A / 第 1 期  '), normalizeCollection('专题 A/第 1 期'));
  assert.equal(folderForCollection('COM10/Content/NUL-test'), 'COM10/Content/NUL-test');
  for (const bad of [null, [], '', '  ', 'a//b', '/abs', 'a/', '../outside', 'a/.', 'a/ .. /b',
    'a\\b', 'X:/test', 'a/.hidden/x', 'a/尾点.', 'a/<', 'a/>', 'a/"', 'a/|', 'a/?', 'a/*', 'a/\n',
    'a/name:stream', 'a/NuL.txt', 'a/CON', 'a/PRN ', 'a/AUX.log', 'a/COM1', 'a/LPT¹', 'a/CONOUT$', 'x'.repeat(241)]) {
    await assert.rejects(create(bad, true));
  }
  for (const names of [[], ['A', 'B'], 'A', undefined]) {
    await assert.rejects(saveWithFolder(root, true, names, () => assert.fail('unexpected save')));
  }
  assert.deepEqual(await fs.readdir(root), []);
  assert.equal(await fs.readFile(file, 'utf8'), before);
});

test('empty directories are visible after rescan and old virtual classifications can get folders later', async t => {
  const { root, create, file } = await fixture(t);
  await fs.mkdir(path.join(root, '.hidden'));
  await create('项目/综述', false);
  assert.deepEqual((await scanLibrary(root)).folders, []);
  const result = await create(' 项目 / 综述 ', true);
  assert.deepEqual(result.syncedFolder, { path: '项目/综述', created: true });
  const target = path.join(root, '项目', '综述');
  assert.deepEqual(await fs.readdir(target), []);
  const library = (await new LibraryStore(file).load()).getLibrary('one');
  assert.deepEqual(library.customCollections, ['项目/综述']);
  const scan = await scanLibrary(root, library);
  assert.deepEqual(scan.folders, ['项目', '项目/综述']);
  assert.equal(scan.papers.length, 0);
  await fs.rmdir(target);
  assert.deepEqual((await scanLibrary(root, library)).folders, ['项目']);
  await assert.rejects(fs.stat(target), { code: 'ENOENT' });
});

test('existing directories and their contents are reused, never moved or replaced', async t => {
  const { root, create, store } = await fixture(t);
  const dir = path.join(root, '已有');
  await fs.mkdir(dir);
  await fs.writeFile(path.join(dir, 'paper.pdf'), 'original');
  for (let i = 0; i < 2; i++) {
    assert.deepEqual((await create('已有', true)).syncedFolder, { path: '已有', created: false });
  }
  await assert.rejects(create('已有/paper.pdf', true), /同名文件/);
  await assert.rejects(create('已有/paper.pdf/子级', true), /同名文件/);
  assert.deepEqual(store.getLibrary('one').customCollections, ['已有']);
  assert.equal(await fs.readFile(path.join(dir, 'paper.pdf'), 'utf8'), 'original');
  assert.deepEqual(await fs.readdir(dir), ['paper.pdf']);
});

test('a directory link cannot be used as the target, an ancestor, or a relocated library root', async t => {
  const { work, root, create, file } = await fixture(t);
  const outside = path.join(work, 'outside');
  const link = path.join(root, 'redirect');
  await fs.mkdir(outside);
  const before = await fs.readFile(file, 'utf8');
  await fs.symlink(outside, link, process.platform === 'win32' ? 'junction' : 'dir');
  try {
    await assert.rejects(create('redirect', true), /链接|联接/);
    await assert.rejects(create('redirect/child', true), /链接|联接/);
    await assert.rejects(saveWithFolder(link, true, ['child'], () => assert.fail()), /链接|联接/);
    assert.deepEqual((await scanLibrary(root)).folders, []);
    assert.deepEqual(await fs.readdir(outside), []);
    assert.equal(await fs.readFile(file, 'utf8'), before);
  } finally { await fs.unlink(link); }
});

test('permission failure while creating a child rolls back new parents and skips the save', async t => {
  const { root, create, file } = await fixture(t);
  const before = await fs.readFile(file, 'utf8');
  const mkdir = fs.mkdir;
  t.mock.method(fs, 'mkdir', async (dir, ...args) => {
    if (path.basename(dir) === 'blocked') throw Object.assign(new Error('no write access'), { code: 'EACCES' });
    return mkdir(dir, ...args);
  });
  await assert.rejects(create('parent/blocked', true), /权限/);
  assert.deepEqual(await fs.readdir(root), []);
  assert.equal(await fs.readFile(file, 'utf8'), before);
});

test('a failed store write removes only newly created empty directories', async t => {
  const { root, create, store, file } = await fixture(t);
  await fs.mkdir(path.join(root, 'parent'));
  const before = await fs.readFile(file, 'utf8');
  store.write = async () => { throw new Error('test failure'); };
  await assert.rejects(create('parent/child/leaf', true), /分类保存失败/);
  assert.deepEqual(await fs.readdir(path.join(root, 'parent')), []);
  assert.equal(await fs.readFile(file, 'utf8'), before);
  assert.equal(store.getLibrary('one').customCollections, undefined);
  store.write = async () => {
    await fs.writeFile(path.join(root, 'parent', 'child', 'note.md'), 'keep');
    throw new Error('test failure');
  };
  await assert.rejects(create('parent/child', true), /无法清理/);
  assert.equal(await fs.readFile(path.join(root, 'parent', 'child', 'note.md'), 'utf8'), 'keep');
});
