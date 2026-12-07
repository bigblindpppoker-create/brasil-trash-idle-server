// test-session-retry.js — testa as correções de sessão e entrada no mapa:
//   1. fetch do /api/save falha 2x (servidor gratuito acordando) e depois
//      devolve o save com fundador -> startGame é chamado 1x (retry funcionou).
//   2. fetch falha sempre -> após 6 tentativas, fica no login (sem startGame).
//   3. fetch devolve 401 de primeira -> NÃO retenta (1 chamada só), fica no login.
//   4. game/index.html não tem mais o fundo verde #14210f do loop.
//   5. server.js emite o cookie de sessão com Secure + Max-Age (30 dias).
// Rodar: node test-session-retry.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

const CLIENT = fs.readFileSync(__dirname + '/client.js', 'utf8');
const SAVE = {
  name: 'Lucas', starterId: 'higor', level: 21, xp: 500, gold: 1234, kills: 42,
  tickets: 3, vip: false, hp: null, fighter: { id: 'higor' }, map: { id: 'parque' },
  equipped: [], inventory: [], potions: {}, revives: {}, recruits: [],
  charState: { higor: { level: 21, xp: 500, hp: null, rolledStats: { hp: 40, atk: 58, def: 39 }, baseStats: { hp: 36, atk: 56, def: 41 } } },
  rmtListings: [], buffs: {}, activeBuffs: [], bags: 0, sinceDrop: 0,
  autoPotions: true, potionThreshold: 70, autoLoot: false, autoRevive: false,
};
const FIGHTERS = [{ id: 'higor', name: 'Higor', stats: { hp: 36, atk: 56, def: 41 }, dmg: 14 }];
const MAPS = [{ id: 'parque', name: 'Cracolândia' }];

function runScenario(fetchImpl) {
  return new Promise((resolve) => {
    let startGameCalled = 0;
    const shown = [];
    let fetchCalls = 0;
    const sandbox = {
      console, setInterval: () => 0, setTimeout, clearTimeout,
      Blob: class { constructor(parts) { this.parts = parts; } },
      navigator: {}, window: null, document: null,
      Promise,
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
    };
    sandbox.fetch = async (path) => { fetchCalls++; return fetchImpl(fetchCalls); };
    sandbox.S = { name: '', fighter: null, map: MAPS[0], level: 2, xp: 0, hp: null, gold: 0, kills: 0, vip: false, tickets: 0, equipped: [], inventory: [], potions: {}, revives: {}, recruits: [], rmtListings: [], buffs: {}, activeBuffs: [], bags: 0, sinceDrop: 0, paused: false, autoPotions: true, potionThreshold: 70, autoLoot: false, autoRevive: false, starterId: null, charState: {} };
    sandbox.MAPS = MAPS;
    sandbox.FIGHTERS = FIGHTERS;
    sandbox.imgs = {};
    sandbox.recruitById = () => null;
    sandbox.fieldObjForMember = (id) => {
      const f = FIGHTERS.find((x) => x.id === id);
      return f ? Object.assign({}, f, { stats: (sandbox.S.charState[id] && sandbox.S.charState[id].rolledStats) || f.stats }) : null;
    };
    sandbox.acquireInstance = (obj) => obj;
    sandbox.playerMaxHp = () => 100;
    sandbox.saveFieldState = () => {};
    sandbox.startGame = () => { startGameCalled++; };
    sandbox.show = (id) => { shown.push(id); };
    vm.createContext(sandbox);
    vm.runInContext(CLIENT, sandbox);
    sandbox.document._listeners.DOMContentLoaded.forEach((fn) => fn());
    // Retry total: 1+2+4+8+8 = 23 s no pior caso; cenário 1 resolve em ~3 s.
    setTimeout(() => resolve({ startGameCalled, shown, fetchCalls }), 26000);
  });
}

(async () => {
  // 1. Falha 2x, depois o save: entra no jogo.
  let r = await runScenario(async (n) => {
    if (n <= 2) throw new Error('fetch failed — servidor acordando');
    return { ok: true, status: 200, json: async () => ({ save: SAVE }) };
  });
  assert.strictEqual(r.fetchCalls, 3, 'cenário 1: 3 tentativas (2 falhas + sucesso)');
  assert.strictEqual(r.startGameCalled, 1, 'cenário 1: startGame 1x após o retry');
  assert.deepStrictEqual(r.shown, [], 'cenário 1: não mostra chooseScreen');

  // 3. 401 imediato: sem retry.
  r = await runScenario(async () => ({ ok: false, status: 401, json: async () => ({ error: 'sem sessão' }) }));
  assert.strictEqual(r.fetchCalls, 1, 'cenário 3: 401 não retenta');
  assert.strictEqual(r.startGameCalled, 0, 'cenário 3: não entra no jogo');
  assert.deepStrictEqual(r.shown, [], 'cenário 3: fica no login');

  // 4. Sem o verde #14210f no jogo.
  const html = fs.readFileSync(__dirname + '/../game/index.html', 'utf8');
  assert.ok(!html.includes('#14210f'), 'cenário 4: #14210f não pode restar no index.html');

  // 5. Cookie com Secure + Max-Age.
  const serverJs = fs.readFileSync(__dirname + '/server.js', 'utf8');
  assert.ok(serverJs.includes('HttpOnly; Secure; Path=/; SameSite=Lax; Max-Age='), 'cenário 5: cookie precisa ter Secure + Max-Age');

  // 2. Falha sempre: 6 tentativas e fica no login (lento: ~23 s).
  r = await runScenario(async () => { throw new Error('rede fora'); });
  assert.strictEqual(r.fetchCalls, 6, 'cenário 2: 6 tentativas no total');
  assert.strictEqual(r.startGameCalled, 0, 'cenário 2: não entra no jogo');
  assert.deepStrictEqual(r.shown, [], 'cenário 2: fica no login');

  console.log('Sessão persistente + entrada sem flash verde: TODOS OS TESTES PASSARAM.');
})();
