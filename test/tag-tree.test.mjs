import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTagTree, visibleTagRows, matchesTagPath, groupedTags } from '../renderer/tag-tree.js';
import { groupForPaper, UNTAGGED_GROUP } from '../renderer/graph.js';

const papers = [
  { id: 'one', tags: ['场景/阅读/历史', '场景/阅读/艺术', '场景/阅读/历史'] },
  { id: 'two', tags: ['场景/阅读/历史', '场景/案例/问卷'] },
  { id: 'three', tags: ['场景扩展/阅读/历史'] },
];
test('tag parents count unique papers, including papers assigned several descendants', () => {
  const tree = buildTagTree(papers, ['场景/航空/飞机']);
  assert.equal(tree.nodes.get('场景').paperIds.size, 2);
  assert.equal(tree.nodes.get('场景/阅读').paperIds.size, 2);
  assert.equal(tree.nodes.get('场景/阅读/历史').paperIds.size, 2);
  assert.equal(tree.nodes.get('场景/阅读/艺术').paperIds.size, 1);
  assert.equal(tree.nodes.get('场景/航空').paperIds.size, 0);
  assert.equal(tree.nodes.get('场景').actual, false);
  assert.equal(tree.nodes.get('场景/航空/飞机').actual, true);
});
test('parent filters match whole path segments only', () => {
  assert(matchesTagPath('场景', '场景'));
  assert(matchesTagPath('场景/阅读/历史', '场景'));
  assert(!matchesTagPath('场景扩展/阅读/历史', '场景'));
  assert(!matchesTagPath('场景/阅读记录/历史', '场景/阅读'));
});
test('hierarchy starts at roots and expansion is independent at each level', () => {
  const tree = buildTagTree(papers);
  const expanded = new Set(['场景/阅读']);
  assert.deepEqual(visibleTagRows(tree, expanded).map(row => row.node.path), ['场景', '场景扩展']);
  expanded.add('场景');
  assert(visibleTagRows(tree, expanded).some(row => row.node.path === '场景/阅读/艺术'));
  expanded.delete('场景');
  assert.equal(visibleTagRows(tree, expanded).length, 2);
  assert(expanded.has('场景/阅读'));
});
test('search reveals matching descendants with ancestors without changing expansion state', () => {
  const tree = buildTagTree(papers);
  const expanded = new Set(['场景扩展']);
  assert.deepEqual(visibleTagRows(tree, expanded, '艺术').map(row => row.node.path), ['场景', '场景/阅读', '场景/阅读/艺术']);
  assert.deepEqual([...expanded], ['场景扩展']);
  assert(visibleTagRows(tree, expanded, '阅读 历史').some(row => row.node.path === '场景/阅读/历史'));
  assert.equal(visibleTagRows(tree, expanded, 'none').length, 0);
});
test('actual parent tags, single-level tags and reserved object names are preserved', () => {
  const tree = buildTagTree([{ id: 'one', tags: ['旧标签', '场景', '场景/阅读', '__proto__/constructor/leaf', '未标注'] }]);
  assert.equal(tree.nodes.get('场景').actual, true);
  assert.equal(tree.nodes.get('场景').paperIds.size, 1);
  assert.equal(tree.nodes.get('__proto__/constructor/leaf').actual, true);
  assert(!tree.nodes.has(UNTAGGED_GROUP));
  assert.equal(tree.nodes.get('未标注').paperIds.size, 1);
  assert.deepEqual(groupedTags(['场景/阅读/艺术', '场景/阅读/历史', '旧标签']).find(group => group.path === '场景/阅读').entries.map(entry => entry.tag).sort(), ['场景/阅读/艺术', '场景/阅读/历史'].sort());
});
test('graph auto grouping prioritizes research over bibliographic and personal categories', () => {
  assert.equal(groupForPaper({ tags: ['资料信息/期刊/Sample', '个人标记/星级/三星', '研究场景/主题示例/历史', '研究问题/综述/示例综述'] }), '研究问题/综述/示例综述');
  assert.equal(groupForPaper({ tags: ['资料信息/期刊/Sample', '研究场景/主题示例/历史'] }), '研究场景/主题示例/历史');
});

test('malformed legacy paths remain literal single labels for counts, filtering and search', () => {
  const tree = buildTagTree([{ id: 'normal', tags: ['a/b/c'] }, { id: 'legacy', tags: ['a//b', 'a/', '/a'] }]);
  assert.equal(tree.nodes.get('a').paperIds.size, 1);
  for (const tag of ['a//b', 'a/', '/a']) {
    assert.equal(tree.nodes.get(tag).depth, 0);
    assert(matchesTagPath(tag, tag));
    assert(!matchesTagPath(tag, 'a'));
    assert(!matchesTagPath('a/b/c', tag));
  }
  assert.deepEqual(visibleTagRows(tree, new Set(), 'a//b').map(row => row.node.path), ['a//b']);
});
