import { createMarkdownRenderer } from './reading.js';
import { searchEntries, searchMaterials, relatedEntries, relatedPapers } from './knowledge-model.js';

function node(tag, className, text) {
  const result = document.createElement(tag);
  if (className) result.className = className;
  if (text !== undefined) result.textContent = text;
  return result;
}
function button(text, action, className = 'button') {
  const result = node('button', className, text);
  result.type = 'button'; result.addEventListener('click', action); return result;
}
function errorText(error) { return String(error?.message || error).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''); }
function excerpt(text, query, length = 105) {
  const plain = String(text || '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[#*`>|]/g, '').replace(/\s+/g, ' ').trim();
  const term = query.trim().split(/\s+/).find(word => plain.toLocaleLowerCase().includes(word.toLocaleLowerCase()));
  const start = term ? Math.max(0, plain.toLocaleLowerCase().indexOf(term.toLocaleLowerCase()) - 28) : 0;
  return (start ? '…' : '') + plain.slice(start, start + length) + (plain.length > start + length ? '…' : '');
}
function reasonText(match) {
  return match.kind === 'doi' ? '知识原文提及此 DOI：' + match.terms.join('、') : '关键词命中：' + match.terms.join('、');
}

export class KnowledgeView {
  constructor({ api, getPapers, onRead, onLocate }) {
    Object.assign(this, { api, getPapers, onRead, onLocate });
    this.revision = 0; this.contentRevision = 0;
    this.dialog = node('dialog', 'knowledge-dialog');
    this.dialog.setAttribute('aria-labelledby', 'knowledge-title');
    this.dialog.addEventListener('close', () => { this.revision++; this.contentRevision++; });
    this.dialog.addEventListener('click', event => {
      const link = event.target.closest('[data-knowledge-href],[data-material-id]');
      if (!link) return;
      event.preventDefault();
      if (link.dataset.materialId) this.navigate('material', link.dataset.materialId);
      else this.followLink(link.dataset.knowledgeHref);
    });
    this.renderMarkdown = createMarkdownRenderer(window.markdownit, window.katex, { interactiveLinks: true });
    document.body.append(this.dialog);
  }

  async open({ paper = null, query = '', fromReader = false } = {}) {
    this.paper = paper; this.fromReader = fromReader; this.mode = paper && !query ? 'related' : 'all';
    this.query = query; this.category = ''; this.selection = null; this.history = []; this.data = null;
    this.build();
    if (!this.dialog.open) this.dialog.showModal();
    await this.refresh(); this.focusSearch();
  }

  build() {
    const header = node('header', 'knowledge-header');
    const heading = node('div'); const title = node('h2', '', '知识库'); title.id = 'knowledge-title';
    heading.append(title, node('p', '', '查概念、读解释，顺着原有链接找依据。'));
    const actions = node('div', 'knowledge-actions');
    this.back = button('上一个位置', () => this.goBack()); this.back.disabled = true;
    this.refreshButton = button('刷新知识库', () => this.refresh());
    actions.append(this.back, this.refreshButton, button(this.fromReader ? '返回正在读的论文' : '返回文献台', () => this.dialog.close()));
    header.append(heading, actions);
    const tools = node('div', 'knowledge-tools');
    this.search = node('input', 'input'); this.search.type = 'search'; this.search.value = this.query; this.search.maxLength = 160;
    this.search.placeholder = '搜索概念、缩写或原文中的词句，例如样本、相关性';
    this.search.setAttribute('aria-label', '搜索知识库');
    this.search.addEventListener('input', () => { this.query = this.search.value; this.renderResults(true); });
    this.categorySelect = node('select', 'input'); this.categorySelect.setAttribute('aria-label', '知识分类');
    this.categorySelect.addEventListener('change', () => { this.category = this.categorySelect.value; this.renderResults(true); });
    tools.append(this.search, this.categorySelect);
    const modes = node('div', 'knowledge-modes'); modes.setAttribute('aria-label', '知识浏览范围');
    this.modeButtons = {};
    for (const [value, label] of [['all', '全部知识'], ['related', '与本文相关'], ['materials', '参考资料']]) {
      const control = button(label, () => { this.mode = value; this.category = ''; this.categorySelect.value = ''; this.renderResults(true); });
      control.dataset.knowledgeMode = value; control.disabled = value === 'related' && !this.paper;
      this.modeButtons[value] = control; modes.append(control);
    }
    this.count = node('span', 'knowledge-count'); this.count.setAttribute('aria-live', 'polite'); modes.append(this.count);
    this.context = node('div', 'knowledge-context');
    this.context.textContent = this.paper ? '当前论文：' + this.paper.title : '可独立阅读知识库；选择一篇论文后，也可以查看与它可能相关的知识。';
    this.notice = node('div', 'knowledge-notice'); this.notice.setAttribute('role', 'status'); this.notice.hidden = true;
    const body = node('div', 'knowledge-body');
    this.results = node('nav', 'knowledge-results'); this.results.setAttribute('aria-label', '知识搜索结果');
    this.article = node('article', 'reading-article knowledge-article'); this.article.setAttribute('aria-label', '知识正文');
    body.append(this.results, this.article);
    this.source = node('footer', 'knowledge-source');
    this.dialog.replaceChildren(header, tools, modes, this.context, this.notice, body, this.source);
  }

  focusSearch() { if (this.dialog.open) this.search.focus(); }
  message(text, isError = false) { this.notice.textContent = text; this.notice.hidden = !text; this.notice.classList.toggle('reading-error', isError); }

  async refresh() {
    const revision = ++this.revision; this.contentRevision++;
    this.refreshButton.disabled = true; this.message('正在读取学习本和资料目录…');
    this.results.inert = true;
    try {
      const data = await this.api.getKnowledge();
      if (revision !== this.revision || !this.dialog.open) return;
      this.data = data; this.history = []; this.back.disabled = true;
      this.source.textContent = `${data.root} · 原文件只读 · 修改原文件后点击刷新或按 F5`;
      this.source.title = data.root;
      const all = node('option', '', '全部分类'); all.value = '';
      this.categorySelect.replaceChildren(all, ...[...new Set(data.entries.map(entry => entry.category).filter(Boolean))].map(category => {
        const option = node('option', '', category); option.value = category; return option;
      }));
      if (![...this.categorySelect.options].some(option => option.value === this.category)) this.category = '';
      this.categorySelect.value = this.category;
      this.message((data.warnings || []).map(item => typeof item === 'string' ? item : JSON.stringify(item)).join('；'));
      this.renderResults(false);
      if (this.selection && this.findSelection(this.selection)) await this.select(this.selection.kind, this.selection.id, false);
      else this.selectFirst();
    } catch (error) {
      if (revision !== this.revision || !this.dialog.open) return;
      this.data = null; this.selection = null; this.count.textContent = '';
      this.results.replaceChildren(); this.article.replaceChildren(node('h2', '', '知识库暂时无法读取'), node('p', '', errorText(error)), button('重新读取', () => this.refresh()));
      this.message('请检查知识库原文件的位置和格式，再重新读取。', true);
    } finally {
      if (revision === this.revision) { this.refreshButton.disabled = false; this.results.inert = false; }
    }
  }

  findSelection(selection) {
    return selection?.kind === 'material' ? this.data?.materials.find(item => item.id === selection.id) : this.data?.entries.find(item => item.id === selection?.id);
  }

  renderResults(selectFirst = false) {
    if (!this.data) return;
    for (const [value, control] of Object.entries(this.modeButtons)) control.setAttribute('aria-pressed', String(this.mode === value));
    this.categorySelect.disabled = this.mode === 'materials';
    const matches = this.mode === 'related' ? relatedEntries(this.data.entries, this.paper, this.data.entries.length) : [];
    const reasons = new Map(matches.map(match => [match.entry.id, reasonText(match)]));
    const records = this.mode === 'materials' ? searchMaterials(this.data.materials, this.query)
      : searchEntries(this.mode === 'related' ? matches.map(match => match.entry) : this.data.entries, this.query, this.category);
    this.visible = records; this.count.textContent = `${records.length} ${this.mode === 'materials' ? '项资料' : '个条目'}`;
    const fragment = document.createDocumentFragment();
    if (this.mode === 'related') fragment.append(node('p', 'knowledge-list-hint', '以下是关键词或 DOI 命中的候选，供阅读参考；不表示论文引用了这些知识。'));
    for (const record of records) {
      const kind = this.mode === 'materials' ? 'material' : 'entry';
      const row = button('', () => this.select(kind, record.id), 'knowledge-result');
      row.dataset.knowledgeId = record.id; row.dataset.knowledgeKind = kind;
      row.setAttribute('aria-current', String(this.selection?.id === record.id && this.selection?.kind === kind));
      row.append(node('strong', '', record.title), node('span', 'knowledge-result-meta', kind === 'material' ? [record.id, record.author, record.year].filter(Boolean).join(' · ') : record.category));
      const text = kind === 'material' ? record.note : this.query ? record.body : record.summary;
      row.append(node('span', 'knowledge-result-excerpt', excerpt(text, this.query)));
      if (reasons.has(record.id)) row.append(node('span', 'knowledge-match', reasons.get(record.id)));
      fragment.append(row);
    }
    if (!records.length) {
      fragment.append(node('p', 'knowledge-list-hint', this.mode === 'related' ? '暂未找到匹配条目。可切到“全部知识”并搜索具体概念。' : '没有找到匹配内容。试试更短的术语或英文缩写。'));
    }
    this.results.replaceChildren(fragment);
    if (selectFirst) this.selectFirst();
  }

  selectFirst() {
    const record = this.visible?.[0];
    if (record) this.select(this.mode === 'materials' ? 'material' : 'entry', record.id, false);
    else {
      this.contentRevision++; this.selection = null;
      this.article.replaceChildren(node('h2', '', '从一个概念开始'), node('p', '', '可以搜索中文术语、英文缩写或原文词句，也可以切换分类浏览。知识库展示原有解释、例子和来源。'));
    }
  }

  snapshot() { return { selection: this.selection && { ...this.selection }, mode: this.mode, query: this.query, category: this.category, scroll: this.article.scrollTop }; }
  remember() { if (this.selection) this.history.push(this.snapshot()); this.back.disabled = !this.history.length; }

  async select(kind, id, remember = true) {
    const record = this.findSelection({ kind, id }); if (!record) return;
    if (remember && (this.selection?.id !== id || this.selection?.kind !== kind)) this.remember();
    const revision = ++this.contentRevision;
    this.selection = { kind, id }; this.renderResults(); this.article.scrollTop = 0;
    this.article.replaceChildren();
    if (kind === 'entry') {
      const location = node('div', 'knowledge-location', `${record.path} · 第 ${record.line} 行 · #${record.id}`);
      this.article.append(location);
      this.renderBody(record.body);
      this.addRelatedPapers(record);
      this.article.append(button('打开学习本原文件', () => this.openSource()));
    } else {
      this.article.append(node('h2', '', record.title));
      const meta = node('dl', 'knowledge-material-meta');
      for (const [label, value] of [['资料编号', record.id], ['作者 / 机构', record.author], ['年份', record.year], ['年份依据', record.year_basis], ['材料状态', record.document_status || record.status], ['阅读范围', record.read_state], ['许可', record.rights]]) {
        if (value) meta.append(node('dt', '', label), node('dd', '', value));
      }
      this.article.append(meta);
      if (record.note) this.article.append(node('p', 'knowledge-material-note', record.note));
      if (record.verified_focus) {
        const focus = record.verified_focus;
        this.article.append(node('p', '', [focus.pdf_pages?.length ? '已定位 PDF 页：' + focus.pdf_pages.join('、') : '', focus.printed_pages?.length ? '印刷页：' + focus.printed_pages.join('、') : '', focus.scope].filter(Boolean).join('；')));
      }
      const actions = node('div', 'knowledge-material-actions');
      actions.append(button('打开本地原件', () => this.openSource()));
      if (record.source_url) actions.append(button('打开原始来源网页', () => this.followLink(record.source_url)));
      this.article.append(actions, node('p', 'knowledge-location', record.path));
      if (/\.md$/i.test(record.path || '')) {
        const loading = node('p', '', '正在读取资料导读…'); this.article.append(loading);
        try {
          const result = await this.api.readKnowledgeMaterial({ id });
          if (revision !== this.contentRevision || !this.dialog.open) return;
          loading.remove(); this.renderBody(result.body);
        } catch (error) { if (revision === this.contentRevision && this.dialog.open) loading.textContent = '导读读取失败：' + errorText(error); }
      }
    }
  }

  renderBody(body) {
    const content = node('div', 'knowledge-markdown');
    // Only a standalone inert anchor marker is removed. HTML stays disabled.
    content.innerHTML = this.renderMarkdown(String(body || '').replace(/^\s*<a\s+id=["'][\w-]+["']\s*><\/a>\s*$/gm, ''));
    for (const table of content.querySelectorAll('table')) {
      const scroll = node('div', 'reading-table-scroll'); table.replaceWith(scroll); scroll.append(table);
    }
    const headings = [...content.querySelectorAll('h2,h3,h4,h5')];
    if (headings.length > 2) {
      const toc = node('details', 'knowledge-local-toc'); toc.append(node('summary', '', '本条目目录'));
      for (const heading of headings) toc.append(button(heading.textContent, () => heading.scrollIntoView({ block: 'start' }), 'text-button'));
      this.article.append(toc);
    }
    this.linkMaterialIds(content); this.article.append(content);
  }

  linkMaterialIds(content) {
    const ids = this.data.materials.map(item => item.id).filter(id => /^[\w-]+$/.test(id)).sort((a, b) => b.length - a.length);
    if (!ids.length) return;
    const pattern = new RegExp('\\b(' + ids.join('|') + ')(?![\\w-])', 'g');
    const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT); const texts = [];
    while (walker.nextNode()) if (!walker.currentNode.parentElement.closest('a,code,pre,.katex')) texts.push(walker.currentNode);
    for (const text of texts) {
      const matches = [...text.data.matchAll(pattern)]; if (!matches.length) continue;
      const fragment = document.createDocumentFragment(); let offset = 0;
      for (const match of matches) {
        fragment.append(document.createTextNode(text.data.slice(offset, match.index)));
        const link = node('a', 'knowledge-link', match[0]); link.href = '#'; link.dataset.materialId = match[0];
        fragment.append(link); offset = match.index + match[0].length;
      }
      fragment.append(document.createTextNode(text.data.slice(offset))); text.replaceWith(fragment);
    }
  }

  addRelatedPapers(entry) {
    const papers = this.getPapers();
    const details = node('details', 'knowledge-related-papers');
    const matches = relatedPapers(entry, papers, 12);
    details.append(node('summary', '', `当前文献库中可能相关的论文（${matches.length}${matches.length === 12 ? '，最多显示 12 篇' : ''}）`));
    details.open = matches.length > 0;
    details.append(node('p', '', papers.length ? '依据题名、标签和阅读卡属性匹配，不代表引用关系或已核实使用该方法。' : '打开文献库后，这里会显示可能相关的论文。'));
    for (const match of matches) {
      const row = node('div', 'knowledge-paper');
      row.append(node('strong', '', match.paper.title), node('p', 'knowledge-match', reasonText(match)));
      const actions = node('div', 'knowledge-paper-actions');
      if (match.paper.notePath) actions.append(button('阅读这篇笔记', () => { this.dialog.close(); this.onRead(match.paper.id); }));
      actions.append(button('在全部文献中定位', () => { this.dialog.close(); this.onLocate(match.paper.id); }));
      row.append(actions); details.append(row);
    }
    if (papers.length && !matches.length) details.append(node('p', '', '尚未命中明确术语或 DOI。可回到文献列表搜索相关题名。'));
    this.article.append(details);
  }

  async navigate(kind, id) {
    if (!this.findSelection({ kind, id })) { this.message('没有找到这个知识定位点，请刷新知识库。', true); return; }
    this.remember(); this.mode = kind === 'material' ? 'materials' : 'all'; this.query = ''; this.category = '';
    this.search.value = ''; this.categorySelect.value = ''; this.message('');
    await this.select(kind, id, false);
  }

  async goBack() {
    const previous = this.history.pop(); if (!previous) return;
    Object.assign(this, { mode: previous.mode, query: previous.query, category: previous.category });
    this.search.value = this.query; this.categorySelect.value = this.category; this.back.disabled = !this.history.length; this.message('');
    const selection = this.select(previous.selection.kind, previous.selection.id, false);
    const revision = this.contentRevision;
    await selection;
    if (revision === this.contentRevision && this.dialog.open) this.article.scrollTop = previous.scroll;
  }

  async followLink(href) {
    if (!this.selection) return;
    if (href.startsWith('#')) {
      let id; try { id = decodeURIComponent(href.slice(1)); } catch { this.message('链接编码无效。', true); return; }
      if (this.selection.kind === 'entry' && this.data.entries.some(entry => entry.id === id)) { await this.navigate('entry', id); return; }
    }
    await this.openSource(href);
  }

  async openSource(href) {
    const selection = this.selection; if (!selection) return;
    const revision = this.contentRevision;
    const payload = selection.kind === 'entry' ? { entryId: selection.id } : { materialId: selection.id };
    if (href !== undefined) payload.href = href;
    try {
      const result = await this.api.openKnowledgeSource(payload);
      if (revision !== this.contentRevision || !this.dialog.open) return;
      if (result?.entryId) await this.navigate('entry', result.entryId);
      else if (result?.materialId) await this.navigate('material', result.materialId);
      else this.message(result?.message || '已交给系统打开。');
    } catch (error) { if (revision === this.contentRevision && this.dialog.open) this.message(errorText(error), true); }
  }

  destroy() { this.revision++; this.contentRevision++; this.dialog.remove(); }
}
