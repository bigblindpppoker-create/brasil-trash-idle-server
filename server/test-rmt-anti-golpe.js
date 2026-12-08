// test-rmt-anti-golpe.js — RMT/Pix protegido contra golpes.
// Cada golpe da lista do Lucas é TENTADO e tem que ser BARRADO:
//   1. compra sem verificação de pagamento (marcar pago sem evidência)
//   2. condição de corrida na reserva (2 comprando o mesmo anúncio)
//   3. venda duplicada (2 anúncios / 2 vendas do mesmo item)
//   4. entrega sem pagamento (entregar antes de pago)
//   5. cancelamento após pagamento (cancelar venda paga)
//   6. vendedor trocando a chave Pix (repasse para outra chave)
//   7. comprador alegando que pagou sem pagar (não-dono marcando pago)
//   8. dono marcando pago sem conferir (valor errado / sem comprovante)
//   9. repasse errado (valor diferente dos 90% congelados)
//   10. preço alterado depois do anúncio (pago com preço diferente)
//   11. anúncio de item que o vendedor não tem mais (save velho
//       ressuscitando item/membro reservado)
//   12. reserva travada para sempre (comprador reserva e nunca paga)
//   13. trava de reserva em massa (muitas compras aguardando)
// Regras do jogo NÃO mudam aqui: taxa 10%, repasse 90%, confirmação
// manual do Pix — só o processo é protegido.
// Rodar: node test-rmt-anti-golpe.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const TEST_DB = path.join(os.tmpdir(), `rmt-anti-golpe-test-${process.pid}.db`);
process.env.DB_PATH = TEST_DB;
process.env.DEV_LOGIN = '1';
process.env.NODE_ENV = 'development';
process.env.PIX_ENABLED = '1';
process.env.PIX_KEY = 'chave-teste-aleatoria-12345';
delete process.env.RMT_OWNER_USER_ID;

(async () => {
  const rmtPix = require('./rmtPix');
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
    fighter: { id: starterId }, map: { id: 'parque' }, equipped: [], inventory: [],
    potions: {}, revives: {}, recruits: [], charState: {}, rmtListings: [],
    buffs: {}, activeBuffs: [], bags: 0, sinceDrop: 0,
  });
  const saveAs = async (cookie, save) => {
    const t = await call(cookie, '/api/save', { method: 'POST', body: JSON.stringify({ save }) });
    assert.strictEqual(t.s, 200, JSON.stringify(t));
  };
  const paidBody = (amount, ref) => JSON.stringify({ paidAmount: amount, paymentRef: ref || 'E2E-TESTE-ANTI-GOLPE' });
  const payoutBody = (amount, key, ref) => JSON.stringify({ payoutAmount: amount, payoutPixKey: key, payoutRef: ref || 'REPASSE-TESTE-ANTI-GOLPE' });
  // Regra de anúncio do RMT (decisão do Lucas, 2026-12-08): para
  // anunciar precisa de máfia Nv. 35+ e equipe fechada com 5.
  // Fundador Nv. 35 (601.800 XP) + 4 recrutas Nv. 10 = máfia 35.
  // Membro ainda precisa de 6 no total — o 6º (Juca) vai na bolsa.
  // Mantém os recrutas/itens que o save já tinha (só completa a equipe).
  const fullTeam = (s) => {
    s.level = 35; s.xp = 0;
    if (!s.charState) s.charState = {};
    s.charState.lucas = Object.assign({}, s.charState.lucas, { level: 35, xp: 0 });
    const names = { daniel: 'Daniel', paulao: 'Paulão', ana: 'Ana', roberto: 'Roberto' };
    ['daniel', 'paulao', 'ana', 'roberto'].forEach(id => {
      if (!(s.recruits || []).some(r => r && r.id === id)) {
        s.recruits = s.recruits || [];
        s.recruits.push({ id, name: names[id], level: 10 });
      }
      if (!s.charState[id]) s.charState[id] = { level: 10, xp: 0 };
    });
    if (!(s.reserve || []).some(r => r && r.id === 'juca')) {
      s.reserve = s.reserve || [];
      s.reserve.push({ id: 'juca', name: 'Juca', level: 10 });
    }
    if (!s.charState.juca) s.charState.juca = { level: 10, xp: 0 };
    return s;
  };

  const seller = await login('Vendedor');
  const buyer = await login('Comprador');
  const buyer2 = await login('Comprador2');
  const sellerId = await db.userIdForToken(seller.cookie.split('=')[1]);
  const buyerId = await db.userIdForToken(buyer.cookie.split('=')[1]);
  const buyer2Id = await db.userIdForToken(buyer2.cookie.split('=')[1]);
  process.env.RMT_OWNER_USER_ID = sellerId; // dono = vendedor (Lucas)

  // ---- 0. Reserva padrão é 10 min (decisão do Lucas, 2026-12-08) ----
  delete process.env.RMT_RESERVATION_MS;
  assert.strictEqual(rmtPix.reservationMs(), 10 * 60 * 1000, 'reserva padrão: 10 minutos');
  const now = Date.now();
  assert.strictEqual(rmtPix.isReservationExpired({ status: 'aguardando_pagamento', created_at: now - 9 * 60 * 1000 }, now), false, 'com 9 min ainda não expirou');
  assert.strictEqual(rmtPix.isReservationExpired({ status: 'aguardando_pagamento', created_at: now - 11 * 60 * 1000 }, now), true, 'com 11 min já expirou');
  assert.strictEqual(rmtPix.isReservationExpired({ status: 'pago', created_at: now - 60 * 60 * 1000 }, now), false, 'venda paga não expira');

  // ---- 1/2/3. Corrida na reserva + venda duplicada ----
  const sellerSave = fullTeam(baseSave('lucas'));
  sellerSave.inventory = [{ name: 'Cano de Ferro', bonus: 26 }];
  await saveAs(seller.cookie, sellerSave);
  // 3. Dois anúncios do MESMO item ao mesmo tempo: só um passa.
  const [a1, a2] = await Promise.all([
    call(seller.cookie, '/api/rmt/announce', { method: 'POST', body: JSON.stringify({ kind: 'item', name: 'Cano de Ferro', pricePix: 100, sellerPixKey: 'vendedor@pix' }) }),
    call(seller.cookie, '/api/rmt/announce', { method: 'POST', body: JSON.stringify({ kind: 'item', name: 'Cano de Ferro', pricePix: 100, sellerPixKey: 'vendedor@pix' }) }),
  ]);
  const okAnnounces = [a1, a2].filter(t => t.s === 200);
  const badAnnounces = [a1, a2].filter(t => t.s === 400);
  assert.strictEqual(okAnnounces.length, 1, 'só um anúncio do mesmo item passa: ' + JSON.stringify([a1, a2]));
  assert.strictEqual(badAnnounces.length, 1, 'o segundo anúncio é barrado');
  const listingId = okAnnounces[0].b.id;
  assert.strictEqual((await db.listUserListings(sellerId)).length, 1, 'só um anúncio existe');
  // 2. Dois compradores no MESMO anúncio ao mesmo tempo: só um compra.
  await saveAs(buyer.cookie, baseSave('higor'));
  await saveAs(buyer2.cookie, baseSave('larissa'));
  const [b1, b2] = await Promise.all([
    call(buyer.cookie, '/api/rmt/buy', { method: 'POST', body: JSON.stringify({ listingId }) }),
    call(buyer2.cookie, '/api/rmt/buy', { method: 'POST', body: JSON.stringify({ listingId }) }),
  ]);
  const okBuys = [b1, b2].filter(t => t.s === 200);
  const badBuys = [b1, b2].filter(t => t.s === 409);
  assert.strictEqual(okBuys.length, 1, 'só uma compra passa na corrida: ' + JSON.stringify([b1, b2]));
  assert.strictEqual(badBuys.length, 1, 'a segunda compra leva 409 (reservado)');
  const winner = b1.s === 200 ? buyer : buyer2;
  const saleId = okBuys[0].b.saleId;
  assert.strictEqual((await db.getActiveSaleForListing(listingId)).id, saleId, 'só uma venda ativa no anúncio');
  assert.strictEqual((await db.getListingById(listingId)).status, 'reserved');
  // Preço congelado na venda: igual ao anúncio, taxa 10% / repasse 90%.
  const sale = await db.getSale(saleId);
  assert.strictEqual(sale.price_pix, 100);
  assert.strictEqual(sale.fee_amount, 10);
  assert.strictEqual(sale.seller_amount, 90);
  assert.strictEqual(sale.seller_pix_key, 'vendedor@pix', 'chave Pix congelada na venda');

  // ---- 4. Entrega sem pagamento ----
  let t = await call(seller.cookie, `/api/rmt/sale/${saleId}/mark-delivered`, { method: 'POST', body: '{}' });
  assert.strictEqual(t.s, 400, 'entregar antes de pago é barrado: ' + JSON.stringify(t));

  // ---- 7/8/1. Comprador alegando que pagou / dono sem conferir ----
  t = await call(winner.cookie, `/api/rmt/sale/${saleId}/mark-paid`, { method: 'POST', body: paidBody(100) });
  assert.strictEqual(t.s, 403, 'comprador não marca pago (só o dono): ' + JSON.stringify(t));
  t = await call(seller.cookie, `/api/rmt/sale/${saleId}/mark-paid`, { method: 'POST', body: '{}' });
  assert.strictEqual(t.s, 400, 'marcar pago sem evidência é barrado');
  t = await call(seller.cookie, `/api/rmt/sale/${saleId}/mark-paid`, { method: 'POST', body: paidBody(100, 'abc') });
  assert.strictEqual(t.s, 400, 'comprovante curto demais é barrado');
  t = await call(seller.cookie, `/api/rmt/sale/${saleId}/mark-paid`, { method: 'POST', body: paidBody(99.99) });
  assert.strictEqual(t.s, 400, '10. preço alterado: valor diferente do preço congelado é barrado');
  assert.strictEqual((await db.getSale(saleId)).status, 'aguardando_pagamento', 'venda continua aguardando após as tentativas');
  t = await call(seller.cookie, `/api/rmt/sale/${saleId}/mark-paid`, { method: 'POST', body: paidBody(100, 'E2E-100-REAL') });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  assert.strictEqual((await db.getSale(saleId)).paid_amount, 100, 'valor conferido fica gravado na venda');
  assert.strictEqual((await db.getSale(saleId)).payment_ref, 'E2E-100-REAL', 'comprovante fica gravado na venda');

  // ---- 5. Cancelamento após pagamento ----
  assert.strictEqual(rmtPix.canTransition('pago', 'cancelado'), false);
  t = await call(seller.cookie, `/api/rmt/sale/${saleId}/cancel`, { method: 'POST', body: '{}' });
  assert.strictEqual(t.s, 400, 'cancelar venda paga é barrado: ' + JSON.stringify(t));
  assert.strictEqual((await db.getSave(sellerId)).inventory.length, 0, 'item NÃO volta ao vendedor após pago');
  assert.strictEqual((await db.getSale(saleId)).status, 'pago');
  // Cancelar pela parte depois de pago também é barrado.
  t = await call(winner.cookie, `/api/rmt/sale/${saleId}/cancel-request`, { method: 'POST', body: '{}' });
  assert.strictEqual(t.s, 400, 'comprador não cancela venda paga: ' + JSON.stringify(t));

  // ---- 4b. Entrega agora funciona (pago -> entregue) ----
  t = await call(seller.cookie, `/api/rmt/sale/${saleId}/mark-delivered`, { method: 'POST', body: '{}' });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  assert.strictEqual((await db.getSave(buyerId)).inventory.length + (await db.getSave(buyer2Id)).inventory.length, 1, 'item entregue a exatamente um comprador');

  // ---- 6/9. Repasse errado / chave trocada ----
  t = await call(seller.cookie, `/api/rmt/sale/${saleId}/queue-payout`, { method: 'POST', body: '{}' });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  t = await call(seller.cookie, `/api/rmt/sale/${saleId}/mark-payout`, { method: 'POST', body: JSON.stringify({ payoutAmount: 90, payoutPixKey: 'vendedor@pix' }) });
  assert.strictEqual(t.s, 400, 'repasse sem comprovante é barrado: ' + JSON.stringify(t));
  t = await call(seller.cookie, `/api/rmt/sale/${saleId}/mark-payout`, { method: 'POST', body: payoutBody(89, 'vendedor@pix') });
  assert.strictEqual(t.s, 400, '9. repasse com valor diferente dos 90% é barrado: ' + JSON.stringify(t));
  t = await call(seller.cookie, `/api/rmt/sale/${saleId}/mark-payout`, { method: 'POST', body: payoutBody(100, 'vendedor@pix') });
  assert.strictEqual(t.s, 400, 'repasse com o valor cheio (sem taxa) é barrado');
  t = await call(seller.cookie, `/api/rmt/sale/${saleId}/mark-payout`, { method: 'POST', body: payoutBody(90, 'outra-chave@pix') });
  assert.strictEqual(t.s, 400, '6. repasse para chave diferente da congelada é barrado: ' + JSON.stringify(t));
  t = await call(seller.cookie, `/api/rmt/sale/${saleId}/mark-payout`, { method: 'POST', body: payoutBody(90, 'vendedor@pix', 'REPASSE-90-REAL') });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  const done = await db.getSale(saleId);
  assert.strictEqual(done.status, 'repassado');
  assert.strictEqual(done.seller_amount, 90, 'repasse continua 90% — regra do jogo intacta');
  assert.strictEqual(done.seller_pix_key, 'vendedor@pix', 'chave do repasse é a congelada na venda');
  assert.strictEqual(done.payout_amount, 90);
  assert.strictEqual(done.payout_ref, 'REPASSE-90-REAL');

  // ---- 12. Cancelar ANTES do pagamento (parte) devolve o item ----
  const s2 = fullTeam(baseSave('lucas'));
  s2.inventory = [{ name: 'Taser', bonus: 22 }];
  await saveAs(seller.cookie, s2);
  t = await call(seller.cookie, '/api/rmt/announce', { method: 'POST', body: JSON.stringify({ kind: 'item', name: 'Taser', pricePix: 50, sellerPixKey: 'vendedor@pix' }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  const listing2 = t.b.id;
  t = await call(buyer.cookie, '/api/rmt/buy', { method: 'POST', body: JSON.stringify({ listingId: listing2 }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  const sale2 = t.b.saleId;
  t = await call(buyer.cookie, `/api/rmt/sale/${sale2}/cancel-request`, { method: 'POST', body: '{}' });
  assert.strictEqual(t.s, 200, 'comprador cancela antes de pagar: ' + JSON.stringify(t));
  assert.strictEqual((await db.getSale(sale2)).status, 'cancelado');
  assert.ok((await db.getSave(sellerId)).inventory.some(i => i.name === 'Taser'), 'cancelar antes do pago devolve o item');
  assert.strictEqual((await db.getListingById(listing2)).status, 'cancelled');

  // ---- 11. Save velho ressuscitando item/membro reservado ----
  const s3 = fullTeam(baseSave('lucas'));
  s3.inventory = [{ name: 'Soco Inglês', bonus: 15 }];
  s3.charState.daniel = { hp: 40, level: 10 };
  await saveAs(seller.cookie, s3);
  const staleSave = JSON.parse(JSON.stringify(s3)); // save antigo, com tudo
  t = await call(seller.cookie, '/api/rmt/announce', { method: 'POST', body: JSON.stringify({ kind: 'item', name: 'Soco Inglês', pricePix: 30, sellerPixKey: 'vendedor@pix' }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  const listing11item = t.b.id;
  assert.deepStrictEqual((await db.getSave(sellerId)).inventory, [], 'item reservado sai da mochila');
  // O cliente manda o save VELHO (aba aberta / cliente modificado).
  await saveAs(seller.cookie, staleSave);
  assert.deepStrictEqual((await db.getSave(sellerId)).inventory, [], '11. save velho NÃO devolve o item reservado');
  // Membro reservado: o mesmo golpe com recruta.
  t = await call(seller.cookie, '/api/rmt/announce', { method: 'POST', body: JSON.stringify({ kind: 'member', name: 'Daniel', memberId: 'daniel', pricePix: 40, sellerPixKey: 'vendedor@pix' }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  const listing11member = t.b.id;
  assert.deepStrictEqual((await db.getSave(sellerId)).recruits.map(r => r.id), ['paulao', 'ana', 'roberto'], 'membro reservado sai da equipe (sobram os outros 3)');
  await saveAs(seller.cookie, staleSave);
  const afterStale = await db.getSave(sellerId);
  assert.deepStrictEqual(afterStale.recruits.map(r => r.id), ['paulao', 'ana', 'roberto'], '11. save velho NÃO devolve o membro reservado');
  assert.deepStrictEqual(afterStale.inventory, [], '11. save velho NÃO devolve o item reservado (2ª vez)');

  // ---- 13. Trava de reserva em massa (3 aguardando) ----
  // Limpa os anúncios da seção 11 (senão o strip de reserva tiraria
  // o Soco Inglês do save novo e os anúncios abaixo falhariam).
  t = await call(seller.cookie, '/api/rmt/cancel-listing', { method: 'POST', body: JSON.stringify({ listingId: listing11item }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  t = await call(seller.cookie, '/api/rmt/cancel-listing', { method: 'POST', body: JSON.stringify({ listingId: listing11member }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  const s4 = fullTeam(baseSave('lucas'));
  s4.inventory = [
    { name: 'Cano de Ferro', bonus: 26 }, { name: 'Taser', bonus: 22 },
    { name: 'Soco Inglês', bonus: 15 }, { name: 'Canivete', bonus: 18 },
  ];
  await saveAs(seller.cookie, s4);
  const listingIds = [];
  for (const [name, price] of [['Cano de Ferro', 10], ['Taser', 10], ['Soco Inglês', 10], ['Canivete', 10]]) {
    t = await call(seller.cookie, '/api/rmt/announce', { method: 'POST', body: JSON.stringify({ kind: 'item', name, pricePix: price, sellerPixKey: 'vendedor@pix' }) });
    assert.strictEqual(t.s, 200, JSON.stringify(t));
    listingIds.push(t.b.id);
  }
  const saleIds13 = [];
  for (let i = 0; i < 3; i++) {
    t = await call(buyer2.cookie, '/api/rmt/buy', { method: 'POST', body: JSON.stringify({ listingId: listingIds[i] }) });
    assert.strictEqual(t.s, 200, JSON.stringify(t));
    saleIds13.push(t.b.saleId);
  }
  t = await call(buyer2.cookie, '/api/rmt/buy', { method: 'POST', body: JSON.stringify({ listingId: listingIds[3] }) });
  assert.strictEqual(t.s, 400, '13. 4ª compra aguardando é barrada (teto de 3): ' + JSON.stringify(t));
  assert.strictEqual((await db.getListingById(listingIds[3])).status, 'open', '4º anúncio continua aberto para outro comprador');

  // Limpa a seção 13: comprador cancela as 3 reservas e o vendedor
  // cancela o 4º anúncio aberto (senão a seção 12 esbarraria neles).
  for (const sid of saleIds13) {
    t = await call(buyer2.cookie, `/api/rmt/sale/${sid}/cancel-request`, { method: 'POST', body: '{}' });
    assert.strictEqual(t.s, 200, JSON.stringify(t));
  }
  t = await call(seller.cookie, '/api/rmt/cancel-listing', { method: 'POST', body: JSON.stringify({ listingId: listingIds[3] }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));

  // ---- 12. Reserva travada expira ----
  process.env.RMT_RESERVATION_MS = '100';
  const s5 = fullTeam(baseSave('lucas'));
  s5.inventory = [{ name: 'Cano de Ferro', bonus: 26 }];
  await saveAs(seller.cookie, s5);
  t = await call(seller.cookie, '/api/rmt/announce', { method: 'POST', body: JSON.stringify({ kind: 'item', name: 'Cano de Ferro', pricePix: 20, sellerPixKey: 'vendedor@pix' }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  const listingExp = t.b.id;
  t = await call(buyer.cookie, '/api/rmt/buy', { method: 'POST', body: JSON.stringify({ listingId: listingExp }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  const saleExp = t.b.saleId;
  await new Promise(r => setTimeout(r, 150)); // reserva venceu (100 ms)
  t = await call(buyer2.cookie, '/api/rmt/buy', { method: 'POST', body: JSON.stringify({ listingId: listingExp }) });
  assert.strictEqual(t.s, 409, 'anúncio com reserva expirada não vende direto: ' + JSON.stringify(t));
  assert.strictEqual((await db.getSale(saleExp)).status, 'cancelado', '12. venda expirada é cancelada');
  assert.ok((await db.getSave(sellerId)).inventory.some(i => i.name === 'Cano de Ferro'), '12. item volta ao vendedor após expirar');
  assert.strictEqual((await db.getListingById(listingExp)).status, 'cancelled');
  // Vendedor anuncia de novo o mesmo item (não fica travado).
  t = await call(seller.cookie, '/api/rmt/announce', { method: 'POST', body: JSON.stringify({ kind: 'item', name: 'Cano de Ferro', pricePix: 20, sellerPixKey: 'vendedor@pix' }) });
  assert.strictEqual(t.s, 200, 'vendedor reanuncia o item após expirar: ' + JSON.stringify(t));

  // ---- Front: painel do dono pede evidência e não cancela venda paga ----
  const html = fs.readFileSync(path.join(__dirname, '..', 'game', 'index.html'), 'utf8');
  assert.ok(html.includes('Referência do comprovante Pix'), 'painel pede a referência do comprovante');
  assert.ok(html.includes('paidAmount'), 'painel envia o valor conferido no mark-paid');
  assert.ok(html.includes('payoutPixKey'), 'painel envia a chave do repasse no mark-payout');
  const pagoBranch = html.split('sale.status === "pago"')[1].split('sale.status === "entregue"')[0];
  assert.ok(!pagoBranch.includes('Cancelar venda'), 'painel não mostra Cancelar venda em venda paga');
  assert.strictEqual((html.match(/Cancelar venda/g) || []).length, 2, 'só o botão de cancelar da venda aguardando existe (botão + aria-label)');

  console.log('Anti-golpe RMT: corrida, venda duplicada, entrega sem pago, cancelamento após pago, chave trocada, alegação sem pagar, pago sem conferir, repasse errado, preço alterado, save velho, reserva expirada e trava em massa — TODOS BARRADOS.');
  server.close();
  try { fs.unlinkSync(TEST_DB); } catch {}
  console.log('TODOS OS TESTES ANTI-GOLPE PASSARAM.');
})().catch(e => { console.error('FALHA:', e); try { fs.unlinkSync(TEST_DB); } catch {} process.exit(1); });
