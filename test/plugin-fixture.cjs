'use strict';

const http = require('node:http');
const { once } = require('node:events');

// A synthetic PDF with an actual text layer and a valid cross-reference table.
function pdfFixture({ pages = 1, line = 'Synthetic study with twelve observations.' } = {}) {
  const commands = line ? 'BT /F1 14 Tf 50 700 Td (' + line + ') Tj ET' : '';
  const kids = Array.from({ length: pages }, (_, i) => (5 + i) + ' 0 R');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [ ' + kids.join(' ') + ' ] /Count ' + pages + ' >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + commands.length + ' >>\nstream\n' + commands + '\nendstream',
    ...kids.map(() => '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents 4 0 R >>'),
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [];
  for (const [i, body] of objects.entries()) {
    offsets.push(String(pdf.length).padStart(10, '0') + ' 00000 n \n');
    pdf += (i + 1) + ' 0 obj\n' + body + '\nendobj\n';
  }
  const xref = pdf.length;
  const count = objects.length + 1;
  pdf += 'xref\n0 ' + count + '\n0000000000 65535 f \n' + offsets.join('');
  pdf += 'trailer\n<< /Size ' + count + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
  return Buffer.from(pdf, 'ascii');
}

async function startMockAI() {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    calls.push({ method: req.method, url: req.url, auth: req.headers.authorization, body });
    res.setHeader('content-type', 'application/json');
    if (body.model === 'redirect') {
      res.writeHead(307, { location: '/other' });
      return res.end();
    }
    if (body.model === 'denied') {
      res.writeHead(401);
      return res.end(String(req.headers.authorization));
    }
    if (body.model === 'wait') return;
    if (body.model === 'large') return res.end('x'.repeat(1024 * 1024 + 8));
    if (body.model === 'invalid') return res.end('unexpected');
    const content = body.model === 'echo' ? req.headers.authorization : '模拟结果 <b>仅供测试</b>';
    res.end(JSON.stringify({ choices: [{ message: { content } }] }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    calls, url: 'http://127.0.0.1:' + server.address().port + '/v1',
    close: () => { server.close(); server.closeAllConnections(); },
  };
}

module.exports = { pdfFixture, startMockAI };
