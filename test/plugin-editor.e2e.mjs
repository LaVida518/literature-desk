import { _electron as electron } from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const cache = path.join(root, '.cache');
await fs.mkdir(cache, { recursive: true });
const work = await fs.mkdtemp(path.join(cache, 'plugins-ui-'));
const profile = path.join(work, 'profile');
const json = path.join(profile, 'plugins', 'custom-1.json');
const library = path.join(work, 'library');
const env = { ...process.env, LITERATURE_DESK_PROFILE: profile, LITERATURE_DESK_TEST: '1', TEMP: work, TMP: work };
delete env.ELECTRON_RUN_AS_NODE;
const packaged = process.env.LITERATURE_DESK_EXE;
const executablePath = packaged || createRequire(import.meta.url)('electron');
const errors = [];
let app, page;

async function launch() {
  app = await electron.launch({ executablePath, args: packaged ? [] : [root], env, timeout: 30000 });
  page = await app.firstWindow();
  page.setDefaultTimeout(12000);
  page.on('pageerror', error => errors.push(error.message));
  await app.evaluate(({ BrowserWindow, dialog }, dir) => {
    const browser = BrowserWindow.getAllWindows()[0];
    browser.webContents.setBackgroundThrottling(false);
    browser.setContentSize(1000, 620);
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
  }, library);
  await page.waitForFunction(() => window.libraryDesk && document.querySelector('.knowledge-dialog'));
  assert.equal((await page.evaluate(() => window.libraryDesk.getState())).dataDirectory, profile);
}
const menu = id => app.evaluate(({ Menu }, id) => {
  const item = Menu.getApplicationMenu().getMenuItemById(id);
  if (!item) throw new Error('Missing menu item ' + id);
  item.click();
}, id);
const open = async () => {
  await menu('edit-plugins');
  await page.locator('#plugin-editor').waitFor();
};
const save = async () => {
  await page.click('#save-plugin');
  await page.locator('#plugin-editor').waitFor({ state: 'hidden' });
};
const count = n => page.waitForFunction(n => document.getElementById('paper-count').textContent === n + ' 篇', n);
try {
  await fs.mkdir(library);
  const card = '---\ntitle: 示例一\ntags: [综述]\n研究方法: 调查\n样本量: 12\n---\n# 笔记';
  await fs.writeFile(path.join(library, 'one.md'), card);
  await fs.writeFile(path.join(library, 'two.pdf'), 'PDF-2');
  await launch();
  await page.click('#open-library');
  await count(2);
  await open();
  assert.equal(await page.inputValue('#plugin-id'), 'custom-1');
  await page.fill('#plugin-name', '综述整理');
  const filter = page.locator('#plugin-filters .plugin-row').first();
  await filter.getByLabel('菜单项名称').fill('含综述标签');
  await filter.getByLabel('筛选字段').selectOption('tags');
  await filter.getByLabel('条件').selectOption('contains');
  await filter.locator('input:visible').nth(1).fill('综述');
  assert.equal(await filter.locator('.plugin-preview').textContent(), '匹配 1 篇');
  await page.click('#add-plugin-group');
  await page.getByLabel('列组名称').fill('方法比较');
  await page.locator('#plugin-groups').getByLabel('阅读卡属性名').fill('研究方法，样本量');
  assert.ok((await page.textContent('#plugin-field-list')).includes('研究方法'));
  const fits = await page.locator('#plugin-editor').evaluate(d => d.scrollWidth === d.clientWidth &&
    d.querySelector('.plugin-body').scrollWidth === d.querySelector('.plugin-body').clientWidth &&
    document.getElementById('save-plugin').getBoundingClientRect().bottom <= innerHeight);
  assert.equal(fits, true);
  await page.selectOption('#plugin-source', 'quality');
  assert.equal(await page.isEditable('#plugin-id'), false);
  await page.selectOption('#plugin-source', '');
  assert.equal(await page.inputValue('#plugin-name'), '综述整理');
  await save();
  const first = JSON.parse(await fs.readFile(json, 'utf8'));
  assert.deepEqual(first.filters[0], { id: 'rule-1', label: '含综述标签', field: 'tags', op: 'contains', value: '综述' });
  assert.deepEqual(first.comparisons[0].fields, ['研究方法', '样本量']);
  await menu('filter:custom-1:rule-1');
  await count(1);
  assert.match(await page.textContent('#list-panel'), /示例一/);
  await page.click('#comparison-tab');
  await page.selectOption('.comparison-toolbar select', 'custom-1:方法比较');
  assert.match(await page.textContent('.comparison-table'), /调查/);
  await open();
  await page.selectOption('#plugin-source', 'custom-1');
  await page.fill('#plugin-name', '资料补全');
  await filter.getByLabel('菜单项名称').fill('无阅读卡');
  await filter.getByLabel('筛选字段').selectOption('hasNote');
  await filter.locator('select:visible').last().selectOption('false');
  await page.click('#add-plugin-filter');
  const custom = page.locator('#plugin-filters .plugin-row').last();
  await custom.getByLabel('菜单项名称').fill('按样本量');
  await custom.getByLabel('筛选字段').selectOption('custom');
  await custom.getByLabel('条件').selectOption('equals');
  await custom.getByLabel('阅读卡属性名').fill('样本量');
  await custom.getByLabel('数值类型').selectOption('number');
  await custom.locator('input:visible').nth(1).fill('12');
  assert.equal(await custom.locator('.plugin-preview').textContent(), '匹配 1 篇');
  await save();
  assert.match(await page.textContent('.comparison-table'), /two/);
  const changed = JSON.parse(await fs.readFile(json, 'utf8'));
  assert.equal(changed.filters[0].value, false);
  assert.equal(changed.filters[1].value, 12);
  await menu('filter:custom-1:rule-2');
  await page.waitForFunction(() => document.querySelector('.comparison-table').textContent.includes('调查'));
  await open();
  await page.selectOption('#plugin-source', 'custom-1');
  const external = { ...changed, name: '外部修改' };
  await fs.writeFile(json, JSON.stringify(external));
  await page.click('#save-plugin');
  await page.locator('#plugin-message.error').waitFor();
  assert.match(await page.textContent('#plugin-message'), /外部变更/);
  assert.deepEqual(JSON.parse(await fs.readFile(json, 'utf8')), external);
  await page.click('#cancel-plugin');
  await menu('reload-plugins');
  await page.waitForFunction(() => document.getElementById('active-plugin').textContent.includes('外部修改'));
  await app.close();
  app = null;
  await launch();
  await count(2);
  await menu('filter:custom-1:rule-1');
  await count(1);
  assert.match(await page.textContent('#list-panel'), /two/);
  await menu('clear-plugin');
  await count(2);
  assert.equal(await fs.readFile(path.join(library, 'one.md'), 'utf8'), card);
  assert.deepEqual(errors, []);
  console.log('Plugin editor passed. Field preview, new plugin, update, reload, comparison, external edit protection and restart.');
} finally {
  if (app) await app.close();
  assert.equal(path.dirname(await fs.realpath(work)), await fs.realpath(cache));
  assert.equal((await fs.lstat(work)).isSymbolicLink(), false);
  await fs.rm(work, { recursive: true, force: true, maxRetries: 3 });
}
