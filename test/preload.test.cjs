const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');

test('菜单订阅只传递白名单命令、不暴露 IPC event，取消订阅后不再调用', () => {
  const ipcRenderer = new EventEmitter();
  ipcRenderer.invoke = () => {};
  let bridge;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../preload.cjs'), 'utf8'), {
    require: () => ({ contextBridge: { exposeInMainWorld(_name, api) { bridge = api; } }, ipcRenderer }),
  });
  const received = [];
  const dispose = bridge.onMenuCommand((...args) => received.push(args));
  ipcRenderer.emit('app:menu-command', { secret: true }, 'open-library');
  ipcRenderer.emit('app:menu-command', { secret: true }, 'arbitrary-code');
  assert.equal(received.length, 1);
  assert.equal(received[0].length, 1);
  assert.equal(received[0][0], 'open-library');
  dispose(); dispose();
  ipcRenderer.emit('app:menu-command', {}, 'show-data');
  assert.equal(received.length, 1);
  assert.equal(ipcRenderer.listenerCount('app:menu-command'), 0);
});

test('待读星级桥接仅调用专用 IPC 并返回保存结果', async () => {
  const calls = [];
  const result = { id: 'paper.md', readingPriority: 4 };
  const ipcRenderer = new EventEmitter();
  ipcRenderer.invoke = async (...args) => { calls.push(args); return result; };
  let bridge;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../preload.cjs'), 'utf8'), {
    require: () => ({ contextBridge: { exposeInMainWorld(_name, api) { bridge = api; } }, ipcRenderer }),
  });
  const payload = { libraryId: 'A', id: 'paper.md', readingPriority: 4 };
  assert.equal(await bridge.setReadingPriority(payload), result);
  assert.deepEqual(calls, [['library:set-reading-priority', payload]]);
  assert.equal(bridge.invoke, undefined);
});

test('导航右键菜单只传递库标识，原样返回选择或取消，并传播过期库错误', async () => {
  const calls = [];
  let response = null;
  const ipcRenderer = new EventEmitter();
  ipcRenderer.invoke = async (...args) => {
    calls.push(args);
    if (response instanceof Error) throw response;
    return response;
  };
  let bridge;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../preload.cjs'), 'utf8'), {
    require: () => ({ contextBridge: { exposeInMainWorld(_name, api) { bridge = api; } }, ipcRenderer }),
  });
  for (const command of ['collapse-all', 'expand-all', null]) {
    response = command;
    assert.equal(await bridge.showNavigationMenu('current-library'), command);
    assert.deepEqual(calls.at(-1), ['library:navigation-menu', 'current-library']);
  }
  response = new Error('文献库已切换');
  await assert.rejects(bridge.showNavigationMenu('stale-library'), /文献库已切换/);
  assert.deepEqual(calls.at(-1), ['library:navigation-menu', 'stale-library']);
  assert.equal(bridge.invoke, undefined);
  const context = { URL, module: { exports: {} } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../renderer/bootstrap.js'), 'utf8'), context);
  const { missingMethods } = context.module.exports;
  assert.equal(missingMethods(bridge).length, 0);
  const incomplete = { ...bridge };
  delete incomplete.showNavigationMenu;
  assert.deepEqual([...missingMethods(incomplete)], ['showNavigationMenu']);
});
