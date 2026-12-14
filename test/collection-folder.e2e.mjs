import { _electron as electron } from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const cache = path.join(root, '.cache');
await fs.mkdir(cache, { recursive: true });
const work = await fs.mkdtemp(path.join(cache, 'folder-ui-'));
const profile = path.join(work, 'profile');
const library = path.join(work, '示例文献库');
const other = path.join(work, 'another');
const state = path.join(profile, 'library-tags.json');
const card = '---\ntitle: 示例一\n---\n# 阅读卡\n';
const env = { ...process.env, LITERATURE_DESK_PROFILE: profile, LITERATURE_DESK_TEST: '1', TEMP: work, TMP: work };
delete env.ELECTRON_RUN_AS_NODE;
const packaged = process.env.LITERATURE_DESK_EXE;
const executablePath = packaged || createRequire(import.meta.url)('electron');
const errors = [];
let app;

async function launch() {
  app = await electron.launch({ executablePath, args: packaged ? [] : [root], env, timeout: 30000 });
  const page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  page.on('pageerror', error => errors.push(error.message));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1000, 680));
  await page.waitForFunction(() => window.libraryDesk && document.querySelector('.knowledge-dialog'));
  assert.equal((await page.evaluate(() => window.libraryDesk.getState())).dataDirectory, profile);
  return page;
}

async function choose(page, directory) {
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
  }, directory);
  await page.click('#open-library');
  await page.waitForFunction(dir => document.querySelector('#library-name').title === dir && !document.querySelector('.app-shell').inert, directory);
}

async function submit(page) {
  await page.click('#save-batch');
  await page.locator('#batch-dialog').waitFor({ state: 'hidden' });
}

try {
  await fs.mkdir(library);
  await fs.mkdir(other);
  await fs.writeFile(path.join(library, 'one.md'), card);
  await fs.writeFile(path.join(library, 'two.pdf'), 'PDF');
  let page = await launch();
  await choose(page, library);
  const id = Object.keys(JSON.parse(await fs.readFile(state, 'utf8')).libraries)[0];
  const sync = page.getByRole('checkbox', { name: '同步创建实体文件夹' });
  await page.click('#new-collection');
  assert.equal(await sync.isChecked(), false);
  await page.fill('#batch-value', '专题/综述');
  await submit(page);
  assert.deepEqual((await fs.readdir(library)).sort(), ['one.md', 'two.pdf']);

  await page.click('#new-collection');
  await sync.check();
  await page.fill('#batch-value', '专题/CON.txt');
  assert.equal(await page.isDisabled('#save-batch'), true);
  assert.equal(await page.isVisible('#folder-preview'), false);
  await page.fill('#batch-value', '专题 / 综述');
  assert.equal(await page.textContent('#folder-path'), path.join(library, '专题', '综述'));
  await page.keyboard.press('Escape');
  await assert.rejects(fs.stat(path.join(library, '专题')), { code: 'ENOENT' });
  await page.click('#new-collection');
  assert.equal(await sync.isChecked(), false);
  await page.fill('#batch-value', '专题 / 综述');
  await sync.check();
  await submit(page);
  assert.match(await page.textContent('#toast'), /已创建实体文件夹/);
  assert.deepEqual(await fs.readdir(path.join(library, '专题', '综述')), []);
  await page.click('#folders-mode');
  assert.equal(await page.textContent('[data-folder="专题/综述"] .folder-count'), '0');
  await page.click('#collections-mode');
  await page.click('#new-collection');
  await page.fill('#batch-value', '专题/综述');
  await sync.check();
  await submit(page);
  assert.match(await page.textContent('#toast'), /已有文件夹/);
  assert.equal(await page.locator('[data-folder="专题/综述"]').count(), 1);

  const before = await fs.readFile(state, 'utf8');
  await page.click('#new-collection');
  await page.fill('#batch-value', 'two.pdf/子级');
  await sync.check();
  await page.click('#save-batch');
  await page.locator('#batch-error').waitFor();
  assert.match(await page.textContent('#batch-error'), /同名文件/);
  assert.equal(await page.inputValue('#batch-value'), 'two.pdf/子级');
  assert.equal(await fs.readFile(state, 'utf8'), before);
  await sync.uncheck();
  await submit(page);
  assert.equal(await fs.readFile(path.join(library, 'two.pdf'), 'utf8'), 'PDF');

  await page.check('.paper-select-all');
  await page.click('#batch-tag');
  assert.equal(await page.isVisible('#folder-option'), false);
  await page.click('#cancel-batch');
  await page.click('#batch-collection');
  assert.equal(await sync.isChecked(), false);
  await page.fill('#batch-value', '批量/归类');
  await sync.check();
  await submit(page);
  assert.equal(await page.textContent('[data-folder="批量/归类"] .folder-count'), '2');
  assert.deepEqual(await fs.readdir(path.join(library, '批量', '归类')), []);
  assert.equal(await fs.readFile(path.join(library, 'one.md'), 'utf8'), card);
  await page.click('#folders-mode');
  assert.equal(await page.textContent('[data-folder="批量/归类"] .folder-count'), '0');
  await page.click('#refresh');
  await page.waitForFunction(() => document.getElementById('toast').textContent === '文献库已刷新');
  assert.equal(await page.textContent('[data-folder="专题/综述"] .folder-count'), '0');
  await app.close();
  app = null;
  page = await launch();
  await page.locator('[data-folder="专题/综述"]').waitFor();
  await page.click('#folders-mode');
  await page.locator('[data-folder="专题/综述"]').waitFor();
  await fs.rmdir(path.join(library, '专题', '综述'));
  await page.click('#refresh');
  await page.locator('[data-folder="专题/综述"]').waitFor({ state: 'detached' });
  await page.click('#collections-mode');
  await page.locator('[data-folder="专题/综述"]').waitFor();
  await assert.rejects(fs.stat(path.join(library, '专题', '综述')), { code: 'ENOENT' });

  // Bypass the dialog to verify that the main process rechecks the request.
  await assert.rejects(page.evaluate(libraryId => window.libraryDesk.createCollection({
    libraryId, collection: '../outside', createFolder: true,
  }), id), /层级/);
  await assert.rejects(page.evaluate(libraryId => window.libraryDesk.bulkUpdatePapers({
    libraryId, ids: ['one.md', 'missing.md'], addCollections: ['不应创建'], createFolder: true,
  }), id), /不在当前/);
  await choose(page, other);
  await assert.rejects(page.evaluate(libraryId => window.libraryDesk.createCollection({
    libraryId, collection: '不应创建', createFolder: true,
  }), id), /已切换/);
  assert.deepEqual(await fs.readdir(other), []);
  await assert.rejects(fs.stat(path.join(library, '不应创建')), { code: 'ENOENT' });
  await assert.rejects(fs.stat(path.join(work, 'outside')), { code: 'ENOENT' });
  assert.deepEqual(errors, []);
  console.log('Folder checks passed. Opt-in, preview, cancel, creation, reuse, conflicts, membership, refresh, restart and isolation.');
} finally {
  if (app) await app.close();
  assert.equal(path.dirname(await fs.realpath(work)), await fs.realpath(cache));
  assert.equal((await fs.lstat(work)).isSymbolicLink(), false);
  await fs.rm(work, { recursive: true, force: true, maxRetries: 3 });
}
