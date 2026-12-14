const fs = require('node:fs/promises');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const absIndex = require('./abs-journals.json');
const absAsset = name => readFileSync(path.join(__dirname, '../renderer', name), 'utf8');
const absStyle = absAsset('abs-search.css');
const absScripts = ['abs-source.js', 'abs-search.js'].map(name => '<script>' + absAsset(name) + '</script>').join('\n');

const OUTPUT_NAME = '文献库目录.html';
const MANAGED_MARKER = '<meta name="literature-desk-catalog" content="2">';

const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const href = relative => './' + relative.split('/').map(encodeURIComponent).join('/');
const recordKind = paper => paper.pdfPath ? paper.notePath ? 'paired' : 'pdf' : 'note';
const kindLabel = { paired: 'PDF + 阅读卡', pdf: '仅 PDF', note: '独立笔记' };
const groupName = paper => paper.folder.split('/')[0] || '根目录笔记';
const fieldText = value => Array.isArray(value) ? value.join('；') : value == null ? '' : String(value);

function recordRow(paper) {
  const kind = recordKind(paper);
  const date = fieldText(paper.fields?.['入库日期']);
  const main = paper.notePath || paper.pdfPath;
  const fileLinks = [paper.pdfPath ? `<a href="${escape(href(paper.pdfPath))}" target="_blank" rel="noopener">PDF</a>` : '',
    paper.notePath ? `<a href="${escape(href(paper.notePath))}" target="_blank" rel="noopener">阅读卡</a>` : ''].filter(Boolean).join(' ');
  const detail = [];
  if (paper.collections.length) detail.push(`<p><strong>所属分类：</strong>${escape(paper.collections.join('；'))}</p>`);
  if (paper.tags.length) detail.push(`<p><strong>有效标签：</strong>${escape(paper.tags.join('；'))}</p>`);
  if (paper.doi) detail.push(`<p><strong>DOI：</strong>${escape(paper.doi)}</p>`);
  if (paper.fields?.['文献类型']) detail.push(`<p><strong>资料类型：</strong>${escape(fieldText(paper.fields['文献类型']))}</p>`);
  if (paper.fields?.['精读状态'] || paper.readingStatus) detail.push(`<p><strong>阅读状态：</strong>${escape(fieldText(paper.fields?.['精读状态'] || paper.readingStatus))}</p>`);
  if (paper.pdfPath) detail.push(`<p><strong>PDF 路径：</strong>${escape(paper.pdfPath)}</p>`);
  if (paper.notePath) detail.push(`<p><strong>阅读卡路径：</strong>${escape(paper.notePath)}</p>`);
  return `<tr data-record-id="${escape(paper.id)}" data-kind="${kind}" data-date="${escape(date)}"><td><a class="title" href="${escape(href(main))}" target="_blank" rel="noopener">${escape(paper.title)}</a><div class="path">${escape(paper.folder || '根目录')} · ${kindLabel[kind]}</div><details><summary>分类、标签与文件位置</summary>${detail.join('')}</details></td><td>${escape(paper.year || '未记录')}<div class="journal">${escape(paper.journal || '未记录期刊')}</div><div class="authors">${escape(paper.authors.join('；') || '未记录作者')}</div></td><td class="date">${escape(date || '未记录')}</td><td class="links">${fileLinks}</td></tr>`;
}

function renderCatalog(library, generatedAt) {
  const groups = new Map();
  for (const paper of library.papers) {
    const name = groupName(paper);
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(paper);
  }
  const folders = [...groups.keys()].sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }));
  const stats = { total: library.papers.length, pdfs: new Set(library.papers.map(p => p.pdfPath).filter(Boolean)).size,
    notes: new Set(library.papers.map(p => p.notePath).filter(Boolean)).size,
    paired: library.papers.filter(p => recordKind(p) === 'paired').length,
    pdfOnly: library.papers.filter(p => recordKind(p) === 'pdf').length,
    noteOnly: library.papers.filter(p => recordKind(p) === 'note').length };
  const sections = folders.map((folder, index) => `<section class="catalog-section" id="folder-${index}" data-folder="${escape(folder)}"><h2>${escape(folder)} <span class="section-count">${groups.get(folder).length} 条</span><a class="back" href="#top">返回顶部 ↑</a></h2><div class="table-scroll"><table><colgroup><col class="title-col"><col class="metadata-col"><col class="date-col"><col class="links-col"></colgroup><thead><tr><th scope="col">题名与归档位置</th><th scope="col">年份、期刊与作者</th><th scope="col">首次入库日期</th><th scope="col">打开文件</th></tr></thead><tbody>${groups.get(folder).map(recordRow).join('\n')}</tbody></table></div></section>`).join('\n');
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="literature-desk-catalog" content="2"><meta name="generated-at" content="${escape(generatedAt)}"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src https://raw.githubusercontent.com/xiaoyangyyy/abs-journals/${absIndex.ref}/articles/by-journal/; base-uri 'none'; form-action 'none'"><title>文献库目录</title>
<style>
${absStyle}
:root{color-scheme:light;--ink:#243349;--muted:#607187;--line:#dce4ed;--accent:#245d94}*{box-sizing:border-box}body{margin:0;background:#f5f7fa;color:var(--ink);font:15px/1.7 "Segoe UI","Microsoft YaHei",sans-serif}main{max-width:1460px;margin:auto;padding:32px 30px 70px}a{color:var(--accent);text-underline-offset:3px}a:focus-visible,button:focus-visible,input:focus-visible,select:focus-visible,summary:focus-visible{outline:3px solid #80aada;outline-offset:3px}h1{font-size:30px;line-height:1.4;margin:0 0 12px}header p{margin:7px 0}.muted,.path,.authors,.journal{color:var(--muted)}.muted{font-size:13px}.stats{font-weight:600;color:var(--accent)}.filters{display:flex;flex-wrap:wrap;gap:10px;align-items:end;padding:18px;background:white;border:1px solid var(--line);border-radius:8px;margin:22px 0 12px}.filters label{font-size:12px;color:var(--muted)}.filters label:first-child{flex:1;min-width:260px}input,select,button{font:inherit}input,select{display:block;margin-top:5px;width:100%;padding:8px 10px;border:1px solid #c5d1df;border-radius:5px;color:var(--ink);background:#fff}select{max-width:300px}button{padding:8px 15px;background:white;border:1px solid #c5d1df;border-radius:5px;color:var(--accent);cursor:pointer}.result-count{font-size:13px;color:var(--muted);margin-bottom:14px}nav{display:flex;gap:8px 18px;flex-wrap:wrap;font-size:13px;margin:15px 0 25px}nav a{white-space:nowrap}.catalog-section{margin-top:26px;scroll-margin-top:15px}.catalog-section h2{font-size:19px;margin:0;padding:13px 18px;background:#eaf0f7;border:1px solid var(--line);border-radius:7px 7px 0 0;line-height:1.6}.section-count{font-size:12px;font-weight:400;color:var(--muted);margin-left:12px}.back{float:right;font-size:12px;font-weight:400;margin-top:4px}.table-scroll{overflow:auto;background:#fff;border:1px solid var(--line);border-top:0}table{border-collapse:collapse;table-layout:fixed;width:100%;min-width:720px}.title-col{width:51%}.metadata-col{width:25%}.date-col{width:13%}.links-col{width:11%}th,td{text-align:left;vertical-align:top;border-bottom:1px solid var(--line);padding:13px 16px;overflow-wrap:anywhere}th{background:#fafbfd;font-size:12px;color:var(--muted);font-weight:600}.title{font-weight:600;text-decoration:none}.title:hover{text-decoration:underline}.path{font-size:12px;margin-top:5px}.journal,.authors{font-size:12px;margin-top:5px}.authors{max-height:70px;overflow:auto}.date{font-size:12px;white-space:nowrap}.links a{display:block;margin-bottom:8px;font-size:13px}details{font-size:12px;margin-top:8px}summary{cursor:pointer;color:var(--muted)}details p{margin:6px 0}details strong{font-weight:600}tr:last-child td{border-bottom:0}tr:hover{background:#fbfcfe}.empty{padding:30px;background:#fff;border:1px dashed var(--line);border-radius:8px;color:var(--muted)}[hidden]{display:none!important}footer{margin-top:30px;border-top:1px solid var(--line);padding-top:14px;color:var(--muted);font-size:12px}code{font-family:Consolas,monospace;overflow-wrap:anywhere}noscript p{background:#fff0d7;padding:12px;border-radius:5px}@media(max-width:800px){main{padding:22px 14px 45px}.filters{padding:12px}.filters label:first-child{flex-basis:100%;min-width:0}.filters label{flex:1}h1{font-size:25px}.catalog-section h2{font-size:16px}}@media print{body{background:#fff}main{max-width:none;padding:0}.filters,.back,nav,footer{display:none}.table-scroll{overflow:visible}table{min-width:0}.catalog-section{break-inside:auto}thead{display:table-header-group}a{color:inherit}details{display:none}}
</style></head><body><main id="top"><header><p class="muted">${escape(library.name)} · 本地总目录</p><h1>文献库目录</h1><p class="stats">${stats.total} 条记录 · ${stats.pdfs} 份不同路径的 PDF · ${stats.notes} 张阅读卡 / 笔记</p><p class="muted">目录更新：${escape(generatedAt)}（本地时间）。按物理存放目录各列一次；多分类和有效标签可展开查看，也可搜索。</p><p class="muted">${stats.paired} 条 PDF + 阅读卡，${stats.pdfOnly} 条仅 PDF，${stats.noteOnly} 条独立笔记。记录数不等于经过 DOI 去重的论文数；缺失的题录与历史入库日期显示“未记录”。</p></header>
<div class="filters"><label>搜索题名、作者、期刊、DOI、标签或文件路径<input id="search" type="search" placeholder="例如：综述、实验、2024" autocomplete="off"></label><label>物理存放目录<select id="folder"><option value="">全部目录</option>${folders.map(folder => `<option value="${escape(folder)}">${escape(folder)}</option>`).join('')}</select></label><label>文件配对<select id="kind"><option value="">全部记录</option><option value="paired">PDF + 阅读卡</option><option value="pdf">仅 PDF</option><option value="note">独立笔记</option></select></label><button id="abs-open" type="button">查 ABS 论文</button><button id="clear" type="button">清除筛选</button></div>
<p id="result-count" class="result-count" role="status">显示全部 ${stats.total} 条记录</p><nav aria-label="一级目录导航">${folders.map((folder,index) => `<a href="#folder-${index}" data-nav-folder="${escape(folder)}">${escape(folder)}（${groups.get(folder).length}）</a>`).join('')}</nav><noscript><p>脚本未启用，仍可浏览全部目录并打开原文件；搜索与筛选需要启用脚本。</p></noscript><p class="empty" id="empty" hidden>没有匹配记录。可缩短关键词或清除筛选。</p>
${sections}
<footer>本页是按阅读卡和当前文献台有效标签生成的目录快照；正文、题录与文件版本以原文件为准。文献台打开此库时自动更新；关闭期间发生的变化会在下次打开时补齐。浏览器刷新本页只重新打开已生成的文件，不会扫描磁盘。链接使用相对路径；PDF 和 Markdown 的打开方式由浏览器及本机文件关联决定。</footer>
</main><script>
(() => {
  const query = document.getElementById('search'), folder = document.getElementById('folder'), kind = document.getElementById('kind');
  const normalize = text => text.normalize('NFKC').toLocaleLowerCase().replace(/\\s+/g,' ').trim();
  const sections = [...document.querySelectorAll('.catalog-section')].map(section => ({section, rows:[...section.querySelectorAll('tbody tr')].map(row=>({row,text:normalize(row.textContent)}))}));
  function filter() {
    const words = normalize(query.value).split(' ').filter(Boolean); let count = 0;
    for (const {section,rows} of sections) {
      let visible = 0;
      for (const {row,text} of rows) {
        const matches = (!folder.value || section.dataset.folder === folder.value) && (!kind.value || row.dataset.kind === kind.value) && words.every(word=>text.includes(word));
        row.hidden = !matches; if(matches) visible++;
      }
      section.hidden = !visible; section.querySelector('.section-count').textContent = visible + ' / ' + rows.length + ' 条'; count += visible;
      document.querySelector('[data-nav-folder="' + CSS.escape(section.dataset.folder) + '"]').hidden = !visible;
    }
    document.getElementById('result-count').textContent = '显示 ' + count + ' / ${stats.total} 条记录'; document.getElementById('empty').hidden = count !== 0;
  }
  query.addEventListener('input',filter); folder.addEventListener('change',filter); kind.addEventListener('change',filter);
  document.getElementById('clear').addEventListener('click',()=>{query.value='';folder.value='';kind.value='';filter();query.focus()});
  document.addEventListener('keydown',event=>{if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='k'){event.preventDefault();(document.querySelector('#abs-dialog[open] #abs-query') || query).focus()}});
})();
</script><script id="abs-journals" type="application/json" data-ref="${absIndex.ref}">${JSON.stringify(absIndex.journals).replace(/</g, '\\u003c')}</script>
${absScripts}</body></html>\n`;
}

async function readOutput(output) {
  try {
    const stat = await fs.lstat(output);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('文献库目录输出必须是普通文件，不能是链接或目录。');
    return await fs.readFile(output, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function isManagedCatalog(root) {
  const output = path.join(root, OUTPUT_NAME);
  try {
    const stat = await fs.lstat(output);
    if (!stat.isFile() || stat.isSymbolicLink()) return false;
    return (await fs.readFile(output, 'utf8')).includes(MANAGED_MARKER);
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

async function writeCatalog(library, { shouldWrite = () => true } = {}) {
  if (library.warnings.length) throw new Error('扫描存在问题，旧目录保持原样；核实后重试：\n' + library.warnings.join('\n'));
  if (new Set(library.papers.map(paper => paper.id)).size !== library.papers.length) throw new Error('扫描记录标识重复，未更新目录。');
  const root = await fs.realpath(library.root);
  const output = path.join(root, OUTPUT_NAME);
  const previous = await readOutput(output);
  if (previous !== null && !previous.includes(MANAGED_MARKER)) throw new Error('同名文件不属于此版本，已保留原文件。');
  // Hash the rendered content without its changing timestamp, including this renderer's UI.
  const signature = createHash('sha256').update(renderCatalog(library, '')).digest('hex');
  const signatureMarker = `<meta name="literature-desk-catalog-signature" content="${signature}">`;
  const previousDate = previous?.match(/<meta name="generated-at" content="([^"]*)">/)?.[1];
  if (previous?.includes(MANAGED_MARKER) && previous.includes(signatureMarker) && previousDate) {
    return { state: 'current', path: output, generatedAt: previousDate };
  }
  const generatedAt = new Intl.DateTimeFormat('sv-SE', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date());
  const html = renderCatalog(library, generatedAt).replace(MANAGED_MARKER, MANAGED_MARKER + signatureMarker);
  const temporary = path.join(root, `.literature-catalog-${process.pid}-${randomUUID()}.tmp`);
  if (!shouldWrite()) return { state: 'cancelled', path: output };
  let created = false;
  try {
    const handle = await fs.open(temporary, 'wx');
    created = true;
    try { await handle.writeFile(html, 'utf8'); } finally { await handle.close(); }
    // Recheck immediately before replacing, so a linked/non-file destination is never accepted.
    if (await readOutput(output) !== previous) throw new Error('目录文件已改变，请刷新后重试。');
    if (!shouldWrite()) return { state: 'cancelled', path: output };
    await fs.rename(temporary, output);
    created = false;
  } finally {
    if (created) await fs.unlink(temporary);
  }
  return { state: 'updated', path: output, generatedAt };
}

module.exports = { OUTPUT_NAME, renderCatalog, isManagedCatalog, writeCatalog };
