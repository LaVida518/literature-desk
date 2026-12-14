import { TagGraph, colorForTag, groupForPaper, groupLabel, UNTAGGED_GROUP } from './graph.js';
import { PaperTable, DEFAULT_VIEW } from './table.js';
import { PanelLayout } from './layout.js';
import { Tutorial } from './tutorial.js';
import { buildTagTree, visibleTagRows, matchesTagPath, groupedTags } from './tag-tree.js';
import { ReadingView } from './reading.js';
import { ComparisonView } from './comparison.js';
import { KnowledgeView } from './knowledge.js';
import { folderForCollection, normalizeCollection } from '../lib/collection-name.js';
import { matchesFilter } from './plugin-rules.js';
import { openPluginEditor } from './plugin-editor.js';
import { openCodePlugins, openAISettings } from './code-plugins.js';

const $ = id => document.getElementById(id);
const api = window.libraryDesk;
const state = { library: null, readingList: false, mode: 'collection', folder: '', tag: null, search: '', tagSearch: '', children: true, view: 'list', selected: null, busy: false, saving: false, dataDirectory: '' };
const collapsedFolders = new Map();
const expandedTags = new Map();
let toastTimer;
let batchAction = null;
let folderMenuOpen = false;
const viewRequests = new WeakMap();
const graph = new TagGraph($('graph'), { onSelect: selectPaper, onOpen: openPdf, onTagClick: setTag });
const table = new PaperTable($('list-panel'), { onSelect: selectPaper, onOpen: openPdf, onConfigChange: saveView, onSelectionChange: renderSelection, toolbarHost: $('table-tools') });
const reader = new ReadingView({ getNote: payload => api.getNote(payload), onPdf: openPdf, onKnowledge: options => knowledge.open(options) });
const knowledge = new KnowledgeView({ api, getPapers: () => state.library?.papers || [], onRead: openReading, onLocate: locateKnowledgePaper });
const comparison = new ComparisonView($('comparison-panel'), { onRead: openReading, onPdf: openPdf, onSelect: selectPaper });
let extensions = { plugins: [], warnings: [] };
const pluginFilters = new Map();
function applyPlugins(result) {
  extensions = result;
  pluginFilters.clear();
  for (const plugin of result.plugins) {
    for (const rule of plugin.filters) {
      const key = 'filter:' + plugin.id + ':' + rule.id;
      pluginFilters.set(key, { key, rule, label: plugin.name + ' · ' + rule.label });
    }
  }
  state.plugin = pluginFilters.get(state.plugin?.key) || null;
  comparison.setPlugins(result.plugins);
}
function pluginInfo() {
  const lines = extensions.plugins.map(p => p.name + ' (' + p.id + ')  ·  ' + p.filters.length + ' 项筛选，' + p.comparisons.length + ' 组对比列');
  if (!lines.length) lines.push('尚未加载插件。');
  if (extensions.warnings.length) lines.push('', '未加载的项目', ...extensions.warnings);
  lines.push('', '在「插件 → 新建或编辑插件」中修改筛选和对比列。也可在插件目录内修改 JSON 文件，再选择「重新加载插件」。');
  lines.push('在「插件 → 运行代码插件」中查看 JS 插件、权限和加载提示。');
  showInfo('本地插件 · 接口 v1', lines.join('\n'));
}
const layout = new PanelLayout({ save: value => api.saveLayout(value), onError: error => toast(`面板大小未能保存：${errorMessage(error)}`, true) });
const tutorial = new Tutorial({
  getContext: () => ({ hasLibrary: !!state.library, libraryName: state.library?.name || '', libraryRoot: state.library?.root || '', paperCount: state.library?.papers.length || 0, checkedCount: table.getCheckedIds().length, view: state.view, busy: state.busy || state.saving }),
  onAction: async action => {
    if (state.busy || state.saving) return;
    switch (action) {
      case 'open-library': await loadLibrary(); break;
      case 'reveal-library': if (state.library) await perform(() => api.revealLibrary(state.library.libraryId)); break;
      case 'refresh-library': await refreshLibrary(); break;
      case 'show-all':
        state.readingList = false; state.mode = 'collection'; state.folder = ''; state.tag = null; state.plugin = null; state.search = ''; state.children = true; state.view = 'list';
        $('search').value = ''; $('include-children').checked = true; table.clearChecked(); render(); $('search').focus(); break;
      case 'show-list': state.view = 'list'; render(); break;
      case 'show-graph': state.view = 'graph'; render(); break;
    }
  },
});
$('help-tutorial').addEventListener('click', () => tutorial.open());
$('new-papers').addEventListener('click', () => tutorial.open('new-papers'));
$('open-knowledge').addEventListener('click', () => knowledge.open());
function viewKey() { return `${state.readingList ? 'reading:' : ''}${state.mode}:${state.folder}`; }
async function saveView(config) {
  if (!state.library || state.busy) return;
  const library = state.library;
  const key = viewKey();
  if (!viewRequests.has(library)) viewRequests.set(library, new Map());
  const requests = viewRequests.get(library);
  const revision = (requests.get(key) || 0) + 1;
  requests.set(key, revision);
  const saved = await perform(() => api.saveView({ libraryId: library.libraryId, key, config }));
  if (state.library === library) {
    if (saved) { library.viewConfigs ||= {}; library.viewConfigs[key] = saved; }
    if (requests.get(key) === revision && viewKey() === key) render();
  }
  return saved;
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function toast(message, error = false) {
  clearTimeout(toastTimer);
  $('toast').textContent = message;
  $('toast').classList.toggle('error', error);
  $('toast').hidden = false;
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, error ? 6500 : 2800);
}
function errorMessage(error) { return String(error?.message || error).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''); }
async function perform(action, success) {
  try { const result = await action(); if (success) toast(success); return result; }
  catch (error) { toast(errorMessage(error), true); return undefined; }
}
function setBusy(busy, message) {
  state.busy = busy;
  document.querySelector('.app-shell').inert = busy;
  $('open-library').disabled = busy;
  $('welcome-open').disabled = busy;
  $('refresh').disabled = busy || !state.library;
  if (message) $('status').textContent = message;
}
async function loadLibrary(choose = true, root) {
  if (state.busy) return;
  setBusy(true, '正在读取文献与标签…');
  const result = await perform(() => choose ? api.chooseLibrary() : api.openLibrary(root));
  if (result) {
    state.library = result;
    state.readingList = false; state.folder = ''; state.tag = null; state.plugin = null; state.selected = null; state.search = '';
    $('search').value = '';
    $('tag-search').value = ''; state.tagSearch = '';
    render();
  }
  setBusy(false);
  updateStatus();
}
function inFolder(paper, folder = state.folder) {
  if (state.mode === 'collection') {
    if (!folder) return true;
    return (paper.collections || []).some(collection => collection === folder || (state.children && collection.startsWith(`${folder}/`)));
  }
  if (!folder) return state.children || !paper.folder;
  return paper.folder === folder || (state.children && paper.folder.startsWith(`${folder}/`));
}
function scopePapers() {
  if (!state.library) return [];
  const words = state.search.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  return state.library.papers.filter(paper => {
    if (state.readingList && !(paper.readingPriority > 0)) return false;
    if (!inFolder(paper) || (state.plugin && !matchesFilter(paper, state.plugin.rule))) return false;
    if (!words.length) return true;
    const text = [paper.title, ...(paper.authors || []), paper.year, paper.journal, paper.doi, paper.citekey, paper.readingStatus, paper.relativePath, ...paper.tags, ...Object.values(paper.fields || {})].join(' ').toLocaleLowerCase();
    return words.every(word => text.includes(word));
  });
}
function filteredPapers() {
  return scopePapers().filter(paper => !state.tag || (state.tag === UNTAGGED_GROUP ? !paper.tags.length : paper.tags.some(tag => matchesTagPath(tag, state.tag))));
}
function setTag(tag) { state.tag = state.tag === tag ? null : tag; render(); }
function selectedPaper() { return state.library?.papers.find(paper => paper.id === state.selected); }
function updateStatus() {
  if (!state.library) { $('status').textContent = '支持 PDF 与 Markdown 阅读卡'; return; }
  const catalog = state.library.catalogStatus;
  $('status').textContent = `文献库共 ${state.library.papers.length} 篇 · 修改自动保存` + (catalog ? catalog.state === 'error' ? ' · 目录更新失败，请查看读取提示' : ' · 目录自动更新' : '');
  const warnings = libraryWarnings();
  $('warnings-button').hidden = !warnings.length;
  $('warnings-button').textContent = `${warnings.length} 条读取提示`;
}
function libraryWarnings() {
  return [...(state.library?.warnings || []), ...(state.library?.catalogStatus?.state === 'error' ? [state.library.catalogStatus.message] : [])];
}
function buildFolderTree() {
  const root = { path: '', name: state.readingList ? '全部待读' : '全部文献', children: new Map() };
  const nodes = new Map([['', root]]);
  const assignments = state.mode === 'collection'
    ? [...state.library.papers.flatMap(paper => paper.collections || []), ...(state.library.customCollections || [])]
    : state.library.folders;
  for (const assignment of new Set(assignments)) {
    let parent = root;
    for (const name of assignment.split('/').filter(Boolean)) {
      const path = parent.path ? parent.path + '/' + name : name;
      if (!nodes.has(path)) {
        const node = { path, name, children: new Map() };
        nodes.set(path, node);
        parent.children.set(name, node);
      }
      parent = nodes.get(path);
    }
  }
  return { root, nodes };
}
function renderFolders(tree = buildFolderTree()) {
  const navigation = $('folders');
  const scrollTop = navigation.scrollTop;
  const kind = state.mode === 'collection' ? '分类' : '文件夹';
  const key = `${state.library.libraryId}:${state.mode}`;
  if (!collapsedFolders.has(key)) collapsedFolders.set(key, new Set());
  const collapsed = collapsedFolders.get(key);
  const fragment = document.createDocumentFragment();
  function appendNode(node, depth) {
    const path = node.path;
    const row = element('div', `folder-entry${state.folder === path ? ' active' : ''}`);
    row.style.paddingLeft = `${8 + Math.min(depth, 5) * 13}px`;
    if (path && node.children.size) {
      const expanded = !collapsed.has(path);
      const toggle = element('button', 'folder-toggle', expanded ? '▾' : '▸');
      toggle.type = 'button';
      toggle.dataset.toggleFolder = path;
      toggle.setAttribute('aria-expanded', String(expanded));
      toggle.setAttribute('aria-label', `${expanded ? '收起' : '展开'}${kind}：${path}`);
      toggle.title = `${expanded ? '收起' : '展开'}下级`;
      toggle.addEventListener('click', () => {
        if (collapsed.has(path)) collapsed.delete(path); else collapsed.add(path);
        // Disclosure changes navigation only; keep the current scope and detail intact.
        renderFolders(tree);
        [...navigation.querySelectorAll('[data-toggle-folder]')]
          .find(button => button.dataset.toggleFolder === path)?.focus({ preventScroll: true });
      });
      row.append(toggle);
    } else {
      const spacer = element('span', 'folder-toggle-spacer');
      spacer.setAttribute('aria-hidden', 'true');
      row.append(spacer);
    }
    const button = element('button', `folder-row${state.folder === path ? ' active' : ''}`);
    button.type = 'button';
    button.dataset.folder = path;
    button.title = path || state.library.root;
    button.setAttribute('aria-current', state.folder === path ? 'true' : 'false');
    button.append(element('span', 'folder-symbol'), element('span', 'folder-label', node.name));
    button.append(element('span', 'folder-count', state.library.papers.filter(paper => (!state.readingList || paper.readingPriority > 0) && inFolder(paper, path)).length));
    button.addEventListener('click', () => { state.folder = path; render(); });
    row.append(button);
    fragment.append(row);
    if (!path || !collapsed.has(path)) {
      const children = [...node.children.values()].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }));
      for (const child of children) appendNode(child, path ? depth + 1 : 0);
    }
  }
  appendNode(tree.root, 0);
  navigation.setAttribute('aria-label', `${state.readingList ? '待读' : '文献'}${kind}`);
  navigation.replaceChildren(fragment);
  navigation.scrollTop = scrollTop;
}
async function openFolderMenu(event) {
  event.preventDefault();
  if (!state.library || state.busy || state.saving || folderMenuOpen) return;
  const library = state.library;
  const mode = state.mode;
  const origin = event.target.closest('[data-folder], [data-toggle-folder]');
  const originPath = origin?.dataset.folder ?? origin?.dataset.toggleFolder ?? state.folder;
  folderMenuOpen = true;
  let action;
  try { action = await perform(() => api.showNavigationMenu(library.libraryId)); }
  finally { folderMenuOpen = false; }
  if (state.library !== library || state.mode !== mode || !['collapse-all', 'expand-all'].includes(action)) return;
  const tree = buildFolderTree();
  const collapsed = new Set();
  if (action === 'collapse-all') {
    for (const node of tree.nodes.values()) if (node.path && node.children.size) collapsed.add(node.path);
  }
  collapsedFolders.set(`${library.libraryId}:${mode}`, collapsed);
  // Disclosure changes only the navigation tree, never the reading scope or selection.
  renderFolders(tree);
  const rows = [...$('folders').querySelectorAll('[data-folder]')];
  let focusPath = originPath;
  let target = rows.find(row => row.dataset.folder === focusPath);
  while (!target && focusPath) {
    focusPath = focusPath.includes('/') ? focusPath.slice(0, focusPath.lastIndexOf('/')) : '';
    target = rows.find(row => row.dataset.folder === focusPath);
  }
  target?.focus({ preventScroll: true });
}
$('folder-section').addEventListener('contextmenu', openFolderMenu);
$('folder-section').addEventListener('keydown', event => {
  if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) openFolderMenu(event);
});
function renderTags() {
  const papers = scopePapers();
  const tree = buildTagTree(papers, state.library.customTags || []);
  const key = state.library.libraryId;
  if (!expandedTags.has(key)) expandedTags.set(key, new Set());
  const expanded = expandedTags.get(key);
  const searching = !!state.tagSearch.trim();
  const entries = visibleTagRows(tree, expanded, state.tagSearch);
  const fragment = document.createDocumentFragment();
  const navigation = $('tags');
  const scrollTop = navigation.scrollTop;
  function appendTag(tag, name, count, depth, actual, hasChildren = false, open = false) {
    const row = element('div', `tag-row${state.tag === tag ? ' active' : ''}${hasChildren ? ' tag-branch' : ''}`);
    row.style.paddingLeft = `${3 + Math.min(depth, 7) * 14}px`;
    if (hasChildren) {
      const toggle = element('button', 'tag-toggle', open ? '▾' : '▸');
      toggle.type = 'button';
      toggle.dataset.toggleTag = tag;
      toggle.setAttribute('aria-expanded', String(open));
      toggle.setAttribute('aria-label', `${open ? '收起' : '展开'}标签：${tag}`);
      toggle.title = searching ? '搜索中自动展开匹配路径；清空搜索后恢复' : `${open ? '收起' : '展开'}下级标签`;
      toggle.disabled = searching;
      toggle.addEventListener('click', () => {
        if (expanded.has(tag)) expanded.delete(tag); else expanded.add(tag);
        renderTags();
        [...navigation.querySelectorAll('[data-toggle-tag]')].find(node => node.dataset.toggleTag === tag)?.focus({ preventScroll: true });
      });
      row.append(toggle);
    } else {
      const spacer = element('span', 'tag-toggle-spacer');
      spacer.setAttribute('aria-hidden', 'true');
      row.append(spacer);
    }
    if (actual && tag !== UNTAGGED_GROUP) {
      const color = element('input', 'color-input');
      color.type = 'color'; color.value = colorForTag(tag, state.library.tagColors); color.title = `设置「${tag}」颜色`;
      color.setAttribute('aria-label', `设置 ${tag} 颜色`);
      color.addEventListener('change', async () => {
        if (state.busy) return;
        const library = state.library;
        const result = await perform(() => api.setTagColor({ libraryId: library.libraryId, tag, color: color.value }));
        if (result && state.library === library) { Object.defineProperty(library.tagColors, tag, { value: result.color, enumerable: true, configurable: true, writable: true }); render(); }
        else color.value = colorForTag(tag, library.tagColors);
      });
      row.append(color);
    } else {
      const mark = element('span', 'tag-category-mark', hasChildren ? '◇' : '·');
      mark.setAttribute('aria-hidden', 'true');
      row.append(mark);
    }
    const button = element('button', 'tag-filter');
    button.type = 'button'; button.dataset.tag = tag === UNTAGGED_GROUP ? '__untagged__' : tag;
    button.title = tag === UNTAGGED_GROUP ? '未添加任何标签的文献' : `${tag}${hasChildren ? '（包含下级标签）' : ''}`;
    button.setAttribute('aria-label', `筛选标签：${groupLabel(tag)}${hasChildren ? '，包含下级' : ''}`);
    button.setAttribute('aria-pressed', String(state.tag === tag));
    button.append(element('span', 'tag-label', name), element('span', 'tag-count', count));
    button.addEventListener('click', () => setTag(tag));
    row.append(button); fragment.append(row);
  }
  for (const { node, expanded: open } of entries) {
    appendTag(node.path, node.name, node.paperIds.size, node.depth, node.actual, !!node.children.size, open);
  }
  const untagged = papers.filter(paper => !paper.tags.length).length;
  const showUntagged = untagged && (!searching || groupLabel(UNTAGGED_GROUP).includes(state.tagSearch.trim()));
  if (showUntagged) appendTag(UNTAGGED_GROUP, groupLabel(UNTAGGED_GROUP), untagged, 0, false);
  if (!entries.length && !showUntagged) fragment.append(element('p', 'side-hint muted', searching ? '没有匹配的标签' : '当前范围没有标签'));
  navigation.replaceChildren(fragment);
  navigation.scrollTop = scrollTop;
}
function listScopeSummary() {
  const papers = state.library.papers.filter(paper => inFolder(paper));
  const kind = state.mode === 'collection' ? '分类' : '文件夹';
  const local = !!state.folder || (state.mode === 'folder' && !state.children);
  return {
    name: state.folder ? `“${state.folder}”${kind}` : local ? '根文件夹' : '文献库',
    all: papers.length,
    pending: papers.filter(paper => paper.readingPriority > 0).length,
    allLabel: `查看${local ? '本' + kind : ''}全部文献（${papers.length}）`,
  };
}
function listEmptyState() {
  const scope = listScopeSummary();
  const totalPending = state.library.papers.filter(paper => paper.readingPriority > 0).length;
  const actions = [];
  if (state.search || state.tag || state.plugin) actions.push({ id: 'empty-clear-filters', label: '清除筛选', onClick: clearListFilters });
  let message = scope.all ? `${scope.name}共有 ${scope.all} 篇文献，当前筛选条件没有匹配结果。` : `${scope.name}当前没有文献。`;
  if (state.readingList) {
    message = scope.pending
      ? `${scope.name}有 ${scope.pending} 篇待读，当前筛选条件没有匹配结果。`
      : `${scope.name}共有 ${scope.all} 篇文献，其中待读 0 篇。全库共 ${totalPending} 篇待读。`;
    actions.push({ id: 'empty-show-scope-all', label: scope.allLabel, onClick: () => showReadingList(false, { preserveScope: true }) });
    if (totalPending) actions.push({ id: 'empty-show-all-reading', label: `查看全部待读（${totalPending}）`, onClick: () => showReadingList(true) });
  }
  return { emptyMessage: message, emptyActions: actions };
}
function renderList(papers) {
  const fallback = state.readingList ? { ...DEFAULT_VIEW, columns: ['title', 'readingPriority', 'authors', 'year', 'journal', 'tags'] } : DEFAULT_VIEW;
  table.setData(papers, {
    config: state.library.viewConfigs?.[viewKey()] || fallback,
    readingList: state.readingList,
    ...(!papers.length ? listEmptyState() : {}),
    selectedId: state.selected, colors: state.library.tagColors, fieldNames: state.library.fieldNames || [], contextKey: JSON.stringify([state.library.libraryId, viewKey()]),
  });
}
function render() {
  const library = state.library;
  $('welcome').hidden = !!library;
  $('graph-panel').hidden = !library || state.view !== 'graph';
  $('list-panel').hidden = !library || state.view !== 'list';
  $('comparison-panel').hidden = !library || state.view !== 'comparison';
  $('table-tools').hidden = !library || state.view !== 'list';
  $('new-collection').hidden = state.mode !== 'collection';
  $('new-collection').disabled = !library;
  $('all-papers').disabled = !library;
  $('reading-list').disabled = !library;
  $('all-papers').classList.toggle('active', !state.readingList);
  $('reading-list').classList.toggle('active', state.readingList);
  $('all-papers').setAttribute('aria-pressed', String(!state.readingList));
  $('reading-list').setAttribute('aria-pressed', String(state.readingList));
  $('all-papers-count').textContent = library ? String(library.papers.length) : '0';
  $('reading-list-count').textContent = library ? String(library.papers.filter(paper => paper.readingPriority > 0).length) : '0';
  $('reading-list-hint').hidden = !library || !state.readingList;
  $('reading-list-sort-hint').hidden = state.view !== 'list';
  $('list-tab-label').textContent = state.readingList ? '待读列表' : '文献列表';
  $('collections-mode').textContent = state.readingList ? '待读分类' : '分类';
  $('folders-mode').textContent = state.readingList ? '待读文件夹' : '文件夹';
  $('search').disabled = !library; $('tag-search').disabled = !library; $('new-tag').disabled = !library;
  $('graph-tab').classList.toggle('active', state.view === 'graph');
  $('list-tab').classList.toggle('active', state.view === 'list');
  $('graph-tab').setAttribute('aria-pressed', String(state.view === 'graph'));
  $('list-tab').setAttribute('aria-pressed', String(state.view === 'list'));
  $('comparison-tab').classList.toggle('active', state.view === 'comparison');
  $('comparison-tab').setAttribute('aria-pressed', String(state.view === 'comparison'));
  if (!library) return;
  const folderTree = buildFolderTree();
  if (!folderTree.nodes.has(state.folder)) state.folder = '';
  $('show-scope-all').textContent = listScopeSummary().allLabel;
  $('show-scope-all').title = '保留当前分类或文件夹范围，退出待读筛选并清除筛选';
  $('export-bib').disabled = false;
  $('collections-mode').classList.toggle('active', state.mode === 'collection');
  $('folders-mode').classList.toggle('active', state.mode === 'folder');
  $('library-name').textContent = library.name; $('library-name').title = library.root;
  $('scope-eyebrow').textContent = [library.name, ...state.folder.split('/').slice(0, -1)].filter(Boolean).join(' / ');
  $('scope-title').textContent = state.readingList ? `我的待读${state.folder ? ' · ' + state.folder.split('/').at(-1) : ''}` : state.folder ? state.folder.split('/').at(-1) : '全部文献';
  $('scope-title').title = $('scope-title').textContent;
  $('scope-eyebrow').title = $('scope-eyebrow').textContent;
  const papers = filteredPapers();
  if (state.selected && !papers.some(p => p.id === state.selected)) state.selected = null;
  $('paper-count').textContent = `${papers.length} 篇`;
  $('scope-stats').textContent = `${papers.filter(p => p.pdfPath).length} 份 PDF · ${papers.filter(p => p.notePath).length} 张阅读卡 · ${new Set(papers.flatMap(p => p.tags)).size} 个标签`;
  $('filter-bar').hidden = !state.tag && !state.search && !state.plugin;
  $('active-plugin').hidden = !state.plugin;
  $('active-plugin').title = state.plugin ? '取消筛选 · ' + state.plugin.label : '';
  $('active-plugin').textContent = state.plugin ? state.plugin.label + '  ×' : '';
  $('active-tag').hidden = !state.tag;
  $('active-tag').title = state.tag ? groupLabel(state.tag) : '';
  $('active-tag').textContent = `${state.tag ? groupLabel(state.tag) : ''}  ×`;
  renderFolders(folderTree); renderTags(); renderList(papers); renderDetail(); renderSelection();
  if (state.view === 'graph') requestAnimationFrame(() => {
    graph.setData(papers, { colors: library.tagColors, selectedId: state.selected, showLinks: $('show-links').checked });
  });
  $('graph-empty').hidden = papers.length !== 0;
  updateStatus();
}
function selectPaper(id) {
  state.selected = id;
  renderDetail();
  graph.select(id);
  table.select(id);
}
function openReading(id) {
  const paper = state.library?.papers.find(p => p.id === id);
  if (!paper?.notePath) { toast('这篇文献还没有阅读卡。'); return; }
  reader.open(paper, state.library.libraryId);
}
function locateKnowledgePaper(id) {
  if (!state.library?.papers.some(paper => paper.id === id)) return;
  reader.dialog.close();
  state.readingList = false; state.mode = 'collection'; state.folder = ''; state.tag = null; state.plugin = null; state.search = ''; state.children = true; state.view = 'list';
  $('search').value = ''; $('include-children').checked = true;
  table.clearChecked(); state.selected = id; render();
  document.querySelector(`[data-paper-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'center' });
}
async function openPdf(id) {
  const paper = state.library?.papers.find(p => p.id === id);
  if (!paper) return;
  if (!paper.pdfPath) { selectPaper(id); toast('这篇文献没有关联 PDF，可查看阅读卡。'); return; }
  await perform(() => api.openPaper({ libraryId: state.library.libraryId, id, kind: 'pdf' }));
}
async function updatePaper(paper, changes) {
  if (state.busy || state.saving) return;
  state.saving = true;
  const library = state.library;
  $('detail-content').inert = true;
  const updated = await perform(() => api.updatePaper({ libraryId: library.libraryId, id: paper.id, tags: paper.tags, groupTag: paper.groupTag || null, ...changes }));
  state.saving = false; $('detail-content').inert = false;
  if (!updated || state.library !== library) return;
  const index = library.papers.findIndex(p => p.id === updated.id);
  if (index >= 0) library.papers[index] = updated;
  render(); toast('标签已保存');
}
async function setReadingPriority(paper, readingPriority) {
  if (state.busy || state.saving || paper.readingPriority === readingPriority) return;
  const library = state.library;
  state.saving = true;
  setBusy(true, '正在保存待读星级…');
  const updated = await perform(() => api.setReadingPriority({ libraryId: library.libraryId, id: paper.id, readingPriority }));
  state.saving = false;
  setBusy(false);
  if (updated && state.library === library) {
    const index = library.papers.findIndex(item => item.id === updated.id);
    if (index >= 0) library.papers[index] = updated;
    render();
    toast(readingPriority ? `已设为 ${readingPriority} 星待读` : '已移出待读列表');
    const control = document.querySelector(`[data-reading-priority="${readingPriority || 1}"]`);
    if (state.selected === paper.id && control && !control.disabled) control.focus({ preventScroll: true });
    else if (!state.selected) $('reading-list').focus({ preventScroll: true });
  }
  updateStatus();
}
function readingPriorityControls(paper) {
  const section = element('section', 'detail-section reading-priority');
  section.setAttribute('aria-label', '待读优先级');
  section.append(element('h3', '', '待读星级'));
  const controls = element('div', 'reading-priority-controls');
  const stars = element('div', 'reading-stars');
  stars.setAttribute('role', 'group');
  stars.setAttribute('aria-label', '设置待读星级，星越多越优先');
  for (let rating = 1; rating <= 5; rating++) {
    const button = element('button', `reading-star${rating <= (paper.readingPriority || 0) ? ' filled' : ''}`, rating <= (paper.readingPriority || 0) ? '★' : '☆');
    button.type = 'button';
    button.dataset.readingPriority = rating;
    button.title = `设为 ${rating} 星待读`;
    button.setAttribute('aria-label', `设为 ${rating} 星待读`);
    button.setAttribute('aria-pressed', String(paper.readingPriority === rating));
    button.addEventListener('click', () => setReadingPriority(paper, rating));
    stars.append(button);
  }
  const clear = element('button', 'text-button', '移出待读');
  clear.id = 'clear-reading-priority'; clear.type = 'button'; clear.disabled = !paper.readingPriority;
  clear.addEventListener('click', () => setReadingPriority(paper, 0));
  controls.append(stars, clear);
  const value = element('p', 'detail-help', paper.readingPriority ? `${paper.readingPriority} 星 · 已加入待读` : '未加入待读');
  value.id = 'reading-priority-value';
  section.append(controls, value);
  return section;
}
function renderDetail() {
  const paper = selectedPaper();
  $('inspector').hidden = !paper;
  layout.apply();
  if (!paper) return;
  const fragment = document.createDocumentFragment();
  fragment.append(element('div', 'detail-journal', [paper.journal, paper.year].filter(Boolean).join(' / ') || '文献阅读卡'));
  fragment.append(element('h2', 'detail-title', paper.title));
  fragment.append(element('div', 'detail-authors', paper.authors?.join(' · ') || '未提供作者'));
  fragment.append(readingPriorityControls(paper));
  const actions = element('div', 'detail-actions');
  const pdf = element('button', 'button primary', '打开 PDF'); pdf.id = 'detail-open-pdf'; pdf.disabled = !paper.pdfPath;
  pdf.addEventListener('click', () => openPdf(paper.id));
  const libraryId = state.library.libraryId;
  const read = element('button', 'button', '精读笔记'); read.id = 'detail-read-note'; read.disabled = !paper.notePath;
  read.addEventListener('click', () => openReading(paper.id));
  const reveal = element('button', 'button', '文件位置'); reveal.addEventListener('click', () => perform(() => api.revealPaper({ libraryId, id: paper.id })));
  actions.append(pdf, read, reveal); fragment.append(actions);
  const related = element('button', 'button detail-knowledge', '查概念 · 查看相关知识');
  related.addEventListener('click', () => knowledge.open({ paper }));
  const plugins = element('button', 'button detail-plugins', '运行代码插件');
  plugins.id = 'detail-plugins';
  plugins.addEventListener('click', () => openCodePlugins(paper, libraryId));
  const tools = element('div', 'detail-tools');
  tools.append(related, plugins);
  fragment.append(tools);
  const identifiers = element('details', 'detail-identifiers');
  identifiers.append(element('summary', '', '文件与标识'));
  identifiers.append(element('div', 'detail-path', paper.relativePath));
  if (paper.doi) identifiers.append(element('div', 'detail-path', 'DOI  ' + paper.doi));
  fragment.append(identifiers);
  const collections = element('section', 'detail-section detail-collections');
  const collectionHeading = element('div', 'detail-collection-heading');
  collectionHeading.append(element('h3', '', '所属分类'));
  const addCollection = element('button', 'text-button', '＋ 加入分类');
  addCollection.addEventListener('click', () => openBatch('collection', [paper.id]));
  collectionHeading.append(addCollection);
  const collectionList = element('div', 'detail-collection-list');
  for (const collection of paper.collections || []) {
    const link = element('button', 'detail-collection', collection.split('/').join(' › '));
    link.title = collection;
    link.addEventListener('click', () => { state.mode = 'collection'; state.folder = collection; state.tag = null; render(); });
    collectionList.append(link);
  }
  if (!paper.collections?.length) collectionList.append(element('span', 'detail-help', '尚未加入分类'));
  collections.append(collectionHeading, collectionList);
  fragment.append(collections);
  const tagSection = element('section', 'detail-section'); const tagHeading = element('h3', '', '我的标签');
  tagHeading.append(element('span', 'detail-tag-count', paper.tags.length + ' 个'));
  tagSection.append(tagHeading);
  const tagList = element('div', 'edit-tags');
  for (const { path, entries } of groupedTags(paper.tags)) {
    const group = element('div', 'detail-tag-group');
    if (path) {
      const heading = element('div', 'detail-tag-path', path.split('/').join(' › '));
      heading.title = path;
      group.append(heading);
    }
    const chips = element('div', 'detail-tag-chips');
    for (const { tag, name } of entries) {
      const chip = element('span', 'edit-tag'); chip.title = tag; chip.dataset.tagPath = tag;
      chip.style.setProperty('--tag-color', colorForTag(tag, state.library.tagColors));
      chip.append(element('span', '', name));
      const remove = element('button', '', '×'); remove.title = `移除 ${tag}`; remove.setAttribute('aria-label', `移除 ${tag}`);
      remove.addEventListener('click', async () => { remove.disabled = true; await updatePaper(paper, { tags: paper.tags.filter(t => t !== tag), groupTag: paper.groupTag === tag ? null : paper.groupTag }); if (remove.isConnected) remove.disabled = false; });
      chip.append(remove); chips.append(chip);
    }
    group.append(chips); tagList.append(group);
  }
  if (!paper.tags.length) tagList.append(element('span', 'detail-help', '还没有标签，添加第一个。'));
  const form = element('form', 'add-tag-form');
  const input = element('input', 'input'); input.id = 'detail-tag-input'; input.placeholder = '一级/二级/三级，按 Enter 添加'; input.maxLength = 120; input.setAttribute('aria-label', '为文献添加标签'); input.setAttribute('list', 'tag-suggestions');
  const datalist = element('datalist'); datalist.id = 'tag-suggestions';
  const known = new Set([...(state.library.customTags || []), ...state.library.papers.flatMap(p => p.tags)]);
  for (const tag of [...known].sort()) { const option = element('option'); option.value = tag; datalist.append(option); }
  const add = element('button', 'button', '＋'); add.type = 'submit'; add.setAttribute('aria-label', '添加标签');
  form.append(input, add, datalist);
  form.addEventListener('submit', async event => {
    event.preventDefault(); const tag = input.value.trim().replace(/^#+\s*/, ''); if (!tag) return;
    if (paper.tags.includes(tag)) { toast('这篇文献已经有此标签'); return; }
    add.disabled = true;
    await updatePaper(paper, { tags: [...paper.tags, tag] });
    if (add.isConnected) add.disabled = false;
    $('detail-tag-input')?.focus();
  });
  tagSection.append(tagList, form, element('p', 'detail-help', '按“一级/二级/三级”添加，修改自动保存。'));
  fragment.append(tagSection);
  const groupSection = element('section', 'detail-section'); groupSection.append(element('h3', '', '图谱主要分组'));
  const select = element('select', 'group-select'); select.id = 'detail-group'; select.setAttribute('aria-label', '图谱主要分组标签');
  const automatic = element('option', '', `自动选择 · ${groupLabel(groupForPaper({ ...paper, groupTag: null }))}`); automatic.value = ''; select.append(automatic);
  for (const tag of paper.tags) { const option = element('option', '', tag); option.value = tag; select.append(option); }
  select.value = paper.groupTag || '';
  select.addEventListener('change', async () => { select.disabled = true; await updatePaper(paper, { groupTag: select.value || null }); if (select.isConnected) select.disabled = false; });
  groupSection.append(select, element('p', 'detail-help', '决定图谱中节点的分区与颜色。'));
  fragment.append(groupSection);
  if (paper.notePath) {
    const note = element('details', 'detail-section'); note.append(element('summary', '', '查看原阅读卡'));
    const preview = element('pre', 'note-preview', '正在读取…'); note.append(preview);
    let loaded = false;
    note.addEventListener('toggle', async () => {
      if (!note.open || loaded) return; loaded = true;
      const text = await perform(() => api.getNote({ libraryId, id: paper.id }));
      if (text !== undefined) preview.textContent = text;
      else { preview.textContent = '读取失败，请关闭后重试。'; loaded = false; }
    }); fragment.append(note);
  }
  $('detail-content').replaceChildren(fragment);
}
function showInfo(title, body) { $('info-title').textContent = title; $('info-body').textContent = body; $('info-dialog').showModal(); }
document.querySelector('.tag-help').addEventListener('click', () => showInfo('分级标签', '点箭头展开或收起层级，点名称筛选该级及全部下级。父级数字按文献去重统计。\n\n表格预览前两个标签；点击 +N 或选择文献，在右侧查看和编辑全部标签。\n\n添加标签时用 / 分隔层级，例如：阅读/进度/精读。'));
$('open-library').addEventListener('click', () => loadLibrary());
$('welcome-open').addEventListener('click', () => loadLibrary());
async function refreshLibrary() {
  if (state.busy || !state.library) return; setBusy(true, '正在重新扫描…');
  const library = await perform(() => api.refreshLibrary(state.library.libraryId));
  if (library) { state.library = library; render(); toast('文献库已刷新'); }
  setBusy(false); updateStatus();
}
$('refresh').addEventListener('click', refreshLibrary);
$('search').addEventListener('input', event => { state.search = event.target.value; render(); });
$('tag-search').addEventListener('input', event => { state.tagSearch = event.target.value; renderTags(); });
$('include-children').addEventListener('change', event => { state.children = event.target.checked; render(); });
$('active-tag').addEventListener('click', () => { state.tag = null; render(); });
$('active-plugin').addEventListener('click', () => { state.plugin = null; render(); });
function clearListFilters() {
  state.tag = null; state.plugin = null; state.search = ''; state.tagSearch = '';
  $('search').value = ''; $('tag-search').value = ''; render();
}
$('clear-filters').addEventListener('click', clearListFilters);
$('graph-tab').addEventListener('click', () => { state.view = 'graph'; render(); });
$('list-tab').addEventListener('click', () => { state.view = 'list'; render(); });
$('comparison-tab').addEventListener('click', () => { state.view = 'comparison'; render(); });
function showReadingList(readingList, { preserveScope = false } = {}) {
  if (!state.library || state.busy || state.saving) return;
  state.readingList = readingList; state.tag = null; state.plugin = null; state.search = ''; state.tagSearch = ''; state.view = 'list';
  if (!preserveScope) { state.mode = 'collection'; state.folder = ''; state.children = true; }
  $('search').value = ''; $('tag-search').value = ''; $('include-children').checked = state.children;
  table.clearChecked(); render();
}
$('all-papers').addEventListener('click', () => showReadingList(false));
$('reading-list').addEventListener('click', () => showReadingList(true));
$('show-scope-all').addEventListener('click', () => showReadingList(false, { preserveScope: true }));
$('collections-mode').addEventListener('click', () => { state.mode = 'collection'; state.folder = ''; render(); });
$('folders-mode').addEventListener('click', () => { state.mode = 'folder'; state.folder = ''; render(); });
$('close-detail').addEventListener('click', () => { state.selected = null; renderDetail(); graph.select(null); table.select(null); });
$('show-links').addEventListener('change', render);
$('fit-graph').addEventListener('click', () => graph.fit());
$('zoom-in').addEventListener('click', () => graph.zoom(1.25));
$('zoom-out').addEventListener('click', () => graph.zoom(.8));
$('new-tag').addEventListener('click', () => { $('tag-name').value = ''; $('tag-dialog').showModal(); $('tag-name').focus(); });
$('cancel-tag').addEventListener('click', () => $('tag-dialog').close());
$('tag-form').addEventListener('submit', async event => {
  event.preventDefault(); const value = $('tag-name').value.trim(); if (!value) return;
  const library = state.library;
  const result = await perform(() => api.createTag({ libraryId: library.libraryId, tag: value }));
  if (result && state.library === library) { library.customTags = [...new Set([...(library.customTags || []), result.tag])]; $('tag-dialog').close(); renderTags(); toast('标签已创建，可添加到文献'); }
});
function renderSelection() {
  const ids = table.getCheckedIds();
  if (state.library && state.view === 'comparison') comparison.setData(filteredPapers(), ids);
  $('selection-bar').hidden = !ids.length || state.view !== 'list';
  $('selection-count').textContent = '已勾选 ' + ids.length + ' 篇';
  $('export-bib').textContent = ids.length ? '导出所选' : '导出 BibTeX';
  $('export-bib').title = ids.length ? '仅导出勾选的 ' + ids.length + ' 篇文献' : '导出当前分类和筛选结果';
}
function batchError(message = '') {
  $('batch-error').textContent = message;
  $('batch-error').hidden = !message;
  $('batch-value').setAttribute('aria-invalid', String(Boolean(message)));
}

function updateBatchOptions() {
  const value = $('batch-value').value.trim();
  const move = batchAction.kind === 'collection' && $('move-files').checked;
  const sync = !$('folder-option').hidden && $('create-folder').checked;
  $('folder-hint').textContent = move ? '移动时自动补建缺少的目录，已有文件夹会直接使用。' : sync
    ? '在当前文献库下建目录，原文件留在原处。'
    : '默认只保存分类，不在磁盘上创建文件夹。';
  $('move-hint').textContent = move
    ? '确认后，所选文献的 PDF 和阅读卡将离开原位置。标签、星级和已有分类保留。'
    : '同时移动对应的 PDF 和阅读卡，提交前会再请你确认。';
  $('save-batch').textContent = move ? '加入并移动' : batchAction.kind === 'tag' ? '添加标签' : batchAction.kind === 'create' ? '创建分类' : '加入分类';
  $('folder-preview').hidden = true;
  $('folder-path').textContent = '';
  $('save-batch').disabled = !value;
  batchError();
  if (!sync || !value) return;
  try {
    const relative = folderForCollection(value);
    const root = state.library.root;
    const separator = root.includes('\\') ? '\\' : '/';
    $('folder-path').textContent = root.replace(/[\\/]$/, '') + separator + relative.split('/').join(separator);
    $('folder-preview').hidden = false;
  } catch (error) {
    batchError(error.message);
    $('save-batch').disabled = true;
  }
}
$('batch-value').addEventListener('input', updateBatchOptions);
$('create-folder').addEventListener('change', updateBatchOptions);
$('move-files').addEventListener('change', () => {
  if (batchAction?.kind !== 'collection') return;
  const move = $('move-files').checked;
  if (move) batchAction.createBeforeMove = $('create-folder').checked;
  $('create-folder').checked = move || !!batchAction.createBeforeMove;
  $('create-folder').disabled = move;
  updateBatchOptions();
});

function openBatch(kind, selectedIds = table.getCheckedIds()) {
  if (!state.library || state.busy || state.saving) return;
  const ids = kind === 'create' ? [] : [...selectedIds];
  if (kind !== 'create' && !ids.length) { toast('请先勾选文献'); return; }
  batchAction = { kind, libraryId: state.library.libraryId, ids };
  const isTag = kind === 'tag';
  $('batch-title').textContent = isTag ? '批量添加标签' : kind === 'create' ? '新建分类' : '加入分类';
  $('batch-description').textContent = kind === 'create' ? '一篇文献可加入多个分类，原文件不会移动或复制。' : '将为 ' + ids.length + ' 篇文献添加同一' + (isTag ? '标签。' : '分类，保留已有分类。');
  $('batch-label').textContent = isTag ? '标签名称' : '分类名称';
  $('batch-value').value = '';
  $('batch-value').maxLength = isTag ? 120 : 240;
  $('batch-value').placeholder = isTag ? '例如：阅读/进度/精读' : '例如：研究项目/综述';
  $('batch-help').textContent = isTag ? '保留已有标签。用 / 分隔标签层级，重复标签不会再次添加。' : '用 / 创建下级分类，也可以选择已有分类。';
  $('folder-option').hidden = isTag;
  $('create-folder').checked = false;
  $('create-folder').disabled = isTag;
  $('move-option').hidden = kind !== 'collection';
  $('move-files').disabled = kind !== 'collection';
  $('move-files').checked = false;
  updateBatchOptions();
  const known = isTag
    ? [...(state.library.customTags || []), ...state.library.papers.flatMap(paper => paper.tags)]
    : [...(state.library.customCollections || []), ...state.library.papers.flatMap(paper => paper.collections || [])];
  $('batch-suggestions').replaceChildren(...[...new Set(known)].sort((a, b) => a.localeCompare(b, 'zh-CN')).map(value => { const option = element('option'); option.value = value; return option; }));
  $('batch-dialog').showModal();
  $('batch-value').focus();
}
$('new-collection').addEventListener('click', () => openBatch('create'));
$('batch-tag').addEventListener('click', () => openBatch('tag'));
$('batch-collection').addEventListener('click', () => openBatch('collection'));
$('clear-selection').addEventListener('click', () => table.clearChecked());
$('cancel-batch').addEventListener('click', () => $('batch-dialog').close());
$('batch-dialog').addEventListener('cancel', event => { if (state.saving) event.preventDefault(); });
$('batch-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (state.saving || !batchAction) return;
  const action = batchAction;
  const value = $('batch-value').value.trim();
  if (!value || $('save-batch').disabled) return;
  if (action.libraryId !== state.library?.libraryId) { $('batch-dialog').close(); toast('文献库已切换，请重新选择'); return; }
  const createFolder = action.kind !== 'tag' && $('create-folder').checked;
  const moveFiles = action.kind === 'collection' && $('move-files').checked;
  state.saving = true;
  $('batch-form').inert = true;
  batchError();
  if (moveFiles) $('save-batch').textContent = '正在处理…';
  setBusy(true, moveFiles ? '正在核对文献与目标路径…' : '正在保存…');
  const payload = { libraryId: action.libraryId, createFolder, moveFiles };
  let result;
  try {
    result = action.kind === 'create'
      ? await api.createCollection({ ...payload, collection: value })
      : await api.bulkUpdatePapers({ ...payload, ids: action.ids, ...(action.kind === 'tag' ? { addTags: [value] } : { addCollections: [value] }) });
  } catch (error) {
    batchError(errorMessage(error));
  } finally {
    state.saving = false;
    $('batch-form').inert = false;
    if (moveFiles) $('save-batch').textContent = '加入并移动';
    setBusy(false);
  }
  if (result && state.library?.libraryId === action.libraryId) {
    const { syncedFolder, movement, ...library } = result;
    state.library = library;
    if (movement) {
      const ids = new Map(movement.ids);
      state.selected = ids.get(state.selected) ?? state.selected;
      table.setChecked(table.getCheckedIds().map(id => ids.get(id) ?? id));
    }
    if (syncedFolder) {
      for (const [mode, relative] of [['collection', normalizeCollection(value)], ['folder', syncedFolder.path]]) {
        const collapsed = collapsedFolders.get(library.libraryId + ':' + mode);
        const parts = relative.split('/');
        while (collapsed && parts.length > 1) {
          parts.pop();
          collapsed.delete(parts.join('/'));
        }
      }
    }
    $('batch-dialog').close();
    render();
    const message = action.kind === 'create' ? '分类已保存' : '已为 ' + action.ids.length + ' 篇文献' + (action.kind === 'tag' ? '添加标签' : '添加分类');
    if (movement) toast(message + (movement.count ? '，已移动 ' + movement.count + ' 篇（' + movement.files + ' 个文件）' : '，文件已在目标位置'));
    else toast(message + (syncedFolder ? (syncedFolder.created ? '，已创建实体文件夹' : '，已使用已有文件夹') : ''));
  } else $('batch-value').focus();
  updateStatus();
});
async function exportBibtex() {
  if (!state.library) { toast('请先打开文献库'); return; }
  const checked = table.getCheckedIds();
  const ids = checked.length ? checked : filteredPapers().map(paper => paper.id);
  if (!ids.length) { toast('当前范围没有可导出的文献'); return; }
  const result = await perform(() => api.exportBibtex({ libraryId: state.library.libraryId, ids }));
  if (result) toast('已导出 ' + result.count + ' 篇文献的 BibTeX');
}
$('export-bib').addEventListener('click', exportBibtex);
$('storage-info').addEventListener('click', () => showInfo('数据保存在本机', `标签、待读星级、分类归属、列宽、颜色与面板大小保存在：\n${state.dataDirectory}\n\n备份此目录中的 library-tags.json，即可保留你的标签、待读列表、应用分类、文献表和面板设置。只有在“加入分类”中选择移动并确认后，文献才会改变位置。程序不改写 PDF、阅读卡内容或 Obsidian 配置。\n\n每个文献库分别保存设置。在应用内移动会保留标签、星级和分类。在应用外改名或移动文件，标记可能无法自动对应。`));
$('warnings-button').addEventListener('click', () => showInfo('读取提示', libraryWarnings().map(w => typeof w === 'string' ? w : JSON.stringify(w)).join('\n\n')));
$('close-info').addEventListener('click', () => $('info-dialog').close());
document.addEventListener('keydown', event => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); if (knowledge.dialog.open) knowledge.focusSearch(); else if (!document.querySelector('dialog[open]')) $('search').focus(); }
  if (event.key === 'Escape' && !event.defaultPrevented && !tutorial.isActive && !document.querySelector('dialog[open]')) { state.selected = null; renderDetail(); graph.select(null); table.select(null); }
});
const removeMenuListener = api.onMenuCommand(async command => {
  if (state.busy || state.saving) { toast('正在保存或读取，请稍后再试。'); return; }
  if (command === 'refresh-library' && knowledge.dialog.open) { await knowledge.refresh(); return; }
  if (document.querySelector('dialog[open]')) return;
  if (pluginFilters.has(command)) {
    if (!state.library) return toast('请先打开文献文件夹。');
    state.plugin = pluginFilters.get(command);
    table.clearChecked();
    render();
    return;
  }
  switch (command) {
    case 'clear-plugin': state.plugin = null; render(); break;
    case 'code-plugins': openCodePlugins(selectedPaper(), state.library?.libraryId); break;
    case 'ai-settings': openAISettings(); break;
    case 'edit-plugins':
      openPluginEditor({
        plugins: extensions.plugins, library: state.library,
        save: async request => {
          const result = await api.savePlugin(request);
          applyPlugins(result);
          render();
          toast('已启用「' + request.plugin.name + '」' + (result.warnings.length ? '，其他插件的提示可在插件菜单查看' : ''));
        },
      });
      break;
    case 'plugin-info': pluginInfo(); break;
    case 'reload-plugins': {
      const result = await perform(() => api.reloadPlugins());
      if (!result) return;
      applyPlugins(result);
      render();
      if (result.warnings.length) pluginInfo();
      else toast('已加载 ' + result.plugins.length + ' 个插件');
      break;
    }
    case 'open-library': await loadLibrary(); break;
    case 'refresh-library':
      if (state.library) await refreshLibrary(); else toast('请先打开文献文件夹。');
      break;
    case 'create-catalog': {
      if (!state.library) return toast('请先打开文献文件夹。');
      const created = await perform(() => api.createCatalog(state.library.libraryId));
      if (created) toast('已生成文献库目录.html');
      break;
    }
    case 'export-bibtex': await exportBibtex(); break;
    case 'show-list': state.view = 'list'; render(); break;
    case 'show-graph': state.view = 'graph'; render(); break;
    case 'reset-layout': if (await layout.reset()) toast('已恢复默认面板大小'); break;
    case 'show-data': $('storage-info').click(); break;
    case 'show-help': tutorial.open(); break;
    case 'new-paper-tutorial': tutorial.open('new-papers'); break;
    case 'show-about': showInfo('关于文献台', '文献台 ' + state.version + '\n\n本地文献管理、阅读卡与标签图谱。可在「数据位置」查看本机设置目录。\n\nABS 检索会联网获取所选期刊书目，关键词在本机匹配。使用 AI 插件时，点「确认发送」后才会将预览中的消息发给设置的服务。'); break;
  }
});
const removeCatalogListener = api.onCatalogStatus(({ libraryId, status }) => {
  if (state.library?.libraryId !== libraryId) return;
  state.library.catalogStatus = status;
  updateStatus();
});
window.addEventListener('beforeunload', () => { removeMenuListener(); removeCatalogListener(); tutorial.destroy(); layout.destroy(); table.destroy(); reader.destroy(); knowledge.destroy(); }, { once: true });
async function initialize() {
  try {
    const settings = await api.getState();
    state.dataDirectory = settings.dataDirectory;
    state.version = settings.version;
    layout.setPreferences(settings.layout);
    applyPlugins(settings.extensions);
    if (settings.lastRoot) await loadLibrary(false, settings.lastRoot);
    if (extensions.warnings.length) toast('部分插件未能加载，请在「插件 → 已加载的插件与提示」查看。', true);
  }
  catch (error) { toast(errorMessage(error), true); }
}
initialize();
