import { _electron as electron } from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const cache = path.join(root, '.cache');
await fs.mkdir(cache, { recursive: true });
const work = await fs.mkdtemp(path.join(cache, 'release-'));
const profile = path.join(work, 'profile');
const library = path.join(work, 'library');
const plugins = path.join(profile, 'plugins');
const packaged = process.env.LITERATURE_DESK_EXE;
const executablePath = packaged || createRequire(import.meta.url)('electron');
const env = { ...process.env, LITERATURE_DESK_PROFILE: profile, LITERATURE_DESK_TEST: '1', TEMP: work, TMP: work };
delete env.ELECTRON_RUN_AS_NODE;
const errors = [];

async function run(check) {
  const app = await electron.launch({ executablePath, args: packaged ? [] : [root], env, timeout: 30000 });
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(10000);
    page.on('pageerror', e => errors.push(e.message));
    await page.waitForFunction(() => window.libraryDesk && document.querySelector('.knowledge-dialog'));
    await app.evaluate(({ dialog }, root) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [root] });
      dialog.showMessageBox = async () => ({ response: 0 });
    }, library);
    const command = id => app.evaluate(({ Menu }, id) => {
      const entry = Menu.getApplicationMenu().getMenuItemById(id);
      if (!entry) throw new Error('Missing menu item ' + id);
      entry.click();
    }, id);
    const count = n => page.waitForFunction(n => document.getElementById('paper-count').textContent === n + ' 篇', n);
    await check({ page, command, count });
    assert.deepEqual(errors, []);
  } finally { await app.close(); }
}

try {
  const card = '---\ntitle: 示例一\ndoi: 10.1000/example\n研究方法: 访谈\n---\n# 示例\n';
  await fs.mkdir(path.join(library, 'A'), { recursive: true });
  await fs.writeFile(path.join(library, 'A', 'one.md'), card);
  await fs.writeFile(path.join(library, 'two.pdf'), '%PDF-1.4\n%%EOF');
  await run(async ({ page, command, count }) => {
    const state = await page.evaluate(() => window.libraryDesk.getState());
    assert.equal(state.lastRoot, null);
    assert.deepEqual(state.extensions.warnings, []);
    assert.deepEqual(state.extensions.plugins.map(p => p.id), ['quality']);
    assert.equal(state.dataDirectory, profile);
    await page.click('#open-knowledge');
    await page.locator('[data-knowledge-id="sample"]').click();
    assert.match(await page.locator('.knowledge-article').innerText(), /样本/);
    await page.keyboard.press('Escape');
    await page.click('#welcome-open');
    await count(2);
    await page.click('#new-collection');
    await page.fill('#batch-value', '专题/综述');
    await page.click('#save-batch');
    await page.locator('[data-folder="专题/综述"]').waitFor();
    assert.deepEqual((await fs.readdir(library)).sort(), ['A', 'two.pdf']);
    await page.click('#folders-mode');
    assert.equal(await page.locator('[data-folder="专题"]').count(), 0);
    await page.locator('[data-folder="A"]').waitFor();
    await command('filter:quality:missing-doi');
    await count(1);
    assert.match(await page.locator('#list-panel').innerText(), /two/);
    await page.click('#active-plugin');
    await count(2);
    await page.click('#comparison-tab');
    await page.selectOption('.comparison-toolbar select', 'quality:阅读摘要');
    assert.match(await page.locator('.comparison-table').innerText(), /访谈/);
    const custom = { apiVersion: 1, id: 'demo', name: '案例', filters: [
      { id: 'sample', label: '访谈', field: 'fields.研究方法', op: 'equals', value: '访谈' },
    ] };
    await fs.writeFile(path.join(plugins, 'demo.json'), JSON.stringify(custom));
    await fs.writeFile(path.join(plugins, 'bad.json'), '{');
    await command('reload-plugins');
    await page.locator('#info-dialog[open]').waitFor();
    assert.match(await page.innerText('#info-body'), /bad.json/);
    await page.click('#close-info');
    await command('filter:demo:sample');
    await count(1);
    assert.match(await page.locator('.comparison-table').innerText(), /示例一/);
    await fs.unlink(path.join(plugins, 'demo.json'));
    await fs.unlink(path.join(plugins, 'bad.json'));
    for (const name of ['quality.json', 'ai-summary.js', 'citation.js']) await fs.unlink(path.join(plugins, name));
    await command('reload-plugins');
    await count(2);
    assert.equal(await page.inputValue('.comparison-toolbar select'), '总览');
    await command('create-catalog');
    await page.waitForFunction(() => document.getElementById('status').textContent.includes('目录自动更新'));
    assert.match(await fs.readFile(path.join(library, '文献库目录.html'), 'utf8'), /示例一/);
  });
  await run(async ({ page, count }) => {
    await count(2);
    await page.locator('[data-folder="专题/综述"]').waitFor();
    assert.deepEqual(await fs.readdir(plugins), []);
    assert.equal(await fs.readFile(path.join(library, 'A', 'one.md'), 'utf8'), card);
    assert.equal(await fs.readFile(path.join(library, 'two.pdf'), 'utf8'), '%PDF-1.4\n%%EOF');
  });
  console.log('Desktop checks passed. Fresh profile, knowledge, collections, filters, comparison columns, reload, catalog and restart.');
} finally {
  if (path.dirname(await fs.realpath(work)) === await fs.realpath(cache) && !(await fs.lstat(work)).isSymbolicLink()) {
    await fs.rm(work, { recursive: true, force: true, maxRetries: 3 });
  }
}
