// Tag paths are data: compare complete segments, never loose text prefixes.
export function matchesTagPath(tag, path) {
  const parts = tagSegments(tag);
  const parent = tagSegments(path);
  return tag === path || (parts.length > parent.length && parent.every((part, index) => parts[index] === part));
}

export function tagSegments(tag) {
  const parts = tag.split('/');
  // Preserve unusual legacy names as a single tag instead of changing their identity.
  return parts.every(part => part.length) ? parts : [tag];
}

export function buildTagTree(papers, customTags = []) {
  const roots = new Map();
  const nodes = new Map();
  const add = (tag, paperId) => {
    if (typeof tag !== 'string' || !tag) return;
    const parts = tagSegments(tag);
    let children = roots;
    for (let depth = 0; depth < parts.length; depth++) {
      const path = parts.slice(0, depth + 1).join('/');
      let node = nodes.get(path);
      if (!node) {
        node = { path, name: parts[depth], depth, actual: false, children: new Map(), paperIds: new Set() };
        nodes.set(path, node);
        children.set(path, node);
      }
      if (paperId !== undefined) node.paperIds.add(paperId);
      if (depth === parts.length - 1) node.actual = true;
      children = node.children;
    }
  };
  for (const paper of papers) for (const tag of paper.tags || []) add(tag, paper.id ?? paper);
  for (const tag of customTags) add(tag);
  return { roots, nodes };
}

export function visibleTagRows(tree, expanded, query = '') {
  const words = query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  const searching = words.length > 0;
  const visible = new Set();
  if (searching) {
    for (const node of tree.nodes.values()) {
      if (!words.every(word => node.path.toLocaleLowerCase().includes(word))) continue;
      const parts = tagSegments(node.path);
      for (let i = 1; i <= parts.length; i++) visible.add(parts.slice(0, i).join('/'));
    }
  }
  const rows = [];
  const visit = children => {
    const siblings = [...children.values()].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }));
    for (const node of siblings) {
      if (searching && !visible.has(node.path)) continue;
      const open = node.children.size > 0 && (searching || expanded.has(node.path));
      rows.push({ node, expanded: open });
      if (open) visit(node.children);
    }
  };
  visit(tree.roots);
  return rows;
}

export function groupedTags(tags) {
  const groups = new Map();
  for (const tag of tags) {
    const parts = tagSegments(tag);
    const parent = parts.slice(0, -1).join('/');
    if (!groups.has(parent)) groups.set(parent, []);
    groups.get(parent).push({ tag, name: parts.at(-1) });
  }
  return [...groups].sort(([a], [b]) => a.localeCompare(b, 'zh-CN'))
    .map(([path, entries]) => ({ path, entries: entries.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN')) }));
}
