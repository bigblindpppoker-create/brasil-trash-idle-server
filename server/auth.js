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

async function handleGoogleCallback(code) {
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
  const infoRes = await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(tokens.id_token));
  if (!infoRes.ok) throw new Error('id_token inválido');
  const info = await infoRes.json();
  if (info.aud !== CLIENT_ID || !info.sub) throw new Error('id_token não é deste app');
  let user = await db.findUserByGoogleSub(info.sub);
  if (!user) user = await db.createUser({ googleSub: info.sub, name: info.name || info.email || 'Jogador' });
  return { user, token: await db.createSession(user.id) };
}

// Login de desenvolvimento — SÓ com DEV_LOGIN=1 e NUNCA em produção.
// Serve para testar save/API localmente antes do OAuth existir.
async function devLogin(name) {
  if (process.env.DEV_LOGIN !== '1' || process.env.NODE_ENV === 'production') {
    throw new Error('login de desenvolvimento desligado');
  }
  const clean = String(name || 'Jogador Teste').slice(0, 40);
  const user = await db.createUser({ googleSub: null, name: clean });
  return { user, token: await db.createSession(user.id) };
}

module.exports = { configured, googleAuthUrl, handleGoogleCallback, devLogin };
