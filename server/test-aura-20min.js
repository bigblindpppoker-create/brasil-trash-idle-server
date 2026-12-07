// test-aura-20min.js — Aura em pacote único de 20min por R$ 5,00
// (decisão do Lucas, 2026-12-07) + buffs do Shop nunca vendáveis.
// Testa o bloco do Shop extraído do game/index.html real, sem navegador:
// compra da Aura 2x acumula 40min, expiração, efeito no recruta, Luvas
// intactas (1h/2h/3h), e o bloqueio de anunciar buff no servidor.
// Rodar: node test-aura-20min.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'game', 'index.html'), 'utf8');
const start = html.indexOf('var BUFF_CATEGORIES');
const end = html.indexOf('/* ================= BOATE', start);
assert(start > 0 && end > start, 'bloco do Shop não encontrado no index.html');
const shopSrc = html.slice(start, end);

// --- DOM mínimo ---
class FakeEl {
  constructor(tag) {
    this.tagName = tag; this.children = []; this._html = ''; this.textContent = '';
    this.className = ''; this.style = {}; this._attrs = {}; this._listeners = {};
    this.classList = { contains: () => false, toggle() {}, add() {}, remove() {} };
    this.open = false;
  }
  get innerHTML() { return this._html; }
  set innerHTML(v) { this._html = v; if (v === '') this.children = []; }
  showModal() { this.open = true; }
  close() { this.open = false; }
  setAttribute(k, v) { this._attrs[k] = v; }
  getAttribute(k) { return this._attrs[k]; }
  addEventListener(ev, fn) { (this._listeners[ev] = this._listeners[ev] || []).push(fn); }
  appendChild(c) { this.children.push(c); return c; }
  querySelectorAll() { return []; }
}
const elsById = {};
function el(id) { if (!elsById[id]) elsById[id] = new FakeEl('div'); return elsById[id]; }

const S = {
  gold: 0, buffs: {}, activeBuffs: [], name: 'Teste',
  inventory: [{ name: 'Soco Inglês', bonus: 15 }], recruits: [], rmtListings: [],
};
const sandbox = {
  console, S,
  DROP_CHANCE: 1 / 24000, TICKET_CHANCE: 1 / 1500,
  setInterval: () => 0, setTimeout: (fn) => 0,
  document: {
    createElement: (tag) => new FakeEl(tag),
    querySelectorAll: () => [],
    getElementById: (id) => el(id),
    body: new FakeEl('body'),
  },
  window: null,
  $: (id) => el(id),
  fmtBRL: (n) => 'R$ ' + Number(n || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
  log: () => {}, toast: () => {},
  renderDropInfo: () => {}, updateHUD: () => {},
  inBoate: () => false, show: () => {}, goToGame: () => {}, exitTestMode: () => {},
  syncFighterSelection: () => {}, selectedFighter: null,
};
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(shopSrc, sandbox);

// --- 1. Catálogo: Aura só 20min R$ 5; Luvas intactas ---
const aura = sandbox.shopBuffById('aura');
const luvas = sandbox.shopBuffById('luvas');
assert.strictEqual(JSON.stringify(aura.options), JSON.stringify([{ minutes: 20, price: 5 }]), 'Aura deve ter só o pacote de 20min por R$ 5');
assert.strictEqual(JSON.stringify(luvas.options), JSON.stringify([{ hours: 1, price: 10 }, { hours: 2, price: 18 }, { hours: 3, price: 25 }]), 'Luvas não mudam');
assert.strictEqual(sandbox.optDurationMs({ minutes: 20 }), 20 * 60000);
assert.strictEqual(sandbox.optDurationLabel({ minutes: 20 }), '20min');
assert.strictEqual(sandbox.optDurationMs({ hours: 2 }), 2 * 3600000);
assert.strictEqual(sandbox.optDurationLabel({ hours: 2 }), '2h');

// --- 2. Comprar Aura 2x acumula 40min e dobra o recruta ---
function buyAura() {
  sandbox.openShopPix('aura', aura.options[0]);
  assert(sandbox.pendingShopBuff && sandbox.pendingShopBuff.opt.minutes === 20, 'janela da Aura abre com o pacote de 20min');
  sandbox.activateShopBuff();
}
buyAura();
assert.strictEqual(sandbox.buffActive('aura'), true, 'Aura ativa após 1ª compra');
assert.strictEqual(sandbox.recruitChanceMult(), 2, 'recruta dobra com Aura (28,1% -> 56,2%)');
let rest1 = sandbox.buffRemainingMs('aura');
assert(rest1 > 19 * 60000 && rest1 <= 20 * 60000, 'resta ~20min após 1ª compra, era ' + rest1);
buyAura();
let rest2 = sandbox.buffRemainingMs('aura');
assert(rest2 > 39 * 60000 && rest2 <= 40 * 60000, 'comprar de novo soma +20min (40min), era ' + rest2);
assert.strictEqual(S.buffs.aura, 2, '2 ativações contadas');

// --- 3. Expiração: vencida, recruta volta ao normal ---
S.activeBuffs[0].expiresAt = Date.now() - 1000;
sandbox.pruneExpiredBuffs();
assert.strictEqual(sandbox.buffActive('aura'), false, 'Aura vencida não vale');
assert.strictEqual(sandbox.recruitChanceMult(), 1, 'sem Aura o recruta volta a 1x');
assert.strictEqual(sandbox.buffRemainingMs('aura'), 0);

// --- 4. Luvas 1h continuam 1h ---
sandbox.openShopPix('luvas', luvas.options[0]);
sandbox.activateShopBuff();
assert.strictEqual(sandbox.buffActive('luvas'), true);
let restL = sandbox.buffRemainingMs('luvas');
assert(restL > 59 * 60000 && restL <= 60 * 60000, 'Luvas 1h = ~60min, era ' + restL);

// --- 5. Vitrine: cartão da Aura mostra 1 opção só, 20min R$ 5,00 ---
sandbox.renderShop();
const grid = el('buffGrid');
function walk(node, out) {
  out.push(node);
  (node.children || []).forEach((c) => walk(c, out));
}
const all = []; walk(grid, all);
const optRows = all.filter((n) => n.className === 'buff-opt');
assert.strictEqual(optRows.length, 4, 'vitrine: 3 opções das Luvas + 1 da Aura, eram ' + optRows.length);
const auraRow = optRows.find((n) => n.innerHTML.includes('20min'));
assert(auraRow && auraRow.innerHTML.includes('R$ 5,00'), 'cartão da Aura mostra 20min por R$ 5,00');
assert(!all.some((n) => typeof n.innerHTML === 'string' && /Aura[^<]*1h|Aura[^<]*2h|Aura[^<]*3h/.test(n.innerHTML)), 'nenhum pacote 1h/2h/3h na Aura');

// --- 6. Trava de anúncio de buff na interface (estática, no index.html) ---
assert(html.includes('Só drops de mapa podem ser anunciados'), 'trava de anúncio de buff na interface');
assert(html.includes('Buffs do Shop (Aura e Luvas de Saque) NÃO podem ser vendidos nem anunciados'), 'aviso na Bolsa');

console.log('test-aura-20min: OK — Aura 20min R$ 5,00, 2x = 40min, expiração e recruta 2x, Luvas intactas, vitrine com 1 opção.');
