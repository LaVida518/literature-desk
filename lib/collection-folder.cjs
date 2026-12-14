const fs = require('node:fs/promises');
const path = require('node:path');
const { folderForCollection } = require('./collection-name.js');
const { withinRoot } = require('./library.cjs');

async function checkDirectory(root, directory) {
  const stat = await fs.lstat(directory, { bigint: true });
  if (stat.isSymbolicLink()) throw new Error('路径中有符号链接或目录联接，请改用普通文件夹。');
  if (!stat.isDirectory()) throw new Error('“' + path.basename(directory) + '”已被同名文件占用。');
  const real = await fs.realpath(directory);
  if (!withinRoot(root, real) || path.relative(directory, real) !== '') {
    throw new Error('文件夹实际位置已改变，请刷新文献库后重试。');
  }
  return { directory, real, dev: stat.dev, ino: stat.ino };
}

async function rollback(root, created) {
  // Never remove a pre-existing, replaced, redirected or now-populated directory.
  for (const item of created.reverse()) {
    try {
      const current = await checkDirectory(root, item.directory);
      if (current.dev !== item.dev || current.ino !== item.ino) return false;
      await fs.rmdir(item.directory);
    } catch (error) {
      if (error.code !== 'ENOENT') return false;
    }
  }
  return true;
}

function directoryError(error) {
  switch (error.code) {
    case 'EACCES': case 'EPERM': case 'EROFS': return '没有创建文件夹的权限。';
    case 'ENAMETOOLONG': return '文件夹路径太长，请缩短分类名称。';
    case 'ENOENT': case 'ENOTDIR': return '文献库或上级文件夹已改变，请刷新后重试。';
    case 'ENOSPC': return '磁盘空间不足。';
    default: return error.message;
  }
}

// Only the main process supplies the active library root. The optional folder
// belongs to this one action, never to a future scan or automatic sync job.
async function saveWithFolder(root, createFolder, collections, save) {
  if (createFolder === false || createFolder === undefined) return save();
  if (createFolder !== true || !Array.isArray(collections) || collections.length !== 1) {
    throw new Error('同步创建文件夹时请选择一个分类。');
  }
  const collection = folderForCollection(collections[0]);
  const created = [];
  let saving = false;
  try {
    async function ensureDirectory(parent, parts) {
      for (const part of parts) {
        const directory = path.join(parent.real, part);
        if (!withinRoot(root, directory) || directory === root) throw new Error('文件夹必须位于当前文献库内。');
        // Check each component before descending. Recursive mkdir could follow a junction.
        let made = false;
        try {
          await fs.mkdir(directory);
          made = true;
        } catch (error) {
          if (error.code !== 'EEXIST') throw error;
        }
        parent = await checkDirectory(root, directory);
        if (made) created.push(parent);
      }
      return parent;
    }
    const parent = await ensureDirectory(await checkDirectory(root, root), collection.split('/'));
    const relative = path.relative(root, parent.real).split(path.sep).join('/');
    saving = true;
    const result = await save(relative, async subfolder => {
      if (!subfolder) return;
      const parts = subfolder.split('/');
      if (parts.some(part => !part || part.startsWith('.') || /[\\:\0]/.test(part))) throw new Error('关联文件的子目录无效。');
      await ensureDirectory(await checkDirectory(root, parent.real), parts);
    });
    return { ...result, syncedFolder: { path: relative, created: created.length > 0 } };
  } catch (error) {
    const cleared = await rollback(root, created);
    const message = saving ? '分类保存失败。' + error.message : directoryError(error);
    throw new Error(message + (cleared ? '' : '部分新建文件夹已变化或无法清理，请检查文献库。'), { cause: error });
  }
}

module.exports = { saveWithFolder, checkDirectory };
