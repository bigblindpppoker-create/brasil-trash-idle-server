// test-rmt-owner-sales.js — Painel do dono no RMT (VENDAS / REPASSES).
//   Cobre o caso real da noite de 2026-12-07: a Larissa comprou o Paulão
//   do Lucas por R$ 1,00 via QR Code Pix e o Pix caiu, mas não havia
//   nenhuma tela para o Lucas marcar como pago e entregar o boneco.
//   1. /api/rmt/sales (novo, só dono) lista TODAS as vendas — inclusive
//      aguardando_pagamento e pago, que o /api/rmt/payouts não devolve.
//      Quem não é dono leva 403; sem sessão, 401.
//   2. Fluxo completo de uma venda de MEMBRO (Paulão, R$ 1,00):
//      anunciar -> comprar (Pix ligado, QR gerado) -> marcar pago ->
//      marcar entregue (o Paulão vai para a equipe da compradora) ->
//      fila de repasse -> marcar repasse como feito (R$ 0,90 ao vendedor).
//   3. O painel antigo /api/rmt/payouts continua funcionando.
// Rodar: node test-rmt-owner-sales.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const TEST_DB = path.join(os.tmpdir(), `rmt-owner-sales-test-${process.pid}.db`);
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
  // O dono é o vendedor (Lucas) — id lido da sessão dele.
  const ownerId = await db.userIdForToken(seller.cookie.split('=')[1]);
  const buyerId = await db.userIdForToken(buyer.cookie.split('=')[1]);

  // Vendedor com o Paulão na equipe (fora de campo) e compradora com save.
  // Regra de anúncio do RMT (decisão do Lucas, 2026-12-08): máfia
  // Nv. 35+ e equipe fechada com 5 — fundador Nv. 35 (601.800 XP) +
  // 4 recrutas Nv. 10 = máfia 35 — e 6 personagens no total pra
  // anunciar membro (o 6º, Juca, fica na bolsa).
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
  t = await call(buyer.cookie, '/api/save', { method: 'POST', body: JSON.stringify({ save: baseSave('larissa') }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));

  // 1. /api/rmt/sales sem dono configurado: 403 para todo mundo.
  t = await call(seller.cookie, '/api/rmt/sales');
  assert.strictEqual(t.s, 403, JSON.stringify(t));
  t = await call(buyer.cookie, '/api/rmt/sales');
  assert.strictEqual(t.s, 403, JSON.stringify(t));

  // Anunciar o Paulão por R$ 1,00 (o caso real) e comprar com Pix ligado.
  t = await call(seller.cookie, '/api/rmt/announce', { method: 'POST', body: JSON.stringify({ kind: 'member', name: 'Paulão', memberId: 'paulao', pricePix: 1, sellerPixKey: 'lucas@pix' }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  const listingId = t.b.id;
  t = await call(buyer.cookie, '/api/rmt/buy', { method: 'POST', body: JSON.stringify({ listingId }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  assert.strictEqual(t.b.status, 'aguardando_pagamento');
  assert.ok(t.b.pix && t.b.pix.qrSvg, 'compra gera o QR do Pix');
  const saleId = t.b.saleId;

  // Dono configurado: a venda aguardando pagamento APARECE no painel novo…
  process.env.RMT_OWNER_USER_ID = ownerId;
  t = await call(seller.cookie, '/api/rmt/sales');
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  assert.strictEqual(t.b.sales.length, 1, JSON.stringify(t.b));
  assert.strictEqual(t.b.sales[0].status, 'aguardando_pagamento');
  assert.strictEqual(t.b.sales[0].name, 'Paulão');
  assert.strictEqual(t.b.sales[0].price_pix, 1);
  assert.strictEqual(t.b.sales[0].seller_amount, 0.9, 'vendedor recebe 90% de R$ 1,00');
  assert.strictEqual(t.b.sales[0].fee_amount, 0.1);
  assert.strictEqual(t.b.sales[0].sellerName, 'Lucas');
  assert.strictEqual(t.b.sales[0].buyerName, 'Larissa');
  assert.strictEqual(t.b.sales[0].seller_pix_key, 'lucas@pix');
  assert.strictEqual(t.b.sales[0].memberId, 'paulao', 'venda de membro devolve o memberId para a miniatura');
  // …mas NÃO aparece no painel antigo de repasses (só entregue em diante).
  t = await call(seller.cookie, '/api/rmt/payouts');
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  assert.strictEqual(t.b.pending.length, 0, 'payouts não mostra aguardando_pagamento');
  // Quem não é dono continua barrado no painel novo.
  t = await call(buyer.cookie, '/api/rmt/sales');
  assert.strictEqual(t.s, 403, JSON.stringify(t));

  // 2. Fluxo completo do dono: pago -> entregue -> fila -> repassado.
  t = await call(seller.cookie, `/api/rmt/sale/${saleId}/mark-paid`, { method: 'POST', body: JSON.stringify({ paidAmount: 1, paymentRef: 'E2E-PAULAO-1' }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  assert.strictEqual(t.b.status, 'pago');
  // Só marcar como pago NÃO entrega o boneco ainda.
  assert.deepStrictEqual((await db.getSave(buyerId)).recruits, [], 'pago ainda não entrega');
  t = await call(seller.cookie, `/api/rmt/sale/${saleId}/mark-delivered`, { method: 'POST', body: '{}' });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  assert.strictEqual(t.b.status, 'entregue');
  // Entregue: o Paulão está na equipe da Larissa e saiu do anúncio.
  const buyerAfter = await db.getSave(buyerId);
  assert.strictEqual(buyerAfter.recruits.length, 1, JSON.stringify(buyerAfter.recruits));
  assert.strictEqual(buyerAfter.recruits[0].name, 'Paulão');
  assert.strictEqual((await db.getListingById(listingId)).status, 'sold');
  t = await call(seller.cookie, `/api/rmt/sale/${saleId}/queue-payout`, { method: 'POST', body: '{}' });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  assert.strictEqual(t.b.status, 'repasse_pendente');
  t = await call(seller.cookie, `/api/rmt/sale/${saleId}/mark-payout`, { method: 'POST', body: JSON.stringify({ payoutNote: 'Pix de R$ 0,90 feito no app do banco', payoutAmount: 0.9, payoutPixKey: 'lucas@pix', payoutRef: 'REPASSE-PAULAO-1' }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  assert.strictEqual(t.b.status, 'repassado');
  // Painel novo mostra a venda repassada; o antigo mostra nos concluídos.
  t = await call(seller.cookie, '/api/rmt/sales');
  assert.strictEqual(t.b.sales[0].status, 'repassado');
  t = await call(seller.cookie, '/api/rmt/payouts');
  assert.strictEqual(t.b.done.length, 1);
  assert.strictEqual(t.b.done[0].payout_note, 'Pix de R$ 0,90 feito no app do banco');

  // 2b. Miniatura do membro (bug da noite: o Paulão não aparecia
  //     para o Lucas, vendedor). Extrai o rmtMemberImg do index.html e
  //     roda num sandbox com o catálogo de recrutas.
  const vm = require('vm');
  const htmlSrc = fs.readFileSync(path.join(__dirname, '..', 'game', 'index.html'), 'utf8');
  const fnSrc = htmlSrc.match(/function rmtMemberImg\(l\)\{[\s\S]*?\n\}/);
  assert.ok(fnSrc, 'rmtMemberImg existe no front');
  const sandbox = {
    CARAVANA_RECRUITS: [
      { id: 'paulao', name: 'Paulão', img: 'assets/recruit-paulao.png' },
      { id: 'daniel', name: 'Daniel', img: 'assets/recruit-daniel.png' },
    ],
    recruitById(id) { return this.CARAVANA_RECRUITS.find(c => c.id === id) || null; },
  };
  sandbox.recruitById = sandbox.recruitById.bind(sandbox);
  vm.createContext(sandbox);
  vm.runInContext(fnSrc[0] + '\nthis.__rmtMemberImg = rmtMemberImg;', sandbox);
  const rmtMemberImg = sandbox.__rmtMemberImg;
  // Caso do bug: anúncio do vendedor SEM img no registro, só memberId.
  assert.strictEqual(rmtMemberImg({ kind: 'member', memberId: 'paulao', name: 'Paulão' }), 'assets/recruit-paulao.png', 'sem img, resolve pelo memberId');
  // Sem memberId, resolve pelo nome.
  assert.strictEqual(rmtMemberImg({ kind: 'member', name: 'Daniel' }), 'assets/recruit-daniel.png', 'sem memberId, resolve pelo nome');
  // Com img próprio, usa ele.
  assert.strictEqual(rmtMemberImg({ kind: 'member', memberId: 'paulao', name: 'Paulão', img: 'assets/outra.png' }), 'assets/outra.png');
  // Item não é membro; membro desconhecido sem nada não inventa imagem.
  assert.strictEqual(rmtMemberImg({ kind: 'item', name: 'Cano de Ferro' }), null);
  assert.strictEqual(rmtMemberImg({ kind: 'member', name: 'Ninguém' }), null);
  // O front usa o helper na lista do RMT e no painel de vendas.
  assert.ok(htmlSrc.includes('rmtMemberImg(l)'), 'lista do RMT usa rmtMemberImg');
  assert.ok(htmlSrc.includes('rmtMemberImg({ kind:"member", memberId:sale.memberId'), 'painel de vendas usa rmtMemberImg');

  // 3. Front: o painel do dono existe no RMT e os ganchos BTI existem.
  const html = fs.readFileSync(path.join(__dirname, '..', 'game', 'index.html'), 'utf8');
  assert.ok(html.includes('id="ownerSalesPanel"'), 'painel VENDAS / REPASSES no RMT');
  assert.ok(html.includes('VENDAS / REPASSES (DONO)'), 'título do painel');
  assert.ok(html.includes('listRmtSales'), 'gancho listRmtSales no front');
  assert.ok(html.includes('rmtSaleAction'), 'gancho rmtSaleAction no front');
  assert.ok(html.includes('Marcar como pago'), 'botão Marcar como pago');
  assert.ok(html.includes('Marcar como entregue'), 'botão Marcar como entregue');
  assert.ok(html.includes('Fila de repasse'), 'botão Fila de repasse');
  assert.ok(html.includes('Marcar repasse como feito'), 'botão Marcar repasse como feito');
  // 3b. Miniatura gigante no painel do dono (caso real do Paulão,
  //     2026-12-08): a imagem do membro (480x640) aparecia ENORME
  //     porque só existia a regra ".rmt-row .rmt-ico" — o painel do
  //     dono usa ".owner-sale". Tem que ter a mesma trava de tamanho.
  assert.ok(/\.owner-sale \.rmt-ico\{[^}]*width:52px;[^}]*height:52px/.test(html), 'painel do dono limita a miniatura a 52px');
  assert.ok(/\.owner-sale \.rmt-ico img\{[^}]*width:48px;[^}]*height:48px/.test(html), 'imagem da miniatura no painel do dono é 48px');
  // 3c. Atualização automática depois da ação (caso real, 2026-12-08):
  //     na reentrega o status NÃO muda (continua ENTREGUE), então sem
  //     aviso a tela ficava idêntica e parecia que nada aconteceu.
  //     Agora há aviso "enviado para <comprador>", atualização
  //     otimista do status/botões na hora e recarregamento do servidor.
  assert.ok(html.includes('__ownerSalesNotice'), 'aviso de envio do painel do dono');
  assert.ok(html.includes('owner-sale-sent'), 'banner verde de envio no painel');
  assert.ok(html.includes('enviado para'), 'aviso "enviado para o comprador"');
  assert.ok(html.includes('sale.status = d.status'), 'atualização otimista do status no cache');
  assert.ok(html.includes('renderOwnerSalesPanel();\n          loadOwnerSalesPanel();'), 'redesenha na hora e recarrega do servidor após a ação');
  const client = fs.readFileSync(path.join(__dirname, 'client.js'), 'utf8');
  assert.ok(client.includes("listRmtSales"), 'BTI.listRmtSales');
  assert.ok(client.includes("rmtSaleAction"), 'BTI.rmtSaleAction');

  console.log('Painel do dono no RMT: venda do Paulão (R$ 1,00) concluída de ponta a ponta OK.');
  server.close();
  try { fs.unlinkSync(TEST_DB); } catch {}
  console.log('TODOS OS TESTES DO PAINEL DE VENDAS PASSARAM.');
})().catch(e => { console.error('FALHA:', e); try { fs.unlinkSync(TEST_DB); } catch {} process.exit(1); });
