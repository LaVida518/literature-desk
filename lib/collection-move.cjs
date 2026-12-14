const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { scanLibrary, withinRoot, fileVersion, libraryIdForRoot, applyPaperOverride } = require('./library.cjs');
const { folderForCollection } = require('./collection-name.js');
const { checkDirectory, saveWithFolder } = require('./collection-folder.cjs');

const key = name => process.platform === 'win32' ? name.toLowerCase() : name;
const relative = (root, file) => path.relative(root, file).split(path.sep).join('/');
const stale = () => new Error('文献或关联文件已经变化，请按 F5 刷新后重新选择。');
const collision = name => new Error('目标中有同名文件或本批文件重名（' + name + '）。请换个分类或先处理重名文件。');

// Paths originate from the library scan, never from renderer-supplied filenames.
// Validate them again when reading an interrupted operation from local settings.
function filePath(root, name) {
  if (typeof name !== 'string' || !/\.(?:pdf|md)$/i.test(name) || /[\\:\0]/.test(name) ||
      name.split('/').some(part => !part || part.startsWith('.')) || /^readme\.md$/i.test(path.posix.basename(name))) {
    throw new Error('文件路径无效。');
  }
  const file = path.join(root, name);
  if (!withinRoot(root, file) || relative(root, file) !== name) throw new Error('只能移动当前文献库内的文献。');
  return file;
}

async function resolveFolder(root, name, allowMissing = false) {
  let directory = (await checkDirectory(root, root)).real;
  const parts = name.split('/');
  for (const [i, part] of parts.entries()) {
    if (!part || part === '.') continue;
    if (part.startsWith('.') || /[\\:\0]/.test(part)) throw new Error('文件夹路径无效。');
    directory = path.join(directory, part);
    try { directory = (await checkDirectory(root, directory)).real; }
    catch (error) {
      if (!allowMissing || error.code !== 'ENOENT') throw error;
      return [relative(root, directory), ...parts.slice(i + 1)].join('/');
    }
  }
  return relative(root, directory);
}

async function inspect(root, name) {
  const file = filePath(root, name);
  await resolveFolder(root, path.posix.dirname(name));
  let stat;
  try { stat = await fs.lstat(file, { bigint: true }); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  if (stat.isSymbolicLink() || !stat.isFile() || path.relative(file, await fs.realpath(file)) !== '') {
    throw new Error('只支持普通文件，路径中有目录或链接（' + name + '）。');
  }
  return { file, version: fileVersion(stat), links: stat.nlink };
}

async function expectedFile(root, name, version) {
  const current = await inspect(root, name);
  if (!current || current.version !== version) throw stale();
  return current;
}

// A note can point into a subdirectory or to a sibling folder. Preserve the
// relative layout of that group instead of rewriting a single byte of the note.
function relativeGroup(files) {
  const parent = files[0].split('/').slice(0, -1);
  while (parent.length && files.some(file => !file.startsWith(parent.join('/') + '/'))) parent.pop();
  return files.map(file => file.split('/').slice(parent.length).join('/'));
}

async function planMove(library, selected, collection, saved) {
  const { root, fileVersions } = library;
  if (!fileVersions || saved.pendingCollectionMove) throw new Error('请重新打开文献库后再移动。');
  const folder = await resolveFolder(root, collection, true);
  const selectedIds = new Set(selected.map(p => p.id));
  const groups = new Map();
  for (const paper of selected) {
    const group = paper.pdfPath || paper.notePath;
    if (!groups.has(group)) groups.set(group, new Set());
    for (const name of [paper.pdfPath, paper.notePath]) if (name) groups.get(group).add(name);
  }
  const fileMap = new Map();
  const targets = new Set();
  const entries = [];
  const subfolders = new Set();
  const reserved = new Set(Object.keys(saved.overrides).map(key));
  for (const group of groups.values()) {
    const files = [...group];
    const tails = relativeGroup(files);
    for (const [i, from] of files.entries()) {
      const version = fileVersions.get(from);
      await expectedFile(root, from, version);
      const dir = path.posix.dirname(tails[i]);
      const dest = dir === '.' ? folder : await resolveFolder(root, folder + '/' + dir, true);
      const to = dest + '/' + path.posix.basename(from);
      const target = filePath(root, to);
      if (targets.has(key(to))) throw collision(to);
      targets.add(key(to));
      fileMap.set(from, to);
      if (key(from) === key(to)) continue;
      if (reserved.has(key(to))) throw new Error('目标位置有其他文献留下的标记（' + to + '），请更换目标文件夹。');
      try { await fs.lstat(target); throw collision(to); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      if (dir !== '.') subfolders.add(dir);
      entries.push({ from, to, version });
    }
  }
  for (const paper of library.papers) {
    if (!selectedIds.has(paper.id) && paper.pdfPath && fileMap.has(paper.pdfPath) &&
        fileMap.get(paper.pdfPath) !== paper.pdfPath) {
      throw new Error('有其他阅读卡共用这份 PDF（' + paper.pdfPath + '）。请同时选中相关文献，或只加入分类。');
    }
  }
  const ids = new Map(selected.map(p => [p.id, fileMap.get(p.id)]));
  const changed = selected.filter(p => [p.notePath, p.pdfPath].some(name => name && fileMap.get(name) !== name)).length;
  return { folder, fileMap, ids, entries, subfolders, changed };
}

// link() is exclusive: an existing destination cannot be replaced, even if it
// appears after preflight. Only remove a name while another verified link exists.
async function detach(root, remove, keep, version) {
  const other = await expectedFile(root, keep, version);
  const old = await expectedFile(root, remove, version);
  if (other.links < 2n || old.links < 2n) throw stale();
  await fs.unlink(old.file);
}

async function restore(root, entry) {
  const { from, to, version } = entry;
  // An in-place edit may change size/time during a move. Keep those bytes and
  // restore only the original file (same volume, file ID and creation time).
  const identity = value => value.split(':').slice(0, 3).join(':');
  const original = item => item && identity(item.version) === identity(version);
  const source = await inspect(root, from);
  let target;
  try { target = await inspect(root, to); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (source && !original(source)) throw stale();
  if (!original(target)) {
    if (!source) throw stale();
    return; // A different file at the destination is never ours to remove.
  }
  if (!source) await fs.link(target.file, filePath(root, from));
  await detach(root, to, from, target.version);
}

async function rollBack(root, store, libraryId, token, entries) {
  let failed = false;
  for (const entry of [...entries].reverse()) {
    try { await restore(root, entry); }
    catch { failed = true; }
  }
  if (!failed) {
    try { await store.cancelCollectionMove(libraryId, token); }
    catch { failed = true; }
  }
  if (failed) throw new Error('未能完整恢复。请保留两处文件、关闭占用文件的程序，再重新打开此库恢复。');
}

async function recoverCollectionMove(root, store, confirm) {
  const libraryId = libraryIdForRoot(root);
  const saved = store.getLibrary(libraryId);
  const pending = saved.pendingCollectionMove;
  if (!pending) return;
  const { token, folder, entries } = pending;
  if (saved.root !== root || typeof token !== 'string' || folderForCollection(folder) !== folder ||
      !Array.isArray(entries) || !entries.length) throw new Error('上次移动的记录无效，未改动文件。');
  const occupied = new Set();
  for (const { from, to, version } of entries) {
    filePath(root, from);
    filePath(root, to);
    if (!key(to).startsWith(key(folder) + '/') || path.posix.basename(from) !== path.posix.basename(to) ||
        typeof version !== 'string' || !/^\d+:\d+:-?\d+:\d+:-?\d+$/.test(version) ||
        key(from) === key(to) || occupied.has(key(from)) || occupied.has(key(to))) throw stale();
    occupied.add(key(from));
    occupied.add(key(to));
  }
  if (!await confirm({ root, folder, count: entries.length })) {
    throw new Error('已取消恢复，未改动文件。重新打开此库可继续恢复。');
  }
  await rollBack(root, store, libraryId, token, entries);
}

// Scan the prospective layout while original files still exist. Fail the
// whole batch if the scanner would merge two records or break a PDF pair.
async function checkLayout(library, plan, saved) {
  const skipFiles = new Set(plan.entries.map(e => e.from));
  const result = await scanLibrary(library.root, saved, { trackFiles: true, skipFiles });
  if (result.libraryId !== library.libraryId) throw stale();
  const byId = new Map(result.papers.map(p => [p.id, p]));
  const next = name => plan.fileMap.get(name) || name;
  for (const paper of library.papers) {
    const current = byId.get(next(paper.id));
    if (!current || current.pdfPath !== next(paper.pdfPath) || current.notePath !== next(paper.notePath)) {
      throw new Error('移动会改变文献与阅读卡的配对，或文献库已变化（' + paper.id + '）。请按 F5 刷新并检查同名文件和 PDF 引用。');
    }
  }
  if (result.papers.length !== library.papers.length) throw stale();
  for (const [from, to] of plan.fileMap) {
    if (result.fileVersions.get(to) !== library.fileVersions.get(from)) throw stale();
  }
  return result;
}

function moveError(error) {
  switch (error.code) {
    case 'EEXIST': return collision(path.basename(error.dest || error.path || ''));
    case 'ENOENT': case 'ENOTDIR': return stale();
    case 'EACCES': case 'EBUSY': return new Error('文件被占用或没有写入权限。请关闭阅读器后重试。');
    case 'EXDEV': case 'ENOSYS': case 'ENOTSUP': case 'EOPNOTSUPP':
      return new Error('此位置不支持安全移动。请在支持硬链接的同一磁盘分区中操作，或仅加入分类。');
    case 'EPERM': return new Error('无法移动，文件可能被占用、只读或磁盘不支持硬链接。');
    case 'ENAMETOOLONG': return new Error('移动后的路径太长，请缩短分类名称。');
    case 'ENOSPC': return new Error('磁盘空间不足，无法完成移动。');
    default: return error;
  }
}

async function moveIntoCollection({ library, papers, changes, store, confirm }) {
  if (changes.moveFiles !== true || changes.addTags !== undefined || !Array.isArray(changes.addCollections) ||
      changes.addCollections.length !== 1 || !papers.length) throw new Error('移动时请选择文献和一个目标分类。');
  const { root, libraryId } = library;
  const collection = folderForCollection(changes.addCollections[0]);
  const saved = store.getLibrary(libraryId);
  let plan;
  try { plan = await planMove(library, papers, collection, saved); }
  catch (error) { throw moveError(error); }
  const { entries, ids, folder, changed, subfolders } = plan;
  if (entries.length && !await confirm({
    target: path.join(root, folder), changed, total: papers.length,
    sources: entries.map(e => e.from),
    pdfs: entries.filter(e => /\.pdf$/i.test(e.from)).length,
    notes: entries.filter(e => /\.md$/i.test(e.from)).length,
    nested: !!subfolders.size,
  })) return null;

  const result = await saveWithFolder(root, true, [collection], async (actual, ensureSubfolder) => {
    if (actual !== folder) throw stale();
    if (!entries.length) return { refreshed: library, saved: await store.bulkUpdatePapers(libraryId, papers, changes) };
    const token = randomUUID();
    const linked = [];
    for (const dir of subfolders) await ensureSubfolder(dir);
    await store.beginCollectionMove(libraryId, { token, folder, entries });
    try {
      for (const entry of entries) {
        const { from, to, version } = entry;
        const source = await expectedFile(root, from, version);
        await resolveFolder(root, path.posix.dirname(to));
        await fs.link(source.file, filePath(root, to));
        linked.push(entry);
        await expectedFile(root, to, version);
      }
      const refreshed = await checkLayout(library, plan, saved);
      for (const { from, to, version } of entries) await detach(root, from, to, version);
      for (const { to, version } of entries) await expectedFile(root, to, version);
      const updated = await store.bulkUpdatePapers(libraryId, papers, changes, { token, ids });
      return { refreshed, saved: updated };
    } catch (error) {
      await rollBack(root, store, libraryId, token, linked);
      throw moveError(error);
    }
  });
  const { refreshed, syncedFolder } = result;
  const updates = new Map(result.saved.updates.map(item => [item.id, item.override]));
  refreshed.papers = refreshed.papers.map(p => updates.has(p.id) ? applyPaperOverride(p, updates.get(p.id)) : p);
  refreshed.customCollections = result.saved.customCollections;
  if (library.catalogStatus) refreshed.catalogStatus = library.catalogStatus;
  return { refreshed, syncedFolder, movement: { ids: [...ids], count: changed, files: entries.length } };
}

module.exports = { moveIntoCollection, recoverCollectionMove };
