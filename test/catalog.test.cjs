const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { scanLibrary } = require('../lib/library.cjs');
const { OUTPUT_NAME, renderCatalog, isManagedCatalog, writeCatalog } = require('../lib/catalog.cjs');

const cacheDirectory = path.resolve(__dirname, '..', '.cache');
async function fixture(t) {
  await fs.mkdir(cacheDirectory, { recursive: true });
  const root = await fs.mkdtemp(path.join(cacheDirectory, 'catalog-test-'));
  t.after(async () => {
    const real = await fs.realpath(root);
    assert.equal(path.dirname(real), await fs.realpath(cacheDirectory));
    assert.equal((await fs.lstat(root)).isSymbolicLink(), false);
    await fs.rm(root, { recursive: true, force: true });
  });
  await fs.writeFile(path.join(root, '论文.md'), '---\ntitle: 首篇文献\nyear: 2024\ntags: [原标签]\n入库日期: 2024-01-01\n---\n# 阅读卡\n');
  await fs.writeFile(path.join(root, '论文.pdf'), '%PDF-test');
  return root;
}

test('生成托管目录；内容未变时保留生成时间和文件修改时间；不将目录当作文献', async t => {
  const root = await fixture(t);
  assert.equal(await isManagedCatalog(root), false);
  const library = await scanLibrary(root);
  library.name = '测试文献库';
  const first = await writeCatalog(library);
  assert.equal(first.state, 'updated');
  assert.equal(first.path, path.join(root, OUTPUT_NAME));
  assert.match(first.generatedAt, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  assert.equal(await isManagedCatalog(root), true);
  const html = await fs.readFile(first.path, 'utf8');
  assert.match(html, /测试文献库 · 本地总目录/);
  assert.match(html, /<meta name="literature-desk-catalog-signature" content="[a-f0-9]{64}">/);
  assert.match(html, /文献台打开此库时自动更新/);
  const oldTime = new Date('2020-01-01T00:00:00Z');
  await fs.utimes(first.path, oldTime, oldTime);
  const before = await fs.stat(first.path);
  const again = await writeCatalog({ ...library, scannedAt: 'changed-scan-time' });
  assert.deepEqual(again, { ...first, state: 'current' });
  assert.equal((await fs.stat(first.path)).mtimeMs, before.mtimeMs);
  assert.equal(await fs.readFile(first.path, 'utf8'), html);
  assert.equal((await scanLibrary(root)).papers.length, 1);
  assert.deepEqual((await fs.readdir(root)).sort(), [OUTPUT_NAME, '论文.md', '论文.pdf'].sort());
});

test('新增文献和有效标签变化都会更新目录', async t => {
  const root = await fixture(t);
  await writeCatalog(await scanLibrary(root));
  await fs.writeFile(path.join(root, '新增.pdf'), '%PDF-new');
  const next = await scanLibrary(root, { overrides: { '论文.md': { tags: ['新标签'] } } });
  assert.equal((await writeCatalog(next)).state, 'updated');
  let html = await fs.readFile(path.join(root, OUTPUT_NAME), 'utf8');
  assert.match(html, /2 条记录/);
  assert.match(html, /新标签/);
  assert.doesNotMatch(html, /原标签/);
  const changed = await scanLibrary(root, { overrides: { '论文.md': { tags: ['再次更新'] } } });
  assert.equal((await writeCatalog(changed)).state, 'updated');
  html = await fs.readFile(path.join(root, OUTPUT_NAME), 'utf8');
  assert.match(html, /再次更新/);
  assert.doesNotMatch(html, /新标签/);
});

test('扫描警告或重复记录阻止覆盖，原目录及原始文献保持不变', async t => {
  const root = await fixture(t);
  const library = await scanLibrary(root);
  await writeCatalog(library);
  const files = [OUTPUT_NAME, '论文.md', '论文.pdf'];
  const before = await Promise.all(files.map(file => fs.readFile(path.join(root, file))));
  await assert.rejects(writeCatalog({ ...library, warnings: ['阅读卡尚未写完'] }), /扫描存在问题/);
  await assert.rejects(writeCatalog({ ...library, papers: [...library.papers, ...library.papers] }), /记录标识重复/);
  for (const [index, file] of files.entries()) assert.deepEqual(await fs.readFile(path.join(root, file)), before[index]);
  assert.deepEqual((await fs.readdir(root)).sort(), files.sort());
});

test('目录转义元数据并编码含空格、井号、百分号及中文的相对文件链接', async t => {
  const root = await fixture(t);
  const library = await scanLibrary(root);
  const relative = '分组 #100%/中文 A&B.pdf';
  const title = '<script>alert("unsafe")</script> & 标题';
  const paper = { ...library.papers[0], id: relative, title, pdfPath: relative, notePath: null, folder: '分组 #100%', authors: ['A < B'], tags: ['" onclick="unsafe'], collections: ['<分类>'] };
  const html = renderCatalog({ ...library, name: '<库名>', papers: [paper] }, '2024-01-01 12:00');
  assert.match(html, /&lt;库名&gt; · 本地总目录/);
  assert.match(html, /&lt;script&gt;alert\(&quot;unsafe&quot;\)&lt;\/script&gt; &amp; 标题/);
  assert.match(html, /A &lt; B/);
  assert.match(html, /&quot; onclick=&quot;unsafe/);
  assert.match(html, /&lt;分类&gt;/);
  assert.doesNotMatch(html, /<script>alert/);
  const expected = './' + relative.split('/').map(encodeURIComponent).join('/');
  assert.ok(html.includes(`href="${expected}"`));
  assert.equal(decodeURIComponent(expected.slice(2)), relative);
});

test('自动启用只认可托管标记，输出为目录时拒绝写入', async t => {
  const root = await fixture(t);
  const output = path.join(root, OUTPUT_NAME);
  await fs.writeFile(output, '<html>用户自己的目录</html>');
  assert.equal(await isManagedCatalog(root), false);
  await assert.rejects(writeCatalog(await scanLibrary(root)), /已保留原文件/);
  assert.equal(await fs.readFile(output, 'utf8'), '<html>用户自己的目录</html>');
  await fs.unlink(output);
  await fs.mkdir(output);
  assert.equal(await isManagedCatalog(root), false);
  await assert.rejects(writeCatalog(await scanLibrary(root)), /普通文件/);
  assert.equal((await fs.stat(output)).isDirectory(), true);
});

test('输出符号链接被拒绝且不改变链接目标', async t => {
  const root = await fixture(t);
  const output = path.join(root, OUTPUT_NAME);
  const target = path.join(root, '.target.html');
  const original = '<meta name="literature-desk-catalog" content="2">original';
  await fs.writeFile(target, original);
  try { await fs.symlink(target, output, 'file'); } catch (error) {
    if (!['EPERM', 'EACCES', 'ENOTSUP'].includes(error.code)) throw error;
    t.diagnostic('系统限制创建文件符号链接，通过替代 lstat 返回值验证写入保护。');
    const lstat = fs.lstat;
    t.mock.method(fs, 'lstat', async (file, ...options) => file === output ? { isFile: () => false, isSymbolicLink: () => true } : lstat(file, ...options));
  }
  assert.equal(await isManagedCatalog(root), false);
  await assert.rejects(writeCatalog(await scanLibrary(root)), /普通文件/);
  assert.equal(await fs.readFile(target, 'utf8'), original);
  assert.equal((await fs.lstat(output)).isSymbolicLink(), true);
});

test('输出目录链接被拒绝；托管检测的其他读写错误向上传递', async t => {
  const root = await fixture(t);
  const output = path.join(root, OUTPUT_NAME);
  const target = path.join(root, '.linked-target');
  await fs.mkdir(target);
  await fs.symlink(target, output, process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(await isManagedCatalog(root), false);
  await assert.rejects(writeCatalog(await scanLibrary(root)), /普通文件/);
  assert.deepEqual(await fs.readdir(target), []);
  const originalLstat = fs.lstat;
  const mock = t.mock.method(fs, 'lstat', async (...args) => {
    if (args[0] === output) throw Object.assign(new Error('模拟拒绝读取'), { code: 'EACCES' });
    return originalLstat(...args);
  });
  await assert.rejects(isManagedCatalog(root), /模拟拒绝读取/);
  mock.mock.restore();
});

test('原子替换失败时保留旧输出并清除本次临时文件', async t => {
  const root = await fixture(t);
  const library = await scanLibrary(root);
  const { path: output } = await writeCatalog(library);
  const original = await fs.readFile(output, 'utf8');
  const beforeFiles = await fs.readdir(root);
  library.papers[0].title = '需要更新';
  t.mock.method(fs, 'rename', async () => { throw Object.assign(new Error('模拟文件占用'), { code: 'EBUSY' }); });
  await assert.rejects(writeCatalog(library), /模拟文件占用/);
  assert.equal(await fs.readFile(output, 'utf8'), original);
  assert.deepEqual(await fs.readdir(root), beforeFiles);
});

test('写入前或发布前取消时保留旧目录，清除本次临时文件', async t => {
  const root = await fixture(t);
  const library = await scanLibrary(root);
  const { path: output } = await writeCatalog(library);
  const original = await fs.readFile(output, 'utf8');
  const beforeFiles = await fs.readdir(root);
  library.papers[0].title = '不会发布的新题名';
  assert.deepEqual(await writeCatalog(library, { shouldWrite: () => false }), { state: 'cancelled', path: output });
  let checks = 0;
  assert.deepEqual(await writeCatalog(library, { shouldWrite: () => ++checks === 1 }), { state: 'cancelled', path: output });
  assert.equal(checks, 2);
  assert.equal(await fs.readFile(output, 'utf8'), original);
  assert.deepEqual(await fs.readdir(root), beforeFiles);
});
