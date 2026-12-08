// test-rmt-delivery-survives-save.js — Bug real da noite de 2026-12-07:
//   A Larissa comprou o Paulão do Lucas por R$ 1,00 via Pix, o Lucas
//   marcou como pago e como entregue (venda ENTREGUE no painel), mas o
//   Paulão NÃO aparecia na conta dela — nem na tela, nem na equipe —
//   mesmo depois de fechar e abrir o jogo.
//   Causa: a entrega gravava o Paulão no save do servidor, mas o
//   próximo POST /api/save do cliente dela (aba aberta: save a cada
//   30 s, ao esconder a aba, ou o sendBeacon de fechar a aba) mandava
//   a equipe ANTIGA dela sem o Paulão e apagava a entrega. O servidor
//   já preservava VIP/buffs/pendingRecruit como verdade do servidor,
//   mas NÃO a entrega RMT.
//   Fix: entrega registrada em save.rmtDelivered (durável) e reaplicada
//   no POST e no GET /api/save; aba aberta puxa o entregue após o save;
//   dono pode reentregar uma venda já entregue (caso da Larissa).
//   Cobre: membro (Paulão) + item, save velho, fechar a aba (beacon),
//   GET reaplicando, reentrega sem duplicar, e que a entrega não
//   sobrevive só no teste antigo (que nunca simulava save do cliente).
// Rodar: node test-rmt-delivery-survives-save.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const TEST_DB = path.join(os.tmpdir(), `rmt-delivery-test-${process.pid}.db`);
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
    fighter: { id: starterId }, map: { id: 'parque' }, equipped: [], inventory: [],
    potions: {}, revives: {}, recruits: [], charState: {}, rmtListings: [],
    buffs: {}, activeBuffs: [], bags: 0, sinceDrop: 0,
  });

  const seller = await login('Lucas');
  const buyer = await login('Larissa');
  const ownerId = await db.userIdForToken(seller.cookie.split('=')[1]);
  const buyerId = await db.userIdForToken(buyer.cookie.split('=')[1]);
  process.env.RMT_OWNER_USER_ID = ownerId;

  // Vendedor com o Paulão na equipe; compradora com save — e com a aba
  // ABERTA: o save dela no cliente é o save velho, sem o Paulão.
  // Regra de anúncio do RMT (decisão do Lucas, 2026-12-08): máfia
  // Nv. 35+ e equipe fechada com 5 — fundador Nv. 35 (601.800 XP) +
  // 4 recrutas Nv. 10 = máfia 35 — e 6 no total (Juca na bolsa).
  const sellerSave = baseSave('lucas');
  sellerSave.level = 35;
  sellerSave.reserve = [{ id: 'juca', name: 'Juca', level: 10 }];
  sellerSave.recruits = [
    { id: 'paulao', name: 'Paulão', role: 'Borracheiro', rarity: 'comum', combat: 'melee', weapon: 'Chave de roda', level: 10, hp: 52, dmg: 22, def: 30 },
    { id: 'daniel', name: 'Daniel', level: 10 },
    { id: 'ana', name: 'Ana', level: 10 },
    { id: 'roberto', name: 'Roberto', level: 10 },
  ];
  sellerSave.charState = { lucas: { level: 35, xp: 0 }, paulao: { hp: 52, level: 10 }, daniel: { level: 10, xp: 0 }, ana: { level: 10, xp: 0 }, roberto: { level: 10, xp: 0 }, juca: { level: 10, xp: 0 } };
  let t = await call(seller.cookie, '/api/save', { method: 'POST', body: JSON.stringify({ save: sellerSave }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  const buyerStaleSave = baseSave('larissa'); // o que a aba aberta dela mandaria
  t = await call(buyer.cookie, '/api/save', { method: 'POST', body: JSON.stringify({ save: buyerStaleSave }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));

  // Anunciar -> comprar -> pago -> entregue (o caso real).
  t = await call(seller.cookie, '/api/rmt/announce', { method: 'POST', body: JSON.stringify({ kind: 'member', name: 'Paulão', memberId: 'paulao', pricePix: 1, sellerPixKey: 'lucas@pix' }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  const listingId = t.b.id;
  t = await call(buyer.cookie, '/api/rmt/buy', { method: 'POST', body: JSON.stringify({ listingId }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  const saleId = t.b.saleId;
  t = await call(seller.cookie, `/api/rmt/sale/${saleId}/mark-paid`, { method: 'POST', body: JSON.stringify({ paidAmount: 1, paymentRef: 'E2E-PAULAO-DELIVERY' }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  t = await call(seller.cookie, `/api/rmt/sale/${saleId}/mark-delivered`, { method: 'POST', body: '{}' });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  assert.strictEqual((await db.getSave(buyerId)).recruits.length, 1, 'entregue: Paulão no save do servidor');

  // 1. A aba aberta dela salva de novo (30 s / esconder a aba) com o
  //    save VELHO, sem o Paulão — antes do fix, isso apagava a entrega.
  t = await call(buyer.cookie, '/api/save', { method: 'POST', body: JSON.stringify({ save: buyerStaleSave }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  let buyerAfter = await db.getSave(buyerId);
  assert.strictEqual(buyerAfter.recruits.length, 1, 'save velho NÃO apaga a entrega: ' + JSON.stringify(buyerAfter.recruits));
  assert.strictEqual(buyerAfter.recruits[0].id, 'paulao');
  assert.ok(buyerAfter.charState && buyerAfter.charState.paulao, 'charState do Paulão também sobrevive');

  // 2. Ela fecha a aba: o sendBeacon manda o save velho de novo.
  t = await call(buyer.cookie, '/api/save', { method: 'POST', body: JSON.stringify({ save: buyerStaleSave }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  buyerAfter = await db.getSave(buyerId);
  assert.strictEqual(buyerAfter.recruits.length, 1, 'fechar a aba NÃO apaga a entrega');

  // 3. Ela reabre o jogo: GET /api/save traz o Paulão (hidratação).
  t = await call(buyer.cookie, '/api/save');
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  assert.strictEqual(t.b.save.recruits.length, 1, 'reabrir traz o Paulão: ' + JSON.stringify(t.b.save.recruits));
  assert.strictEqual(t.b.save.recruits[0].id, 'paulao');

  // 4. Reentrega (caso da Larissa, venda já ENTREGUE): não duplica e
  //    funciona mesmo depois de fila de repasse / repassado.
  t = await call(seller.cookie, `/api/rmt/sale/${saleId}/redeliver`, { method: 'POST', body: '{}' });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  assert.strictEqual(t.b.redelivered, true);
  assert.strictEqual(t.b.status, 'entregue');
  assert.strictEqual((await db.getSave(buyerId)).recruits.length, 1, 'reentrega não duplica o Paulão');
  t = await call(seller.cookie, `/api/rmt/sale/${saleId}/queue-payout`, { method: 'POST', body: '{}' });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  t = await call(seller.cookie, `/api/rmt/sale/${saleId}/redeliver`, { method: 'POST', body: '{}' });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  assert.strictEqual((await db.getSave(buyerId)).recruits.length, 1, 'reentrega após fila não duplica');
  // Reentregar venda ainda não entregue é barrado; não-dono é barrado.
  t = await call(buyer.cookie, `/api/rmt/sale/${saleId}/redeliver`, { method: 'POST', body: '{}' });
  assert.strictEqual(t.s, 403, JSON.stringify(t));

  // 5. Item dropado: mesma proteção contra save velho.
  // Regra de anúncio do RMT (decisão do Lucas, 2026-12-08): máfia
  // Nv. 35+ e equipe fechada com 5 (o save anterior tinha a equipe
  // com 4, porque o Paulão foi vendido — aqui o vendedor volta com
  // a equipe completa para anunciar o item).
  const sellerSave2 = baseSave('lucas');
  sellerSave2.level = 35;
  sellerSave2.inventory = [{ name: 'Cano de Ferro', bonus: 26 }];
  sellerSave2.recruits = [
    { id: 'daniel', name: 'Daniel', level: 10 },
    { id: 'paulao', name: 'Paulão', level: 10 },
    { id: 'ana', name: 'Ana', level: 10 },
    { id: 'roberto', name: 'Roberto', level: 10 },
  ];
  sellerSave2.charState = { lucas: { level: 35, xp: 0 }, daniel: { level: 10, xp: 0 }, paulao: { level: 10, xp: 0 }, ana: { level: 10, xp: 0 }, roberto: { level: 10, xp: 0 } };
  t = await call(seller.cookie, '/api/save', { method: 'POST', body: JSON.stringify({ save: sellerSave2 }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  t = await call(seller.cookie, '/api/rmt/announce', { method: 'POST', body: JSON.stringify({ kind: 'item', name: 'Cano de Ferro', pricePix: 5, sellerPixKey: 'lucas@pix' }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  t = await call(buyer.cookie, '/api/rmt/buy', { method: 'POST', body: JSON.stringify({ listingId: t.b.id }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  const sale2 = t.b.saleId;
  await call(seller.cookie, `/api/rmt/sale/${sale2}/mark-paid`, { method: 'POST', body: JSON.stringify({ paidAmount: 5, paymentRef: 'E2E-ITEM-5' }) });
  t = await call(seller.cookie, `/api/rmt/sale/${sale2}/mark-delivered`, { method: 'POST', body: '{}' });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  assert.strictEqual((await db.getSave(buyerId)).inventory.length, 1, 'item entregue no save');
  t = await call(buyer.cookie, '/api/save', { method: 'POST', body: JSON.stringify({ save: buyerStaleSave }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  assert.strictEqual((await db.getSave(buyerId)).inventory.length, 1, 'save velho NÃO apaga o item entregue');
  assert.strictEqual((await db.getSave(buyerId)).recruits.length, 1, 'membro continua lá junto com o item');

  // 6. Front: botão Reentregar existe no painel do dono.
  const html = fs.readFileSync(path.join(__dirname, '..', 'game', 'index.html'), 'utf8');
  assert.ok(html.includes('Reentregar ao comprador'), 'botão Reentregar no painel');
  assert.ok(html.includes("data-sale-action='redeliver'"), 'ação redeliver no front');
  const client = fs.readFileSync(path.join(__dirname, 'client.js'), 'utf8');
  assert.ok(client.includes('refreshDeliveredFromServer'), 'client puxa entrega após o save');

  console.log('Entrega RMT sobrevive ao save velho da compradora (membro + item) OK; reentrega OK.');
  server.close();
  try { fs.unlinkSync(TEST_DB); } catch {}
  console.log('TODOS OS TESTES DE ENTREGA RMT PASSARAM.');
})().catch(e => { console.error('FALHA:', e); try { fs.unlinkSync(TEST_DB); } catch {} process.exit(1); });
