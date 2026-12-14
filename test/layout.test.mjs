import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_LAYOUT, normalizeLayout, resolveLayout } from '../renderer/layout.js';

test('最小窗口同时显示详情时保留 360px 中心且各面板不低于最小尺寸', () => {
  for (const sidebarWidth of [200, 252, 440]) for (const inspectorWidth of [250, 335, 600]) for (const folderRatio of [0, 0.52, 1]) {
    const result = resolveLayout({ sidebarWidth, inspectorWidth, folderRatio }, 1000, 410, true);
    assert(result.sidebarWidth >= 200);
    assert(result.inspectorWidth >= 250);
    assert(1000 - result.sidebarWidth - result.inspectorWidth - 12 >= 360);
    assert(result.folderHeight >= 100);
    assert(result.available - result.folderHeight >= 130);
  }
});

test('窗口变小只约束显示大小，放大恢复原设定；关闭详情释放中心区域', () => {
  const preferences = { sidebarWidth: 440, inspectorWidth: 600, folderRatio: 0.7 };
  const small = resolveLayout(preferences, 1000, 410, true);
  assert(small.sidebarWidth < preferences.sidebarWidth);
  assert(small.inspectorWidth < preferences.inspectorWidth);
  assert.deepEqual(preferences, { sidebarWidth: 440, inspectorWidth: 600, folderRatio: 0.7 });
  const large = resolveLayout(preferences, 1600, 410, true);
  assert.equal(large.sidebarWidth, 440);
  assert.equal(large.inspectorWidth, 600);
  assert.equal(resolveLayout(preferences, 1000, 410, false).sidebarWidth, 440);
});

test('旧数据与不合法尺寸使用默认值，极矮可用高度不会产生负数', () => {
  assert.deepEqual(normalizeLayout(undefined), DEFAULT_LAYOUT);
  assert.deepEqual(normalizeLayout({ sidebarWidth: NaN, inspectorWidth: 0, folderRatio: '1' }), DEFAULT_LAYOUT);
  for (const height of [0, 40, 100, 238]) {
    const actual = resolveLayout(DEFAULT_LAYOUT, 1000, height, true);
    assert(actual.folderHeight >= 0);
    assert(actual.folderHeight <= actual.available);
  }
});
