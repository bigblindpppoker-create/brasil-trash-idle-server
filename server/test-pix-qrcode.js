// test-pix-qrcode.js — Pix: payload BR Code (EMV) + QR Code (item 12).
//   1. CRC16-CCITT: vetor conhecido "123456789" -> 0x29B1.
//   2. Payload: campos EMV na ordem certa, chave dentro do campo 26,
//      valor com 2 casas, txid, CRC no fim conferindo.
//   3. QR: gera SVG válido na menor versão que cabe; os padrões de
//      localização (finder) estão nos 3 cantos; determinístico.
//   4. API /api/rmt/buy com Pix ligado: devolve saleId + pix.payload +
//      pix.qrSvg, e NÃO expõe a chave Pix em texto visível.
// Rodar: node test-pix-qrcode.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const TEST_DB = path.join(os.tmpdir(), `pix-qrcode-test-${process.pid}.db`);
process.env.DB_PATH = TEST_DB;
process.env.DEV_LOGIN = '1';
process.env.NODE_ENV = 'development';
process.env.PIX_ENABLED = '1';
process.env.PIX_KEY = 'chave-teste-aleatoria-12345';
const pix = require('./pixPayload');
const qr = require('./qr');

// 1. CRC16-CCITT, vetor conhecido.
assert.strictEqual(pix.crc16Ccitt('123456789'), 0x29B1, 'CRC16("123456789") = 0x29B1');

// 2. Payload BR Code.
const payload = pix.buildPixPayload({ pixKey: 'chave-teste-aleatoria-12345', amount: 1, txid: 'BTIabc123' });
assert.ok(payload.startsWith('000201'), 'campo 00 = "01" (payload format)');
assert.ok(payload.includes('br.gov.bcb.pix'), 'campo 26 traz o GUI br.gov.bcb.pix');
assert.ok(payload.includes('chave-teste-aleatoria-12345'), 'a chave vai dentro do campo 26');
assert.ok(payload.includes('54041.00'), 'campo 54 = valor R$ 1,00 com 2 casas');
assert.ok(payload.includes('5802BR'), 'campo 58 = BR');
assert.ok(payload.includes('5917BRASIL TRASH IDLE'), 'campo 59 = nome do recebedor');
assert.ok(payload.includes('6009SAO PAULO'), 'campo 60 = cidade');
assert.ok(payload.includes('BTIabc123'), 'campo 62 traz o txid');
// CRC: os últimos 4 dígitos conferem com o CRC do resto do payload.
const body = payload.slice(0, -4);
const crcHex = payload.slice(-4);
assert.strictEqual(crcHex, pix.crc16Ccitt(body).toString(16).toUpperCase().padStart(4, '0'), 'CRC16 no fim confere');
// Payload curto o bastante para um QR legível (versão <= 10-M).
assert.ok(payload.length < 200, 'payload com ' + payload.length + ' caracteres');

// 3. QR Code: SVG válido, finder patterns nos 3 cantos, determinístico.
const made = qr.makeQrSvg(payload);
assert.ok(made.svg.startsWith('<svg'), 'SVG gerado');
assert.ok(made.svg.includes('</svg>'), 'SVG fechado');
assert.ok(made.moduleCount >= 21 && made.moduleCount <= 177, 'módulos entre 21 e 177');
assert.strictEqual(made.moduleCount % 4, 1, 'módulos = 17 + 4*versão');
// Extrai os módulos escuros do SVG e confere o finder do canto superior esquerdo (7x7).
const rects = [...made.svg.matchAll(/<rect x="(\d+)" y="(\d+)" width="4" height="4"\/>/g)].map(m => [Number(m[1]) / 4, Number(m[2]) / 4]);
const dark = new Set(rects.map(([x, y]) => x + ',' + y));
const M = 4; // margem
function isDark(x, y) { return dark.has((x + M) + ',' + (y + M)); }
for (let r = 0; r < 7; r++) {
  for (let c = 0; c < 7; c++) {
    const border = r === 0 || r === 6 || c === 0 || c === 6;
    const center = r >= 2 && r <= 4 && c >= 2 && c <= 4;
    assert.strictEqual(isDark(c, r), border || center, `finder topo-esquerdo (${c},${r})`);
  }
}
// Canto superior direito e inferior esquerdo também têm finder.
assert.strictEqual(isDark(made.moduleCount - 4, 3), true, 'finder topo-direito (centro)');
assert.strictEqual(isDark(3, made.moduleCount - 4), true, 'finder inferior-esquerdo (centro)');
// Determinístico: gerar de novo dá o mesmo SVG.
assert.strictEqual(qr.makeQrSvg(payload).svg, made.svg, 'QR determinístico');
console.log('Pix payload + QR: CRC16, EMV, finder patterns e versão OK (payload ' + payload.length + ' chars, ' + made.moduleCount + 'x' + made.moduleCount + ' módulos).');

// 4. API /api/rmt/buy com Pix ligado devolve o QR e não vaza a chave.
(async () => {
  const rmtPix = require('./rmtPix');
  const db = require('./db');
  assert.strictEqual(rmtPix.pixEnabled(), true, 'Pix ligado no teste');
  const server = require('./server');
  await new Promise(r => server.listen(0, r));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;
  const login = async (name) => {
    const r = await fetch(base + '/api/auth/dev-login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) });
    assert.strictEqual(r.status, 200);
    const cookie = (r.headers.getSetCookie ? r.headers.getSetCookie()[0] : r.headers.get('set-cookie') || '').split(';')[0];
    return { cookie };
  };
  const call = async (cookie, p, o) => {
    const r = await fetch(base + p, Object.assign({ headers: { Cookie: cookie, 'Content-Type': 'application/json' } }, o || {}));
    return { s: r.status, b: await r.json().catch(() => ({})) };
  };
  const seller = await login('Vendedor');
  const buyer = await login('Comprador');
  // Regra de anúncio do RMT (decisão do Lucas, 2026-12-08): o vendedor
  // precisa de máfia Nv. 35+ e equipe fechada com 5 — fundador Nv. 35
  // (601.800 XP) + 4 recrutas Nv. 10 = máfia 35.
  const sellerSave = { starterId: 'lucas', level: 35, xp: 0, gold: 0, tickets: 0, vip: false, hp: null, fighter: { id: 'lucas' }, map: { id: 'parque' }, equipped: [], inventory: [{ name: 'Cano de Ferro', bonus: 26 }], potions: {}, revives: {},
    recruits: [{ id: 'daniel', name: 'Daniel', level: 10 }, { id: 'paulao', name: 'Paulão', level: 10 }, { id: 'ana', name: 'Ana', level: 10 }, { id: 'roberto', name: 'Roberto', level: 10 }],
    charState: { lucas: { level: 35, xp: 0 }, daniel: { level: 10, xp: 0 }, paulao: { level: 10, xp: 0 }, ana: { level: 10, xp: 0 }, roberto: { level: 10, xp: 0 } },
    rmtListings: [], buffs: {}, activeBuffs: [], bags: 0, sinceDrop: 0 };
  let t = await call(seller.cookie, '/api/save', { method: 'POST', body: JSON.stringify({ save: sellerSave }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  // O comprador precisa ter save (é para onde vai a entrega).
  const buyerSave = Object.assign({}, sellerSave, { starterId: 'higor', fighter: { id: 'higor' }, inventory: [] });
  t = await call(buyer.cookie, '/api/save', { method: 'POST', body: JSON.stringify({ save: buyerSave }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  t = await call(seller.cookie, '/api/rmt/announce', { method: 'POST', body: JSON.stringify({ kind: 'item', name: 'Cano de Ferro', pricePix: 1, sellerPixKey: 'vendedor@pix' }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  const listingId = t.b.id;
  t = await call(buyer.cookie, '/api/rmt/buy', { method: 'POST', body: JSON.stringify({ listingId }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  assert.strictEqual(t.b.status, 'aguardando_pagamento');
  assert.strictEqual(t.b.price, 1);
  assert.ok(t.b.pix, 'buy devolve pix');
  assert.ok(typeof t.b.pix.payload === 'string' && t.b.pix.payload.includes('br.gov.bcb.pix'), 'pix.payload é o BR Code');
  assert.ok(typeof t.b.pix.qrSvg === 'string' && t.b.pix.qrSvg.startsWith('<svg'), 'pix.qrSvg é o QR');
  // A chave Pix NÃO aparece em texto visível fora do payload: o JSON
  // inteiro não pode conter a chave fora do campo 26 do payload.
  const raw = JSON.stringify(t.b);
  const keyOutsidePayload = raw.replace(t.b.pix.payload, '').includes('chave-teste-aleatoria-12345');
  assert.strictEqual(keyOutsidePayload, false, 'chave Pix não vaza fora do payload');
  console.log('API /api/rmt/buy: QR + copia-e-cola gerados, chave só dentro do payload.');
  server.close();
  try { fs.unlinkSync(TEST_DB); } catch {}
  console.log('TODOS OS TESTES DO PIX QR CODE PASSARAM.');
})().catch(e => { console.error('FALHA:', e); try { fs.unlinkSync(TEST_DB); } catch {} process.exit(1); });
