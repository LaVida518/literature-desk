import { matchesFilter } from './plugin-rules.js';

const $ = id => document.getElementById(id);
const builtin = {
  title: '题名', authors: '作者', year: '年份', journal: '期刊', doi: 'DOI', tags: '标签',
  collections: '分类', readingPriority: '待读星级', hasPdf: '有 PDF', hasNote: '有阅读卡', custom: '阅读卡属性',
};
const operations = { contains: '包含', equals: '等于', present: '有内容', missing: '未填写' };
const identifier = /^[a-z][a-z0-9-]{0,47}$/;
const unique = (base, list) => {
  let index = 1;
  while (list.some(item => item.id === base + index)) index++;
  return base + index;
};

function field(label, value, options, max = 48) {
  const box = document.createElement('label');
  box.textContent = label;
  const control = document.createElement(options ? 'select' : 'input');
  control.className = 'input';
  if (options) for (const [id, text] of Object.entries(options)) control.add(new Option(text, id));
  else control.maxLength = max;
  control.value = value;
  box.append(control);
  return { box, control };
}

function row(container) {
  const element = document.createElement('div');
  element.className = 'plugin-row';
  const remove = document.createElement('button');
  remove.className = 'text-button plugin-remove';
  remove.type = 'button';
  remove.textContent = '移除';
  remove.onclick = () => element.remove();
  container.append(element);
  return { element, remove };
}

function addFilter(rule, library) {
  const { element, remove } = row($('plugin-filters'));
  element.dataset.id = rule.id;
  const extra = rule.field.startsWith('fields.');
  const label = field('菜单项名称', rule.label);
  const target = field('筛选字段', extra ? 'custom' : rule.field, builtin);
  const op = field('条件', rule.op, operations);
  const input = field('匹配值', rule.value ?? '', null, 240);
  const bool = field('匹配值', String(rule.value !== false), { true: '是', false: '否' });
  const stars = field('匹配值', String(Number.isInteger(rule.value) ? rule.value : 5),
    { 0: '未标星', 1: '1 星', 2: '2 星', 3: '3 星', 4: '4 星', 5: '5 星' });
  const custom = field('阅读卡属性名', extra ? rule.field.slice(7) : '', null, 100);
  custom.control.setAttribute('list', 'plugin-fields');
  custom.control.placeholder = '如 研究方法';
  const type = field('数值类型', typeof rule.value === 'number' ? 'number' : typeof rule.value === 'boolean' ? 'boolean' : 'string',
    { string: '文本', number: '数字', boolean: '布尔值' });
  const preview = document.createElement('span');
  preview.className = 'plugin-preview';
  element.append(label.box, target.box, op.box, input.box, bool.box, stars.box, remove, custom.box, type.box, preview);
  element.readRule = () => {
    const name = label.control.value.trim();
    const isCustom = target.control.value === 'custom';
    const property = custom.control.value.trim();
    if (!name) throw new Error('请填写菜单项名称。');
    if (isCustom && !property) throw new Error('请填写阅读卡属性名。');
    const result = { id: rule.id, label: name, field: isCustom ? 'fields.' + property : target.control.value, op: op.control.value };
    if (!bool.box.hidden) result.value = bool.control.value === 'true';
    if (!stars.box.hidden) result.value = Number(stars.control.value);
    if (!input.box.hidden) {
      const text = input.control.value.trim();
      if (!text) throw new Error('请填写匹配值。');
      if (!type.box.hidden && type.control.value === 'number') {
        if (!Number.isFinite(Number(text))) throw new Error('请填写有效数字。');
        result.value = Number(text);
      } else result.value = text;
    }
    return result;
  };
  element.oninput = () => {
    const key = target.control.value;
    const yesNo = key === 'hasNote' || key === 'hasPdf';
    const rated = key === 'readingPriority';
    const fixed = yesNo || rated;
    op.control.options[0].disabled = fixed;
    if (op.control.value === 'contains' && fixed) op.control.value = 'equals';
    const needsValue = ['equals', 'contains'].includes(op.control.value);
    custom.box.hidden = key !== 'custom';
    type.box.hidden = key !== 'custom' || op.control.value !== 'equals';
    bool.box.hidden = !needsValue || !(yesNo || (!type.box.hidden && type.control.value === 'boolean'));
    stars.box.hidden = !rated || !needsValue;
    input.box.hidden = !needsValue || !bool.box.hidden || !stars.box.hidden;
    input.control.placeholder = key === 'year' ? '例如 2025' : '输入匹配内容';
    try {
      const current = element.readRule();
      const count = library?.papers.filter(p => matchesFilter(p, current)).length;
      preview.textContent = count == null ? '打开文献库后可预览' : '匹配 ' + count + ' 篇';
    } catch (error) { preview.textContent = error.message; }
  };
  element.oninput();
  return label.control;
}

function addGroup(group) {
  const { element, remove } = row($('plugin-groups'));
  const name = field('列组名称', group.label);
  const original = group.fields.join('，');
  const keys = field('阅读卡属性名', original, null, 1800);
  keys.control.placeholder = '研究问题，研究方法，主要发现';
  element.append(name.box, keys.box, remove);
  element.readGroup = () => {
    const label = name.control.value.trim();
    const fields = keys.control.value === original ? group.fields : keys.control.value.split(/[,，、]/).map(s => s.trim()).filter(Boolean);
    if (!label || !fields.length) throw new Error('请填写列组名称和至少一个阅读卡属性名。');
    return { label, fields };
  };
  return name.control;
}

export function openPluginEditor({ plugins, library, save }) {
  const dialog = $('plugin-editor');
  const form = $('plugin-form');
  const source = $('plugin-source');
  const id = $('plugin-id');
  const name = $('plugin-name');
  const filters = $('plugin-filters');
  const groups = $('plugin-groups');
  const message = $('plugin-message');
  const fields = library?.fieldNames || [];
  const drafts = new Map();
  let active;
  function notify(error = '') {
    message.textContent = error || '保存在本机，保存后立即生效。';
    message.classList.toggle('error', !!error);
  }
  $('plugin-fields').replaceChildren(...fields.map(key => new Option(key, key)));
  $('plugin-field-list').textContent = fields.join('、') || '当前没有可用属性。可以先在阅读卡的 YAML 属性区添加自定义字段。';
  $('plugin-field-guide').open = false;
  source.replaceChildren(new Option('＋ 新建插件', ''), ...plugins.map(p => new Option(p.name + ' · ' + p.id, p.id)));
  source.value = '';
  source.onchange = () => {
    if (active !== undefined) drafts.set(active, { id: id.value, name: name.value, filters: [...filters.children], groups: [...groups.children] });
    active = source.value;
    notify();
    const draft = drafts.get(active);
    const plugin = plugins.find(p => p.id === active);
    name.value = draft?.name ?? plugin?.name ?? '我的阅读清单';
    id.value = draft?.id ?? plugin?.id ?? unique('custom-', plugins);
    id.readOnly = !!plugin;
    filters.replaceChildren(...(draft?.filters || []));
    groups.replaceChildren(...(draft?.groups || []));
    if (!draft) {
      for (const rule of plugin?.filters ?? [{ id: 'rule-1', label: '五星待读', field: 'readingPriority', op: 'equals', value: 5 }]) addFilter(rule, library);
      for (const group of plugin?.comparisons || []) addGroup(group);
    }
    $('save-plugin').textContent = plugin ? '保存更新' : '保存并启用';
    form.querySelector('.plugin-body').scrollTop = 0;
  };
  source.onchange();
  $('add-plugin-filter').onclick = () => {
    if (filters.children.length >= 16) return notify('每个插件最多添加 16 项筛选。');
    const next = unique('rule-', [...filters.children].map(node => node.dataset));
    addFilter({ id: next, label: '', field: 'tags', op: 'contains' }, library).focus();
  };
  $('add-plugin-group').onclick = () => {
    if (groups.children.length >= 8) return notify('每个插件最多添加 8 组对比列。');
    addGroup({ label: '', fields: [] }).focus();
  };
  $('cancel-plugin').onclick = () => dialog.close();
  dialog.oncancel = event => { if (form.inert) event.preventDefault(); };
  form.oninput = () => notify();
  form.onsubmit = async event => {
    event.preventDefault();
    if (form.inert) return;
    try {
      if (!identifier.test(id.value)) throw new Error('ID 以小写字母开头，只能包含小写字母、数字和短横线。');
      const plugin = {
        apiVersion: 1, id: id.value, name: name.value.trim(),
        filters: [...filters.children].map(node => node.readRule()),
        comparisons: [...groups.children].map(node => node.readGroup()),
      };
      if (!plugin.name) throw new Error('请填写插件名称。');
      if (!plugin.filters.length && !plugin.comparisons.length) throw new Error('请至少添加一项筛选或一组对比列。');
      form.inert = true;
      await save({ originalId: active || null, plugin });
      dialog.close();
    } catch (error) {
      notify(error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
    } finally { form.inert = false; }
  };
  dialog.showModal();
  name.focus();
  name.select();
}
