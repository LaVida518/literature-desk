// Runtime allowlist for the JS interpreter and the text-only PDF reader.
// No optional native modules, install scripts, test files or source maps.
export const pluginRuntime = {
  'quickjs-emscripten-core': { exports: { '.': './dist/index.js' } },
  '@jitl/quickjs-ffi-types': { exports: { '.': './dist/index.js' } },
  '@jitl/quickjs-wasmfile-release-sync': {
    exports: { '.': './dist/index.js', './emscripten-module': './dist/emscripten-module.mjs' },
    extra: ['dist/emscripten-module.wasm'],
  },
  unpdf: {
    exports: { './pdfjs': './dist/pdfjs.mjs' },
    extra: ['BROTLI', 'JBIG2', 'OPENJPEG', 'PDFJS', 'PDFJS_JBIG2', 'PDFJS_OPENJPEG', 'PDFJS_QCMS', 'QCMS']
      .map(name => 'dist/licenses/LICENSE_' + name),
  },
};

export function copyPluginRuntime({ dependency, copy, jsonFile, modules, lock }) {
  for (const [name, { exports, extra = [] }] of Object.entries(pluginRuntime)) {
    const base = dependency(name);
    const prefix = modules + name + '/';
    jsonFile(prefix + 'package.json', {
      name, version: lock.packages['node_modules/' + name].version, type: 'commonjs', exports,
    });
    for (const file of ['LICENSE', ...Object.values(exports).map(item => item.slice(2)), ...extra]) {
      copy(base, file, prefix + file);
    }
  }
}
