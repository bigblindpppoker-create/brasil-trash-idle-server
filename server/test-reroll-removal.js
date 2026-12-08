// test-reroll-removal.js — erro de save do Higor (2026-12-07):
// Depois de clicar em "Rerolar os stats" na ficha do fundador, o save
// passou a dar erro. Causa reproduzida aqui: o reroll trocava o sorteio
// guardado (charState.rolledStats) mas NÃO atualizava S.fighter.stats —
// o clamp de S.hp em playerMaxHp() usava os stats VELHOS e não fazia
// nada, então o save ia com HP acima do máximo do NOVO sorteio e o
// servidor rejeitava (validateSave: "hp inválido" + "hp em campo
// inválido") — POST /api/save 400, 5 retries e o aviso de save falhou.
//
// O reroll manual (1x por personagem, 5.000 ouro) era da rodada de
// lançamento e o Lucas NÃO tinha pedido — foi REMOVIDO. Fica só o
// sorteio ±6 automático ao escolher o fundador / recruta, que ele já
// aprovou em 2026-12-05. De quebra, saveFieldState agora trava o HP
// em campo no máximo do lutador, pra um HP velho nunca mais rejeitar
// um save.
// Rodar: node test-reroll-removal.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

const rules = require('./gameRules.js');
const html = fs.readFileSync('../game/index.html', 'utf8');
const gameRulesSrc = fs.readFileSync('./gameRules.js', 'utf8');

// 1) O botão/função de reroll sumiu do jogo e do servidor.
assert(!html.includes('fichaRerollBtn'), 'botão de reroll ainda existe no HTML');
assert(!html.includes('rerollRolledStats'), 'função rerollRolledStats ainda existe');
assert(!html.includes('REROLL_COST'), 'REROLL_COST ainda existe no jogo');
assert(!gameRulesSrc.includes('REROLL_COST'), 'REROLL_COST ainda existe no servidor');
assert.strictEqual(rules.REROLL_COST, undefined, 'REROLL_COST ainda é exportado');
// O selo do sorteio ±6 (aprovado) continua na ficha.
assert(html.includes('STATS SORTEADOS DESTE PERSONAGEM'), 'selo do sorteio sumiu da ficha');
assert(html.includes('ensureRolledStats'), 'sorteio automático ao escolher o fundador sumiu');

// 2) Reprodução do erro do Higor: fundador Higor (base hp 36), sorteio
// inicial +6 (hp 42, HP cheio), reroll para hp 30 mas S.hp ficou 42.
const poisonedSave = {
  starterId: 'higor', name: 'Higor', level: 2, xp: 0, gold: 100,
  tickets: 0, kills: 0, hp: 42,
  fighter: { id: 'higor' },
  charState: { higor: { level: 2, xp: 0, hp: 42,
    rolledStats: { hp: 30, atk: 56, def: 41 },
    baseStats: { hp: 36, atk: 56, def: 41 },
    roll: { hp: -6, atk: 0, def: 0 }, rerolled: true } },
};
const errors = rules.validateSave(poisonedSave);
assert(errors.includes('hp inválido: higor'), 'validateSave não rejeita o save envenenado: ' + errors);
assert(errors.includes('hp em campo inválido'), 'validateSave não rejeita o HP em campo: ' + errors);

// 3) O mesmo save, com o HP travado no máximo do sorteio novo (o que
// saveFieldState faz agora), passa na validação.
const fixedSave = JSON.parse(JSON.stringify(poisonedSave));
fixedSave.hp = 30;
fixedSave.charState.higor.hp = 30;
assert.deepStrictEqual(rules.validateSave(fixedSave), [], 'save com HP travado deveria passar');

// 4) A trava real do cliente: extrai saveFieldState do jogo e roda com
// um S envenenado (HP 42, máximo 30) — tem que sair travado em 30.
const m = html.match(/function saveFieldState\(\)\{[\s\S]*?\n\}/);
assert(m, 'saveFieldState não encontrada no jogo');
assert(m[0].includes('playerMaxHp()'), 'saveFieldState não trava o HP no máximo');
const sandbox = {
  S: { fighter: { id: 'higor' }, charState: {}, level: 2, xp: 0, hp: 42 },
  playerMaxHp: () => 30,
  recruitEntryById: () => null,
};
sandbox.playerCurrHp = () => Math.min(sandbox.S.hp, 30);
vm.createContext(sandbox);
vm.runInContext(m[0] + '\nsaveFieldState();', sandbox);
assert.strictEqual(sandbox.S.hp, 30, 'HP em campo não foi travado no máximo');
assert.strictEqual(sandbox.S.charState.higor.hp, 30, 'HP guardado não foi travado no máximo');

console.log('4. Reroll removido + save do Higor (HP travado no máximo): OK.');
