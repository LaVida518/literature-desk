const $ = id => document.getElementById(id);
const api = window.libraryDesk;
const dialog = $('code-desk');
const settings = $('ai-settings');
let session, saved;
const errorText = error => String(error.message || error).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

function status(message = '', error = false) {
  $('code-status').textContent = message;
  $('code-status').classList.toggle('code-error', error);
}

function controls() {
  const { busy, page, paper, plugin } = session;
  const intro = page === 'intro';
  for (const id of ['code-refresh', 'code-settings', 'code-examples', 'code-help']) {
    $(id).disabled = busy || !intro;
  }
  for (const button of $('code-list').children) button.disabled = busy || !intro;
  $('code-run').disabled = busy || !paper || !plugin;
  $('code-run').hidden = !intro || busy;
  $('code-back').hidden = intro && !busy;
  $('code-back').textContent = busy ? '停止' : page === 'review' ? '取消发送' : '返回';
  $('code-send').hidden = page !== 'review' || busy;
  $('code-copy').hidden = page !== 'result';
  $('code-intro').hidden = !intro;
  $('code-output').hidden = intro;
  $('code-warnings').hidden = !intro || !$('code-warnings').textContent;
  $('code-pdf').disabled = busy || !paper?.pdfPath;
  $('code-note').disabled = busy || !paper?.notePath;
}

function select(plugin) {
  session.plugin = plugin;
  for (const button of $('code-list').children) button.setAttribute('aria-pressed', String(button.dataset.id === plugin?.id));
  $('code-name').textContent = plugin?.name || '还没有代码插件';
  $('code-file').textContent = plugin ? plugin.filename + '  ·  ' + plugin.id : '';
  $('code-description').textContent = plugin?.description || (plugin ? '' : '点左侧「添加示例插件」试用 AI 总结和离线引用。');
  $('code-access').hidden = !plugin;
  const allowed = session.sources.get(plugin?.id) || new Set(plugin?.permissions);
  for (const source of ['pdf', 'note']) {
    const requested = plugin?.permissions.includes(source);
    $('code-' + source + '-label').hidden = !requested;
    if (!requested || !session.paper?.[source + 'Path']) allowed.delete(source);
    $('code-' + source).checked = allowed.has(source);
  }
  if (plugin) session.sources.set(plugin.id, allowed);
  const ai = plugin?.permissions.includes('ai');
  $('code-network').classList.toggle('code-remote', !!ai);
  $('code-network').textContent = ai ? '可申请调用 AI。运行后先预览，只有点「确认发送」才会联网。' : '仅在本机运行，无联网权限。';
  $('code-run').textContent = ai ? '运行并预览' : '运行插件';
  status(session.paper ? '' : '请先在列表中点选一篇文献。');
  controls();
}

async function refresh(examples = false) {
  const opened = session;
  const seq = ++opened.seq;
  opened.busy = true;
  controls();
  try {
    const added = examples && await api.addCodeExamples();
    const { plugins, warnings } = await api.listCodePlugins();
    if (opened !== session || seq !== opened.seq) return;
    $('code-warnings').textContent = warnings.join('\n');
    $('code-list').replaceChildren(...plugins.map(plugin => {
      const button = document.createElement('button');
      button.dataset.id = plugin.id;
      const name = document.createElement('strong');
      name.textContent = plugin.name;
      const mode = document.createElement('small');
      mode.textContent = plugin.permissions.includes('ai') ? 'AI · 发送前确认' : '离线';
      button.append(name, mode);
      button.addEventListener('click', () => select(plugin));
      return button;
    }));
    opened.busy = false;
    select(plugins.find(p => p.id === opened.plugin?.id) || plugins[0]);
    if (examples) status(added.length ? '已添加 ' + added.length + ' 个示例，已有文件未改动。' : '示例文件已存在，未覆盖。');
  } catch (error) {
    if (opened !== session || seq !== opened.seq) return;
    opened.busy = false;
    status(errorText(error), true);
    controls();
  }
}

export function openCodePlugins(paper, libraryId) {
  if (dialog.open) return;
  session = { paper, libraryId, seq: 0, page: 'intro', sources: new Map() };
  $('code-paper').textContent = paper?.title || '尚未选择文献';
  $('code-paper').title = paper?.title || '';
  $('code-list').replaceChildren();
  $('code-warnings').textContent = '';
  select(null);
  dialog.showModal();
  refresh();
}

function visibleText(text) {
  return text.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/gu,
    char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));
}

function output(page, title, text, response = {}) {
  session.page = page;
  session.ticket = response.ticket;
  const review = page === 'review';
  $('code-output-title').textContent = title;
  $('code-disclosure').hidden = !review;
  $('code-notices').textContent = response.notices?.join(' ') || '';
  $('code-destination').textContent = review ? response.endpoint + '\n模型：' + response.body.model +
    (response.hasKey ? '  ·  使用已保存的密钥' : '  ·  未配置密钥') : '';
  $('code-raw').hidden = !review;
  $('code-raw').open = false;
  $('code-json').textContent = review ? visibleText(JSON.stringify(response.body, null, 2)) : '';
  $('code-text').textContent = text;
  if (review) {
    for (const message of response.body.messages) {
      const label = document.createElement('strong');
      label.textContent = message.role === 'system' ? '系统提示词' : '用户消息';
      $('code-text').append(label, document.createTextNode(visibleText(message.content)));
    }
  }
  $('code-text').scrollTop = 0;
  controls();
  $('code-output-title').focus({ preventScroll: true });
  $('code-output').parentElement.scrollTop = 0;
}

async function execute(send) {
  const opened = session;
  if (!opened?.paper || !opened.plugin || opened.busy) return;
  const seq = ++opened.seq;
  opened.busy = true;
  status(send ? '正在等待 AI 回复…' : '正在本机读取文献并运行插件…');
  controls();
  try {
    const { plugin, paper, libraryId, ticket } = opened;
    const response = send ? await api.sendPluginRequest(ticket) : await api.runCodePlugin({
      id: plugin.id, digest: plugin.digest, paperId: paper.id, libraryId,
      sources: ['pdf', 'note'].filter(source => $('code-' + source).checked && plugin.permissions.includes(source)),
    });
    if (session !== opened || opened.seq !== seq) return;
    opened.busy = false;
    if (response.kind === 'review') {
      output('review', '核对发送内容', '', response);
      status('尚未发送，预览 5 分钟内有效。');
    } else {
      output('result', plugin.name + ' · 结果', response.text, response);
      status('结果仅在这里显示，未修改文献。');
    }
  } catch (error) {
    if (session !== opened || opened.seq !== seq) return;
    opened.busy = false;
    opened.page = 'intro';
    opened.ticket = null;
    status(errorText(error), true);
    controls();
  }
}

function clearText() {
  for (const id of ['code-text', 'code-json', 'code-destination', 'code-notices', 'code-output-title']) $(id).textContent = '';
}

for (const source of ['pdf', 'note']) {
  $('code-' + source).onchange = event => {
    const allowed = session.sources.get(session.plugin.id);
    if (event.target.checked) allowed.add(source);
    else allowed.delete(source);
  };
}

$('code-help').onclick = () => {
  status('保存为 UTF-8 的 my-title.js，放入插件目录。');
  output('help', '最小示例 · 返回文献标题', [
    '// @literature-desk {"apiVersion":2,"id":"my-title","name":"我的标题","permissions":[]}',
    'function run({ paper }) {',
    '  return paper.title;',
    '}',
    '',
    '// 第一行是单行 JSON 声明。新插件需更换 id。',
    '// 需要读取正文时，在 permissions 中填写 "pdf" 或 "note"。',
    '// 需要调用 AI 时，请参考「添加示例插件」提供的 ai-summary.js。',
  ].join('\n'));
};
$('code-run').onclick = () => execute(false);
$('code-send').onclick = () => execute(true);
$('code-refresh').onclick = () => refresh();
$('code-examples').onclick = () => refresh(true);
$('code-folder').onclick = () => api.openPluginDirectory().catch(error => status(errorText(error), true));
$('code-settings').onclick = () => openAISettings();
$('code-copy').onclick = async () => {
  try { await api.copyPluginResult(); status('已复制到剪贴板。'); }
  catch (error) { status(errorText(error), true); }
};
$('code-back').onclick = () => {
  ++session.seq;
  const sending = session.busy && session.page === 'review';
  void api.cancelCodePlugin();
  session.page = 'intro';
  session.ticket = null;
  session.busy = false;
  clearText();
  status(sending ? '已停止等待。已发送的内容无法撤回。' : '');
  controls();
};
$('code-close').onclick = () => dialog.close();
dialog.addEventListener('close', () => {
  session = null;
  clearText();
  $('code-paper').textContent = $('code-paper').title = '';
  status();
  void api.cancelCodePlugin();
});

function lockSettings(locked) {
  for (const id of ['ai-endpoint', 'ai-model', 'ai-key', 'ai-clear', 'ai-save']) $(id).disabled = locked;
}

function keyHint() {
  const same = $('ai-endpoint').value.trim() === saved?.endpoint;
  $('ai-key').placeholder = saved?.hasKey && same ? '留空保留已保存的密钥' : '如果服务无需密钥，可留空';
  $('ai-key').disabled = $('ai-clear').checked;
  $('ai-hint').textContent = saved?.hasKey && !same
    ? '更换服务后，原密钥不会用于新地址。如需密钥，请重新填写。'
    : '可填以 /v1 结尾的基础地址。远程服务须使用 HTTPS，本机服务可用 HTTP。';
}

export async function openAISettings() {
  if (settings.open) return;
  $('ai-form').reset();
  $('ai-message').textContent = '';
  $('ai-clear-label').hidden = true;
  lockSettings(true);
  settings.showModal();
  try {
    saved = await api.getAISettings();
    if (!settings.open) return;
    $('ai-endpoint').value = saved.endpoint;
    $('ai-model').value = saved.model;
    $('ai-clear-label').hidden = !saved.hasKey;
    lockSettings(false);
    keyHint();
    (saved.model ? $('ai-endpoint') : $('ai-model')).focus();
  } catch (error) { $('ai-message').textContent = errorText(error); }
}

$('ai-endpoint').oninput = () => { clearKey(); keyHint(); };
$('ai-clear').onchange = () => { $('ai-key').value = ''; keyHint(); };
function clearKey() { $('ai-key').value = ''; }
$('ai-cancel').onclick = () => { clearKey(); settings.close(); };
settings.addEventListener('cancel', event => {
  if ($('ai-cancel').disabled) event.preventDefault();
  else clearKey();
});
$('ai-form').onsubmit = async event => {
  event.preventDefault();
  lockSettings(true);
  $('ai-cancel').disabled = true;
  $('ai-message').textContent = '';
  try {
    saved = await api.saveAISettings({
      endpoint: $('ai-endpoint').value, model: $('ai-model').value,
      key: $('ai-key').value, clearKey: $('ai-clear').checked,
    });
    clearKey();
    settings.close();
    if (dialog.open) status('已保存 AI 设置。');
  } catch (error) {
    $('ai-message').textContent = errorText(error);
  } finally {
    lockSettings(false);
    $('ai-cancel').disabled = false;
    keyHint();
  }
};
