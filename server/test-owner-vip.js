// test-owner-vip.js — painel do dono p/ conceder VIP (2026-12-07 noite).
//  1. E-mail do login Google é salvo no banco (tabela users) e preenchido
//     no próximo login de quem já tinha conta sem e-mail (Higor e Larissa
//     logaram antes da coluna existir).
//  2. GET /api/owner/status diz se quem logou é o dono; GET
//     /api/owner/players (só dono) lista jogadores com nome + e-mail +
//     status do VIP; POST /api/vip/grant com o id concede VIP 30 dias.
//  3. Não-dono é barrado (403) nas duas rotas de dono e no grant.
// Rodar: node test-owner-vip.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'bti-owner-vip-'));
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
const auth = require('./auth');

(async () => {
  // ============ 1. E-mail salvo no createUser + preenchido depois ============
  const withEmail = await db.createUser({ googleSub: 'sub-com-email', name: 'Com Email', email: 'com@email.com' });
  assert.strictEqual((await db.findUserByGoogleSub('sub-com-email')).email, 'com@email.com', 'createUser guarda o e-mail');
  // Conta antiga sem e-mail (Higor/Larissa antes da coluna): preenche no login.
  const old = await db.createUser({ googleSub: 'sub-antigo', name: 'Antigo' });
  assert.ok((await db.findUserByGoogleSub('sub-antigo')).email == null, 'conta antiga nasce sem e-mail');
  assert.strictEqual(await db.updateUserEmail(old.id, 'antigo@email.com'), true, 'updateUserEmail preenche');
  assert.strictEqual((await db.findUserByGoogleSub('sub-antigo')).email, 'antigo@email.com', 'e-mail preenchido');
  assert.strictEqual(await db.updateUserEmail(old.id, 'outro@email.com'), false, 'não sobrescreve e-mail já guardado');
  assert.strictEqual(await db.updateUserEmail(old.id, 'sem-arroba'), false, 'e-mail inválido recusado');
  const users = await db.listUsers();
  assert.ok(users.some(u => u.id === withEmail.id && u.email === 'com@email.com'), 'listUsers traz nome + e-mail');
  assert.ok(!('google_sub' in users[0]), 'listUsers não expõe google_sub');
  console.log('1. E-mail no banco (create/update/list): OK.');

  // ============ 2. handleGoogleCallback salva/preenche o e-mail ============
  const realFetch = global.fetch;
  global.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/token') && !u.includes('tokeninfo')) {
      return { ok: true, json: async () => ({ id_token: 'fake-id-token' }) };
    }
    if (u.includes('tokeninfo')) {
      return { ok: true, json: async () => ({ aud: process.env.GOOGLE_CLIENT_ID, sub: 'sub-antigo', email: 'antigo@email.com', name: 'Antigo' }) };
    }
    throw new Error('fetch inesperado: ' + u);
  };
  try {
    const { user } = await auth.handleGoogleCallback('code-fake');
    assert.strictEqual(user.id, old.id, 'callback reusa a conta pelo google_sub');
    assert.strictEqual((await db.findUserByGoogleSub('sub-antigo')).email, 'antigo@email.com', 'callback preenche o e-mail da conta antiga');
    global.fetch = async (url) => {
      const u = String(url);
      if (u.includes('/token') && !u.includes('tokeninfo')) return { ok: true, json: async () => ({ id_token: 'fake-id-token' }) };
      return { ok: true, json: async () => ({ aud: process.env.GOOGLE_CLIENT_ID, sub: 'sub-novo', email: 'novo@email.com', name: 'Novo' }) };
    };
    const created = await auth.handleGoogleCallback('code-fake-2');
    assert.strictEqual((await db.findUserByGoogleSub('sub-novo')).email, 'novo@email.com', 'callback salva o e-mail da conta nova');
    assert.strictEqual(created.user.name, 'Novo');
  } finally {
    global.fetch = realFetch;
  }
  console.log('2. handleGoogleCallback salva/preenche e-mail: OK.');

  // ============ 3. Rotas do dono + grant VIP 30 dias ============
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
  const owner = await login('Dono');
  const higor = await login('Higor');
  const larissa = await login('Larissa');
  process.env.RMT_OWNER_USER_ID = owner.id;

  // Não-dono: status diz que não é dono e players/grant barram.
  let t = await call(higor.cookie, '/api/owner/status');
  assert.strictEqual(t.s, 200);
  assert.strictEqual(t.b.isOwner, false, 'não-dono não é dono');
  t = await call(higor.cookie, '/api/owner/players');
  assert.strictEqual(t.s, 403, 'não-dono não lista jogadores');
  t = await call(higor.cookie, '/api/vip/grant', { method: 'POST', body: JSON.stringify({ userId: larissa.id, days: 30 }) });
  assert.strictEqual(t.s, 403, 'não-dono não concede VIP');
  t = await call(null, '/api/owner/players');
  assert.strictEqual(t.s, 401, 'sem sessão não lista jogadores');
  console.log('3. Não-dono barrado (status/players/grant): OK.');

  // Dono: status true, lista traz os 3 (Higor e Larissa com VIP pelo
  // VIP_FREE_FOR_ALL temporário, sem e-mail no dev-login — no Google
  // real o e-mail vem no login).
  t = await call(owner.cookie, '/api/owner/status');
  assert.strictEqual(t.b.isOwner, true, 'dono reconhecido');
  t = await call(owner.cookie, '/api/owner/players');
  assert.strictEqual(t.s, 200, JSON.stringify(t.b));
  assert.strictEqual(t.b.players.length, 6, 'lista traz todos que logaram (3 do db + 3 dev-login)');
  const h = t.b.players.find(p => p.id === higor.id);
  const l = t.b.players.find(p => p.id === larissa.id);
  // TEMPORÁRIO (VIP_FREE_FOR_ALL, teste 2026-12-07): todo mundo já tem
  // VIP ativo, mas sem vipPaidUntil — a concessão do dono continua
  // registrando o VIP pago de 30 dias (testado abaixo).
  assert.strictEqual(h.vip, true, 'Higor já tem VIP (liberado geral no teste)');
  assert.strictEqual(h.email, null, 'dev-login não tem e-mail (só Google salva)');
  assert.strictEqual(l.vip, true, 'Larissa já tem VIP (liberado geral no teste)');

  // Dono concede VIP 30 dias para Higor e Larissa.
  const before = Date.now();
  for (const p of [higor, larissa]) {
    t = await call(owner.cookie, '/api/vip/grant', { method: 'POST', body: JSON.stringify({ userId: p.id, days: 30 }) });
    assert.strictEqual(t.s, 200, JSON.stringify(t.b));
    assert.ok(t.b.vipPaidUntil > before + 29 * 24 * 3600 * 1000 && t.b.vipPaidUntil <= before + 30 * 24 * 3600 * 1000 + 60000, 'VIP vale 30 dias');
  }
  t = await call(owner.cookie, '/api/owner/players');
  assert.strictEqual(t.b.players.find(p => p.id === higor.id).vip, true, 'Higor com VIP após concessão');
  assert.strictEqual(t.b.players.find(p => p.id === larissa.id).vip, true, 'Larissa com VIP após concessão');
  const higorSave = await db.getSave(higor.id);
  assert.strictEqual(higorSave.vip, true, 'save do Higor marca VIP');
  // Grant inválido continua barrado.
  t = await call(owner.cookie, '/api/vip/grant', { method: 'POST', body: JSON.stringify({ userId: higor.id, days: 0 }) });
  assert.strictEqual(t.s, 400, 'days 0 recusado');
  console.log('4. Dono lista jogadores e concede VIP 30 dias: OK.');

  // ============ 4. Front: painel do dono existe no Shop ============
  const html = fs.readFileSync(path.join(__dirname, '../game/index.html'), 'utf8');
  assert.ok(html.includes('id="ownerVipPanel"'), 'Shop tem o painel do dono');
  assert.ok(html.includes('Conceder VIP 30 dias'), 'botão de conceder VIP 30 dias');
  assert.ok(html.includes('loadOwnerVipPanel'), 'Shop carrega o painel ao abrir');
  assert.ok(html.includes('BTI.grantVip'), 'botão chama BTI.grantVip');
  assert.ok(html.includes('e-mail ainda não salvo'), 'aviso p/ quem logou antes do e-mail ser salvo');
  console.log('5. Painel do dono no Shop (front): OK.');

  server.close();
  console.log('test-owner-vip: TODOS PASSARAM.');
})().catch((e) => { console.error('test-owner-vip FALHOU:', e); process.exit(1); });
