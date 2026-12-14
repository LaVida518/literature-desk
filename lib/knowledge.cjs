const fs = require('node:fs/promises');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
// The standalone bundle is also copied by the desktop packaging script.
const MarkdownIt = require('../node_modules/markdown-it/dist/browser/markdown-it.umd.min.js');

const BOOK_PATH = '知识库.md';
const INDEX_PATH = 'materials.json';
const OPEN_EXTENSIONS = new Set(['.md', '.pdf', '.txt', '.csv', '.tsv', '.xlsx', '.xls', '.ods', '.json', '.zip', '.png', '.jpg', '.jpeg', '.webp']);
const markdown = new MarkdownIt({ html: false, linkify: false });
// Parse every authored destination, then enforce our own protocol and path policy.
markdown.validateLink = () => true;

function plainText(value) {
  const tokens = markdown.parseInline(value || '', {});
  const text = (children) => (children || []).map(token => token.type === 'image' ? token.content : token.children ? text(token.children) : ['text', 'code_inline'].includes(token.type) ? token.content : ['softbreak', 'hardbreak'].includes(token.type) ? ' ' : '').join('');
  return text(tokens).replace(/\s+/g, ' ').trim();
}

function parseKnowledgeBook(source, bookPath = BOOK_PATH, warnings = []) {
  const lines = source.replace(/^\uFEFF/, '').split(/\r?\n/);
  const tokens = markdown.parse(source, {});
  const codeLines = new Set();
  for (const token of tokens) if (['fence', 'code_block'].includes(token.type) && token.map) {
    for (let line = token.map[0]; line < token.map[1]; line++) codeLines.add(line);
  }
  const headings = tokens.filter(token => token.type === 'heading_open').map(token => ({
    line: token.map[0], level: Number(token.tag.slice(1)), title: plainText(lines[token.map[0]].replace(/^\s*#{1,6}\s+/, '').replace(/\s+#+\s*$/, '')),
  }));
  const anchors = [];
  const seen = new Set();
  lines.forEach((line, index) => {
    if (codeLines.has(index)) return;
    const match = line.match(/^\s*<a\s+id=["']([^"'<>\s]+)["']\s*>\s*<\/a>\s*$/i);
    if (!match) return;
    if (seen.has(match[1])) { warnings.push(`学习本锚点重复：${match[1]}，仅展示第一次出现的知识卡。`); return; }
    seen.add(match[1]);
    anchors.push({ id: match[1], line: index });
  });
  return anchors.map((anchor, index) => {
    let end = anchors[index + 1]?.line ?? lines.length;
    const sectionHeadings = headings.filter(heading => heading.line > anchor.line && heading.line < end);
    const titleHeading = sectionHeadings.find(heading => !/^\d+(?:\.\d+)*[.、\s]/u.test(heading.title));
    const previousHeading = headings.filter(heading => heading.line < anchor.line).at(-1);
    const entryLevel = titleHeading?.level || previousHeading?.level || 4;
    if (anchor.id === 'top') {
      // The introductory chapter belongs to the navigation; the next card's
      // chapter heading does not. This also retains all five navigation views.
      const chapter = sectionHeadings.find(heading => heading.level === 2 && /(?:概念|术语).*库/u.test(heading.title));
      if (chapter) end = chapter.line;
    } else {
      const boundary = sectionHeadings.find(heading => heading !== titleHeading && heading.level <= entryLevel);
      if (boundary) end = boundary.line;
    }
    const body = lines.slice(anchor.line + 1, end).join('\n').trim();
    const bodyLines = body.split('\n');
    const firstContent = bodyLines.find(line => line.trim() && !/^---+$/.test(line.trim())) || anchor.id;
    const title = titleHeading && titleHeading.line < end ? titleHeading.title : plainText(firstContent);
    const metadataLine = bodyLines.find(line => /^\s*\*\*标签[：:]\*\*/u.test(line)) || bodyLines.find(line => /^\s*`[^`]*[｜|][^`]*`\s*$/u.test(line)) || '';
    const metadata = plainText(metadataLine.replace(/^\s*\*\*标签[：:]\*\*\s*/u, ''));
    const summaryLine = bodyLines.find(line => /^\s*(?:[-*]\s+)?\*\*(?:白话[^：:。*]*|一句话[^：:。*]*|定义|核心结论|总原则|直观理解|先看问题)[：:。]\*\*\s*\S/u.test(line))
      || bodyLines.find(line => /^\s*(?:白话|通俗说|直观地说)/u.test(line))
      || bodyLines.find(line => line.trim() && !/^\s*(?:#|<a\b|---+|\||```|~~~|\*\*(?:记录日期|最近更新|来源锚点|标签)[：:。])/u.test(line) && line !== metadataLine && plainText(line) !== title) || '';
    const parentHeading = headings.filter(heading => heading.line < anchor.line && heading.level < entryLevel).at(-1);
    const category = anchor.id === 'top' ? '导览' : (parentHeading?.title || '知识卡').replace(/^\d+(?:\.\d+)*[.、]?\s*/u, '');
    return { id: anchor.id, title, category, metadata, summary: plainText(summaryLine).slice(0, 240), body, line: anchor.line + 1, path: bookPath };
  });
}

function withinRoot(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function validLocalPath(value) {
  if (typeof value !== 'string' || !value || /[\x00-\x1f\x7f]/u.test(value) || /^[\\/]{2}/u.test(value)) throw new Error('不支持远程共享、设备路径或无效的本地路径。');
  // Reject alternate data streams and drive-relative paths on Windows.
  const withoutDrive = value.replace(/^[A-Za-z]:[\\/]/u, '');
  if (withoutDrive.includes(':')) throw new Error('本地文件路径无效。');
}

async function knowledgeRoot(root) {
  validLocalPath(root);
  if (!path.isAbsolute(root)) throw new Error('知识库必须使用绝对文件夹路径。');
  const real = await fs.realpath(root);
  validLocalPath(real);
  if (!(await fs.stat(real)).isDirectory()) throw new Error('知识库路径不是文件夹。');
  return real;
}

async function checkedFile(roots, candidate, extensions = null) {
  validLocalPath(candidate);
  const absolute = path.resolve(candidate);
  if (!roots.some(root => withinRoot(root, absolute))) throw new Error('该链接超出知识库及当前文献库范围，未打开原文件。');
  let real;
  try { real = await fs.realpath(absolute); }
  catch (error) { if (error.code === 'ENOENT') throw new Error('原文件不存在，请检查知识库中的来源路径。'); throw error; }
  validLocalPath(real);
  if (!roots.some(root => withinRoot(root, real))) throw new Error('文件链接指向知识库及当前文献库之外，未打开原文件。');
  if (!(await fs.stat(real)).isFile()) throw new Error('该链接不是可阅读的文件。');
  if (extensions && (!extensions.has(path.extname(absolute).toLowerCase()) || !extensions.has(path.extname(real).toLowerCase()))) throw new Error('不支持打开此文件类型。');
  return real;
}

function indexedPath(root, relative) {
  validLocalPath(relative);
  if (path.isAbsolute(relative) || /^[A-Za-z]:/u.test(relative)) throw new Error('资料索引必须使用知识库内的相对路径。');
  const absolute = path.resolve(root, relative);
  if (!withinRoot(root, absolute)) throw new Error('资料索引路径超出知识库范围。');
  return absolute;
}

async function readKnowledge(root) {
  const result = { root, bookPath: BOOK_PATH, entries: [], materials: [], warnings: [] };
  try { result.root = await knowledgeRoot(root); }
  catch (error) { result.warnings.push(`无法读取知识库：${error.message}`); return result; }
  try {
    const book = await checkedFile([result.root], path.join(result.root, BOOK_PATH), new Set(['.md']));
    result.entries = parseKnowledgeBook(await fs.readFile(book, 'utf8'), BOOK_PATH, result.warnings);
    if (!result.entries.length) result.warnings.push('学习本中没有可识别的知识卡锚点。');
  } catch (error) { result.warnings.push(`无法读取学习本：${error.message}`); }
  try {
    const indexFile = await checkedFile([result.root], path.join(result.root, INDEX_PATH), new Set(['.json']));
    const index = JSON.parse((await fs.readFile(indexFile, 'utf8')).replace(/^\uFEFF/, ''));
    if (!Array.isArray(index.items)) throw new Error('资料索引缺少 items 列表。');
    const ids = new Set();
    for (const item of index.items) {
      if (!item || typeof item.id !== 'string' || !item.id.trim() || ids.has(item.id) || typeof item.path !== 'string') {
        result.warnings.push('资料索引中存在缺少 ID、路径或 ID 重复的条目，已跳过。');
        continue;
      }
      ids.add(item.id);
      try { indexedPath(result.root, item.path); }
      catch (error) { result.warnings.push(`${item.id}：${error.message}`); continue; }
      result.materials.push({ ...item, title: typeof item.title === 'string' ? item.title : item.id });
    }
  } catch (error) { result.warnings.push(`无法读取资料索引：${error.message}`); }
  return result;
}

function requireId(payload, key) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || typeof payload[key] !== 'string' || !payload[key] || payload[key].length > 300) throw new Error('知识条目标识无效。');
  return payload[key];
}

function requireMaterial(knowledge, id) {
  const item = knowledge.materials.find(material => material.id === id);
  if (!item) throw new Error('资料已不存在或未登记在当前知识库索引中，请刷新后重试。');
  return item;
}

async function materialBody(knowledge, item) {
  const file = await checkedFile([knowledge.root], indexedPath(knowledge.root, item.path), new Set(['.md']));
  return { body: await fs.readFile(file, 'utf8'), path: item.path, title: item.title };
}

async function readKnowledgeMaterial(root, payload) {
  const id = requireId(payload, 'id');
  const knowledge = await readKnowledge(root);
  return materialBody(knowledge, requireMaterial(knowledge, id));
}

function normalizedHref(href) {
  return markdown.normalizeLink(href.trim().replace(/^<([\s\S]*)>$/u, '$1'));
}

function sourceLinks(body) {
  const found = new Set();
  const walk = tokens => { for (const token of tokens) {
    if (token.type === 'link_open') found.add(normalizedHref(token.attrGet('href')));
    if (token.children) walk(token.children);
  } };
  walk(markdown.parse(body, {}));
  return found;
}

function localDestination(href, baseFile) {
  let filePart = href;
  let fragment = '';
  const hash = filePart.indexOf('#');
  if (hash !== -1) { fragment = filePart.slice(hash + 1); filePart = filePart.slice(0, hash); }
  try { fragment = decodeURIComponent(fragment); } catch { throw new Error('来源链接的锚点编码无效。'); }
  let candidate;
  if (/^file:/i.test(filePart)) {
    let url;
    try { url = new URL(filePart); } catch { throw new Error('文件链接无效。'); }
    if (url.hostname && url.hostname !== 'localhost') throw new Error('不支持打开远程共享文件。');
    if (url.search) throw new Error('文件链接不能包含查询参数。');
    try { candidate = fileURLToPath(url); } catch { throw new Error('文件链接无效。'); }
  } else {
    try { filePart = decodeURIComponent(filePart); } catch { throw new Error('来源链接的路径编码无效。'); }
    if (!filePart) candidate = baseFile;
    else {
      validLocalPath(filePart);
      candidate = path.isAbsolute(filePart) ? filePart : path.resolve(path.dirname(baseFile), filePart);
    }
  }
  return { candidate, fragment };
}

// Resolve only; Electron owns the actual user-triggered opening operation.
async function resolveKnowledgeSource(root, payload, libraryRoot = null) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || Boolean(payload.entryId) === Boolean(payload.materialId)) throw new Error('请选择一张知识卡或一项资料。');
  const knowledge = await readKnowledge(root);
  const roots = [await knowledgeRoot(knowledge.root)];
  if (libraryRoot) roots.push(await knowledgeRoot(libraryRoot));
  let context;
  let body;
  if (payload.entryId) {
    const id = requireId(payload, 'entryId');
    context = knowledge.entries.find(entry => entry.id === id);
    if (!context) throw new Error('知识卡已不存在，请刷新后重试。');
    body = context.body;
  } else {
    context = requireMaterial(knowledge, requireId(payload, 'materialId'));
  }
  const baseFile = indexedPath(knowledge.root, context.path);
  if (payload.href === undefined) return { path: await checkedFile(roots, baseFile, OPEN_EXTENSIONS) };
  if (typeof payload.href !== 'string' || !payload.href.trim() || payload.href.length > 12000 || /[\x00-\x1f\x7f]/u.test(payload.href)) throw new Error('来源链接无效。');
  const href = normalizedHref(payload.href);
  if (body === undefined && path.extname(context.path).toLowerCase() === '.md') body = (await materialBody(knowledge, context)).body;
  const authorized = sourceLinks(body || '');
  if (typeof context.source_url === 'string') authorized.add(normalizedHref(context.source_url));
  if (!authorized.has(href)) throw new Error('该链接不属于当前知识卡或资料的来源，未打开。');
  if (/^https?:/i.test(href)) {
    const url = new URL(href);
    if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password) throw new Error('网页来源链接无效。');
    return { url: url.href };
  }
  if (/^[A-Za-z][A-Za-z\d+.-]*:/u.test(href) && !/^file:/i.test(href) && !/^[A-Za-z]:[\\/]/u.test(href)) throw new Error('仅支持网页来源和获准的本地文档。');
  const { candidate, fragment } = localDestination(href, baseFile);
  const file = await checkedFile(roots, candidate, OPEN_EXTENSIONS);
  const book = path.join(knowledge.root, BOOK_PATH);
  if (path.relative(book, file) === '') {
    const entryId = fragment || 'top';
    if (!knowledge.entries.some(entry => entry.id === entryId)) throw new Error('学习本中没有该知识卡锚点，请刷新后重试。');
    return { entryId };
  }
  if (path.extname(file).toLowerCase() === '.md') {
    const item = knowledge.materials.find(material => path.relative(indexedPath(knowledge.root, material.path), file) === '');
    if (item) return { materialId: item.id };
  }
  return { path: file, ...(fragment ? { fragment } : {}) };
}

module.exports = { BOOK_PATH, INDEX_PATH, parseKnowledgeBook, readKnowledge, readKnowledgeMaterial, resolveKnowledgeSource };
