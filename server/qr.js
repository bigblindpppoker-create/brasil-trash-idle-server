// qr.js — gera QR Code como SVG (string), sem dependência externa.
// O motor é o `qrcode-generator` do Kazuhiko Arase (MIT), vendido em
// ./qrcodegen-vendor.js (arquivo original, sem edição) — ele já tem as
// tabelas de capacidade/Reed-Solomon e a escolha de máscara testadas.
// Aqui só escolhemos a versão mínima e desenhamos o SVG.
'use strict';
const qrcodegen = require('./qrcodegen-vendor');

// Gera o QR de `text` (byte mode, nível M — 15% de correção, o padrão
// dos pagamentos Pix) na menor versão que cabe (1..40). Retorna
// { svg, version, moduleCount }.
function makeQrSvg(text, opts) {
  const o = opts || {};
  const cell = o.cell || 4; // px por módulo
  const margin = (o.margin == null ? 4 : o.margin); // módulos de margem (quiet zone)
  if (typeof text !== 'string' || text.length === 0) throw new Error('texto vazio');
  let qr = null;
  let lastErr = null;
  for (let v = 1; v <= 40; v++) {
    try {
      const q = qrcodegen(v, 'M');
      q.addData(text);
      q.make();
      qr = q;
      break;
    } catch (e) { lastErr = e; }
  }
  if (!qr) throw lastErr || new Error('texto não cabe no QR (máx. versão 40)');
  const n = qr.getModuleCount();
  const size = (n + margin * 2) * cell;
  let rects = '';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (qr.isDark(r, c)) rects += `<rect x="${(c + margin) * cell}" y="${(r + margin) * cell}" width="${cell}" height="${cell}"/>`;
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" shape-rendering="crispEdges" role="img" aria-label="QR Code do Pix"><rect width="${size}" height="${size}" fill="#ffffff"/><g fill="#000000">${rects}</g></svg>`;
  return { svg, version: qr.getTypeNumber ? qr.getTypeNumber() : null, moduleCount: n };
}

module.exports = { makeQrSvg };
