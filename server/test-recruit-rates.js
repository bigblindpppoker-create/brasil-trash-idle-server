// Teste de regressão das chances de recruta da Boate (2026-12-07):
// o que vale é 28,1% total por saída vitoriosa (56,2% com Aura) —
// Comum 3% cada (6), Incomum 1,5% cada (5), Raro 0,8% cada (2),
// Ultra Raro 0,2% cada (5: A Macaca + 4 ex-iniciais). A rodada de
// lançamento tinha inflado para 5%/3%/2%/0,5% (total 51,5%, 95% com
// Aura) e o texto do jogo mostrava 51,5%. Este teste trava os valores
// certos no servidor e no texto visível do cliente.
'use strict';
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const rules = require('./gameRules');

function seqRandom(values) {
  let i = 0;
  return () => (i < values.length ? values[i++] : 0);
}

// --- 1. Tabela do servidor ---
assert.deepStrictEqual(rules.RECRUIT_CHANCES,
  { comum: 0.03, incomum: 0.015, raro: 0.008, ultra: 0.002 },
  'chances por raridade no servidor');
assert.ok(Math.abs(rules.RECRUIT_TOTAL - 0.281) < 1e-12,
  'total por saída vitoriosa = 28,1%, era ' + rules.RECRUIT_TOTAL);
assert.strictEqual(rules.CARAVANA_RARITIES.comum.chanceLabel, '3%');
assert.strictEqual(rules.CARAVANA_RARITIES.incomum.chanceLabel, '1,5%');
assert.strictEqual(rules.CARAVANA_RARITIES.raro.chanceLabel, '0,8%');
assert.strictEqual(rules.CARAVANA_RARITIES.ultra.chanceLabel, '0,2%');
assert.strictEqual(rules.CARAVANA_RECRUITS.length, 18, '18 recrutas no catálogo');

// --- 2. Sorteio determinístico no servidor ---
// 0,29 >= 0,281: sem recruta, pity soma 1.
let r = rules.rollRecruit([], { aura: false, recruitPity: 0 }, seqRandom([0.29]));
assert.strictEqual(r.recruit, null, '0,29 não cai no sorteio de 28,1%');
assert.strictEqual(r.recruitPity, 1);
// 0,27 < 0,281 e pick 0: primeiro do pool (Daniel).
r = rules.rollRecruit([], { aura: false, recruitPity: 0 }, seqRandom([0.27, 0]));
assert.strictEqual(r.recruit && r.recruit.id, 'daniel', 'sorteio cai e pega o 1º do pool');
assert.strictEqual(r.recruitPity, 0, 'recruta zera o pity');
// Com Aura o total é 56,2%: 0,57 não cai, 0,55 cai no último ultra (Baleia).
r = rules.rollRecruit([], { aura: true, recruitPity: 0 }, seqRandom([0.57]));
assert.strictEqual(r.recruit, null, '0,57 não cai no sorteio de 56,2% com Aura');
r = rules.rollRecruit([], { aura: true, recruitPity: 0 }, seqRandom([0.55, 0.999]));
assert.strictEqual(r.recruit && r.recruit.id, 'ultra-baleia',
  'com Aura, pick no fim do pool pega o último ultra');
// Pity: com 4 saídas sem recruta, a 5ª garante mesmo com random alto.
r = rules.rollRecruit([], { aura: false, recruitPity: 4 }, seqRandom([0.99, 0]));
assert.ok(r.recruit, 'pity 4 garante recruta na 5ª saída');
assert.strictEqual(r.guaranteed, true);
assert.strictEqual(r.recruitPity, 0);

// --- 3. Texto visível do cliente mostra os valores certos ---
const html = fs.readFileSync(path.join(__dirname, '..', 'game', 'index.html'), 'utf8');
for (const txt of ['28,1%', 'Comuns 3%', 'Incomuns 1,5%', 'Raros 0,8%', 'Ultra Raros 0,2%', 'Comum 3% → 6%']) {
  assert.ok(html.includes(txt), 'cliente mostra "' + txt + '"');
}
assert.ok(!html.includes('51,5%'), 'cliente não mostra mais 51,5% em lugar nenhum');
assert.ok(!html.includes('Comuns 5%'), 'cliente não mostra mais Comuns 5%');
assert.ok(!html.includes('0,5% cada'), 'cliente não mostra mais Ultra 0,5%');

// --- 4. Stats sorteados ±6: o trio nunca é (0,0,0) (item 9) ---
// Cada stat rola -6..+6 independente; se os três caem em 0, o sorteio
// do trio recomeça. 2000 rolagens não podem dar nenhum trio todo zero,
// e nenhum delta pode sair de [-6,+6].
const BASE = { hp: 46, atk: 48, def: 50 };
let allZero = 0;
for (let i = 0; i < 2000; i++) {
  const st = rules.rollStats(BASE);
  const d = { hp: st.hp - BASE.hp, atk: st.atk - BASE.atk, def: st.def - BASE.def };
  for (const k of ['hp', 'atk', 'def']) assert.ok(d[k] >= -6 && d[k] <= 6, 'delta ' + k + ' em [-6,+6], era ' + d[k]);
  if (d.hp === 0 && d.atk === 0 && d.def === 0) allZero++;
}
assert.strictEqual(allZero, 0, 'nenhum trio (0,0,0) em 2000 rolagens');
// O cliente tem a mesma regra (ensureRolledStats): o sorteio local
// também re-rola o trio todo zero.
assert.ok(html.includes('Os três deltas nunca são 0 ao mesmo tempo'), 'cliente re-rola o trio todo zero');

console.log('recruit-rates: OK (28,1% total, 56,2% com Aura; pity na 5ª mantido).');
