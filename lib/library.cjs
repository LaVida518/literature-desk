const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const YAML = require('yaml');
const { normalizeCollection } = require('./collection-name.js');

function canonicalRoot(root) {
  const resolved = path.resolve(root);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function libraryIdForRoot(root) {
  return crypto.createHash('sha256').update(canonicalRoot(root)).digest('hex').slice(0, 24);
}

function withinRoot(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

function relativeName(root, file) {
  return path.relative(root, file).split(path.sep).join('/');
}

async function securePath(root, relativePath, extensions = null) {
  if (typeof relativePath !== 'string' || !relativePath || relativePath.includes('\0') || path.isAbsolute(relativePath)) {
    throw new Error('文件路径无效。');
  }
  const absolute = path.resolve(root, relativePath);
  if (!withinRoot(root, absolute)) throw new Error('文件路径超出了当前文献库。');
  const real = await fs.realpath(absolute);
  if (!withinRoot(root, real)) throw new Error('文件链接指向了文献库之外。');
  const info = await fs.stat(real);
  if (!info.isFile()) throw new Error('所选路径不是文件。');
  if (extensions && !extensions.includes(path.extname(real).toLowerCase())) throw new Error('不支持该文件类型。');
  return real;
}

function normalizeTag(value) {
  if (typeof value !== 'string') return null;
  const tag = value.trim().replace(/^#+\s*/, '').trim();
  if (!tag || tag.length > 120 || /[\x00-\x1f\x7f#]/u.test(tag)) return null;
  return tag;
}

function normalizeTags(value) {
  const values = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[,，]/u) : [];
  return [...new Set(values.map(normalizeTag).filter(Boolean))];
}

function stringValue(value) {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}

function collectionNames(value) {
  const values = Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
  return [...new Set(values.filter((item) => typeof item === 'string')
    .map((item) => item.replace(/\\/g, '/').split('/').map((part) => part.trim()).filter(Boolean).join('/'))
    .filter(Boolean))];
}

function displayFields(metadata) {
  const fields = {};
  const known = new Set(['title', 'authors', 'author', 'year', 'journal', 'doi', 'tags', 'tag', 'pdf', 'collections']);
  const scalar = (value) => typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value));
  for (const [key, value] of Object.entries(metadata)) {
    if (!key || key.length > 100 || /[\x00-\x1f\x7f]/u.test(key) || known.has(key) || ['__proto__', 'constructor', 'prototype'].includes(key)) continue;
    if (scalar(value) || (Array.isArray(value) && value.every(scalar))) fields[key] = value;
  }
  return fields;
}

function parseNote(content, relativePath, warnings = []) {
  let body = content.replace(/^\uFEFF/, '');
  let metadata = {};
  const lines = body.split(/\r?\n/);
  if (lines[0]?.trim() === '---') {
    const end = lines.findIndex((line, index) => index > 0 && /^(---|\.\.\.)\s*$/.test(line));
    if (end === -1) {
      warnings.push(`${relativePath}：YAML 属性区未闭合，已保留原文件。`);
    } else {
      try {
        const doc = YAML.parseDocument(lines.slice(1, end).join('\n'), { uniqueKeys: true });
        if (doc.errors.length) throw doc.errors[0];
        const parsed = doc.toJS({ maxAliasCount: 50 });
        if (parsed !== null && (typeof parsed !== 'object' || Array.isArray(parsed))) throw new Error('属性区必须为键值对象');
        metadata = parsed || {};
        for (const warning of doc.warnings) warnings.push(`${relativePath}：${warning.message.split('\n')[0]}`);
      } catch (error) {
        warnings.push(`${relativePath}：无法解析 YAML 属性（${error.message.split('\n')[0]}），已保留原文件。`);
      }
      body = lines.slice(end + 1).join('\n');
    }
  }
  const visibleLines = [];
  let fence = null;
  for (const line of body.split(/\r?\n/)) {
    const match = line.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (match) {
      if (!fence) fence = match[1];
      else if (match[1][0] === fence[0] && match[1].length >= fence.length) fence = null;
      continue;
    }
    if (!fence) visibleLines.push(line);
  }
  const visible = visibleLines.join('\n').replace(/`[^`\n]*`/g, '');
  const inlineTags = [...visible.matchAll(/(?:^|[\s(（])#([\p{L}\p{N}_][\p{L}\p{N}_/-]*)/gu)]
    .map((match) => match[1]).filter((tag) => !/^\d+$/.test(tag));
  const heading = visible.match(/^#\s+(.+?)\s*#*\s*$/m)?.[1];
  const authorValue = metadata.authors ?? metadata.author;
  const authors = (Array.isArray(authorValue) ? authorValue : typeof authorValue === 'string' ? authorValue.split(/[;；]/u) : [])
    .map(stringValue).filter(Boolean);
  return {
    title: stringValue(metadata.title) || heading || path.basename(relativePath, path.extname(relativePath)),
    authors,
    year: stringValue(metadata.year),
    journal: stringValue(metadata.journal),
    doi: stringValue(metadata.doi),
    collections: collectionNames(metadata.collections),
    citekey: stringValue(metadata.citation_key ?? metadata.citekey ?? metadata['citation-key']),
    readingStatus: stringValue(metadata.reading_status ?? metadata.status),
    fields: displayFields(metadata),
    sourceTags: normalizeTags([...normalizeTags(metadata.tags ?? metadata.tag), ...inlineTags]),
    pdfReference: typeof metadata.pdf === 'string' ? metadata.pdf : null,
  };
}

function applyPaperOverride(paper, override) {
  const tags = override && Object.hasOwn(override, 'tags') ? normalizeTags(override.tags) : [...paper.sourceTags];
  const groupTag = normalizeTag(override?.groupTag);
  const collections = collectionNames([...(paper.collections || []), ...(override?.collections || [])]);
  return { ...paper, tags, collections, readingPriority: override?.readingPriority ?? 0, groupTag: groupTag && tags.includes(groupTag) ? groupTag : null };
}

// Kept in the main process. A stale UI must not move a replacement at a reused path.
function fileVersion(stat) {
  return [stat.dev, stat.ino, stat.birthtimeNs, stat.size, stat.mtimeNs].join(':');
}

async function scanLibrary(requestedRoot, saved = {}, { trackFiles = false, skipFiles } = {}) {
  if (typeof requestedRoot !== 'string' || !requestedRoot.trim() || !path.isAbsolute(requestedRoot)) {
    throw new Error('请选择文献库的绝对文件夹路径。');
  }
  const root = await fs.realpath(requestedRoot);
  if (!(await fs.stat(root)).isDirectory()) throw new Error('文献库路径不是文件夹。');
  const warnings = [];
  const folders = [];
  const fileVersions = new Map();
  const markdownFiles = [];
  const pdfFiles = [];
  async function walk(directory) {
    let entries;
    try { entries = await fs.readdir(directory, { withFileTypes: true }); }
    catch (error) { warnings.push(`${relativeName(root, directory) || '.'}：无法读取目录（${error.code || error.message}）。`); return; }
    entries.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        folders.push(relativeName(root, absolute));
        await walk(absolute);
      } else if (entry.isFile()) {
        const extension = path.extname(entry.name).toLowerCase();
        if ((extension !== '.md' && extension !== '.pdf') || /^readme\.md$/i.test(entry.name)) continue;
        const name = relativeName(root, absolute);
        if (skipFiles?.has(name)) continue;
        if (trackFiles) {
          try {
            const stat = await fs.lstat(absolute, { bigint: true });
            if (!stat.isFile() || stat.isSymbolicLink()) continue;
            fileVersions.set(name, fileVersion(stat));
          } catch (error) {
            warnings.push(name + '：无法读取文件状态（' + (error.code || error.message) + '）。');
            continue;
          }
        }
        (extension === '.md' ? markdownFiles : pdfFiles).push(name);
      }
    }
  }
  await walk(root);
  const key = (name) => process.platform === 'win32' ? name.toLowerCase() : name;
  const pdfByName = new Map(pdfFiles.map((name) => [key(name), name]));
  const consumedPdfs = new Set();
  const papers = [];
  for (const notePath of markdownFiles) {
    try {
      const absolute = await securePath(root, notePath, ['.md']);
      const content = await fs.readFile(absolute, 'utf8');
      const metadata = parseNote(content, notePath, warnings);
      let pdfPath = null;
      if (metadata.pdfReference) {
        let reference = metadata.pdfReference.trim().replace(/^\[\[|\]\]$/g, '').replace(/^<|>$/g, '');
        reference = reference.split('|')[0];
        try {
          if (path.isAbsolute(reference) || /^[a-z][a-z\d+.-]*:/i.test(reference)) throw new Error('PDF 属性必须为库内相对路径');
          const relative = relativeName(root, path.resolve(path.dirname(absolute), reference));
          const candidate = await securePath(root, relative, ['.pdf']);
          const candidateRelative = relativeName(root, candidate);
          if (pdfByName.has(key(candidateRelative))) pdfPath = pdfByName.get(key(candidateRelative));
          else throw new Error('PDF 被排除或未包含在当前文献库中');
        } catch (error) { warnings.push(`${notePath}：PDF 属性无效（${error.message}）。`); }
      }
      if (!pdfPath) pdfPath = pdfByName.get(key(notePath.replace(/\.md$/i, '.pdf'))) || null;
      if (pdfPath) consumedPdfs.add(pdfPath);
      const { pdfReference, ...fields } = metadata;
      const paper = { id: notePath, relativePath: notePath, folder: path.posix.dirname(notePath) === '.' ? '' : path.posix.dirname(notePath), ...fields, pdfPath, notePath };
      papers.push(applyPaperOverride(paper, saved.overrides?.[paper.id]));
    } catch (error) { warnings.push(`${notePath}：无法读取文件（${error.message}）。`); }
  }
  for (const pdfPath of pdfFiles) {
    if (consumedPdfs.has(pdfPath)) continue;
    const paper = {
      id: pdfPath, relativePath: pdfPath, folder: path.posix.dirname(pdfPath) === '.' ? '' : path.posix.dirname(pdfPath),
      title: path.basename(pdfPath, path.extname(pdfPath)), authors: [], year: '', journal: '', doi: '', sourceTags: [], pdfPath, notePath: null,
      collections: [], citekey: '', readingStatus: '', fields: {},
    };
    papers.push(applyPaperOverride(paper, saved.overrides?.[paper.id]));
  }
  papers.sort((a, b) => a.relativePath.localeCompare(b.relativePath, 'zh-CN'));
  const library = {
    root, libraryId: libraryIdForRoot(root), name: path.basename(root) || root, papers, folders,
    tagColors: { ...(saved.tagColors || {}) }, customTags: normalizeTags(saved.customTags), customCollections: collectionNames(saved.customCollections), warnings, scannedAt: new Date().toISOString(),
    fieldNames: [...new Set(papers.flatMap((paper) => Object.keys(paper.fields)))].sort((a, b) => a.localeCompare(b, 'zh-CN')),
    viewConfigs: structuredClone(saved.viewConfigs || {}),
  };
  if (trackFiles) Object.defineProperty(library, 'fileVersions', { value: fileVersions });
  return library;
}

module.exports = { scanLibrary, securePath, normalizeTag, normalizeTags, normalizeCollection, parseNote, applyPaperOverride, libraryIdForRoot, withinRoot, fileVersion };
