// test-boate-luvas.js — armadilhas da Boate (decisões do Lucas, 2026-12-08):
// 1. Luvas na Boate: entrar com Luvas de Saque ativas PERDE as Luvas na
//    hora — e só entra se o player confirmar a perda (forfeitGloves).
//    Sem confirmação, o servidor barra (403) e NENHUM ticket é gasto.
// 2. Cadeado continua sendo o nível de quem está em campo; dentro da
//    Boate, membro do banco com Nv. < 20 fica inclicável (trava no
//    switchFieldMember + cadeado no renderTeam — checado por texto aqui,
//    porque o DOM do jogo não roda em Node).
// 3. Recusar recruta QUEIMA o pity da 5ª saída — manter assim (sem
//    mudança): o contador já zerou no sorteio; recusar não o devolve.
// Rodar: node test-boate-luvas.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'bti-boate-luvas-'));
const TEST_DB = path.join(TMP, 'test.db');
const GAME_DIR = path.join(TMP, 'game');
fs.mkdirSync(GAME_DIR, { recursive: true });
fs.writeFileSync(path.join(GAME_DIR, 'index.html'), '<html><body>jogo</body></html>');
process.env.DB_PATH = TEST_DB;
process.env.GAME_DIR = GAME_DIR;
process.env.DEV_LOGIN = '1';
process.env.NODE_ENV = 'development';
process.env.GOOGLE_CLIENT_ID = 'fake-id.apps.googleusercontent.com';
process.env.GOOGLE_CLIENT_SECRET = 'fake-secret';
process.env.GOOGLE_REDIRECT_URI = 'http://127.0.0.1/callback';

const db = require('./db');

function baseSave(over = {}) {
  return Object.assign({
    name: 'Lucas', starterId: 'lucas', level: 20, xp: 0, gold: 1000, kills: 0,
    tickets: 1, vip: false, hp: null, fighter: { id: 'lucas' }, map: { id: 'parque' },
    equipped: [], inventory: [], potions: {}, revives: {}, recruits: [],
    charState: { lucas: { level: 20, xp: 0, hp: null, rolledStats: { hp: 46, atk: 48, def: 50 }, baseStats: { hp: 46, atk: 48, def: 50 } } },
    rmtListings: [], buffs: {}, activeBuffs: [], bags: 0, sinceDrop: 0,
    autoPotions: true, potionThreshold: 70, autoLoot: false, autoRevive: false,
  }, over);
}

(async () => {
  const server = require('./server');
  await new Promise(r => server.listen(0, r));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;
  const call = async (cookie, p, o) => {
    const r = await fetch(base + p, Object.assign({ headers: { Cookie: cookie, 'Content-Type': 'application/json' } }, o || {}));
    return { s: r.status, b: await r.json().catch(() => ({})) };
  };
  const login = async (name) => {
    const r = await fetch(base + '/api/auth/dev-login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) });
    assert.strictEqual(r.status, 200, 'dev-login');
    const cookie = (r.headers.getSetCookie ? r.headers.getSetCookie()[0] : r.headers.get('set-cookie') || '').split(';')[0];
    return { cookie };
  };
  const saveAs = async (cookie, save) => {
    const t = await call(cookie, '/api/save', { method: 'POST', body: JSON.stringify({ save }) });
    assert.strictEqual(t.s, 200, 'save aceito: ' + JSON.stringify(t.b));
  };
  const getSave = async (cookie) => (await call(cookie, '/api/save')).b.save;
  // Buffs só entram no save pelo servidor (POST /api/save descarta os
  // buffs do cliente): ativar pelo /api/shop/activate-buff, como o jogo.
  const activateBuff = async (cookie, buffId, durationMs) => {
    const t = await call(cookie, '/api/shop/activate-buff', { method: 'POST', body: JSON.stringify({ buffId, durationMs }) });
    assert.strictEqual(t.s, 200, 'buff ativado: ' + JSON.stringify(t.b));
  };
  const enter = (cookie, body) => call(cookie, '/api/event/boate-enter', { method: 'POST', body: JSON.stringify(body || {}) });

  const player = await login('Lucas');
  const rules = require('./gameRules');

  // ============ 1. Luvas ativas sem confirmação: 403, ticket intacto ============
  await saveAs(player.cookie, baseSave({ tickets: 1 }));
  await activateBuff(player.cookie, 'luvas', 3600000);
  let t = await enter(player.cookie, {});
  assert.strictEqual(t.s, 403, 'entrar de Luvas sem confirmar é barrado: ' + JSON.stringify(t.b));
  assert.strictEqual(t.b.luvasActive, true, 'resposta sinaliza Luvas ativas');
  let sv = await getSave(player.cookie);
  assert.strictEqual(sv.tickets, 1, 'nenhum ticket gasto na barragem');
  assert.ok(sv.activeBuffs.some(b => b.id === 'luvas'), 'Luvas continuam ativas após a barragem');
  console.log('1. Luvas ativas sem confirmação: 403, ticket intacto, Luvas mantidas: OK.');

  // ============ 2. Luvas ativas COM confirmação: entra e perde as Luvas ============
  t = await enter(player.cookie, { forfeitGloves: true });
  assert.strictEqual(t.s, 200, 'entrar confirmando a perda passa: ' + JSON.stringify(t.b));
  assert.strictEqual(t.b.tickets, 0, 'entrada consome 1 ticket');
  assert.strictEqual(t.b.glovesForfeited, true, 'resposta marca a perda das Luvas');
  sv = await getSave(player.cookie);
  assert.ok(!sv.activeBuffs.some(b => b.id === 'luvas'), 'Luvas sumiram do save ao entrar');
  assert.strictEqual(sv.buffs.luvas, 1, 'contagem histórica de compras não é apagada');
  console.log('2. Luvas ativas com confirmação: entra, gasta 1 ticket e PERDE as Luvas: OK.');

  // ============ 3. Luvas + Aura: só as Luvas caem, a Aura fica ============
  await saveAs(player.cookie, baseSave({ tickets: 1 }));
  await activateBuff(player.cookie, 'luvas', 3600000);
  await activateBuff(player.cookie, 'aura', 1200000);
  t = await enter(player.cookie, { forfeitGloves: true });
  assert.strictEqual(t.s, 200, JSON.stringify(t.b));
  sv = await getSave(player.cookie);
  assert.ok(!sv.activeBuffs.some(b => b.id === 'luvas'), 'Luvas perdidas');
  assert.ok(sv.activeBuffs.some(b => b.id === 'aura'), 'Aura continua ativa — só as Luvas se perdem');
  console.log('3. Luvas + Aura: entra perdendo só as Luvas, Aura fica: OK.');

  // ============ 4. Sem Luvas: entra normal; Luva vencida não conta ============
  await saveAs(player.cookie, baseSave({ tickets: 1 }));
  t = await enter(player.cookie, {});
  assert.strictEqual(t.s, 200, JSON.stringify(t.b));
  assert.strictEqual(t.b.glovesForfeited, false, 'sem Luvas, nada a perder');
  // Luva vencida não é "ativa": buffActiveIn + prune a descartam.
  assert.strictEqual(rules.buffActiveIn({ activeBuffs: [{ id: 'luvas', expiresAt: Date.now() - 1000 }] }, 'luvas'), false, 'Luva vencida não está ativa');
  assert.deepStrictEqual(rules.pruneBuffs([{ id: 'luvas', expiresAt: Date.now() - 1000 }]), [], 'prune tira Luva vencida');
  console.log('4. Sem Luvas / Luva vencida: entra normal sem confirmar nada: OK.');

  // ============ 5. Item 3 — recusar recruta QUEIMA o pity (manter) ============
  await saveAs(player.cookie, baseSave({ tickets: 1, recruitPity: 4 }));
  const origRandom = Math.random;
  try {
    Math.random = () => 0; // sorteio determinístico
    t = await call(player.cookie, '/api/event/boate-exit', { method: 'POST', body: JSON.stringify({ stayedMs: 12 * 60 * 1000 }) });
    assert.strictEqual(t.s, 200, JSON.stringify(t.b));
    assert.ok(t.b.recruit, 'com pity 4, a saída garante um recruta');
    sv = await getSave(player.cookie);
    assert.strictEqual(sv.recruitPity, 0, 'pity zerou no sorteio (antes de aceitar/recusar)');
    t = await call(player.cookie, '/api/event/boate-recruit-decline', { method: 'POST', body: '{}' });
    assert.strictEqual(t.s, 200, JSON.stringify(t.b));
    sv = await getSave(player.cookie);
    assert.strictEqual(sv.pendingRecruit, null, 'recusar limpa o pendente');
    assert.strictEqual(sv.recruitPity, 0, 'recusar NÃO devolve o pity — continua queimado');
    assert.deepStrictEqual(sv.recruits, [], 'recusado não entra na equipe');
  } finally { Math.random = origRandom; }
  console.log('5. Recusar recruta queima o pity da 5ª saída (mantido): OK.');

  // ============ 6. Cliente: aviso, guarda da troca e textos ============
  const html = fs.readFileSync(path.join(__dirname, '..', 'game', 'index.html'), 'utf8');
  const clientJs = fs.readFileSync(path.join(__dirname, 'client.js'), 'utf8');
  assert.ok(html.includes('id="boateGlovesWarn"'), 'janela de aviso tem o parágrafo das Luvas');
  assert.ok(html.includes('Entrar e PERDER as Luvas'), 'botão de confirmar vira "Entrar e PERDER as Luvas"');
  assert.ok(html.includes('function showBoateWarnDialog'), 'aviso das Luvas abre pela showBoateWarnDialog');
  assert.ok(clientJs.includes('forfeitGloves'), 'BTI.enterBoate manda forfeitGloves ao servidor');
  assert.ok(clientJs.includes('glovesForfeited'), 'BTI.enterBoate tira as Luvas do S ao perder');
  assert.ok(html.includes('Na Boate só dá pra trocar pra quem já é Nv. 20'), 'switchFieldMember barra troca pra Nv. < 20 dentro da Boate');
  assert.ok(html.includes('🔒 Nv. 20'), 'renderTeam mostra cadeado no membro Nv. < 20 dentro da Boate');
  assert.ok(!html.includes('não travam a Boate') && !html.includes('não bloqueiam a entrada na Boate'), 'nenhum texto velho dizendo que as Luvas não travam/bloqueiam a Boate');
  assert.ok(html.includes('não entram na Boate'), 'regra nova escrita: Luvas não entram na Boate');
  console.log('6. Cliente: aviso das Luvas, guarda da troca Nv. 20 e textos atualizados: OK.');

  server.close();
  fs.rmSync(TMP, { recursive: true, force: true });
  console.log('TODOS OS TESTES DAS ARMADILHAS DA BOATE PASSARAM.');
})().catch((e) => { console.error('FALHA:', e); try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {} process.exit(1); });
