'use strict';

// This Node worker runs trusted host code. Plugin source only goes into QuickJS/WASM.
// There are no host callbacks, module loader, filesystem, DOM or network objects in that VM.
const { parentPort, workerData } = require('node:worker_threads');
const { newQuickJSWASMModuleFromVariant } = require('quickjs-emscripten-core');
const variant = require('@jitl/quickjs-wasmfile-release-sync').default;

// Serialized into the guest. The only messages accepted back are text and one proposed prompt.
function bootstrap(input, run, allowAI) {
  let called = false;
  if (allowAI) {
    input.ai = {
      chat(message) {
        if (called) throw new Error('每次运行只能调用一次 ai.chat。');
        called = true;
        const request = JSON.stringify(message);
        if (!request || request.length > 512000) throw new Error('请检查 ai.chat 的参数和输入长度。');
        return new Promise(resolve => {
          globalThis.__deskReply = resolve;
          globalThis.__deskRequest = request;
        });
      },
    };
  }
  Promise.resolve().then(() => run(input)).then(result => {
    if (typeof result !== 'string' || !result.trim()) throw new Error('run 需要返回非空文本。');
    if (result.length > 100000) throw new Error('插件结果最多 100,000 个字符。');
    globalThis.__deskResult = JSON.stringify(result);
  }).catch(error => {
    globalThis.__deskError = JSON.stringify(String(error?.message || error).slice(0, 400));
  });
}

async function start() {
  const wasm = await newQuickJSWASMModuleFromVariant(variant);
  const runtime = wasm.newRuntime();
  runtime.setMemoryLimit(16 * 1024 * 1024);
  runtime.setMaxStackSize(512 * 1024);
  let stopAt = Date.now() + 1500;
  runtime.setInterruptHandler(() => Date.now() > stopAt);
  const context = runtime.newContext();
  let waiting = false;
  const exhausted = '插件运行超时、内存不足或任务过多。请检查循环与输入长度。';

  function fail(error) {
    // Don't dump guest objects or let their custom properties cross the VM boundary.
    let message;
    try {
      if (Date.now() <= stopAt) message = context.getString(error).slice(0, 400);
    } catch { /* The guest might be out of memory. */ }
    finally { error.dispose(); }
    throw new Error(!message || /interrupted|out of memory/i.test(message) ? exhausted : message);
  }

  function evaluate(script) {
    const result = context.evalCode(script, 'plugin.js', { type: 'global' });
    if (result.error) fail(result.error);
    return result.value.consume(handle => context.typeof(handle) === 'string' ? context.getString(handle) : null);
  }

  function close() {
    parentPort.close();
    context.dispose();
    runtime.dispose();
  }

  function step(script) {
    try {
      stopAt = Date.now() + 1500;
      evaluate(script);
      const jobs = runtime.executePendingJobs(4096);
      if (jobs.error) fail(jobs.error);
      if (jobs.value >= 4096 || Date.now() > stopAt) throw new Error(exhausted);
      const error = evaluate('globalThis.__deskError');
      if (error) throw new Error(String(JSON.parse(error)).slice(0, 400));
      const request = evaluate('globalThis.__deskRequest');
      const result = evaluate('globalThis.__deskResult');
      if (request) {
        if (!workerData.allowAI || waiting || result || request.length > 512000) {
          throw new Error('需要 ai 权限并在 run 中用 await 或 return 等待一次 ai.chat。');
        }
        waiting = true;
        parentPort.once('message', answer => {
          step('globalThis.__deskRequest = null; globalThis.__deskReply(' + JSON.stringify(answer) + '); void 0;');
        });
        parentPort.postMessage({ kind: 'review', message: JSON.parse(request) });
        return;
      }
      if (!result || result.length > 610000) throw new Error('插件没有返回文本，请检查未完成的 Promise。');
      const value = JSON.parse(result);
      if (typeof value !== 'string' || !value.trim() || value.length > 100000) throw new Error('插件未返回有效文本。');
      parentPort.postMessage({ kind: 'result', text: value });
    } catch (error) {
      parentPort.postMessage({ kind: 'error', message: String(error.message).slice(0, 400) });
    }
    close();
  }

  const input = JSON.stringify(JSON.stringify(workerData.input));
  step('"use strict"; (' + bootstrap.toString() + ')(JSON.parse(' + input +
    '), (function() { "use strict";\n' + workerData.source +
    '\nif (typeof run !== "function") throw new Error("请定义 run 函数。"); return run; })(), ' +
    (workerData.allowAI ? 'true' : 'false') + '); void 0;');
}

start().catch(() => {
  parentPort.postMessage({ kind: 'error', message: '代码插件运行环境无法启动，请检查安装是否完整。' });
  parentPort.close();
});
