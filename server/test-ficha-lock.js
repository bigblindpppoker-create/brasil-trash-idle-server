// test-ficha-lock.js — Sombra do Bestiário igual à da Boate + ficha travada
// (pedido do Lucas, 2026-12-08): a primeira sombra (brightness(0) sobre
// fundo preto) virou um quadrado preto — e marcava o próprio fundador
// como não possuído. Correção do Lucas: manter a sombra, mas IGUAL à da
// Boate — silhueta CINZA (não preta total) sobre fundo roxo, para o
// formato do boneco continuar visível. Só quem o player NÃO tem fica
// com a silhueta; quem ele tem (fundador + equipe) aparece normal.
// A ficha continua travada: só abre a ficha de quem o player tem.
// Rodar: node test-ficha-lock.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'game', 'index.html'), 'utf8');

// --- 1. Sombra cinza sobre fundo roxo (igual à Boate), nunca preta total ---
assert(html.includes('.char-shadow'), 'char-shadow sumiu do index.html');
assert(!html.includes('brightness(0)'), 'brightness(0) (preto total) ainda existe no index.html');
assert(html.includes('brightness(.38)'), 'silhueta deveria ser cinza (brightness(.38))');
assert(html.includes('.member-icon-wrap.unowned'), 'fundo roxo do não possuído (.unowned) não existe');
assert(html.includes("char-shadow") && html.includes(' unowned'), 'Bestiário deveria aplicar sombra + fundo roxo a quem não é possuído');

// --- 2. Ficha travada no openFicha ---
const guard = 'if(!f || !isOwnedFighter(f.id)){ toast("Você ainda não tem esse personagem."); return; }';
assert(html.includes(guard), 'openFicha não trava a ficha de quem não é possuído');

// --- 3. Posse corrigida: extrai as funções reais e testa ---
const start = html.indexOf('function recruitById(id)');
const end = html.indexOf('function combatLabel', start);
assert(start > 0 && end > start, 'bloco recruitById/isOwnedFighter não encontrado');
const src = html.slice(start, end);

const CARAVANA_RECRUITS = [
  { id: 'paulao', name: 'Paulão' },
  { id: 'daniel', name: 'Daniel' },
];
const ctx = {
  S: { fighter: null, starterId: null, recruits: [], charState: {} },
  CARAVANA_RECRUITS,
  console,
};
vm.createContext(ctx);
vm.runInContext(src + '\nthis.__owned = isOwnedFighter;', ctx);
const owned = (id) => vm.runInContext(`isOwnedFighter(${JSON.stringify(id)})`, ctx);

// Fundador em campo: possuído.
ctx.S = { fighter: { id: 'lucas' }, starterId: 'lucas', recruits: [], charState: {} };
assert.strictEqual(owned('lucas'), true, 'fundador em campo deveria ser possuído');

// O BUG: fundador fora de campo (outro membro em campo) era marcado como
// não possuído, porque só S.fighter era checado. Agora é possuído.
ctx.S = { fighter: { id: 'paulao' }, starterId: 'lucas', recruits: [{ id: 'paulao', name: 'Paulão' }], charState: { lucas: { level: 42 } } };
assert.strictEqual(owned('lucas'), true, 'fundador fora de campo (starterId) deveria ser possuído');
assert.strictEqual(owned('paulao'), true, 'recruta em campo deveria ser possuído');

// Fundador na equipe só via charState (sem starterId salvo): possuído.
ctx.S = { fighter: { id: 'paulao' }, starterId: null, recruits: [{ id: 'paulao', name: 'Paulão' }], charState: { lucas: { level: 10 } } };
assert.strictEqual(owned('lucas'), true, 'fundador com charState deveria ser possuído');

// Quem ele não tem: fundador que nunca escolheu e recruta fora da equipe.
ctx.S = { fighter: { id: 'lucas' }, starterId: 'lucas', recruits: [], charState: { lucas: { level: 5 } } };
assert.strictEqual(owned('higor'), false, 'fundador não escolhido não deveria ser possuído');
assert.strictEqual(owned('daniel'), false, 'recruta fora da equipe não deveria ser possuído');

console.log('test-ficha-lock: OK — sombra cinza sobre fundo roxo (igual à Boate), ficha travada, posse do fundador corrigida');
