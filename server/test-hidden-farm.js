// test-hidden-farm.js — farm continua com a aba oculta/minimizada (decisão do
// Lucas, 2026-12-07): trocar de aba NÃO congela o mapa — o jogo roda de
// verdade por trás (ticks do Web Worker + simulação do tempo decorrido na
// volta) e o resumo (#awayFlash) só mostra o que foi farmado DE VERDADE
// nesse tempo, não uma projeção.
//
// Carrega o jogo INTEIRO (game/index.html) num DOM mínimo em Node e chama
// o motor de aba oculta direto (beginHiddenFarm/hiddenTick/endHiddenFarm),
// já que o DOM mínimo não dispara visibilitychange. Rodar:
//   node test-hidden-farm.js
// Uso: node test-hidden-farm.js [caminho-do-index.html]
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
    setTimeout: (fn) => 0,
    clearTimeout: () => {},
    clearInterval: () => {},
    performance: { now: () => Date.now() },
    requestAnimationFrame(cb) { return 0; },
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
  // Overlays começam escondidos no HTML (class="hidden"); o stub não lê
  // classes do HTML, então marca aqui — sem isso, boateResultWindowOpen
  // acharia a janela da máfia aberta e adiaria o resumo do farm oculto.
  documentStub.getElementById('caravanaFlash').classList.add('hidden');
  documentStub.getElementById('awayFlash').classList.add('hidden');
  return { ctx: sandbox, els };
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

function flush() { return new Promise((r) => setImmediate(r)).then(() => new Promise((r) => setImmediate(r))); }

(async function main() {
  // --- Teste 1: 60s com a aba oculta no Moinho rendem farm de verdade ---
  (function testHiddenFarm60s() {
    const g = loadGame(GAME_PATH);
    const { ctx, els } = g;
    setupFighter(g, 'bares-itaquera', 20);
    const kills0 = ctx.S.kills, gold0 = ctx.S.gold;
    const awayFlash = ctx.$('awayFlash'); // cria o elemento no stub
    awayFlash.classList.add('hidden'); // estado inicial do HTML (o stub não lê class="... hidden" da marcação)
    assert(ctx.beginHiddenFarm(), 'beginHiddenFarm deveria começar no farm');
    for (let i = 0; i < 6; i++) ctx.hiddenTick(10000); // 6 ticks de 10s = 60s oculto
    // enquanto oculto, NENHUMA janela de resumo aparece
    assert(awayFlash.classList.contains('hidden'), 'a janela de resumo NÃO pode aparecer enquanto a aba está oculta');
    const kills = ctx.S.kills - kills0;
    console.log('  aba oculta 60s no Moinho: +' + kills + ' abates, +' + (ctx.S.gold - gold0) + ' ouro');
    assert(kills > 0, 'farm CONGELOU com a aba oculta: 0 abates em 60s');
    assert(ctx.S.gold > gold0, 'ouro não subiu com a aba oculta');
    // volta: o resumo aparece com exatamente o que foi farmado
    ctx.endHiddenFarm();
    assert(!awayFlash.classList.contains('hidden'), 'a janela de resumo deveria aparecer na volta');
    const txt = ctx.$('awayFlashText').innerHTML || '';
    assert(txt.indexOf(String(kills)) >= 0, 'o resumo deveria mostrar os ' + kills + ' abates farmados');
    // segunda volta não conta nada duas vezes
    const killsAfter = ctx.S.kills;
    ctx.endHiddenFarm();
    assert(ctx.S.kills === killsAfter, 'segunda volta contou farm duas vezes');
    console.log('  aba oculta 60s + resumo na volta: OK');
  })();

  // --- Teste 2: ticks de 1s não perdem tempo (resto do ciclo carrega) ---
  (function testPartialCycleCarryover() {
    const ga = loadGame(GAME_PATH);
    setupFighter(ga, 'bares-itaquera', 20);
    ga.ctx.beginHiddenFarm();
    for (let i = 0; i < 30; i++) ga.ctx.hiddenTick(1000); // 30 ticks de 1s
    const killsA = ga.ctx.S.kills;
    const gb = loadGame(GAME_PATH);
    setupFighter(gb, 'bares-itaquera', 20);
    gb.ctx.beginHiddenFarm();
    gb.ctx.hiddenTick(30000); // 1 avanço de 30s
    const killsB = gb.ctx.S.kills;
    console.log('  30x1s: ' + killsA + ' abates; 1x30s: ' + killsB + ' abates');
    assert(killsA > 0 && killsB > 0, 'um dos dois não farmou nada em 30s');
    assert(Math.abs(killsA - killsB) <= 1, 'ticks de 1s perderam tempo: ' + killsA + ' vs ' + killsB + ' abates');
    console.log('  resto do ciclo carregado entre ticks: OK');
  })();

  // --- Teste 3: Boate continua com a aba oculta (cronômetro + farm, sem poção) ---
  (function testHiddenBoate() {
    const g = loadGame(GAME_PATH);
    const { ctx } = g;
    setupFighter(g, 'bares-itaquera', 20);
    ctx.S.tickets = 1;
    ctx.S.map = ctx.BOATE_MAP;
    ctx.boateStartSession(); // entrada de verdade: sem ela, startGame NÃO abre sessão na Boate (ver test-boate-exit.js)
    ctx.startGame();
    assert(ctx.inBoate(), 'deveria estar na Boate');
    // VIP + poções na mochila + HP baixo: na Boate NADA pode ser usado
    ctx.S.vip = true;
    ctx.S.autoPotions = true;
    ctx.S.potions = { Cerveja: 5 };
    ctx.S.hp = Math.floor(ctx.playerMaxHp() * 0.5);
    const potions0 = ctx.S.potions.Cerveja;
    const t0 = ctx.boateElapsedMs();
    assert(ctx.beginHiddenFarm(), 'beginHiddenFarm deveria começar na Boate');
    ctx.hiddenTick(60000); // 60s oculto dentro da Boate
    const t1 = ctx.boateElapsedMs();
    console.log('  Boate oculta 60s: cronômetro ' + t0 + 'ms -> ' + t1 + 'ms, abates ' + ctx.S.kills);
    assert(t1 - t0 > 30000, 'cronômetro da Boate CONGELOU com a aba oculta (' + t0 + ' -> ' + t1 + 'ms)');
    assert(ctx.S.kills > 0, 'farm da Boate parou com a aba oculta');
    assert(ctx.S.potions.Cerveja === potions0, 'poção foi usada dentro da Boate com a aba oculta!');
    console.log('  Boate oculta (cronômetro + farm, sem poção): OK');
  })();

  // --- Teste 4: VIP + Saquear Automático continua rolando com a aba oculta ---
  (function testHiddenVipAutoLoot() {
    const g = loadGame(GAME_PATH);
    const { ctx } = g;
    setupFighter(g, 'bares-itaquera', 20);
    ctx.S.vip = true;
    ctx.S.autoLoot = true;
    assert(ctx.beginHiddenFarm(), 'beginHiddenFarm deveria começar');
    ctx.hiddenTick(60000);
    const res = ctx.hiddenFarm.res;
    console.log('  VIP oculto 60s: ' + res.kills + ' abates, ' + res.looted + ' saqueados');
    assert(res.kills > 0, 'sem abates com VIP oculto');
    assert(res.looted === res.kills, 'saque automático NÃO saqueou tudo com a aba oculta (' + res.looted + '/' + res.kills + ')');
    console.log('  saque automático VIP com a aba oculta: OK');
  })();

  // --- Teste 5: lote no servidor na volta (BTI) + resumo com os achados ---
  await (async function testHiddenLootBatch() {
    const g = loadGame(GAME_PATH);
    const { ctx, els } = g;
    setupFighter(g, 'bares-itaquera', 20);
    ctx.S.vip = true;
    ctx.S.autoLoot = true;
    const batchCalls = [];
    ctx.BTI = {
      loot: function () { return Promise.resolve({}); },
      lootBatch: function (count) {
        batchCalls.push(count);
        // espelha o lootBatch real (client.js + /api/event/loot-batch):
        // o drop vai pra mochila e ticketsTotal vira S.tickets
        ctx.S.inventory.push({ name: 'Soco Inglês', bonus: 15 });
        ctx.S.tickets = 1;
        return Promise.resolve({ drops: [{ name: 'Soco Inglês', bonus: 15 }], tickets: 1, ticketsTotal: 1 });
      },
      saveNow: function () { return Promise.resolve(true); },
    };
    assert(ctx.beginHiddenFarm(), 'beginHiddenFarm deveria começar');
    ctx.hiddenTick(60000);
    const pending = ctx.hiddenFarm.res.lootPending;
    assert(pending > 0, 'saques com a aba oculta deveriam contar como lote pendente');
    ctx.endHiddenFarm();
    await flush();
    assert(batchCalls.length === 1 && batchCalls[0] === pending, 'lootBatch deveria ser chamado 1x com ' + pending + ' saques');
    assert(!ctx.$('awayFlash').classList.contains('hidden'), 'resumo deveria aparecer após o lote');
    assert(ctx.S.tickets === 1, 'ticket do lote deveria somar (tem ' + ctx.S.tickets + ')');
    assert(ctx.S.inventory.some((it) => it && it.name === 'Soco Inglês'), 'drop do lote deveria ir pra mochila');
    console.log('  lote no servidor na volta (' + pending + ' saques) + resumo: OK');
  })();

  // --- Teste 6: aba oculta NÃO começa sem farm (Posto / morto) ---
  (function testHiddenDoesNotStart() {
    const g = loadGame(GAME_PATH);
    const { ctx } = g;
    setupFighter(g, 'bares-itaquera', 20);
    ctx.S.map = ctx.POSTO_MAP;
    assert(!ctx.beginHiddenFarm(), 'beginHiddenFarm não deveria começar no Posto');
    ctx.S.map = ctx.MAPS.find((mm) => mm.id === 'bares-itaquera');
    ctx.S.hp = 0;
    assert(!ctx.beginHiddenFarm(), 'beginHiddenFarm não deveria começar morto');
    console.log('  aba oculta não começa no Posto/morto: OK');
  })();

  console.log('test-hidden-farm: TODOS OS TESTES PASSARAM');
})().catch((e) => { console.error(e); process.exit(1); });
