// test-choose-after-login.js — testa a decisão de tela inicial do client.js:
//   1. sessão válida + save com fundador -> startGame (entra direto no jogo)
//   2. sessão válida + sem save        -> show('chooseScreen') (escolha do fundador)
//   3. sem sessão (401)                 -> nem startGame nem show (fica no login)
// Rodar: node test-choose-after-login.js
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

function runScenario(saveResponse) {
  return new Promise((resolve) => {
    let startGameCalled = 0;
    const shown = [];
    const sandbox = {
      console, setInterval: () => 0, setTimeout: (fn) => 0,
      Blob: class { constructor(parts) { this.parts = parts; } },
      navigator: {}, window: null, document: null,
    };
    sandbox.window = sandbox;
    sandbox.window.addEventListener = () => {};
    sandbox.document = {
      _listeners: {},
      addEventListener(ev, fn) { (this._listeners[ev] = this._listeners[ev] || []).push(fn); },
      getElementById(id) { return id === 'googleBtn' ? { addEventListener() {} } : null; },
      querySelectorAll() { return []; },
    };
    sandbox.fetch = async (path) => {
      if (path !== '/api/save') throw new Error('fetch inesperado: ' + path);
      if (saveResponse === '401') return { ok: false, status: 401, json: async () => ({ error: 'sem sessão' }) };
      return { ok: true, status: 200, json: async () => ({ save: saveResponse }) };
    };
    sandbox.S = { name: '', fighter: null, map: MAPS[0], level: 2, xp: 0, hp: null, gold: 0, kills: 0, vip: false, tickets: 0, equipped: [], inventory: [], potions: {}, revives: {}, recruits: [], rmtListings: [], buffs: {}, activeBuffs: [], bags: 0, sinceDrop: 0, paused: false, autoPotions: true, potionThreshold: 70, autoLoot: false, autoRevive: false, starterId: null, charState: {} };
    sandbox.MAPS = MAPS;
    sandbox.FIGHTERS = FIGHTERS;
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
    setTimeout(() => resolve({ startGameCalled, shown }), 100);
  });
}

(async () => {
  // 1. Com fundador: entra direto no jogo, não mostra a escolha.
  let r = await runScenario(SAVE);
  assert.strictEqual(r.startGameCalled, 1, 'cenário 1: startGame deve ser chamado 1x');
  assert.deepStrictEqual(r.shown, [], 'cenário 1: não deve mostrar chooseScreen');
  // 2. Logado sem save: cai direto na escolha do fundador, não entra no jogo.
  r = await runScenario(null);
  assert.strictEqual(r.startGameCalled, 0, 'cenário 2: startGame não deve ser chamado');
  assert.deepStrictEqual(r.shown, ['chooseScreen'], 'cenário 2: deve mostrar chooseScreen 1x');
  // 3. Sem sessão: fica no login — nem jogo, nem escolha.
  r = await runScenario('401');
  assert.strictEqual(r.startGameCalled, 0, 'cenário 3: startGame não deve ser chamado');
  assert.deepStrictEqual(r.shown, [], 'cenário 3: não deve mostrar nenhuma tela (fica no login)');
  console.log('Escolha do fundador após login: TODOS OS TESTES PASSARAM.');
})();
