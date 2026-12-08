// test-rmt-pix.js — RMT via Pix com escrow (estrutura, sem pagamento real).
//   1. Taxa padrão 10%: venda R$ 100 -> taxa R$ 10, vendedor R$ 90.
//      R$ 99,90 -> taxa R$ 9,99, vendedor R$ 89,91 (fee + seller == price).
//   2. Transições de status só no caminho certo (não pula etapa).
//   3. API: comprar com Pix desligado -> 403 "Pix em construção", sem
//      criar venda. Painel de repasses: 403 p/ quem não é dono.
//   4. API com dono: cria venda direto no banco, marca pago -> entregue
//      -> fila de repasse -> repassado, e o painel lista o repasse.
// Rodar: node test-rmt-pix.js
'use strict';
const assert = require('assert');
// Banco ISOLADO por execução: as envs precisam estar definidas ANTES
// de carregar db.js/server.js, que leem DB_PATH no require. Antes, o
// teste usava o brasil-trash-idle.db compartilhado e o painel "done"
// acumulava as vendas das execuções anteriores (falhava a partir da
// 2ª execução com done.length > 1).
const fs = require('fs');
const os = require('os');
const path = require('path');
const TEST_DB = path.join(os.tmpdir(), `rmt-pix-test-${process.pid}.db`);
process.env.DB_PATH = TEST_DB;
process.env.DEV_LOGIN = '1';
process.env.NODE_ENV = 'development'; // M20: dev-login exige NODE_ENV fora de produção
const rmtPix = require('./rmtPix');
const db = require('./db');

// 1. Taxa 10% / vendedor 90%.
assert.strictEqual(rmtPix.feePercent(), 10);
assert.deepStrictEqual(rmtPix.splitSale(100), { price: 100, fee: 10, seller: 90 });
assert.deepStrictEqual(rmtPix.splitSale(99.9), { price: 99.9, fee: 9.99, seller: 89.91 });
assert.deepStrictEqual(rmtPix.splitSale(250), { price: 250, fee: 25, seller: 225 });
// 2. Transições.
assert.strictEqual(rmtPix.canTransition('aguardando_pagamento', 'pago'), true);
assert.strictEqual(rmtPix.canTransition('aguardando_pagamento', 'entregue'), false);
assert.strictEqual(rmtPix.canTransition('pago', 'entregue'), true);
assert.strictEqual(rmtPix.canTransition('pago', 'cancelado'), false, 'depois de pago não cancela (anti-golpe)');
assert.strictEqual(rmtPix.canTransition('aguardando_pagamento', 'cancelado'), true);
assert.strictEqual(rmtPix.canTransition('entregue', 'repasse_pendente'), true);
assert.strictEqual(rmtPix.canTransition('repasse_pendente', 'repassado'), true);
assert.strictEqual(rmtPix.canTransition('repassado', 'pago'), false);
assert.strictEqual(rmtPix.pixEnabled(), false); // sem PIX_ENABLED/PIX_KEY
console.log('rmtPix: taxa 10%, divisão 90/10 e transições OK.');

(async () => {
  process.env.DEV_LOGIN = '1';
  delete process.env.PIX_ENABLED;
  delete process.env.PIX_KEY;
  delete process.env.RMT_OWNER_USER_ID;
  const server = require('./server');
  await new Promise(r => server.listen(0, r));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;
  const login = async (name) => {
    const r = await fetch(base + '/api/auth/dev-login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) });
    assert.strictEqual(r.status, 200);
    const cookie = (r.headers.getSetCookie ? r.headers.getSetCookie()[0] : r.headers.get('set-cookie') || '').split(';')[0];
    const me = await (await fetch(base + '/api/save', { headers: { Cookie: cookie } })).json();
    return { cookie, user: me };
  };
  const call = async (cookie, p, o) => {
    const r = await fetch(base + p, Object.assign({ headers: { Cookie: cookie, 'Content-Type': 'application/json' } }, o || {}));
    return { s: r.status, b: await r.json().catch(() => ({})) };
  };
  const seller = await login('Vendedor');
  const buyer = await login('Comprador');
  // O vendedor precisa TER o item na mochila: o anúncio reserva o item
  // (tira do save dele) — anunciar sem ter o item é 400.
  // E precisa passar na regra de anúncio do RMT (decisão do Lucas,
  // 2026-12-08): máfia Nv. 35+ e equipe fechada com 5 — senão o teste
  // de preço bateria no bloqueio da máfia (403) antes de chegar no
  // preço. Fundador Nv. 35 (601.800 XP) + 4 recrutas Nv. 10 = máfia 35.
  const sellerSave = { starterId: 'lucas', level: 35, xp: 0, gold: 0, tickets: 0, vip: false, hp: null, fighter: { id: 'lucas' }, map: { id: 'parque' }, equipped: [], inventory: [{ name: 'Cano de Ferro', bonus: 26 }], potions: {}, revives: {},
    recruits: [{ id: 'daniel', name: 'Daniel', level: 10 }, { id: 'paulao', name: 'Paulão', level: 10 }, { id: 'ana', name: 'Ana', level: 10 }, { id: 'roberto', name: 'Roberto', level: 10 }],
    charState: { lucas: { level: 35, xp: 0 }, daniel: { level: 10, xp: 0 }, paulao: { level: 10, xp: 0 }, ana: { level: 10, xp: 0 }, roberto: { level: 10, xp: 0 } },
    rmtListings: [], buffs: {}, activeBuffs: [], bags: 0, sinceDrop: 0 };
  let t = await call(seller.cookie, '/api/save', { method: 'POST', body: JSON.stringify({ save: sellerSave }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  t = await call(seller.cookie, '/api/rmt/announce', { method: 'POST', body: JSON.stringify({ kind: 'item', name: 'Cano de Ferro', pricePix: 'abc', sellerPixKey: 'vendedor@pix' }) });
  assert.strictEqual(t.s, 400, 'preço NaN ("abc") é barrado: ' + JSON.stringify(t));
  t = await call(seller.cookie, '/api/rmt/announce', { method: 'POST', body: JSON.stringify({ kind: 'item', name: 'Cano de Ferro', pricePix: 6000, sellerPixKey: 'vendedor@pix' }) });
  assert.strictEqual(t.s, 400, 'preço acima do teto (R$ 5.000) é barrado: ' + JSON.stringify(t));
  // Anúncio com chave Pix do vendedor guardada (só o dono vê depois).
  t = await call(seller.cookie, '/api/rmt/announce', { method: 'POST', body: JSON.stringify({ kind: 'item', name: 'Cano de Ferro', pricePix: 100, sellerPixKey: 'vendedor@pix' }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  const listingId = t.b.id;
  const listing = await db.getListingById(listingId);
  assert.strictEqual(listing.seller_pix_key, 'vendedor@pix');
  // Reserva: o item saiu da mochila do vendedor ao anunciar.
  const sellerAfterAnnounce = await db.getSave(await db.userIdForToken(seller.cookie.split('=')[1]));
  assert.deepStrictEqual(sellerAfterAnnounce.inventory, [], 'item reservado sai da mochila ao anunciar');
  // Anúncio duplicado do mesmo item é barrado (o item nem está mais na mochila).
  t = await call(seller.cookie, '/api/rmt/announce', { method: 'POST', body: JSON.stringify({ kind: 'item', name: 'Cano de Ferro', pricePix: 100 , sellerPixKey: 'vendedor@pix'}) });
  assert.strictEqual(t.s, 400, JSON.stringify(t));
  // 3. Comprar com Pix desligado: bloqueado, sem venda criada.
  t = await call(buyer.cookie, '/api/rmt/buy', { method: 'POST', body: JSON.stringify({ listingId }) });
  assert.strictEqual(t.s, 403);
  assert.strictEqual(t.b.pixEnabled, false);
  // Painel de repasses sem dono configurado: 403.
  t = await call(seller.cookie, '/api/rmt/payouts');
  assert.strictEqual(t.s, 403);
  // 4. Dono marca os passos (venda criada direto no banco p/ o teste,
  //    já que a compra real está desligada — com os ids reais, para a
  //    entrega transferir o item reservado para o save do comprador).
  const split = rmtPix.splitSale(100);
  const sellerId = await db.userIdForToken(seller.cookie.split('=')[1]);
  const buyerId = await db.userIdForToken(buyer.cookie.split('=')[1]);
  // O comprador precisa de um save para receber a entrega.
  const buyerSave = { starterId: 'higor', level: 2, xp: 0, gold: 0, tickets: 0, vip: false, hp: null, fighter: { id: 'higor' }, map: { id: 'parque' }, equipped: [], inventory: [], potions: {}, revives: {}, recruits: [], charState: {}, rmtListings: [], buffs: {}, activeBuffs: [], bags: 0, sinceDrop: 0 };
  t = await call(buyer.cookie, '/api/save', { method: 'POST', body: JSON.stringify({ save: buyerSave }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  const saleId = await db.createSale({
    listingId, sellerId, buyerId,
    kind: 'item', name: 'Cano de Ferro', pricePix: split.price,
    feePercent: 10, feeAmount: split.fee, sellerAmount: split.seller,
    sellerPixKey: 'vendedor@pix',
  });
  // Quem não é dono não marca nada.
  t = await call(buyer.cookie, `/api/rmt/sale/${saleId}/mark-paid`, { method: 'POST', body: '{}' });
  assert.strictEqual(t.s, 403);
  // Dono = o usuário comprador do teste (id lido do save dele via sessão:
  // usa o token da sessão para descobrir o id no banco).
  const ownerId = await db.userIdForToken(buyer.cookie.split('=')[1]);
  process.env.RMT_OWNER_USER_ID = ownerId;
  // Não pula etapa: entregue antes de pago -> 400.
  t = await call(buyer.cookie, `/api/rmt/sale/${saleId}/mark-delivered`, { method: 'POST', body: '{}' });
  assert.strictEqual(t.s, 400);
  // Marcar como pago exige evidência: valor exato + ref do comprovante.
  t = await call(buyer.cookie, `/api/rmt/sale/${saleId}/mark-paid`, { method: 'POST', body: '{}' });
  assert.strictEqual(t.s, 400, 'marcar como pago sem evidência é barrado: ' + JSON.stringify(t));
  t = await call(buyer.cookie, `/api/rmt/sale/${saleId}/mark-paid`, { method: 'POST', body: JSON.stringify({ paidAmount: 99, paymentRef: 'E2E-TESTE-1234' }) });
  assert.strictEqual(t.s, 400, 'valor diferente do preço é barrado: ' + JSON.stringify(t));
  t = await call(buyer.cookie, `/api/rmt/sale/${saleId}/mark-paid`, { method: 'POST', body: JSON.stringify({ paidAmount: 100, paymentRef: 'E2E-TESTE-1234' }) });
  assert.strictEqual(t.s, 200); assert.strictEqual(t.b.status, 'pago');
  t = await call(buyer.cookie, `/api/rmt/sale/${saleId}/mark-delivered`, { method: 'POST', body: '{}' });
  assert.strictEqual(t.s, 200); assert.strictEqual(t.b.status, 'entregue');
  // Entrega real: o item reservado no anúncio foi para a mochila do comprador.
  const buyerAfterDelivery = await db.getSave(buyerId);
  assert.deepStrictEqual(buyerAfterDelivery.inventory, [{ name: 'Cano de Ferro', bonus: 26 }], 'entrega transfere o item ao comprador');
  const sellerAfterDelivery = await db.getSave(sellerId);
  assert.deepStrictEqual(sellerAfterDelivery.inventory, [], 'vendedor continua sem o item após a entrega');
  assert.strictEqual((await db.getListingById(listingId)).status, 'sold', 'anúncio marcado como vendido');
  t = await call(buyer.cookie, `/api/rmt/sale/${saleId}/queue-payout`, { method: 'POST', body: '{}' });
  assert.strictEqual(t.s, 200); assert.strictEqual(t.b.status, 'repasse_pendente');
  // Painel do dono mostra o repasse pendente: R$ 90 p/ vendedor@pix.
  t = await call(buyer.cookie, '/api/rmt/payouts');
  assert.strictEqual(t.s, 200);
  assert.strictEqual(t.b.pending.length, 1);
  assert.strictEqual(t.b.pending[0].seller_amount, 90);
  assert.strictEqual(t.b.pending[0].seller_pix_key, 'vendedor@pix');
  t = await call(buyer.cookie, `/api/rmt/sale/${saleId}/mark-payout`, { method: 'POST', body: JSON.stringify({ payoutNote: 'Pix feito no app do banco' }) });
  assert.strictEqual(t.s, 400, 'marcar repasse sem evidência é barrado: ' + JSON.stringify(t));
  t = await call(buyer.cookie, `/api/rmt/sale/${saleId}/mark-payout`, { method: 'POST', body: JSON.stringify({ payoutNote: 'Pix feito no app do banco', payoutAmount: 90, payoutPixKey: 'vendedor@pix', payoutRef: 'REPASSE-TESTE-1' }) });
  assert.strictEqual(t.s, 200); assert.strictEqual(t.b.status, 'repassado');
  t = await call(buyer.cookie, '/api/rmt/payouts');
  assert.strictEqual(t.b.pending.length, 0);
  assert.strictEqual(t.b.done.length, 1);
  assert.strictEqual(t.b.done[0].payout_note, 'Pix feito no app do banco');
  console.log('API RMT Pix: compra bloqueada sem Pix, painel do dono e fluxo de repasse OK.');
  server.close();
  try { fs.unlinkSync(TEST_DB); } catch {}
  console.log('TODOS OS TESTES DO RMT PIX PASSARAM.');
})().catch(e => { console.error('FALHA:', e); try { fs.unlinkSync(TEST_DB); } catch {} process.exit(1); });
