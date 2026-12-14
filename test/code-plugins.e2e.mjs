import { _electron as electron } from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { pdfFixture, startMockAI } from './plugin-fixture.cjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const cache = path.join(root, '.cache');
await fs.mkdir(cache, { recursive: true });
const work = await fs.mkdtemp(path.join(cache, 'code-ui-'));
const profile = path.join(work, 'profile');
const directory = path.join(profile, 'plugins');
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
    globalThis.copiedSummary = null;
  }, library);
  await page.waitForFunction(() => window.libraryDesk && document.querySelector('.knowledge-dialog'));
  assert.equal((await page.evaluate(() => window.libraryDesk.getState())).dataDirectory, profile);
}
const menu = id => app.evaluate(({ Menu }, id) => {
  const item = Menu.getApplicationMenu().getMenuItemById(id);
  if (!item) throw new Error('Missing menu item ' + id);
  item.click();
}, id);
const show = selector => page.locator(selector).waitFor();
const hide = selector => page.locator(selector).waitFor({ state: 'hidden' });
const choose = id => page.click('#code-list [data-id="' + id + '"]');
const paper = 'tr[data-paper-id="article.md"]';
async function run(button = 'code-send') {
  await page.click('#code-run');
  await page.waitForFunction(id => !document.getElementById(id).hidden || document.querySelector('#code-status.code-error'), button);
  assert.equal(await page.locator('#code-status.code-error').count(), 0, await page.textContent('#code-status'));
  await show('#' + button);
}
async function fits() {
  assert.equal(await page.locator('#code-desk').evaluate(d => {
    const footer = d.querySelector('footer').getBoundingClientRect();
    return d.scrollWidth === d.clientWidth && d.scrollHeight === d.clientHeight && footer.bottom <= innerHeight;
  }), true);
}

const mock = await startMockAI();
const fakeKey = randomUUID();
const original = '---\ntitle: 虚构实验\nauthors: [示例作者]\nyear: 2026\n---\n# 只在阅读卡出现的合成笔记\n';
try {
  await fs.mkdir(library);
  await fs.writeFile(path.join(library, 'article.md'), original);
  await fs.writeFile(path.join(library, 'article.pdf'), pdfFixture());
  await launch();
  await menu('code-plugins');
  await show('#code-desk');
  await choose('citation');
  assert.equal(await page.isDisabled('#code-run'), true);
  await page.click('#code-close');
  await page.click('#open-library');
  await page.click(paper);
  await page.click('#detail-plugins');
  await choose('citation');
  await run('code-copy');
  assert.match(await page.textContent('#code-text'), /示例作者.*2026.*虚构实验/);
  await page.click('#code-back');
  await choose('ai-summary');
  await page.click('#code-settings');
  await show('#ai-settings');
  await page.waitForFunction(() => !document.getElementById('ai-save').disabled);
  await page.fill('#ai-endpoint', 'http://example.invalid/v1');
  await page.fill('#ai-model', 'synthetic');
  await page.click('#ai-save');
  await page.waitForFunction(() => document.getElementById('ai-message').textContent.includes('HTTPS'));
  await page.fill('#ai-key', randomUUID());
  await page.fill('#ai-endpoint', mock.url);
  assert.ok(!(await page.inputValue('#ai-key')));
  await page.fill('#ai-key', fakeKey);
  await page.click('#ai-save');
  await hide('#ai-settings');
  const encrypted = await fs.readFile(path.join(profile, 'ai-settings.json'), 'utf8');
  assert.ok(!encrypted.includes(fakeKey) && JSON.parse(encrypted).encryptedKey);
  assert.deepEqual(await page.evaluate(() => window.libraryDesk.getAISettings()), {
    endpoint: mock.url + '/chat/completions', hasKey: true, model: 'synthetic',
  });
  assert.ok(!(await page.inputValue('#ai-key')));
  await run();
  assert.match(await page.textContent('#code-text'), /Synthetic study/);
  assert.doesNotMatch(await page.textContent('#code-text'), /合成笔记/);
  assert.match(await page.textContent('#code-destination'), /127\.0\.0\.1.*\/chat\/completions/);
  await fits();
  assert.equal(await page.locator('#code-output').evaluate(node => node.parentElement.scrollTop), 0);
  assert.equal(mock.calls.length, 0);
  await page.click('#code-back');
  await page.uncheck('#code-pdf');
  await page.click('#code-refresh');
  await choose('citation');
  await choose('ai-summary');
  assert.equal(await page.isChecked('#code-pdf'), false);
  await run();
  assert.match(await page.textContent('#code-text'), /合成笔记/);
  assert.doesNotMatch(await page.textContent('#code-text'), /Synthetic study/);
  await page.keyboard.press('Escape');
  await hide('#code-desk');
  assert.equal(mock.calls.length, 0);

  await app.close();
  app = null;
  await launch();
  await page.click(paper);
  await menu('code-plugins');
  await choose('ai-summary');
  await run();
  assert.equal(mock.calls.length, 0);
  const preview = JSON.parse(await page.textContent('#code-json'));
  assert.equal(await page.locator('#code-text strong').count(), 2);
  assert.ok(!JSON.stringify(preview).includes(fakeKey));
  await page.click('#code-send');
  await show('#code-copy');
  assert.equal(mock.calls.length, 1);
  assert.deepEqual(mock.calls[0].body, preview);
  assert.ok(mock.calls[0].auth === 'Bearer ' + fakeKey);
  assert.equal(mock.calls[0].body.model, 'synthetic');
  assert.match(mock.calls[0].body.messages.at(-1).content, /Synthetic study/);
  assert.equal(await page.locator('#code-text b').count(), 0);
  assert.match(await page.textContent('#code-text'), /模拟结果 <b>仅供测试/);
  assert.ok(!JSON.stringify(mock.calls[0].body).includes(fakeKey));
  await app.evaluate(({ clipboard }) => { clipboard.writeText = text => { globalThis.copiedSummary = text; }; });
  await page.click('#code-copy');
  await page.waitForFunction(() => document.getElementById('code-status').textContent.includes('已复制'));
  assert.match(await app.evaluate(() => globalThis.copiedSummary), /模拟结果/);
  await page.click('#code-back');
  await page.click('#code-settings');
  await show('#ai-clear-label');
  await page.check('#ai-clear');
  await page.click('#ai-save');
  await hide('#ai-settings');
  assert.equal((await page.evaluate(() => window.libraryDesk.getAISettings())).hasKey, false);
  await page.click('#code-close');

  const js = path.join(directory, 'custom.js');
  const header = '// @literature-desk {"apiVersion":2,"id":"my-plugin","name":"自定义","permissions":[]}\n';
  await fs.writeFile(js, header + 'function run({paper}){ return "v1 " + paper.title; }');
  await page.click('#detail-plugins');
  await choose('my-plugin');
  await run('code-copy');
  assert.equal(await page.textContent('#code-text'), 'v1 虚构实验');
  await page.click('#code-back');
  await fs.writeFile(js, header + 'function run(){ return "v2 " + typeof fetch; }');
  await page.click('#code-run');
  await show('#code-status.code-error');
  assert.match(await page.textContent('#code-status'), /变更/);
  await page.click('#code-refresh');
  await choose('my-plugin');
  await run('code-copy');
  assert.equal(await page.textContent('#code-text'), 'v2 undefined');
  await page.click('#code-back');
  await fs.writeFile(path.join(directory, 'invalid.js'), 'throw Error("must not execute")');
  await page.click('#code-refresh');
  await show('#code-warnings');
  assert.match(await page.textContent('#code-warnings'), /invalid.js/);
  await page.click('#code-help');
  assert.match(await page.textContent('#code-text'), /my-title/);
  await page.click('#code-back');
  await fs.unlink(path.join(directory, 'citation.js'));
  await page.click('#code-examples');
  await choose('citation');
  await fits();
  assert.equal(await fs.readFile(path.join(library, 'article.md'), 'utf8'), original);
  assert.deepEqual(await fs.readFile(path.join(library, 'article.pdf')), pdfFixture());
  assert.equal(mock.calls.length, 1);
  assert.deepEqual(errors, []);
  console.log('Code plugins passed: drop-in, update, example restore, real PDF, encrypted key across restarts, preview/cancel, one loopback request, plain text, copy and layout.');
} catch (error) {
  if (page && !page.isClosed()) console.error('Dialog status:', await page.textContent('#code-status'), await page.textContent('#ai-message'), errors);
  throw error;
} finally {
  mock.close();
  if (app) await app.close();
  assert.equal(path.dirname(await fs.realpath(work)), await fs.realpath(cache));
  assert.equal((await fs.lstat(work)).isSymbolicLink(), false);
  await fs.rm(work, { recursive: true, force: true, maxRetries: 3 });
}
