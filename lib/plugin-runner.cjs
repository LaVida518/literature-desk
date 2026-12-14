'use strict';

const { randomUUID } = require('node:crypto');
const { check, object } = require('./plugins.cjs');
const { resolveCodePlugin } = require('./code-plugins.cjs');
const { pluginInput } = require('./plugin-input.cjs');
const { workerJob } = require('./worker-job.cjs');
const { chatBody, requestChat } = require('./ai.cjs');

function createPluginRunner({ directory, settings, requirePaper }) {
  // A single dialog owns this session. Closing the dialog cancels work and drops the result.
  let current = null, result = null;

  function stop(task) {
    if (!task) return;
    if (task === current) current = null;
    clearTimeout(task.timer);
    task.controller.abort();
    task.worker?.stop();
  }

  function cancel() {
    stop(current);
    result = null;
  }

  function finish(task, response) {
    check(task === current, '插件运行已取消。');
    if (response.kind === 'error') throw new Error('插件提示：' + response.message);
    check(response.kind === 'result', '每次运行只能调用一次 ai.chat。');
    result = response.text;
    stop(task);
    return { kind: 'result', text: result, notices: task.notices };
  }

  async function run(request) {
    object(request, ['id', 'digest', 'libraryId', 'paperId', 'sources']);
    check(!current, '请先结束上一次运行。');
    result = null;
    const selection = requirePaper(request.paperId, request.libraryId);
    const task = { request, selection, controller: new AbortController(), notices: [] };
    const { signal } = task.controller;
    current = task;
    try {
      const plugin = await resolveCodePlugin(directory, request);
      const { sources } = request;
      check(Array.isArray(sources) && sources.length <= 2 &&
        sources.every(s => ['note', 'pdf'].includes(s) && plugin.permissions.includes(s)), '请核对文献读取权限。');
      signal.throwIfAborted();
      const { input, notices } = await pluginInput(selection, sources, signal);
      task.notices = notices;
      const allowAI = plugin.permissions.includes('ai');
      task.worker = workerJob('plugin-worker.cjs', { source: plugin.source, input, allowAI }, signal,
        { timeout: 5000, memory: 96 });
      const response = await task.worker.step();
      if (response.kind !== 'review') return finish(task, response);
      check(allowAI, '该插件没有申请 ai 权限。');
      const { endpoint, model, revision, hasKey } = await settings.snapshot();
      const body = chatBody(model, response.message);
      signal.throwIfAborted();
      const ticket = randomUUID();
      task.pending = { ticket, endpoint, body, revision };
      task.timer = setTimeout(() => stop(task), 5 * 60 * 1000);
      task.timer.unref();
      return { kind: 'review', ticket, endpoint, hasKey, body: structuredClone(body), notices };
    } catch (error) {
      stop(task);
      if (task.notices.length) throw new Error(task.notices.join(' ') + '\n' + error.message);
      throw error;
    }
  }

  async function send(ticket) {
    const task = current;
    const pending = task?.pending;
    check(pending && ticket === pending.ticket, '预览已取消、已发送或已过期，请重新运行。');
    // Claim this one-use ticket before awaiting any I/O. Only the reviewed body is sent.
    task.pending = null;
    clearTimeout(task.timer);
    const { request, selection, controller } = task;
    const { signal } = controller;
    try {
      const { endpoint, body, revision } = pending;
      await resolveCodePlugin(directory, request);
      const key = await settings.authorize(revision);
      const selected = requirePaper(request.paperId, request.libraryId);
      check(selection.library === selected.library && selection.paper === selected.paper,
        '文献已变更，请重新运行并核对发送内容。');
      signal.throwIfAborted();
      const answer = await requestChat({ endpoint, body, key, signal });
      signal.throwIfAborted();
      return finish(task, await task.worker.step(answer));
    } finally { stop(task); }
  }

  function copy(writeText) {
    check(result, '没有可以复制的结果。');
    writeText(result);
  }

  return { run, send, cancel, copy };
}

module.exports = { createPluginRunner };
