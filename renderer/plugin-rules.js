export const BUILTIN = new Set(['title', 'authors', 'year', 'journal', 'doi', 'tags', 'collections', 'readingPriority', 'hasPdf', 'hasNote']);

// Only inspect the named metadata value. No path traversal or expression evaluation.
export function matchesFilter(paper, filter) {
  const { field, op, value } = filter;
  let actual;
  if (field === 'hasPdf') actual = Boolean(paper.pdfPath);
  else if (field === 'hasNote') actual = Boolean(paper.notePath);
  else if (BUILTIN.has(field)) actual = paper[field];
  else if (field.startsWith('fields.')) {
    const key = field.slice(7);
    if (paper.fields && Object.hasOwn(paper.fields, key)) actual = paper.fields[key];
  } else return false;
  const values = (Array.isArray(actual) ? actual : [actual]).filter(item =>
    typeof item === 'string' ? item.trim() : typeof item === 'boolean' || Number.isFinite(item));
  if (op === 'missing') return !values.length;
  if (op === 'present') return values.length > 0;
  const normalize = item => typeof item === 'string' ? item.trim().toLowerCase() : item;
  const expected = normalize(value);
  if (op === 'equals') return values.some(item => normalize(item) === expected);
  if (op === 'contains') return values.some(item => typeof item === 'string' && normalize(item).includes(expected));
  return false;
}
