// test-mafia-level.js — Nível da máfia e regra de anúncio do RMT
// (decisão do Lucas, 2026-12-08):
//   Nível da máfia = soma do XP TOTAL de todos os membros da equipe
//   (xpTotalForLevel(nível) + XP dentro do nível de cada um — só quem
//   já foi a campo acumula XP além do nível de entrada).
//   Para ANUNCIAR no RMT precisa: (a) máfia Nv. 35+, (b) equipe
//   fechada com 5 bonecos (fundador + 4). Para anunciar um MEMBRO
//   precisa ainda (c) de 6 personagens no total — equipe 5 + 1 na
//   bolsa (save.reserve): depois de vender o 6º, sobram 5; pra vender
//   de novo precisa ganhar +1 na Boate. Item só precisa de (a) e (b).
//   A bolsa é onde fica quem entra com a equipe cheia (5/5) — na
//   Boate, na entrega do RMT ou no cancelamento — sem ocupar slot na
//   esquerda. A compra não tem essa regra.
// Casos: máfia Nv. 34 não anuncia; Nv. 35 com equipe completa + extra
// anuncia item; membro com 5 no total não anuncia; com 6 anuncia;
// Boate com equipe cheia manda o recruta pra bolsa; entrega com
// equipe cheia vai pra bolsa.
// Rodar: node test-mafia-level.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const TEST_DB = path.join(os.tmpdir(), `mafia-level-test-${process.pid}.db`);
process.env.DB_PATH = TEST_DB;
process.env.DEV_LOGIN = '1';
process.env.NODE_ENV = 'development';
process.env.PIX_ENABLED = '1';
process.env.PIX_KEY = 'chave-teste-aleatoria-12345';
delete process.env.RMT_OWNER_USER_ID;

const rules = require('./gameRules');

// ---- 1. Cálculo do nível da máfia (servidor) ----
// Fundador Nv. 20 (98.800 XP) + 4 recrutas Nv. 10 (9.300 cada) = 136.000
// -> nível da máfia 22 (xpTotal(22)=135.100 <= 136.000 < xpTotal(23)=156.200).
const saveLvl22 = {
  starterId: 'lucas', level: 20, xp: 0, fighter: { id: 'lucas' },
  recruits: [
    { id: 'daniel', name: 'Daniel', level: 10 },
    { id: 'paulao', name: 'Paulão', level: 10 },
    { id: 'ana', name: 'Ana', level: 10 },
    { id: 'roberto', name: 'Roberto', level: 10 },
  ],
  charState: {
    lucas: { level: 20, xp: 0 },
    daniel: { level: 10, xp: 0 }, paulao: { level: 10, xp: 0 },
    ana: { level: 10, xp: 0 }, roberto: { level: 10, xp: 0 },
  },
};
assert.strictEqual(rules.mafiaTotalXp(saveLvl22), 98800 + 4 * 9300, 'soma do XP total da equipe');
assert.strictEqual(rules.mafiaLevel(saveLvl22), 22, 'nível da máfia 22 com fundador Nv. 20 + 4 recrutas Nv. 10');

// Fundador Nv. 35 sozinho: 601.800 XP -> máfia Nv. 35 exato.
const saveLvl35Solo = {
  starterId: 'lucas', level: 35, xp: 0, fighter: { id: 'lucas' },
  recruits: [], charState: { lucas: { level: 35, xp: 0 } },
};
assert.strictEqual(rules.mafiaTotalXp(saveLvl35Solo), 601800, 'XP total do fundador Nv. 35');
assert.strictEqual(rules.mafiaLevel(saveLvl35Solo), 35, 'fundador Nv. 35 sozinho já é máfia Nv. 35');

// Fundador Nv. 2 sem recruta: 100 XP -> máfia Nv. 2.
assert.strictEqual(rules.mafiaLevel({ starterId: 'lucas', level: 2, xp: 0, fighter: { id: 'lucas' }, recruits: [], charState: { lucas: { level: 2, xp: 0 } } }), 2, 'início do jogo: máfia Nv. 2');

// Quem está em campo vale o S.level/S.xp vivos, não o charState velho:
// recruta Daniel em campo no Nv. 15 com 100 XP (charState ainda diz Nv. 10)
// + fundador Nv. 20 no banco -> 37.900 + 98.800 = 136.700 -> máfia Nv. 22.
const saveFieldRecruit = {
  starterId: 'lucas', level: 15, xp: 100, fighter: { id: 'daniel' },
  recruits: [{ id: 'daniel', name: 'Daniel', level: 10 }],
  charState: { lucas: { level: 20, xp: 0 }, daniel: { level: 10, xp: 0 } },
};
assert.strictEqual(rules.mafiaTotalXp(saveFieldRecruit), 37900 + 98800, 'em campo vale o nível/XP vivos');
assert.strictEqual(rules.mafiaLevel(saveFieldRecruit), 22, 'nível da máfia com recruta em campo');

// ---- 2. Regra de anúncio (servidor, pura) ----
const gate34 = rules.canAnnounceRmt(saveLvl22, 'item');
assert.strictEqual(gate34.ok, false, 'máfia Nv. 22 não anuncia');
assert.strictEqual(gate34.mafiaLevel, 22, 'gate devolve o nível da máfia');
assert.ok(gate34.missing.join(' ').includes('Nv. 35'), 'gate explica o que falta (Nv. 35)');

const saveFull35 = JSON.parse(JSON.stringify(saveLvl22));
saveFull35.level = 35; saveFull35.charState.lucas = { level: 35, xp: 0 };
assert.strictEqual(rules.mafiaLevel(saveFull35), 35, 'fundador Nv. 35 + 4 recrutas Nv. 10 é máfia Nv. 35');
assert.strictEqual(rules.canAnnounceRmt(saveFull35, 'item').ok, true, 'item: máfia 35 + equipe 5 anuncia');
assert.strictEqual(rules.canAnnounceRmt(saveFull35, 'member').ok, false, 'membro: só 5 no total não anuncia — falta o 6º na bolsa');
assert.ok(rules.canAnnounceRmt(saveFull35, 'member').missing.join(' ').includes('6'), 'gate explica que precisa de 6 no total');

// Com o 6º na bolsa, membro anuncia — e depois da venda sobram 5.
const saveFull35Plus1 = JSON.parse(JSON.stringify(saveFull35));
saveFull35Plus1.reserve = [{ id: 'juca', name: 'Juca', level: 10 }];
saveFull35Plus1.charState.juca = { level: 10, xp: 0 };
assert.strictEqual(rules.totalOwned(saveFull35Plus1), 6, '6 personagens no total (equipe 5 + 1 na bolsa)');
assert.strictEqual(rules.canAnnounceRmt(saveFull35Plus1, 'member').ok, true, 'membro: máfia 35 + 6 no total anuncia');
assert.strictEqual(rules.canAnnounceRmt(saveFull35Plus1, 'item').ok, true, 'item: máfia 35 + equipe 5 anuncia (com bolsa ou sem)');

// Validação da bolsa: desconhecido e duplicado com a equipe são rejeitados.
assert.ok(rules.validateSave(Object.assign({}, saveFull35Plus1, { reserve: [{ id: 'zelador', level: 10 }] })).length > 0, 'reserva desconhecida rejeitada');
assert.ok(rules.validateSave(Object.assign({}, saveFull35Plus1, { reserve: [{ id: 'daniel', level: 10 }] })).length > 0, 'mesmo personagem na equipe e na bolsa rejeitado');
assert.strictEqual(rules.validateSave(Object.assign({}, saveFull35Plus1, { gold: 0, tickets: 0 })).length, 0, 'save com bolsa válida passa');

const saveIncomplete = JSON.parse(JSON.stringify(saveFull35));
saveIncomplete.recruits = saveIncomplete.recruits.slice(0, 2);
delete saveIncomplete.charState.ana; delete saveIncomplete.charState.roberto;
const gateInc = rules.canAnnounceRmt(saveIncomplete, 'item');
assert.strictEqual(gateInc.ok, false, 'equipe incompleta não anuncia');
assert.ok(gateInc.missing.join(' ').includes('3/5'), 'gate explica a equipe 3/5');

// ---- 3. Funções do cliente (extraídas do index.html de verdade) ----
const html = fs.readFileSync(path.join(__dirname, '..', 'game', 'index.html'), 'utf8');
const start = html.indexOf('function xpTotalForLevel(L){');
const end = html.indexOf('function fighterHpBaseCalc', start);
assert(start > 0 && end > start, 'bloco xpTotalForLevel/mafiaLevel não encontrado no index.html');
const ctx = {
  S: { fighter: { id: 'lucas' }, starterId: 'lucas', level: 20, xp: 0, recruits: [], charState: {} },
  teamMemberIds: function () {
    const ids = [];
    if (ctx.S.starterId) ids.push(ctx.S.starterId);
    (ctx.S.recruits || []).forEach(function (r) { if (r && r.id && ids.indexOf(r.id) < 0) ids.push(r.id); });
    return ids;
  },
  memberLevel: function (id) {
    if (ctx.S.fighter && ctx.S.fighter.id === id) return ctx.S.level;
    const st = ctx.S.charState && ctx.S.charState[id];
    return (st && st.level) || 2;
  },
  teamSize: function () { return (ctx.S.fighter ? 1 : 0) + ((ctx.S.recruits && ctx.S.recruits.length) || 0); },
  console,
};
vm.createContext(ctx);
vm.runInContext(html.slice(start, end), ctx);
const clientMafiaLevel = () => vm.runInContext('mafiaLevel()', ctx);
const clientGate = (kind) => vm.runInContext(`rmtAnnounceGate(${JSON.stringify(kind)})`, ctx);
ctx.S = JSON.parse(JSON.stringify(saveLvl22));
ctx.S.fighter = { id: 'lucas' };
assert.strictEqual(clientMafiaLevel(), 22, 'cliente: máfia Nv. 22 igual ao servidor');
assert.ok(clientGate('item').join(' ').includes('Nv. 35'), 'cliente: gate barra abaixo de 35');
ctx.S = JSON.parse(JSON.stringify(saveFull35));
ctx.S.fighter = { id: 'lucas' };
assert.strictEqual(clientMafiaLevel(), 35, 'cliente: máfia Nv. 35');
assert.strictEqual(clientGate('item').length, 0, 'cliente: item com máfia 35 + equipe 5 passa');
assert.ok(clientGate('member').join(' ').includes('6'), 'cliente: membro com só 5 no total é barrado (falta o 6º)');
ctx.S.reserve = [{ id: 'juca', name: 'Juca', level: 10 }];
assert.strictEqual(clientGate('member').length, 0, 'cliente: membro com 6 no total (1 na bolsa) passa');

// ---- 4. Painel do jogador mostra o nível da máfia ----
assert(html.includes('Nível da Máfia'), 'painel do jogador deveria mostrar o nível da máfia');
assert(html.includes('mafiaLevel()'), 'updateHUD deveria usar mafiaLevel()');

// ---- 5. Bloqueio de verdade no /api/rmt/announce (HTTP) ----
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
  const fullTeam = (founderLevel) => {
    const s = baseSave('lucas');
    s.level = founderLevel;
    s.charState = { lucas: { level: founderLevel, xp: 0 } };
    ['daniel', 'paulao', 'ana', 'roberto'].forEach(id => {
      s.recruits.push({ id, name: id, level: 10 });
      s.charState[id] = { level: 10, xp: 0 };
    });
    return s;
  };
  const announce = (cookie, kind, name, memberId) => call(cookie, '/api/rmt/announce', {
    method: 'POST',
    body: JSON.stringify({ kind, name, memberId: memberId || null, pricePix: 100, sellerPixKey: 'vendedor@pix.com' }),
  });

  // A. Máfia Nv. 34 (fundador 34 + 4 recrutas Nv. 10 = 586.100 XP): não anuncia.
  const seller34 = await login('Vendedor34');
  const save34 = fullTeam(34);
  save34.inventory = [{ name: 'Soco Inglês', bonus: 15 }];
  let t = await call(seller34.cookie, '/api/save', { method: 'POST', body: JSON.stringify({ save: save34 }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  t = await announce(seller34.cookie, 'item', 'Soco Inglês');
  assert.strictEqual(t.s, 403, 'máfia Nv. 34 deveria ser barrada: ' + JSON.stringify(t));
  assert.strictEqual(t.b.mafiaLevel, 34, 'resposta traz o nível da máfia');
  assert.ok(String(t.b.error).includes('Nv. 35'), 'resposta explica o que falta: ' + JSON.stringify(t.b));

  // B. Máfia Nv. 35 com equipe completa + item extra na mochila: anuncia.
  const seller35 = await login('Vendedor35');
  const save35 = fullTeam(35);
  save35.inventory = [{ name: 'Soco Inglês', bonus: 15 }];
  t = await call(seller35.cookie, '/api/save', { method: 'POST', body: JSON.stringify({ save: save35 }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  t = await announce(seller35.cookie, 'item', 'Soco Inglês');
  assert.strictEqual(t.s, 200, 'máfia Nv. 35 + equipe 5 + item extra deveria anunciar: ' + JSON.stringify(t));
  assert.ok(t.b.id, 'anúncio criado com id');

  // C. Mesmo vendedor (máfia 35, equipe 5, só 5 no total): membro
  // NÃO anuncia — falta o 6º na bolsa.
  t = await announce(seller35.cookie, 'member', 'Daniel', 'daniel');
  assert.strictEqual(t.s, 403, 'membro com só 5 no total deveria ser barrado: ' + JSON.stringify(t));
  assert.ok(String(t.b.error).includes('6'), 'resposta explica que precisa de 6: ' + JSON.stringify(t.b));
  // O bloqueio não tirou o membro da equipe dele.
  assert.strictEqual((await db.getSave(await db.userIdForToken(seller35.cookie.split('=')[1]))).recruits.length, 4, 'anúncio barrado não tira o membro da equipe');

  // C2. Com o 6º na bolsa, o mesmo vendedor anuncia o membro da bolsa.
  const seller6 = await login('Vendedor6');
  const save6 = fullTeam(35);
  save6.reserve = [{ id: 'juca', name: 'Juca', level: 10 }];
  save6.charState.juca = { level: 10, xp: 0 };
  t = await call(seller6.cookie, '/api/save', { method: 'POST', body: JSON.stringify({ save: save6 }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  t = await announce(seller6.cookie, 'member', 'Juca', 'juca');
  assert.strictEqual(t.s, 200, 'membro da bolsa com máfia 35 + 6 no total deveria anunciar: ' + JSON.stringify(t));
  assert.ok(t.b.id, 'anúncio de membro da bolsa criado com id');
  const listingJuca = t.b.id;
  const save6After = await db.getSave(await db.userIdForToken(seller6.cookie.split('=')[1]));
  assert.strictEqual((save6After.reserve || []).length, 0, 'anunciar tira o membro da bolsa');
  assert.strictEqual(save6After.recruits.length, 4, 'anunciar da bolsa não mexe na equipe (continua 5)');

  // D. Equipe incompleta (fundador Nv. 35, só 2 recrutas): não anuncia.
  const sellerInc = await login('VendedorInc');
  const saveInc = fullTeam(35);
  saveInc.recruits = saveInc.recruits.slice(0, 2);
  delete saveInc.charState.ana; delete saveInc.charState.roberto;
  saveInc.inventory = [{ name: 'Soco Inglês', bonus: 15 }];
  t = await call(sellerInc.cookie, '/api/save', { method: 'POST', body: JSON.stringify({ save: saveInc }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  t = await announce(sellerInc.cookie, 'item', 'Soco Inglês');
  assert.strictEqual(t.s, 403, 'equipe incompleta deveria ser barrada: ' + JSON.stringify(t));
  assert.ok(String(t.b.error).includes('3/5'), 'resposta explica a equipe 3/5: ' + JSON.stringify(t.b));

  // E. Sem extra: equipe completa + máfia 35, mochila vazia — anunciar item falha.
  const sellerNoExtra = await login('VendedorNoExtra');
  const saveNoExtra = fullTeam(35);
  t = await call(sellerNoExtra.cookie, '/api/save', { method: 'POST', body: JSON.stringify({ save: saveNoExtra }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  t = await announce(sellerNoExtra.cookie, 'item', 'Soco Inglês');
  assert.strictEqual(t.s, 400, 'sem item na mochila não anuncia: ' + JSON.stringify(t));

  // F. O bloqueio não tira nada do save: o item do vendedor barrado (A)
  // continua na mochila dele.
  const after = await db.getSave(await db.userIdForToken(seller34.cookie.split('=')[1]));
  assert.ok((after.inventory || []).some(i => i && i.name === 'Soco Inglês'), 'anúncio barrado não pode tirar o item da mochila');

  // G. Boate com equipe cheia: aceitar o recruta pendente manda ele
  // pra BOLSA (não barra, não ocupa slot na esquerda).
  const boateiro = await login('Boateiro');
  const boateiroId = await db.userIdForToken(boateiro.cookie.split('=')[1]);
  const saveBoate = fullTeam(35);
  saveBoate.pendingRecruit = { id: 'juca', name: 'Juca', rarity: 'incomum', rolledStats: { hp: 50, atk: 50, def: 50 }, baseStats: { hp: 50, atk: 50, def: 50 } };
  await db.putSave(boateiroId, saveBoate);
  t = await call(boateiro.cookie, '/api/event/boate-recruit-accept', { method: 'POST', body: JSON.stringify({}) });
  assert.strictEqual(t.s, 200, 'aceitar com equipe cheia deveria ir pra bolsa: ' + JSON.stringify(t));
  assert.strictEqual(t.b.toReserve, true, 'resposta marca que foi pra bolsa');
  const saveBoateAfter = await db.getSave(boateiroId);
  assert.strictEqual(saveBoateAfter.recruits.length, 4, 'equipe continua 5 (não ganha 6º slot)');
  assert.strictEqual((saveBoateAfter.reserve || []).length, 1, 'recruta foi pra bolsa');
  assert.strictEqual(saveBoateAfter.reserve[0].id, 'juca', 'é o Juca na bolsa');
  assert.ok(saveBoateAfter.charState.juca, 'charState do Juca guardado');

  // H. Entrega com equipe cheia: o comprador compra o Juca do
  // vendedor (C2) e, ao entregar, ele vai pra BOLSA do comprador.
  const buyerFull = await login('CompradorCheio');
  const buyerFullId = await db.userIdForToken(buyerFull.cookie.split('=')[1]);
  const saveBuyer = fullTeam(35);
  t = await call(buyerFull.cookie, '/api/save', { method: 'POST', body: JSON.stringify({ save: saveBuyer }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  t = await call(buyerFull.cookie, '/api/rmt/buy', { method: 'POST', body: JSON.stringify({ listingId: listingJuca }) });
  assert.strictEqual(t.s, 200, 'comprar membro com equipe cheia não deveria barrar (vai pra bolsa): ' + JSON.stringify(t));
  const saleId = t.b.saleId;
  assert.ok(saleId, 'venda criada com saleId');
  // O dono (vendedor) marca pago e entregue.
  process.env.RMT_OWNER_USER_ID = await db.userIdForToken(seller6.cookie.split('=')[1]);
  t = await call(seller6.cookie, `/api/rmt/sale/${saleId}/mark-paid`, { method: 'POST', body: JSON.stringify({ paidAmount: 100, paymentRef: 'E2E-TESTE-123456' }) });
  assert.strictEqual(t.s, 200, 'marcar pago: ' + JSON.stringify(t));
  t = await call(seller6.cookie, `/api/rmt/sale/${saleId}/mark-delivered`, { method: 'POST', body: JSON.stringify({}) });
  assert.strictEqual(t.s, 200, 'marcar entregue: ' + JSON.stringify(t));
  const buyerAfter = await db.getSave(buyerFullId);
  assert.strictEqual(buyerAfter.recruits.length, 4, 'equipe do comprador continua 5');
  assert.strictEqual((buyerAfter.reserve || []).length, 1, 'Juca entregue foi pra bolsa do comprador');
  assert.strictEqual(buyerAfter.reserve[0].id, 'juca', 'é o Juca na bolsa do comprador');
  delete process.env.RMT_OWNER_USER_ID;

  server.close();
  console.log('test-mafia-level: OK');
})().catch(e => { console.error(e); process.exit(1); });
