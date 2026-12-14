const fs = require('node:fs');

function affectsCatalog(eventType, filename) {
  // fs.watch may omit the filename; a fresh scan is then needed to know what changed.
  if (filename == null) return true;
  const segments = String(filename).split(/[\\/]/);
  if (segments.some((segment) => segment.startsWith('.'))) return false;
  const name = segments.at(-1).toLowerCase();
  if (name === 'readme.md' || name === '文献库目录.html' || name.endsWith('.tmp')) return false;
  // A renamed directory can have an extension, so do not infer its type from its name.
  return eventType === 'rename' || /\.(?:md|pdf)$/.test(name);
}

function watchCatalog(root, { onChange, onError, delay = 1500 }) {
  let closed = false;
  let timer;
  const watcher = fs.watch(root, { recursive: true }, (eventType, filename) => {
    if (affectsCatalog(eventType, filename)) schedule();
  });

  function schedule() {
    if (closed) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      // Clear the pending timer before calling out so a new event is never lost.
      if (!closed) onChange();
    }, delay);
  }

  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    timer = undefined;
    watcher.close();
  }

  watcher.on('error', (error) => {
    if (closed) return;
    close();
    onError(error);
  });
  return { schedule, close };
}

module.exports = { watchCatalog };
