const { contextBridge, ipcRenderer } = require('electron');

const MENU_COMMANDS = new Set(['create-catalog', 'open-library', 'refresh-library', 'export-bibtex', 'show-list', 'show-graph', 'reset-layout', 'show-help', 'new-paper-tutorial', 'show-data', 'show-about', 'clear-plugin', 'reload-plugins', 'plugin-info', 'edit-plugins', 'code-plugins', 'ai-settings']);

contextBridge.exposeInMainWorld('libraryDesk', Object.freeze({
  createCatalog: libraryId => ipcRenderer.invoke('library:create-catalog', libraryId),
  listCodePlugins: () => ipcRenderer.invoke('code:list'),
  addCodeExamples: () => ipcRenderer.invoke('code:examples'),
  openPluginDirectory: () => ipcRenderer.invoke('code:folder'),
  getAISettings: () => ipcRenderer.invoke('code:settings'),
  saveAISettings: payload => ipcRenderer.invoke('code:save-settings', payload),
  runCodePlugin: payload => ipcRenderer.invoke('code:run', payload),
  sendPluginRequest: ticket => ipcRenderer.invoke('code:send', ticket),
  cancelCodePlugin: () => ipcRenderer.invoke('code:cancel'),
  copyPluginResult: () => ipcRenderer.invoke('code:copy'),
  reloadPlugins: () => ipcRenderer.invoke('plugins:reload'),
  savePlugin: payload => ipcRenderer.invoke('plugins:save', payload),
  absJournalIndex: () => ipcRenderer.invoke('abs:index'),
  absArticleCsv: folder => ipcRenderer.invoke('abs:journal', folder),
  absOpenDoi: doi => ipcRenderer.invoke('abs:doi', doi),
  getKnowledge: () => ipcRenderer.invoke('knowledge:get'),
  readKnowledgeMaterial: (payload) => ipcRenderer.invoke('knowledge:read-material', payload),
  openKnowledgeSource: (payload) => ipcRenderer.invoke('knowledge:open-source', payload),
  saveLayout: (layout) => ipcRenderer.invoke('library:save-layout', layout),
  onCatalogStatus: (callback) => {
    if (typeof callback !== 'function') throw new TypeError('目录状态回调无效。');
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('library:catalog-status', listener);
    return () => ipcRenderer.removeListener('library:catalog-status', listener);
  },
  onMenuCommand: (callback) => {
    if (typeof callback !== 'function') throw new TypeError('菜单回调无效。');
    const listener = (_event, command) => {
      if (typeof command === 'string' && (MENU_COMMANDS.has(command) ||
        /^filter:[a-z][a-z0-9-]{0,47}:[a-z][a-z0-9-]{0,47}$/.test(command))) callback(command);
    };
    ipcRenderer.on('app:menu-command', listener);
    return () => ipcRenderer.removeListener('app:menu-command', listener);
  },
  getState: () => ipcRenderer.invoke('library:get-state'),
  chooseLibrary: () => ipcRenderer.invoke('library:choose'),
  openLibrary: (root) => ipcRenderer.invoke('library:open', root),
  showNavigationMenu: (libraryId) => ipcRenderer.invoke('library:navigation-menu', libraryId),
  revealLibrary: (libraryId) => ipcRenderer.invoke('library:reveal-root', libraryId),
  refreshLibrary: (libraryId) => ipcRenderer.invoke('library:refresh', libraryId),
  updatePaper: (payload) => ipcRenderer.invoke('library:update-paper', payload),
  setReadingPriority: (payload) => ipcRenderer.invoke('library:set-reading-priority', payload),
  setTagColor: (payload) => ipcRenderer.invoke('library:set-tag-color', payload),
  createTag: (payload) => ipcRenderer.invoke('library:create-tag', payload),
  createCollection: (payload) => ipcRenderer.invoke('library:create-collection', payload),
  bulkUpdatePapers: (payload) => ipcRenderer.invoke('library:bulk-update-papers', payload),
  saveView: (payload) => ipcRenderer.invoke('library:save-view', payload),
  exportBibtex: (payload) => ipcRenderer.invoke('library:export-bibtex', payload),
  getNote: (payload) => ipcRenderer.invoke('library:get-note', payload),
  openPaper: (payload) => ipcRenderer.invoke('library:open-paper', payload),
  revealPaper: (payload) => ipcRenderer.invoke('library:reveal-paper', payload),
}));
