'use strict';

const path = require('node:path');
const fs = require('node:fs/promises');
const { randomUUID, createHash } = require('node:crypto');
const { check, object, text, readPluginFile } = require('./plugins.cjs');

const DEFAULT_ENDPOINT = 'https://api.openai.com/v1/chat/completions';
const MAX_RESPONSE_BYTES = 1024 * 1024;

function normalizeEndpoint(value) {
  const raw = text(value, 1024);
  let url;
  try { url = new URL(raw); }
  catch { throw new Error('请填写完整的 AI 接口地址。'); }
  const local = ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname);
  check(url.protocol === 'https:' || (local && url.protocol === 'http:'),
    '远程服务必须使用 HTTPS。只有本机服务可使用 HTTP。');
  check(!url.username && !url.password && !/[?#\\]/.test(raw), '地址中不能包含账号、密码、查询参数或片段。');
  let base = url.pathname.replace(/\/+$/, '');
  if (!base) base = '/v1';
  if (!base.endsWith('/chat/completions')) base += '/chat/completions';
  url.pathname = base;
  return url.href;
}

function view(settings) {
  return { endpoint: settings.endpoint, model: settings.model, hasKey: !!settings.encryptedKey };
}

// Bind the secret to the exact endpoint, even if the settings file is edited elsewhere.
function createAISettings(directory, storage) {
  const filename = path.join(directory, 'ai-settings.json');
  async function load() {
    try {
      const { buffer } = await readPluginFile(filename);
      const data = JSON.parse(buffer.toString('utf8'));
      object(data, ['endpoint', 'model', 'encryptedKey']);
      check(typeof data.encryptedKey === 'string', '密钥格式错误');
      return { endpoint: normalizeEndpoint(data.endpoint), model: text(data.model, 128), encryptedKey: data.encryptedKey };
    } catch (error) {
      if (error.code === 'ENOENT') return { endpoint: DEFAULT_ENDPOINT, model: '', encryptedKey: '' };
      throw new Error('AI 设置无法读取。请检查数据目录的 ai-settings.json 或将其移出后重新配置。');
    }
  }

  async function save(request) {
    object(request, ['endpoint', 'model', 'key', 'clearKey']);
    const endpoint = normalizeEndpoint(request.endpoint);
    const model = text(request.model, 128);
    const previous = await load();
    let encryptedKey = previous.endpoint === endpoint && !request.clearKey ? previous.encryptedKey : '';
    check(typeof request.key === 'string', '请检查 API Key。');
    const key = request.key.trim();
    if (key) {
      check(/^[\x21-\x7e]{1,4096}$/.test(key) && !request.clearKey, '请检查 API Key，或取消清除密钥。');
      try {
        if (!storage.isEncryptionAvailable()) throw new Error();
        encryptedKey = storage.encryptString(JSON.stringify({ endpoint, key })).toString('base64');
      } catch {
        throw new Error('系统加密不可用，未保存密钥。请检查当前系统用户的加密服务。');
      }
    }
    const settings = { endpoint, model, encryptedKey };
    const temporary = path.join(directory, '.ai-' + randomUUID() + '.tmp');
    await fs.writeFile(temporary, JSON.stringify(settings) + '\n', { flag: 'wx', mode: 0o600 });
    try { await fs.rename(temporary, filename); }
    finally { await fs.rm(temporary, { force: true }); }
    return view(settings);
  }

  async function snapshot() {
    const data = await load();
    check(data.model, '请先在「AI 设置」里填写服务地址和模型，再运行插件。');
    return { ...view(data), revision: createHash('sha256').update(JSON.stringify(data)).digest('hex') };
  }

  async function authorize(revision) {
    const data = await load();
    check(createHash('sha256').update(JSON.stringify(data)).digest('hex') === revision,
      'AI 设置已变更，请重新运行插件并核对发送内容。');
    if (!data.encryptedKey) return '';
    try {
      const decoded = JSON.parse(storage.decryptString(Buffer.from(data.encryptedKey, 'base64')));
      if (decoded.endpoint === data.endpoint && typeof decoded.key === 'string' &&
          /^[\x21-\x7e]{1,4096}$/.test(decoded.key)) return decoded.key;
    } catch { /* Do not show operating system errors or secret data. */ }
    throw new Error('密钥与当前地址或系统用户不匹配。请在「AI 设置」中重新输入或清除密钥。');
  }

  return { get: async () => view(await load()), save, snapshot, authorize };
}

function chatBody(model, message) {
  object(message, ['system', 'prompt']);
  const { system = '', prompt } = message;
  check(typeof system === 'string' && system.length <= 8000, '系统提示词最多 8,000 个字符。');
  check(typeof prompt === 'string' && prompt.trim() && prompt.length <= 80000, '请提供 1 至 80,000 个字符的提示词。');
  const messages = [];
  if (system) messages.push({ role: 'system', content: system });
  messages.push({ role: 'user', content: prompt });
  return { model, messages };
}

async function requestChat({ endpoint, body, key, signal }) {
  const headers = { 'Content-Type': 'application/json' };
  if (key) headers.Authorization = 'Bearer ' + key;
  const deadline = AbortSignal.timeout(90000);
  const scope = AbortSignal.any([signal, deadline]);
  let result;
  try {
    const response = await fetch(endpoint, {
      method: 'POST', headers, body: JSON.stringify(body), redirect: 'manual', signal: scope,
    });
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status >= 300 && response.status < 400) throw new Error('服务返回了重定向，未跟随。请使用最终接口地址。');
      const tip = [401, 403].includes(response.status) ? '请核对密钥与模型权限。'
        : response.status === 429 ? '请检查额度或稍后重试。' : '请核对地址、模型和输入长度。';
      throw new Error('服务返回 HTTP ' + response.status + '。' + tip);
    }
    const chunks = [];
    let length = 0;
    for await (const chunk of response.body) {
      length += chunk.byteLength;
      if (length > MAX_RESPONSE_BYTES) throw new Error('服务返回的数据超过 1 MiB。');
      chunks.push(chunk);
    }
    try { result = JSON.parse(Buffer.concat(chunks).toString('utf8'))?.choices?.[0]?.message?.content; }
    catch { /* Validate the response shape without echoing the provider response. */ }
  } catch (error) {
    if (signal.aborted) throw new Error('调用已取消。');
    if (deadline.aborted) throw new Error('AI 服务在 90 秒内没有完成响应。');
    if (error.message.startsWith('服务返回')) throw error;
    throw new Error('无法连接 AI 服务。请检查网络和接口地址。');
  }
  check(typeof result === 'string' && result.trim(), '服务未返回有效的 Chat Completions 文本。请核对模型和接口。');
  check(result.length <= 80000, '模型回复超过 80,000 个字符，请缩短要求。');
  return key ? result.replaceAll(key, '[已隐藏密钥]') : result;
}

module.exports = { createAISettings, chatBody, requestChat, normalizeEndpoint };
