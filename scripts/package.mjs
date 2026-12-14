import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { copyPluginRuntime } from './plugin-runtime.mjs';

if (process.platform !== 'win32' || process.arch !== 'x64') {
  throw new Error('请在 Windows 上使用 x64 版 Node.js 打包。');
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'package.json'));
const dist = path.join(root, 'dist');
const product = '文献台';
const app = 'resources/app/';

function checked(file, directory = false) {
  const stat = fs.lstatSync(file);
  if (stat.isSymbolicLink() || path.relative(file, fs.realpathSync.native(file)) ||
      (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1)) {
    throw new Error('不支持链接或异常文件类型 ' + file);
  }
  return file;
}

const readJson = file => JSON.parse(fs.readFileSync(checked(file), 'utf8'));
const { version } = readJson(path.join(root, 'package.json'));
const lock = readJson(path.join(root, 'package-lock.json'));
if (!/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version)) throw new Error('发布版本号无效。');

// Use the nearest npm install, including a hoisted one. Never follow a package link.
function dependency(name) {
  for (const dir of require.resolve.paths(name)) {
    if (path.basename(dir) !== 'node_modules') continue;
    const base = path.join(dir, name);
    if (!fs.existsSync(base)) continue;
    const pkg = readJson(path.join(checked(base, true), 'package.json'));
    if (pkg.name !== name || pkg.version !== lock.packages['node_modules/' + name]?.version) {
      throw new Error(name + ' 与锁定版本不一致，请运行 npm ci。');
    }
    return base;
  }
  throw new Error('未安装 ' + name + '，请运行 npm ci。');
}

const electron = dependency('electron');
const runtime = path.join(electron, 'dist');
const exe = path.join(runtime, 'electron.exe');
if (!fs.existsSync(exe)) {
  if (path.relative(path.join(root, 'node_modules/electron'), electron) || fs.existsSync(runtime)) {
    throw new Error('Electron 运行文件不完整，请在当前项目重新运行 npm ci。');
  }
  // Electron 44 provides a separate installer. It checks the download cache first.
  const env = { ...process.env, ELECTRON_INSTALL_PLATFORM: 'win32', ELECTRON_INSTALL_ARCH: 'x64' };
  delete env.ELECTRON_OVERRIDE_DIST_PATH;
  execFileSync(process.execPath, [checked(path.join(electron, 'install.js'))], { cwd: root, env, stdio: 'inherit' });
}
const runtimeVersion = fs.readFileSync(checked(path.join(runtime, 'version')), 'utf8').trim().replace(/^v/, '');
if (runtimeVersion !== lock.packages['node_modules/electron'].version) {
  throw new Error('Electron 运行文件与锁定版本不一致。');
}

function checkX64(file) {
  const fd = fs.openSync(checked(file), 'r');
  try {
    const dos = Buffer.alloc(64);
    const pe = Buffer.alloc(6);
    if (fs.readSync(fd, dos, 0, dos.length, 0) !== dos.length || dos.readUInt16LE() !== 0x5a4d ||
        fs.readSync(fd, pe, 0, pe.length, dos.readUInt32LE(60)) !== pe.length ||
        pe.readUInt32LE() !== 0x4550 || pe.readUInt16LE(4) !== 0x8664) {
      throw new Error('需要 Windows x64 版 Electron。');
    }
  } finally { fs.closeSync(fd); }
}
checkX64(exe);

// Never reuse a directory containing a previously launched application.
if (!fs.existsSync(dist)) fs.mkdirSync(dist);
const stage = fs.mkdtempSync(path.join(checked(dist, true), 'build-'));
const entries = [];
function destination(relative) {
  const entry = product + '/' + relative;
  const file = path.join(stage, entry);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  checked(path.dirname(file), true);
  entries.push(entry);
  return file;
}
function copy(base, from, to = from) {
  fs.copyFileSync(checked(path.join(base, from)), destination(to), fs.constants.COPYFILE_EXCL);
}
function jsonFile(relative, object) {
  fs.writeFileSync(destination(relative), JSON.stringify(object, null, 2) + '\n', { flag: 'wx' });
}
const words = text => text.trim().split(/\s+/);

// Every input is named explicitly. Ignore data, logs, untracked plugins and default_app.asar.
for (const file of words(`
  main.cjs preload.cjs
  lib/abs-journals.json lib/bibtex.cjs lib/catalog-watch.cjs lib/catalog.cjs
  lib/collection-name.js lib/collection-folder.cjs lib/collection-move.cjs
  lib/knowledge.cjs lib/library.cjs lib/plugins.cjs lib/store.cjs
  lib/ai.cjs lib/code-plugins.cjs lib/pdf-worker.cjs lib/plugin-input.cjs
  lib/plugin-runner.cjs lib/plugin-worker.cjs lib/worker-job.cjs
  renderer/abs-search.css renderer/abs-search.js renderer/abs-source.js
  renderer/app-icon.svg renderer/app.ico renderer/app.js renderer/bootstrap.js
  renderer/comparison.js renderer/graph.js renderer/index.html renderer/knowledge-model.js
  renderer/knowledge.css renderer/knowledge.js renderer/layout.js renderer/plugin-rules.js
  renderer/plugin-editor.js renderer/plugin-editor.css renderer/reading.css
  renderer/code-plugins.css renderer/code-plugins.js
  renderer/reading.js renderer/style.css renderer/table.js renderer/tag-tree.js
  renderer/tutorial.css renderer/tutorial.js
`)) copy(root, file, app + file);
jsonFile(app + 'package.json', {
  name: 'literature-desk', productName: product, version, type: 'module', main: 'main.cjs',
});
copy(root, 'README.md', '使用说明.md');
copy(root, 'CHANGELOG.md');
copy(root, 'docs/plugins.md');
copy(root, 'docs/code-plugins.md');
copy(root, 'examples/review.json');
for (const file of ['examples/quality.json', 'examples/knowledge.md', 'examples/ai-summary.js', 'examples/citation.js']) {
  copy(root, file);
  copy(root, file, app + file);
}

copy(runtime, 'electron.exe', product + '.exe');
for (const file of words(`
  chrome_100_percent.pak chrome_200_percent.pak d3dcompiler_47.dll dxcompiler.dll dxil.dll
  ffmpeg.dll icudtl.dat LICENSE LICENSES.chromium.html resources.pak snapshot_blob.bin
  v8_context_snapshot.bin version vk_swiftshader_icd.json vk_swiftshader.dll vulkan-1.dll
`)) copy(runtime, file);
for (const locale of words(`
  af am ar bg bn ca cs da de el en-GB en-US es-419 es et fa fi fil fr gu he hi hr hu id it
  ja kn ko lt lv ml mr ms nb nl pl pt-BR pt-PT ro ru sk sl sr sv sw ta te th tr uk ur vi zh-CN zh-TW
`)) copy(runtime, 'locales/' + locale + '.pak');

// Browser bundles, local fonts, YAML and isolated plugin runtimes.
const modules = app + 'node_modules/';
copyPluginRuntime({ dependency, copy, jsonFile, modules, lock });
for (const name of ['markdown-it', 'katex', 'yaml']) {
  copy(dependency(name), 'LICENSE', modules + name + '/LICENSE');
}
for (const [name, license] of Object.entries({
  entities: 'LICENSE', 'linkify-it': 'LICENSE', mdurl: 'LICENSE',
  'punycode.js': 'LICENSE-MIT.txt', 'uc.micro': 'LICENSE.txt',
})) copy(dependency(name), license, 'licenses/' + name + '.txt');

const markdown = 'dist/browser/markdown-it.umd.min.js';
copy(dependency('markdown-it'), markdown, modules + 'markdown-it/' + markdown);
const katex = dependency('katex');
for (const file of ['katex.min.js', 'katex.min.css']) {
  copy(katex, 'dist/' + file, modules + 'katex/dist/' + file);
}
for (const face of words(`
  AMS-Regular Caligraphic-Bold Caligraphic-Regular Fraktur-Bold Fraktur-Regular Main-Bold
  Main-BoldItalic Main-Italic Main-Regular Math-BoldItalic Math-Italic SansSerif-Bold
  SansSerif-Italic SansSerif-Regular Script-Regular Size1-Regular Size2-Regular
  Size3-Regular Size4-Regular Typewriter-Regular
`)) {
  for (const extension of ['woff2', 'woff', 'ttf']) {
    const file = 'dist/fonts/KaTeX_' + face + '.' + extension;
    copy(katex, file, modules + 'katex/' + file);
  }
}

const yaml = dependency('yaml');
jsonFile(modules + 'yaml/package.json', {
  name: 'yaml', version: lock.packages['node_modules/yaml'].version, type: 'commonjs', main: './dist/index.js',
});
const yamlFiles = {
  '': 'errors index log public-api visit',
  compose: `compose-collection compose-doc compose-node compose-scalar composer resolve-block-map
    resolve-block-scalar resolve-block-seq resolve-end resolve-flow-collection resolve-flow-scalar
    resolve-props util-contains-newline util-empty-scalar-position util-flow-indent-check util-map-includes`,
  doc: 'anchors applyReviver createNode directives Document',
  nodes: 'addPairToJSMap Alias Collection identity Node Pair Scalar toJS YAMLMap YAMLSeq',
  parse: 'cst-scalar cst-stringify cst-visit cst lexer line-counter parser',
  schema: 'Schema tags',
  'schema/common': 'map null seq string',
  'schema/core': 'bool float int schema',
  'schema/json': 'schema',
  'schema/yaml-1.1': 'binary bool float int merge omap pairs schema set timestamp',
  stringify: `foldFlowLines stringify stringifyCollection stringifyComment stringifyDocument
    stringifyNumber stringifyPair stringifyString`,
};
for (const [folder, files] of Object.entries(yamlFiles)) {
  for (const name of words(files)) {
    const file = path.posix.join('dist', folder, name + '.js');
    copy(yaml, file, modules + 'yaml/' + file);
  }
}

// Zip the manifest, not the directory. Use UTF-8 entry names and omit local timestamps.
const temporary = path.join(stage, 'release.zip');
const archive = path.join(dist, 'literature-desk-' + version + '-win-x64.zip');
const zip = `
  $ErrorActionPreference = 'Stop'
  Add-Type -AssemblyName System.IO.Compression
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $names = ConvertFrom-Json -InputObject $env:DESK_ENTRIES
  $archive = [IO.Compression.ZipFile]::Open($env:DESK_ZIP, [IO.Compression.ZipArchiveMode]::Create, [Text.Encoding]::UTF8)
  try {
    foreach ($name in $names) {
      $file = [IO.Path]::Combine($env:DESK_STAGE, $name)
      $entry = $archive.CreateEntry($name, [IO.Compression.CompressionLevel]::Optimal)
      $entry.LastWriteTime = [DateTimeOffset]::new(2000,1,1,0,0,0,[TimeSpan]::Zero)
      $source = [IO.File]::OpenRead($file)
      try {
        $target = $entry.Open()
        try { $source.CopyTo($target) } finally { $target.Dispose() }
      } finally { $source.Dispose() }
    }
  } finally { $archive.Dispose() }
  $archive = [IO.Compression.ZipFile]::OpenRead($env:DESK_ZIP)
  try {
    if ($archive.Entries.Count -ne $names.Count) { throw 'Incorrect ZIP entry count' }
    foreach ($name in $names) {
      $entry = $archive.GetEntry($name)
      $file = [IO.FileInfo]::new([IO.Path]::Combine($env:DESK_STAGE, $name))
      if (!$entry -or $entry.Length -ne $file.Length) { throw ('Invalid ZIP entry ' + $name) }
    }
  } finally { $archive.Dispose() }
`;
execFileSync(path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
  ['-NoProfile', '-NonInteractive', '-Command', zip], {
    windowsHide: true, stdio: 'inherit',
    env: { ...process.env, DESK_STAGE: stage, DESK_ZIP: temporary, DESK_ENTRIES: JSON.stringify(entries) },
  });
if (fs.existsSync(archive)) checked(archive);
fs.renameSync(temporary, archive);
console.log('启动程序', path.join(stage, product, product + '.exe'));
console.log('发布压缩包', archive);
