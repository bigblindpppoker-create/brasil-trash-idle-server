// auth.js — login Google real (OAuth 2.0) + login de desenvolvimento.
// O botão Google do jogo atual é simulado (só abre a intro). O login
// real exige um cliente OAuth no Google Cloud — credenciais que o
// Lucas ainda não criou. Sem elas, /api/auth/google responde 501 com
// a instrução, e NADA é inventado como login real.
//
// Fluxo real (quando houver credencial):
//  1. GET /api/auth/google -> redirect p/ accounts.google.com/o/oauth2/v2/auth
//  2. Google volta em /api/auth/google/callback?code=...
//  3. Servidor troca code por tokens e valida o id_token em
//     https://oauth2.googleapis.com/tokeninfo
//  4. Cria/busca o usuário pelo google_sub, cria sessão, devolve cookie.
// Nenhuma senha é guardada: só google_sub + nome.
'use strict';
const db = require('./db');

const CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET || '';
const REDIRECT_URI = process.env.GOOGLE_REDIRECT_URI || ''; // ex.: https://seu-dominio/api/auth/google/callback
const configured = Boolean(CLIENT_ID && CLIENT_SECRET && REDIRECT_URI);

function googleAuthUrl(state) {
  const q = new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT_URI,
    response_type: 'code',
    scope: 'openid profile email',
    state,
    access_type: 'offline',
    // Sem prompt=consent: quem já autorizou o app entra direto, sem
    // a tela de consentimento do Google a cada clique no botão.
  });
  return 'https://accounts.google.com/o/oauth2/v2/auth?' + q.toString();
}

// Estados OAuth pendentes: state -> criadoEm (ms). Valem 10 min e só
// uma vez (G8): o callback só aceita o state que o próprio servidor
// gerou nesta instância — sem isso, um atacante podia fazer a vítima
// concluir um login com a conta Google do atacante (login CSRF).
// Em memória (o Render Free roda 1 instância); expiração varrida a
// cada consumo. Não é segredo de longa duração: só anti-CSRF.
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const oauthStates = new Map();
function storeOAuthState(state) {
  const now = Date.now();
  for (const [s, t] of oauthStates) if (now - t > OAUTH_STATE_TTL_MS) oauthStates.delete(s);
  oauthStates.set(state, now);
}
function consumeOAuthState(state) {
  if (!state || typeof state !== 'string') return false;
  const created = oauthStates.get(state);
  oauthStates.delete(state);
  if (!created) return false;
  return Date.now() - created <= OAUTH_STATE_TTL_MS;
}

async function handleGoogleCallback(code) {
  if (!code || typeof code !== 'string') throw new Error('code ausente');
  // Troca o code por tokens (servidor -> Google, sem expor o secret).
  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code, client_id: CLIENT_ID, client_secret: CLIENT_SECRET,
      redirect_uri: REDIRECT_URI, grant_type: 'authorization_code',
    }),
  });
  if (!tokenRes.ok) throw new Error('Google recusou o code (token)');
  const tokens = await tokenRes.json();
  // m21: checar o id_token ANTES de pedir a validação — sem ele, o
  // fetch a tokeninfo quebra e o erro virava 500 com detalhe exposto.
  if (!tokens || !tokens.id_token) throw new Error('id_token ausente');
  const infoRes = await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(tokens.id_token));
  if (!infoRes.ok) throw new Error('id_token inválido');
  const info = await infoRes.json();
  if (info.aud !== CLIENT_ID || !info.sub) throw new Error('id_token não é deste app');
  let user = await db.findUserByGoogleSub(info.sub);
  // E-mail do Google (scope inclui email): guardado no banco para o
  // painel do dono conceder VIP. Quem já tinha conta antes da coluna
  // existir (ex.: Higor e Larissa) tem o e-mail preenchido neste login.
  const email = (typeof info.email === 'string' && info.email.includes('@')) ? info.email : null;
  if (!user) user = await db.createUser({ googleSub: info.sub, name: info.name || info.email || 'Jogador', email });
  else if (email) await db.updateUserEmail(user.id, email);
  return { user, token: await db.createSession(user.id) };
}

// Login de desenvolvimento — SÓ com DEV_LOGIN=1 e NUNCA em produção.
// M20: a ausência de NODE_ENV conta como produção (antes, só
// NODE_ENV=production bloqueava — sem a variável no painel, o
// bloqueio dependia da configuração do Render, não do código).
async function devLogin(name) {
  if (process.env.DEV_LOGIN !== '1' || (process.env.NODE_ENV || 'production') === 'production') {
    throw new Error('login de desenvolvimento desligado');
  }
  const clean = String(name || 'Jogador Teste').slice(0, 40);
  const user = await db.createUser({ googleSub: null, name: clean });
  return { user, token: await db.createSession(user.id) };
}

module.exports = { configured, googleAuthUrl, handleGoogleCallback, devLogin, storeOAuthState, consumeOAuthState };
