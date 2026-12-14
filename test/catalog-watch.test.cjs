const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { EventEmitter } = require('node:events');
const { watchCatalog } = require('../lib/catalog-watch.cjs');

function fixture(t, options = {}) {
  const watcher = new EventEmitter();
  let emit;
  let closes = 0;
  const changes = [];
  const errors = [];
  watcher.close = () => { closes += 1; };
  t.mock.method(fs, 'watch', (root, config, callback) => {
    assert.equal(root, '/library-test');
    assert.deepEqual(config, { recursive: true });
    emit = callback;
    return watcher;
  });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const handle = watchCatalog('/library-test', {
    onChange: () => changes.push('change'),
    onError: (error) => errors.push(error),
    ...options,
  });
  t.after(() => handle.close());
  return { handle, watcher, emit: (...args) => emit(...args), changes, errors, closes: () => closes };
}

test('文献变化支持中英文路径、斜杠与反斜杠，并忽略隐藏内容及目录输出', (t) => {
  const f = fixture(t);
  const accepted = [
    ['change', '#学习类/历史/一篇论文.md'],
    ['rename', '历史\\阅读中\\另一篇论文.PDF'],
    ['change', Buffer.from('历史/含 # 号的论文.MD')],
    ['rename', '更名的目录'],
    ['rename', '1.2 方法目录'],
    ['rename', '资料.html'],
    ['change', null],
  ];
  for (const [eventType, filename] of accepted) {
    const before = f.changes.length;
    f.emit(eventType, filename);
    t.mock.timers.tick(1500);
    assert.equal(f.changes.length, before + 1, String(filename));
  }
  const ignored = [
    ['change', '.obsidian/文献.md'],
    ['rename', '历史\\.cache\\文献.pdf'],
    ['rename', '历史/.下载.md'],
    ['change', '历史/README.md'],
    ['rename', '历史\\ReadMe.MD'],
    ['rename', '文献库目录.html'],
    ['change', '文献库目录.html'],
    ['rename', 'paper.pdf.tmp'],
    ['rename', 'paper.TMP'],
    ['change', '插图.png'],
    ['change', '说明.html'],
  ];
  const before = f.changes.length;
  for (const [eventType, filename] of ignored) {
    f.emit(eventType, filename);
    t.mock.timers.tick(1500);
    assert.equal(f.changes.length, before, String(filename));
  }
});

test('文件变化和显式调度共用静默期，连续入库只触发一次', (t) => {
  const f = fixture(t);
  f.emit('rename', '新论文.pdf');
  t.mock.timers.tick(1000);
  f.emit('change', '新论文.md');
  t.mock.timers.tick(1000);
  f.handle.schedule();
  t.mock.timers.tick(1499);
  assert.equal(f.changes.length, 0);
  t.mock.timers.tick(1);
  assert.equal(f.changes.length, 1);
  t.mock.timers.tick(3000);
  assert.equal(f.changes.length, 1);
});

test('回调正在执行时收到的新调度会保留，关闭后不再执行', (t) => {
  let calls = 0;
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  const f = fixture(t, { onChange: () => {
    calls += 1;
    if (calls === 1) f.handle.schedule();
    return pending;
  } });
  f.handle.schedule();
  t.mock.timers.tick(1500);
  assert.equal(calls, 1);
  t.mock.timers.tick(1500);
  assert.equal(calls, 2);
  f.emit('change', '再次修改.md');
  f.handle.close();
  f.handle.close();
  f.handle.schedule();
  f.emit('change', '已关闭.pdf');
  t.mock.timers.tick(5000);
  assert.equal(calls, 2);
  assert.equal(f.closes(), 1);
  release();
});

test('监听错误关闭 watcher 与待执行任务，并交回原始错误', (t) => {
  const f = fixture(t);
  f.handle.schedule();
  const error = new Error('目录不可访问');
  f.watcher.emit('error', error);
  t.mock.timers.tick(1500);
  assert.deepEqual(f.errors, [error]);
  assert.equal(f.changes.length, 0);
  assert.equal(f.closes(), 1);
});

test('创建监听失败直接报错，不伪装成已开启', (t) => {
  const error = new Error('无法监听目录');
  t.mock.method(fs, 'watch', () => { throw error; });
  assert.throws(() => watchCatalog('/library-test', { onChange() {}, onError() {} }), (caught) => caught === error);
});
