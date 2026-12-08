// test-chat-buff.js — Chat global + RMT (item 6) e persistência do buff
// do Shop (item 8).
//   Chat:
//   1. Sem sessão -> 401. Sala inválida -> 400. Mensagem vazia -> 400.
//   2. POST global aparece no GET global (com o nome da máfia do save,
//      não com o nome que o cliente mandar); não aparece no GET rmt.
//   3. Anúncio RMT posta sozinho no chat rmt (📢 BOLSA).
//   4. Cooldown: 2ª mensagem em menos de 2 s -> 429.
//   Buff (item 8):
//   5. POST /api/shop/activate-buff com buff/duração inválidos -> 400.
//   6. Ativar Luvas 1h grava activeBuffs no save do SERVIDOR (sobrevive
//      ao reload: GET /api/save devolve o buff com expiresAt futuro).
//   7. Ativar de novo soma o tempo (estende o expiresAt).
// Rodar: node test-chat-buff.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const TEST_DB = path.join(os.tmpdir(), `chat-buff-test-${process.pid}.db`);
process.env.DB_PATH = TEST_DB;
process.env.DEV_LOGIN = '1';
process.env.NODE_ENV = 'development';
delete process.env.PIX_ENABLED;
delete process.env.PIX_KEY;

(async () => {
  const db = require('./db');
  const rules = require('./gameRules');
  const server = require('./server');
  await new Promise(r => server.listen(0, r));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;
  const login = async (name) => {
    const r = await fetch(base + '/api/auth/dev-login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) });
    assert.strictEqual(r.status, 200);
    const cookie = (r.headers.getSetCookie ? r.headers.getSetCookie()[0] : r.headers.get('set-cookie') || '').split(';')[0];
    return { cookie };
  };
  const call = async (cookie, p, o) => {
    const r = await fetch(base + p, Object.assign({ headers: { Cookie: cookie, 'Content-Type': 'application/json' } }, o || {}));
    return { s: r.status, b: await r.json().catch(() => ({})) };
  };
  const noAuth = async (p, o) => {
    const r = await fetch(base + p, Object.assign({ headers: { 'Content-Type': 'application/json' } }, o || {}));
    return { s: r.status, b: await r.json().catch(() => ({})) };
  };
  const alice = await login('Alice');
  const bob = await login('Bob');
  // Nome da máfia no save da Alice (é ele que aparece no chat).
  // Regra de anúncio do RMT (decisão do Lucas, 2026-12-08): máfia
  // Nv. 35+ e equipe fechada com 5 — fundador Nv. 35 (601.800 XP) +
  // 4 recrutas Nv. 10 = máfia 35.
  const aliceSave = { starterId: 'lucas', level: 35, xp: 0, gold: 0, tickets: 0, vip: false, hp: null, name: 'Máfia da Alice', fighter: { id: 'lucas' }, map: { id: 'parque' }, equipped: [], inventory: [{ name: 'Cano de Ferro', bonus: 26 }], potions: {}, revives: {},
    recruits: [{ id: 'daniel', name: 'Daniel', level: 10 }, { id: 'paulao', name: 'Paulão', level: 10 }, { id: 'ana', name: 'Ana', level: 10 }, { id: 'roberto', name: 'Roberto', level: 10 }],
    charState: { lucas: { level: 35, xp: 0 }, daniel: { level: 10, xp: 0 }, paulao: { level: 10, xp: 0 }, ana: { level: 10, xp: 0 }, roberto: { level: 10, xp: 0 } },
    rmtListings: [], buffs: {}, activeBuffs: [], bags: 0, sinceDrop: 0 };
  let t = await call(alice.cookie, '/api/save', { method: 'POST', body: JSON.stringify({ save: aliceSave }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));

  // --- Chat: auth e validação ---
  t = await noAuth('/api/chat?room=global');
  assert.strictEqual(t.s, 401, 'chat sem sessão é 401');
  t = await call(alice.cookie, '/api/chat?room=errada');
  assert.strictEqual(t.s, 400, 'sala inválida é 400');
  t = await call(alice.cookie, '/api/chat', { method: 'POST', body: JSON.stringify({ room: 'global', text: '   ' }) });
  assert.strictEqual(t.s, 400, 'mensagem vazia é 400');
  t = await call(alice.cookie, '/api/chat', { method: 'POST', body: JSON.stringify({ room: 'global', text: 'x'.repeat(301) }) });
  assert.strictEqual(t.s, 400, 'mensagem > 300 é 400');

  // --- Chat: post global aparece no global, não no rmt, com o nome da máfia ---
  t = await call(alice.cookie, '/api/chat', { method: 'POST', body: JSON.stringify({ room: 'global', text: 'salve, galera' }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  assert.strictEqual(t.b.message.text, 'salve, galera');
  assert.strictEqual(t.b.message.name, 'Máfia da Alice', 'nome exibido é o nome da máfia do save');
  t = await call(bob.cookie, '/api/chat?room=global');
  assert.strictEqual(t.s, 200);
  assert.strictEqual(t.b.messages.length, 1, 'Bob vê a mensagem da Alice no global');
  assert.strictEqual(t.b.messages[0].text, 'salve, galera');
  t = await call(bob.cookie, '/api/chat?room=rmt');
  assert.strictEqual(t.b.messages.length, 0, 'nada no rmt ainda');
  // since: só mensagens novas.
  const lastId = t.b.messages.length ? 0 : 0;
  t = await call(bob.cookie, '/api/chat?room=global&since=' + 1);
  assert.strictEqual(t.b.messages.length, 0, 'since=1 não devolve a mensagem id 1');

  // --- Chat: cooldown de 2 s ---
  t = await call(alice.cookie, '/api/chat', { method: 'POST', body: JSON.stringify({ room: 'global', text: 'rápido demais' }) });
  assert.strictEqual(t.s, 429, '2ª mensagem em < 2 s é 429');

  // --- Chat RMT: anúncio posta sozinho ---
  t = await call(alice.cookie, '/api/rmt/announce', { method: 'POST', body: JSON.stringify({ kind: 'item', name: 'Cano de Ferro', pricePix: 10 , sellerPixKey: 'alice@pix'}) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  t = await call(bob.cookie, '/api/chat?room=rmt');
  assert.strictEqual(t.b.messages.length, 1, 'anúncio aparece no chat rmt');
  assert.ok(t.b.messages[0].text.includes('Máfia da Alice'), 'anúncio cita a máfia vendedora');
  assert.ok(t.b.messages[0].text.includes('Cano de Ferro'), 'anúncio cita o item');
  assert.ok(t.b.messages[0].text.includes('10,00'), 'anúncio cita o preço');

  // --- Buff do Shop: validação ---
  t = await call(alice.cookie, '/api/shop/activate-buff', { method: 'POST', body: JSON.stringify({ buffId: 'invalido', durationMs: 3600000 }) });
  assert.strictEqual(t.s, 400, 'buff desconhecido é 400');
  t = await call(alice.cookie, '/api/shop/activate-buff', { method: 'POST', body: JSON.stringify({ buffId: 'luvas', durationMs: 123456 }) });
  assert.strictEqual(t.s, 400, 'duração fora da tabela (Luvas só 1h/2h/3h) é 400');
  t = await call(alice.cookie, '/api/shop/activate-buff', { method: 'POST', body: JSON.stringify({ buffId: 'aura', durationMs: 3600000 }) });
  assert.strictEqual(t.s, 400, 'Aura 1h é 400 — Aura só tem 20min');
  t = await call(alice.cookie, '/api/shop/activate-buff', { method: 'POST', body: JSON.stringify({ buffId: 'aura', durationMs: 1200000 }) });
  assert.strictEqual(t.s, 200, 'Aura 20min é 200: ' + JSON.stringify(t));

  // --- Buff do Shop: persiste no save do servidor (sobrevive ao reload) ---
  const before = Date.now();
  t = await call(alice.cookie, '/api/shop/activate-buff', { method: 'POST', body: JSON.stringify({ buffId: 'luvas', durationMs: 3600000 }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t));
  assert.ok(t.b.expiresAt > before + 3500000, 'expiresAt ~1h no futuro');
  const firstExpires = t.b.expiresAt;
  // Reload: GET /api/save devolve o buff ativo.
  t = await call(alice.cookie, '/api/save');
  assert.strictEqual(t.s, 200);
  const buffs = (t.b.save && t.b.save.activeBuffs) || [];
  const luvas = buffs.find(b => b.id === 'luvas');
  assert.ok(luvas, 'buff Luvas no save após reload');
  assert.ok(luvas.expiresAt > Date.now(), 'buff ainda válido após reload');
  assert.ok(rules.buffActiveIn(t.b.save, 'luvas', Date.now()), 'rules.buffActiveIn confirma Luvas ativa');
  // Ativar de novo soma o tempo.
  t = await call(alice.cookie, '/api/shop/activate-buff', { method: 'POST', body: JSON.stringify({ buffId: 'luvas', durationMs: 3600000 }) });
  assert.strictEqual(t.s, 200);
  assert.ok(t.b.expiresAt > firstExpires + 3500000, 'segunda ativação estende o expiresAt');

  console.log('Chat global + RMT e persistência do buff do Shop: OK.');
  server.close();
  try { fs.unlinkSync(TEST_DB); } catch {}
  console.log('TODOS OS TESTES DO CHAT + BUFF PASSARAM.');
})().catch(e => { console.error('FALHA:', e); try { fs.unlinkSync(TEST_DB); } catch {} process.exit(1); });
