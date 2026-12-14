(function () {
  'use strict';

  const bridge = window.libraryDesk;
  const cached = new Map();
  const pending = new Map();
  let indexPromise;

  async function loadIndex() {
    let index;
    if (bridge?.absJournalIndex) {
      index = await bridge.absJournalIndex();
    } else {
      const data = document.getElementById('abs-journals');
      if (!data) throw new Error('缺少 ABS 期刊索引。');
      index = { ref: data.dataset.ref, journals: JSON.parse(data.textContent) };
    }
    if (!/^[a-f0-9]{40}$/i.test(index?.ref) || !Array.isArray(index.journals) || !index.journals.length) {
      throw new Error('ABS 期刊索引格式有误。');
    }
    const byFolder = new Map();
    for (const journal of index.journals) {
      if (!journal?.title || typeof journal.folder !== 'string' || !journal.folder ||
        /[/\\]/.test(journal.folder) || /^\.{1,2}$/.test(journal.folder) || byFolder.has(journal.folder) ||
        !Number.isSafeInteger(journal.count) || journal.count < 0) {
        throw new Error('ABS 期刊索引条目有误。');
      }
      byFolder.set(journal.folder, journal);
    }
    return { ...index, byFolder };
  }

  function index() {
    if (!indexPromise) indexPromise = loadIndex().catch(error => { indexPromise = null; throw error; });
    return indexPromise;
  }

  function parseArticles(csv, expected) {
    if (typeof csv !== 'string') throw new Error('期刊书目未返回 CSV 文本。');
    // Each match consumes exactly one field, including quoted commas, quotes and line breaks.
    const cell = /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n|[\r\n]|$)/y;
    const required = ['title', 'authors', 'publication_year', 'doi'];
    let position = csv.charCodeAt(0) === 0xfeff ? 1 : 0;
    let delimiter, header, columns, row = [];
    const records = [];
    while (position < csv.length || delimiter === ',') {
      cell.lastIndex = position;
      const match = cell.exec(csv);
      if (!match) throw new Error('期刊 CSV 引号或分隔符有误。');
      position = cell.lastIndex;
      row.push(match[1] === undefined ? match[2] : match[1].replace(/""/g, '"'));
      delimiter = match[3];
      if (delimiter === ',') continue;
      if (row.length === 1 && row[0] === '') { row = []; continue; }
      if (!header) {
        header = row;
        columns = required.map(name => header.indexOf(name));
        if (columns.includes(-1) || new Set(header).size !== header.length) throw new Error('期刊 CSV 表头有误。');
      } else {
        if (row.length !== header.length) throw new Error('期刊 CSV 列数与表头不一致。');
        records.push({ title: row[columns[0]], authors: row[columns[1]], year: row[columns[2]], doi: row[columns[3]] });
      }
      row = [];
    }
    if (!header || records.length !== expected) throw new Error(`期刊书目条数与索引不符（应有 ${expected} 条，读到 ${records.length} 条）。`);
    return records;
  }

  async function readCsv(ref, folder) {
    if (bridge?.absArticleCsv) return bridge.absArticleCsv(folder);
    const url = `https://raw.githubusercontent.com/xiaoyangyyy/abs-journals/${ref}/articles/by-journal/${encodeURIComponent(folder)}/articles.csv`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 60000);
    try {
      const response = await fetch(url, { signal: ctrl.signal, credentials: 'omit' });
      if (!response.ok) throw new Error(`GitHub 返回 HTTP ${response.status}。`);
      return await response.text();
    } catch (error) {
      if (ctrl.signal.aborted) throw new Error('从 GitHub 读取期刊书目超时，请重试。');
      if (error instanceof TypeError) throw new Error('无法连接 GitHub 读取期刊书目，请检查网络后重试。');
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  async function articles(folder) {
    const data = await index();
    const journal = data.byFolder.get(folder);
    if (!journal) throw new Error('所选期刊不在 ABS 目录中。');
    if (cached.has(folder)) {
      const rows = cached.get(folder);
      cached.delete(folder);
      cached.set(folder, rows);
      return rows;
    }
    if (!pending.has(folder)) {
      const request = readCsv(data.ref, folder).then(csv => {
        const rows = parseArticles(csv, journal.count);
        cached.set(folder, rows);
        if (cached.size > 3) cached.delete(cached.keys().next().value);
        return rows;
      }).finally(() => pending.delete(folder));
      pending.set(folder, request);
    }
    return pending.get(folder);
  }

  function openDoi(doi) {
    if (typeof doi !== 'string' || !/^10\.\d{4,9}\/[^\s]+$/i.test(doi) ||
      /[\u0000-\u001f\u007f]/.test(doi) || doi.split('/').some(part => part === '.' || part === '..')) {
      throw new Error('此记录的 DOI 格式无效。');
    }
    if (bridge?.absOpenDoi) return bridge.absOpenDoi(doi);
    window.open('https://doi.org/' + doi.split('/').map(encodeURIComponent).join('/'), '_blank', 'noopener,noreferrer');
  }

  window.absSource = Object.freeze({ journals: async () => (await index()).journals, articles, openDoi });
})();
