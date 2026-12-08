// test-owner-email.js — dono identificado pelo E-MAIL (2026-12-07 noite).
// O painel de conceder VIP não aparecia para o Lucas: RMT_OWNER_USER_ID
// não estava configurado com o id dele, e ele não sabia qual era o id.
// Agora RMT_OWNER_USER_ID aceita o id OU o e-mail do dono (o do Lucas
// começa com "bigblind") — e o jogo mostra o próprio id + e-mail no
// painel do jogador (GET /api/me), para copiar e colar no Render.
// Rodar: node test-owner-email.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'bti-owner-email-'));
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
const rmtPix = require('./rmtPix');

(async () => {
  // ============ 1. ownerMatches (puro, sem banco) ============
  assert.strictEqual(rmtPix.ownerMatches('u_abc', 'u_abc', null), true, 'id continua valendo');
  assert.strictEqual(rmtPix.ownerMatches('bigblind-teste@gmail.com', 'u_abc', 'bigblind-teste@gmail.com'), true, 'e-mail completo vale');
  assert.strictEqual(rmtPix.ownerMatches('BigBlind-Teste@Gmail.com', 'u_abc', 'bigblind-teste@gmail.com'), true, 'e-mail ignora maiúsculas');
  assert.strictEqual(rmtPix.ownerMatches('bigblind-teste', 'u_abc', 'bigblind-teste@gmail.com'), true, 'só o começo do e-mail vale');
  assert.strictEqual(rmtPix.ownerMatches('outro@gmail.com', 'u_abc', 'bigblind-teste@gmail.com'), false, 'e-mail de outro não vale');
  assert.strictEqual(rmtPix.ownerMatches('bigblind-teste@gmail.com', 'u_abc', null), false, 'sem e-mail salvo, e-mail não vale');
  assert.strictEqual(rmtPix.ownerMatches('', 'u_abc', 'bigblind-teste@gmail.com'), false, 'sem valor configurado, ninguém é dono');
  console.log('1. ownerMatches (id / e-mail / começo do e-mail): OK.');

  // ============ 2. Rotas com o dono por e-mail ============
  const owner = await db.createUser({ googleSub: 'sub-dono', name: 'Dono', email: 'bigblind-teste@gmail.com' });
  const outro = await db.createUser({ googleSub: 'sub-outro', name: 'Outro', email: 'outro@gmail.com' });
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
  // Dono por e-mail: o dev-login cria conta nova sem e-mail, então o
  // dono de verdade é o usuário criado no banco; logar como ele exige
  // sessão dele — usa o token direto via createSession.
  const ownerToken = await db.createSession(owner.id);
  const outroToken = await db.createSession(outro.id);
  const ownerCookie = 'bti_session=' + ownerToken;
  const outroCookie = 'bti_session=' + outroToken;

  // /api/me: id + e-mail do próprio jogador; sem sessão, 401.
  let t = await call(ownerCookie, '/api/me');
  assert.strictEqual(t.s, 200, JSON.stringify(t.b));
  assert.strictEqual(t.b.id, owner.id, '/api/me devolve o id');
  assert.strictEqual(t.b.email, 'bigblind-teste@gmail.com', '/api/me devolve o e-mail');
  t = await call(null, '/api/me');
  assert.strictEqual(t.s, 401, 'sem sessão, /api/me é 401');

  // /api/save GET também devolve id + e-mail (sem fetch extra): é
  // daqui que o jogo preenche o "Seu ID" no painel do jogador.
  t = await call(ownerCookie, '/api/save');
  assert.strictEqual(t.s, 200, JSON.stringify(t.b));
  assert.strictEqual(t.b.userId, owner.id, '/api/save devolve o userId');
  assert.strictEqual(t.b.email, 'bigblind-teste@gmail.com', '/api/save devolve o e-mail');

  // Sem RMT_OWNER_USER_ID: ninguém é dono.
  delete process.env.RMT_OWNER_USER_ID;
  t = await call(ownerCookie, '/api/owner/status');
  assert.strictEqual(t.b.isOwner, false, 'sem configuração, ninguém é dono');

  // Dono pelo e-mail completo.
  process.env.RMT_OWNER_USER_ID = 'bigblind-teste@gmail.com';
  t = await call(ownerCookie, '/api/owner/status');
  assert.strictEqual(t.b.isOwner, true, 'dono reconhecido pelo e-mail');
  t = await call(outroCookie, '/api/owner/status');
  assert.strictEqual(t.b.isOwner, false, 'outro não é dono');
  t = await call(ownerCookie, '/api/owner/players');
  assert.strictEqual(t.s, 200, 'dono por e-mail lista jogadores');
  t = await call(outroCookie, '/api/vip/grant', { method: 'POST', body: JSON.stringify({ userId: outro.id, days: 30 }) });
  assert.strictEqual(t.s, 403, 'não-dono não concede VIP');
  t = await call(ownerCookie, '/api/vip/grant', { method: 'POST', body: JSON.stringify({ userId: outro.id, days: 30 }) });
  assert.strictEqual(t.s, 200, 'dono por e-mail concede VIP');

  // Dono só pelo começo do e-mail (sem @).
  process.env.RMT_OWNER_USER_ID = 'bigblind-teste';
  t = await call(ownerCookie, '/api/owner/status');
  assert.strictEqual(t.b.isOwner, true, 'dono reconhecido pelo começo do e-mail');

  // Dono pelo id continua valendo.
  process.env.RMT_OWNER_USER_ID = owner.id;
  t = await call(ownerCookie, '/api/owner/status');
  assert.strictEqual(t.b.isOwner, true, 'dono pelo id continua valendo');
  console.log('2. Dono por e-mail / começo do e-mail / id + /api/me: OK.');

  // ============ 3. Front: "Seu ID" REMOVIDO do painel do jogador ============
  // Item 5 (pedido do Lucas, 2026-12-07): o campo "Seu ID" e o "e-mail
  // não salvo" saíram do painel do jogador. O /api/me e o BTI.me
  // continuam existindo (o painel do dono usa), mas nada mais exibe
  // o ID/e-mail no painel do jogador.
  const html = fs.readFileSync(path.join(__dirname, '../game/index.html'), 'utf8');
  assert.ok(!html.includes('id="myIdInfo"'), 'painel do jogador NÃO tem mais o campo Seu ID');
  assert.ok(!html.includes('Seu ID:'), 'texto "Seu ID" não aparece mais no painel');
  assert.ok(!html.includes('e-mail não salvo'), 'texto "e-mail não salvo" não aparece mais');
  const client = fs.readFileSync(path.join(__dirname, 'client.js'), 'utf8');
  assert.ok(client.includes("me: function"), 'BTI.me existe');
  assert.ok(client.includes('/api/me'), 'BTI.me chama /api/me');
  assert.ok(!client.includes('myIdInfo'), 'client.js não preenche mais o campo Seu ID');
  assert.ok(!client.includes('fillMyId'), 'fillMyId removido do client.js');
  console.log('3. Front (Seu ID removido do painel do jogador; /api/me mantido): OK.');

  server.close();
  console.log('test-owner-email: TODOS PASSARAM.');
})().catch((e) => { console.error('test-owner-email FALHOU:', e); process.exit(1); });
