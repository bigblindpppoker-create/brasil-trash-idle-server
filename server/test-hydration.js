// test-hydration.js — testa client.js (hidratação + auto-entrada) sem
// navegador: um DOM mínimo em Node + as funções do jogo simuladas.
// Rodar: node test-hydration.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

const SAVE = {
  name: 'Lucas', starterId: 'higor', level: 21, xp: 500, gold: 1234, kills: 42,
  tickets: 3, vip: false, hp: null,
  fighter: { id: 'higor' },
  map: { id: 'vila' },
  equipped: [{ name: 'Garrafa Quebrada de Boteco', bonus: 42, owner: 'higor' }],
  inventory: [{ name: 'Soco Inglês', bonus: 15 }],
  potions: { Cerveja: 2 }, revives: { 'Água': 1 },
  recruits: [{ id: 'daniel', level: 12, hpPct: 80 }],
  charState: {
    higor: { level: 21, xp: 500, hp: null, rolledStats: { hp: 40, atk: 58, def: 39 }, baseStats: { hp: 36, atk: 56, def: 41 }, roll: { hp: 4, atk: 2, def: -2 } },
    daniel: { level: 12, xp: 100, hp: 30, rolledStats: { hp: 36, atk: 28, def: 20 }, baseStats: { hp: 34, atk: 26, def: 18 }, roll: { hp: 2, atk: 2, def: 2 } },
  },
  rmtListings: [], buffs: {}, activeBuffs: [], bags: 0, sinceDrop: 0,
  autoPotions: true, potionThreshold: 70, autoLoot: true, autoRevive: false,
};

// --- Jogo simulado (só o que client.js usa) ---
const FIGHTERS = [{ id: 'higor', name: 'Higor', stats: { hp: 36, atk: 56, def: 41 }, dmg: 14 }];
const MAPS = [{ id: 'parque', name: 'Cracolândia' }, { id: 'vila', name: 'Jardim Ângela' }];
const RECRUITS = [{ id: 'daniel', name: 'Daniel', stats: { hp: 34, atk: 26, def: 18 } }];
let startGameCalled = 0;
let saveFieldStateCalled = 0;

const sandbox = {
  console,
  setInterval: () => 0,
  setTimeout: (fn) => 0,
  Blob: class { constructor(parts) { this.parts = parts; } },
  navigator: {},
  window: null,
  document: null,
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
  if (path === '/api/save') return { ok: true, json: async () => ({ save: SAVE }) };
  throw new Error('fetch inesperado: ' + path);
};
// Estado S zerado, como no boot do jogo.
sandbox.S = { name: '', fighter: null, map: MAPS[0], level: 2, xp: 0, hp: null, gold: 0, kills: 0, vip: false, tickets: 0, equipped: [], inventory: [], potions: {}, revives: {}, recruits: [], rmtListings: [], buffs: {}, activeBuffs: [], bags: 0, sinceDrop: 0, paused: false, autoPotions: true, potionThreshold: 70, autoLoot: false, autoRevive: false, starterId: null, charState: {} };
sandbox.MAPS = MAPS;
sandbox.FIGHTERS = FIGHTERS;
sandbox.recruitById = (id) => RECRUITS.find((r) => r.id === id) || null;
sandbox.fieldObjForMember = (id) => {
  const f = FIGHTERS.find((x) => x.id === id);
  if (f) return Object.assign({}, f, { stats: (sandbox.S.charState[id] && sandbox.S.charState[id].rolledStats) || f.stats });
  const r = RECRUITS.find((x) => x.id === id);
  if (r) return Object.assign({}, r, { isRecruit: true, stats: (sandbox.S.charState[id] && sandbox.S.charState[id].rolledStats) || r.stats });
  return null;
};
sandbox.acquireInstance = (obj) => obj; // stats já estavam no charState: não rola de novo
sandbox.playerMaxHp = () => 100;
sandbox.saveFieldState = () => { saveFieldStateCalled++; };
sandbox.startGame = () => { startGameCalled++; };

vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(__dirname + '/client.js', 'utf8'), sandbox);

// Dispara DOMContentLoaded e espera o fetch do save terminar.
sandbox.document._listeners.DOMContentLoaded.forEach((fn) => fn());
setTimeout(() => {
  const S = sandbox.S;
  assert.strictEqual(S.name, 'Lucas');
  assert.strictEqual(S.level, 21);
  assert.strictEqual(S.xp, 500);
  assert.strictEqual(S.gold, 1234);
  assert.strictEqual(S.kills, 42);
  assert.strictEqual(S.tickets, 3);
  assert.strictEqual(S.starterId, 'higor');
  assert.strictEqual(S.fighter.id, 'higor');
  assert.strictEqual(JSON.stringify(S.fighter.stats), JSON.stringify({ hp: 40, atk: 58, def: 39 }), 'stats sorteados do charState, não do catálogo');
  assert.strictEqual(S.map.id, 'vila');
  assert.strictEqual(S.equipped.length, 1);
  assert.strictEqual(S.inventory.length, 1);
  assert.strictEqual(S.potions.Cerveja, 2);
  assert.strictEqual(S.recruits.length, 1);
  assert.strictEqual(S.recruits[0].id, 'daniel');
  assert.strictEqual(S.charState.daniel.level, 12);
  assert.strictEqual(S.autoLoot, true);
  assert.ok(saveFieldStateCalled >= 1, 'saveFieldState sincroniza charState do lutador em campo');
  assert.strictEqual(startGameCalled, 1, 'auto-entrada: startGame chamado com save + fundador');
  assert.strictEqual(sandbox.__serverSave.starterId, 'higor');
  console.log('Hidratação + auto-entrada: TODOS OS TESTES PASSARAM.');
}, 100);
