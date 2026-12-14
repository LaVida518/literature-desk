(function () {
  'use strict';

  const REQUIRED_METHODS = ['reloadPlugins', 'getState', 'saveLayout', 'onMenuCommand', 'onCatalogStatus', 'chooseLibrary', 'openLibrary', 'showNavigationMenu', 'refreshLibrary', 'revealLibrary', 'updatePaper', 'setReadingPriority', 'bulkUpdatePapers', 'createCollection', 'setTagColor', 'createTag', 'saveView', 'exportBibtex', 'getNote', 'openPaper', 'revealPaper', 'getKnowledge', 'readKnowledgeMaterial', 'openKnowledgeSource'];

  function desktopEntry(locationHref) {
    const current = new URL(locationHref);
    if (current.protocol !== 'file:') return null;
    const packed = /\/resources\/app\/renderer\/index\.html$/i.test(decodeURIComponent(current.pathname));
    if (!packed) return { path: '在包含 package.json 的源码目录运行', command: 'npm ci\nif ($LASTEXITCODE -eq 0) { npm start }' };
    const executable = new URL('../../../文献台.exe', current);
    let path = decodeURIComponent(executable.pathname).replace(/^\/([a-z]:\/)/i, '$1').replace(/\//g, '\\');
    if (executable.hostname) path = `\\\\${executable.hostname}${path}`;
    return { path, command: `Start-Process -FilePath '${path.replace(/'/g, "''")}'` };
  }

  function missingMethods(api) {
    return REQUIRED_METHODS.filter(method => !api || typeof api[method] !== 'function');
  }

  // Allows the path and bridge contract to be checked without creating a browser window.
  if (typeof module === 'object' && module.exports) module.exports = { desktopEntry, missingMethods };
  if (typeof document === 'undefined') return;

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function showStartupHelp(error) {
    const mount = document.querySelector('.app-shell') || document.body;
    mount.className = 'desktop-bootstrap';
    mount.style.height = '100vh';
    mount.style.alignItems = 'flex-start';
    mount.replaceChildren();
    const style = element('style');
    style.textContent = '.desktop-bootstrap{box-sizing:border-box;min-height:100vh;overflow:auto;padding:56px 24px;background:#f3f6fa;display:flex;align-items:center;justify-content:center}.desktop-bootstrap-card{width:100%;max-width:680px;background:white;border:1px solid #dce4ee;border-radius:18px;padding:36px;box-shadow:0 16px 48px #2031480a}.desktop-bootstrap-brand{color:#325dd1;font-size:14px;font-weight:650;letter-spacing:2px}.desktop-bootstrap h1{font-size:26px;line-height:1.4;margin:18px 0 12px}.desktop-bootstrap p{font-size:14px;line-height:1.85;color:#63758a;margin:10px 0 20px}.desktop-bootstrap label{display:block;font-size:12px;color:#63758a;margin:20px 0 8px}.desktop-bootstrap textarea{box-sizing:border-box;width:100%;resize:vertical;background:#f7f9fc;border:1px solid #dce4ee;border-radius:7px;padding:12px;color:#354a64;font:12px/1.7 Consolas,Microsoft YaHei,sans-serif;overflow-wrap:anywhere;white-space:pre-wrap}.desktop-bootstrap-actions{display:flex;gap:10px;flex-wrap:wrap;margin:18px 0}.desktop-bootstrap .desktop-bootstrap-status{min-height:24px;margin:12px 0 0;color:#325dd1;font-size:12px}.desktop-bootstrap .desktop-bootstrap-error{color:#9f3d45}.desktop-bootstrap button{cursor:pointer}';
    document.head.append(style);
    const card = element('main', 'desktop-bootstrap-card');
    const title = error ? '文献台启动失败' : '请从桌面入口启动';
    document.title = `文献台 · ${title}`;
    card.append(element('div', 'desktop-bootstrap-brand', '文献台'), element('h1', '', title));
    card.append(element('p', '', error
      ? '桌面界面未能完成加载。可以复制下面的错误信息，或重新加载后再试。'
      : '这个 HTML 是文献台桌面应用的界面文件，不是独立浏览器版。请使用桌面入口或下方的启动命令。'));
    const status = element('p', 'desktop-bootstrap-status');
    status.id = 'desktop-status';
    status.setAttribute('role', 'status');

    function textField(labelText, value, rows) {
      const label = element('label', '', labelText);
      const input = element('textarea');
      input.readOnly = true;
      input.rows = rows;
      input.value = value;
      input.setAttribute('aria-label', labelText);
      card.append(label, input);
      return input;
    }

    function copyButton(text, input, primary = false) {
      const button = element('button', `button${primary ? ' primary' : ''}`, text);
      button.type = 'button';
      button.addEventListener('click', async () => {
        try {
          if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
          await navigator.clipboard.writeText(input.value);
          status.textContent = '已复制到剪贴板。';
        } catch {
          input.focus();
          input.select();
          input.setSelectionRange(0, input.value.length);
          status.textContent = '未能自动复制，文本已选中，请按 Ctrl+C。';
        }
      });
      return button;
    }

    const entry = desktopEntry(window.location.href);
    if (entry) {
      const path = textField('桌面程序入口', entry.path, 2);
      path.id = 'desktop-exe-path';
      const command = textField('也可以打开 PowerShell，粘贴并执行以下命令', entry.command, 3);
      command.id = 'desktop-start-command';
      const actions = element('div', 'desktop-bootstrap-actions');
      const copyCommand = copyButton('复制 PowerShell 启动命令', command, true);
      copyCommand.id = 'desktop-copy-command';
      const copyPath = copyButton('复制程序路径', path);
      copyPath.id = 'desktop-copy-path';
      actions.append(copyCommand, copyPath);
      card.append(actions);
    } else card.append(element('p', '', '请在软件文件夹中找到“文献台.exe”，双击启动。'));

    if (error) {
      const details = textField('启动错误（可复制）', String(error.stack || error.message || error), 6);
      details.id = 'desktop-startup-error';
      details.className = 'desktop-bootstrap-error';
      const actions = element('div', 'desktop-bootstrap-actions');
      const retry = element('button', 'button primary', '重新加载');
      retry.id = 'desktop-retry';
      retry.type = 'button';
      retry.addEventListener('click', () => window.location.reload());
      actions.append(retry, copyButton('复制错误信息', details));
      card.append(actions);
    }
    card.append(status);
    mount.append(card);
  }

  const missing = missingMethods(window.libraryDesk);
  if (missing.length) {
    const inDesktop = !!window.libraryDesk || /Electron\//i.test(navigator.userAgent);
    showStartupHelp(inDesktop ? new Error(`桌面连接未就绪，缺少接口：${missing.join('、')}`) : null);
    return;
  }
  import('./app.js').catch(showStartupHelp);
})();
