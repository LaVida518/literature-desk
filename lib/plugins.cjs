'use strict';

const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const path = require('node:path');
const { TextDecoder } = require('node:util');
const { BUILTIN, matchesFilter } = require('../renderer/plugin-rules.js');

const MAX_FILES = 64;
const MAX_BYTES = 64 * 1024;
const RESERVED = new Set(['__proto__', 'prototype', 'constructor']);

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function object(value, keys) {
  check(value && typeof value === 'object' && !Array.isArray(value), '需要 JSON 对象');
  check(Object.keys(value).every(key => keys.includes(key)), '含有不支持的属性');
}

function text(value, max) {
  check(typeof value === 'string' && value.trim() && value.length <= max &&
    !/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(value), '文本为空、过长或含控制字符');
  return value.trim();
}

function identifier(value) {
  check(typeof value === 'string' && /^[a-z][a-z0-9-]{0,47}$/.test(value) && !RESERVED.has(value), '标识符无效');
  return value;
}

function fieldName(value) {
  const key = text(value, 100);
  check(!RESERVED.has(key), '字段名无效');
  return key;
}

function filterRule(rule) {
  object(rule, ['id', 'label', 'field', 'op', 'value']);
  const { field, op, value } = rule;
  check(typeof field === 'string' && (BUILTIN.has(field) ||
    (field.startsWith('fields.') && fieldName(field.slice(7)) === field.slice(7))), '不支持的筛选字段');
  check(['missing', 'present', 'contains', 'equals'].includes(op), '不支持的筛选操作');
  const filter = { id: identifier(rule.id), label: text(rule.label, 48), field, op };
  if (op === 'contains' || op === 'equals') {
    filter.value = op === 'equals' && (typeof value === 'boolean' || Number.isFinite(value)) ? value : text(value, 240);
  } else check(!Object.hasOwn(rule, 'value'), '此操作不需要 value');
  return filter;
}

function comparisonGroup(group) {
  object(group, ['label', 'fields']);
  check(Array.isArray(group.fields) && group.fields.length && group.fields.length <= 16, '每组对比列需要 1 至 16 个字段');
  const fields = group.fields.map(fieldName);
  check(new Set(fields).size === fields.length, '对比列重复');
  return { label: text(group.label, 48), fields };
}

function manifest(data) {
  object(data, ['apiVersion', 'id', 'name', 'filters', 'comparisons']);
  check(data.apiVersion === 1, '只支持 apiVersion 1');
  const { filters = [], comparisons = [] } = data;
  check(Array.isArray(filters) && filters.length <= 16 && Array.isArray(comparisons) && comparisons.length <= 8,
    'filters 和 comparisons 必须是数组，最多各 16 项和 8 项');
  check(filters.length + comparisons.length > 0, '至少需要一项筛选或一组对比列');
  const plugin = {
    id: identifier(data.id), name: text(data.name, 48),
    filters: filters.map(filterRule), comparisons: comparisons.map(comparisonGroup),
  };
  check(new Set(plugin.filters.map(item => item.id)).size === filters.length, '筛选 id 重复');
  check(new Set(plugin.comparisons.map(item => item.label)).size === comparisons.length, '对比组名重复');
  return plugin;
}

async function readManifest(file) {
  const before = await fs.lstat(file);
  check(before.isFile() && before.nlink === 1, '仅支持普通文件，不加载链接');
  const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
  try {
    const stat = await handle.stat();
    check(stat.isFile() && stat.nlink === 1 && stat.dev === before.dev && stat.ino === before.ino, '文件已变更，请重试');
    check(stat.size <= MAX_BYTES, '插件文件超过 64 KiB');
    const buffer = Buffer.alloc(stat.size);
    const { bytesRead } = await handle.read(buffer, 0, stat.size, 0);
    check(bytesRead === stat.size, '文件已变更，请重试');
    let data;
    try { data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer)); }
    catch { throw new Error('需要有效的 UTF-8 JSON 文件'); }
    return manifest(data);
  } finally { await handle.close(); }
}

async function loadPlugins(directory) {
  const plugins = [];
  const warnings = [];
  try {
    await fs.mkdir(directory, { recursive: true });
    check((await fs.lstat(directory)).isDirectory(), '插件目录不能是链接');
    const files = (await fs.readdir(directory)).filter(name => /\.json$/i.test(name)).sort();
    if (files.length > MAX_FILES) warnings.push('仅检查文件名排序最前的 64 个 JSON 文件。');
    for (const name of files.slice(0, MAX_FILES)) {
      try {
        const plugin = await readManifest(path.join(directory, name));
        check(!plugins.some(item => item.id === plugin.id), '插件 id 重复，已保留先加载的插件');
        plugins.push(plugin);
      } catch (error) { warnings.push(`${name}：${error.code || error.message}`); }
    }
  } catch (error) { warnings.push(`无法载入插件目录：${error.code || error.message}`); }
  return { plugins, warnings };
}

module.exports = { loadPlugins, matchesFilter };
