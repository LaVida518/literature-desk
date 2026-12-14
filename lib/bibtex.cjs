const crypto = require('node:crypto');

// BibTeX counts braces even when preceded by a backslash. Text commands keep
// literal, possibly unmatched braces balanced inside the database field.
function escapeBibtex(value) {
  const escapes = {
    '\\': '\\textbackslash{}', '{': '\\textbraceleft{}', '}': '\\textbraceright{}',
    '&': '\\&', '%': '\\%', '$': '\\$', '#': '\\#', '_': '\\_',
    '~': '\\textasciitilde{}', '^': '\\textasciicircum{}',
  };
  return String(value).replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/[\\{}&%$#_~^]/g, (character) => escapes[character]);
}

function stableKey(paper) {
  return `paper${crypto.createHash('sha256').update(paper.id).digest('hex').slice(0, 16)}`;
}

function renderBibtex(papers) {
  const entries = [];
  const usedKeys = new Set();
  const seenIds = new Set();
  for (const paper of papers) {
    if (seenIds.has(paper.id)) continue;
    seenIds.add(paper.id);
    const requested = typeof paper.citekey === 'string' ? paper.citekey.trim() : '';
    let key = /^[A-Za-z0-9][A-Za-z0-9:_.+/-]{0,199}$/.test(requested) ? requested : stableKey(paper);
    if (usedKeys.has(key.toLowerCase())) key = `${key}-${stableKey(paper)}`;
    let suffix = 2;
    const uniqueBase = key;
    while (usedKeys.has(key.toLowerCase())) key = `${uniqueBase}-${suffix++}`;
    usedKeys.add(key.toLowerCase());
    const fields = [];
    const add = (name, value) => {
      if ((typeof value === 'string' || typeof value === 'number') && String(value).trim()) fields.push(`  ${name} = {${escapeBibtex(value)}},`);
    };
    add('title', paper.title);
    const authors = Array.isArray(paper.authors) ? paper.authors.filter((author) => typeof author === 'string' && author.trim()) : [];
    if (authors.length) {
      const names = authors.map((author) => escapeBibtex(author).replace(/\band\b/gi, (match) => `{${match}}`));
      fields.push(`  author = {${names.join(' and ')}},`);
    }
    add('year', paper.year);
    add('journal', paper.journal);
    add('doi', paper.doi);
    for (const name of ['volume', 'number', 'pages', 'url', 'publisher', 'note']) add(name, paper.fields?.[name]);
    entries.push(`@${paper.journal ? 'article' : 'misc'}{${key},\n${fields.join('\n')}\n}`);
  }
  return entries.length ? `${entries.join('\n\n')}\n` : '';
}

module.exports = { escapeBibtex, renderBibtex };
