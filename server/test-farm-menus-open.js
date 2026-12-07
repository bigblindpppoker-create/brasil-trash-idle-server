// test-farm-menus-open.js — farm continua com menus abertos (decisão do Lucas,
// 2026-12-07): abrir Boate/Market/Bolsa/RMT/Shop/Posto/Mapas/Bestiário/ficha
// NÃO pode parar o farm. O menu é só uma janela por cima da tela do farm.
//
// Carrega o jogo INTEIRO (game/index.html) num DOM mínimo em Node e roda o
// loop de verdade com a tela do jogo oculta (menu aberto), conferindo que
// XP/ouro/abates continuam subindo, o cronômetro da Boate anda e o relógio
// do saque não congela. Rodar: node test-farm-menus-open.js
// Uso: node test-farm-menus-open.js [caminho-do-index.html]
'use strict';
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

const GAME_PATH = process.argv[2] || '../game/index.html';

function makeClassList() {
  const set = new Set();
  return {
    add(c) { set.add(c); },
    remove(c) { set.delete(c); },
    toggle(c, force) {
      if (force === undefined) { if (set.has(c)) set.delete(c); else set.add(c); }
      else if (force) set.add(c); else set.delete(c);
    },
    contains(c) { return set.has(c); },
  };
}
function makeCtx() {
  return new Proxy({}, {
    get(t, p) {
      if (p === 'createLinearGradient') return () => ({ addColorStop() {} });
      if (p === 'measureText') return () => ({ width: 0 });
      if (typeof p === 'string') return (...args) => undefined;
      return undefined;
    },
    set(t, p, v) { t[p] = v; return true; },
  });
}
function makeEl(id) {
  const el = {
    id: id || '',
    tagName: 'DIV',
    classList: makeClassList(),
    style: {},
    dataset: {},
    children: [],
    get firstElementChild() { return el.children[0] || null; },
    get firstChild() { return el.children[0] || null; },
    textContent: '',
    innerHTML: '',
    value: '',
    width: 960,
    height: 600,
    open: false,
    complete: false,
    naturalWidth: 0,
    className: '',
    appendChild(c) { el.children.push(c); return c; },
    removeChild(c) { const i = el.children.indexOf(c); if (i >= 0) el.children.splice(i, 1); },
    remove() {},
    addEventListener() {},
    removeEventListener() {},
    setAttribute() {},
    getAttribute() { return null; },
    removeAttribute() {},
    querySelector() { return makeEl('q'); },
    querySelectorAll() { return []; },
    getContext() { return makeCtx(); },
    getBoundingClientRect() { return { width: 0, height: 0 }; },
    showModal() { el.open = true; },
    close() { el.open = false; },
    click() {},
    focus() {},
  };
  return el;
}

function loadGame(path) {
  const html = fs.readFileSync(path, 'utf-8');
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert(m, 'script inline não encontrado em ' + path);
  const rafQueue = [];
  let fakeNow = 100000;
  const els = {};
  const documentStub = {
    hidden: false,
    body: makeEl('body'),
    documentElement: makeEl('html'),
    getElementById(id) {
      if (!els[id]) els[id] = makeEl(id);
      return els[id];
    },
    createElement(tag) {
      const el = makeEl('el');
      el.tagName = (tag || 'div').toUpperCase();
      return el;
    },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    addEventListener() {},
  };
  const sandbox = {
    console,
    setInterval: () => 0,
    setTimeout: () => 0,
    clearTimeout: () => {},
    clearInterval: () => {},
    performance: { now: () => fakeNow },
    requestAnimationFrame(cb) { rafQueue.push(cb); return rafQueue.length; },
    document: documentStub,
    navigator: {},
    location: { href: 'http://localhost/', search: '' },
    localStorage: {
      _d: {},
      getItem(k) { return this._d[k] == null ? null : this._d[k]; },
      setItem(k, v) { this._d[k] = String(v); },
      removeItem(k) { delete this._d[k]; },
    },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    getComputedStyle: () => ({}),
    Image: class { constructor() { this.complete = false; this.naturalWidth = 0; } },
    Audio: class { play() { return Promise.resolve(); } pause() {} },
    Blob: class {},
    URL: { createObjectURL: () => '' },
    fetch: async () => ({ ok: false, json: async () => ({}) }),
    Math, JSON, Date, Promise, Set, Map, Array, Object, Number, String, Boolean, RegExp, Error,
  };
  sandbox.window = sandbox;
  sandbox.window.addEventListener = () => {};
  sandbox.window.scrollTo = () => {};
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(m[1], sandbox, { filename: 'game-inline.js' });
  return {
    ctx: sandbox,
    els,
    rafQueue,
    advance(ms) { fakeNow += ms; },
    runFrames(n, stepMs) {
      for (let i = 0; i < n; i++) {
        fakeNow += stepMs;
        const cb = rafQueue.pop();
        assert(cb, 'loop não reagendou requestAnimationFrame');
        cb(fakeNow);
      }
    },
  };
}

function setupFighter(g, mapId, level) {
  const { ctx } = g;
  const fighter = ctx.FIGHTERS.find((f) => f.id === 'lucas');
  assert(fighter, 'fundador Lucas não encontrado');
  ctx.S.name = 'Teste';
  ctx.S.fighter = fighter;
  ctx.S.starterId = 'lucas';
  ctx.S.level = level;
  ctx.S.xp = 0;
  ctx.S.hp = null;
  ctx.S.gold = 0;
  ctx.S.kills = 0;
  ctx.S.vip = false;
  ctx.S.autoLoot = false;
  ctx.S.map = ctx.MAPS.find((mm) => mm.id === mapId);
  assert(ctx.S.map, 'mapa ' + mapId + ' não encontrado');
  ctx.startGame();
  assert(ctx.gameSessionActive, 'sessão de jogo deveria estar ativa após startGame');
}

// --- Teste 1: farm no Moinho (Fogueteiro Nv.10) com menu aberto 30s ---
(function testFarmWithMenuOpen() {
  const g = loadGame(GAME_PATH);
  const { ctx, els } = g;
  setupFighter(g, 'bares-itaquera', 20);
  // uns quadros com a tela visível pra engrenar o farm
  g.runFrames(60, 16.7);
  const kills0 = ctx.S.kills, xp0 = ctx.S.xp, gold0 = ctx.S.gold;
  assert(kills0 >= 0, 'kills inicial');
  // abre um menu (Market): a tela do jogo some, o farm NÃO pode parar
  ctx.show('marketScreen');
  assert(els.gameScreen.classList.contains('hidden'), 'gameScreen deveria estar oculta com o menu aberto');
  // no código antigo não existe farmSessionActive: o farm parava junto com a tela
  if (typeof ctx.farmSessionActive === 'function') {
    assert(ctx.farmSessionActive(), 'farmSessionActive deveria ser true com menu aberto');
  }
  g.runFrames(1800, 16.7); // ~30s de menu aberto
  const kills = ctx.S.kills - kills0;
  console.log('  farm com menu aberto 30s: +' + kills + ' abates, +' + (ctx.S.gold - gold0) + ' ouro, XP ' + xp0 + ' -> ' + ctx.S.xp);
  assert(kills > 0, 'farm PAROU com o menu aberto: 0 abates em 30s');
  assert(ctx.S.gold > gold0, 'ouro não subiu com o menu aberto');
  // volta pro jogo: o farm continua de onde parou, sem resetar
  ctx.startGame();
  assert(!els.gameScreen.classList.contains('hidden'), 'gameScreen deveria voltar ao voltar pro jogo');
  const kills1 = ctx.S.kills;
  g.runFrames(600, 16.7); // +10s
  assert(ctx.S.kills > kills1, 'farm não continuou ao voltar pro jogo');
  console.log('  farm com menu aberto: OK (' + kills + ' abates em 30s de menu)');
})();

// --- Teste 2: cronômetro da Boate anda com menu aberto ---
(function testBoateTimerWithMenuOpen() {
  const g = loadGame(GAME_PATH);
  const { ctx, els } = g;
  setupFighter(g, 'bares-itaquera', 20);
  // entra na Boate com ticket (sem gastar de verdade no teste local)
  ctx.S.tickets = 1;
  ctx.S.map = ctx.BOATE_MAP;
  ctx.boateStartSession(); // entrada de verdade: sem ela, startGame NÃO abre sessão na Boate (ver test-boate-exit.js)
  ctx.startGame();
  assert(ctx.inBoate(), 'deveria estar na Boate');
  g.runFrames(120, 16.7); // ~2s dentro da Boate
  const t0 = ctx.boateElapsedMs();
  ctx.show('shopScreen'); // abre o Shop por cima da Boate
  assert(els.gameScreen.classList.contains('hidden'), 'gameScreen oculta com o Shop aberto');
  g.runFrames(1800, 16.7); // ~30s de menu aberto dentro da Boate
  const t1 = ctx.boateElapsedMs();
  console.log('  cronômetro da Boate com menu aberto: ' + t0 + 'ms -> ' + t1 + 'ms');
  assert(t1 - t0 > 20000, 'cronômetro da Boate CONGELOU com o menu aberto (' + t0 + ' -> ' + t1 + 'ms)');
  console.log('  cronômetro da Boate com menu aberto: OK');
})();

// --- Teste 3: o relógio do saque não congela com menu aberto ---
(function testLootTimerWithMenuOpen() {
  const g = loadGame(GAME_PATH);
  const { ctx } = g;
  setupFighter(g, 'bares-itaquera', 20);
  g.runFrames(600, 16.7); // ~10s farmando: algum corpo deve ter caído
  assert(ctx.bagsArr && ctx.bagsArr.length > 0, 'nenhum corpo aguardando saque após 10s de farm');
  const bag = ctx.bagsArr[0];
  const remain0 = bag.remainMs;
  ctx.show('rmtScreen');
  g.runFrames(600, 16.7); // +10s de menu aberto
  console.log('  saque com menu aberto: remainMs ' + remain0 + ' -> ' + bag.remainMs);
  assert(bag.remainMs < remain0, 'relógio do saque CONGELOU com o menu aberto');
  console.log('  relógio do saque com menu aberto: OK');
})();

// --- Teste 4: farmSessionActive respeita as regras que DEVEM parar o farm ---
(function testFarmStopsWhenItShould() {
  const g = loadGame(GAME_PATH);
  const { ctx } = g;
  setupFighter(g, 'bares-itaquera', 20);
  assert(ctx.farmSessionActive(), 'ativo durante o farm');
  ctx.show('marketScreen');
  assert(ctx.farmSessionActive(), 'ativo com menu aberto');
  // morreu e foi pro Posto: para
  ctx.S.hp = 0;
  assert(!ctx.farmSessionActive(), 'deveria parar com o jogador morto');
  ctx.S.hp = null;
  // escolha obrigatória de mapa pós-morte pendente: para
  ctx.mustChooseMapAfterDeath = true;
  assert(!ctx.farmSessionActive(), 'deveria parar com escolha de mapa pós-morte pendente');
  ctx.mustChooseMapAfterDeath = false;
  // mapa do Posto: para
  const farmMap = ctx.S.map;
  ctx.S.map = ctx.POSTO_MAP;
  assert(!ctx.farmSessionActive(), 'deveria parar no mapa do Posto');
  ctx.S.map = farmMap;
  assert(ctx.farmSessionActive(), 'deveria voltar ao curar/escolher o mapa');
  console.log('  farm para quando deve (morte/Posto/escolha pós-morte): OK');
})();

console.log('test-farm-menus-open: TODOS OS TESTES PASSARAM');
