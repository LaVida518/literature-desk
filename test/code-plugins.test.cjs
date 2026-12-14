'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { listCodePlugins, resolveCodePlugin, installExamples } = require('../lib/code-plugins.cjs');
const { createAISettings, chatBody, normalizeEndpoint, requestChat } = require('../lib/ai.cjs');
const { createPluginRunner } = require('../lib/plugin-runner.cjs');
const { pluginInput } = require('../lib/plugin-input.cjs');
const { scanLibrary, fileVersion } = require('../lib/library.cjs');
const { pdfFixture, startMockAI } = require('./plugin-fixture.cjs');

const header = (permissions = [], id = 'custom') => '// @literature-desk ' +
  JSON.stringify({ apiVersion: 2, id, name: '测试', permissions }) + '\n';
const storage = {
  isEncryptionAvailable: () => true,
  encryptString: value => Buffer.from(value),
  decryptString: bytes => bytes.toString('utf8'),
};

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'desk-plugins-'));
  const directory = path.join(root, 'plugins');
  const library = { root, libraryId: 'library', fileVersions: new Map() };
  const paper = {
    id: 'paper.md', title: '虚构研究', doi: '', authors: ['示例作者'], year: '2025', journal: '示例期刊',
    tags: ['阅读'], notePath: 'paper.md', pdfPath: 'paper.pdf', fields: { private: 'other information' },
  };
  const settings = createAISettings(root, storage);
  const requirePaper = (id, libraryId) => {
    if (id !== paper.id || libraryId !== library.libraryId) throw new Error('文献标识无效');
    return { library, paper };
  };
  const runner = createPluginRunner({ directory, settings, requirePaper });
  t.after(async () => { runner.cancel(); await fs.rm(root, { force: true, recursive: true }); });
  const put = (name, data) => fs.writeFile(path.join(directory, name), data);
  async function request(id = 'custom', sources = []) {
    const { plugins, warnings } = await listCodePlugins(directory);
    const plugin = plugins.find(p => p.id === id);
    assert.ok(plugin, warnings.join(' '));
    return { id, digest: plugin.digest, libraryId: library.libraryId, paperId: paper.id, sources };
  }
  async function run(source, permissions = [], sources = []) {
    await put('demo.js', header(permissions) + source);
    return runner.run(await request('custom', sources));
  }
  await fs.mkdir(directory);
  async function track(name) {
    library.fileVersions.set(name, fileVersion(await fs.lstat(path.join(root, name), { bigint: true })));
  }
  return { root, directory, library, paper, settings, runner, put, request, run, track };
}

async function localAI(t, settings) {
  const mock = await startMockAI();
  t.after(mock.close);
  const key = randomUUID();
  await settings.save({ endpoint: mock.url, model: 'test-model', key });
  return { ...mock, key };
}

test('discovery only parses declarations, isolates invalid entries and never returns plugin source', async t => {
  const { directory, put } = await fixture(t);
  await put('a.js', '\uFEFF' + header() + 'throw Error("never run on discovery")');
  await put('b.JS', header());
  await put('c.js', 'not a plugin');
  await put('d.js', header(['network'], 'bad'));
  await put('e.js', header(['note', 'note'], 'duplicate'));
  await put('f.js', header([], 'constructor'));
  await put('g.js', header([], 'over') + 'x'.repeat(65536));
  await put('h.js', Buffer.from([255, 254, 1, 0]));
  await put('i.js', header([], 'old').replace('"apiVersion":2', '"apiVersion":1'));
  await put('j.json', '{}');
  await fs.mkdir(path.join(directory, 'sub'));
  await put('sub/sub.js', header([], 'sub'));
  const result = await listCodePlugins(directory);
  assert.equal(result.plugins.length, 1);
  assert.equal(result.warnings.length, 8);
  assert.equal(result.plugins[0].filename, 'a.js');
  assert.ok(!JSON.stringify(result).includes('never run'));
  const plugin = await resolveCodePlugin(directory, result.plugins[0]);
  assert.match(plugin.source, /never run/);
  await put('a.js', header(['ai']));
  await assert.rejects(resolveCodePlugin(directory, result.plugins[0]), /变更/);
});

test('sample restore never overwrites existing files, discovery respects file count, hard links and folder junctions', async t => {
  const { directory, root, put } = await fixture(t);
  await put('citation.js', header([], 'keep'));
  assert.deepEqual(await installExamples(directory), ['ai-summary.js']);
  assert.deepEqual(await installExamples(directory), []);
  assert.equal(await fs.readFile(path.join(directory, 'citation.js'), 'utf8'), header([], 'keep'));
  await fs.link(path.join(directory, 'citation.js'), path.join(directory, 'other.js'));
  const linked = await listCodePlugins(directory);
  assert.deepEqual(linked.plugins.map(p => p.id), ['ai-summary']);
  const junction = path.join(root, 'redirected');
  await fs.symlink(directory, junction, process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal((await listCodePlugins(junction)).plugins.length, 0);
  await assert.rejects(installExamples(junction), /链接/);
  for (let i = 0; i < 65; i++) await put('a' + i + '.js', header([], 'test-' + i));
  const result = await listCodePlugins(directory);
  assert.equal(result.plugins.length, 64);
  assert.match(result.warnings[0], /64/);
});

test('only selected metadata is visible by default; reading a note requires the header and the checkbox', async t => {
  const { root, run, runner, request, track } = await fixture(t);
  await fs.writeFile(path.join(root, 'paper.md'), '---\npdf: private.pdf\n---\n# Synthetic note');
  await track('paper.md');
  const source = 'function run(ctx) { return JSON.stringify(ctx) }';
  const base = await run(source);
  const ctx = JSON.parse(base.text);
  assert.deepEqual(Object.keys(ctx), ['paper']);
  assert.deepEqual(Object.keys(ctx.paper).sort(), ['authors', 'doi', 'journal', 'tags', 'title', 'year']);
  assert.ok(!base.text.includes('private'));
  await assert.rejects(runner.run(await request('custom', ['note'])), /读取权限/);
  await assert.rejects(runner.run({ ...await request(), paperId: 'other' }), /文献标识/);
  await assert.rejects(runner.run({ ...await request(), path: '/other' }), /不支持/);
  assert.deepEqual(JSON.parse((await run(source, ['note'])).text), ctx);
  const note = JSON.parse((await run(source, ['note'], ['note'])).text);
  assert.equal(note.note, '# Synthetic note');
  assert.deepEqual(note.paper, ctx.paper);
});

test('guest has no host APIs, cannot import modules or ask for AI outside its declaration', async t => {
  const { run } = await fixture(t);
  const output = await run('function run({ai}) {return [typeof process,typeof require,typeof fetch,typeof document,typeof global,typeof ai, typeof WebAssembly,typeof Worker,typeof setTimeout,Function("return typeof process")()].join(",")}');
  assert.deepEqual(output.text.split(','), Array(10).fill('undefined'));
  await assert.rejects(run('async function run(){return await import("node:fs")}'));
  await assert.rejects(run('function run(){ globalThis.__deskRequest = "{}"; return new Promise(()=>{}); }'), /ai 权限/);
  await assert.rejects(run('function run(){return new Promise(()=>{})}'), /Promise/);
  await assert.rejects(run('function run(){return 42}'), /非空文本/);
  await assert.rejects(run('function run(){return "x".repeat(100001)}'), /100,000/);
  await assert.rejects(run('function run(){throw Error("具体反馈")}'), /具体反馈/);
  await assert.rejects(run('function run( '), /SyntaxError/);
  await assert.rejects(run('const foo = 123'), /run 函数/);
});

test('timeouts, memory pressure and cancellation do not break subsequent runs', async t => {
  const { run, put, request, runner } = await fixture(t);
  await assert.rejects(run('function run() { while (true) {} }'), /超时/);
  await assert.rejects(run('function run() {return "q".repeat(50000000)}'));
  await assert.rejects(run('async function run() {while(true) await 0}'), /超时|过多/);
  await put('demo.js', header() + 'function run(){while(true){}}');
  const work = runner.run(await request());
  runner.cancel();
  await assert.rejects(work);
  assert.equal((await run('function run(){return "OK"}')).text, 'OK');
});

test('a replaced file or a redirected folder cannot silently change the selected text', async t => {
  const { root } = await fixture(t);
  const dir = path.join(root, 'first');
  await fs.mkdir(dir);
  const file = path.join(dir, 'card.md');
  await fs.writeFile(file, '# One');
  const library = await scanLibrary(root, {}, { trackFiles: true });
  const read = () => pluginInput({ library, paper: library.papers[0] }, ['note'], new AbortController().signal);
  assert.equal((await read()).input.note, '# One');
  await fs.writeFile(file, '# New text');
  await assert.rejects(read(), /F5/);
  const other = path.join(root, 'other');
  await fs.rename(dir, other);
  await fs.symlink(other, dir, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(read(), /F5/);
});

test('PDF text extraction supports real PDFs, page limits, scanned documents and note fallback', async t => {
  const { library, paper, root, runner, request, directory, settings, track } = await fixture(t);
  const read = async () => {
    await track('paper.pdf');
    return pluginInput({ library, paper }, ['pdf', 'note'], new AbortController().signal);
  };
  await fs.writeFile(path.join(root, 'paper.md'), '---\ntitle: 示例\n---\nReading notes.');
  await track('paper.md');
  const file = path.join(root, 'paper.pdf');
  await fs.writeFile(file, pdfFixture({ pages: 81 }));
  const partial = await read();
  assert.match(partial.input.pdfText, /Synthetic study/);
  assert.match(partial.notices.join(' '), /80\/81.*截断/);
  await fs.writeFile(file, pdfFixture({ line: '' }));
  const scanned = await read();
  assert.equal(scanned.input.pdfText, undefined);
  assert.match(scanned.notices.join(' '), /OCR/);
  await fs.writeFile(file, 'invalid PDF');
  await track('paper.pdf');
  await installExamples(directory);
  const mock = await localAI(t, settings);
  const review = await runner.run(await request('ai-summary', ['pdf', 'note']));
  assert.match(review.body.messages.at(-1).content, /Reading notes/);
  assert.equal(mock.calls.length, 0);
  runner.cancel();
  await assert.rejects(runner.run(await request('ai-summary', ['pdf'])), /没有可用正文/);
  await fs.truncate(file, 32 * 1024 * 1024 + 1);
  assert.match((await read()).notices.join(' '), /32 MiB/);
  paper.notePath = '../outside.md';
  assert.equal((await read()).input.note, undefined);
});

test('settings bind encrypted keys to exact destinations, handle rotation and reject insecure URLs', async t => {
  const { root, settings } = await fixture(t);
  const a = 'https://service.invalid/v1';
  const b = 'https://other.invalid/v1';
  for (const url of ['http://service.invalid/v1', 'https://service.invalid?key=abc', 'https://x:y@service.invalid', 'file:///test', 'bad', 'http://localhost.example.invalid']) {
    assert.throws(() => normalizeEndpoint(url));
  }
  assert.equal(normalizeEndpoint('http://[::1]:8080/v1'), 'http://[::1]:8080/v1/chat/completions');
  assert.equal(normalizeEndpoint('https://host.invalid'), 'https://host.invalid/v1/chat/completions');
  assert.equal(normalizeEndpoint(a + '/chat/completions/'), a + '/chat/completions');
  await assert.rejects(settings.snapshot(), /AI 设置/);
  const key = randomUUID();
  await assert.rejects(createAISettings(root, { isEncryptionAvailable: () => false }).save({ endpoint: a, model: 'one', key }), /加密不可用/);
  await settings.save({ endpoint: a, key, model: 'one' });
  assert.deepEqual(await settings.get(), { endpoint: a + '/chat/completions', hasKey: true, model: 'one' });
  const first = await settings.snapshot();
  await settings.save({ endpoint: a, key: '', model: 'two' });
  await assert.rejects(settings.authorize(first.revision), /变更/);
  assert.ok(await settings.authorize((await settings.snapshot()).revision) === key);
  const file = path.join(root, 'ai-settings.json');
  const data = await fs.readFile(file, 'utf8');
  assert.ok(!data.includes(key));
  await fs.writeFile(file, data.replace(a, b));
  await assert.rejects(settings.authorize((await settings.snapshot()).revision), /不匹配/);
  await settings.save({ endpoint: a, key: '', model: 'two' });
  assert.equal((await settings.get()).hasKey, false);
  await settings.save({ endpoint: a, key, model: 'two' });
  await settings.save({ endpoint: a, key: '', model: 'two', clearKey: true });
  assert.equal(await settings.authorize((await settings.snapshot()).revision), '');
});

const aiSource = 'async function run({ ai, paper }) { const reply = await ai.chat({ system: "Only facts", prompt: paper.title }); return "Done " + reply; }';

test('one-use tickets, exact preview and cancellation prevent unintended AI requests', async t => {
  const { settings, runner, run, paper } = await fixture(t);
  const mock = await localAI(t, settings);
  const review = await run(aiSource, ['ai']);
  assert.equal(review.kind, 'review');
  assert.ok(!JSON.stringify(review).includes(mock.key));
  assert.equal(mock.calls.length, 0);
  await assert.rejects(runner.send('invalid'), /已过期/);
  runner.cancel();
  await assert.rejects(runner.send(review.ticket), /已取消/);
  assert.equal(mock.calls.length, 0);
  const preview = await run(aiSource, ['ai']);
  const expected = structuredClone(preview.body);
  preview.body.messages[0].content = 'tampered preview';
  const response = runner.send(preview.ticket);
  await assert.rejects(runner.send(preview.ticket), /已发送/);
  assert.match((await response).text, /Done 模拟结果/);
  let copied = '';
  runner.copy(value => { copied = value; });
  assert.match(copied, /Done 模拟结果/);
  assert.equal(mock.calls.length, 1);
  assert.ok(mock.calls[0].auth === 'Bearer ' + mock.key);
  assert.equal(mock.calls[0].method, 'POST');
  assert.equal(mock.calls[0].url, '/v1/chat/completions');
  assert.equal(mock.calls[0].body.messages.at(-1).content, paper.title);
  assert.deepEqual(mock.calls[0].body, expected);
  runner.cancel();
  assert.throws(() => runner.copy(() => {}), /没有/);
});

test('a change to the plugin or settings after preview blocks sending', async t => {
  const { runner, run, settings, put } = await fixture(t);
  const mock = await localAI(t, settings);
  const first = await run(aiSource, ['ai']);
  await put('demo.js', header() + 'function run(){ return "changed" }');
  await assert.rejects(runner.send(first.ticket), /变更/);
  const second = await run(aiSource, ['ai']);
  await settings.save({ endpoint: mock.url, model: 'two', key: '' });
  await assert.rejects(runner.send(second.ticket), /设置已变更/);
  assert.equal(mock.calls.length, 0);
});

test('AI gateway rejects redirects, oversized and invalid messages, redacts errors, stops on abort', async t => {
  const { settings } = await fixture(t);
  const mock = await localAI(t, settings);
  for (const input of [{ prompt: '' }, { system: 's'.repeat(8001), prompt: 'p' }, { prompt: 'p'.repeat(80001) }, { prompt: 'p', url: mock.url }, { prompt: ['a'] }]) {
    assert.throws(() => chatBody('model', input));
  }
  const controller = new AbortController();
  const send = model => requestChat({
    endpoint: mock.url + '/chat/completions', key: mock.key, signal: controller.signal,
    body: chatBody(model, { prompt: 'hello' }),
  });
  await assert.rejects(send('redirect'), /重定向/);
  assert.equal(mock.calls.length, 1);
  await assert.rejects(send('denied'), error => error.message.includes('401') && !error.message.includes(mock.key));
  await assert.rejects(send('invalid'), /有效/);
  await assert.rejects(send('large'), /1 MiB/);
  assert.ok(!(await send('echo')).includes(mock.key));
  const pending = send('wait');
  controller.abort();
  await assert.rejects(pending, /取消/);
});

test('the AI sample handles an empty library entry, a second AI call is rejected', async t => {
  const { runner, run, request, settings, directory } = await fixture(t);
  await installExamples(directory);
  await assert.rejects(runner.run(await request('ai-summary')), /没有可用正文/);
  const mock = await localAI(t, settings);
  const preview = await run('async function run({ai}){ await ai.chat({prompt:"first"}); return ai.chat({prompt:"second"}) }', ['ai']);
  await assert.rejects(runner.send(preview.ticket), /只能调用一次/);
  assert.equal(mock.calls.length, 1);
});
