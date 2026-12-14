export const DEFAULT_LAYOUT = Object.freeze({ sidebarWidth: 252, inspectorWidth: 335, folderRatio: 0.52 });
export const LAYOUT_LIMITS = Object.freeze({ sidebarMin: 200, sidebarMax: 440, inspectorMin: 250, inspectorMax: 600, contentMin: 360, folderMin: 100, tagsMin: 130 });
const clamp = (value, min, max) => Math.min(Math.max(min, max), Math.max(min, value));
export function normalizeLayout(value) {
  const result = { ...DEFAULT_LAYOUT };
  const ranges = { sidebarWidth: [200, 440], inspectorWidth: [250, 600], folderRatio: [0, 1] };
  for (const [key, [min, max]] of Object.entries(ranges)) {
    if (Number.isFinite(value?.[key]) && value[key] >= min && value[key] <= max) result[key] = value[key];
  }
  return result;
}
export function resolveLayout(preferences, width, navigationHeight, detailVisible) {
  const value = normalizeLayout(preferences);
  const limit = LAYOUT_LIMITS;
  const sidebarMax = Math.max(limit.sidebarMin, Math.min(limit.sidebarMax, width - limit.contentMin - 6 - (detailVisible ? limit.inspectorMin + 6 : 0)));
  const sidebarWidth = clamp(value.sidebarWidth, limit.sidebarMin, sidebarMax);
  const inspectorMax = Math.max(limit.inspectorMin, Math.min(limit.inspectorMax, width - sidebarWidth - limit.contentMin - 12));
  const inspectorWidth = clamp(value.inspectorWidth, limit.inspectorMin, inspectorMax);
  const available = Math.max(0, navigationHeight - 8);
  const folderMin = Math.min(limit.folderMin, available * 0.45);
  const folderMax = Math.max(folderMin, available - Math.min(limit.tagsMin, available * 0.55));
  const folderHeight = clamp(available * value.folderRatio, folderMin, folderMax);
  return { sidebarWidth, inspectorWidth, folderHeight, sidebarMax, inspectorMax, folderMin, folderMax, available };
}

export class PanelLayout {
  constructor({ save, onError }) {
    this.save = save;
    this.onError = onError;
    this.preferences = { ...DEFAULT_LAYOUT };
    this.shell = document.querySelector('.app-shell');
    this.panels = document.querySelector('.sidebar-panels');
    this.inspector = document.getElementById('inspector');
    this.handles = {
      sidebarWidth: document.getElementById('sidebar-resizer'),
      inspectorWidth: document.getElementById('inspector-resizer'),
      folderRatio: document.getElementById('navigation-resizer'),
    };
    for (const [key, handle] of Object.entries(this.handles)) this.bind(handle, key);
    this.observer = new ResizeObserver(() => this.apply());
    this.observer.observe(this.shell);
    this.observer.observe(this.panels);
    this.apply();
  }
  setPreferences(value) { this.preferences = normalizeLayout(value); this.apply(); }
  measure() { return resolveLayout(this.preferences, this.shell.clientWidth, this.panels.clientHeight, !this.inspector.hidden); }
  apply() {
    const actual = this.measure();
    this.shell.style.setProperty('--sidebar-width', actual.sidebarWidth + 'px');
    this.shell.style.setProperty('--inspector-width', actual.inspectorWidth + 'px');
    this.panels.style.setProperty('--folder-height', actual.folderHeight + 'px');
    this.handles.inspectorWidth.hidden = this.inspector.hidden;
    const values = {
      sidebarWidth: [actual.sidebarWidth, LAYOUT_LIMITS.sidebarMin, actual.sidebarMax, '像素'],
      inspectorWidth: [actual.inspectorWidth, LAYOUT_LIMITS.inspectorMin, actual.inspectorMax, '像素'],
      folderRatio: [actual.folderHeight, actual.folderMin, actual.folderMax, '像素'],
    };
    for (const [key, [value, min, max, unit]] of Object.entries(values)) {
      const handle = this.handles[key];
      handle.setAttribute('aria-valuenow', String(Math.round(value)));
      handle.setAttribute('aria-valuemin', String(Math.round(min)));
      handle.setAttribute('aria-valuemax', String(Math.round(max)));
      handle.setAttribute('aria-valuetext', Math.round(value) + ' ' + unit);
    }
  }
  async persist() {
    try { await this.save({ ...this.preferences }); return true; }
    catch (error) { this.onError(error); return false; }
  }
  reset(key) {
    if (key) this.preferences[key] = DEFAULT_LAYOUT[key];
    else this.preferences = { ...DEFAULT_LAYOUT };
    this.apply();
    return this.persist();
  }
  change(key, value) {
    const actual = this.measure();
    if (key === 'folderRatio') this.preferences[key] = actual.available ? clamp(value, actual.folderMin, actual.folderMax) / actual.available : DEFAULT_LAYOUT.folderRatio;
    else this.preferences[key] = clamp(value, key === 'sidebarWidth' ? LAYOUT_LIMITS.sidebarMin : LAYOUT_LIMITS.inspectorMin, key === 'sidebarWidth' ? actual.sidebarMax : actual.inspectorMax);
    this.apply();
  }
  bind(handle, key) {
    let drag = null;
    const vertical = key !== 'folderRatio';
    const read = () => { const actual = this.measure(); return key === 'folderRatio' ? actual.folderHeight : actual[key]; };
    const finish = (event, canceled = false) => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      const saved = drag;
      drag = null;
      if (canceled) { this.preferences = saved.preferences; this.apply(); }
      if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId);
      handle.classList.remove('dragging');
      document.body.classList.remove('resizing-panels');
      document.body.style.removeProperty('--resize-cursor');
      if (!canceled) this.persist();
    };
    handle.addEventListener('pointerdown', event => {
      if (event.button !== 0 || drag) return;
      event.preventDefault();
      handle.focus({ preventScroll: true });
      drag = { pointerId: event.pointerId, position: vertical ? event.clientX : event.clientY, value: read(), preferences: { ...this.preferences } };
      handle.setPointerCapture(event.pointerId);
      handle.classList.add('dragging');
      document.body.classList.add('resizing-panels');
      document.body.style.setProperty('--resize-cursor', vertical ? 'col-resize' : 'row-resize');
    });
    handle.addEventListener('pointermove', event => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      const delta = (vertical ? event.clientX : event.clientY) - drag.position;
      this.change(key, drag.value + delta * (key === 'inspectorWidth' ? -1 : 1));
    });
    handle.addEventListener('pointerup', event => finish(event));
    handle.addEventListener('pointercancel', event => finish(event, true));
    handle.addEventListener('lostpointercapture', event => finish(event, true));
    handle.addEventListener('dblclick', () => this.reset(key));
    handle.addEventListener('keydown', event => {
      const negative = vertical ? 'ArrowLeft' : 'ArrowUp';
      const positive = vertical ? 'ArrowRight' : 'ArrowDown';
      if (![negative, positive, 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      let value;
      if (event.key === 'Home') value = Number(handle.getAttribute('aria-valuemin'));
      else if (event.key === 'End') value = Number(handle.getAttribute('aria-valuemax'));
      else value = read() + (event.key === positive ? 1 : -1) * (key === 'inspectorWidth' ? -1 : 1) * (event.shiftKey ? 30 : 10);
      this.change(key, value);
      this.persist();
    });
  }
  destroy() { this.observer.disconnect(); }
}
