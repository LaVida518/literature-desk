'use strict';

const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const path = require('node:path');
const { readPluginFile, check, object, text, identifier, MAX_FILES } = require('./plugins.cjs');

const EXAMPLES = ['ai-summary.js', 'citation.js'];
const PERMISSIONS = ['note', 'pdf', 'ai'];

function parseHeader(source) {
  const match = /^\/\/[ \t]*@literature-desk[ \t]+([^\r\n]+)(?:\r?\n|$)/u.exec(source);
  check(match, '首行需要 // @literature-desk 和一行 JSON 声明');
  let header;
  try { header = JSON.parse(match[1]); }
  catch { throw new Error('首行需要有效的 JSON 声明'); }
  object(header, ['apiVersion', 'id', 'name', 'description', 'permissions']);
  check(header.apiVersion === 2, '代码插件需要 apiVersion 2');
  const { permissions = [] } = header;
  check(Array.isArray(permissions) && permissions.every(p => PERMISSIONS.includes(p)) &&
    permissions.length === new Set(permissions).size, '权限仅支持 note、pdf、ai，各写一次');
  return {
    id: identifier(header.id), name: text(header.name, 48),
    description: header.description === undefined ? '' : text(header.description, 200),
    permissions,
  };
}

async function ensureDirectory(directory) {
  await fs.mkdir(directory, { recursive: true });
  check((await fs.lstat(directory)).isDirectory(), '插件目录不能是链接');
}

// Discovery reads the declaration and computes a revision. It never evaluates user code.
async function listCodePlugins(directory) {
  const plugins = [], warnings = [];
  try {
    await ensureDirectory(directory);
    const names = (await fs.readdir(directory)).filter(f => /\.js$/i.test(f)).sort();
    if (names.length > MAX_FILES) warnings.push('仅检查文件名排序最前的 64 个 JS 文件。');
    for (const filename of names.slice(0, MAX_FILES)) {
      try {
        const { buffer, digest } = await readPluginFile(path.join(directory, filename));
        let source;
        try { source = new TextDecoder('utf-8', { fatal: true }).decode(buffer); }
        catch { throw new Error('需要 UTF-8 编码的 JS 文件'); }
        const plugin = parseHeader(source);
        check(!plugins.some(item => item.id === plugin.id), '代码插件 ID 重复，已保留先加载的插件');
        plugins.push({ ...plugin, filename, digest });
      } catch (error) { warnings.push(filename + '：' + (error.code || error.message)); }
    }
  } catch (error) { warnings.push('无法读取插件目录：' + (error.code || error.message)); }
  return { plugins, warnings };
}

async function resolveCodePlugin(directory, { id, digest }) {
  const { plugins } = await listCodePlugins(directory);
  const plugin = plugins.find(p => p.id === id);
  const changed = '插件已变更或被移除。请刷新列表，核对权限后重新运行。';
  check(plugin && plugin.digest === digest, changed);
  const file = await readPluginFile(path.join(directory, plugin.filename));
  check(file.digest === digest, changed);
  return { ...plugin, source: new TextDecoder().decode(file.buffer) };
}

async function installExamples(directory) {
  await ensureDirectory(directory);
  const added = [];
  for (const name of EXAMPLES) {
    try {
      await fs.copyFile(path.join(__dirname, '..', 'examples', name), path.join(directory, name), constants.COPYFILE_EXCL);
      added.push(name);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
  return added;
}

module.exports = { listCodePlugins, resolveCodePlugin, installExamples };
