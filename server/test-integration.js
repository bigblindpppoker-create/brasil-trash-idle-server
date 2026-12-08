// test-integration.js — integração front<->servidor (G4) feita pelo
// coordenador: loot-batch, pity persistido no servidor, recruta no
// nível do fundador, Posto pelo nível máximo da equipe, lista RMT
// enriquecida, HTML servido com a fiação BTI e sem restos de teste.
// Roda contra um servidor local com DEV_LOGIN=1 e SQLite temporário.
'use strict';
const assert = require('node:assert');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DEV_LOGIN = '1';
process.env.NODE_ENV = 'development';
// Banco ISOLADO por execução (tmp + pid), igual ao test-rmt-pix.js:
// o arquivo fixo test-integration.db no repo causava "readonly
// database" intermitente quando uma execução anterior deixava o
// arquivo (ou um processo órfão) para trás.
process.env.DB_PATH = path.join(os.tmpdir(), `test-integration-${process.pid}.db`);
try { fs.unlinkSync(process.env.DB_PATH); } catch {}
process.env.GAME_DIR = path.join(__dirname, '..', 'game');

const server = require('./server.js');
const rules = require('./gameRules');

function req(port, method, url, cookie, body) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, method, path: url, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) } }, (res) => {
      let d = '';
      res.on('data', (c) => { d += c; });
      res.on('end', () => { let b = {}; try { b = JSON.parse(d); } catch {} resolve({ s: res.statusCode, b, headers: res.headers, raw: d }); });
    });
    r.on('error', reject);
    r.end(body ? JSON.stringify(body) : undefined);
  });
}

async function main() {
  await new Promise((ok) => server.listen(0, ok));
  const port = server.address().port;
  const call = (cookie, url, opts = {}) => req(port, opts.method || 'GET', url, cookie, opts.body);
  async function login(name) {
    const t = await call(null, '/api/auth/dev-login', { method: 'POST', body: { name } });
    assert.strictEqual(t.s, 200, JSON.stringify(t.b));
    const cookie = (t.headers['set-cookie'] || [''])[0].split(';')[0];
    const me = await call(cookie, '/api/save');
    assert.strictEqual(me.s, 200);
    return { cookie, id: null };
  }
  // userId é necessário p/ grant-buff: lê do banco via save do dono.
  const owner = await login('Dono');
  const alice = await login('Alice');
  const bob = await login('Bob');

  function baseSave(over = {}) {
    return Object.assign({
      starterId: 'lucas', name: 'Alice', level: 20, xp: 0, gold: 10000, kills: 0,
      tickets: 0, vip: false, equipped: [], inventory: [], potions: {}, revives: {},
      recruits: [], charState: { lucas: { level: 20, xp: 0, hp: null, rolledStats: { hp: 46, atk: 48, def: 50 } } },
      map: { id: 'vila' }, fighter: { id: 'lucas' }, sinceDrop: 0, recruitPity: 0,
      hp: null, activeBuffs: [], buffs: {},
    }, over);
  }
  async function saveAs(cookie, save) {
    const t = await call(cookie, '/api/save', { method: 'POST', body: { save } });
    assert.strictEqual(t.s, 200, JSON.stringify(t.b));
  }
  async function getSave(cookie) {
    const t = await call(cookie, '/api/save');
    assert.strictEqual(t.s, 200);
    return t.b.save;
  }

  // --- 1. loot-batch: rola N saques no servidor, com pity ---
  await saveAs(alice.cookie, baseSave({ sinceDrop: 11999 }));
  let t = await call(alice.cookie, '/api/event/loot-batch', { method: 'POST', body: { count: 3, mapId: 'vila' } });
  assert.strictEqual(t.s, 200, JSON.stringify(t.b));
  assert.ok(Array.isArray(t.b.drops) && typeof t.b.tickets === 'number');
  let sv = await getSave(alice.cookie);
  assert.strictEqual(sv.sinceDrop, t.b.sinceDrop, 'sinceDrop do lote persiste no save');
  // count=0 não rola nada; mapId inválido no corpo cai no mapa do save (mesmo fallback do loot)
  t = await call(alice.cookie, '/api/event/loot-batch', { method: 'POST', body: { count: 0 } });
  assert.strictEqual(t.s, 200);
  t = await call(alice.cookie, '/api/event/loot-batch', { method: 'POST', body: { count: 5, mapId: 'mapa-falso' } });
  assert.strictEqual(t.s, 200, 'mapId inválido no corpo usa o mapa do save');
  // Pity determinístico: sinceDrop 12000 => chance 1/12000; random 0.00005 < 1/12000 cai
  const origRandom = Math.random;
  try {
    await saveAs(alice.cookie, baseSave({ sinceDrop: 12000, inventory: [] }));
    Math.random = () => 0.00005;
    t = await call(alice.cookie, '/api/event/loot', { method: 'POST', body: { mapId: 'vila' } });
    assert.strictEqual(t.s, 200);
    assert.ok(t.b.drop && t.b.drop.name === 'Taco de Sinuca Rachado', 'pity 1/12000 aplicado no servidor: ' + JSON.stringify(t.b));
    sv = await getSave(alice.cookie);
    assert.strictEqual(sv.sinceDrop, 0, 'drop zera sinceDrop');
  } finally { Math.random = origRandom; }
  console.log('1. loot-batch + pity no servidor: OK.');

  // --- 2. boate-exit persiste recruitPity; 5ª saída garante ---
  await saveAs(bob.cookie, baseSave({ tickets: 5, recruitPity: 4, level: 25, charState: { lucas: { level: 25, xp: 0, hp: null, rolledStats: { hp: 46, atk: 48, def: 50 } } } }));
  t = await call(bob.cookie, '/api/event/boate-exit', { method: 'POST', body: { stayedMs: 12 * 60 * 1000 } });
  assert.strictEqual(t.s, 200, JSON.stringify(t.b));
  assert.ok(t.b.recruit, 'com pity 4, a 5ª saída garante um recruta: ' + JSON.stringify(t.b));
  sv = await getSave(bob.cookie);
  assert.strictEqual(sv.recruitPity, 0, 'recruta zerou o pity no save');
  assert.ok(sv.pendingRecruit && sv.pendingRecruit.id === t.b.recruit.id, 'pendente guardado no save');
  // Sem recruta, o pity incrementa e persiste (usuário novo, sem pendente).
  const carol = await login('Carol');
  await saveAs(carol.cookie, baseSave({ tickets: 5, recruitPity: 0, level: 25, charState: { lucas: { level: 25, xp: 0, hp: null, rolledStats: { hp: 46, atk: 48, def: 50 } } } }));
  Math.random = () => 0.99; // não cai no sorteio
  try {
    t = await call(carol.cookie, '/api/event/boate-exit', { method: 'POST', body: { stayedMs: 12 * 60 * 1000 } });
    assert.strictEqual(t.b.recruit, null);
    sv = await getSave(carol.cookie);
    assert.strictEqual(sv.recruitPity, 1, 'saída sem recruta soma 1 no pity do save');
  } finally { Math.random = origRandom; }
  console.log('2. boate-exit persiste recruitPity (garantia na 5ª): OK.');

  // --- 3. aceitar recruta: entra no Nv. 10 (não no nível do fundador) ---
  await saveAs(bob.cookie, baseSave({ tickets: 5, recruitPity: 4, level: 25, charState: { lucas: { level: 25, xp: 0, hp: null, rolledStats: { hp: 46, atk: 48, def: 50 } } } }));
  t = await call(bob.cookie, '/api/event/boate-exit', { method: 'POST', body: { stayedMs: 12 * 60 * 1000 } });
  assert.ok(t.b.recruit, JSON.stringify(t.b));
  t = await call(bob.cookie, '/api/event/boate-recruit-accept', { method: 'POST', body: {} });
  assert.strictEqual(t.s, 200, JSON.stringify(t.b));
  sv = await getSave(bob.cookie);
  const rid = t.b.recruit.id;
  assert.strictEqual(sv.recruits[0].level, 10, 'recruta entrou no Nv. 10, não no nível do fundador');
  assert.strictEqual(sv.charState[rid].level, 10);
  assert.strictEqual(sv.pendingRecruit, null, 'pendente limpo ao aceitar');
  console.log('3. recruta aceito no Nv. 10: OK.');

  // --- 4. Posto: custo pelo nível MÁXIMO da equipe ---
  // Fundador Nv. 20 + recruta Nv. 25 => custo 250 (nível máx. 25 > 15).
  // Com fundador Nv. 20 sozinho também 250; o caso que fecha a burla é
  // o inverso: o custo NUNCA usa o lutador em campo — salva com fighter
  // recruta Nv. 10 em campo e o custo segue pelo nível máximo (25).
  await saveAs(alice.cookie, baseSave({
    level: 20, gold: 1000,
    recruits: [{ id: 'daniel', name: 'Daniel', level: 25 }],
    charState: {
      lucas: { level: 20, xp: 0, hp: 10, rolledStats: { hp: 46, atk: 48, def: 50 } },
      daniel: { level: 25, xp: 0, hp: 5, rolledStats: { hp: 34, atk: 26, def: 18 } },
    },
    fighter: { id: 'daniel' },
  }));
  t = await call(alice.cookie, '/api/event/posto-heal', { method: 'POST', body: {} });
  assert.strictEqual(t.s, 200, JSON.stringify(t.b));
  assert.strictEqual(t.b.cost, 250, 'custo pelo nível máximo (25), não pelo lutador em campo');
  sv = await getSave(alice.cookie);
  assert.strictEqual(sv.gold, 750, '250 de ouro cobrados no servidor');
  assert.strictEqual(sv.charState.lucas.hp, null, 'equipe curada no servidor');
  console.log('4. Posto cobra pelo nível máximo da equipe: OK.');

  // --- 5. RMT: lista enriquecida (mine + detalhes) ---
  // Regra de anúncio do RMT (decisão do Lucas, 2026-12-08): máfia
  // Nv. 35+ e equipe fechada com 5 — fundador Nv. 35 + 4 recrutas Nv. 10.
  await saveAs(alice.cookie, baseSave({
    level: 35, inventory: [{ name: 'Soco Inglês', bonus: 15 }], gold: 5000,
    recruits: [{ id: 'daniel', name: 'Daniel', level: 10 }, { id: 'paulao', name: 'Paulão', level: 10 }, { id: 'ana', name: 'Ana', level: 10 }, { id: 'roberto', name: 'Roberto', level: 10 }],
    charState: { lucas: { level: 35, xp: 0, hp: null, rolledStats: { hp: 46, atk: 48, def: 50 } }, daniel: { level: 10, xp: 0 }, paulao: { level: 10, xp: 0 }, ana: { level: 10, xp: 0 }, roberto: { level: 10, xp: 0 } },
  }));
  t = await call(alice.cookie, '/api/rmt/announce', { method: 'POST', body: { kind: 'item', name: 'Soco Inglês', pricePix: 100, sellerPixKey: 'alice@pix' } });
  assert.strictEqual(t.s, 200, JSON.stringify(t.b));
  const listingId = t.b.id;
  t = await call(bob.cookie, '/api/rmt/list');
  assert.strictEqual(t.s, 200);
  assert.strictEqual(t.b.listings.length, 1);
  const row = t.b.listings[0];
  assert.strictEqual(row.mine, false, 'anúncio da Alice não é meu pro Bob');
  assert.strictEqual(row.bonus, 15, 'bônus do item na lista');
  assert.strictEqual(row.price, 100);
  t = await call(alice.cookie, '/api/rmt/list');
  assert.strictEqual(t.b.listings[0].mine, true, 'anúncio é meu pra Alice');
  // cancelar devolve a reserva
  t = await call(alice.cookie, '/api/rmt/cancel-listing', { method: 'POST', body: { listingId } });
  assert.strictEqual(t.s, 200, JSON.stringify(t.b));
  sv = await getSave(alice.cookie);
  assert.ok(sv.inventory.some((i) => i.name === 'Soco Inglês'), 'cancelar devolve o item à mochila');
  console.log('5. RMT lista enriquecida + cancelamento com reserva: OK.');

  // --- 6. HTML servido: fiação BTI presente, sem restos de teste ---
  const htmlRes = await call(null, '/?x=integration');
  assert.strictEqual(htmlRes.s, 200);
  const html = htmlRes.raw;
  ['BTI.loot', 'BTI.lootBatch', 'BTI.enterBoate', 'BTI.exitBoate', 'BTI.acceptRecruit',
   'BTI.postoHeal', 'BTI.announce', 'BTI.listRmt', 'BTI.trialVip', 'enterBoateNow',
   'rollDropLocal', 'finishAwayFarm'].forEach((mark) => assert.ok(html.includes(mark), 'HTML servido sem a marca: ' + mark));
  assert.ok(!html.includes('testCaravanaDialog'), 'testCaravanaDialog fora do HTML servido');
  assert.ok(!html.includes('boateTestTicketBtn'), 'botão de ticket de teste fora do HTML servido');
  assert.ok(!html.includes('#14210f'), 'flash verde fora do HTML servido');
  const clientRes = await call(null, '/server/client.js');
  assert.ok(clientRes.raw.includes('lootBatch'), 'client.js sem lootBatch');
  assert.ok(clientRes.raw.includes('pendingRecruit'), 'client.js sem reabertura de pendente');
  console.log('6. HTML servido com fiação BTI e sem restos de teste: OK.');

  // --- 7. loot: cadeado por nível + teto do lote ---
  // Jogador Nv. 2 não rola loot de mapa Nv. 10 (nem lote): 403 com blocked.
  await saveAs(alice.cookie, baseSave({ level: 2, map: { id: 'parque' }, charState: { lucas: { level: 2, xp: 0, hp: null, rolledStats: { hp: 46, atk: 48, def: 50 } } } }));
  t = await call(alice.cookie, '/api/event/loot', { method: 'POST', body: { mapId: 'vila' } });
  assert.strictEqual(t.s, 403, 'loot de mapa Nv. 10 com jogador Nv. 2 é barrado: ' + JSON.stringify(t.b));
  assert.strictEqual(t.b.blocked, true, 'bloqueio marcado para o cliente não cair no sorteio local');
  t = await call(alice.cookie, '/api/event/loot-batch', { method: 'POST', body: { count: 3, mapId: 'vila' } });
  assert.strictEqual(t.s, 403, 'lote de mapa Nv. 10 com jogador Nv. 2 é barrado');
  // No mapa Nv. 1 o mesmo jogador rola normal.
  t = await call(alice.cookie, '/api/event/loot', { method: 'POST', body: { mapId: 'parque' } });
  assert.strictEqual(t.s, 200, JSON.stringify(t.b));
  // Teto do lote: count 500 com sorte garantido rola só 200 (o farm
  // oculto envia ~42 por chamada; acima de 200 é abuso/forjado).
  await saveAs(alice.cookie, baseSave({ level: 20, sinceDrop: 0, inventory: [] }));
  try {
    Math.random = () => 0;
    t = await call(alice.cookie, '/api/event/loot-batch', { method: 'POST', body: { count: 500, mapId: 'vila' } });
    assert.strictEqual(t.s, 200, JSON.stringify(t.b));
    assert.strictEqual(t.b.drops.length, 200, 'lote limitado a 200 saques: ' + t.b.drops.length);
    assert.strictEqual(t.b.tickets, 200, 'tickets do lote limitado acompanham o teto');
  } finally { Math.random = origRandom; }
  console.log('7. loot com cadeado por nível (403) + teto de 200 no lote: OK.');

  server.close();
  for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(process.env.DB_PATH + suffix); } catch {} }
  console.log('TODOS OS TESTES DE INTEGRAÇÃO PASSARAM.');
}
main().catch((e) => { console.error(e); try { server.close(); } catch {} process.exit(1); });
