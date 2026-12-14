// @literature-desk {"apiVersion":2,"id":"citation","name":"生成文献引用","description":"用标题、作者、期刊、年份和 DOI 生成一行可复制的引用。全程在本机运行。","permissions":[]}
function run({ paper }) {
  const authors = paper.authors.join(', ');
  const year = paper.year ? '(' + paper.year + ')' : '';
  const doi = paper.doi ? 'DOI: ' + paper.doi : '';
  return [authors, year, paper.title, paper.journal, doi].filter(Boolean).join(' · ');
}
