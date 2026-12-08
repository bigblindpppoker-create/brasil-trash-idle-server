// test.js — testes das regras + API. Rodar: node test.js
// Não precisa de rede nem de credencial do Google.
'use strict';
const assert = require('assert');
const rules = require('./gameRules');

// XP: Nv. 10 = 9.300 total; Nv. 20 = 98.800; diferença 89.500 (746 abates Nv.10)
assert.strictEqual(rules.xpTotalForLevel(10), 9300);
assert.strictEqual(rules.xpTotalForLevel(20), 98800);
assert.strictEqual(rules.xpTotalForLevel(20) - rules.xpTotalForLevel(10), 89500);
// Dano/HP no Nv. 2 = base; Higor Nv. 21 dá 54 bruto (1 golpe no Segurança, HP 42 após DEF)
const higor = rules.STARTERS.higor;
assert.strictEqual(rules.fighterDamageForLevel(higor, 2), 14);
assert.strictEqual(rules.fighterDamageForLevel(higor, 21), 54);
assert.strictEqual(rules.applyDefReduction(54, 22), 42);
assert.strictEqual(rules.fighterHpForLevel(higor, 2), 36);
// DEF: teto 60%, mínimo 1 por golpe
assert.strictEqual(rules.defReductionFrac(100000) <= 0.60, true);
assert.strictEqual(rules.applyDefReduction(1, 1000), 1);
// Posto: grátis até 15, 250 depois
assert.strictEqual(rules.postoHealCost(15), 0);
assert.strictEqual(rules.postoHealCost(16), 250);
// Boate: cadeado Nv. 20
assert.deepStrictEqual(rules.canEnterBoate(19, 5), { ok: false, reason: 'cadeado Nv. 20' });
assert.deepStrictEqual(rules.canEnterBoate(20, 0), { ok: false, reason: 'sem ticket' });
assert.deepStrictEqual(rules.canEnterBoate(20, 1), { ok: true });
// Drops: mapa inválido rejeitado; sorteio determinístico com random injetado
assert.strictEqual(rules.rollDrop('mapa-que-nao-existe').error, 'mapa inválido');
assert.deepStrictEqual(rules.rollDrop('parque', {}, () => 0), { drop: { name: 'Soco Inglês', bonus: 15 }, ticket: false });
assert.deepStrictEqual(rules.rollDrop('vila', {}, () => 0), { drop: { name: 'Taco de Sinuca Rachado', bonus: 30 }, ticket: true });
// Save inválido rejeitado
assert.ok(rules.validateSave({ starterId: 'x', level: 2, xp: 0, gold: 0, tickets: 0, vip: false }).length > 0);
assert.deepStrictEqual(rules.validateSave({ starterId: 'lucas', level: 2, xp: 0, gold: 0, tickets: 0, vip: false }), []);
assert.ok(rules.validateSave({ starterId: 'lucas', level: 2, xp: 999999, gold: 0, tickets: 0, vip: false }).length > 0);
console.log('gameRules: todos os testes passaram.');

// API (servidor em memória, sem rede externa): sobe numa porta efêmera.
(async () => {
  process.env.DEV_LOGIN = '1';
  process.env.NODE_ENV = 'development'; // M20: dev-login exige NODE_ENV fora de produção
  process.env.DB_PATH = ':memory:';
  // DB_PATH é lido na importação; como já importamos gameRules, reimportar
  // o servidor aqui usaria o db padrão — para o teste de API usamos o
  // servidor com o banco de arquivo temporário e o apagamos depois.
  const server = require('./server');
  await new Promise(r => server.listen(0, r));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;
  const j = async (p, o) => { const r = await fetch(base + p, o); return { s: r.status, b: await r.json().catch(() => ({})) }; };
  let t = await j('/api/health');
  assert.strictEqual(t.s, 200); assert.strictEqual(t.b.ok, true);
  t = await j('/api/auth/google');
  assert.strictEqual(t.s, 501); // sem credencial do Google — esperado
  t = await j('/api/save');
  assert.strictEqual(t.s, 401); // sem sessão
  const loginRes = await fetch(base + '/api/auth/dev-login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Teste' }) });
  assert.strictEqual(loginRes.status, 200);
  const cookie = (loginRes.headers.getSetCookie ? loginRes.headers.getSetCookie()[0] : loginRes.headers.get('set-cookie') || '').split(';')[0];
  assert.ok(cookie.startsWith('bti_session='), 'sessão criada');
  const authJson = async (p, o) => { const r = await fetch(base + p, Object.assign({ headers: { Cookie: cookie } }, o || {})); return { s: r.status, b: await r.json().catch(() => ({})) }; };
  t = await authJson('/api/save', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ save: { starterId: 'lucas', level: 2, xp: 0, gold: 42, tickets: 0, vip: true } }) });
  assert.strictEqual(t.s, 200); // vip:true do cliente é descartado pelo servidor (só pagamento marca VIP)
  t = await authJson('/api/save');
  assert.strictEqual(t.s, 200);
  assert.strictEqual(t.b.save.gold, 42);
  // TEMPORÁRIO (VIP_FREE_FOR_ALL, teste 2026-12-07): todo mundo tem VIP;
  // o que prova que o vip:true do cliente foi descartado é o
  // vipPaidUntil null — o cliente não se registrou como VIP pago.
  assert.strictEqual(t.b.save.vip, true);
  assert.strictEqual(t.b.save.vipPaidUntil, null);
  // Boate: o servidor lê nível/tickets do SAVE, não do corpo.
  t = await authJson('/api/save', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ save: { starterId: 'lucas', level: 19, xp: 0, gold: 0, tickets: 5, vip: false } }) });
  assert.strictEqual(t.s, 200);
  t = await authJson('/api/event/boate-enter', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({}) });
  assert.strictEqual(t.s, 403); // cadeado Nv. 20, mesmo com ticket
  t = await authJson('/api/save', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ save: { starterId: 'lucas', level: 20, xp: 0, gold: 0, tickets: 1, vip: false } }) });
  assert.strictEqual(t.s, 200);
  t = await authJson('/api/event/boate-enter', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({}) });
  assert.strictEqual(t.s, 200); // Nv. 20 com ticket: entra e o ticket é consumido no servidor
  assert.strictEqual(t.b.tickets, 0);
  // Posto: custo pelo nível do FUNDADOR, Soro quando não tem ouro p/ cura paga.
  t = await authJson('/api/save', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ save: { starterId: 'lucas', level: 20, xp: 0, gold: 0, tickets: 0, vip: false } }) });
  assert.strictEqual(t.s, 200);
  t = await authJson('/api/event/posto-heal', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({}) });
  assert.deepStrictEqual(t.b, { ok: true, cost: 250, soro: true, gold: 0 }); // sem ouro p/ cura paga -> Soro
  console.log(`API: health/Google-501/sem-sessão/save/boate/posto OK (porta ${port}).`);
  server.close();
  console.log('TODOS OS TESTES PASSARAM.');
})().catch(e => { console.error('FALHA:', e); process.exit(1); });
