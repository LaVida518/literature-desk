const READING_CARD = [
  '---',
  'title: "论文完整题名"',
  'authors: ["作者姓名"]',
  'year: 2026',
  'journal: "期刊名称"',
  'doi: ""',
  'pdf: "论文.pdf"',
  'tags: []',
  'collections: []',
  '---',
  '',
  '# 阅读笔记',
  '',
  '研究问题：',
  '',
  '方法与结论：',
].join('\n');

export const TUTORIAL_COURSES = [
  { id: 'basics', title: '认识文献台', description: '在真实界面上练习浏览、调列宽、多选、标签与分类。', steps: [
    { title: '打开你的文献库', targets: ['#open-library'], paragraphs: [
      '点“打开库”，选择存放 PDF 和 Markdown 阅读卡的文件夹。左侧会显示当前库名。',
      '教学框不会代你操作。你可以直接点击高亮位置，也可以先用“下一步”完整看一遍。'
    ], action: { name: 'open-library', label: '选择文献库' } },
    { title: '分类与文件夹，分别怎么用', targets: ['#folder-section'], needsLibrary: true, paragraphs: [
      '新建分类不会创建文件夹。一篇文献可以加入多个分类。“文件夹”显示库内已有文献的实际目录。',
      '点名称查看文献，点左侧箭头展开或收起。“包含下级”决定是否一起显示下级文献。'
    ] },
    { title: '搜索与筛选，快速找到文献', targets: ['#search'], needsLibrary: true, paragraphs: [
      '在上方搜索题名、作者、年份或标签（Ctrl K）。搜索会叠加当前分类和标签范围。',
      '左侧分级标签中，点箭头展开，点名称筛选这一级和下级；再点取消。看不到目标时，回到“全部文献”并清除筛选。'
    ], action: { name: 'show-all', label: '回到全部文献并清除筛选' } },
    { title: '查看详情，打开原论文', targets: ['#inspector', '#list-panel tbody tr'], needsPapers: true, needsList: true, paragraphs: [
      '单击一行查看右侧详情；双击一行，或点击详情里的“打开 PDF”，用系统阅读器打开论文。',
      '“文件与标识”可展开路径和 DOI；有阅读卡时可展开原文。单击查看详情不会自动勾选这篇文献。'
    ] },
    { title: '让文献表适合你的阅读习惯', targets: ['#list-panel thead', '#table-tools'], needsPapers: true, needsList: true, paragraphs: [
      '拖动每列表头右边线调整列宽，双击边线恢复该列默认宽度。点击表头文字切换排序。',
      '点右上“显示列”选择字段、调整顺序；列宽、顺序和排序按当前分类或文件夹分别记住。'
    ] },
    { title: '调整各个板块的大小', targets: ['#sidebar-resizer'], paragraphs: [
      '拖动导航栏右边线改变左右宽度；拖动分类与标签之间的横线分配上下空间。打开详情后，也能拖动其左边线。',
      '双击分隔线恢复默认；用 Tab 聚焦后可用方向键微调。调整后的面板大小会自动保存。'
    ] },
    { title: '先勾选，再批量处理', targets: ['#list-panel .paper-select-all', '#list-panel .paper-select'], needsPapers: true, needsList: true, paragraphs: [
      '点每行左侧方框勾选文献，表头方框全选当前列表；按住 Shift 点击方框可连续选择，Ctrl 点击行可切换勾选。',
      '勾选后，上方会出现批量工具条。切换分类会清空勾选；筛选时，不再可见的文献会取消勾选。'
    ], showChecked: true },
    { title: '给所选文献添加同一标签', targets: ['#batch-tag', '#list-panel .paper-select'], needsPapers: true, needsList: true, paragraphs: [
      '先勾选文献，再点击批量工具条的“添加标签”。优先选已有标签，减少意义重复的名称。',
      '用“一级/二级/三级”表达完整路径，例如“阅读/进度/精读”。批量添加会保留原有标签；也可在单篇详情中添加或移除。'
    ], showChecked: true },
    { title: '新建分类，一篇可以加入多个', targets: ['#new-collection', '#batch-collection', '#collections-mode'], needsLibrary: true, paragraphs: [
      '在左侧“分类”页点“＋ 分类”新建分类，用 / 创建下级。勾选文献后，点“加入分类”批量添加归属。',
      '这不会新建磁盘文件夹，也不会复制或移动原文献；同一篇可加入多个分类，全部文献中仍只计一次。当前还不能重命名、删除分类或移除归属。'
    ] },
    { title: '用图谱看标签之间的联系', targets: ['#graph-tab'], needsLibrary: true, paragraphs: [
      '切到“聚类图谱”，每个点是一篇文献。滚轮缩放、拖动画布平移，双击节点打开 PDF。',
      '详情中的“图谱主要分组”决定节点分区。“跨标签关联”的连线表示标签联系，不是论文引用关系。'
    ], action: { name: 'show-graph', label: '切换到聚类图谱' } },
    { title: '导出，并记住你的数据在哪里', targets: ['#export-bib'], needsLibrary: true, paragraphs: [
      '有勾选时，“导出所选”只导出这些文献的 BibTeX；没有勾选时，导出当前分类和筛选结果。题录缺失的字段不会自动补全。',
      '标签、应用分类及显示设置保存在本机，原 PDF 和阅读卡保持原样。左下“数据位置”可查看保存路径；以后随时从“帮助”重新打开教学。'
    ], showChecked: true },
  ] },
  { id: 'new-papers', title: '添加新文献', description: '拿到一篇 PDF 后：放进库、刷新、找到它，再整理和引用。', steps: [
    { title: '拿到新 PDF：先放进当前库', targets: ['#library-name', '#open-library'], paragraphs: [
      '打开下面这个文献库的文件夹，把新 PDF 复制进去，或放入你已有的子文件夹。文件先取好名称、放好位置。',
      '文献台会读取这里的文件，不会替你复制或移动原文献；不需要新建“未读”或“未标注”标签。'
    ], showRoot: true, action: { name: 'reveal-library', label: '打开文献库文件夹' } },
    { title: '回到文献台，点一下刷新', targets: ['#refresh'], needsLibrary: true, paragraphs: [
      '放好 PDF 后，回到文献台，点左侧“刷新”（F5）。新文件会进入文献列表。',
      '如果底部出现“读取提示”，点开查看具体原因。刷新会保留已有标签，不会替新文献自动添加标签。'
    ], action: { name: 'refresh-library', label: '刷新，读取新文献' } },
    { title: '找到刚放进来的文献', targets: ['#search'], needsLibrary: true, paragraphs: [
      '先回到“全部文献”并清除筛选，再在上方搜索新论文的题名或文件名。当前没有按“新增时间”查找的功能。',
      '找不到时，先确认文件放在当前库里，再检查是否已经刷新。旧的分类或标签筛选也可能挡住新文献。'
    ], action: { name: 'show-all', label: '显示全部文献，清除筛选' } },
    { title: '核对原文，再开始阅读', targets: ['#inspector', '#list-panel tbody tr'], needsPapers: true, needsList: true, paragraphs: [
      '单击这篇文献，在右侧看详情；点“打开 PDF”确认是正确的论文，也可以直接双击列表中的文献。',
      '只有 PDF 时，题名取自文件名，作者、年份和 DOI 不会自动补全。需要完整题录或阅读笔记，可展开下面的可选说明。'
    ], showTemplate: true },
    { title: '给新文献添加有用的标签', targets: ['#batch-tag', '#list-panel .paper-select'], needsPapers: true, needsList: true, paragraphs: [
      '勾选这一批新文献，点上方出现的“添加标签”。优先选你已有的三级标签，比如“阅读/进度/精读”。',
      '共同的标签可以一起加；只有某篇适用的内容，去右侧详情单独调整。按论文实际内容选择，不必为了凑齐标签而添加。'
    ], showChecked: true },
    { title: '把文献加入正在研究的课题', targets: ['#batch-collection', '#new-collection', '#collections-mode'], needsPapers: true, needsList: true, paragraphs: [
      '勾选文献，点“加入分类”，选择已有课题或直接输入新名称。也可以在左侧“分类”页点“＋ 分类”，用 / 创建下级。',
      '一篇文献可以同时属于多个课题分类；原文件仍留在原位置，不会复制或移动。分类和磁盘文件夹是两种不同的整理方式。'
    ], showChecked: true },
    { title: '需要引用时，导出选中的文献', targets: ['#export-bib'], needsPapers: true, needsList: true, paragraphs: [
      '勾选需要引用的文献，确认上方显示的勾选数量，再点“导出所选”保存 BibTeX。没有勾选时会导出当前筛选结果。',
      '导出前检查题录是否齐全；空缺字段不会自动补全。以后加新文献，就按“放入 → 刷新 → 找到 → 核对 → 整理”的顺序处理。'
    ], showChecked: true },
  ] },
];

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function visibleRect(node) {
  if (!node?.isConnected || node.closest('[hidden]')) return null;
  const style = getComputedStyle(node);
  if (style.display === 'none' || style.visibility === 'hidden') return null;
  const rect = node.getBoundingClientRect();
  let left = Math.max(0, rect.left), top = Math.max(0, rect.top);
  let right = Math.min(innerWidth, rect.right), bottom = Math.min(innerHeight, rect.bottom);
  for (let parent = node.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
    const css = getComputedStyle(parent);
    const bounds = parent.getBoundingClientRect();
    if (/(auto|scroll|hidden|clip)/.test(css.overflowX)) { left = Math.max(left, bounds.left); right = Math.min(right, bounds.right); }
    if (/(auto|scroll|hidden|clip)/.test(css.overflowY)) { top = Math.max(top, bounds.top); bottom = Math.min(bottom, bounds.bottom); }
  }
  return right > left && bottom > top ? { left, top, right, bottom, width: right - left, height: bottom - top } : null;
}

export class Tutorial {
  constructor({ getContext, onAction }) {
    this.getContext = getContext;
    this.onAction = onAction;
    this.active = false;
    this.destroyed = false;
    this.frame = null;
    this.actionPending = false;
  }

  get isActive() { return this.active; }

  open(course) {
    if (this.destroyed) return;
    if (!this.active) {
      this.returnFocus = document.activeElement;
      this.returnFocusId = this.returnFocus?.id;
    }
    this.clearUI();
    this.active = true;
    this.course = TUTORIAL_COURSES.find(item => item.id === course);
    if (!this.course) { this.showPicker(); return; }
    this.index = 0;
    this.showCard();
    this.renderStep(true);
  }

  showPicker() {
    const picker = element('dialog', 'tutorial-picker');
    picker.id = 'tutorial-picker';
    picker.setAttribute('aria-labelledby', 'tutorial-picker-title');
    const header = element('div', 'tutorial-picker-heading');
    const title = element('h2', '', '一步步使用文献台');
    title.id = 'tutorial-picker-title';
    const close = element('button', 'icon-button', '×');
    close.id = 'close-tutorial-picker';
    close.type = 'button'; close.setAttribute('aria-label', '关闭教学选择');
    close.addEventListener('click', () => this.close());
    header.append(title, close);
    picker.append(header, element('p', 'tutorial-picker-intro', '教学会指向软件上的实际按钮。你可以边看边操作，也可以只浏览步骤；下一步不会代你修改资料。'));
    const options = element('div', 'tutorial-course-options');
    for (const course of TUTORIAL_COURSES) {
      const button = element('button', 'tutorial-course');
      button.type = 'button'; button.dataset.course = course.id;
      const copy = element('span', 'tutorial-course-copy');
      copy.append(element('strong', '', course.title), element('span', '', course.description));
      const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      icon.setAttribute('viewBox', '0 0 24 24'); icon.setAttribute('aria-hidden', 'true');
      icon.classList.add('tutorial-course-icon');
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', course.id === 'basics'
        ? 'M12 5.5C9 3.5 5.5 3 3 4v15c3-1 6-.5 9 1.5C15 18.5 18 18 21 19V4c-2.5-1-6-.5-9 1.5Zm0 0v15M6 8l3 1M6 12l3 1M15 9l3-1M15 13l3-1'
        : 'M3 7V4h7l2 3h9v13H3V7Zm0 0h18M12 10v7M8.5 13.5h7');
      icon.append(path);
      button.append(icon, copy, element('span', 'tutorial-course-count', course.steps.length + ' 步 →'));
      button.addEventListener('click', () => this.open(course.id));
      options.append(button);
    }
    picker.append(options, element('p', 'tutorial-picker-foot', '可随时退出；以后从“帮助”菜单或 F1 重新打开。'));
    picker.addEventListener('cancel', event => { event.preventDefault(); this.close(); });
    picker.addEventListener('close', () => { if (this.picker === picker) this.close(); });
    this.picker = picker;
    document.body.append(picker);
    picker.showModal();
    options.querySelector('button').focus();
  }

  showCard() {
    this.highlight = element('div', 'tutorial-highlight');
    this.highlight.id = 'tutorial-highlight';
    this.highlight.setAttribute('aria-hidden', 'true');
    this.card = element('section', 'tutorial-card');
    this.card.id = 'tutorial-card';
    this.card.tabIndex = -1;
    this.card.setAttribute('role', 'dialog');
    this.card.setAttribute('aria-modal', 'false');
    this.card.setAttribute('aria-labelledby', 'tutorial-title');
    const heading = element('div', 'tutorial-card-heading');
    this.progress = element('span', 'tutorial-progress');
    this.progress.id = 'tutorial-progress';
    const close = element('button', 'icon-button', '×');
    close.id = 'tutorial-close';
    close.type = 'button'; close.setAttribute('aria-label', '退出教学');
    close.addEventListener('click', () => this.close());
    heading.append(this.progress, close);
    this.title = element('h2');
    this.title.id = 'tutorial-title';
    this.title.setAttribute('aria-live', 'polite');
    this.stepSelect = element('select', 'tutorial-step-select');
    this.stepSelect.id = 'tutorial-step-select';
    this.stepSelect.setAttribute('aria-label', '跳转教学步骤');
    for (const [index, step] of this.course.steps.entries()) {
      const option = element('option', '', (index + 1) + '. ' + step.title);
      option.value = String(index); this.stepSelect.append(option);
    }
    this.stepSelect.addEventListener('change', () => this.goTo(Number(this.stepSelect.value)));
    this.body = element('div', 'tutorial-body');
    this.body.id = 'tutorial-body';
    this.context = element('p', 'tutorial-context');
    this.context.id = 'tutorial-context';
    this.context.setAttribute('role', 'status');
    this.action = element('button', 'button tutorial-action');
    this.action.id = 'tutorial-action'; this.action.type = 'button';
    this.action.addEventListener('click', () => this.runAction());
    this.error = element('p', 'tutorial-error');
    this.error.setAttribute('role', 'status'); this.error.hidden = true;
    const footer = element('div', 'tutorial-card-footer');
    const courses = element('button', 'text-button', '教学目录');
    courses.id = 'tutorial-courses'; courses.type = 'button';
    courses.addEventListener('click', () => this.open());
    this.prev = element('button', 'button', '上一步');
    this.prev.id = 'tutorial-prev'; this.prev.type = 'button';
    this.prev.addEventListener('click', () => this.goTo(this.index - 1));
    this.next = element('button', 'button primary', '下一步');
    this.next.id = 'tutorial-next'; this.next.type = 'button';
    this.next.addEventListener('click', () => this.index === this.course.steps.length - 1 ? this.close() : this.goTo(this.index + 1));
    footer.append(courses, this.prev, this.next);
    const scroll = element('div', 'tutorial-card-scroll');
    scroll.append(this.title, this.stepSelect, this.body, this.context, this.action, this.error);
    this.card.append(heading, scroll, footer);
    document.body.append(this.highlight, this.card);
    this.controller = new AbortController();
    const signal = this.controller.signal;
    window.addEventListener('resize', () => this.schedule(), { signal });
    document.addEventListener('scroll', () => this.schedule(), { capture: true, passive: true, signal });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !this.otherDialog() && !event.defaultPrevented) {
        event.preventDefault(); this.close();
      }
    }, { capture: true, signal });
    this.resizeObserver = new ResizeObserver(() => this.schedule());
    this.resizeObserver.observe(this.card);
    this.mutationObserver = new MutationObserver(records => {
      if (records.some(record => !record.target.closest?.('.tutorial-card,.tutorial-highlight,.tutorial-picker'))) this.schedule();
    });
    this.mutationObserver.observe(document.body, {
      subtree: true, childList: true, attributes: true, attributeFilter: ['hidden', 'open', 'class', 'style', 'disabled'],
    });
    this.card.focus({ preventScroll: true });
  }

  otherDialog() {
    return [...document.querySelectorAll('dialog[open]')].some(dialog => dialog !== this.picker);
  }

  goTo(index) {
    if (!this.course || !Number.isInteger(index) || index < 0 || index >= this.course.steps.length) return;
    this.index = index;
    this.renderStep(true);
    this.next.focus({ preventScroll: true });
  }

  renderStep(scroll) {
    const step = this.course.steps[this.index];
    this.progress.textContent = this.course.title + ' · ' + (this.index + 1) + ' / ' + this.course.steps.length;
    this.card.dataset.course = this.course.id;
    this.card.dataset.step = String(this.index);
    this.title.textContent = step.title;
    this.stepSelect.value = String(this.index);
    this.prev.disabled = this.index === 0;
    this.next.textContent = this.index === this.course.steps.length - 1 ? '完成教学' : '下一步';
    this.body.replaceChildren(...step.paragraphs.map(text => element('p', '', text)));
    if (step.tip) this.body.append(element('p', 'tutorial-important', step.tip));
    if (step.showRoot) {
      const root = element('code', 'tutorial-library-root', this.getContext().libraryRoot || '尚未打开文献库');
      root.id = 'tutorial-library-root';
      this.body.append(root);
    }
    if (step.showTemplate) {
      const details = element('details', 'tutorial-template');
      details.append(element('summary', '', '可选：补充题录与 Markdown 阅读笔记'));
      details.append(element('p', '', '用你自己的编辑器创建阅读卡。同目录的“论文.md”和“论文.pdf”会自动合为一条记录。若文件名不同，用 pdf 属性填写从阅读卡所在目录出发的库内相对路径；正文中的 PDF 链接不会建立关联。'));
      details.append(element('p', 'tutorial-important', '如果需要阅读卡，建议先准备好，再加标签和分类。已标记的独立 PDF 后补关联阅读卡会变成另一条记录，标签和应用分类目前不会自动迁移；移动或改名也不会自动跟随。'));
      details.append(element('p', '', '示例文件名：论文.md。请替换成真实题录；未知字段请删去，不要照抄示例值。保存后回到文献台刷新。'));
      const template = element('pre', '', READING_CARD);
      template.tabIndex = 0; template.setAttribute('aria-label', 'Markdown 阅读卡示例，可选择复制');
      details.append(template, element('p', '', '选中示例文字即可复制；不会自动创建文件。'));
      this.body.append(details);
    }
    this.error.hidden = true;
    this.update(scroll);
  }

  resolveStep(context) {
    const step = this.course.steps[this.index];
    let targets = step.targets;
    let notice = '';
    let action = step.action || null;
    if (!context.hasLibrary && (step.needsLibrary || step.needsPapers || step.showRoot)) {
      targets = ['#open-library'];
      notice = '还没有打开文献库。可先打开库后练习，也可以继续阅读步骤。';
      action = { name: 'open-library', label: '选择文献库' };
    } else if (step.needsList && context.view !== 'list') {
      targets = ['#list-tab'];
      notice = '这一步在文献列表中操作，请先切回列表。';
      action = { name: 'show-list', label: '切换到文献列表' };
    } else if (step.needsPapers && !context.paperCount) {
      targets = ['#refresh', '#open-library'];
      notice = '当前库还没有文献。手动放入 PDF 或阅读卡后刷新，也可先继续阅读步骤。';
      action = { name: 'refresh-library', label: '刷新当前文献库' };
    } else if (step.needsPapers && step.needsList && !document.querySelector('#list-panel tbody tr')) {
      targets = ['#search'];
      notice = '当前筛选结果为空。可回到全部文献后，再练习这一步。';
      action = { name: 'show-all', label: '回到全部文献并清除筛选' };
    } else if (step.showChecked) {
      notice = context.checkedCount ? '当前已勾选 ' + context.checkedCount + ' 篇文献。' : '当前未勾选文献；单击查看详情与勾选是两件事。';
    }
    if (action?.name === 'reveal-library' && !context.hasLibrary) action = { name: 'open-library', label: '选择文献库' };
    return { targets, notice, action };
  }

  update(scroll = false) {
    if (!this.card || !this.active) return;
    const paused = this.otherDialog();
    this.card.hidden = paused; this.highlight.hidden = paused;
    if (paused) return;
    const context = this.getContext();
    const resolved = this.resolveStep(context);
    this.context.textContent = resolved.notice;
    this.context.hidden = !resolved.notice;
    this.currentAction = resolved.action;
    this.action.dataset.action = resolved.action?.name || '';
    this.action.hidden = !resolved.action;
    this.action.disabled = !!context.busy || this.actionPending;
    if (resolved.action) this.action.textContent = this.actionPending ? '正在处理…' : resolved.action.label;
    const root = this.body.querySelector('#tutorial-library-root');
    if (root) root.textContent = context.libraryRoot || '尚未打开文献库';
    let target = null;
    let targetSelector = '';
    for (const selector of resolved.targets) {
      const node = document.querySelector(selector);
      if (scroll && node && node.getClientRects().length) node.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
      if (visibleRect(node)) { target = node; targetSelector = selector; break; }
    }
    if (!target) {
      targetSelector = context.hasLibrary ? '#list-tab' : '#open-library';
      target = document.querySelector(targetSelector);
      if (!resolved.notice) { this.context.textContent = '对应区域暂未显示。可先打开文献列表或选择一篇文献，再练习；也可继续阅读。'; this.context.hidden = false; }
    }
    this.highlight.dataset.target = targetSelector;
    if (target !== this.target) {
      if (this.target) this.resizeObserver.unobserve(this.target);
      this.target = target;
      if (target) this.resizeObserver.observe(target);
    }
    this.position();
  }

  position() {
    const rect = visibleRect(this.target);
    this.highlight.hidden = !rect;
    if (rect) {
      const left = Math.max(2, rect.left - 3), top = Math.max(2, rect.top - 3);
      Object.assign(this.highlight.style, {
        left: left + 'px', top: top + 'px',
        width: Math.max(0, Math.min(innerWidth - 2, rect.right + 3) - left) + 'px',
        height: Math.max(0, Math.min(innerHeight - 2, rect.bottom + 3) - top) + 'px',
      });
    }
    const width = this.card.offsetWidth, height = this.card.offsetHeight;
    const margin = 12, gap = 14;
    const clampX = x => Math.max(margin, Math.min(x, innerWidth - width - margin));
    const clampY = y => Math.max(margin, Math.min(y, innerHeight - height - margin));
    const candidates = rect ? [
      [rect.right + gap, rect.top], [rect.left - width - gap, rect.top],
      [rect.left, rect.bottom + gap], [rect.left, rect.top - height - gap],
      [innerWidth - width - margin, innerHeight - height - margin],
      [margin, innerHeight - height - margin],
    ] : [[innerWidth - width - margin, innerHeight - height - margin]];
    const overlap = (x, y) => rect ? Math.max(0, Math.min(x + width, rect.right + 4) - Math.max(x, rect.left - 4))
      * Math.max(0, Math.min(y + height, rect.bottom + 4) - Math.max(y, rect.top - 4)) : 0;
    const positions = candidates.map(([x, y], index) => {
      const left = clampX(x), top = clampY(y);
      return { left, top, score: overlap(left, top) * 1000 + Math.abs(left - x) + Math.abs(top - y) + index };
    });
    positions.sort((a, b) => a.score - b.score);
    this.card.style.left = positions[0].left + 'px';
    this.card.style.top = positions[0].top + 'px';
  }

  schedule() {
    if (this.frame !== null || !this.card) return;
    this.frame = requestAnimationFrame(() => { this.frame = null; this.update(); });
  }

  async runAction() {
    const action = this.currentAction;
    if (!action || this.actionPending || this.getContext().busy) return;
    this.actionPending = true;
    this.error.hidden = true;
    this.update();
    try { await this.onAction(action.name); }
    catch (error) {
      if (this.card) { this.error.textContent = error?.message || '操作未完成，请重试。'; this.error.hidden = false; }
    } finally {
      this.actionPending = false;
      if (this.card) this.update();
    }
  }

  clearUI() {
    this.controller?.abort(); this.controller = null;
    this.resizeObserver?.disconnect(); this.resizeObserver = null;
    this.mutationObserver?.disconnect(); this.mutationObserver = null;
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null;
    const picker = this.picker;
    this.picker = null;
    if (picker?.open) picker.close();
    picker?.remove();
    this.card?.remove(); this.highlight?.remove();
    this.card = null; this.highlight = null; this.target = null;
  }

  close() {
    if (!this.active) return;
    this.clearUI();
    this.active = false;
    const target = this.returnFocus?.isConnected ? this.returnFocus : document.getElementById(this.returnFocusId);
    if (target && !target.closest('[hidden]') && !target.disabled) target.focus({ preventScroll: true });
    else document.getElementById('open-library')?.focus({ preventScroll: true });
    this.returnFocus = null; this.returnFocusId = null;
  }

  destroy() {
    this.close();
    this.destroyed = true;
  }
}
