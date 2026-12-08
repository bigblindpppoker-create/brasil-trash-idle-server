// test-server-authority.js — testes das correções da análise geral
// 2026-12-07 (frente SERVIDOR): G3 VIP no servidor, G4/G7 autoridade
// do servidor (loot/boate/posto/RMT), G5/G6 validateSave rigoroso,
// G8 OAuth state, M9 entrega RMT real, M10 retry 502/503, M12 preço
// NaN/teto/membro em campo, M17 saveNow com retry + aviso visível,
// M18 initDb sem cache de falha, M19 serveGame com separador,
// M20 dev-login bloqueado sem NODE_ENV, m15/m16/m17/m21/m22/m23.
// Rodar: node test-server-authority.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const vm = require('vm');
const { execFileSync } = require('child_process');

// --- Isolamento: tudo temporário, envs ANTES de carregar o servidor ---
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'bti-authority-'));
const TEST_DB = path.join(TMP, 'test.db');
const GAME_DIR = path.join(TMP, 'game');
const GAME2_DIR = path.join(TMP, 'game2');
fs.mkdirSync(GAME_DIR, { recursive: true });
fs.mkdirSync(GAME2_DIR, { recursive: true });
fs.writeFileSync(path.join(GAME_DIR, 'index.html'), '<html><body>jogo</body></html>');
fs.writeFileSync(path.join(GAME2_DIR, 'secret.txt'), 'segredo');
process.env.DB_PATH = TEST_DB;
process.env.GAME_DIR = GAME_DIR;
process.env.DEV_LOGIN = '1';
process.env.NODE_ENV = 'development'; // M20: dev-login exige NODE_ENV fora de produção
process.env.GOOGLE_CLIENT_ID = 'fake-id.apps.googleusercontent.com';
process.env.GOOGLE_CLIENT_SECRET = 'fake-secret';
process.env.GOOGLE_REDIRECT_URI = 'http://127.0.0.1/callback';
process.env.PIX_ENABLED = '1'; // liga a compra p/ testar o fluxo RMT
process.env.PIX_KEY = 'teste-chave-pix';

const rules = require('./gameRules');
const db = require('./db');

// --- Save base válido (fundador Higor Nv. 21) ---
function baseSave(over = {}) {
  return Object.assign({
    name: 'Lucas', starterId: 'higor', level: 21, xp: 500, gold: 1234, kills: 42,
    tickets: 3, vip: false, hp: null, fighter: { id: 'higor' }, map: { id: 'parque' },
    equipped: [], inventory: [], potions: {}, revives: {}, recruits: [],
    charState: { higor: { level: 21, xp: 500, hp: null, rolledStats: { hp: 40, atk: 58, def: 39 }, baseStats: { hp: 36, atk: 56, def: 41 } } },
    rmtListings: [], buffs: {}, activeBuffs: [], bags: 0, sinceDrop: 0,
    autoPotions: true, potionThreshold: 70, autoLoot: false, autoRevive: false,
  }, over);
}

(async () => {
  // ============ 1. validateSave rigoroso (G5/G6, unidade) ============
  assert.deepStrictEqual(rules.validateSave(baseSave()), [], 'save legítimo passa');
  const forged = (mut) => { const s = baseSave(); mut(s); return rules.validateSave(s); };
  assert.ok(forged(s => { s.inventory.push({ name: 'Soco Inglês', bonus: 999999 }); }).length > 0, 'item +999999 rejeitado');
  assert.ok(forged(s => { s.equipped.push({ name: 'Cano de Ferro', bonus: 26 }, { name: 'Cano de Ferro', bonus: 26 }); }).length > 0, 'equipar o mesmo item 2x rejeitado');
  assert.ok(forged(s => { s.inventory.push({ name: 'Espada Lendária', bonus: 10 }); }).length > 0, 'item que não é drop rejeitado');
  assert.ok(forged(s => { s.potions['Poção Mágica'] = 5; }).length > 0, 'poção desconhecida rejeitada');
  assert.ok(forged(s => { s.potions.Cerveja = 100000; }).length > 0, 'poção acima do teto rejeitada');
  assert.ok(forged(s => { s.revives['Elixir'] = 1; }).length > 0, 'revive desconhecido rejeitado');
  assert.ok(forged(s => { s.recruits.push({ id: 'zelador', level: 10 }); }).length > 0, 'recruta desconhecido rejeitado');
  assert.ok(forged(s => { s.recruits.push({ id: 'daniel', level: 10 }, { id: 'daniel', level: 10 }); }).length > 0, 'recruta duplicado rejeitado');
  assert.ok(forged(s => { s.charState.higor.rolledStats.hp = 43; }).length > 0, 'rolledStats +7 (fora do ±6) rejeitado');
  assert.ok(forged(s => { s.charState.higor.rolledStats.hp = 29; }).length > 0, 'rolledStats -7 rejeitado');
  assert.ok(forged(s => { s.charState.higor.rolledStats.hp = 42; }).length === 0, 'rolledStats +6 aceito');
  assert.ok(forged(s => { s.charState.zelador = { level: 2, xp: 0 }; }).length > 0, 'charState de desconhecido rejeitado');
  assert.ok(forged(s => { s.hp = 99999; }).length > 0, 'hp acima do máximo rejeitado');
  assert.ok(forged(s => { s.kills = -1; }).length > 0, 'kills negativo rejeitado');
  assert.ok(forged(s => { s.gold = 1.5; }).length > 0, 'ouro fracionado rejeitado');
  assert.ok(forged(s => { s.fighter = { id: 'jorge' }; }).length > 0, 'fighter fora da equipe rejeitado');
  assert.ok(forged(s => { s.map = { id: 'atlantida' }; }).length > 0, 'mapa desconhecido rejeitado');
  assert.ok(forged(s => { s.activeBuffs = [{ id: 'godmode', expiresAt: 9999999999999 }]; }).length > 0, 'buff desconhecido rejeitado');
  assert.ok(forged(s => { s.activeBuffs = [{ id: 'aura', expiresAt: 'nunca' }]; }).length > 0, 'buff sem expiração numérica rejeitado');
  assert.ok(forged(s => { s.pendingRecruit = { id: 'macaca', rolledStats: { hp: 99, atk: 58, def: 48 } }; }).length > 0, 'pendingRecruit forjado rejeitado');
  assert.deepStrictEqual(rules.validateSave(baseSave({ pendingRecruit: { id: 'daniel', name: 'Daniel', rarity: 'comum', rolledStats: { hp: 36, atk: 28, def: 20 }, baseStats: { hp: 34, atk: 26, def: 18 } } })), [], 'pendingRecruit legítimo do servidor passa');
  // M7: Macaca Nv. 10 com anchor 1 = 92/41/66, igual ao cliente.
  const macaca = rules.RECRUIT_BY_ID.macaca;
  assert.strictEqual(rules.fighterHpForLevel(macaca, 10), 92);
  assert.strictEqual(rules.fighterDamageForLevel(macaca, 10), 41);
  assert.strictEqual(rules.fighterDefForLevel(macaca, 10), 66);
  // A lógica pura de expiração vive em vipPaidOrTrial; vipActive() hoje
  // retorna true para todos por causa do VIP_FREE_FOR_ALL temporário
  // (teste 2026-12-07) — ver test-vip-free.js.
  assert.strictEqual(rules.vipPaidOrTrial({ vipPaidUntil: Date.now() - 1000 }), false, 'VIP pago vencido não vale');
  assert.strictEqual(rules.vipPaidOrTrial({ vipTrialUntil: Date.now() + 1000 }), true, 'VIP trial vigente vale');
  console.log('1. validateSave rigoroso + catálogo de recrutas (M7): OK.');

  // ============ 2. API: servidor, logins e sessão ============
  const server = require('./server');
  await new Promise(r => server.listen(0, r));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;
  const raw = async (p, o) => fetch(base + p, o);
  const j = async (p, o) => { const r = await raw(p, o); return { s: r.status, h: r.headers, b: await r.json().catch(() => ({})) }; };
  const login = async (name) => {
    const r = await raw('/api/auth/dev-login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) });
    assert.strictEqual(r.status, 200, 'dev-login com NODE_ENV=development');
    const cookie = (r.headers.getSetCookie ? r.headers.getSetCookie()[0] : r.headers.get('set-cookie') || '').split(';')[0];
    const id = await db.userIdForToken(cookie.split('=')[1]);
    return { cookie, id };
  };
  const call = async (cookie, p, o) => {
    const r = await fetch(base + p, Object.assign({ headers: { Cookie: cookie, 'Content-Type': 'application/json' } }, o || {}));
    return { s: r.status, h: r.headers, b: await r.json().catch(() => ({})) };
  };
  const saveAs = async (cookie, save) => {
    const t = await call(cookie, '/api/save', { method: 'POST', body: JSON.stringify({ save }) });
    assert.strictEqual(t.s, 200, 'save aceito: ' + JSON.stringify(t.b));
    return t;
  };
  const getSave = async (cookie) => (await call(cookie, '/api/save')).b.save;

  const owner = await login('Dono');
  const alice = await login('Alice');
  const bruno = await login('Bruno');
  process.env.RMT_OWNER_USER_ID = owner.id; // dono = usuário Dono

  // m22: security headers em toda resposta.
  let t = await j('/api/health');
  assert.strictEqual(t.s, 200);
  assert.strictEqual(t.h.get('x-content-type-options'), 'nosniff');
  assert.strictEqual(t.h.get('x-frame-options'), 'SAMEORIGIN');
  assert.strictEqual(t.h.get('referrer-policy'), 'no-referrer');
  console.log('2. Security headers (m22): OK.');

  // ============ 3. VIP no servidor (G3) ============
  await saveAs(alice.cookie, baseSave({ vip: true, vipPaidUntil: Date.now() + 30 * 24 * 3600 * 1000, activeBuffs: [{ id: 'aura', expiresAt: Date.now() + 3600000 }] }));
  let sv = await getSave(alice.cookie);
  // TEMPORÁRIO (VIP_FREE_FOR_ALL, teste 2026-12-07): todo mundo tem VIP,
  // então o que prova que a forja foi descartada é o vipPaidUntil null —
  // o cliente não conseguiu se registrar como VIP pago.
  assert.strictEqual(sv.vip, true, 'VIP liberado geral no teste (não é a forja que vale)');
  assert.strictEqual(sv.vipPaidUntil, null, 'vipPaidUntil forjado é descartado');
  assert.deepStrictEqual(sv.activeBuffs, [], 'buff forjado do cliente é descartado (G6)');
  // Trial: 24 h, uma vez por conta.
  t = await call(alice.cookie, '/api/vip/trial', { method: 'POST', body: '{}' });
  assert.strictEqual(t.s, 200, JSON.stringify(t.b));
  assert.ok(t.b.vipTrialUntil > Date.now() + 23 * 3600 * 1000 && t.b.vipTrialUntil <= Date.now() + 24 * 3600 * 1000, 'trial dura 24 h');
  sv = await getSave(alice.cookie);
  assert.strictEqual(sv.vip, true, 'trial ativa o VIP');
  t = await call(alice.cookie, '/api/vip/trial', { method: 'POST', body: '{}' });
  assert.strictEqual(t.s, 400, 'segundo trial é barrado');
  // Um save do cliente com vip:false NÃO apaga o trial.
  await saveAs(alice.cookie, baseSave({ vip: false }));
  sv = await getSave(alice.cookie);
  assert.strictEqual(sv.vip, true, 'save do cliente não apaga VIP do servidor');
  // VIP pago concedido pelo dono; quem não é dono não concede.
  t = await call(alice.cookie, '/api/vip/grant', { method: 'POST', body: JSON.stringify({ userId: bruno.id, days: 30 }) });
  assert.strictEqual(t.s, 403, 'só o dono concede VIP pago');
  t = await call(owner.cookie, '/api/vip/grant', { method: 'POST', body: JSON.stringify({ userId: bruno.id, days: 30 }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t.b));
  assert.ok(t.b.vipPaidUntil > Date.now() + 29 * 24 * 3600 * 1000, 'VIP pago por 30 dias');
  sv = await getSave(bruno.cookie);
  assert.strictEqual(sv.vip, true, 'VIP pago vale no save');
  // Buff do Shop concedido pelo dono passa a valer no save.
  t = await call(owner.cookie, '/api/shop/grant-buff', { method: 'POST', body: JSON.stringify({ userId: bruno.id, buffId: 'aura', durationMs: 20 * 60000 }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t.b));
  sv = await getSave(bruno.cookie);
  assert.strictEqual(sv.activeBuffs.length, 1, 'buff concedido aparece no save');
  assert.strictEqual(sv.activeBuffs[0].id, 'aura');
  assert.ok(sv.activeBuffs[0].expiresAt > Date.now(), 'buff com expiração futura');
  t = await call(owner.cookie, '/api/shop/grant-buff', { method: 'POST', body: JSON.stringify({ userId: bruno.id, buffId: 'godmode', durationMs: 60000 }) });
  assert.strictEqual(t.s, 400, 'buff desconhecido é barrado');
  console.log('3. VIP no servidor (G3/G6): trial 24 h 1x, VIP pago do dono, buffs do servidor: OK.');

  // ============ 4. Loot autoritativo (G4/G7) ============
  t = await call(alice.cookie, '/api/event/loot', { method: 'POST', body: JSON.stringify({ mapId: 'vila' }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t.b)); // Alice tem save
  const noSaveUser = await login('SemSave');
  t = await call(noSaveUser.cookie, '/api/event/loot', { method: 'POST', body: JSON.stringify({ mapId: 'vila' }) });
  assert.strictEqual(t.s, 400, 'loot sem save é barrado');
  // Na Boate não rola nada.
  await saveAs(bruno.cookie, baseSave({ map: { id: 'boate' } }));
  t = await call(bruno.cookie, '/api/event/loot', { method: 'POST', body: JSON.stringify({}) });
  assert.deepStrictEqual([t.b.drop, t.b.ticket], [null, false], 'na Boate não cai drop nem ticket');
  // Determinístico: Math.random = 0.001 NÃO dá ticket sem Luvas
  // (1/1.200) nem com body.luvas=true forjado; COM Luvas do servidor dá (1/600).
  await saveAs(bruno.cookie, baseSave({ map: { id: 'vila' }, tickets: 0, sinceDrop: 5 }));
  const origRandom = Math.random;
  try {
    Math.random = () => 0.001;
    t = await call(bruno.cookie, '/api/event/loot', { method: 'POST', body: JSON.stringify({ luvas: true }) });
    assert.strictEqual(t.s, 200);
    assert.strictEqual(t.b.ticket, false, 'flag luvas do corpo é ignorada (G7)');
    assert.strictEqual(t.b.drop, null);
    sv = await getSave(bruno.cookie);
    assert.strictEqual(sv.sinceDrop, 6, 'sem drop, sinceDrop incrementa no save do servidor');
    // Concede Luvas no servidor e rola de novo: agora o ticket cai.
    await call(owner.cookie, '/api/shop/grant-buff', { method: 'POST', body: JSON.stringify({ userId: bruno.id, buffId: 'luvas', durationMs: 3600000 }) });
    t = await call(bruno.cookie, '/api/event/loot', { method: 'POST', body: JSON.stringify({}) });
    assert.strictEqual(t.b.ticket, true, 'com Luvas do servidor, ticket 1/600 cai');
    sv = await getSave(bruno.cookie);
    assert.strictEqual(sv.tickets, 1, 'ticket persistido no save');
    // Math.random = 0: drop + ticket garantidos e persistidos.
    Math.random = () => 0;
    t = await call(bruno.cookie, '/api/event/loot', { method: 'POST', body: JSON.stringify({}) });
    assert.deepStrictEqual(t.b.drop, { name: 'Taco de Sinuca Rachado', bonus: 30 });
    assert.strictEqual(t.b.ticket, true);
    sv = await getSave(bruno.cookie);
    assert.ok(sv.inventory.some(i => i.name === 'Taco de Sinuca Rachado' && i.bonus === 30), 'drop persistido no inventário');
    assert.strictEqual(sv.sinceDrop, 0, 'drop zera sinceDrop');
  } finally { Math.random = origRandom; }
  console.log('4. Loot autoritativo (G4/G7): flag do cliente ignorada, Luvas do servidor valem, drop/ticket persistem: OK.');

  // ============ 5. Boate: entrar, sair, aceitar/recusar (G4) ============
  await saveAs(bruno.cookie, baseSave({ level: 20, xp: 0, tickets: 1, map: { id: 'parque' } }));
  // O corpo é ignorado: mesmo mandando level 99, vale o save (Nv. 20, 1 ticket).
  // Luvas na Boate (decisão do Lucas, 2026-12-08): o Bruno ganhou Luvas
  // no item 4 e elas ainda estão ativas — sem confirmar a perda, 403 e
  // nenhum ticket é gasto; confirmando, entra e PERDE as Luvas na hora.
  t = await call(bruno.cookie, '/api/event/boate-enter', { method: 'POST', body: JSON.stringify({ level: 99, tickets: 99 }) });
  assert.strictEqual(t.s, 403, 'de Luvas sem confirmar a perda, não entra: ' + JSON.stringify(t.b));
  assert.strictEqual(t.b.luvasActive, true, 'resposta sinaliza Luvas ativas');
  sv = await getSave(bruno.cookie);
  assert.strictEqual(sv.tickets, 1, 'nenhum ticket gasto na barragem das Luvas');
  t = await call(bruno.cookie, '/api/event/boate-enter', { method: 'POST', body: JSON.stringify({ level: 99, tickets: 99, forfeitGloves: true }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t.b));
  assert.strictEqual(t.b.tickets, 0, 'entrada consome 1 ticket no servidor');
  assert.strictEqual(t.b.glovesForfeited, true, 'entrada confirmada perde as Luvas');
  sv = await getSave(bruno.cookie);
  assert.ok(!sv.activeBuffs.some(b => b.id === 'luvas'), 'Luvas sumiram do save ao entrar na Boate');
  t = await call(bruno.cookie, '/api/event/boate-enter', { method: 'POST', body: JSON.stringify({}) });
  assert.strictEqual(t.s, 403, 'sem ticket, não entra');
  // Saída antes dos 12 min: sem recruta, sem pendente.
  t = await call(bruno.cookie, '/api/event/boate-exit', { method: 'POST', body: JSON.stringify({ stayedMs: 60 * 1000 }) });
  assert.strictEqual(t.s, 200);
  assert.strictEqual(t.b.recruit, null);
  // Saída vitoriosa determinística (random 0 -> primeiro do pool: daniel).
  try {
    Math.random = () => 0;
    t = await call(bruno.cookie, '/api/event/boate-exit', { method: 'POST', body: JSON.stringify({ stayedMs: 12 * 60 * 1000 }) });
    assert.strictEqual(t.s, 200, JSON.stringify(t.b));
    assert.strictEqual(t.b.recruit.id, 'daniel', 'recruta rolado no servidor');
    assert.ok(Math.abs(t.b.recruit.rolledStats.hp - 34) <= 6, 'stats sorteados no servidor dentro do ±6');
    sv = await getSave(bruno.cookie);
    assert.strictEqual(sv.pendingRecruit.id, 'daniel', 'recruta fica pendente, não entra direto na equipe');
    assert.deepStrictEqual(sv.recruits, [], 'equipe ainda sem o recruta antes de aceitar');
    // Segunda saída devolve o mesmo pendente, sem rolar outro.
    t = await call(bruno.cookie, '/api/event/boate-exit', { method: 'POST', body: JSON.stringify({ stayedMs: 12 * 60 * 1000 }) });
    assert.strictEqual(t.b.recruit.id, 'daniel');
    assert.strictEqual(t.b.pending, true);
    // Recusar limpa o pendente sem entrar na equipe.
    t = await call(bruno.cookie, '/api/event/boate-recruit-decline', { method: 'POST', body: '{}' });
    assert.strictEqual(t.s, 200);
    sv = await getSave(bruno.cookie);
    assert.strictEqual(sv.pendingRecruit, null);
    assert.deepStrictEqual(sv.recruits, []);
    // Nova saída: daniel continua no pool (não entrou na equipe) e o
    // random 0 pega o 1º do pool de novo.
    t = await call(bruno.cookie, '/api/event/boate-exit', { method: 'POST', body: JSON.stringify({ stayedMs: 12 * 60 * 1000 }) });
    assert.strictEqual(t.b.recruit.id, 'daniel');
    // Aceitar: entra na equipe com os stats do servidor.
    const rolled = t.b.recruit.rolledStats;
    t = await call(bruno.cookie, '/api/event/boate-recruit-accept', { method: 'POST', body: '{}' });
    assert.strictEqual(t.s, 200, JSON.stringify(t.b));
    sv = await getSave(bruno.cookie);
    assert.strictEqual(sv.recruits.length, 1);
    assert.strictEqual(sv.recruits[0].id, 'daniel');
    assert.deepStrictEqual(sv.charState.daniel.rolledStats, rolled, 'stats aceitos são os sorteados pelo servidor');
    assert.strictEqual(sv.pendingRecruit, null);
    // Aceitar de novo sem pendente: 400.
    t = await call(bruno.cookie, '/api/event/boate-recruit-accept', { method: 'POST', body: '{}' });
    assert.strictEqual(t.s, 400);
  } finally { Math.random = origRandom; }
  console.log('5. Boate autoritativa (G4): ticket consumido, recruta rolado no servidor, aceitar/recusar: OK.');

  // ============ 6. Posto: custo pelo nível do FUNDADOR (M3) ============
  const postoSave = baseSave({
    level: 10, xp: 0, gold: 1000, fighter: { id: 'daniel' }, map: { id: 'vila' },
    recruits: [{ id: 'daniel', level: 10 }],
    charState: {
      higor: { level: 20, xp: 0, hp: 5, rolledStats: { hp: 40, atk: 58, def: 39 } },
      daniel: { level: 10, xp: 0, hp: 3, rolledStats: { hp: 36, atk: 28, def: 20 } },
    },
  });
  await saveAs(bruno.cookie, postoSave);
  t = await call(bruno.cookie, '/api/event/posto-heal', { method: 'POST', body: JSON.stringify({ level: 10, gold: 999999 }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t.b));
  assert.strictEqual(t.b.cost, 250, 'custo pelo fundador Nv. 20, não pelo recruta Nv. 10 em campo');
  assert.strictEqual(t.b.soro, false);
  assert.strictEqual(t.b.gold, 750, 'cura paga descontada no servidor');
  sv = await getSave(bruno.cookie);
  assert.strictEqual(sv.hp, null, 'equipe curada');
  assert.strictEqual(sv.charState.daniel.hp, null);
  // Sem ouro: Soro, sem cobrar.
  await saveAs(bruno.cookie, baseSave({ level: 20, xp: 0, gold: 100, map: { id: 'parque' }, charState: { higor: { level: 20, xp: 0, hp: 5, rolledStats: { hp: 40, atk: 58, def: 39 } } } }));
  t = await call(bruno.cookie, '/api/event/posto-heal', { method: 'POST', body: JSON.stringify({}) });
  assert.deepStrictEqual(t.b, { ok: true, cost: 250, soro: true, gold: 100 });
  console.log('6. Posto autoritativo (M3/G7): custo pelo fundador, Soro e desconto no servidor: OK.');

  // ============ 7. RMT: anúncio, reserva, entrega, cancelamentos (M9/M12/m20) ============
  const seller = await login('Vendedor2');
  const buyer = await login('Comprador2');
  const sellerSave = baseSave({
    level: 35, xp: 0,
    inventory: [{ name: 'Cano de Ferro', bonus: 26 }, { name: 'Soco Inglês', bonus: 15 }],
    recruits: [{ id: 'daniel', level: 10 }, { id: 'paulao', level: 10 }, { id: 'ana', level: 10 }, { id: 'roberto', level: 10 }],
    // 6º na bolsa (Juca): sem ele, anunciar membro é barrado pela
    // trava de 6 no total (decisão do Lucas, 2026-12-08).
    reserve: [{ id: 'juca', level: 10 }],
    charState: {
      higor: { level: 35, xp: 0, hp: null, rolledStats: { hp: 40, atk: 58, def: 39 } },
      daniel: { level: 10, xp: 0, hp: null, rolledStats: { hp: 36, atk: 28, def: 20 } },
      paulao: { level: 10, xp: 0, hp: null },
      ana: { level: 10, xp: 0, hp: null },
      roberto: { level: 10, xp: 0, hp: null },
      juca: { level: 10, xp: 0, hp: null },
    },
  });
  // Regra de anúncio do RMT (decisão do Lucas, 2026-12-08): máfia
  // Nv. 35+ e equipe fechada com 5 — fundador Nv. 35 + 4 recrutas
  // Nv. 10 — e 6 personagens no total pra anunciar membro.
  await saveAs(seller.cookie, sellerSave);
  await saveAs(buyer.cookie, baseSave({ starterId: 'lucas', fighter: { id: 'lucas' }, level: 2, xp: 0, charState: { lucas: { level: 2, xp: 0, hp: null, rolledStats: { hp: 50, atk: 52, def: 54 } } } }));
  // Preço NaN e acima do teto.
  t = await call(seller.cookie, '/api/rmt/announce', { method: 'POST', body: JSON.stringify({ kind: 'item', name: 'Cano de Ferro', pricePix: 'abc' , sellerPixKey: 'vendedor@pix'}) });
  assert.strictEqual(t.s, 400, 'preço NaN barrado (M12)');
  t = await call(seller.cookie, '/api/rmt/announce', { method: 'POST', body: JSON.stringify({ kind: 'item', name: 'Cano de Ferro', pricePix: 5001 , sellerPixKey: 'vendedor@pix'}) });
  assert.strictEqual(t.s, 400, 'preço acima de R$ 5.000 barrado (M12)');
  t = await call(seller.cookie, '/api/rmt/announce', { method: 'POST', body: JSON.stringify({ kind: 'item', name: 'Cano de Ferro', pricePix: 5000 , sellerPixKey: 'vendedor@pix'}) });
  assert.strictEqual(t.s, 200, 'preço no teto (R$ 5.000) passa: ' + JSON.stringify(t.b));
  const listingTet = t.b.id;
  // Anúncio duplicado do mesmo item.
  t = await call(seller.cookie, '/api/rmt/announce', { method: 'POST', body: JSON.stringify({ kind: 'item', name: 'Cano de Ferro', pricePix: 100 , sellerPixKey: 'vendedor@pix'}) });
  assert.strictEqual(t.s, 400, 'anúncio duplicado barrado');
  // Item sem ter na mochila.
  t = await call(seller.cookie, '/api/rmt/announce', { method: 'POST', body: JSON.stringify({ kind: 'item', name: 'Taser', pricePix: 100 , sellerPixKey: 'vendedor@pix'}) });
  assert.strictEqual(t.s, 400, 'anunciar item que não tem é barrado');
  // Item equipado.
  await saveAs(seller.cookie, baseSave({
    level: 35, xp: 0, inventory: [{ name: 'Soco Inglês', bonus: 15 }], equipped: [{ name: 'Soco Inglês', bonus: 15 }],
    recruits: [{ id: 'daniel', level: 10 }, { id: 'paulao', level: 10 }, { id: 'ana', level: 10 }, { id: 'roberto', level: 10 }],
    charState: {
      higor: { level: 35, xp: 0, hp: null, rolledStats: { hp: 40, atk: 58, def: 39 } },
      daniel: { level: 10, xp: 0, hp: null, rolledStats: { hp: 36, atk: 28, def: 20 } },
      paulao: { level: 10, xp: 0, hp: null },
      ana: { level: 10, xp: 0, hp: null },
      roberto: { level: 10, xp: 0, hp: null },
    },
  }));
  t = await call(seller.cookie, '/api/rmt/announce', { method: 'POST', body: JSON.stringify({ kind: 'item', name: 'Soco Inglês', pricePix: 100 , sellerPixKey: 'vendedor@pix'}) });
  assert.strictEqual(t.s, 400, 'item equipado não anuncia');
  // Membro em campo. (Nível da máfia = nível do jogador em campo:
  // precisa estar Nv. 35 pra passar do gate do RMT e chegar na
  // checagem de "membro em campo" — com Nv. 10 o gate barra antes.)
  await saveAs(seller.cookie, baseSave({
    level: 35, xp: 0, fighter: { id: 'daniel' },
    recruits: [{ id: 'daniel', level: 10 }, { id: 'paulao', level: 10 }, { id: 'ana', level: 10 }, { id: 'roberto', level: 10 }],
    reserve: [{ id: 'juca', level: 10 }],
    charState: {
      higor: { level: 35, xp: 0, hp: null, rolledStats: { hp: 40, atk: 58, def: 39 } },
      daniel: { level: 10, xp: 0, hp: null, rolledStats: { hp: 36, atk: 28, def: 20 } },
      paulao: { level: 10, xp: 0, hp: null },
      ana: { level: 10, xp: 0, hp: null },
      roberto: { level: 10, xp: 0, hp: null },
      juca: { level: 10, xp: 0, hp: null },
    },
  }));
  t = await call(seller.cookie, '/api/rmt/announce', { method: 'POST', body: JSON.stringify({ kind: 'member', name: 'Daniel', memberId: 'daniel', pricePix: 100 , sellerPixKey: 'vendedor@pix'}) });
  assert.strictEqual(t.s, 400, 'membro em campo não anuncia (M12)');
  // Membro fora de campo: anuncia, reserva, cancela e volta.
  await saveAs(seller.cookie, sellerSave);
  t = await call(seller.cookie, '/api/rmt/announce', { method: 'POST', body: JSON.stringify({ kind: 'member', name: 'Daniel', memberId: 'daniel', pricePix: 250 , sellerPixKey: 'vendedor@pix'}) });
  assert.strictEqual(t.s, 200, JSON.stringify(t.b));
  const memberListing = t.b.id;
  sv = await getSave(seller.cookie);
  assert.deepStrictEqual(sv.recruits.map(r => r.id), ['paulao', 'ana', 'roberto'], 'membro reservado sai da equipe ao anunciar (sobram os outros 3)');
  assert.strictEqual(sv.charState.daniel, undefined, 'estado do membro reservado sai do save');
  t = await call(seller.cookie, '/api/rmt/cancel-listing', { method: 'POST', body: JSON.stringify({ listingId: memberListing }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t.b));
  sv = await getSave(seller.cookie);
  assert.strictEqual(sv.recruits.length, 4, 'cancelar devolve o membro à equipe');
  assert.strictEqual(sv.charState.daniel.level, 10, 'estado do membro volta junto');
  assert.strictEqual((await db.getListingById(memberListing)).status, 'cancelled');
  // Fluxo completo com Pix ligado: anuncia -> compra -> pago -> entregue -> repasse.
  await saveAs(seller.cookie, sellerSave);
  t = await call(seller.cookie, '/api/rmt/announce', { method: 'POST', body: JSON.stringify({ kind: 'member', name: 'Daniel', memberId: 'daniel', pricePix: 250, sellerPixKey: 'vendedor2@pix' }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t.b));
  const saleListing = t.b.id;
  t = await call(seller.cookie, '/api/rmt/buy', { method: 'POST', body: JSON.stringify({ listingId: saleListing }) });
  assert.strictEqual(t.s, 400, 'não compra o próprio anúncio');
  t = await call(buyer.cookie, '/api/rmt/buy', { method: 'POST', body: JSON.stringify({ listingId: saleListing }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t.b));
  const saleId = t.b.saleId;
  assert.strictEqual(t.b.sellerAmount, 225, 'vendedor recebe 90% de R$ 250');
  t = await call(owner.cookie, `/api/rmt/sale/${saleId}/mark-paid`, { method: 'POST', body: JSON.stringify({ paidAmount: 250, paymentRef: 'E2E-AUTH-250' }) });
  assert.strictEqual(t.s, 200);
  t = await call(owner.cookie, `/api/rmt/sale/${saleId}/mark-delivered`, { method: 'POST', body: '{}' });
  assert.strictEqual(t.s, 200, JSON.stringify(t.b));
  sv = await getSave(buyer.cookie);
  assert.strictEqual(sv.recruits.length, 1, 'entrega transfere o membro ao comprador (M9)');
  assert.strictEqual(sv.recruits[0].id, 'daniel');
  assert.strictEqual(sv.charState.daniel.level, 10, 'estado do membro vai junto na entrega');
  sv = await getSave(seller.cookie);
  assert.deepStrictEqual(sv.recruits.map(r => r.id), ['paulao', 'ana', 'roberto'], 'vendedor não fica com o membro após a entrega (sobram os outros 3)');
  assert.strictEqual((await db.getListingById(saleListing)).status, 'sold');
  // Cancelar venda (m20): anuncia outro item, compra, cancela — item volta.
  // (Usa o Soco Inglês: o Cano de Ferro ainda tem o anúncio de R$ 5.000 aberto.)
  // O vendedor ficou com a equipe 4/5 depois de vender o Daniel: volta
  // com a equipe completa (regra de anúncio: máfia 35+ e equipe fechada).
  await saveAs(seller.cookie, sellerSave);
  t = await call(seller.cookie, '/api/rmt/announce', { method: 'POST', body: JSON.stringify({ kind: 'item', name: 'Soco Inglês', pricePix: 100 , sellerPixKey: 'vendedor@pix'}) });
  assert.strictEqual(t.s, 200, JSON.stringify(t.b));
  const cancelListing = t.b.id;
  t = await call(buyer.cookie, '/api/rmt/buy', { method: 'POST', body: JSON.stringify({ listingId: cancelListing }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t.b));
  const saleId2 = t.b.saleId;
  t = await call(owner.cookie, `/api/rmt/sale/${saleId2}/cancel`, { method: 'POST', body: '{}' });
  assert.strictEqual(t.s, 200, JSON.stringify(t.b));
  assert.strictEqual(t.b.status, 'cancelado');
  sv = await getSave(seller.cookie);
  assert.ok(sv.inventory.some(i => i.name === 'Soco Inglês'), 'cancelar a venda devolve o item ao vendedor');
  assert.strictEqual((await db.getListingById(cancelListing)).status, 'cancelled');
  // Cancelar venda já entregue não pode.
  t = await call(owner.cookie, `/api/rmt/sale/${saleId}/cancel`, { method: 'POST', body: '{}' });
  assert.strictEqual(t.s, 400, 'venda entregue não cancela');
  console.log('7. RMT (M9/M12/m20): reserva, entrega real, teto de preço, membro em campo, cancelamentos: OK.');

  // ============ 8. OAuth: state, erro e code vazio (G8/m21) ============
  // O callback com code falso chegaria ao Google de verdade: o teste
  // intercepta SÓ as chamadas ao Google (resposta 400 fake) e deixa
  // as chamadas ao servidor local passarem — sem depender de rede.
  const realFetch = global.fetch;
  global.fetch = async (url, opts) => {
    if (String(url).includes('oauth2.googleapis.com')) {
      return { ok: false, status: 400, json: async () => ({ error: 'invalid_grant' }) };
    }
    return realFetch(url, opts);
  };
  const noRedirect = await raw('/api/auth/google', { redirect: 'manual' });
  assert.strictEqual(noRedirect.status, 302);
  const loc = noRedirect.headers.get('location') || '';
  assert.ok(loc.includes('accounts.google.com'), 'redirect p/ Google');
  const state = new URL(loc).searchParams.get('state');
  assert.ok(state && state.length >= 16, 'state gerado');
  const cb = async (q) => { const r = await raw('/api/auth/google/callback' + q, { redirect: 'manual' }); return { s: r.status, loc: r.headers.get('location') || '' }; };
  let c = await cb('');
  assert.strictEqual(c.s, 302); assert.strictEqual(c.loc, '/?login=erro', 'callback sem state volta p/ login com erro');
  c = await cb('?error=access_denied&state=' + state);
  assert.strictEqual(c.loc, '/?login=erro', 'erro do Google volta p/ login com erro');
  c = await cb('?state=' + state + '&code=');
  assert.strictEqual(c.loc, '/?login=erro', 'code vazio volta p/ login com erro');
  // State só vale uma vez: reutilizar o mesmo dá erro.
  const loc2 = (await raw('/api/auth/google', { redirect: 'manual' })).headers.get('location');
  const state2 = new URL(loc2).searchParams.get('state');
  c = await cb('?state=' + state2 + '&code=codigo-falso');
  assert.strictEqual(c.loc, '/?login=erro', 'code inválido volta p/ login com erro (sem expor detalhe)');
  c = await cb('?state=' + state2 + '&code=codigo-falso');
  assert.strictEqual(c.loc, '/?login=erro', 'state reutilizado é barrado');
  global.fetch = realFetch; // devolve o fetch real p/ o resto do teste
  console.log('8. OAuth state (G8/m21): sem state, erro do Google, code vazio e reuso barrados: OK.');

  // ============ 9. M19: serveGame com separador de diretório ============
  const getRaw = (p) => new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: p }, (res) => {
      let b = ''; res.on('data', (d) => { b += d; }); res.on('end', () => resolve({ s: res.statusCode, b }));
    }).on('error', reject);
  });
  let g = await getRaw('/');
  assert.strictEqual(g.s, 200, 'jogo servido do GAME_DIR');
  g = await getRaw('/../game2/secret.txt');
  assert.strictEqual(g.s, 403, 'diretório irmão com mesmo prefixo (game2) é barrado (M19)');
  assert.ok(!g.b.includes('segredo'), 'conteúdo do irmão não vaza');
  console.log('9. serveGame com separador (M19): OK.');

  // ============ 10. Estáticos: m15/m16/m17/m21 + M11 registrado ============
  const clientJs = fs.readFileSync(path.join(__dirname, 'client.js'), 'utf8');
  const serverJs = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
  const renderYaml = fs.readFileSync(path.join(__dirname, '..', 'render.yaml'), 'utf8');
  assert.ok(clientJs.includes('  6. SESSÃO PERSISTENTE'), 'm15: cabeçalho do client.js numerado sem pular o 6');
  assert.ok(clientJs.includes(' 10. ERRO DE LOGIN'), 'm15: cabeçalho numerado até 10');
  assert.ok(clientJs.includes('stopImmediatePropagation'), 'm23: googleBtn usa stopImmediatePropagation');
  assert.ok(!serverJs.includes('zero dependências'), 'm16: server.js não diz mais "zero dependências"');
  assert.ok(!serverJs.includes('error: e.message'), 'm21: nenhum erro expõe e.message no JSON');
  assert.ok(renderYaml.includes('name: brasil-trash-idle-server'), 'm17: render.yaml com o nome real do serviço');
  assert.ok(renderYaml.includes('plan: free'), 'm17: render.yaml com o plano real do banco (Free)');
  assert.ok(!fs.existsSync(path.join(__dirname, 'brasil-trash-idle.db')), 'm19: SQLite de dev removido do repo local');
  const html = fs.readFileSync(path.join(__dirname, '..', 'game', 'index.html'), 'utf8');
  assert.ok(!html.includes('testCaravanaDialog'), 'M11: testCaravanaDialog removido do index.html');
  console.log('10. Estáticos (m15/m16/m17/m21/m23) + M11 registrado p/ balanceamento: OK.');

  // ============ 11. M10: loadSave retenta 502/503 (vm, sem navegador) ============
  const CLIENT = clientJs;
  function runClientScenario(fetchImpl) {
    return new Promise((resolve) => {
      let startGameCalled = 0; let fetchCalls = 0;
      const sandbox = {
        console, setInterval: () => 0, setTimeout, clearTimeout,
        Blob: class { constructor(parts) { this.parts = parts; } },
        navigator: {}, window: null, document: null, Promise,
      };
      sandbox.window = sandbox;
      sandbox.window.addEventListener = () => {};
      sandbox.document = {
        _listeners: {},
        addEventListener(ev, fn) { (this._listeners[ev] = this._listeners[ev] || []).push(fn); },
        getElementById(id) { return id === 'googleBtn' ? { addEventListener() {} } : null; },
        querySelectorAll() { return []; },
        querySelector() { return { appendChild() {} }; },
        createElement() { return { style: {}, remove() {} }; },
        body: { appendChild() {} },
      };
      sandbox.fetch = async (path, opts) => { fetchCalls++; return fetchImpl(fetchCalls, path, opts); };
      sandbox.S = { name: '', fighter: null, map: { id: 'parque' }, level: 2, xp: 0, hp: null, gold: 0, kills: 0, vip: false, tickets: 0, equipped: [], inventory: [], potions: {}, revives: {}, recruits: [], rmtListings: [], buffs: {}, activeBuffs: [], bags: 0, sinceDrop: 0, paused: false, autoPotions: true, potionThreshold: 70, autoLoot: false, autoRevive: false, starterId: null, charState: {} };
      sandbox.MAPS = [{ id: 'parque', name: 'Cracolândia' }];
      sandbox.FIGHTERS = [{ id: 'higor', name: 'Higor', stats: { hp: 36, atk: 56, def: 41 }, dmg: 14 }];
      sandbox.imgs = {};
      sandbox.recruitById = () => null;
      sandbox.fieldObjForMember = (id) => { const f = sandbox.FIGHTERS.find((x) => x.id === id); return f ? Object.assign({}, f) : null; };
      sandbox.acquireInstance = (obj) => obj;
      sandbox.playerMaxHp = () => 100;
      sandbox.saveFieldState = () => {};
      sandbox.startGame = () => { startGameCalled++; };
      sandbox.show = () => {};
      vm.createContext(sandbox);
      vm.runInContext(CLIENT, sandbox);
      sandbox.document._listeners.DOMContentLoaded.forEach((fn) => fn());
      setTimeout(() => resolve({ startGameCalled, fetchCalls, BTI: sandbox.BTI, S: sandbox.S }), 9000);
    });
  }
  const SAVE = baseSave();
  let r = await runClientScenario(async (n) => {
    if (n <= 2) return { ok: false, status: 502, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ save: SAVE }) };
  });
  assert.strictEqual(r.fetchCalls, 3, 'M10: 502 2x + sucesso = 3 chamadas');
  assert.strictEqual(r.startGameCalled, 1, 'M10: entra no jogo após o retry do 502');
  r = await runClientScenario(async () => ({ ok: false, status: 500, json: async () => ({}) }));
  assert.strictEqual(r.fetchCalls, 1, 'M10: 500 não retenta (só 502/503/504)');
  assert.strictEqual(r.startGameCalled, 0);
  console.log('11. loadSave retenta 502/503 (M10): OK.');

  // ============ 12. M17: saveNow com retry + aviso visível ============
  async function runSaveNowScenario(failTimes) {
    return new Promise((resolve) => {
      let postCalls = 0;
      const createdEls = [];
      const sandbox = {
        console, setInterval: () => 0, setTimeout, clearTimeout,
        Blob: class { constructor(parts) { this.parts = parts; } },
        navigator: {}, window: null, document: null, Promise,
      };
      sandbox.window = sandbox;
      sandbox.window.addEventListener = () => {};
      sandbox.document = {
        _listeners: {},
        addEventListener(ev, fn) { (this._listeners[ev] = this._listeners[ev] || []).push(fn); },
        getElementById(id) { return id === 'googleBtn' ? { addEventListener() {} } : null; },
        querySelectorAll() { return []; },
        querySelector() { return { appendChild() {} }; },
        createElement(tag) { const el = { tagName: tag, style: {}, textContent: '', removed: false, remove() { this.removed = true; } }; createdEls.push(el); return el; },
        body: { appendChild(el) { el.appended = true; } },
      };
      sandbox.fetch = async (path, opts) => {
        if (opts && opts.method === 'POST') {
          postCalls++;
          if (postCalls <= failTimes) throw new Error('rede fora');
          return { ok: true, status: 200, json: async () => ({ ok: true }) };
        }
        return { ok: true, status: 200, json: async () => ({ save: SAVE }) };
      };
      sandbox.S = { name: '', fighter: { id: 'higor' }, map: { id: 'parque' }, level: 2, xp: 0, hp: null, gold: 0, kills: 0, vip: false, tickets: 0, equipped: [], inventory: [], potions: {}, revives: {}, recruits: [], rmtListings: [], buffs: {}, activeBuffs: [], bags: 0, sinceDrop: 0, paused: false, autoPotions: true, potionThreshold: 70, autoLoot: false, autoRevive: false, starterId: null, charState: {} };
      sandbox.MAPS = [{ id: 'parque', name: 'Cracolândia' }];
      sandbox.FIGHTERS = [{ id: 'higor', name: 'Higor', stats: { hp: 36, atk: 56, def: 41 }, dmg: 14 }];
      sandbox.imgs = {};
      sandbox.recruitById = () => null;
      sandbox.fieldObjForMember = (id) => { const f = sandbox.FIGHTERS.find((x) => x.id === id); return f ? Object.assign({}, f) : null; };
      sandbox.acquireInstance = (obj) => obj;
      sandbox.playerMaxHp = () => 100;
      sandbox.saveFieldState = () => {};
      sandbox.startGame = () => {};
      sandbox.show = () => {};
      vm.createContext(sandbox);
      vm.runInContext(CLIENT, sandbox);
      sandbox.document._listeners.DOMContentLoaded.forEach((fn) => fn());
      setTimeout(async () => {
        const ok = await sandbox.BTI.saveNow();
        resolve({ ok, postCalls, badge: createdEls.find((e) => e.id === 'serverSaveFail') || null });
      }, 500);
    });
  }
  r = await runSaveNowScenario(2);
  assert.strictEqual(r.ok, true, 'M17: save retenta e dá certo na 3ª tentativa');
  assert.strictEqual(r.postCalls, 3);
  assert.ok(!r.badge || r.badge.removed, 'M17: aviso some após o save dar certo');
  r = await runSaveNowScenario(99);
  assert.strictEqual(r.ok, false, 'M17: após 5 tentativas, saveNow devolve false');
  assert.strictEqual(r.postCalls, 5, 'M17: 5 tentativas no total');
  assert.ok(r.badge && !r.badge.removed && r.badge.textContent.includes('save falhou'), 'M17: aviso visível de falha fica na tela');
  console.log('12. saveNow com retry + aviso visível (M17): OK.');

  // ============ 13. M18: initDb não cacheia falha (processo filho) ============
  const badDir = path.join(TMP, 'banco-quebrado');
  fs.mkdirSync(badDir);
  const m18 = execFileSync('node', ['-e', `
    const db = require(${JSON.stringify(path.join(__dirname, 'db.js'))});
    (async () => {
      const p1 = db.initDb();
      const r1 = await p1.catch(() => 'rejected');
      const p2 = db.initDb();
      if (p1 === p2) { console.error('initDb devolveu a MESMA promise após a falha'); process.exit(1); }
      const r2 = await p2.catch(() => 'rejected');
      if (r1 !== 'rejected' || r2 !== 'rejected') { console.error('initDb deveria rejeitar com DB_PATH inválido'); process.exit(1); }
      console.log('M18: falha não fica cacheada (nova promise na 2ª chamada)');
    })();
  `], { encoding: 'utf8', env: Object.assign({}, process.env, { DB_PATH: badDir }), timeout: 15000 });
  assert.ok(m18.includes('M18'), m18);
  console.log('13. initDb sem cache de falha (M18): OK.');

  // ============ 14. M20: dev-login sem NODE_ENV é produção ============
  const devLoginScript = `
    const server = require(${JSON.stringify(path.join(__dirname, 'server.js'))});
    (async () => {
      await new Promise((r) => server.listen(0, r));
      const port = server.address().port;
      const res = await fetch('http://127.0.0.1:' + port + '/api/auth/dev-login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'X' }) });
      console.log('DEVLOGIN:' + res.status);
      server.close();
    })();
  `;
  const m20prod = execFileSync('node', ['-e', devLoginScript], {
    encoding: 'utf8',
    // Sem NODE_ENV no ambiente do filho (delete, não undefined):
    // ausência conta como produção e o dev-login é 403.
    env: (() => { const e = Object.assign({}, process.env, { DEV_LOGIN: '1', DB_PATH: path.join(TMP, 'm20-prod.db') }); delete e.NODE_ENV; return e; })(),
    timeout: 15000,
  });
  assert.ok(m20prod.includes('DEVLOGIN:403'), 'M20: sem NODE_ENV (conta como produção), dev-login é 403: ' + m20prod);
  const m20dev = execFileSync('node', ['-e', devLoginScript], {
    encoding: 'utf8',
    env: Object.assign({}, process.env, { DEV_LOGIN: '1', NODE_ENV: 'development', DB_PATH: path.join(TMP, 'm20-dev.db') }),
    timeout: 15000,
  });
  assert.ok(m20dev.includes('DEVLOGIN:200'), 'M20: com NODE_ENV=development, dev-login é 200: ' + m20dev);
  console.log('14. dev-login bloqueado sem NODE_ENV (M20): OK.');

  // ============ 15. m22: rate limiting (por último: 429 trava o IP) ============
  const many = await Promise.all(Array.from({ length: 301 }, () => raw('/api/health')));
  const statuses = many.map((x) => x.status);
  const n429 = statuses.filter((s) => s === 429).length;
  const n200 = statuses.filter((s) => s === 200).length;
  assert.ok(n429 >= 1, 'rate limiting: ao menos 1 resposta 429 na rajada');
  assert.ok(n200 >= 200, 'rate limiting: a maioria passa antes do teto');
  console.log(`15. Rate limiting (m22): ${n200} OK + ${n429} com 429 na rajada de 301: OK.`);

  server.close();
  fs.rmSync(TMP, { recursive: true, force: true });
  console.log('TODOS OS TESTES DE AUTORIDADE DO SERVIDOR PASSARAM.');
})().catch((e) => { console.error('FALHA:', e); try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {} process.exit(1); });
