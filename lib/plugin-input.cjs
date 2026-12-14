'use strict';

const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const path = require('node:path');
const { securePath, fileVersion } = require('./library.cjs');
const { workerJob } = require('./worker-job.cjs');

class ChangedDocument extends Error {
  constructor() { super('文献或路径已变更，请关闭窗口并按 F5 刷新文献库后重试。'); }
}

async function readDocument({ root, fileVersions }, relative, extension, maxBytes) {
  const file = await securePath(root, relative, [extension]);
  if (path.relative(path.resolve(root, relative), file)) throw new ChangedDocument();
  const expected = fileVersions?.get(relative);
  const verify = stat => {
    if (!stat.isFile() || stat.nlink !== 1n || fileVersion(stat) !== expected) throw new ChangedDocument();
  };
  verify(await fs.lstat(file, { bigint: true }));
  const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
  try {
    const stat = await handle.stat({ bigint: true });
    verify(stat);
    if (stat.size > maxBytes) throw new RangeError();
    const data = new Uint8Array(Number(stat.size));
    let at = 0;
    while (at < data.length) {
      const { bytesRead } = await handle.read(data, at, data.length - at, at);
      if (!bytesRead) throw new ChangedDocument();
      at += bytesRead;
    }
    verify(await handle.stat({ bigint: true }));
    return data;
  } finally { await handle.close(); }
}

function bodyOfNote(data) {
  const content = new TextDecoder('utf-8', { fatal: true }).decode(data);
  const lines = content.split(/\r?\n/);
  if (lines[0]?.trim() !== '---') return content.trim();
  const end = lines.findIndex((line, i) => i > 0 && /^(---|\.\.\.)\s*$/.test(line));
  if (end === -1) throw new Error('属性区未闭合。');
  return lines.slice(end + 1).join('\n').trim();
}

async function extractPdf(data, signal) {
  const task = workerJob('pdf-worker.cjs', data.buffer, signal, {
    transferList: [data.buffer], memory: 256, timeout: 20000,
  });
  try { return await task.step(); }
  finally { task.stop(); }
}

async function pluginInput({ library, paper }, permissions, signal) {
  const { title, authors, year, journal, doi, tags } = paper;
  const input = { paper: { title, authors, year, journal, doi, tags } };
  const notices = [];
  if (permissions.includes('note') && paper.notePath) {
    try {
      const data = await readDocument(library, paper.notePath, '.md', 2 * 1024 * 1024);
      const note = bodyOfNote(data);
      input.note = note.slice(0, 60000);
      notices.push(note.length > 60000 ? '阅读卡仅截取前 60,000 个字符。' : '阅读卡正文 ' + note.length + ' 字符。');
    } catch (error) {
      if (error instanceof ChangedDocument) throw error;
      notices.push(error instanceof RangeError ? '阅读卡超过 2 MiB，已跳过。' : '无法读取阅读卡正文，请检查文件和属性区。');
    }
  }
  signal.throwIfAborted();
  if (permissions.includes('pdf') && paper.pdfPath) {
    try {
      const data = await readDocument(library, paper.pdfPath, '.pdf', 32 * 1024 * 1024);
      const result = await extractPdf(data, signal);
      if (result.error) notices.push(result.error);
      else if (!result.text) notices.push('没有提取到 PDF 文字。扫描件请先做 OCR，或使用阅读卡。');
      else {
        input.pdfText = result.text;
        notices.push('PDF 读取 ' + result.pages + '/' + result.total + ' 页，' + result.text.length +
          ' 字符。' + (result.truncated ? '正文已截断，结果仅覆盖已读取部分。' : ''));
      }
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof ChangedDocument) throw error;
      notices.push(error instanceof RangeError ? 'PDF 超过 32 MiB，已跳过。' : 'PDF 读取失败或超时，请检查文件。');
    }
  }
  if (JSON.stringify(input.paper).length > 64000) throw new Error('文献基本信息过长，请检查阅读卡属性。');
  return { input, notices };
}

module.exports = { pluginInput };
