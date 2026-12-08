// test-vip-free.js — VIP liberado geral (TEMPORÁRIO, teste 2026-12-07).
//  1. vipActive() retorna true para qualquer conta enquanto
//     VIP_FREE_FOR_ALL estiver ligado em gameRules.js; a lógica pura de
//     expiração continua em vipPaidOrTrial() e não mudou.
//  2. Via API: conta nova sem pagar nada recebe save.vip=true no GET
//     /api/save, e um POST /api/save com vip:false não tira o VIP.
// Para voltar ao normal: VIP_FREE_FOR_ALL = false em gameRules.js.
// Rodar: node test-vip-free.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const rules = require('./gameRules');

// ============ 1. Unidade: chave ligada + expiração intacta ============
assert.strictEqual(rules.VIP_FREE_FOR_ALL, true, 'chave temporária ligada');
assert.strictEqual(rules.vipActive({}), true, 'conta sem nada tem VIP no teste');
assert.strictEqual(rules.vipActive({ vipPaidUntil: Date.now() - 1000 }), true, 'até VIP vencido vale com a chave ligada');
assert.strictEqual(rules.vipActive(null), true, 'vipActive sem save retorna true com a chave ligada');
assert.strictEqual(rules.vipPaidOrTrial({ vipPaidUntil: Date.now() - 1000 }), false, 'lógica pura: pago vencido não vale');
assert.strictEqual(rules.vipPaidOrTrial({ vipTrialUntil: Date.now() + 1000 }), true, 'lógica pura: trial vigente vale');
assert.strictEqual(rules.vipPaidOrTrial({}), false, 'lógica pura: sem nada não vale');
console.log('1. vipActive com chave ligada + vipPaidOrTrial intacto: OK.');

// ============ 2. API: conta nova, sem pagar, tem VIP ============
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'bti-vip-free-'));
const TEST_DB = path.join(TMP, 'test.db');
const GAME_DIR = path.join(TMP, 'game');
fs.mkdirSync(GAME_DIR, { recursive: true });
fs.writeFileSync(path.join(GAME_DIR, 'index.html'), '<html><body>jogo</body></html>');
process.env.DB_PATH = TEST_DB;
process.env.GAME_DIR = GAME_DIR;
process.env.DEV_LOGIN = '1';
process.env.NODE_ENV = 'development';
process.env.GOOGLE_CLIENT_ID = 'fake-id.apps.googleusercontent.com';
process.env.GOOGLE_CLIENT_SECRET = 'fake-secret';
process.env.GOOGLE_REDIRECT_URI = 'http://127.0.0.1/callback';

const db = require('./db');

(async () => {
  const server = require('./server');
  await new Promise(r => server.listen(0, r));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;
  const login = async (name) => {
    const r = await fetch(base + '/api/auth/dev-login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) });
    assert.strictEqual(r.status, 200, 'dev-login');
    const cookie = (r.headers.getSetCookie ? r.headers.getSetCookie()[0] : r.headers.get('set-cookie') || '').split(';')[0];
    const id = await db.userIdForToken(cookie.split('=')[1]);
    return { cookie, id };
  };
  const call = async (cookie, p, o) => {
    const r = await fetch(base + p, Object.assign({ headers: { Cookie: cookie, 'Content-Type': 'application/json' } }, o || {}));
    return { s: r.status, b: await r.json().catch(() => ({})) };
  };
  const higor = await login('Higor');
  const save = {
    starterId: 'higor', level: 2, xp: 0, gold: 0, tickets: 0, vip: false,
    hp: null, fighter: { id: 'higor' }, map: { id: 'parque' },
    equipped: [], inventory: [], potions: {}, revives: {}, recruits: [],
    charState: {}, rmtListings: [], buffs: {}, activeBuffs: [], bags: 0, sinceDrop: 0,
  };
  let t = await call(higor.cookie, '/api/save', { method: 'POST', body: JSON.stringify({ save }) });
  assert.strictEqual(t.s, 200, JSON.stringify(t.b));
  assert.strictEqual(t.b.vip, true, 'POST /api/save com vip:false devolve vip:true no teste');
  t = await call(higor.cookie, '/api/save');
  assert.strictEqual(t.s, 200, JSON.stringify(t.b));
  assert.strictEqual(t.b.save.vip, true, 'conta nova sem pagar tem VIP no GET /api/save');
  assert.strictEqual(t.b.save.vipPaidUntil, null, 'nada foi registrado como pago');
  assert.strictEqual(t.b.save.vipTrialUntil, null, 'nada foi registrado como trial');
  console.log('2. API: conta nova sem pagar recebe VIP: OK.');
  console.log('test-vip-free: TODOS PASSARAM.');
  process.exit(0);
})().catch((e) => { console.error('test-vip-free FALHOU:', e); process.exit(1); });
