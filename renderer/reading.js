// HTML is disabled in Markdown; links and images remain inert local references.
// KaTeX receives a fresh, untrusted macro scope for every expression.
export function noteBody(source) {
  const text = String(source ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = text.split('\n');
  if (lines[0]?.trim() !== '---') return text;
  const end = lines.findIndex((line, index) => index > 0 && /^(---|\.\.\.)\s*$/.test(line));
  return end < 0 ? text : lines.slice(end + 1).join('\n');
}

export function createMarkdownRenderer(MarkdownIt, katex, { interactiveLinks = false } = {}) {
  const md = new MarkdownIt({ html: false, linkify: false, typographer: false });
  if (interactiveLinks) {
    const validateLink = md.validateLink;
    // file: stays an inert data attribute; the main process checks the source
    // allowlist and real path before a user click can open anything.
    md.validateLink = href => /^file:/i.test(href) || validateLink(href);
  }
  const escape = md.utils.escapeHtml;
  const math = (source, displayMode) => {
    try {
      return katex.renderToString(source, { displayMode, throwOnError: true, trust: false, strict: 'ignore', maxExpand: 1000, maxSize: 20 });
    } catch (error) {
      return `<span class="reading-math-error" title="${escape(String(error.message))}">公式待核：<code>${escape(source)}</code></span>`;
    }
  };
  md.inline.ruler.before('escape', 'reading_math', (state, silent) => {
    const start = state.pos;
    const bracket = state.src.startsWith('\\(', start);
    if (!bracket && (state.src[start] !== '$' || state.src[start + 1] === '$' || /\s/.test(state.src[start + 1] || ' '))) return false;
    const open = bracket ? '\\(' : '$';
    const close = bracket ? '\\)' : '$';
    let end = state.src.indexOf(close, start + open.length);
    while (end >= 0 && !bracket && state.src[end - 1] === '\\') end = state.src.indexOf(close, end + 1);
    if (end < 0 || end >= state.posMax || (!bracket && /\s/.test(state.src[end - 1]))) return false;
    const content = state.src.slice(start + open.length, end);
    if (!content || content.includes('\n')) return false;
    if (!silent) { const token = state.push('reading_math_inline', 'math', 0); token.content = content; }
    state.pos = end + close.length;
    return true;
  });
  md.block.ruler.before('fence', 'reading_math_block', (state, start, end, silent) => {
    const first = state.src.slice(state.bMarks[start] + state.tShift[start], state.eMarks[start]);
    const open = first.startsWith('$$') ? '$$' : first.startsWith('\\[') ? '\\[' : null;
    if (!open) return false;
    const close = open === '$$' ? '$$' : '\\]';
    const content = [];
    let line = start;
    for (; line < end; line++) {
      const text = line === start ? first.slice(open.length) : state.src.slice(state.bMarks[line] + state.tShift[line], state.eMarks[line]);
      const closing = text.indexOf(close);
      if (closing >= 0 && !text.slice(closing + close.length).trim()) { content.push(text.slice(0, closing)); break; }
      content.push(text);
    }
    if (line >= end) return false;
    if (silent) return true;
    const token = state.push('reading_math_block', 'math', 0);
    token.block = true; token.content = content.join('\n').trim(); token.map = [start, line + 1];
    state.line = line + 1;
    return true;
  }, { alt: ['paragraph', 'reference', 'blockquote', 'list'] });
  md.renderer.rules.reading_math_inline = (tokens, index) => math(tokens[index].content, false);
  md.renderer.rules.reading_math_block = (tokens, index) => `<div class="reading-equation">${math(tokens[index].content, true)}</div>\n`;
  md.renderer.rules.link_open = (tokens, index) => interactiveLinks
    ? `<a class="knowledge-link" href="#" data-knowledge-href="${escape(tokens[index].attrGet('href') || '')}">`
    : `<span class="reading-link" title="${escape(tokens[index].attrGet('href') || '')}">`;
  md.renderer.rules.link_close = () => interactiveLinks ? '</a>' : '</span>';
  md.renderer.rules.image = (tokens, index) => `<span class="reading-image-reference">[图片：${escape(tokens[index].content)}；${escape(tokens[index].attrGet('src') || '')}]</span>`;
  return source => md.render(noteBody(source));
}

function node(tag, className, text) {
  const result = document.createElement(tag);
  if (className) result.className = className;
  if (text !== undefined) result.textContent = text;
  return result;
}

export class ReadingView {
  constructor({ getNote, onPdf, onKnowledge }) {
    this.getNote = getNote;
    this.onPdf = onPdf;
    this.onKnowledge = onKnowledge;
    this.revision = 0;
    this.dialog = node('dialog', 'reading-dialog');
    this.dialog.setAttribute('aria-labelledby', 'reading-title');
    this.dialog.addEventListener('close', () => { this.revision++; });
    document.body.append(this.dialog);
    this.renderMarkdown = createMarkdownRenderer(window.markdownit, window.katex);
  }

  async open(paper, libraryId) {
    const revision = ++this.revision;
    const heading = node('header', 'reading-header');
    const title = node('h2', '', paper.title); title.id = 'reading-title';
    const actions = node('div', 'reading-actions');
    const pdf = node('button', 'button', '打开原 PDF'); pdf.disabled = !paper.pdfPath;
    pdf.addEventListener('click', () => this.onPdf(paper.id));
    const close = node('button', 'button', '返回文献台'); close.addEventListener('click', () => this.dialog.close());
    if (this.onKnowledge) {
      const knowledge = node('button', 'button', '查概念 / 相关知识');
      knowledge.title = '选中笔记中的词句后点击可查询；未选中时查看与本文可能相关的知识。';
      knowledge.addEventListener('mousedown', event => event.preventDefault());
      knowledge.addEventListener('click', () => {
        const selection = window.getSelection();
        const query = selection?.rangeCount && article.contains(selection.anchorNode) && article.contains(selection.focusNode)
          ? selection.toString().trim().slice(0, 160) : '';
        this.onKnowledge({ paper, query, fromReader: true });
      });
      actions.append(knowledge);
    }
    actions.append(pdf, close); heading.append(title, actions);
    const meta = node('div', 'reading-meta');
    meta.append(node('span', 'reading-state', paper.fields?.['精读状态'] || '未整理'), node('span', '', [paper.year, paper.journal].filter(Boolean).join(' · ')));
    if (paper.fields?.['阅读覆盖']) meta.append(node('span', 'reading-coverage', '阅读覆盖：' + paper.fields['阅读覆盖']));
    const body = node('div', 'reading-body');
    const nav = node('nav', 'reading-toc'); nav.setAttribute('aria-label', '精读笔记目录');
    const article = node('article', 'reading-article', '正在读取阅读卡…');
    body.append(nav, article); this.dialog.replaceChildren(heading, meta, body);
    if (!this.dialog.open) this.dialog.showModal();
    try {
      const source = await this.getNote({ libraryId, id: paper.id });
      if (revision !== this.revision || !this.dialog.open) return;
      // Only the HTML-disabled parser and untrusted KaTeX renderer produce HTML.
      article.innerHTML = this.renderMarkdown(source);
      if (!article.textContent.trim()) article.append(node('p', '', '阅读卡正文为空。'));
      for (const table of article.querySelectorAll('table')) {
        const scroll = node('div', 'reading-table-scroll'); table.replaceWith(scroll); scroll.append(table);
      }
      nav.append(node('div', 'reading-toc-label', '本文目录'));
      article.querySelectorAll('h1,h2,h3,h4').forEach((section, index) => {
        section.id = `reading-section-${index}`;
        const link = node('button', `reading-toc-level-${section.tagName.slice(1)}`, section.textContent);
        link.type = 'button';
        link.addEventListener('click', () => section.scrollIntoView({ block: 'start' }));
        nav.append(link);
      });
      const raw = node('details', 'reading-source');
      raw.append(node('summary', '', '查看原 Markdown（含属性）'), node('pre', '', source)); article.append(raw);
    } catch (error) {
      if (revision !== this.revision || !this.dialog.open) return;
      article.replaceChildren(node('p', 'reading-error', `阅读卡读取失败：${error.message || error}`));
      const retry = node('button', 'button', '重新读取'); retry.addEventListener('click', () => this.open(paper, libraryId)); article.append(retry);
    }
  }

  destroy() { this.revision++; this.dialog.remove(); }
}
