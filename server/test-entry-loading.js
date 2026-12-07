// test-entry-loading.js — testa o loading da entrada (item 11):
//   1. Com save e fundador: ao abrir, o botão do Google fica
//      DESABILITADO e aparece o bloco de loading (Lucas de fedora +
//      "Carregando sua máfia..."); um clique no Google durante o
//      carregamento NÃO redireciona; ao terminar, o botão é
//      reabilitado, o loading some e startGame é chamado 1x.
//   2. Sem sessão (401): o botão volta a ficar habilitado, sem loading
//      e sem entrar no jogo (o jogador precisa clicar no Google).
//   3. O CSS do loading e do botão desabilitado existe no jogo.
// Rodar: node test-entry-loading.js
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

function fakeEl(tag) {
  return {
    tag, className: '', id: '', style: {}, disabled: false,
    textContent: '', src: '', alt: '', removed: false,
    children: [],
    appendChild(c) { this.children.push(c); return c; },
    remove() { this.removed = true; },
    addEventListener() {},
  };
}

function runScenario(fetchImpl) {
  return new Promise((resolve) => {
    let startGameCalled = 0;
    const shown = [];
    const card = fakeEl('div');
    const googleBtn = fakeEl('button'); googleBtn.id = 'googleBtn';
    const skipIntro = fakeEl('button'); skipIntro.id = 'skipToIntroBtn';
    const skipChoose = fakeEl('button'); skipChoose.id = 'skipToChooseBtn';
    const sandbox = {
      console, setInterval: () => 0, setTimeout, clearTimeout,
      Blob: class { constructor(parts) { this.parts = parts; } },
      navigator: {}, window: null, document: null,
      Promise, location: { href: '', search: '' },
    };
    sandbox.window = sandbox;
    sandbox.window.location = sandbox.location;
    sandbox.window.addEventListener = () => {};
    sandbox.document = {
      _listeners: {},
      addEventListener(ev, fn) { (this._listeners[ev] = this._listeners[ev] || []).push(fn); },
      getElementById(id) {
        return { googleBtn, skipToIntroBtn: skipIntro, skipToChooseBtn: skipChoose }[id] || null;
      },
      querySelectorAll() { return []; },
      querySelector() { return card; },
      createElement(tag) { return fakeEl(tag); },
    };
    sandbox.fetch = async (path) => fetchImpl(path);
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
    // Estado DURANTE o carregamento (antes do fetch resolver).
    // Fotografa os VALORES agora: as referências mudam depois (o texto
    // vira "Preparando o mapa..." e o bloco é removido ao entrar).
    const loadingEl = card.children.find((c) => c.className === 'entryLoading') || null;
    const loadingImg = loadingEl ? loadingEl.children.find((c) => c.tag === 'img') : null;
    const loadingTxt = loadingEl ? loadingEl.children.find((c) => c.tag === 'p') : null;
    const during = {
      googleDisabled: googleBtn.disabled,
      skipDisabled: skipIntro.disabled && skipChoose.disabled,
      loadingPresent: !!loadingEl,
      loadingImgSrc: loadingImg ? loadingImg.src : null,
      loadingText: loadingTxt ? loadingTxt.textContent : null,
    };
    // Simula um clique no botão do Google durante o carregamento.
    const click = sandbox.document._listeners.click[0];
    click({
      target: { closest: () => googleBtn },
      preventDefault() {}, stopImmediatePropagation() {}, stopPropagation() {},
    });
    const clickedHref = sandbox.location.href;
    setTimeout(() => resolve({
      startGameCalled, shown, during,
      clickedHref,
      after: {
        googleDisabled: googleBtn.disabled,
        loadingRemoved: !card.children.some((c) => c.className === 'entryLoading' && !c.removed),
      },
    }), 600);
  });
}

(async () => {
  // 1. Save com fundador: botão desabilitado + loading, clique bloqueado, entra no jogo.
  let r = await runScenario(async () => ({ ok: true, status: 200, json: async () => ({ save: SAVE }) }));
  assert.strictEqual(r.during.googleDisabled, true, 'cenário 1: Google desabilitado durante o carregamento');
  assert.strictEqual(r.during.skipDisabled, true, 'cenário 1: atalhos desabilitados durante o carregamento');
  assert.ok(r.during.loadingPresent, 'cenário 1: bloco de loading aparece');
  assert.strictEqual(r.during.loadingImgSrc, 'assets/starter-lucas.png', 'cenário 1: loading usa o Lucas de fedora (arte do jogo)');
  assert.ok(r.during.loadingText && r.during.loadingText.indexOf('Carregando sua máfia') >= 0, 'cenário 1: loading diz "Carregando sua máfia..."');
  assert.strictEqual(r.clickedHref, '', 'cenário 1: clique no Google durante o carregamento NÃO redireciona');
  assert.strictEqual(r.startGameCalled, 1, 'cenário 1: entra no jogo 1x');
  assert.strictEqual(r.after.googleDisabled, false, 'cenário 1: Google reabilitado após entrar');
  assert.strictEqual(r.after.loadingRemoved, true, 'cenário 1: loading some após entrar');

  // 2. Sem sessão (401): botão volta a ficar habilitado, sem entrar.
  r = await runScenario(async () => ({ ok: false, status: 401, json: async () => ({ error: 'sem sessão' }) }));
  assert.strictEqual(r.during.googleDisabled, true, 'cenário 2: Google desabilitado enquanto verifica a sessão');
  assert.strictEqual(r.startGameCalled, 0, 'cenário 2: não entra no jogo sem sessão');
  assert.deepStrictEqual(r.shown, [], 'cenário 2: não mostra chooseScreen sem sessão');
  assert.strictEqual(r.after.googleDisabled, false, 'cenário 2: Google habilitado para logar');
  assert.strictEqual(r.after.loadingRemoved, true, 'cenário 2: loading some sem sessão');

  // 3. CSS do loading e do botão desabilitado no jogo.
  const html = fs.readFileSync(__dirname + '/../game/index.html', 'utf8');
  assert.ok(html.includes('.entryLoading'), 'cenário 3: CSS .entryLoading no index.html');
  assert.ok(html.includes('mafiaBob'), 'cenário 3: animação mafiaBob no index.html');
  assert.ok(html.includes('.googlebtn:disabled'), 'cenário 3: estilo do botão Google desabilitado');
  assert.ok(fs.existsSync(__dirname + '/../game/assets/starter-lucas.png'), 'cenário 3: assets/starter-lucas.png existe');

  console.log('Loading da entrada (botão desabilitado + símbolo da máfia): TODOS OS TESTES PASSARAM.');
})();
