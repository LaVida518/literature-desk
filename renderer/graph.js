import { tagSegments } from './tag-tree.js';
const SVG_NS = 'http://www.w3.org/2000/svg';
const PALETTE = ['#4776c5', '#149b99', '#ce8742', '#8564bc', '#cb6689', '#408dba', '#6d9570', '#ac7555', '#7274c6', '#b65f65', '#368b80', '#a98635'];
export const UNTAGGED_GROUP = '\u0000untagged';
export function groupLabel(tag) { return tag === UNTAGGED_GROUP ? '未标注' : tag; }
const NODE_RADIUS = 7;
let instanceNumber = 0;

function tagsForPaper(paper) {
  return [...new Set((Array.isArray(paper.tags) ? paper.tags : [])
    .filter(tag => typeof tag === 'string')
    .map(tag => tag.trim().replace(/^#+/, ''))
    .filter(Boolean))];
}

export function groupForPaper(paper) {
  const tags = tagsForPaper(paper);
  if (typeof paper.groupTag === 'string' && tags.includes(paper.groupTag)) return paper.groupTag;
  return tags.find(tag => tag.startsWith('研究问题/'))
    || tags.find(tag => tag.startsWith('研究场景/'))
    || tags.find(tag => tag.startsWith('主题/'))
    || tags.find(tag => !['类型/', '期刊/', '资料信息/', '个人标记/'].some(prefix => tag.startsWith(prefix)))
    || tags[0] || UNTAGGED_GROUP;
}

export function colorForTag(tag, colors = {}) {
  if (tag === UNTAGGED_GROUP) return '#8b99ad';
  const custom = colors && Object.hasOwn(colors, tag) ? colors[tag] : null;
  if (typeof custom === 'string' && /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(custom)) return custom;
  let hash = 2166136261;
  for (const character of String(tag)) {
    hash ^= character.codePointAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return PALETTE[(hash >>> 0) % PALETTE.length];
}

function titleForPaper(paper) {
  return String(paper.title || paper.name || paper.filename || paper.id || '未命名文献');
}

function textWidth(text, size = 12) {
  return [...text].reduce((width, char) => width + (char.codePointAt(0) > 255 ? size : size * 0.6), 0);
}

function shorten(text, width, size = 12) {
  if (textWidth(text, size) <= width) return text;
  let result = '';
  for (const char of text) {
    if (textWidth(result + char + '…', size) > width) break;
    result += char;
  }
  return result + '…';
}

/** Deterministic shelf layout: regions never overlap, and every ID has one node. */
export function layoutPapers(papers = [], { showLinks = false } = {}) {
  const byTag = new Map();
  const seen = new Set();
  for (const paper of papers) {
    if (!paper || paper.id == null || seen.has(String(paper.id))) continue;
    const id = String(paper.id);
    seen.add(id);
    const tag = groupForPaper(paper);
    if (!byTag.has(tag)) byTag.set(tag, []);
    byTag.get(tag).push({ id, paper });
  }
  const groups = [...byTag].map(([tag, entries]) => {
    entries.sort((a, b) => a.id.localeCompare(b.id, 'zh-CN'));
    const columns = Math.max(1, Math.ceil(Math.sqrt(entries.length * 1.3)));
    const rows = Math.ceil(entries.length / columns);
    const width = Math.max(172, columns * 26 + 54);
    const height = Math.max(108, rows * 23 + 76);
    return { tag, entries, columns, rows, width, height, x: 0, y: 0 };
  }).sort((a, b) => b.entries.length - a.entries.length || a.tag.localeCompare(b.tag, 'zh-CN'));

  const gap = 30;
  const area = groups.reduce((total, group) => total + (group.width + gap) * (group.height + gap), 0);
  const targetWidth = Math.max(1, ...groups.map(group => group.width), Math.sqrt(area * 1.6));
  let x = 0;
  let y = 0;
  let rowHeight = 0;
  let width = 0;
  const nodes = [];
  for (const group of groups) {
    if (x > 0 && x + group.width > targetWidth) {
      x = 0;
      y += rowHeight + gap;
      rowHeight = 0;
    }
    group.x = x;
    group.y = y;
    group.nodes = group.entries.map((entry, index) => {
      const row = Math.floor(index / group.columns);
      const column = index % group.columns;
      const countInRow = Math.min(group.columns, group.entries.length - row * group.columns);
      const rowWidth = (countInRow - 1) * 26;
      const node = {
        ...entry, groupTag: group.tag,
        x: x + group.width / 2 - rowWidth / 2 + column * 26 + (row % 2 ? 5 : -5),
        y: y + 58 + row * 23,
      };
      nodes.push(node);
      return node;
    });
    x += group.width + gap;
    rowHeight = Math.max(rowHeight, group.height);
    width = Math.max(width, group.x + group.width);
  }
  const bounds = { x: 0, y: 0, width, height: groups.length ? y + rowHeight : 0 };
  const anchors = [];
  if (showLinks) {
    const secondaryTags = new Map();
    for (const node of nodes) {
      for (const tag of tagsForPaper(node.paper)) {
        if (tag === node.groupTag || byTag.has(tag)) continue;
        if (!secondaryTags.has(tag)) secondaryTags.set(tag, []);
        secondaryTags.get(tag).push(node.id);
      }
    }
    const sharedTags = [...secondaryTags].filter(([, paperIds]) => paperIds.length >= 2)
      .sort(([left], [right]) => left.localeCompare(right, 'zh-CN'));
    let anchorX = 0;
    let anchorY = bounds.height + 42;
    const maxWidth = Math.max(bounds.width, 260);
    for (const [tag, paperIds] of sharedTags) {
      const anchorWidth = Math.min(maxWidth, 320, Math.max(150, textWidth(tag) + 64));
      if (anchorX && anchorX + anchorWidth > maxWidth) { anchorX = 0; anchorY += 48; }
      anchors.push({ tag, paperIds, x: anchorX, y: anchorY, width: anchorWidth, height: 32 });
      bounds.width = Math.max(bounds.width, anchorX + anchorWidth);
      bounds.height = Math.max(bounds.height, anchorY + 32);
      anchorX += anchorWidth + 20;
    }
  }
  return { groups, nodes, anchors, bounds };
}

function svgElement(name, attributes = {}, text) {
  const element = document.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
  if (text !== undefined) element.textContent = text;
  return element;
}

export class TagGraph {
  constructor(container, { onSelect = () => {}, onOpen = () => {}, onTagClick = () => {} } = {}) {
    this.container = container;
    this.callbacks = { onSelect, onOpen, onTagClick };
    this.controller = new AbortController();
    this.size = { width: 0, height: 0 };
    this.view = { x: 0, y: 0, scale: 1 };
    this.layout = layoutPapers();
    this.nodeElements = new Map();
    this.selectedId = null;
    this.hoverId = null;
    this.colors = {};
    this.suppressClickUntil = 0;
    const patternId = `tag-graph-dots-${++instanceNumber}`;
    this.svg = svgElement('svg', {
      width: '100%', height: '100%', tabindex: '0', role: 'group',
      'aria-label': '按标签分组的文献图谱。拖动平移，滚轮缩放，双击节点打开文献。',
      'font-family': 'Segoe UI, Microsoft YaHei, sans-serif',
      class: 'tag-graph-canvas',
    });
    this.svg.style.display = 'block';
    this.svg.style.touchAction = 'none';
    this.svg.style.userSelect = 'none';
    this.svg.style.cursor = 'grab';
    const definitions = svgElement('defs');
    const pattern = svgElement('pattern', { id: patternId, width: 24, height: 24, patternUnits: 'userSpaceOnUse' });
    pattern.append(svgElement('circle', { cx: 1, cy: 1, r: 0.7, fill: '#cad7e5', opacity: 0.65 }));
    definitions.append(pattern);
    this.viewport = svgElement('g');
    this.tooltip = svgElement('g', { 'pointer-events': 'none', visibility: 'hidden', 'aria-hidden': 'true' });
    this.tooltipRect = svgElement('rect', { rx: 8, fill: '#203348', 'fill-opacity': 0.96 });
    this.tooltipText = svgElement('text', { fill: '#ffffff', 'font-size': 12, x: 12, y: 21 });
    this.tooltip.append(this.tooltipRect, this.tooltipText);
    this.emptyText = svgElement('text', { x: '50%', y: '50%', 'text-anchor': 'middle', fill: '#8192a8', 'font-size': 15 }, '当前范围没有文献');
    this.svg.append(definitions,
      svgElement('rect', { width: '100%', height: '100%', fill: '#f4f7fb' }),
      svgElement('rect', { width: '100%', height: '100%', fill: `url(#${patternId})` }),
      this.viewport, this.emptyText, this.tooltip);
    container.append(this.svg);
    this.listen(this.svg, 'pointerdown', event => this.startPan(event));
    this.listen(this.svg, 'pointermove', event => this.movePan(event));
    this.listen(this.svg, 'pointerup', event => this.endPan(event));
    this.listen(this.svg, 'pointercancel', event => this.endPan(event));
    this.listen(this.svg, 'wheel', event => {
      event.preventDefault();
      const rect = this.svg.getBoundingClientRect();
      this.zoomAt(Math.exp(-event.deltaY * 0.0015), event.clientX - rect.left, event.clientY - rect.top);
    }, { passive: false });
    this.listen(this.svg, 'keydown', event => {
      if (event.target !== this.svg) return;
      if (event.key === '+' || event.key === '=') this.zoom(1.2);
      else if (event.key === '-') this.zoom(1 / 1.2);
      else if (event.key === '0' || event.key === 'Home') this.fit();
      else return;
      event.preventDefault();
    });
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(container);
    this.resize();
  }

  listen(element, event, listener, options = {}) {
    const controller = element === this.svg ? this.controller : this.renderController;
    element.addEventListener(event, listener, { ...options, signal: controller.signal });
  }

  setData(papers, { colors = {}, selectedId = null, showLinks = false } = {}) {
    this.colors = colors;
    this.hoverId = null;
    this.layout = layoutPapers(papers, { showLinks });
    const signature = JSON.stringify([this.layout.nodes.map(node => [node.id, node.groupTag]), this.layout.anchors.map(anchor => anchor.tag)]);
    const renderSignature = JSON.stringify([
      this.layout.nodes.map(node => [node.id, node.groupTag, titleForPaper(node.paper), tagsForPaper(node.paper)]),
      [...this.layout.groups, ...this.layout.anchors].map(group => colorForTag(group.tag, colors)), showLinks,
    ]);
    // Selection-only updates keep the clicked DOM node alive so double-click still works.
    if (renderSignature === this.renderSignature) {
      this.select(selectedId);
      return;
    }
    const changed = signature !== this.signature;
    this.signature = signature;
    this.renderSignature = renderSignature;
    this.selectedId = selectedId == null ? null : String(selectedId);
    this.render(showLinks);
    if (changed) this.fit();
    else this.applyView();
  }

  render(showLinks) {
    this.renderController?.abort();
    this.renderController = new AbortController();
    this.viewport.replaceChildren();
    this.nodeElements.clear();
    const regions = svgElement('g');
    const links = svgElement('g', { 'pointer-events': 'none', 'aria-hidden': 'true' });
    const headings = svgElement('g');
    const nodes = svgElement('g');
    const groupMap = new Map(this.layout.groups.map(group => [group.tag, group]));
    const anchorMap = new Map(this.layout.anchors.map(anchor => [anchor.tag, anchor]));
    for (const group of this.layout.groups) {
      const color = colorForTag(group.tag, this.colors);
      regions.append(svgElement('rect', {
        x: group.x, y: group.y, width: group.width, height: group.height,
        rx: 18, fill: color, 'fill-opacity': 0.07, stroke: color, 'stroke-opacity': 0.25,
        'stroke-width': 1, 'vector-effect': 'non-scaling-stroke',
      }));
      const heading = svgElement('g', {
        tabindex: '0', role: 'button', cursor: 'pointer',
        'aria-label': `${groupLabel(group.tag)}，${group.nodes.length} 篇文献，点击筛选`,
        'data-tag': group.tag,
      });
      heading.append(
        svgElement('rect', { x: group.x + 8, y: group.y + 5, width: group.width - 16, height: 33, rx: 8, fill: 'transparent' }),
        svgElement('circle', { cx: group.x + 20, cy: group.y + 23, r: 4, fill: color }),
        svgElement('text', { x: group.x + 33, y: group.y + 27, fill: '#354a64', 'font-size': 12, 'font-weight': 600 }, shorten(tagSegments(groupLabel(group.tag)).at(-1), group.width - 87)),
        svgElement('text', { x: group.x + group.width - 17, y: group.y + 27, fill: color, 'font-size': 11, 'text-anchor': 'end' }, String(group.nodes.length)),
        svgElement('title', {}, `${groupLabel(group.tag)} · ${group.nodes.length} 篇，点击筛选`),
      );
      const parents = tagSegments(groupLabel(group.tag)).slice(0, -1).join(' › ');
      if (parents) heading.append(svgElement('text', { x: group.x + 15, y: group.y + 41, fill: '#78889e', 'font-size': 9 }, shorten(parents, group.width - 30, 9)));
      this.listen(heading, 'click', () => {
        if (Date.now() >= this.suppressClickUntil) this.callbacks.onTagClick(group.tag);
      });
      this.listen(heading, 'keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          this.callbacks.onTagClick(group.tag);
        }
      });
      headings.append(heading);
    }
    for (const anchor of this.layout.anchors) {
      const color = colorForTag(anchor.tag, this.colors);
      const heading = svgElement('g', { tabindex: '0', role: 'button', cursor: 'pointer', 'data-tag': anchor.tag,
        'aria-label': `共享标签 ${anchor.tag}，${anchor.paperIds.length} 篇文献，点击筛选` });
      heading.append(
        svgElement('rect', { x: anchor.x, y: anchor.y, width: anchor.width, height: anchor.height, rx: 9, fill: '#ffffff', stroke: color, 'stroke-opacity': 0.25, 'stroke-width': 1 }),
        svgElement('circle', { cx: anchor.x + 14, cy: anchor.y + 16, r: 3.5, fill: color }),
        svgElement('text', { x: anchor.x + 26, y: anchor.y + 20, fill: color, 'font-size': 11 }, shorten(tagSegments(anchor.tag).slice(-2).reverse().join(' · '), anchor.width - 63, 11)),
        svgElement('text', { x: anchor.x + anchor.width - 12, y: anchor.y + 20, fill: '#8593a6', 'font-size': 10, 'text-anchor': 'end' }, String(anchor.paperIds.length)),
        svgElement('title', {}, `共享标签 ${anchor.tag} · ${anchor.paperIds.length} 篇`),
      );
      this.listen(heading, 'click', () => { if (Date.now() >= this.suppressClickUntil) this.callbacks.onTagClick(anchor.tag); });
      this.listen(heading, 'keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); this.callbacks.onTagClick(anchor.tag); }
      });
      headings.append(heading);
    }
    for (const node of this.layout.nodes) {
      const color = colorForTag(node.groupTag, this.colors);
      if (showLinks) {
        for (const tag of tagsForPaper(node.paper)) {
          if (tag === node.groupTag) continue;
          const destination = groupMap.get(tag) || anchorMap.get(tag);
          if (!destination) continue;
          const targetX = destination.x + (anchorMap.has(tag) ? 14 : destination.width / 2);
          const targetY = destination.y + (anchorMap.has(tag) ? 16 : 23);
          links.append(svgElement('path', {
            d: `M ${node.x} ${node.y} Q ${(node.x + targetX) / 2} ${Math.min(node.y, targetY) - 24} ${targetX} ${targetY}`,
            fill: 'none', stroke: colorForTag(tag, this.colors), 'stroke-opacity': 0.25,
            'stroke-width': 1, 'vector-effect': 'non-scaling-stroke',
          }));
        }
      }
      const element = svgElement('g', {
        transform: `translate(${node.x} ${node.y})`, tabindex: '0', role: 'button',
        cursor: 'pointer', 'aria-label': `${titleForPaper(node.paper)}，${groupLabel(node.groupTag)}。回车选择，Shift 加回车打开。`,
        'aria-pressed': node.id === this.selectedId, 'data-paper-id': node.id,
      });
      const ring = svgElement('circle', { r: 12, fill: 'none', stroke: color, 'stroke-width': 2, visibility: node.id === this.selectedId ? 'visible' : 'hidden', 'vector-effect': 'non-scaling-stroke' });
      element.append(
        svgElement('circle', { r: 13, fill: 'transparent' }), ring,
        svgElement('circle', { r: NODE_RADIUS, fill: color, stroke: '#ffffff', 'stroke-width': 1.8, 'vector-effect': 'non-scaling-stroke' }),
        svgElement('title', {}, `${titleForPaper(node.paper)}\n${tagsForPaper(node.paper).join(' · ') || groupLabel(UNTAGGED_GROUP)}`),
      );
      this.listen(element, 'click', () => {
        if (Date.now() < this.suppressClickUntil) return;
        this.select(node.id);
        this.callbacks.onSelect(node.id);
      });
      this.listen(element, 'dblclick', event => {
        event.preventDefault();
        if (Date.now() >= this.suppressClickUntil) this.callbacks.onOpen(node.id);
      });
      this.listen(element, 'keydown', event => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        this.select(node.id);
        this.callbacks.onSelect(node.id);
        if (event.key === 'Enter' && event.shiftKey) this.callbacks.onOpen(node.id);
      });
      for (const event of ['pointerenter', 'focus']) this.listen(element, event, () => { this.hoverId = node.id; this.updateTooltip(); });
      for (const event of ['pointerleave', 'blur']) this.listen(element, event, () => { if (this.hoverId === node.id) this.hoverId = null; this.updateTooltip(); });
      this.nodeElements.set(node.id, { element, ring, node });
      nodes.append(element);
    }
    this.viewport.append(regions, links, headings, nodes);
    this.emptyText.setAttribute('visibility', this.layout.nodes.length ? 'hidden' : 'visible');
  }

  select(id) {
    const previous = this.nodeElements.get(this.selectedId);
    if (previous) {
      previous.ring.setAttribute('visibility', 'hidden');
      previous.element.setAttribute('aria-pressed', 'false');
    }
    this.selectedId = id == null ? null : String(id);
    const next = this.nodeElements.get(this.selectedId);
    if (next) {
      next.ring.setAttribute('visibility', 'visible');
      next.element.setAttribute('aria-pressed', 'true');
    }
    this.updateTooltip();
  }

  resize() {
    if (this.destroyed) return;
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    if (!width || !height) return;
    const previous = this.size;
    this.size = { width, height };
    if (!previous.width || !previous.height) this.fit();
    else {
      this.view.x += (width - previous.width) / 2;
      this.view.y += (height - previous.height) / 2;
      this.applyView();
    }
  }

  fit() {
    const { width, height } = this.size;
    const bounds = this.layout.bounds;
    const scale = bounds.width && bounds.height
      ? Math.min(1.65, Math.max(1, width - 56) / bounds.width, Math.max(1, height - 56) / bounds.height)
      : 1;
    this.view = { scale, x: (width - bounds.width * scale) / 2, y: (height - bounds.height * scale) / 2 };
    this.applyView();
  }

  zoom(factor) {
    this.zoomAt(factor, this.size.width / 2, this.size.height / 2);
  }

  zoomAt(factor, x, y) {
    if (!Number.isFinite(factor) || factor <= 0) return;
    const scale = Math.max(0.01, Math.min(8, this.view.scale * factor));
    const ratio = scale / this.view.scale;
    this.view.x = x - (x - this.view.x) * ratio;
    this.view.y = y - (y - this.view.y) * ratio;
    this.view.scale = scale;
    this.applyView();
  }

  applyView() {
    this.viewport.setAttribute('transform', `translate(${this.view.x} ${this.view.y}) scale(${this.view.scale})`);
    this.updateTooltip();
  }

  updateTooltip() {
    const entry = this.nodeElements.get(this.hoverId || this.selectedId);
    if (!entry || this.drag?.moved || !this.size.width) {
      this.tooltip.setAttribute('visibility', 'hidden');
      return;
    }
    const maxWidth = Math.max(64, Math.min(360, this.size.width - 40));
    const title = shorten(titleForPaper(entry.node.paper), maxWidth - 24);
    const width = Math.min(maxWidth, textWidth(title) + 24);
    const screenX = this.view.x + entry.node.x * this.view.scale;
    const screenY = this.view.y + entry.node.y * this.view.scale;
    const x = Math.max(10, Math.min(this.size.width - width - 10, screenX - width / 2));
    const y = screenY < 52 ? screenY + 17 : screenY - 48;
    if (screenX < 0 || screenX > this.size.width || screenY < 0 || screenY > this.size.height) {
      this.tooltip.setAttribute('visibility', 'hidden');
      return;
    }
    this.tooltipText.textContent = title;
    this.tooltipRect.setAttribute('width', width);
    this.tooltipRect.setAttribute('height', 34);
    this.tooltip.setAttribute('transform', `translate(${x} ${Math.max(4, Math.min(this.size.height - 38, y))})`);
    this.tooltip.setAttribute('visibility', 'visible');
  }

  startPan(event) {
    if (event.button !== 0 && event.button !== 1) return;
    this.drag = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, viewX: this.view.x, viewY: this.view.y, moved: false };
  }

  movePan(event) {
    if (!this.drag || event.pointerId !== this.drag.pointerId) return;
    const dx = event.clientX - this.drag.x;
    const dy = event.clientY - this.drag.y;
    if (!this.drag.moved && Math.hypot(dx, dy) < 4) return;
    // Capture only once dragging starts; capturing on pointerdown retargets node clicks to the SVG.
    if (!this.drag.moved) this.svg.setPointerCapture(event.pointerId);
    this.drag.moved = true;
    this.svg.style.cursor = 'grabbing';
    this.view.x = this.drag.viewX + dx;
    this.view.y = this.drag.viewY + dy;
    this.applyView();
  }

  endPan(event) {
    if (!this.drag || event.pointerId !== this.drag.pointerId) return;
    if (this.drag.moved) this.suppressClickUntil = Date.now() + 220;
    if (this.svg.hasPointerCapture(event.pointerId)) this.svg.releasePointerCapture(event.pointerId);
    this.drag = null;
    this.svg.style.cursor = 'grab';
    this.updateTooltip();
  }

  destroy() {
    this.destroyed = true;
    this.observer.disconnect();
    this.controller.abort();
    this.renderController?.abort();
    this.svg.remove();
    this.nodeElements.clear();
  }
}
