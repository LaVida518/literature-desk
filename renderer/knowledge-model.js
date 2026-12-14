const GENERIC_TERMS = new Set([
  '研究', '论文', '方法', '问题', '数据', '概念', '术语', '来源',
  'research', 'paper', 'papers', 'method', 'methods', 'data', 'analysis', 'study',
  'and', 'or', 'the', 'a', 'an', 'of', 'for', 'with', 'to', 'in', 'on', 'by', 'so',
]);

function normalize(value) {
  return String(value ?? '').normalize('NFKC').replace(/[\u2010-\u2015\u2212]/g, '-').toLowerCase().replace(/\s+/g, ' ').trim();
}

function textValues(value) {
  if (value == null) return [];
  if (Array.isArray(value)) return value.flatMap(textValues);
  if (typeof value === 'object') return Object.values(value).flatMap(textValues);
  return [normalize(value)];
}

function queryTerms(query) {
  return [...new Set(normalize(query).split(' ').filter(Boolean))];
}

function genericOnly(term) {
  if (GENERIC_TERMS.has(term)) return true;
  if (/^[a-z -]+$/.test(term)) return term.split(/[ -]+/).every(word => GENERIC_TERMS.has(word));
  if (/^[\p{Script=Han}]+$/u.test(term)) {
    return !term.replace(/研究|论文|方法|问题|数据|概念|术语|[与及和的]/g, '');
  }
  return false;
}

export function searchEntries(entries, query, category = '') {
  const terms = queryTerms(query);
  const selectedCategory = normalize(category);
  return entries.filter(entry => !selectedCategory || normalize(entry.category) === selectedCategory).map((entry, index) => {
    const title = normalize(entry.title);
    const summary = normalize(entry.summary);
    const other = textValues([entry.id, entry.category, entry.metadata, entry.body]);
    const matches = terms.every(term => [title, summary, ...other].some(value => value.includes(term)));
    // A title hit always outranks a summary-only hit, regardless of query length.
    const titleHits = terms.filter(term => title.includes(term)).length;
    const summaryHits = terms.filter(term => summary.includes(term)).length;
    return { entry, index, matches, titleHits, summaryHits };
  }).filter(result => result.matches).sort((a, b) => b.titleHits - a.titleHits || b.summaryHits - a.summaryHits || a.index - b.index).map(result => result.entry);
}

export function entryTerms(entry) {
  const title = String(entry.title ?? '').normalize('NFKC')
    .replace(/^#{1,6}\s*/, '').replace(/^[A-Z]+(?:-[A-Z0-9]+)+\s+/i, '')
    .split(/[:：]/, 1)[0];
  const candidates = [
    ...title.split(/[()\[\]、,，;；/|与及和]/),
  ];
  const seen = new Set();
  return candidates.map(term => term.trim()).filter(term => {
    const key = normalize(term);
    if (key.length < 2 || genericOnly(key) || seen.has(key) || !/[\p{L}]/u.test(key)) return false;
    seen.add(key);
    return true;
  });
}

function normalizeDoi(value) {
  let doi = normalize(value).replace(/^(?:doi\s*:\s*|https?:\/\/(?:dx\.)?doi\.org\/)/, '').replace(/[.,;:]+$/, '');
  // A Markdown link's closing bracket is not part of its DOI; balanced DOI parentheses remain intact.
  while (doi.endsWith(')') && (doi.match(/\)/g) || []).length > (doi.match(/\(/g) || []).length) doi = doi.slice(0, -1);
  return /^10\.\d{4,9}\/[-._;()/:a-z0-9]+$/.test(doi) ? doi : '';
}

function entryDois(entry) {
  return new Set((normalize(entry.body).match(/\b10\.\d{4,9}\/[-._;()/:a-z0-9]+/g) || []).map(normalizeDoi).filter(Boolean));
}

function recommendsKeywords(entry) {
  return entry.id !== 'top';
}

function matchesTerm(value, term) {
  const key = normalize(term);
  if (!/[a-z0-9]/i.test(key)) return value.includes(key);
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Latin abbreviations may sit beside Chinese text, but must not match inside Latin words.
  return new RegExp(`(?:^|[^a-z0-9_])${escaped}(?=$|[^a-z0-9_])`, 'i').test(value);
}

function paperText(paper) {
  // Field names describe the card schema and do not establish a paper's topic.
  return textValues([paper.title, paper.tags, paper.fields, paper.collections]);
}

function match(entry, paper, terms, dois, values) {
  const doi = normalizeDoi(paper.doi);
  if (doi && dois.has(doi)) return { terms: [doi], kind: 'doi' };
  if (!recommendsKeywords(entry)) return null;
  const matched = terms.filter(term => values.some(value => matchesTerm(value, term)));
  return matched.length ? { terms: matched, kind: 'keyword' } : null;
}

function rankMatches(a, b) {
  return (a.kind === 'doi' ? 0 : 1) - (b.kind === 'doi' ? 0 : 1) || b.terms.length - a.terms.length;
}

export function relatedEntries(entries, paper, limit = 8) {
  const values = paperText(paper);
  return entries.flatMap(entry => {
    const result = match(entry, paper, entryTerms(entry), entryDois(entry), values);
    return result ? [{ entry, ...result }] : [];
  }).sort(rankMatches).slice(0, Math.max(0, limit));
}

export function relatedPapers(entry, papers, limit = 12) {
  const terms = entryTerms(entry);
  const dois = entryDois(entry);
  return papers.flatMap(paper => {
    const result = match(entry, paper, terms, dois, paperText(paper));
    return result ? [{ paper, ...result }] : [];
  }).sort(rankMatches).slice(0, Math.max(0, limit));
}

export function searchMaterials(materials, query) {
  const terms = queryTerms(query);
  return materials.filter(material => {
    const values = textValues([material.title, material.id, material.author, material.note, material.category, material.source_url, material.source, material.tags]);
    return terms.every(term => values.some(value => value.includes(term)));
  });
}
