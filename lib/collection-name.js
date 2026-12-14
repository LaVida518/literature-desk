// The dialog previews exactly the same relative name the main process validates.
export function normalizeCollection(value) {
  if (typeof value !== 'string' || /[\\\x00-\x1f\x7f]/u.test(value)) return null;
  const parts = value.split('/').map(part => part.trim());
  if (parts.some(part => !part || part === '.' || part === '..')) return null;
  const collection = parts.join('/');
  return collection.length <= 240 ? collection : null;
}

const deviceName = /^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/iu;

export function folderForCollection(value) {
  const collection = normalizeCollection(value);
  if (!collection) throw new Error('请用 / 分隔层级，不能有空层级、反斜杠、. 或 ..，总长度最多 240 个字符。');
  for (const part of collection.split('/')) {
    if (part.startsWith('.') || part.endsWith('.')) throw new Error('文件夹名称不能以点开头或结尾。');
    if (/[<>:"|?*]/u.test(part)) throw new Error('文件夹名称不能包含 < > : " | ? *。');
    if (deviceName.test(part)) throw new Error('“' + part + '”是系统保留名称，请更换文件夹名称。');
  }
  return collection;
}
