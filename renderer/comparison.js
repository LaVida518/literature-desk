export const COMPARISON_GROUPS = Object.freeze({
  '总览': ['文献类型', '研究问题', '关键词', '核心结论', '精读状态'],
  '研究设计': ['研究对象', '数据来源', '样本量', '研究方法', '评价指标'],
  '结果与讨论': ['主要发现', '局限性', '未来方向', '备注'],
});

export function comparisonValue(paper, field) {
  const value = paper.fields && Object.hasOwn(paper.fields, field) ? paper.fields[field] : null;
  if (value == null || value === '' || (Array.isArray(value) && !value.length)) return '未整理';
  if (Array.isArray(value)) return value.map(item => typeof item === 'boolean' ? (item ? '是' : '否') : String(item)).join('；');
  return typeof value === 'boolean' ? (value ? '是' : '否') : String(value);
}

export function comparisonPapers(papers, checkedIds, onlyChecked) {
  if (!onlyChecked) return papers;
  const checked = new Set(checkedIds);
  return papers.filter(paper => checked.has(paper.id));
}

function element(tag, className, text) {
  const result = document.createElement(tag);
  if (className) result.className = className;
  if (text !== undefined) result.textContent = text;
  return result;
}

export class ComparisonView {
  constructor(host, { onRead, onPdf, onSelect }) {
    this.host = host; this.callbacks = { onRead, onPdf, onSelect };
    this.group = '总览'; this.onlyChecked = false; this.papers = []; this.checkedIds = [];
    const toolbar = element('div', 'comparison-toolbar');
    const label = element('label', '', '比较维度 ');
    this.select = element('select'); this.select.setAttribute('aria-label', '文献比较维度');
    this.setPlugins([]);
    this.select.addEventListener('change', () => { this.group = this.select.value; this.render(); }); label.append(this.select);
    const selection = element('label', 'comparison-selected');
    this.checkbox = element('input'); this.checkbox.type = 'checkbox';
    this.checkbox.addEventListener('change', () => { this.onlyChecked = this.checkbox.checked; this.render(); });
    selection.append(this.checkbox, document.createTextNode('仅比较已勾选文献'));
    this.count = element('span', 'comparison-count');
    toolbar.append(label, selection, this.count);
    const hint = element('p', 'comparison-hint', '范围随左侧分类与搜索更新。缺失字段显示“未整理”，不表示论文未涉及；“待核实”与已确认的“未涉及”保持原记录。可先在文献列表勾选，再限制比较范围。');
    this.scroll = element('div', 'comparison-scroll');
    host.append(toolbar, hint, this.scroll);
  }

  setPlugins(plugins) {
    this.groups = new Map(Object.entries(COMPARISON_GROUPS));
    this.select.replaceChildren();
    for (const name of this.groups.keys()) this.select.add(new Option(name, name));
    for (const plugin of plugins) {
      for (const { label, fields } of plugin.comparisons) {
        const key = plugin.id + ':' + label;
        this.groups.set(key, fields);
        this.select.add(new Option(plugin.name + ' · ' + label, key));
      }
    }
    if (!this.groups.has(this.group)) this.group = '总览';
    this.select.value = this.group;
  }

  setData(papers, checkedIds) { this.papers = papers; this.checkedIds = checkedIds; this.render(); }

  render() {
    const papers = comparisonPapers(this.papers, this.checkedIds, this.onlyChecked);
    this.count.textContent = `${papers.length} 篇 · 已勾选 ${this.checkedIds.length} 篇`;
    const table = element('table', 'comparison-table');
    table.setAttribute('aria-label', '文献对比：' + this.select.selectedOptions[0].textContent);
    const head = element('thead'); const header = element('tr');
    const titleHead = element('th', 'comparison-title', '文献 / 阅读状态'); titleHead.scope = 'col'; header.append(titleHead);
    for (const field of this.groups.get(this.group)) { const cell = element('th', '', field); cell.scope = 'col'; header.append(cell); }
    head.append(header); table.append(head);
    const body = element('tbody');
    for (const paper of papers) {
      const row = element('tr'); row.dataset.comparisonId = paper.id;
      const title = element('th', 'comparison-title'); title.scope = 'row';
      const pick = element('button', 'comparison-paper-title', paper.title); pick.addEventListener('click', () => this.callbacks.onSelect(paper.id));
      title.append(pick, element('div', 'comparison-paper-meta', [paper.authors?.join('；'), paper.year].filter(Boolean).join(' · ')), element('div', 'comparison-status', comparisonValue(paper, '精读状态')));
      const actions = element('div', 'comparison-actions');
      const read = element('button', 'button', '精读笔记'); read.disabled = !paper.notePath; read.addEventListener('click', () => this.callbacks.onRead(paper.id));
      const pdf = element('button', 'button', 'PDF'); pdf.disabled = !paper.pdfPath; pdf.addEventListener('click', () => this.callbacks.onPdf(paper.id));
      actions.append(read, pdf); title.append(actions); row.append(title);
      for (const field of this.groups.get(this.group)) {
        const value = comparisonValue(paper, field); const cell = element('td', value === '未整理' ? 'comparison-missing' : '', value);
        row.append(cell);
      }
      body.append(row);
    }
    table.append(body);
    this.scroll.replaceChildren(papers.length ? table : element('div', 'comparison-empty', this.onlyChecked ? '当前范围没有已勾选文献。回到文献列表勾选，或取消“仅比较已勾选文献”。' : '当前范围没有文献。'));
  }
}
