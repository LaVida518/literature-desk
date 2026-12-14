'use strict';

const { parentPort, workerData } = require('node:worker_threads');

// Only bytes for the selected local PDF are passed in. Do not fetch fonts, URLs or decoders.
async function extract() {
  const { getDocument } = await import('unpdf/pdfjs');
  const task = getDocument({
    data: new Uint8Array(workerData), disableFontFace: true, isEvalSupported: false,
    useWorkerFetch: false, useWasm: false, useSystemFonts: true, verbosity: 0,
  });
  const maxChars = 60000;
  try {
    const pdf = await task.promise;
    let text = '', pages = 0;
    for (let number = 1; number <= Math.min(pdf.numPages, 80); number++) {
      const page = await pdf.getPage(number);
      try {
        const { items } = await page.getTextContent();
        if (text) text += '\n\n';
        for (const item of items) {
          if (typeof item.str !== 'string') continue;
          text += item.str + (item.hasEOL ? '\n' : ' ');
          if (text.length > maxChars) break;
        }
        pages = number;
        if (text.length > maxChars) break;
      } finally { page.cleanup(); }
    }
    const truncated = pages < pdf.numPages || text.length > maxChars;
    return { text: text.slice(0, maxChars).trim(), pages, total: pdf.numPages, truncated };
  } finally { await task.destroy(); }
}

extract().then(data => parentPort.postMessage(data), error => {
  parentPort.postMessage({ error: error.name === 'PasswordException' ? 'PDF 已加密。' : '无法提取 PDF 正文。' });
});
