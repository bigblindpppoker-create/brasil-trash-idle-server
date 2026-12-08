// test-reserve-swap.js — Troca bolsa ↔ time nos dois sentidos
// (pedido do Lucas, 2026-12-08):
//   - Na Bolsa aparecem TODOS os adquiridos, com botões: quem já está
//     na equipe fica com o botão "Ir pra equipe" travado/desabilitado
//     (já está na equipe); só quem está na bolsa tem o botão ativo.
//   - Na equipe da esquerda, cada membro tem o botão "Colocar na
//     bolsa" — menos o boneco ativo (em campo), que nunca sai.
//   - Equipe cheia (5/5) + "Ir pra equipe" no da bolsa: o player
//     ESCOLHE por qual membro do time trocar (não é automático).
//   - Nível, XP, HP e stats sorteados de cada um são mantidos (ficam
//     em S.charState, por id — a troca só move os registros de lugar)
//     e a troca persiste no save do servidor (BTI.saveNow).
//   - Regras: fundador nunca vai pra bolsa; quem está em campo não
//     troca; dentro da Boate, pra equipe só entra quem já é Nv. 20.
// Rodar: node test-reserve-swap.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'game', 'index.html'), 'utf8');
const rules = require('./gameRules');

// --- 1. Botões existem no index.html ---
assert(html.includes('Ir pra equipe'), 'botão "Ir pra equipe" não existe na Bolsa');
assert(html.includes('Colocar na bolsa'), 'botão "Colocar na bolsa" não existe no painel EQUIPE');
assert(html.includes('team-bag-btn'), 'botão da bolsa no painel EQUIPE (team-bag-btn) não existe');
assert(html.includes('function swapReserveWithTeam'), 'swapReserveWithTeam não existe');
assert(html.includes('function moveReserveToTeam'), 'moveReserveToTeam não existe');
assert(html.includes('function moveTeamMemberToBag'), 'moveTeamMemberToBag não existe');
assert(html.includes('Trocar por '), 'escolha de com quem trocar (select "Trocar por ...") não existe');

// --- 2. Funções reais extraídas do index.html ---
const start = html.indexOf('function recruitById(id)');
const end = html.indexOf('function recruitAttackFx', start);
assert(start > 0 && end > start, 'bloco recruitById..autoSwapAfterDeath não encontrado no index.html');
const src = html.slice(start, end);

const CARAVANA_RECRUITS = [
  { id: 'daniel', name: 'Daniel', role: 'Açougueiro', rarity: 'comum', combat: 'melee', weapon: 'Cutelo', dmg: 8, stats: { hp: 30, atk: 40, def: 20 } },
  { id: 'paulao', name: 'Paulão', role: 'Borracheiro', rarity: 'comum', combat: 'melee', weapon: 'Chave de roda', dmg: 9, stats: { hp: 32, atk: 42, def: 22 } },
  { id: 'ana', name: 'Ana', role: 'Macumbeira', rarity: 'comum', combat: 'ranged', weapon: 'Feitiço', dmg: 8, stats: { hp: 28, atk: 44, def: 18 } },
  { id: 'juca', name: 'Juca', role: 'Bombeiro', rarity: 'incomum', combat: 'ranged', weapon: 'Mangueira', dmg: 11, stats: { hp: 34, atk: 46, def: 24 } },
  { id: 'bete', name: 'Bete', role: 'Enfermeira Caolha', rarity: 'incomum', combat: 'ranged', weapon: 'Seringas', dmg: 12, stats: { hp: 30, atk: 48, def: 26 } },
];
const FIGHTERS = [
  { id: 'lucas', name: 'Lucas', stats: { hp: 46, atk: 48, def: 50 } },
  { id: 'higor', name: 'Higor', stats: { hp: 36, atk: 56, def: 41 } },
];

function baseS() {
  return {
    fighter: { id: 'lucas', name: 'Lucas' },
    starterId: 'lucas', level: 20, xp: 0, map: null, gold: 0, tickets: 0,
    recruits: [
      { id: 'daniel', name: 'Daniel', level: 12 },
      { id: 'ana', name: 'Ana', level: 11 },
    ],
    reserve: [{ id: 'juca', name: 'Juca', level: 10 }],
    charState: {
      lucas: { level: 20, xp: 0, hp: 80 },
      daniel: { level: 12, xp: 0, hp: 40 },
      ana: { level: 11, xp: 0, hp: 30 },
      juca: { level: 10, xp: 0, hp: 40 },
    },
    rmtListings: [],
  };
}

let toasts = [];
let saveCalls = 0;
const ctx = {
  S: baseS(),
  CARAVANA_RECRUITS,
  FIGHTERS,
  loadImg: function () {},
  fighterHpForLevel: function () { return 100; },
  fighterDamageForLevel: function () { return 10; },
  fighterDefForLevel: function () { return 10; },
  recruitEntryLevel: function () { return 10; },
  playerCurrHp: function () { return 80; },
  playerMaxHp: function () { return 100; },
  inBoate: function () { return !!(ctx.S && ctx.S.map && ctx.S.map.isBoate); },
  boateEnteredAt: 0,
  boateEndFrozen: false,
  toast: function (m) { toasts.push(m); },
  log: function () {},
  renderBag: function () {},
  renderTeam: function () {},
  renderFighterMini: function () {},
  updateHUD: function () {},
  player: {},
  window: { BTI: { saveNow: function () { saveCalls++; } } },
  console,
};
vm.createContext(ctx);
vm.runInContext(src + '\nthis.__swap = swapReserveWithTeam; this.__toTeam = moveReserveToTeam; this.__toBag = moveTeamMemberToBag;', ctx);
const swap = (a, b) => vm.runInContext(`__swap(${JSON.stringify(a)}, ${JSON.stringify(b)})`, ctx);
const toTeam = (a) => vm.runInContext(`__toTeam(${JSON.stringify(a)})`, ctx);
const toBag = (a) => vm.runInContext(`__toBag(${JSON.stringify(a)})`, ctx);
const ids = (arr) => (arr || []).map(function (r) { return r.id; });

function reset() {
  ctx.S = baseS();
  ctx.boateEnteredAt = 0;
  ctx.boateEndFrozen = false;
  toasts = [];
  saveCalls = 0;
}

// --- 3. Troca bolsa ↔ time (equipe cheia de escolha, aqui com slot) ---
reset();
assert.strictEqual(swap('juca', 'daniel'), true, 'troca juca ↔ daniel deveria funcionar');
assert.deepStrictEqual(ids(ctx.S.recruits), ['ana', 'juca'], 'juca entrou pra equipe no lugar do daniel');
assert.deepStrictEqual(ids(ctx.S.reserve), ['daniel'], 'daniel foi pra bolsa');
assert.strictEqual(ctx.S.charState.daniel.level, 12, 'nível do daniel mantido (12)');
assert.strictEqual(ctx.S.charState.daniel.hp, 40, 'HP do daniel mantido (40)');
assert.strictEqual(ctx.S.charState.juca.level, 10, 'nível do juca mantido (10)');
assert.strictEqual(saveCalls, 1, 'troca deveria persistir no save do servidor (BTI.saveNow)');
assert.strictEqual(rules.validateSave(ctx.S).length, 0, 'save depois da troca deveria passar na validação: ' + rules.validateSave(ctx.S).join('; '));

// --- 4. Bolsa → time com slot livre: só entra, sem tirar ninguém ---
reset();
assert.strictEqual(toTeam('juca'), true, 'juca deveria entrar pra equipe com slot livre');
assert.deepStrictEqual(ids(ctx.S.recruits), ['daniel', 'ana', 'juca'], 'juca entrou pra equipe');
assert.deepStrictEqual(ids(ctx.S.reserve), [], 'bolsa ficou vazia');
assert.strictEqual(ctx.S.charState.juca.hp, 40, 'HP do juca mantido (40)');

// --- 5. Time → bolsa (botão da esquerda), menos o ativo ---
reset();
assert.strictEqual(toBag('ana'), true, 'ana deveria ir pra bolsa');
assert.deepStrictEqual(ids(ctx.S.recruits), ['daniel'], 'ana saiu da equipe');
assert.deepStrictEqual(ids(ctx.S.reserve), ['juca', 'ana'], 'ana foi pra bolsa');
assert.strictEqual(ctx.S.charState.ana.level, 11, 'nível da ana mantido (11)');
assert.strictEqual(saveCalls, 1, 'ida pra bolsa deveria persistir no save');

// --- 6. Fundador nunca vai pra bolsa; quem está em campo não troca ---
reset();
assert.strictEqual(toBag('lucas'), false, 'fundador não deveria ir pra bolsa');
assert.strictEqual(swap('juca', 'lucas'), false, 'troca com o fundador deveria ser barrada');
ctx.S = baseS();
ctx.S.fighter = { id: 'paulao', name: 'Paulão' };
ctx.S.level = 15;
ctx.S.recruits = [{ id: 'paulao', name: 'Paulão', level: 15 }, { id: 'daniel', name: 'Daniel', level: 12 }];
ctx.S.charState.paulao = { level: 15, xp: 0, hp: 50 };
assert.strictEqual(swap('juca', 'paulao'), false, 'troca com quem está em campo deveria ser barrada');
assert.strictEqual(toBag('paulao'), false, 'quem está em campo não deveria ir pra bolsa');
assert.deepStrictEqual(ids(ctx.S.recruits), ['paulao', 'daniel'], 'equipe intacta depois das trocas barradas');

// --- 7. Dentro da Boate, pra equipe só entra quem já é Nv. 20 ---
reset();
ctx.S.map = { isBoate: true };
ctx.boateEnteredAt = 1;
assert.strictEqual(toTeam('juca'), false, 'juca Nv. 10 não deveria entrar pra equipe dentro da Boate');
assert.strictEqual(swap('juca', 'daniel'), false, 'troca com juca Nv. 10 dentro da Boate deveria ser barrada');
assert.deepStrictEqual(ids(ctx.S.recruits), ['daniel', 'ana'], 'equipe intacta na Boate');
// No fim travado dos 12 min (visita encerrada) a troca volta a ser livre.
ctx.boateEndFrozen = true;
assert.strictEqual(swap('juca', 'daniel'), true, 'no fim travado da Boate a troca deveria ser livre');
assert.deepStrictEqual(ids(ctx.S.recruits), ['ana', 'juca'], 'juca entrou pra equipe no fim da Boate');

// --- 8. Caído não entra pra equipe; anunciado no RMT não troca ---
reset();
ctx.S.charState.juca.hp = 0;
assert.strictEqual(toTeam('juca'), false, 'juca caído (HP 0) não deveria entrar pra equipe');
reset();
ctx.S.rmtListings = [{ kind: 'member', memberId: 'juca' }];
assert.strictEqual(toTeam('juca'), false, 'juca anunciado no RMT não deveria trocar');
assert.strictEqual(swap('juca', 'daniel'), false, 'troca com juca anunciado deveria ser barrada');

// --- 9. Equipe cheia: "Ir pra equipe" com slot livre não entra sozinho ---
reset();
ctx.S.recruits = [
  { id: 'daniel', name: 'Daniel', level: 12 },
  { id: 'ana', name: 'Ana', level: 11 },
  { id: 'paulao', name: 'Paulão', level: 15 },
  { id: 'juca', name: 'Juca', level: 10 },
];
ctx.S.charState.paulao = { level: 15, xp: 0, hp: 50 };
ctx.S.charState.bete = { level: 10, xp: 0, hp: 40 };
// Equipe cheia (5/5): fundador + 4 — a Bete, na bolsa, só entra trocando.
ctx.S.reserve = [{ id: 'bete', name: 'Bete', level: 10 }];
assert.strictEqual(vm.runInContext('teamSize()', ctx), 5, 'equipe cheia deveria ser 5/5');
assert.strictEqual(toTeam('bete'), false, 'com a equipe cheia, "Ir pra equipe" não deveria entrar sozinho — precisa trocar por um do time');
assert.strictEqual(swap('bete', 'ana'), true, 'com a equipe cheia, a troca Bete ↔ Ana (escolha do player) deveria funcionar');
assert.deepStrictEqual(ids(ctx.S.recruits), ['daniel', 'paulao', 'juca', 'bete'], 'bete entrou pra equipe no lugar da ana');
assert.deepStrictEqual(ids(ctx.S.reserve), ['ana'], 'ana foi pra bolsa');

console.log('test-reserve-swap: OK — troca bolsa ↔ time nos dois sentidos, escolha manual com equipe cheia, fundador e ativo protegidos, trava da Boate, save persistido');
