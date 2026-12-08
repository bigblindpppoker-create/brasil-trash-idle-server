// test-rmt-seller-pix-key.js — Chave Pix do vendedor no RMT.
//   Caso real do Lucas (2026-12-08): ele repassou R$ 1,00 para a
//   namorada só porque já sabia a chave Pix dela. Entre 2 jogadores
//   desconhecidos, o dono não tinha como saber a chave Pix do vendedor
//   para fazer o repasse de 90% — o painel do dono já tinha código para
//   mostrar sale.seller_pix_key, mas nenhum anúncio pedia nem salvava
//   a chave: a interface passava "" em todos os caminhos.
//   1. Servidor: anunciar SEM chave Pix é 400 e NÃO reserva o item.
//   2. Servidor: anunciar COM chave guarda a chave no anúncio/venda.
//   3. Fluxo completo de ITEM (Cano de Ferro, R$ 100,00): anunciar ->
//      comprar (QR Pix) -> pago -> entregue -> fila de repasse, e o
//      painel do dono (/api/rmt/sales e /api/rmt/payouts) mostra a
//      chave Pix do vendedor junto com o repasse de R$ 90,00.
//   4. Front: campo "Sua chave Pix" na aba Anunciar do RMT e na
//      Bolsa, e a chave é enviada no BTI.announce (não "").
// Rodar: node test-rmt-seller-pix-key.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const TEST_DB = path.join(os.tmpdir(), `rmt-seller-pix-key-test-${process.pid}.db`);
process.env.DB_PATH = TEST_DB;
process.env.DEV_LOGIN = '1';
process.env.NODE_ENV = 'development';
process.env.PIX_ENABLED = '1';
process.env.PIX_KEY = 'chave-teste-aleatoria-12345';
delete process.env.RMT_OWNER_USER_ID;

(async () => {
  const server = require('./server');
  const db = require('./db');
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
  const baseSave = (starterId) => ({
    starterId, level: 2, xp: 0, gold: 0, tickets: 0, vip: false, hp: null,
    fighter: { id: starterId }, map: { id: 'parque' }, equipped: [],
    inventory: [{ name: 'Cano de Ferro', bonus: 26 }],
    potions: {}, revives: {}, recruits: [], charState: {}, rmtListings: [],
    buffs: {}, activeBuffs: [], bags: 0, sinceDrop: 0,
  });

  const seller = await login('Vendedor');
  const buyer = await login('Comprador');
  const sellerId = await db.userIdForToken(seller.cookie.split('=')[1]);
  const buyerId = await db.userIdForToken(buyer.cookie.split('=')[1]);
  // Regra de anúncio do RMT (decisão do Lucas, 2026-12-08): o vendedor
  // precisa de máfia Nv. 35+ e equipe fechada com 5 — fundador Nv. 35
  // (601.800 XP) + 4 recrutas Nv. 10 = máfia 35. O comprador não anuncia.
  const sellerFull = baseSave('lucas');
  sellerFull.level = 35;
  sellerFull.recruits = [
    { id: 'daniel', name: 'Daniel', level: 10 },
    { id: 'paulao', name: 'Paulão', level: 10 },
    { id: 'ana', name: 'Ana', level: 10 },
    { id: 'roberto', name: 'Roberto', level: 10 },
  ];
  sellerFull.charState = { lucas: { level: 35, xp: 0 }, daniel: { level: 10, xp: 0 }, paulao: { level: 10, xp: 0 }, ana: { level: 10, xp: 0 }, roberto: { level: 10, xp: 0 } };
  let t = await call(seller.cookie, '/api/save', { method: 'POST', body: JSON.stringify({ save: sellerFull }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  t = await call(buyer.cookie, '/api/save', { method: 'POST', body: JSON.stringify({ save: baseSave('higor') }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));

  // 1. Sem chave Pix: 400 — e o item NÃO é reservado (continua na mochila).
  t = await call(seller.cookie, '/api/rmt/announce', { method: 'POST', body: JSON.stringify({ kind: 'item', name: 'Cano de Ferro', pricePix: 100 }) });
  assert.strictEqual(t.s, 400, 'anúncio sem chave Pix é barrado: ' + JSON.stringify(t));
  assert.ok(String(t.b.error || '').includes('chave Pix'), 'erro fala da chave Pix: ' + JSON.stringify(t.b));
  assert.strictEqual((await db.getSave(sellerId)).inventory.length, 1, 'anúncio recusado não reserva o item');
  t = await call(seller.cookie, '/api/rmt/announce', { method: 'POST', body: JSON.stringify({ kind: 'item', name: 'Cano de Ferro', pricePix: 100, sellerPixKey: '   ' }) });
  assert.strictEqual(t.s, 400, 'chave só com espaços é barrada');
  t = await call(seller.cookie, '/api/rmt/announce', { method: 'POST', body: JSON.stringify({ kind: 'item', name: 'Cano de Ferro', pricePix: 100, sellerPixKey: 'abc' }) });
  assert.strictEqual(t.s, 400, 'chave curta demais é barrada');

  // 2. Com chave: anuncia, guarda a chave no anúncio e reserva o item.
  t = await call(seller.cookie, '/api/rmt/announce', { method: 'POST', body: JSON.stringify({ kind: 'item', name: 'Cano de Ferro', pricePix: 100, sellerPixKey: 'vendedor@pix' }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  const listingId = t.b.id;
  assert.strictEqual((await db.getListingById(listingId)).seller_pix_key, 'vendedor@pix');
  assert.deepStrictEqual((await db.getSave(sellerId)).inventory, [], 'item reservado sai da mochila ao anunciar');

  // 3. Fluxo completo: comprar -> pago -> entregue -> fila de repasse.
  //    Em cada passo, o painel do dono mostra a chave junto ao repasse.
  process.env.RMT_OWNER_USER_ID = sellerId;
  t = await call(buyer.cookie, '/api/rmt/buy', { method: 'POST', body: JSON.stringify({ listingId }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  assert.ok(t.b.pix && t.b.pix.qrSvg, 'compra gera o QR do Pix');
  const saleId = t.b.saleId;
  t = await call(seller.cookie, '/api/rmt/sales');
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  assert.strictEqual(t.b.sales.length, 1);
  assert.strictEqual(t.b.sales[0].seller_pix_key, 'vendedor@pix', 'painel do dono mostra a chave Pix do vendedor');
  assert.strictEqual(t.b.sales[0].seller_amount, 90, 'repasse é 90% de R$ 100,00');
  t = await call(seller.cookie, `/api/rmt/sale/${saleId}/mark-paid`, { method: 'POST', body: JSON.stringify({ paidAmount: 100, paymentRef: 'E2E-TESTE-2' }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  t = await call(seller.cookie, `/api/rmt/sale/${saleId}/mark-delivered`, { method: 'POST', body: '{}' });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  assert.strictEqual((await db.getSave(buyerId)).inventory.length, 1, 'entrega transfere o item ao comprador');
  t = await call(seller.cookie, `/api/rmt/sale/${saleId}/queue-payout`, { method: 'POST', body: '{}' });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  // Na fila de repasse, o painel antigo também mostra chave + valor.
  t = await call(seller.cookie, '/api/rmt/payouts');
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  assert.strictEqual(t.b.pending.length, 1);
  assert.strictEqual(t.b.pending[0].seller_pix_key, 'vendedor@pix', 'painel de repasses mostra a chave Pix do vendedor');
  assert.strictEqual(t.b.pending[0].seller_amount, 90, 'painel de repasses mostra o valor do repasse (90%)');
  t = await call(seller.cookie, `/api/rmt/sale/${saleId}/mark-payout`, { method: 'POST', body: JSON.stringify({ payoutAmount: 90, payoutPixKey: 'vendedor@pix', payoutRef: 'REPASSE-TESTE-2' }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  assert.strictEqual(t.b.status, 'repassado');

  // 4. Front: campo da chave Pix nos dois caminhos de anúncio.
  const html = fs.readFileSync(path.join(__dirname, '..', 'game', 'index.html'), 'utf8');
  assert.ok(html.includes('rmt-pixkey-input'), 'campo da chave Pix no front');
  assert.ok(html.includes('Sua chave Pix'), 'rótulo/placeholder da chave Pix');
  assert.ok(html.includes('rmtPixKeyInput'), 'helper que cria o campo da chave Pix');
  assert.ok(html.includes('rmtPixKeyValid'), 'validação da chave Pix no front');
  assert.ok(html.includes('announce("item", it.name, null, price, pixKey)'), 'anúncio de item envia a chave Pix (não "")');
  assert.ok(html.includes('announce("member", entry.name, recruitId, price, pixKey)'), 'anúncio de membro envia a chave Pix (não "")');
  assert.ok(!html.includes('announce("item", it.name, null, price, "")'), 'nenhum anúncio de item passa chave vazia');
  assert.ok(!html.includes('announce("member", entry.name, recruitId, price, "")'), 'nenhum anúncio de membro passa chave vazia');
  // A chave só aparece no painel do dono, nunca na lista pública de anúncios.
  assert.ok(html.includes("Chave Pix do vendedor:"), 'painel do dono mostra a chave Pix do vendedor');
  assert.ok(html.includes('Copiar chave Pix'), 'botão de copiar a chave Pix no painel do dono');

  console.log('Chave Pix do vendedor no RMT: anunciar exige a chave, fluxo completo e painel do dono OK.');
  server.close();
  try { fs.unlinkSync(TEST_DB); } catch {}
  console.log('TODOS OS TESTES DA CHAVE PIX DO VENDEDOR PASSARAM.');
})().catch(e => { console.error('FALHA:', e); try { fs.unlinkSync(TEST_DB); } catch {} process.exit(1); });
