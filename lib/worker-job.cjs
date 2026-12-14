'use strict';

const { Worker } = require('node:worker_threads');
const path = require('node:path');

// One message per step. A plugin can pause once while the user reviews a proposed AI request.
function workerJob(file, data, signal, { transferList = [], memory, timeout }) {
  signal.throwIfAborted();
  const worker = new Worker(path.join(__dirname, file), {
    workerData: data, transferList, env: {}, execArgv: [], stdout: true, stderr: true,
    resourceLimits: { maxOldGenerationSizeMb: memory, stackSizeMb: 4 },
  });
  // Keep runtime diagnostics out of the application's logs.
  worker.stdout.resume();
  worker.stderr.resume();
  let active, stopped = false;
  function stop(reason) {
    if (stopped) return;
    stopped = true;
    signal.removeEventListener('abort', abort);
    active?.reject(new Error(reason || '已停止运行。'));
    void worker.terminate();
  }
  function abort() { stop('插件运行已取消。'); }
  signal.addEventListener('abort', abort, { once: true });
  worker.on('error', () => stop('工作进程出错或内存不足，请检查安装和输入。'));
  worker.on('exit', () => stop('工作进程已结束，请重新运行。'));
  worker.on('message', data => active?.resolve(data));
  function step(answer) {
    if (stopped || active) throw new Error('本次插件运行已结束，请重试。');
    const pending = Promise.withResolvers();
    active = pending;
    const timer = setTimeout(() => stop('处理超时，已停止运行。'), timeout);
    if (answer !== undefined) worker.postMessage(answer);
    return pending.promise.finally(() => { clearTimeout(timer); active = null; });
  }
  return { step, stop };
}

module.exports = { workerJob };
