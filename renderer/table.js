import { tagSegments } from './tag-tree.js';
import { colorForTag } from './graph.js';

export const DEFAULT_VIEW = Object.freeze({ columns: Object.freeze(['title', 'authors', 'year', 'journal', 'tags']), sortField: 'year', sortDirection: 'desc' });
const COLUMNS = {
  title: ['题名', 320], authors: ['作者', 140], year: ['年份', 64], journal: ['期刊', 150],
  tags: ['标签', 180], doi: ['DOI', 230], citekey: ['引用键', 190], readingStatus: ['阅读状态', 120], readingPriority: ['待读星级', 116],
  folder: ['文件夹', 200], collections: ['收藏集', 180], pdfPath: ['PDF', 85],
};
const MIN_COLUMN_WIDTH = 64;
const MAX_COLUMN_WIDTH = 2400;
const CHECKBOX_WIDTH = 36;
const defaultColumnWidth = field => COLUMNS[field]?.[1] || 180;
const clampColumnWidth = value => Math.max(MIN_COLUMN_WIDTH, Math.min(MAX_COLUMN_WIDTH, Math.round(value)));
const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });

function availableFields(fieldNames) {
  return [...new Set((Array.isArray(fieldNames) ? fieldNames : []).filter(field => typeof field === 'string' && field.trim()))];
}

export function normalizeViewConfig(config = DEFAULT_VIEW, fieldNames = []) {
  const allowed = new Set([...Object.keys(COLUMNS), ...availableFields(fieldNames).map(field => `field:${field}`)]);
  const requested = Array.isArray(config?.columns) ? config.columns : DEFAULT_VIEW.columns;
  const columns = [...new Set(requested.filter(column => allowed.has(column)))];
  if (!columns.includes('title')) columns.unshift('title');
  const source = config?.columnWidths;
  const plainWidths = source && typeof source === 'object' && !Array.isArray(source) && [Object.prototype, null].includes(Object.getPrototypeOf(source));
  const columnWidths = Object.fromEntries((plainWidths ? Object.entries(source) : []).filter(([field, width]) => allowed.has(field) && Number.isFinite(width) && width >= MIN_COLUMN_WIDTH && width <= MAX_COLUMN_WIDTH).map(([field, width]) => [field, Math.round(width)]));
  return {
    columns,
    ...(Object.keys(columnWidths).length ? { columnWidths } : {}),
    sortField: allowed.has(config?.sortField) ? config.sortField : DEFAULT_VIEW.sortField,
    sortDirection: config?.sortDirection === 'asc' ? 'asc' : 'desc',
  };
}

function displayValue(value) {
  if (value == null) return '';
  if (Array.isArray(value)) return value.map(displayValue).filter(Boolean).join('；');
  if (typeof value === 'boolean') return value ? '是' : '否';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value).trim();
}

function readingPriority(paper) {
  return Number.isInteger(paper.readingPriority) && paper.readingPriority >= 1 && paper.readingPriority <= 5 ? paper.readingPriority : 0;
}

export function getCellValue(paper, field) {
  if (field === 'readingPriority') return '★'.repeat(readingPriority(paper)) || '—';
  if (field === 'pdfPath') return paper.pdfPath ? '有 PDF' : '无 PDF';
  if (field.startsWith('field:')) {
    const key = field.slice(6);
    return paper.fields && Object.hasOwn(paper.fields, key) ? displayValue(paper.fields[key]) : '';
  }
  if (field === 'folder') return paper.folder ? String(paper.folder) : '根目录';
  return Object.hasOwn(COLUMNS, field) ? displayValue(paper[field]) : '';
}

export function sortPapers(papers, config = DEFAULT_VIEW, { readingList = false } = {}) {
  const field = config.sortField || DEFAULT_VIEW.sortField;
  const direction = config.sortDirection === 'asc' ? 1 : -1;
  return [...papers].sort((a, b) => {
    const priorityDifference = readingPriority(b) - readingPriority(a);
    if (readingList && priorityDifference) return priorityDifference;
    const left = getCellValue(a, field);
    const right = getCellValue(b, field);
    if (!left && right) return 1;
    if (left && !right) return -1;
    let difference;
    if (field === 'readingPriority') {
      difference = -priorityDifference;
    } else if (field === 'year' && left && right && Number.isFinite(Number(left)) && Number.isFinite(Number(right))) {
      difference = Number(left) - Number(right);
    } else difference = collator.compare(left, right);
    return difference * direction || collator.compare(getCellValue(a, 'title'), getCellValue(b, 'title')) || collator.compare(String(a.id), String(b.id));
  });
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const TABLE_STYLE = `
.paper-table-root{display:flex;flex-direction:column;min-height:0;min-width:0;flex:1;background:var(--surface,#fff);color:var(--ink,#243347)}
.paper-table-button{border:1px solid var(--line,#e1e6ec);background:#fff;border-radius:5px;color:var(--ink,#243347);padding:5px 9px;font:inherit;font-size:12px;line-height:18px;cursor:pointer;white-space:nowrap}
.paper-table-button:hover{background:var(--soft,#edf2fc)}.paper-table-button:disabled{opacity:.38;cursor:default}
.paper-table-scroll{overflow:auto;min-height:0;flex:1;position:relative;scrollbar-gutter:stable}
.paper-table-grid{border-collapse:separate;border-spacing:0;table-layout:fixed;width:100%;font-size:12px}
.paper-table-grid th{position:sticky;top:0;background:#f6f8fa;border-bottom:1px solid var(--line,#e1e6ec);z-index:1;text-align:left;padding:0;font-weight:500}
.paper-table-sort{overflow:hidden;border:0;background:transparent;color:var(--muted,#667487);width:100%;display:flex;justify-content:space-between;align-items:center;text-align:left;padding:8px 12px;line-height:18px;font-family:inherit;font-size:12px;cursor:pointer;white-space:nowrap}
.paper-table-sort>span:first-child{min-width:0;overflow:hidden;text-overflow:ellipsis}.paper-table-sort>span:last-child{flex-shrink:0}
.paper-table-resize{position:absolute;right:0;top:0;bottom:0;width:8px;z-index:2;cursor:col-resize;touch-action:none;user-select:none;outline:none}
.paper-table-resize::after{content:'';position:absolute;right:3px;top:7px;bottom:7px;width:1px;background:var(--line,#e1e6ec)}
.paper-table-resize:hover::after,.paper-table-resize:focus-visible::after,.paper-table-resize.is-dragging::after{width:2px;background:var(--accent,#365bc5)}
.paper-table-resize:focus-visible{outline:2px solid var(--accent,#365bc5);outline-offset:-2px}.paper-table-resize[aria-disabled=true]{cursor:wait}
body.resizing-table-columns,body.resizing-table-columns *{cursor:col-resize!important;user-select:none!important}
.paper-table-reset-widths{margin-right:auto}
.paper-table-grid .paper-table-check{width:36px;padding:0;text-align:center}.paper-table-check input{width:14px;height:14px;margin:0;vertical-align:middle;accent-color:var(--accent,#365bc5);cursor:pointer}.paper-table-grid tbody tr.is-checked{background:#f3f6ff}.paper-table-grid tbody tr.is-checked.is-selected{background:var(--soft,#edf2fc)}
.paper-table-sort:hover{background:var(--soft,#edf2fc)}.paper-table-sort.is-sorted{color:var(--accent,#365bc5)}
.paper-table-grid td{height:58px;padding:8px 12px;border-bottom:1px solid #edf0f4;vertical-align:middle;color:var(--muted,#667487);line-height:18px;overflow:hidden}
.paper-table-value{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;overflow-wrap:anywhere;max-height:36px}
.paper-table-priority{color:#926000;letter-spacing:1px;white-space:nowrap}.paper-table-sort:disabled{cursor:default}
.paper-table-grid tbody tr{cursor:pointer;outline-offset:-2px}.paper-table-grid tbody tr:hover{background:#f7f9fc}
.paper-table-grid tbody tr.is-selected{background:var(--soft,#edf2fc)}.paper-table-grid tbody tr.is-selected td:first-child{box-shadow:inset 3px 0 var(--accent,#365bc5)}
.paper-table-grid td.paper-table-title{color:var(--ink,#243347);font-size:13px;font-weight:500;line-height:19px}.paper-table-title .paper-table-value{max-height:38px}
.paper-table-tags{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:3px 4px;align-items:center;max-height:39px}
.paper-table-tag{min-width:0;border-radius:3px;padding:1px 5px;font-size:11px;line-height:16px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;background:color-mix(in srgb,var(--tag-color) 8%,white);color:color-mix(in srgb,var(--tag-color) 65%,#243347)}
.paper-table-tag:first-child{grid-column:1 / -1}.paper-table-more{grid-column:2;grid-row:2;border:1px solid var(--line,#e1e6ec);border-radius:3px;padding:0 4px;background:#fff;color:var(--muted,#667487);font-family:inherit;font-size:11px;line-height:16px;cursor:pointer}.paper-table-more:hover{color:var(--accent,#365bc5);border-color:var(--accent,#365bc5)}
.paper-table-empty{padding:40px 24px;text-align:center;color:var(--muted,#667487);font-size:13px}
.paper-table-empty p{margin:0;line-height:1.7}.paper-table-empty-actions{display:flex;flex-wrap:wrap;justify-content:center;gap:8px;margin-top:14px}
.paper-table-dialog{width:490px;max-height:80vh;padding:22px;border:1px solid var(--line,#e1e6ec);border-radius:10px;color:var(--ink,#243347);box-shadow:0 20px 70px #15284a25}
.paper-table-dialog::backdrop{background:#18324d35}.paper-table-dialog h2{margin:0 0 8px;font-size:16px}.paper-table-dialog p{font-size:12px;color:var(--muted,#667487);margin:0 0 16px}
.paper-table-column-list{max-height:48vh;overflow:auto;border:1px solid var(--line,#e1e6ec);border-radius:5px}
.paper-table-column-option{display:flex;align-items:center;gap:8px;padding:7px 10px;border-bottom:1px solid #edf0f4}.paper-table-column-option:last-child{border:0}
.paper-table-column-option label{display:flex;align-items:center;gap:9px;flex:1;min-width:0;font-size:12px;margin:0;overflow-wrap:anywhere}
.paper-table-column-option input{accent-color:var(--accent,#365bc5)}.paper-table-move{padding:1px 8px;font-size:13px}
.paper-table-dialog-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:18px}.paper-table-save{background:var(--accent,#365bc5);color:white;border-color:var(--accent,#365bc5)}.paper-table-save:hover{background:#294cae}
`;

export class PaperTable {
  constructor(container, { toolbarHost, onSelect = () => {}, onOpen = () => {}, onConfigChange = () => {}, onSelectionChange = () => {} } = {}) {
    this.callbacks = { onSelect, onOpen, onConfigChange, onSelectionChange };
    this.config = normalizeViewConfig();
    this.fieldNames = [];
    this.rows = new Map();
    this.controller = new AbortController();
    this.contextKey = null;
    this.pendingConfig = null;
    this.drag = null;
    this.checked = new Set();
    this.orderedIds = [];
    this.selectionAnchor = null;
    this.root = element('div', 'paper-table-root');
    this.style = element('style');
    this.style.textContent = TABLE_STYLE;
    const configure = element('button', 'paper-table-button', '显示列');
    this.configure = configure;
    configure.type = 'button';
    configure.setAttribute('aria-label', '配置文献表格显示列与顺序');
    configure.addEventListener('click', () => this.openColumns(), { signal: this.controller.signal });
    toolbarHost.append(configure);
    this.scroll = element('div', 'paper-table-scroll');
    this.table = element('table', 'paper-table-grid');
    this.table.setAttribute('aria-label', '文献列表');
    this.empty = element('div', 'paper-table-empty');
    this.empty.append(element('p', '', '当前范围没有文献'));
    this.scroll.append(this.table, this.empty);
    this.root.append(this.style, this.scroll);
    container.replaceChildren(this.root);
    this.table.addEventListener('click', event => {
      if (event.target.closest('.paper-table-resize')) return;
      const checkbox = event.target.closest('input[type="checkbox"]');
      if (checkbox) {
        if (checkbox.classList.contains('paper-select-all')) this.setChecked(checkbox.checked ? this.orderedIds : []);
        else if (checkbox.classList.contains('paper-select')) this.toggleChecked(checkbox.dataset.selectId, checkbox.checked, event.shiftKey);
        return;
      }
      const header = event.target.closest('button[data-sort-field]');
      if (header) {
        const sortField = header.dataset.sortField;
        if (this.readingList && sortField === 'readingPriority') return;
        const sortDirection = this.config.sortField === sortField && this.config.sortDirection === 'asc' ? 'desc' : 'asc';
        this.requestConfig({ ...this.config, columns: [...this.config.columns], sortField, sortDirection });
        return;
      }
      const row = event.target.closest('tr[data-paper-id]');
      if (row && (event.ctrlKey || event.metaKey)) { this.toggleChecked(row.dataset.paperId, !this.checked.has(row.dataset.paperId)); return; }
      if (row) { this.select(row.dataset.paperId); this.callbacks.onSelect(row.dataset.paperId); }
    }, { signal: this.controller.signal });
    this.table.addEventListener('dblclick', event => {
      const handle = event.target.closest('.paper-table-resize');
      if (handle) { event.preventDefault(); this.resetColumnWidth(handle.dataset.resizeField); return; }
      if (event.target.closest('.paper-table-more,input[type="checkbox"]') || event.ctrlKey || event.metaKey) return;
      const row = event.target.closest('tr[data-paper-id]');
      if (row) this.callbacks.onOpen(row.dataset.paperId);
    }, { signal: this.controller.signal });
    this.table.addEventListener('keydown', event => {
      if (event.target.matches('input[type="checkbox"]')) return;
      const row = event.target.closest('tr[data-paper-id]');
      if (!row || !['Enter', ' '].includes(event.key)) return;
      event.preventDefault();
      this.select(row.dataset.paperId);
      this.callbacks.onSelect(row.dataset.paperId);
      if (event.key === 'Enter' && event.shiftKey) this.callbacks.onOpen(row.dataset.paperId);
    }, { signal: this.controller.signal });
    this.bindColumnResize();
    this.widthObserver = new ResizeObserver(() => this.updateWidthAccessibility());
    this.widthObserver.observe(this.table);
  }

  setData(papers, { config = DEFAULT_VIEW, selectedId = null, colors = {}, fieldNames = [], contextKey = '', readingList = false, emptyMessage = '当前范围没有文献', emptyActions = [] } = {}) {
    this.cancelColumnResize();
    this.empty.replaceChildren(element('p', '', emptyMessage));
    if (emptyActions.length) {
      const actions = element('div', 'paper-table-empty-actions');
      for (const { id, label, onClick } of emptyActions) {
        const button = element('button', 'paper-table-button', label);
        button.type = 'button';
        if (id) button.id = id;
        button.addEventListener('click', onClick);
        actions.append(button);
      }
      this.empty.append(actions);
    }
    const changedContext = this.contextKey !== contextKey || this.readingList !== readingList;
    this.readingList = readingList;
    if (changedContext) {
      this.contextKey = contextKey;
      this.pendingConfig = null;
      this.selectionAnchor = null;
      this.dialog?.close();
    }
    this.fieldNames = availableFields(fieldNames);
    this.config = normalizeViewConfig(config, this.fieldNames);
    if (readingList && !this.config.columns.includes('readingPriority')) this.config.columns.splice(this.config.columns.indexOf('title') + 1, 0, 'readingPriority');
    const ordered = sortPapers(papers, this.config, { readingList });
    this.orderedIds = ordered.map(paper => String(paper.id));
    this.setChecked(changedContext ? [] : this.getCheckedIds().filter(id => this.orderedIds.includes(id)));
    const signature = JSON.stringify([readingList, this.config, ordered.map(paper => [paper.id, ...this.config.columns.map(field => getCellValue(paper, field))]), colors]);
    if (signature === this.signature) { this.applyColumnWidths(this.config.columnWidths); this.updateConfigControls(); this.updateCheckedControls(); this.select(selectedId); return; }
    this.signature = signature;
    const colgroup = element('colgroup');
    const checkboxCol = element('col'); checkboxCol.style.width = CHECKBOX_WIDTH + 'px'; colgroup.append(checkboxCol);
    const header = element('thead');
    const headerRow = element('tr');
    const checkHeader = element('th', 'paper-table-check');
    checkHeader.scope = 'col';
    const selectAll = element('input', 'paper-select-all');
    selectAll.type = 'checkbox'; selectAll.setAttribute('aria-label', '选择当前列表全部文献');
    checkHeader.append(selectAll); headerRow.append(checkHeader);
    for (const field of this.config.columns) {
      const label = COLUMNS[field]?.[0] || field.slice(6);
      const col = element('col');
      col.dataset.field = field;
      colgroup.append(col);
      const th = element('th');
      th.scope = 'col';
      th.dataset.field = field;
      const primaryPriority = readingList && field === 'readingPriority';
      const sorted = primaryPriority || field === this.config.sortField;
      const direction = primaryPriority ? 'desc' : this.config.sortDirection;
      th.setAttribute('aria-sort', primaryPriority ? 'descending' : !readingList && sorted ? direction === 'asc' ? 'ascending' : 'descending' : 'none');
      const button = element('button', `paper-table-sort${sorted ? ' is-sorted' : ''}`);
      button.type = 'button';
      button.dataset.sortField = field;
      button.setAttribute('aria-label', primaryPriority ? '待读星级固定从高到低排序' : `${readingList ? '同星级内' : ''}按${label}排序`);
      button.title = primaryPriority ? '星数越高越靠前' : `${readingList ? '同星级内' : ''}按${label}排序${sorted ? `（当前${direction === 'asc' ? '升序' : '降序'}）` : ''}`;
      button.append(element('span', '', label), element('span', '', sorted ? direction === 'asc' ? '↑' : '↓' : '↕'));
      const handle = element('span', 'paper-table-resize');
      handle.dataset.resizeField = field;
      handle.tabIndex = 0;
      handle.setAttribute('role', 'separator');
      handle.setAttribute('aria-orientation', 'vertical');
      handle.setAttribute('aria-label', '调整' + label + '列宽');
      handle.setAttribute('aria-valuemin', String(MIN_COLUMN_WIDTH));
      handle.setAttribute('aria-valuemax', String(MAX_COLUMN_WIDTH));
      handle.title = '拖动调整列宽；方向键微调；双击恢复此列默认宽度';
      th.append(button, handle);
      headerRow.append(th);
    }
    header.append(headerRow);
    const body = element('tbody');
    this.rows.clear();
    for (const paper of ordered) {
      const row = element('tr');
      row.dataset.paperId = String(paper.id);
      row.tabIndex = 0;
      row.setAttribute('aria-label', `${getCellValue(paper, 'title')}，回车选择，Shift 加回车打开`);
      const checkCell = element('td', 'paper-table-check');
      const check = element('input', 'paper-select');
      check.type = 'checkbox'; check.dataset.selectId = String(paper.id);
      check.setAttribute('aria-label', '选择文献：' + getCellValue(paper, 'title'));
      checkCell.append(check); row.append(checkCell);
      for (const field of this.config.columns) {
        const cell = element('td', field === 'title' ? 'paper-table-title' : '');
        const value = getCellValue(paper, field);
        cell.title = value;
        if (field === 'readingPriority') {
          const description = readingPriority(paper) ? `待读优先级：${readingPriority(paper)} 星` : '未加入待读';
          cell.title = description;
          const stars = element('span', 'paper-table-priority', value);
          stars.setAttribute('aria-label', description);
          cell.append(stars);
        } else if (field === 'tags' && Array.isArray(paper.tags) && paper.tags.length) {
          const tags = element('div', 'paper-table-tags');
          for (const tag of paper.tags.slice(0, 2)) {
            const chip = element('span', 'paper-table-tag', tagSegments(tag).slice(-2).join(' › '));
            chip.title = tag;
            chip.style.setProperty('--tag-color', colorForTag(tag, colors));
            tags.append(chip);
          }
          if (paper.tags.length > 2) {
            const more = element('button', 'paper-table-more', '+' + (paper.tags.length - 2));
            more.type = 'button';
            more.title = paper.tags.slice(2).join('\n');
            more.setAttribute('aria-label', '查看全部 ' + paper.tags.length + ' 个标签');
            tags.append(more);
          }
          cell.append(tags);
        } else cell.append(element('span', 'paper-table-value', value || '—'));
        row.append(cell);
      }
      this.rows.set(String(paper.id), row);
      body.append(row);
    }
    this.table.replaceChildren(colgroup, header, body);
    this.applyColumnWidths(this.config.columnWidths);
    this.updateConfigControls();
    this.updateCheckedControls();
    this.empty.hidden = ordered.length > 0;
    this.select(selectedId);
  }


  getCheckedIds() { return [...this.checked]; }

  clearChecked() { this.selectionAnchor = null; this.setChecked([]); }

  setChecked(ids) {
    const next = new Set(ids);
    const changed = next.size !== this.checked.size || [...next].some(id => !this.checked.has(id));
    this.checked = next;
    this.updateCheckedControls();
    if (changed) this.callbacks.onSelectionChange(this.getCheckedIds());
  }

  toggleChecked(id, checked, range = false) {
    const next = new Set(this.checked);
    const start = this.orderedIds.indexOf(this.selectionAnchor);
    const end = this.orderedIds.indexOf(id);
    const targets = range && start >= 0 && end >= 0 ? this.orderedIds.slice(Math.min(start, end), Math.max(start, end) + 1) : [id];
    for (const target of targets) { if (checked) next.add(target); else next.delete(target); }
    this.selectionAnchor = id;
    this.setChecked(next);
  }

  updateCheckedControls() {
    for (const [id, row] of this.rows) {
      row.classList.toggle('is-checked', this.checked.has(id));
      const checkbox = row.querySelector('.paper-select');
      if (checkbox) checkbox.checked = this.checked.has(id);
    }
    const all = this.table.querySelector('.paper-select-all');
    if (all) {
      all.checked = this.orderedIds.length > 0 && this.checked.size === this.orderedIds.length;
      all.indeterminate = this.checked.size > 0 && this.checked.size < this.orderedIds.length;
      all.disabled = this.orderedIds.length === 0;
    }
  }

  applyColumnWidths(widths) {
    const fixed = !!widths && Object.keys(widths).length > 0;
    let totalWidth = CHECKBOX_WIDTH;
    for (const col of this.table.querySelectorAll('col[data-field]')) {
      const field = col.dataset.field;
      const width = widths?.[field] ?? defaultColumnWidth(field);
      col.style.width = !fixed && field === 'title' ? '' : width + 'px';
      totalWidth += width;
    }
    this.table.style.width = fixed ? totalWidth + 'px' : '';
    this.table.style.minWidth = totalWidth + 'px';
    this.updateWidthAccessibility();
  }

  updateWidthAccessibility() {
    for (const handle of this.table.querySelectorAll('.paper-table-resize')) {
      const width = Math.round(handle.parentElement.getBoundingClientRect().width);
      handle.setAttribute('aria-valuenow', String(width));
      handle.setAttribute('aria-valuetext', width + ' 像素');
    }
  }

  captureColumnWidths() {
    const widths = { ...this.config.columnWidths };
    for (const cell of this.table.querySelectorAll('th[data-field]')) {
      widths[cell.dataset.field] = clampColumnWidth(cell.getBoundingClientRect().width);
    }
    return widths;
  }

  updateConfigControls() {
    const busy = !!this.pendingConfig;
    this.configure.disabled = busy;
    for (const button of this.table.querySelectorAll('.paper-table-sort')) button.disabled = busy || (this.readingList && button.dataset.sortField === 'readingPriority');
    for (const handle of this.table.querySelectorAll('.paper-table-resize')) handle.setAttribute('aria-disabled', String(busy));
  }

  async requestConfig(config, focusField) {
    if (this.pendingConfig) return;
    const request = { contextKey: this.contextKey };
    const focused = document.activeElement;
    this.pendingConfig = request;
    this.updateConfigControls();
    try {
      await this.callbacks.onConfigChange(normalizeViewConfig(config, this.fieldNames));
    } finally {
      if (this.pendingConfig !== request) return;
      this.pendingConfig = null;
      this.applyColumnWidths(this.config.columnWidths);
      this.updateConfigControls();
      if (focusField && (document.activeElement === document.body || document.activeElement === focused)) {
        [...this.table.querySelectorAll('.paper-table-resize')].find(handle => handle.dataset.resizeField === focusField)?.focus({ preventScroll: true });
      }
    }
  }

  cancelColumnResize() { this.finishColumnResize(true); }

  finishColumnResize(canceled = false) {
    const drag = this.drag;
    if (!drag) return;
    this.drag = null;
    drag.handle.classList.remove('is-dragging');
    document.body.classList.remove('resizing-table-columns');
    if (drag.handle.hasPointerCapture(drag.pointerId)) drag.handle.releasePointerCapture(drag.pointerId);
    if (canceled || drag.contextKey !== this.contextKey || drag.widths[drag.field] === drag.startWidth) {
      this.applyColumnWidths(this.config.columnWidths);
      return;
    }
    this.requestConfig({ ...this.config, columnWidths: drag.widths }, drag.field);
  }

  resetColumnWidth(field) {
    if (this.pendingConfig) return;
    this.cancelColumnResize();
    const columnWidths = this.captureColumnWidths();
    columnWidths[field] = defaultColumnWidth(field);
    this.applyColumnWidths(columnWidths);
    this.requestConfig({ ...this.config, columnWidths }, field);
  }

  bindColumnResize() {
    const options = { signal: this.controller.signal };
    this.table.addEventListener('pointerdown', event => {
      const handle = event.target.closest('.paper-table-resize');
      if (!handle || event.button !== 0 || this.pendingConfig || this.drag) return;
      event.preventDefault();
      handle.focus({ preventScroll: true });
      const widths = this.captureColumnWidths();
      const field = handle.dataset.resizeField;
      this.drag = { handle, field, widths, startWidth: widths[field], x: event.clientX, pointerId: event.pointerId, contextKey: this.contextKey };
      handle.setPointerCapture(event.pointerId);
      handle.classList.add('is-dragging');
      document.body.classList.add('resizing-table-columns');
      this.applyColumnWidths(widths);
    }, options);
    this.table.addEventListener('pointermove', event => {
      const drag = this.drag;
      if (!drag || drag.pointerId !== event.pointerId) return;
      drag.widths[drag.field] = clampColumnWidth(drag.startWidth + event.clientX - drag.x);
      this.applyColumnWidths(drag.widths);
    }, options);
    this.table.addEventListener('pointerup', event => { if (this.drag?.pointerId === event.pointerId) this.finishColumnResize(); }, options);
    for (const name of ['pointercancel', 'lostpointercapture']) {
      this.table.addEventListener(name, event => { if (this.drag?.pointerId === event.pointerId) this.cancelColumnResize(); }, options);
    }
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || !this.drag) return;
      event.preventDefault(); event.stopPropagation();
      this.cancelColumnResize();
    }, { ...options, capture: true });
    this.table.addEventListener('keydown', event => {
      const handle = event.target.closest('.paper-table-resize');
      if (!handle || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      if (this.pendingConfig || this.drag) return;
      const field = handle.dataset.resizeField;
      const columnWidths = this.captureColumnWidths();
      const change = (event.shiftKey ? 30 : 10) * (event.key === 'ArrowLeft' ? -1 : 1);
      columnWidths[field] = event.key === 'Home' ? MIN_COLUMN_WIDTH : event.key === 'End' ? MAX_COLUMN_WIDTH : clampColumnWidth(columnWidths[field] + change);
      this.applyColumnWidths(columnWidths);
      this.requestConfig({ ...this.config, columnWidths }, field);
    }, options);
  }

  select(id) {
    const previous = this.rows.get(this.selectedId);
    if (previous) { previous.classList.remove('is-selected'); previous.setAttribute('aria-selected', 'false'); }
    this.selectedId = id == null ? null : String(id);
    const current = this.rows.get(this.selectedId);
    if (current) { current.classList.add('is-selected'); current.setAttribute('aria-selected', 'true'); }
  }

  openColumns() {
    if (this.pendingConfig || this.dialog?.open) return;
    this.cancelColumnResize();
    this.dialog?.remove();
    const dialog = element('dialog', 'paper-table-dialog');
    this.dialog = dialog;
    dialog.setAttribute('aria-label', '配置文献台表格列');
    const title = element('h2', '', '选择显示列');
    const hint = element('p', '', `勾选需要的信息，用箭头调整列顺序。${this.readingList ? '题名与待读星级始终保留；星级优先从高到低排序。' : '题名始终保留。'}`);
    const list = element('div', 'paper-table-column-list');
    const available = [...Object.keys(COLUMNS), ...this.fieldNames.map(field => `field:${field}`)];
    const order = [...this.config.columns, ...available.filter(field => !this.config.columns.includes(field))];
    const selected = new Set(this.config.columns);
    let resetWidths = false;
    const paint = () => {
      list.replaceChildren();
      order.forEach((field, index) => {
        const row = element('div', 'paper-table-column-option');
        const labelText = COLUMNS[field]?.[0] || field.slice(6);
        const label = element('label');
        const checkbox = element('input');
        checkbox.type = 'checkbox'; checkbox.checked = selected.has(field); checkbox.disabled = field === 'title' || (this.readingList && field === 'readingPriority');
        checkbox.addEventListener('change', () => checkbox.checked ? selected.add(field) : selected.delete(field));
        label.append(checkbox, element('span', '', labelText));
        row.append(label);
        for (const [direction, symbol] of [[-1, '↑'], [1, '↓']]) {
          const move = element('button', 'paper-table-button paper-table-move', symbol);
          move.type = 'button';
          move.disabled = index + direction < 0 || index + direction >= order.length;
          move.setAttribute('aria-label', `${labelText}${direction < 0 ? '上移' : '下移'}`);
          move.addEventListener('click', () => {
            [order[index], order[index + direction]] = [order[index + direction], order[index]];
            paint();
            list.children[index + direction]?.querySelector(direction < 0 ? 'button' : 'button:last-child')?.focus();
          });
          row.append(move);
        }
        list.append(row);
      });
    };
    paint();
    const actions = element('div', 'paper-table-dialog-actions');
    const reset = element('button', 'paper-table-button paper-table-reset-widths', '恢复默认列宽');
    reset.type = 'button';
    reset.disabled = !this.config.columnWidths;
    reset.addEventListener('click', () => { resetWidths = true; reset.disabled = true; reset.textContent = '保存后恢复默认列宽'; });
    const cancel = element('button', 'paper-table-button', '取消');
    cancel.type = 'button'; cancel.addEventListener('click', () => dialog.close());
    const save = element('button', 'paper-table-button paper-table-save', '保存设置');
    save.type = 'button';
    save.addEventListener('click', () => {
      const config = normalizeViewConfig({ ...this.config, ...(resetWidths ? { columnWidths: undefined } : {}), columns: order.filter(field => selected.has(field)) }, this.fieldNames);
      dialog.close();
      this.requestConfig(config);
    });
    actions.append(reset, cancel, save);
    dialog.append(title, hint, list, actions);
    this.root.append(dialog);
    dialog.showModal();
  }

  destroy() {
    this.cancelColumnResize();
    this.pendingConfig = null;
    this.widthObserver.disconnect();
    this.controller.abort();
    this.dialog?.close();
    this.configure.remove();
    this.root.remove();
    this.rows.clear();
  }
}
