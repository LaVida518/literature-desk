(() => {
  'use strict';

  const pageSize = 25;
  const normalize = value => String(value || '').normalize('NFKC').toLowerCase().trim();

  function init() {
    const opener = document.getElementById('abs-open');
    if (!opener) return;
    const dialog = document.createElement('dialog');
    dialog.id = 'abs-dialog';
    dialog.setAttribute('aria-labelledby', 'abs-heading');
    dialog.innerHTML = `
      <div class="abs-panel">
        <div class="abs-header">
          <div><h2 id="abs-heading">ABS 期刊论文检索</h2><p>收录 AJG 2024 评级为 4 和 4* 的期刊。检索时联网读取所选期刊的书目。</p></div>
          <button id="abs-close" type="button">关闭</button>
        </div>
        <form id="abs-form" class="abs-form">
          <label>期刊<select id="abs-journal"></select></label>
          <label>题名、作者或 DOI<input id="abs-query" type="search" autocomplete="off" placeholder="例如 literature review"></label>
          <button id="abs-submit" type="submit">检索</button>
        </form>
        <div class="abs-feedback"><p id="abs-status" role="status" aria-live="polite"></p><button id="abs-retry" type="button" hidden>重试</button></div>
        <div id="abs-results" class="abs-results" aria-label="论文检索结果"></div>
        <div id="abs-pages" class="abs-pages" hidden>
          <button id="abs-prev" type="button">上一页</button><span id="abs-page"></span><button id="abs-next" type="button">下一页</button>
        </div>
      </div>`;
    document.body.append(dialog);
    const get = id => dialog.querySelector('#abs-' + id);
    const journal = get('journal'), query = get('query'), submit = get('submit');
    const status = get('status'), results = get('results'), pages = get('pages'), retry = get('retry');
    let generation = 0, journalList = null, matches = [], page = 0;
    let retryAction = null;

    function clearResults() {
      matches = [];
      page = 0;
      results.replaceChildren();
      pages.hidden = true;
      retry.hidden = true;
      retryAction = null;
    }

    function failed(message, error, action) {
      status.textContent = message + (error?.message ? '（' + error.message + '）' : '');
      retryAction = action;
      retry.hidden = false;
    }

    function showPage() {
      results.replaceChildren();
      results.scrollTop = 0;
      const start = page * pageSize;
      const end = Math.min(start + pageSize, matches.length);
      status.textContent = matches.length
        ? '找到 ' + matches.length.toLocaleString() + ' 条，显示第 ' + (start + 1) + '–' + end + ' 条。'
        : '这本期刊没有匹配记录。可以缩短关键词或换一本期刊。';
      pages.hidden = matches.length <= pageSize;
      get('prev').disabled = page === 0;
      get('next').disabled = end >= matches.length;
      get('page').textContent = '第 ' + (page + 1) + ' / ' + Math.ceil(matches.length / pageSize) + ' 页';
      for (const paper of matches.slice(start, end)) {
        const row = document.createElement('article');
        const title = document.createElement('strong');
        title.textContent = paper.title || '题名未记录';
        const meta = document.createElement('p');
        meta.textContent = [paper.year, paper.authors || '作者未记录'].filter(Boolean).join(' · ');
        row.append(title, meta);
        if (paper.doi) {
          const doi = document.createElement('button');
          doi.type = 'button';
          doi.className = 'abs-doi';
          doi.textContent = 'DOI ' + paper.doi;
          doi.addEventListener('click', async () => {
            try { await window.absSource.openDoi(paper.doi); }
            catch (error) {
              if (dialog.open && doi.isConnected) status.textContent = '无法打开 DOI。' + (error?.message || '');
            }
          });
          row.append(doi);
        }
        results.append(row);
      }
    }

    async function search() {
      const run = ++generation;
      clearResults();
      const words = normalize(query.value).replace(/^https?:\/\/(?:dx\.)?doi\.org\//, '').split(/\s+/).filter(Boolean);
      if (!words.length) {
        status.textContent = '请输入题名关键词、作者或 DOI。';
        query.focus();
        return;
      }
      if (!journal.value) return;
      status.textContent = '正在读取所选期刊的书目…';
      try {
        const papers = await window.absSource.articles(journal.value);
        if (run !== generation || !dialog.open) return;
        matches = papers.filter(paper => {
          const content = normalize([paper.title, paper.authors, paper.doi].join(' '));
          return words.every(word => content.includes(word));
        });
        showPage();
      } catch (error) {
        if (run === generation && dialog.open) failed('无法读取期刊书目，请检查网络后重试。', error, search);
      }
    }

    async function loadJournals() {
      const run = ++generation;
      clearResults();
      submit.disabled = journal.disabled = true;
      status.textContent = '正在读取期刊目录…';
      try {
        if (!journalList) {
          const list = await window.absSource.journals();
          if (!dialog.open || run !== generation) return;
          if (!list.length) throw new Error('期刊目录为空');
          const ordered = [...list].sort((a, b) => a.title.localeCompare(b.title));
          journal.replaceChildren();
          for (const item of ordered) {
            const option = document.createElement('option');
            option.value = item.folder;
            option.textContent = item.title + ' · AJG ' + item.grade;
            journal.append(option);
          }
          journalList = list;
        }
        submit.disabled = journal.disabled = false;
        status.textContent = '选择期刊并输入关键词，可用多个词组合检索。';
      } catch (error) {
        if (run === generation && dialog.open) failed('无法读取期刊目录。', error, loadJournals);
      }
    }

    opener.addEventListener('click', () => {
      if (dialog.open) return;
      query.value = document.getElementById('search')?.value || '';
      dialog.showModal();
      query.focus();
      void loadJournals();
    });
    get('close').addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => {
      if (!dialog.open) { generation++; clearResults(); }
    });
    get('form').addEventListener('submit', event => {
      event.preventDefault();
      if (!submit.disabled) void search();
    });
    function invalidate() {
      if (!journalList) return;
      generation++;
      clearResults();
      status.textContent = '按“检索”或回车查看结果。';
    }
    journal.addEventListener('change', invalidate);
    query.addEventListener('input', invalidate);
    retry.addEventListener('click', () => { if (retryAction) void retryAction(); });
    get('prev').addEventListener('click', () => { page--; showPage(); });
    get('next').addEventListener('click', () => { page++; showPage(); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
