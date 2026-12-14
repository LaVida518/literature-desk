const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { normalizeTag, normalizeTags, normalizeCollection } = require('./library.cjs');

function emptyLibrary(root = '') {
  return { root, overrides: {}, tagColors: {}, customTags: [], viewConfigs: {} };
}

function validViewKey(key) {
  return typeof key === 'string' && key.length > 0 && key.length <= 2048 && !/[\x00-\x1f\x7f]/u.test(key);
}

function validReadingPriority(value) {
  return Number.isInteger(value) && value >= 0 && value <= 5;
}

function normalizeViewConfig(config) {
  const validField = (field) => typeof field === 'string' && field.length > 0 && field.length <= 120 && !/[\x00-\x1f\x7f]/u.test(field);
  if (!config || typeof config !== 'object' || !Array.isArray(config.columns) || config.columns.length < 1 || config.columns.length > 64 || !config.columns.every(validField) || !validField(config.sortField) || !['asc', 'desc'].includes(config.sortDirection)) {
    throw new Error('视图配置无效：请选择 1–64 列及有效的排序字段。');
  }
  const result = { columns: [...new Set(config.columns)], sortField: config.sortField, sortDirection: config.sortDirection };
  if (config.columnWidths !== undefined) {
    const widths = config.columnWidths;
    if (!widths || typeof widths !== 'object' || Array.isArray(widths) || ![Object.prototype, null].includes(Object.getPrototypeOf(widths)) || Object.keys(widths).length > 256) throw new Error('列宽设置无效。');
    const normalized = {};
    for (const [field, width] of Object.entries(widths)) {
      if (!validField(field) || !Number.isFinite(width) || width < 64 || width > 2400) throw new Error('列宽设置无效。');
      setKey(normalized, field, Math.round(width));
    }
    if (Object.keys(normalized).length) result.columnWidths = normalized;
  }
  return result;
}

function normalizeLayout(layout) {
  const ranges = { sidebarWidth: [200, 440], inspectorWidth: [250, 600], folderRatio: [0, 1] };
  if (!layout || typeof layout !== 'object' || Array.isArray(layout)) throw new Error('面板尺寸设置无效。');
  const result = {};
  for (const [key, [min, max]] of Object.entries(ranges)) {
    if (!Number.isFinite(layout[key]) || layout[key] < min || layout[key] > max) throw new Error('面板尺寸设置无效。');
    result[key] = layout[key];
  }
  return result;
}

function setKey(object, key, value) {
  Object.defineProperty(object, key, { value, writable: true, enumerable: true, configurable: true });
}

async function atomicWrite(filePath, state) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const temporary = `${filePath}.${crypto.randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
    await fs.rename(temporary, filePath);
  } catch (error) {
    await fs.rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
}

class LibraryStore {
  constructor(filePath, options = {}) {
    this.filePath = filePath;
    this.state = { version: 1, lastRoot: null, libraries: {} };
    this.queue = Promise.resolve();
    this.write = options.writeAtomic || atomicWrite;
  }

  async load() {
    try {
      const parsed = JSON.parse(await fs.readFile(this.filePath, 'utf8'));
      if (parsed.version !== 1 || typeof parsed.libraries !== 'object' || !parsed.libraries || Array.isArray(parsed.libraries)) {
        throw new Error('标签数据格式不受支持');
      }
      if (parsed.lastRoot !== null && typeof parsed.lastRoot !== 'string') throw new Error('最近打开路径格式无效');
      for (const library of Object.values(parsed.libraries)) {
        if (!library || typeof library !== 'object' || !library.overrides || Array.isArray(library.overrides) || typeof library.overrides !== 'object' || !library.tagColors || Array.isArray(library.tagColors) || typeof library.tagColors !== 'object' || !Array.isArray(library.customTags)) {
          throw new Error('文献库标签数据格式无效');
        }
        for (const override of Object.values(library.overrides)) {
          if (!override || typeof override !== 'object' || Array.isArray(override) || !['tags', 'collections', 'readingPriority'].some((key) => Object.hasOwn(override, key)) || (Object.hasOwn(override, 'tags') && !Array.isArray(override.tags))) throw new Error('文献标签覆盖格式无效');
          if (Object.hasOwn(override, 'collections') && (!Array.isArray(override.collections) || override.collections.some((collection) => !normalizeCollection(collection)))) throw new Error('文献分类覆盖格式无效');
          if (Object.hasOwn(override, 'readingPriority') && !validReadingPriority(override.readingPriority)) throw new Error('待读星级格式无效，应为 0–5 的整数');
        }
        if (library.customCollections !== undefined && (!Array.isArray(library.customCollections) || library.customCollections.some((collection) => !normalizeCollection(collection)))) throw new Error('自定义分类格式无效');
        if (library.viewConfigs === undefined) library.viewConfigs = {};
        if (!library.viewConfigs || typeof library.viewConfigs !== 'object' || Array.isArray(library.viewConfigs)) throw new Error('文献视图配置格式无效');
        for (const [key, config] of Object.entries(library.viewConfigs)) {
          if (!validViewKey(key)) throw new Error('视图范围标识无效');
          normalizeViewConfig(config);
        }
      }
      this.state = parsed;
    } catch (error) {
      if (error.code !== 'ENOENT') throw new Error(`无法读取本地标签数据。原文件已保留：${error.message}`);
    }
    return this;
  }

  getState() { return structuredClone(this.state); }

  getLibrary(libraryId) {
    return structuredClone(Object.hasOwn(this.state.libraries, libraryId) ? this.state.libraries[libraryId] : emptyLibrary());
  }

  commit(mutate) {
    const operation = this.queue.then(async () => {
      const next = structuredClone(this.state);
      const result = mutate(next);
      await this.write(this.filePath, next);
      this.state = next;
      return structuredClone(result);
    });
    this.queue = operation.catch(() => {});
    return operation;
  }

  registerLibrary(libraryId, root) {
    return this.commit((state) => {
      if (!Object.hasOwn(state.libraries, libraryId)) setKey(state.libraries, libraryId, emptyLibrary(root));
      state.libraries[libraryId].root = root;
      state.lastRoot = root;
      return { lastRoot: root };
    });
  }

  updatePaper(libraryId, id, tags, groupTag) {
    return this.commit((state) => {
      const library = state.libraries[libraryId];
      if (!library || !Object.hasOwn(state.libraries, libraryId)) throw new Error('请先打开文献库。');
      const normalized = normalizeTags(tags);
      const group = normalizeTag(groupTag);
      const existing = Object.hasOwn(library.overrides, id) ? library.overrides[id] : {};
      const override = { ...existing, tags: normalized, groupTag: group && normalized.includes(group) ? group : null };
      setKey(library.overrides, id, override);
      return override;
    });
  }

  setReadingPriority(libraryId, id, readingPriority) {
    return this.commit((state) => {
      const library = state.libraries[libraryId];
      if (!library || !Object.hasOwn(state.libraries, libraryId)) throw new Error('请先打开文献库。');
      if (typeof id !== 'string' || !id) throw new Error('文献标识无效。');
      if (!validReadingPriority(readingPriority)) throw new Error('待读星级无效：请选择 1–5 星，或用 0 移出待读列表。');
      const existing = Object.hasOwn(library.overrides, id) ? library.overrides[id] : {};
      // A priority-only change must keep source tags and classifications live.
      const override = { ...existing, readingPriority };
      setKey(library.overrides, id, override);
      return override;
    });
  }

  setTagColor(libraryId, tag, color) {
    return this.commit((state) => {
      const library = state.libraries[libraryId];
      if (!library || !Object.hasOwn(state.libraries, libraryId)) throw new Error('请先打开文献库。');
      const normalized = normalizeTag(tag);
      if (!normalized || !/^#[\da-f]{6}$/i.test(color)) throw new Error('标签或颜色格式无效。');
      setKey(library.tagColors, normalized, color.toLowerCase());
      return { tag: normalized, color: color.toLowerCase() };
    });
  }

  createTag(libraryId, tag) {
    return this.commit((state) => {
      const library = state.libraries[libraryId];
      if (!library || !Object.hasOwn(state.libraries, libraryId)) throw new Error('请先打开文献库。');
      const normalized = normalizeTag(tag);
      if (!normalized) throw new Error('请输入有效标签（最多 120 个字符）。');
      library.customTags = normalizeTags([...library.customTags, normalized]);
      return { tag: normalized };
    });
  }

  createCollection(libraryId, collection) {
    return this.commit((state) => {
      const library = state.libraries[libraryId];
      if (!library || !Object.hasOwn(state.libraries, libraryId)) throw new Error('请先打开文献库。');
      const normalized = normalizeCollection(collection);
      if (!normalized) throw new Error('分类名称无效：最多 240 个字符，用 / 分隔层级，不能有空层级或 .、..。');
      library.customCollections = [...new Set([...(library.customCollections || []), normalized])];
      return { collection: normalized, customCollections: library.customCollections };
    });
  }

  // The pending list and the old path keys survive an interrupted file operation.
  // Only the final atomic settings write retires both.
  beginCollectionMove(libraryId, pending) {
    return this.commit(state => {
      const library = state.libraries[libraryId];
      if (library.pendingCollectionMove) throw new Error('有未完成的移动，请重新打开此库处理。');
      library.pendingCollectionMove = pending;
    });
  }

  cancelCollectionMove(libraryId, token) {
    return this.commit(state => {
      const library = state.libraries[libraryId];
      if (library.pendingCollectionMove?.token !== token) throw new Error('移动记录已改变。');
      delete library.pendingCollectionMove;
    });
  }

  bulkUpdatePapers(libraryId, papers, changes, movement = null) {
    return this.commit((state) => {
      const library = state.libraries[libraryId];
      if (!library || !Object.hasOwn(state.libraries, libraryId)) throw new Error('请先打开文献库。');
      if (!Array.isArray(papers) || !papers.length || papers.some((paper) => !paper || typeof paper.id !== 'string' || !paper.id || !Array.isArray(paper.tags))) throw new Error('请选择要批量修改的文献。');
      if (!changes || typeof changes !== 'object' || Array.isArray(changes)) throw new Error('批量操作无效。');
      const addTags = changes.addTags === undefined ? [] : changes.addTags;
      const addCollections = changes.addCollections === undefined ? [] : changes.addCollections;
      if (!Array.isArray(addTags) || addTags.length > 200 || addTags.some((tag) => !normalizeTag(tag))) throw new Error('标签列表无效，每篇最多支持 200 个标签。');
      if (!Array.isArray(addCollections) || addCollections.length > 200 || addCollections.some((collection) => !normalizeCollection(collection))) throw new Error('分类名称无效。');
      const tags = normalizeTags(addTags);
      const collections = [...new Set(addCollections.map(normalizeCollection))];
      if (!tags.length && !collections.length) throw new Error('请指定要添加的标签或分类。');
      if (movement) {
        if (library.pendingCollectionMove?.token !== movement.token) throw new Error('移动记录已改变。');
        delete library.pendingCollectionMove;
      }
      const updated = [];
      for (const paper of new Map(papers.map((paper) => [paper.id, paper])).values()) {
        const existing = Object.hasOwn(library.overrides, paper.id) ? library.overrides[paper.id] : {};
        const override = { ...existing };
        // Membership-only edits must keep source tags live until the user edits tags.
        if (tags.length) {
          const normalized = normalizeTags([...(Object.hasOwn(existing, 'tags') ? existing.tags : paper.tags), ...tags]);
          if (normalized.length > 200) throw new Error('标签列表无效，每篇最多支持 200 个标签。');
          const group = normalizeTag(Object.hasOwn(existing, 'groupTag') ? existing.groupTag : paper.groupTag);
          override.tags = normalized;
          override.groupTag = group && normalized.includes(group) ? group : null;
        }
        if (collections.length) override.collections = [...new Set([...(existing.collections || []), ...collections])];
        const id = movement?.ids.get(paper.id) ?? paper.id;
        if (paper.id !== id) {
          if (Object.hasOwn(library.overrides, id)) throw new Error('目标路径已有其他文献的标记。');
          delete library.overrides[paper.id];
        }
        setKey(library.overrides, id, override);
        updated.push({ id, override });
      }
      if (collections.length) library.customCollections = [...new Set([...(library.customCollections || []), ...collections])];
      return { updates: updated, customCollections: library.customCollections || [] };
    });
  }

  saveLayout(layout) {
    return this.commit((state) => {
      state.layout = normalizeLayout(layout);
      return state.layout;
    });
  }

  saveView(libraryId, key, config) {
    return this.commit((state) => {
      if (!Object.hasOwn(state.libraries, libraryId)) throw new Error('请先打开文献库。');
      if (!validViewKey(key)) throw new Error('视图范围标识无效。');
      const normalized = normalizeViewConfig(config);
      const library = state.libraries[libraryId];
      if (!library.viewConfigs) library.viewConfigs = {};
      setKey(library.viewConfigs, key, normalized);
      return normalized;
    });
  }
}

module.exports = { LibraryStore, atomicWrite };
