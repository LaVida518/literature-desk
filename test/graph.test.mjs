import test from 'node:test';
import assert from 'node:assert/strict';
import { groupForPaper, colorForTag, layoutPapers, UNTAGGED_GROUP, groupLabel } from '../renderer/graph.js';


test('explicit valid primary tag wins, then topic, meaningful tag, first tag, and untagged', () => {
  const tags = ['类型/论文', '方法/规划', '主题/综述', '主题/实验'];
  assert.equal(groupForPaper({ tags, groupTag: '方法/规划' }), '方法/规划');
  assert.equal(groupForPaper({ tags, groupTag: '已删除标签' }), '主题/综述');
  assert.equal(groupForPaper({ tags: ['期刊/Sample', '方法/规划'] }), '方法/规划');
  assert.equal(groupForPaper({ tags: ['期刊/Sample', '类型/论文'] }), '期刊/Sample');
  assert.equal(groupForPaper({ tags: [] }), UNTAGGED_GROUP);
  assert.equal(groupForPaper({ tags: [' ', null, '#主题/综述'] }), '主题/综述');
});

test('virtual untagged group stays separate from an actual tag named 未标注', () => {
  const layout = layoutPapers([{ id: 'empty', tags: [] }, { id: 'named', tags: ['未标注'] }]);
  assert.equal(layout.groups.length, 2);
  assert.notEqual(groupForPaper({ tags: ['未标注'] }), UNTAGGED_GROUP);
  assert.equal(groupLabel(UNTAGGED_GROUP), '未标注');
  assert.equal(colorForTag(UNTAGGED_GROUP, { [UNTAGGED_GROUP]: '#f00' }), '#8b99ad');
});

test('shared secondary tags have clickable anchor models inside the fitted bounds', () => {
  const papers = [{ id: 'a', tags: ['主题/A', '方法/文献分析'] }, { id: 'c', tags: ['主题/C', '方法/文献分析', '单独标签'] }];
  const normal = layoutPapers(papers);
  const connected = layoutPapers(papers, { showLinks: true });
  assert.equal(normal.anchors.length, 0);
  assert.equal(connected.anchors.length, 1);
  assert.deepEqual(connected.anchors[0].paperIds, ['a', 'c']);
  assert.equal(connected.anchors[0].tag, '方法/文献分析');
  assert.equal(connected.nodes.length, 2);
  assert.ok(connected.bounds.height > normal.bounds.height);
  for (const anchor of connected.anchors) {
    assert.ok(anchor.x >= 0 && anchor.x + anchor.width <= connected.bounds.width);
    assert.ok(anchor.y >= normal.bounds.height && anchor.y + anchor.height <= connected.bounds.height);
  }
});

test('colors are stable, support custom hex, and reject injected or inherited values', () => {
  assert.equal(colorForTag('主题/综述'), colorForTag('主题/综述'));
  assert.equal(colorForTag('主题/综述', { '主题/综述': '#123ABC' }), '#123ABC');
  assert.equal(colorForTag('主题/综述', { '主题/综述': '#f0a' }), '#f0a');
  assert.equal(colorForTag('主题/综述', { '主题/综述': 'url(https://example.com)' }), colorForTag('主题/综述'));
  assert.match(colorForTag('__proto__'), /^#[\da-f]{6}$/i);
});

test('hundreds of multi-tag papers get unique nodes inside non-overlapping groups', () => {
  const papers = Array.from({ length: 500 }, (_, index) => ({
    id: `paper-${index}`, title: `文献 ${index}`,
    tags: [`主题/主题${index % 19}`, `方法/方法${index % 7}`, '类型/论文'],
  }));
  const { nodes, groups, bounds } = layoutPapers([...papers, papers[0]]);
  assert.equal(nodes.length, 500);
  assert.equal(new Set(nodes.map(node => node.id)).size, 500);
  assert.equal(groups.length, 19);
  for (let i = 0; i < groups.length; i++) {
    const group = groups[i];
    assert.ok(group.x >= 0 && group.y >= 0);
    assert.ok(group.x + group.width <= bounds.width);
    assert.ok(group.y + group.height <= bounds.height);
    for (const node of group.nodes) {
      assert.ok(node.x - 13 >= group.x && node.x + 13 <= group.x + group.width);
      assert.ok(node.y - 13 > group.y + 34 && node.y + 13 <= group.y + group.height);
    }
    for (const other of groups.slice(i + 1)) {
      assert.ok(group.x + group.width <= other.x || other.x + other.width <= group.x
        || group.y + group.height <= other.y || other.y + other.height <= group.y,
      `overlap: ${group.tag} and ${other.tag}`);
    }
  }
  const positions = layout => layout.nodes.map(({ id, x, y, groupTag }) => ({ id, x, y, groupTag }));
  assert.deepEqual(positions(layoutPapers(papers)), positions(layoutPapers([...papers].reverse())));
});

test('empty layout and a large single group stay bounded', () => {
  assert.deepEqual(layoutPapers().bounds, { x: 0, y: 0, width: 0, height: 0 });
  const layout = layoutPapers(Array.from({ length: 1000 }, (_, id) => ({ id, tags: ['主题/相同'] })));
  assert.equal(layout.groups.length, 1);
  assert.equal(layout.nodes.length, 1000);
  for (const node of layout.nodes) {
    assert.ok(node.x >= 13 && node.x <= layout.bounds.width - 13);
    assert.ok(node.y >= 47 && node.y <= layout.bounds.height - 13);
  }
});
