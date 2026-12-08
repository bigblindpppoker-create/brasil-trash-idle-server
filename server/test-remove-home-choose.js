// test-remove-home-choose.js — remoção dos botões Início/Lutadores
// das telas dentro do jogo + botão do Google travado desde a
// primeira pintura (decisão do Lucas, 2026-12-08):
//   1. Nenhum botão "Início" (HomeBtn) nem "Lutadores" (ChooseBtn)
//      nos rodapés de Bestiário, Market, RMT, Shop, Boate e Posto —
//      só fica "Voltar pro jogo" (e "Mapas", no Posto). Nenhum
//      listener deles nem handler morto do menu de cima.
//   2. O botão do Google e os atalhos da tela de login nascem
//      DESABILITADOS no HTML, e o bloco de loading já vem no HTML
//      (#entryLoadingStatic): no reload, nada de piscada do Google
//      habilitado nem clique rápido caindo na intro simulada.
//   3. O client.js reaproveita o bloco estático de loading (não
//      cria um segundo Lucas) e o remove ao decidir a tela.
// Rodar: node test-remove-home-choose.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

const HTML = fs.readFileSync(__dirname + '/../game/index.html', 'utf8');
const CLIENT = fs.readFileSync(__dirname + '/client.js', 'utf8');

// --- 1. Botões Início/Lutadores fora das telas dentro do jogo ---
const DIALOG_IDS = [
  'registryHomeBtn', 'registryChooseBtn',
  'marketHomeBtn', 'marketChooseBtn',
  'rmtHomeBtn', 'rmtChooseBtn',
  'shopHomeBtn', 'shopChooseBtn',
  'boateHomeBtn', 'boateChooseBtn',
  'postoHomeBtn', 'postoChooseBtn',
];
DIALOG_IDS.forEach(function (id) {
  assert.ok(!HTML.includes('id="' + id + '"'), 'sem botão ' + id + ' no jogo');
  assert.ok(!HTML.includes(id + '").addEventListener'), 'sem listener de ' + id);
});
assert.ok(!HTML.includes('navHomeBtn'), 'sem handler morto navHomeBtn');
assert.ok(!HTML.includes('navIntroBtn'), 'sem handler morto navIntroBtn');
assert.ok(!HTML.includes('navChooseBtn'), 'sem handler morto navChooseBtn');
// O caminho certo de volta continua existindo em todas as telas.
['registryBackToGameBtn', 'marketBackToGameBtn', 'rmtBackToGameBtn',
 'shopBackToGameBtn', 'boateBackToGameBtn'].forEach(function (id) {
  assert.ok(HTML.includes('id="' + id + '"'), 'continua existindo: ' + id);
});
assert.ok(HTML.includes('id="postoMapsBtn"'), 'Posto continua com o botão Mapas');
// Os botões de voltar da intro/escolha (tela de entrada, antes de
// jogar) foram mantidos de propósito: sem eles, um jogador novo sem
// login ficaria preso na intro/escolha sem caminho de volta ao Google.
assert.ok(HTML.includes('id="backToAccountBtn"'), 'volta da escolha ao início mantida (onboarding)');
assert.ok(HTML.includes('id="backToLoginFromIntroBtn"'), 'volta da intro ao início mantida (onboarding)');

// --- 2. Login nasce travado no HTML + loading estático ---
['googleBtn', 'skipToIntroBtn', 'skipToChooseBtn'].forEach(function (id) {
  const tag = HTML.match(new RegExp('<button[^>]*id="' + id + '"[^>]*>'));
  assert.ok(tag, 'botão ' + id + ' existe no HTML');
  assert.ok(tag[0].includes('disabled'), 'botão ' + id + ' nasce desabilitado no HTML');
});
assert.ok(HTML.includes('id="entryLoadingStatic"'), 'bloco de loading estático no HTML');
assert.ok(HTML.includes('id="serverWakeStatus"'), 'texto de status do loading no HTML');
assert.ok(HTML.includes('Carregando sua máfia...'), 'loading diz "Carregando sua máfia..." desde a primeira pintura');
assert.ok(HTML.includes('if (window.BTI) return;'), 'fallback só reabilita se o client.js não carregou');
assert.ok(CLIENT.includes("getElementById('entryLoadingStatic')"), 'client.js reaproveita o loading estático');

// --- 3. Cenário em VM: com o bloco estático presente, o client.js o
// adota (não duplica), trava o Google durante o carregamento e o
// remove ao entrar no jogo. ---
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
    textContent: '', src: '', alt: '', removed: false, parentNode: null,
    children: [],
    appendChild(c) { if (c.parentNode && c.parentNode.children) { const i = c.parentNode.children.indexOf(c); if (i >= 0) c.parentNode.children.splice(i, 1); } c.parentNode = this; this.children.push(c); return c; },
    remove() { this.removed = true; if (this.parentNode && this.parentNode.children) { const i = this.parentNode.children.indexOf(this); if (i >= 0) this.parentNode.children.splice(i, 1); } this.parentNode = null; },
    addEventListener() {},
  };
}

function runScenario() {
  return new Promise((resolve) => {
    let startGameCalled = 0;
    const card = fakeEl('div');
    const googleBtn = fakeEl('button'); googleBtn.id = 'googleBtn'; googleBtn.disabled = true;
    const skipIntro = fakeEl('button'); skipIntro.id = 'skipToIntroBtn'; skipIntro.disabled = true;
    const skipChoose = fakeEl('button'); skipChoose.id = 'skipToChooseBtn'; skipChoose.disabled = true;
    const staticLoading = fakeEl('div');
    staticLoading.id = 'entryLoadingStatic'; staticLoading.className = 'entryLoading';
    const staticStatus = fakeEl('p');
    staticStatus.id = 'serverWakeStatus'; staticStatus.textContent = 'Carregando sua máfia...';
    staticLoading.appendChild(staticStatus);
    card.appendChild(staticLoading);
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
        return { googleBtn, skipToIntroBtn: skipIntro, skipToChooseBtn: skipChoose, entryLoadingStatic: staticLoading, serverWakeStatus: staticStatus }[id] || null;
      },
      querySelectorAll() { return []; },
      querySelector() { return card; },
      createElement(tag) { return fakeEl(tag); },
    };
    sandbox.fetch = async () => ({ ok: true, status: 200, json: async () => ({ save: SAVE }) });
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
    sandbox.show = () => {};
    vm.createContext(sandbox);
    vm.runInContext(CLIENT, sandbox);
    sandbox.document._listeners.DOMContentLoaded.forEach((fn) => fn());
    const during = {
      googleDisabled: googleBtn.disabled,
      loadingBlocks: card.children.filter((c) => c.className === 'entryLoading').length,
      loadingIsStatic: card.children.some((c) => c.id === 'entryLoadingStatic'),
      loadingText: staticStatus.textContent,
    };
    const click = sandbox.document._listeners.click[0];
    click({
      target: { closest: () => googleBtn },
      preventDefault() {}, stopImmediatePropagation() {}, stopPropagation() {},
    });
    const clickedHref = sandbox.location.href;
    setTimeout(() => resolve({
      startGameCalled, during, clickedHref,
      after: {
        googleDisabled: googleBtn.disabled,
        staticRemoved: staticLoading.removed,
        loadingBlocks: card.children.filter((c) => c.className === 'entryLoading').length,
      },
    }), 600);
  });
}

(async () => {
  const r = await runScenario();
  assert.strictEqual(r.during.googleDisabled, true, 'Google travado durante o carregamento da sessão');
  assert.strictEqual(r.during.loadingBlocks, 1, 'só 1 bloco de loading (o estático, sem duplicar o Lucas)');
  assert.strictEqual(r.during.loadingIsStatic, true, 'o bloco de loading é o estático do HTML');
  assert.ok(r.during.loadingText && r.during.loadingText.indexOf('Carregando sua máfia') >= 0, 'loading estático com o texto certo');
  assert.strictEqual(r.clickedHref, '', 'clique no Google durante o carregamento NÃO redireciona');
  assert.strictEqual(r.startGameCalled, 1, 'entra no jogo 1x com save e fundador');
  assert.strictEqual(r.after.googleDisabled, false, 'Google reabilitado após entrar');
  assert.strictEqual(r.after.staticRemoved, true, 'loading estático some após entrar');
  assert.strictEqual(r.after.loadingBlocks, 0, 'nenhum bloco de loading sobrando após entrar');
  console.log('Remoção Início/Lutadores + Google travado desde a primeira pintura: TODOS OS TESTES PASSARAM.');
})();
