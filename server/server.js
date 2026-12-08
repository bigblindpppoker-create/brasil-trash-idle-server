// server.js — Brasil Trash Idle (servidor).
// Node + driver `pg` (package.json) para o Postgres; sem DATABASE_URL,
// SQLite local via node:sqlite. Serve o jogo atual (só leitura, a
// partir de GAME_DIR) + API com autoridade do servidor: drops,
// tickets, recrutas, VIP e buffs só valem quando o servidor rola ou
// registra — o cliente propõe, o servidor decide.
// Rodar:  node server.js   (PORT padrão 3000, DEV_LOGIN=1 p/ teste local)
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const db = require('./db');
const rules = require('./gameRules');
const auth = require('./auth');
const rmtPix = require('./rmtPix');
const qr = require('./qr');
const pixPayload = require('./pixPayload');

const PORT = Number(process.env.PORT || 3000);
const GAME_DIR = process.env.GAME_DIR
  || path.resolve(__dirname, '../game');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.webp': 'image/webp', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.mp3': 'audio/mpeg' };

function sendJson(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let b = '';
    req.on('data', c => { b += c; if (b.length > 2_000_000) reject(new Error('body grande demais')); });
    req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}); } catch { resolve({}); } });
    req.on('error', reject);
  });
}
function tokenFrom(req) {
  const h = req.headers.cookie || '';
  const m = h.match(/(?:^|;\s*)bti_session=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}
function authedUserId(req) { return db.userIdForToken(tokenFrom(req)); } // async: quem chama usa await
// Dono do jogo: RMT_OWNER_USER_ID no Render aceita o id do Lucas OU o
// e-mail dele (começa com "bigblind"). O id continua valendo; o e-mail
// é comparado com o e-mail salvo no login Google (por isso o painel só
// aparece depois que o Lucas loga pelo menos uma vez com o e-mail salvo).
async function isOwnerUser(userId) {
  if (!userId) return false;
  if (rmtPix.isOwner(userId)) return true;
  const owner = String(process.env.RMT_OWNER_USER_ID || '').trim();
  if (!owner) return false;
  const user = await db.findUserById(userId);
  return rmtPix.ownerMatches(owner, userId, user && user.email);
}

// m22: rate limiting básico em memória — por IP, 300 requisições por
// minuto (o jogo salva a cada 30 s e rola 1 loot por saque; 300/min
// sobra para jogo normal e barra rajada de cliente modificado).
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_MAX = 300;
const rateLimitHits = new Map(); // ip -> { count, resetAt }
function rateLimited(req) {
  const fwd = req.headers['x-forwarded-for'];
  const ip = (typeof fwd === 'string' ? fwd.split(',')[0].trim() : '') || req.socket.remoteAddress || 'desconhecido';
  const now = Date.now();
  if (rateLimitHits.size > 5000) { for (const [k, v] of rateLimitHits) if (v.resetAt <= now) rateLimitHits.delete(k); }
  let rec = rateLimitHits.get(ip);
  if (!rec || rec.resetAt <= now) { rec = { count: 0, resetAt: now + RATE_LIMIT_WINDOW_MS }; rateLimitHits.set(ip, rec); }
  rec.count += 1;
  return rec.count > RATE_LIMIT_MAX;
}

// --- Chat global + RMT (item 6) ---
// Só em memória (reinicia com o servidor; sem persistência fora da
// sessão, como pediu o Lucas): 2 salas (global e rmt), últimas 100
// mensagens por sala, 1 mensagem a cada 2 s por jogador, máx. 300
// caracteres. O nome exibido vem do save (nome da máfia) ou do login
// Google — o cliente nunca escolhe o nome que aparece.
const CHAT_ROOMS = ['global', 'rmt'];
const CHAT_MAX_MSGS = 100;
const CHAT_COOLDOWN_MS = 2000;
const CHAT_MAX_LEN = 300;
const chatStore = { global: [], rmt: [] };
const chatLastPost = new Map(); // userId -> ms da última mensagem
let chatSeq = 0;
function chatPost(room, userId, name, text) {
  const list = chatStore[room];
  const msg = { id: ++chatSeq, room, userId, name: String(name || 'Jogador').slice(0, 40), text: String(text).slice(0, CHAT_MAX_LEN), ts: Date.now() };
  list.push(msg);
  while (list.length > CHAT_MAX_MSGS) list.shift();
  return msg;
}
async function chatDisplayName(userId) {
  const save = await db.getSave(userId);
  if (save && typeof save.name === 'string' && save.name.trim()) return save.name.trim();
  const user = await db.findUserById(userId);
  if (user && user.name) return user.name;
  return 'Jogador';
}

// Serve o jogo, injetando /server/client.js antes de </body> e
// removendo os botões de teste do HTML servido (o arquivo original
// NÃO é alterado). Se o jogo não estiver no GAME_DIR, responde 404.
function serveGame(req, res) {
  let urlPath = req.url.split('?')[0];
  if (urlPath === '/') urlPath = '/index.html';
  const file = path.normalize(path.join(GAME_DIR, decodeURIComponent(urlPath)));
  // M19: o teste de prefixo precisa do separador de diretório — sem
  // ele, um diretório irmão com o mesmo prefixo (ex.: game2) passava.
  const gameDirSep = GAME_DIR.endsWith(path.sep) ? GAME_DIR : GAME_DIR + path.sep;
  if (!file.startsWith(gameDirSep)) return sendJson(res, 403, { error: 'caminho inválido' });
  fs.readFile(file, (err, data) => {
    if (err) return sendJson(res, 404, { error: 'não encontrado' });
    const ext = path.extname(file);
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    if (ext === '.html') {
      let html = data.toString('utf8');
      // Botões de teste fora do build do servidor (o original continua intacto).
      // CUIDADO: o jogo original faz $("boateTestTicketBtn").addEventListener
      // sem checar se o botão existe — se só removermos o botão, essa
      // linha quebra o script inteiro a partir dali (Posto, Boate, etc.).
      // Por isso a chamada é protegida ao mesmo tempo que o botão some.
      // (M11: os botões/diálogos de teste já não existem mais no
      // HTML — nada a remover aqui; o client.js ainda tira qualquer
      // resto .btn.test/.testbanner do DOM por segurança.)
      html = html.replace('</body>', '<script src="/server/client.js"></script></body>');
      return res.end(html);
    }
    res.end(data);
  });
}

// --- RMT: reserva e entrega (o payload do anúncio guarda o que foi
// reservado; a entrega move do anúncio para o save do comprador) ---
function parseListingPayload(listing) {
  try { return JSON.parse((listing && listing.payload_json) || '{}'); } catch { return {}; }
}
async function restoreReservedToSeller(listing, payload) {
  if (!listing || (!payload.item && !payload.member)) return;
  const save = await db.getSave(listing.user_id);
  if (!save) return;
  if (payload.item) {
    save.inventory = Array.isArray(save.inventory) ? save.inventory : [];
    save.inventory.push({ name: payload.item.name, bonus: payload.item.bonus });
  } else if (payload.member) {
    // Devolve ao lugar com vaga: equipe se tiver slot, senão a bolsa.
    const teamSize = 1 + (Array.isArray(save.recruits) ? save.recruits.length : 0);
    if (teamSize < 5) {
      save.recruits = Array.isArray(save.recruits) ? save.recruits : [];
      if (!save.recruits.some(r => r && r.id === payload.member.recruit.id)) save.recruits.push(payload.member.recruit);
    } else {
      save.reserve = Array.isArray(save.reserve) ? save.reserve : [];
      if (!save.reserve.some(r => r && r.id === payload.member.recruit.id)) save.reserve.push(payload.member.recruit);
    }
    save.charState = (save.charState && typeof save.charState === 'object') ? save.charState : {};
    save.charState[payload.member.recruit.id] = payload.member.charState;
  }
  await db.putSave(listing.user_id, save);
}
// M9b: entrega RMT é verdade do SERVIDOR, como VIP/buffs/pendingRecruit.
// Bug real da noite de 2026-12-07: a Larissa comprou o Paulão, o Lucas
// marcou como entregue e o save dela no servidor ganhou o Paulão — mas
// ela estava com o jogo aberto, e o próximo POST /api/save do cliente
// dela (a cada 30 s, ao esconder ou ao fechar a aba) mandava a equipe
// ANTIGA dela sem o Paulão e apagava a entrega. Fechar e abrir de novo
// não adiantava, porque o save do servidor já tinha sido sobrescrito.
// Por isso a entrega é registrada em save.rmtDelivered (lista durável):
//   - POST /api/save preserva a lista do servidor e REAPLICA cada
//     entrega que falta no save que o cliente mandou;
//   - GET /api/save também reaplica (cura saves já apagados antes deste
//     fix, desde que a lista tenha sobrevivido) e persiste o conserto.
// A lista só cresce por entrega do dono; o cliente nunca a apaga.
// Um membro/item entregue nunca é removido por save do cliente — só
// anúncio/cancelamento (que passam pelo servidor) mexem na equipe.
function rmtDeliveredEntry(payload, saleId) {
  if (payload.item) return { saleId, kind: 'item', item: { name: payload.item.name, bonus: payload.item.bonus } };
  if (payload.member) return { saleId, kind: 'member', recruit: payload.member.recruit, charState: payload.member.charState || null };
  return null;
}
function applyRmtDelivered(save) {
  if (!save || !Array.isArray(save.rmtDelivered)) return false;
  let changed = false;
  for (const entry of save.rmtDelivered) {
    if (!entry || typeof entry !== 'object') continue;
    if (entry.kind === 'member' && entry.recruit && entry.recruit.id) {
      // Entrega vai pra equipe se tiver slot, senão pra bolsa — nunca
      // se perde por equipe cheia (a bolsa é onde fica o 6º em diante).
      const inTeam = (save.recruits || []).some(r => r && r.id === entry.recruit.id);
      const inReserve = (save.reserve || []).some(r => r && r.id === entry.recruit.id);
      if (!inTeam && !inReserve) {
        const teamSize = 1 + (Array.isArray(save.recruits) ? save.recruits.length : 0);
        if (teamSize < 5) {
          save.recruits = Array.isArray(save.recruits) ? save.recruits : [];
          save.recruits.push(entry.recruit);
        } else {
          save.reserve = Array.isArray(save.reserve) ? save.reserve : [];
          save.reserve.push(entry.recruit);
        }
        changed = true;
      }
      if (entry.charState) {
        save.charState = (save.charState && typeof save.charState === 'object') ? save.charState : {};
        if (!save.charState[entry.recruit.id]) { save.charState[entry.recruit.id] = entry.charState; changed = true; }
      }
    } else if (entry.kind === 'item' && entry.item && entry.item.name) {
      save.inventory = Array.isArray(save.inventory) ? save.inventory : [];
      if (!save.inventory.some(i => i && i.name === entry.item.name && i.bonus === entry.item.bonus)) { save.inventory.push({ name: entry.item.name, bonus: entry.item.bonus }); changed = true; }
    }
  }
  return changed;
}
function recordRmtDelivered(save, payload, saleId) {
  const entry = rmtDeliveredEntry(payload, saleId);
  if (!entry) return;
  save.rmtDelivered = Array.isArray(save.rmtDelivered) ? save.rmtDelivered : [];
  if (!save.rmtDelivered.some(e => e && e.saleId === saleId && e.kind === entry.kind)) save.rmtDelivered.push(entry);
}
// --- Anti-golpe RMT: trava por chave (serializa ações concorrentes
// sobre o mesmo usuário/anúncio/venda num único processo) ---
// Node é single-thread, mas entre dois `await` duas requisições
// concorrentes se intercalam: dois anúncios do mesmo item liam o save
// antes de qualquer um reservar, e duas compras liam o anúncio como
// 'open' antes de qualquer uma reservar. A trava fecha essa janela.
const locks = new Map(); // chave -> Promise da vez atual
async function withLock(key, fn) {
  const prev = locks.get(key) || Promise.resolve();
  let release;
  const cur = new Promise(r => { release = r; });
  locks.set(key, prev.then(() => cur));
  await prev;
  try { return await fn(); }
  finally { release(); if (locks.get(key) === cur) locks.delete(key); }
}
// ANTI-GOLPE: um save velho do cliente NÃO pode ressuscitar um item
// ou membro reservado num anúncio. Antes, o vendedor anunciava (o
// servidor tirava o item do save) e depois um POST /api/save com o
// save antigo — ou um cliente modificado — devolvia o item à mochila,
// deixando o vendedor com o item E o anúncio (venda duplicada /
// anúncio de item que ele "não tem mais"). O servidor remove, de
// cada save que chega, exatamente 1 cópia de cada item/membro com
// anúncio aberto ou reservado. Item ganho de novo depois do anúncio
// (outra cópia legítima) não é tocado além dessa 1 cópia.
async function stripReservedFromSave(userId, save) {
  if (!save || typeof save !== 'object') return;
  const listings = await db.listUserListings(userId);
  for (const l of listings) {
    const p = parseListingPayload(l);
    if (p.item) {
      if (Array.isArray(save.inventory)) {
        const i = save.inventory.findIndex(x => x && x.name === p.item.name && x.bonus === p.item.bonus);
        if (i >= 0) save.inventory.splice(i, 1);
      }
    } else if (p.member && p.member.recruit) {
      const mid = p.member.recruit.id;
      if (Array.isArray(save.recruits)) {
        const i = save.recruits.findIndex(r => r && r.id === mid);
        if (i >= 0) save.recruits.splice(i, 1);
      }
      if (Array.isArray(save.reserve)) {
        const i = save.reserve.findIndex(r => r && r.id === mid);
        if (i >= 0) save.reserve.splice(i, 1);
      }
      if (save.charState) delete save.charState[mid];
      if (save.fighter && save.fighter.id === mid) save.fighter = { id: save.starterId || 'lucas' };
    }
  }
}
// ANTI-GOLPE: reserva travada expira — comprador que reserva e nunca
// paga não segura o item do vendedor para sempre. Expirou: a venda
// vira 'cancelado', o item volta ao vendedor e o anúncio morre (para
// vender de novo, anuncia outra vez — o anúncio nunca volta a 'open'
// com o item de volta na mochila, senão o vendedor usaria o item E
// venderia o anúncio).
async function expireStaleReservation(listing) {
  if (!listing || listing.status !== 'reserved') return null;
  const active = await db.getActiveSaleForListing(listing.id);
  if (!active || !rmtPix.isReservationExpired(active)) return null;
  await restoreReservedToSeller(listing, parseListingPayload(listing));
  await db.updateSaleStatus(active.id, 'cancelado', {});
  await db.setListingStatus(listing.id, 'cancelled');
  await db.logEvent(active.buyer_id, 'rmt-sale-expired', { saleId: active.id, listingId: listing.id });
  return active;
}

// M9: entrega real — o item/personagem reservado no anúncio vai para o
// save do comprador. Venda antiga sem reserva no anúncio (criada direto
// no banco): nada a transferir, só marca o status (compatibilidade).
async function deliverReservedToBuyer(sale, payload) {
  // Venda antiga sem reserva no anúncio (criada direto no banco):
  // nada a transferir, só marca o status (compatibilidade).
  if (!payload.item && !payload.member) return { ok: true };
  const buyerSave = await db.getSave(sale.buyer_id);
  if (!buyerSave) return { error: 'comprador sem save — ele precisa entrar no jogo primeiro' };
  if (payload.item) {
    buyerSave.inventory = Array.isArray(buyerSave.inventory) ? buyerSave.inventory : [];
    if (!buyerSave.inventory.some(i => i && i.name === payload.item.name && i.bonus === payload.item.bonus)) buyerSave.inventory.push({ name: payload.item.name, bonus: payload.item.bonus });
  } else if (payload.member) {
    const mid = payload.member.recruit.id;
    // Já tem o membro (reentrega): não duplica, só garante o registro
    // durável da entrega — sem isso, um save velho do cliente apagaria
    // o membro de novo na próxima sincronização.
    const inTeam = (buyerSave.recruits || []).some(r => r && r.id === mid);
    const inReserve = (buyerSave.reserve || []).some(r => r && r.id === mid);
    if (!inTeam && !inReserve) {
      // Equipe cheia não barra a entrega: o membro vai pra bolsa.
      const teamSize = 1 + (Array.isArray(buyerSave.recruits) ? buyerSave.recruits.length : 0);
      if (teamSize < 5) {
        buyerSave.recruits = Array.isArray(buyerSave.recruits) ? buyerSave.recruits : [];
        buyerSave.recruits.push(payload.member.recruit);
      } else {
        buyerSave.reserve = Array.isArray(buyerSave.reserve) ? buyerSave.reserve : [];
        buyerSave.reserve.push(payload.member.recruit);
      }
    }
    buyerSave.charState = (buyerSave.charState && typeof buyerSave.charState === 'object') ? buyerSave.charState : {};
    if (!buyerSave.charState[mid] && payload.member.charState) buyerSave.charState[mid] = payload.member.charState;
  }
  recordRmtDelivered(buyerSave, payload, sale.id);
  await db.putSave(sale.buyer_id, buyerSave);
  return { ok: true };
}

const server = http.createServer(async (req, res) => {
  try {
    // m22: security headers em todas as respostas.
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (rateLimited(req)) return sendJson(res, 429, { error: 'muitas requisições — tente de novo em instantes' });
    const url = new URL(req.url, 'http://localhost');
    // --- arquivos do servidor / jogo ---
    if (url.pathname === '/server/client.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
      return res.end(fs.readFileSync(path.join(__dirname, 'client.js')));
    }
    if (url.pathname === '/api/health') return sendJson(res, 200, { ok: true, googleConfigured: auth.configured, time: Date.now(), rmtPix: { enabled: rmtPix.pixEnabled(), feePercent: rmtPix.feePercent(), pixKeyConfigured: rmtPix.pixKeyConfigured() } });
    if (url.pathname === '/api/auth/google') {
      if (!auth.configured) return sendJson(res, 501, { error: 'Login Google ainda não configurado: falta criar o cliente OAuth no Google Cloud (GOOGLE_CLIENT_ID/SECRET/REDIRECT_URI).' });
      const state = crypto.randomBytes(16).toString('hex');
      auth.storeOAuthState(state); // G8: o callback valida este state
      res.writeHead(302, { Location: auth.googleAuthUrl(state) });
      return res.end();
    }
    if (url.pathname === '/api/auth/google/callback') {
      if (!auth.configured) return sendJson(res, 501, { error: 'Login Google ainda não configurado.' });
      // G8/m21: erro do Google, state inválido/ausente e code vazio
      // barram o login — tudo vira um redirect genérico para o login,
      // sem expor detalhe interno ao navegador.
      const fail = () => { res.writeHead(302, { Location: '/?login=erro' }); return res.end(); };
      const errParam = url.searchParams.get('error');
      if (errParam) { console.error('[auth] Google devolveu erro no callback:', errParam); return fail(); }
      const state = url.searchParams.get('state') || '';
      if (!auth.consumeOAuthState(state)) { console.error('[auth] state OAuth inválido ou expirado no callback'); return fail(); }
      const code = url.searchParams.get('code') || '';
      if (!code) { console.error('[auth] callback sem code'); return fail(); }
      try {
        const { user, token } = await auth.handleGoogleCallback(code);
        res.writeHead(302, { Location: '/', 'Set-Cookie': `bti_session=${token}; HttpOnly; Secure; Path=/; SameSite=Lax; Max-Age=${30 * 24 * 3600}` });
        return res.end();
      } catch (e) {
        console.error('[auth] falha no callback do Google:', e.message);
        return fail();
      }
    }
    if (url.pathname === '/api/auth/dev-login' && req.method === 'POST') {
      const body = await readBody(req);
      try {
        const { user, token } = await auth.devLogin(body.name);
        res.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': `bti_session=${token}; HttpOnly; Secure; Path=/; SameSite=Lax; Max-Age=${30 * 24 * 3600}` });
        return res.end(JSON.stringify({ ok: true, user }));
      } catch (e) { return sendJson(res, 403, { error: 'login de desenvolvimento desligado' }); }
    }
    // --- API autenticada ---
    if (url.pathname === '/api/save') {
      const userId = await authedUserId(req);
      if (!userId) return sendJson(res, 401, { error: 'sem sessão — faça login' });
      if (req.method === 'GET') {
        const save = await db.getSave(userId);
        if (save) {
          // M9b: entrega RMT é verdade do servidor — se um save velho
          // do cliente apagou um membro/item entregue antes deste fix,
          // a lista rmtDelivered o devolve aqui e o conserto persiste.
          if (applyRmtDelivered(save)) await db.putSave(userId, save);
          // Visão calculada: VIP pela expiração registrada e só buffs
          // ainda válidos — o que está vencido some na leitura.
          save.vip = rules.vipActive(save);
          save.activeBuffs = rules.pruneBuffs(save.activeBuffs);
        }
        // Id + e-mail do jogador logado vão junto no save (sem fetch
        // extra): o jogo mostra "Seu ID" no painel do jogador a partir
        // daqui — é o que o dono cola em RMT_OWNER_USER_ID no Render.
        const user = await db.findUserById(userId);
        return sendJson(res, 200, { save, userId, email: (user && user.email) || null });
      }
      if (req.method === 'POST') {
        // Trava por usuário: o save NÃO pode se intercalar com um
        // anúncio do mesmo jogador (o anúncio tira o item do save; um
        // save concorrente o devolveria — venda duplicada).
        return withLock('user:' + userId, async () => {
        const body = await readBody(req);
        const errors = rules.validateSave(body.save);
        if (errors.length) return sendJson(res, 400, { error: 'save rejeitado pelo servidor', errors });
        // G3/G6: o servidor é a fonte da verdade para VIP e buffs.
        // O cliente NUNCA se dá VIP nem buff: os valores que valem são
        // os do save guardado (só pagamento/concessão do dono marcam).
        // VIP pago nunca é apagado por um save do cliente.
        const prev = (await db.getSave(userId)) || {};
        const serverVip = {
          vipPaidUntil: Number.isFinite(prev.vipPaidUntil) ? prev.vipPaidUntil : null,
          vipTrialUntil: Number.isFinite(prev.vipTrialUntil) ? prev.vipTrialUntil : null,
          vipTrialUsed: Boolean(prev.vipTrialUsed),
        };
        const clean = Object.assign({}, body.save, serverVip, {
          vip: rules.vipActive(Object.assign({}, body.save, serverVip)),
          activeBuffs: rules.pruneBuffs(prev.activeBuffs),
          buffs: (prev.buffs && typeof prev.buffs === 'object' && !Array.isArray(prev.buffs)) ? prev.buffs : {},
          // M9b: entregas RMT também são verdade do servidor: um save
          // velho do cliente (aba aberta na hora da entrega, ou o
          // sendBeacon de fechar a aba) NÃO pode apagar um membro/item
          // já entregue — a lista do servidor é preservada e reaplicada.
          rmtDelivered: Array.isArray(prev.rmtDelivered) ? prev.rmtDelivered : [],
          // Bolsa de personagens também é verdade do servidor: o
          // cliente manda a dele, mas se vier sem (save velho), a do
          // servidor vale — senão um save antigo apagaria o 6º boneco.
          reserve: Array.isArray(body.save.reserve) ? body.save.reserve : (Array.isArray(prev.reserve) ? prev.reserve : []),
          // Recruta pendente da Boate também é verdade do servidor: o
          // cliente não pode se inventar um pendente (só o sorteio do
          // servidor cria; só aceitar/recusar limpa).
          pendingRecruit: (prev.pendingRecruit && typeof prev.pendingRecruit === 'object') ? prev.pendingRecruit : null,
          rmtListings: [], // anúncios só existem no servidor (tabela listings)
        });
        // ANTI-GOLPE: tira do save que chegou qualquer item/membro
        // com anúncio aberto/reservado (ver stripReservedFromSave) —
        // antes de reaplicar as entregas, para uma entrega legítima
        // do mesmo item não ser confundida com a reserva.
        await stripReservedFromSave(userId, clean);
        applyRmtDelivered(clean); // reanexa o que a entrega já deu e o save velho tirou
        await db.putSave(userId, clean);
        await db.logEvent(userId, 'save', { level: clean.level, gold: clean.gold });
        return sendJson(res, 200, { ok: true, vip: clean.vip });
        });
      }
    }
    // --- VIP: trial (1x por conta, 24 h) e concessão paga (dono) ---
    // O pagamento real (Pix) ainda não existe: o dono marca o VIP pago
    // aqui depois de confirmar o pagamento — a rota do pagamento vai
    // chamar o mesmo registro (vipPaidUntil) quando existir.
    if (url.pathname === '/api/vip/trial' && req.method === 'POST') {
      const userId = await authedUserId(req);
      if (!userId) return sendJson(res, 401, { error: 'sem sessão' });
      const prev = (await db.getSave(userId)) || {};
      if (prev.vipTrialUsed) return sendJson(res, 400, { error: 'o VIP de teste só pode ser usado uma vez por conta' });
      const now = Date.now();
      const save = Object.assign({}, prev, { vipTrialUsed: true, vipTrialUntil: now + rules.VIP_TRIAL_MS, vip: true });
      await db.putSave(userId, save);
      await db.logEvent(userId, 'vip-trial', { until: save.vipTrialUntil });
      return sendJson(res, 200, { ok: true, vipTrialUntil: save.vipTrialUntil });
    }
    if (url.pathname === '/api/vip/grant' && req.method === 'POST') {
      const userId = await authedUserId(req);
      if (!userId) return sendJson(res, 401, { error: 'sem sessão' });
      if (!(await isOwnerUser(userId))) return sendJson(res, 403, { error: 'só o dono do jogo concede VIP pago' });
      const body = await readBody(req);
      const days = Number(body.days);
      if (!Number.isInteger(days) || days < 1 || days > 365) return sendJson(res, 400, { error: 'days inválido (1 a 365)' });
      if (!body.userId || typeof body.userId !== 'string') return sendJson(res, 400, { error: 'userId obrigatório' });
      const prev = (await db.getSave(body.userId)) || {};
      const now = Date.now();
      const base = Math.max(now, Number.isFinite(prev.vipPaidUntil) ? prev.vipPaidUntil : 0);
      const vipPaidUntil = base + days * 24 * 3600 * 1000;
      const save = Object.assign({}, prev, { vipPaidUntil, vip: true });
      await db.putSave(body.userId, save);
      await db.logEvent(userId, 'vip-grant', { target: body.userId, days, until: vipPaidUntil });
      return sendJson(res, 200, { ok: true, vipPaidUntil });
    }
    // --- Quem sou eu: id + e-mail do jogador logado (só ele vê) ---
    // O Lucas não sabia o id dele no jogo para colar no Render: o jogo
    // mostra "Seu ID" no painel do jogador (e no Shop) a partir daqui.
    if (url.pathname === '/api/me' && req.method === 'GET') {
      const userId = await authedUserId(req);
      if (!userId) return sendJson(res, 401, { error: 'sem sessão' });
      const user = await db.findUserById(userId);
      return sendJson(res, 200, { ok: true, id: userId, name: (user && user.name) || null, email: (user && user.email) || null });
    }
    // --- Painel do dono: conceder VIP (só o dono vê) ---
    // O cliente pergunta /api/owner/status para saber se mostra o
    // painel no Shop; /api/owner/players lista quem já logou (nome +
    // e-mail) com o status do VIP, para o botão "Conceder VIP 30 dias"
    // chamar /api/vip/grant com o id. Sem RMT_OWNER_USER_ID no Render,
    // ninguém é dono e o painel fica escondido (403 aqui).
    if (url.pathname === '/api/owner/status' && req.method === 'GET') {
      const userId = await authedUserId(req);
      if (!userId) return sendJson(res, 401, { error: 'sem sessão' });
      return sendJson(res, 200, { ok: true, isOwner: await isOwnerUser(userId) });
    }
    if (url.pathname === '/api/owner/players' && req.method === 'GET') {
      const userId = await authedUserId(req);
      if (!userId) return sendJson(res, 401, { error: 'sem sessão' });
      if (!(await isOwnerUser(userId))) return sendJson(res, 403, { error: 'só o dono do jogo vê os jogadores — falta configurar RMT_OWNER_USER_ID no Render (id ou e-mail do dono).' });
      const users = await db.listUsers();
      const players = [];
      for (const u of users) {
        const save = await db.getSave(u.id);
        players.push({
          id: u.id,
          name: u.name || 'Jogador',
          email: u.email || null, // null = logou antes do e-mail ser salvo; logando de novo, preenche
          vip: rules.vipActive(save), // vipActive(null) = false, salvo com VIP_FREE_FOR_ALL ligado
          vipPaidUntil: (save && Number.isFinite(save.vipPaidUntil)) ? save.vipPaidUntil : null,
        });
      }
      return sendJson(res, 200, { ok: true, players });
    }
    // --- Shop: concessão de buff pelo dono (o pagamento real vai chamar
    // o mesmo registro quando existir). Comprar de novo soma o tempo.
    if (url.pathname === '/api/shop/grant-buff' && req.method === 'POST') {
      const userId = await authedUserId(req);
      if (!userId) return sendJson(res, 401, { error: 'sem sessão' });
      if (!(await isOwnerUser(userId))) return sendJson(res, 403, { error: 'só o dono do jogo concede buffs do Shop' });
      const body = await readBody(req);
      if (!rules.SHOP_BUFF_IDS.includes(body.buffId)) return sendJson(res, 400, { error: 'buff desconhecido — só luvas e aura' });
      const durationMs = Number(body.durationMs);
      if (!Number.isInteger(durationMs) || durationMs < 60000 || durationMs > 3 * 3600 * 1000) return sendJson(res, 400, { error: 'durationMs inválido (1 min a 3 h)' });
      if (!body.userId || typeof body.userId !== 'string') return sendJson(res, 400, { error: 'userId obrigatório' });
      const prev = (await db.getSave(body.userId)) || {};
      const now = Date.now();
      const activeBuffs = rules.pruneBuffs(prev.activeBuffs, now);
      const existing = activeBuffs.find(b => b.id === body.buffId);
      const expiresAt = (existing ? Math.max(existing.expiresAt, now) : now) + durationMs;
      if (existing) existing.expiresAt = expiresAt;
      else activeBuffs.push({ id: body.buffId, expiresAt });
      const buffs = (prev.buffs && typeof prev.buffs === 'object' && !Array.isArray(prev.buffs)) ? Object.assign({}, prev.buffs) : {};
      buffs[body.buffId] = (buffs[body.buffId] || 0) + 1;
      const save = Object.assign({}, prev, { activeBuffs, buffs, vip: rules.vipActive(prev, now) });
      await db.putSave(body.userId, save);
      await db.logEvent(userId, 'shop-grant-buff', { target: body.userId, buffId: body.buffId, expiresAt });
      return sendJson(res, 200, { ok: true, buffId: body.buffId, expiresAt });
    }
    // --- Shop: ativar um buff pra si (o jogador comprou e pagou fora do
    // jogo, ou o teste grátis da noite de 2026-12-07 liberou). O buff
    // vai pro save do SERVIDOR, por isso sobrevive ao reload: a ativação
    // só local do cliente era o bug das Luvas sumindo ao atualizar.
    // A duração é validada contra as opções reais do Shop (Luvas 1h/2h/3h,
    // Aura só 20min) — nada fora da tabela é aceito. Comprar de novo soma.
    if (url.pathname === '/api/shop/activate-buff' && req.method === 'POST') {
      const userId = await authedUserId(req);
      if (!userId) return sendJson(res, 401, { error: 'sem sessão' });
      const body = await readBody(req);
      if (!rules.SHOP_BUFF_IDS.includes(body.buffId)) return sendJson(res, 400, { error: 'buff desconhecido — só luvas e aura' });
      const durationMs = Number(body.durationMs);
      if (!Number.isInteger(durationMs) || !rules.shopBuffDurationsMs(body.buffId).includes(durationMs)) return sendJson(res, 400, { error: 'durationMs inválido para esse buff' });
      const prev = (await db.getSave(userId)) || {};
      const now = Date.now();
      const activeBuffs = rules.pruneBuffs(prev.activeBuffs, now);
      const existing = activeBuffs.find(b => b.id === body.buffId);
      const expiresAt = (existing ? Math.max(existing.expiresAt, now) : now) + durationMs;
      if (existing) existing.expiresAt = expiresAt;
      else activeBuffs.push({ id: body.buffId, expiresAt });
      const buffs = (prev.buffs && typeof prev.buffs === 'object' && !Array.isArray(prev.buffs)) ? Object.assign({}, prev.buffs) : {};
      buffs[body.buffId] = (buffs[body.buffId] || 0) + 1;
      const save = Object.assign({}, prev, { activeBuffs, buffs, vip: rules.vipActive(prev, now) });
      await db.putSave(userId, save);
      await db.logEvent(userId, 'shop-activate-buff', { buffId: body.buffId, expiresAt });
      return sendJson(res, 200, { ok: true, buffId: body.buffId, expiresAt });
    }
    // --- Eventos com autoridade do servidor (G4/G7) ---
    // O jogo DEVE chamar estes endpoints (via window.BTI no client.js)
    // em vez de rolar no cliente: o servidor lê o save, usa os buffs
    // do save do servidor (nunca flag do corpo) e persiste o resultado.
    if (url.pathname === '/api/event/loot' && req.method === 'POST') {
      const userId = await authedUserId(req);
      if (!userId) return sendJson(res, 401, { error: 'sem sessão' });
      const body = await readBody(req);
      const save = await db.getSave(userId);
      if (!save) return sendJson(res, 400, { error: 'sem save — crie o fundador primeiro' });
      // O mapa do corpo vale quando é válido (o save pode estar com o
      // mapa anterior: o jogador trocou de mapa e ainda não salvou).
      // 'boate' explícito no corpo vale como Boate (não está em MAPS,
      // mas é um mapa válido): sem isso, o fallback para save.map
      // rolava drop/ticket de farm num saque da Boate.
      const bodyMapId = body.mapId === 'boate' ? 'boate'
        : (typeof body.mapId === 'string' && rules.MAPS.some(m => m.id === body.mapId)) ? body.mapId : null;
      const mapId = bodyMapId || (save.map && save.map.id);
      // Na Boate não cai item nem ticket: o único drop lá é o recruta na saída.
      if (mapId === 'boate') return sendJson(res, 200, { drop: null, ticket: false, tickets: save.tickets || 0, sinceDrop: save.sinceDrop || 0 });
      const map = rules.MAPS.find(m => m.id === mapId);
      if (!map) return sendJson(res, 400, { error: 'mapa inválido' });
      // Cadeado por nível (mesmo do cliente): mapa Nv. 10 só com
      // jogador Nv. 10 — sem isso, um corpo forjado rolava loot de
      // mapa trancado. O erro vem marcado (blocked) para o cliente
      // NÃO cair no sorteio local de fallback.
      const playerLevel = Number.isInteger(save.level) ? save.level : 0;
      if (playerLevel < (map.level || 1)) return sendJson(res, 403, { error: 'mapa bloqueado: exige Nv. ' + (map.level || 1) + ' de jogador', blocked: true });
      const luvas = rules.buffActiveIn(save, 'luvas'); // NUNCA body.luvas
      // Pity: a chance do drop cresce com os saques sem drop (sinceDrop
      // do save do servidor) — ver dropChanceWithPity.
      const out = rules.rollDrop(mapId, { luvas, sinceDrop: save.sinceDrop || 0 });
      if (out.error) return sendJson(res, 400, out);
      save.inventory = Array.isArray(save.inventory) ? save.inventory : [];
      save.tickets = Number.isInteger(save.tickets) ? save.tickets : 0;
      save.sinceDrop = Number.isInteger(save.sinceDrop) ? save.sinceDrop : 0;
      if (out.drop) { save.inventory.push({ name: out.drop.name, bonus: out.drop.bonus }); save.sinceDrop = 0; }
      else save.sinceDrop += 1;
      if (out.ticket) save.tickets += 1;
      await db.putSave(userId, save);
      await db.logEvent(userId, 'loot', { mapId, drop: out.drop && out.drop.name, ticket: out.ticket });
      return sendJson(res, 200, { drop: out.drop, ticket: out.ticket, tickets: save.tickets, sinceDrop: save.sinceDrop }); // o servidor rolou; o cliente só mostra
    }
    // Lote de saques do farm minimizado (G4): o cliente conta quantos
    // corpos o Saquear Automático (VIP) saqueou fora da aba e o
    // servidor rola 1 vez por saque, com pity e Luvas do save.
    if (url.pathname === '/api/event/loot-batch' && req.method === 'POST') {
      const userId = await authedUserId(req);
      if (!userId) return sendJson(res, 401, { error: 'sem sessão' });
      const body = await readBody(req);
      const save = await db.getSave(userId);
      if (!save) return sendJson(res, 400, { error: 'sem save — crie o fundador primeiro' });
      const count = Math.max(0, Math.min(200, Math.floor(Number(body.count) || 0))); // teto 200 por chamada: o farm oculto envia ~42; acima disso é abuso/forjado
      if (!count) return sendJson(res, 200, { drops: [], tickets: 0, sinceDrop: save.sinceDrop || 0, ticketsTotal: save.tickets || 0 });
      // 'boate' explícito no corpo vale como Boate (ver /api/event/loot):
      // sem isso, o fallback para save.map rolava drop/ticket de farm
      // num lote da Boate.
      const bodyMapId = body.mapId === 'boate' ? 'boate'
        : (typeof body.mapId === 'string' && rules.MAPS.some(m => m.id === body.mapId)) ? body.mapId : null;
      const mapId = bodyMapId || (save.map && save.map.id);
      if (mapId === 'boate') return sendJson(res, 200, { drops: [], tickets: 0, sinceDrop: save.sinceDrop || 0, ticketsTotal: save.tickets || 0 });
      const map = rules.MAPS.find(m => m.id === mapId);
      if (!map) return sendJson(res, 400, { error: 'mapa inválido' });
      // Cadeado por nível (igual ao /api/event/loot): sem ele, um lote
      // forjado rolava loot de mapa trancado. Na Boate o retorno acima
      // já barrou antes; aqui só valem mapas de farm.
      const playerLevel = Number.isInteger(save.level) ? save.level : 0;
      if (playerLevel < (map.level || 1)) return sendJson(res, 403, { error: 'mapa bloqueado: exige Nv. ' + (map.level || 1) + ' de jogador', blocked: true });
      const luvas = rules.buffActiveIn(save, 'luvas');
      save.inventory = Array.isArray(save.inventory) ? save.inventory : [];
      save.tickets = Number.isInteger(save.tickets) ? save.tickets : 0;
      save.sinceDrop = Number.isInteger(save.sinceDrop) ? save.sinceDrop : 0;
      const drops = [];
      let tickets = 0;
      for (let i = 0; i < count; i++) {
        const out = rules.rollDrop(mapId, { luvas, sinceDrop: save.sinceDrop });
        if (out.error) break;
        if (out.drop) { save.inventory.push({ name: out.drop.name, bonus: out.drop.bonus }); save.sinceDrop = 0; drops.push(out.drop); }
        else save.sinceDrop += 1;
        if (out.ticket) { save.tickets += 1; tickets += 1; }
      }
      await db.putSave(userId, save);
      await db.logEvent(userId, 'loot-batch', { mapId, count, drops: drops.length, tickets });
      return sendJson(res, 200, { drops, tickets, sinceDrop: save.sinceDrop, ticketsTotal: save.tickets });
    }
    if (url.pathname === '/api/event/boate-enter' && req.method === 'POST') {
      const userId = await authedUserId(req);
      if (!userId) return sendJson(res, 401, { error: 'sem sessão' });
      const body = await readBody(req);
      const save = await db.getSave(userId);
      if (!save) return sendJson(res, 400, { error: 'sem save — crie o fundador primeiro' });
      const check = rules.canEnterBoate(save.level, save.tickets); // nível/tickets do save, não do corpo
      if (!check.ok) return sendJson(res, 403, check);
      // Luvas na Boate (decisão do Lucas, 2026-12-08): NÃO dá pra entrar
      // de Luvas de Saque — o efeito não vale lá dentro e a entrada
      // PERDE a Luva na hora. O servidor só deixa entrar com Luvas se o
      // cliente confirmar a perda (forfeitGloves); sem confirmação, 403
      // e NENHUM ticket é gasto. Com confirmação, a Luva sai do save
      // (todo o tempo restante some) antes de gastar o ticket.
      const luvasOn = rules.buffActiveIn(save, 'luvas');
      let glovesForfeited = false;
      if (luvasOn && body.forfeitGloves !== true) {
        return sendJson(res, 403, { ok: false, reason: 'luvas ativas — entrar na Boate perde as Luvas de Saque na hora', luvasActive: true });
      }
      if (luvasOn) {
        save.activeBuffs = rules.pruneBuffs(save.activeBuffs).filter(b => b && b.id !== 'luvas');
        glovesForfeited = true;
      }
      save.tickets -= 1; // cada entrada consome 1 ticket, no servidor
      await db.putSave(userId, save);
      await db.logEvent(userId, 'boate-enter', { level: save.level, tickets: save.tickets, glovesForfeited });
      return sendJson(res, 200, { ok: true, stayMs: rules.BOATE.stayMs, tickets: save.tickets, glovesForfeited });
    }
    if (url.pathname === '/api/event/boate-exit' && req.method === 'POST') {
      const userId = await authedUserId(req);
      if (!userId) return sendJson(res, 401, { error: 'sem sessão' });
      const body = await readBody(req);
      const save = await db.getSave(userId);
      if (!save) return sendJson(res, 400, { error: 'sem save — crie o fundador primeiro' });
      // Só um recruta pendente por vez: se o jogador saiu da Boate e
      // ainda não aceitou/recusou o anterior, devolve o mesmo (sem rolar outro).
      if (save.pendingRecruit && save.pendingRecruit.id) {
        return sendJson(res, 200, { recruit: save.pendingRecruit, aura: rules.buffActiveIn(save, 'aura'), pending: true });
      }
      const stayedMs = Number(body.stayedMs) || 0;
      if (stayedMs < rules.BOATE.stayMs) return sendJson(res, 200, { recruit: null, reason: 'tempo incompleto — fique os 12 min' });
      // O sorteio rola mesmo com a equipe cheia (5/5): quem aparecer
      // vai pra bolsa se não couber na equipe (decisão do Lucas,
      // 2026-12-08 — é assim que o player ganha o 6º pra vender).
      const ownedIds = (save.recruits || []).map(r => r && r.id).filter(Boolean)
        .concat((save.reserve || []).map(r => r && r.id).filter(Boolean));
      const aura = rules.buffActiveIn(save, 'aura'); // NUNCA flag do cliente
      // Pity de recruta: save.recruitPity conta as saídas vitoriosas
      // seguidas sem recruta — a 5ª é garantida. O contador volta no
      // save (0 quando alguém aparece).
      const rolled = rules.rollRecruit(ownedIds, { aura, recruitPity: save.recruitPity || 0 });
      const recruit = rolled.recruit;
      save.recruitPity = rolled.recruitPity;
      if (!recruit) {
        await db.putSave(userId, save);
        await db.logEvent(userId, 'boate-exit', { stayedMs, recruit: null, aura });
        return sendJson(res, 200, { recruit: null, aura });
      }
      // O recruta é sorteado no servidor (stats ±6 uma única vez) e fica
      // PENDENTE no save — só entra na equipe se o jogador aceitar na
      // janela da máfia (POST /api/event/boate-recruit-accept). Recusar
      // dispensa sem entrar (POST /api/event/boate-recruit-decline).
      const rolledStats = rules.rollStats(recruit.stats);
      save.pendingRecruit = { id: recruit.id, name: recruit.name, rarity: recruit.rarity, rolledStats, baseStats: recruit.stats };
      await db.putSave(userId, save);
      await db.logEvent(userId, 'boate-exit', { stayedMs, recruit: recruit.id, aura });
      return sendJson(res, 200, { recruit: save.pendingRecruit, aura });
    }
    if (url.pathname === '/api/event/boate-recruit-accept' && req.method === 'POST') {
      const userId = await authedUserId(req);
      if (!userId) return sendJson(res, 401, { error: 'sem sessão' });
      await readBody(req);
      const save = await db.getSave(userId);
      if (!save) return sendJson(res, 400, { error: 'sem save — crie o fundador primeiro' });
      const pending = save.pendingRecruit;
      if (!pending || !pending.id || !rules.RECRUIT_BY_ID[pending.id]) return sendJson(res, 400, { error: 'nenhum recruta pendente para aceitar' });
      const teamSize = 1 + (Array.isArray(save.recruits) ? save.recruits.length : 0);
      if ((save.recruits || []).some(r => r && r.id === pending.id) || (save.reserve || []).some(r => r && r.id === pending.id)) return sendJson(res, 400, { error: 'este membro já está na sua máfia' });
      // Recruta entra no Nv. 10 (ver recruitEntryLevel) — decisão do
      // Lucas, 2026-12-07: os novos recrutas da primeira Boate
      // começam no Nv. 10, como era originalmente.
      // Com a equipe cheia (5/5), ele vai pra BOLSA (save.reserve) —
      // decisão do Lucas, 2026-12-08: é o 6º personagem, que fica
      // guardado pra vender no RMT (não ocupa slot na esquerda).
      const entryLevel = rules.recruitEntryLevel();
      const toReserve = teamSize >= 5;
      if (toReserve) {
        save.reserve = Array.isArray(save.reserve) ? save.reserve : [];
        save.reserve.push({ id: pending.id, name: pending.name, level: entryLevel });
      } else {
        save.recruits = Array.isArray(save.recruits) ? save.recruits : [];
        save.recruits.push({ id: pending.id, name: pending.name, level: entryLevel });
      }
      save.charState = (save.charState && typeof save.charState === 'object') ? save.charState : {};
      save.charState[pending.id] = { level: entryLevel, xp: 0, hp: null, rolledStats: pending.rolledStats, baseStats: pending.baseStats };
      save.pendingRecruit = null;
      await db.putSave(userId, save);
      await db.logEvent(userId, 'boate-recruit-accept', { recruit: pending.id, toReserve });
      return sendJson(res, 200, { ok: true, toReserve, recruit: { id: pending.id, name: pending.name, rarity: pending.rarity, rolledStats: pending.rolledStats, baseStats: pending.baseStats } });
    }
    if (url.pathname === '/api/event/boate-recruit-decline' && req.method === 'POST') {
      const userId = await authedUserId(req);
      if (!userId) return sendJson(res, 401, { error: 'sem sessão' });
      await readBody(req);
      const save = await db.getSave(userId);
      if (!save) return sendJson(res, 400, { error: 'sem save — crie o fundador primeiro' });
      const had = save.pendingRecruit && save.pendingRecruit.id;
      // Recusar QUEIMA o pity da 5ª saída (decisão do Lucas, 2026-12-08,
      // manter assim): o contador já zerou no sorteio da saída (ver
      // /api/event/boate-exit) e recusar NÃO o devolve — a próxima
      // saída vitoriosa recomeça a contagem do zero.
      save.pendingRecruit = null;
      await db.putSave(userId, save);
      if (had) await db.logEvent(userId, 'boate-recruit-decline', { recruit: had });
      return sendJson(res, 200, { ok: true });
    }
    if (url.pathname === '/api/event/posto-heal' && req.method === 'POST') {
      const userId = await authedUserId(req);
      if (!userId) return sendJson(res, 401, { error: 'sem sessão' });
      await readBody(req);
      const save = await db.getSave(userId);
      if (!save) return sendJson(res, 400, { error: 'sem save — crie o fundador primeiro' });
      // Custo pelo nível MÁXIMO da equipe (fundador + recrutas), não
      // do lutador em campo: trocar para um recruta mais fraco antes de
      // clicar não abaixa o preço da cura de toda a equipe (M3).
      let maxLevel = save.level || 2;
      if (save.charState) Object.keys(save.charState).forEach(id => {
        const st = save.charState[id];
        if (st && Number.isInteger(st.level) && st.level > maxLevel) maxLevel = st.level;
      });
      const cost = rules.postoHealCost(maxLevel);
      const gold = Number.isInteger(save.gold) ? save.gold : 0;
      // O Soro só existe quando a cura é paga e o jogador não tem ouro:
      // o servidor confirma a condição em vez de confiar no cliente.
      const soro = cost > 0 && gold < cost;
      if (cost > 0 && !soro) save.gold = gold - cost;
      save.hp = null;
      if (save.charState) Object.keys(save.charState).forEach(id => { if (save.charState[id]) save.charState[id].hp = null; });
      await db.putSave(userId, save);
      await db.logEvent(userId, 'posto-heal', { level: maxLevel, cost, soro });
      return sendJson(res, 200, { ok: true, cost, soro, gold: save.gold });
    }
    if (url.pathname === '/api/rmt/list' && req.method === 'GET') {
      const userId = await authedUserId(req);
      if (!userId) return sendJson(res, 401, { error: 'sem sessão' });
      const rows = await db.listOpenListings();
      // O cliente precisa saber o que é meu (mine) e os detalhes do
      // anúncio (bônus do item / id do membro) para renderizar a lista.
      const listings = rows.map(r => {
        const payload = parseListingPayload(r);
        const out = { id: r.id, kind: r.kind, name: r.name, price: Number(r.price_pix), mine: r.user_id === userId, seller: r.user_id === userId ? 'Você' : 'Outro jogador' };
        if (r.kind === 'item' && payload.item) { out.bonus = payload.item.bonus; out.map = 'mapa de farm'; }
        if (r.kind === 'member' && payload.member && payload.member.recruit) {
          out.memberId = payload.member.recruit.id;
          const cs = payload.member.charState || {};
          if (Number.isInteger(cs.level)) out.level = cs.level;
        }
        return out;
      });
      return sendJson(res, 200, { listings });
    }
    if (url.pathname === '/api/rmt/announce' && req.method === 'POST') {
      const userId = await authedUserId(req);
      if (!userId) return sendJson(res, 401, { error: 'sem sessão' });
      // Trava por usuário (ver POST /api/save): dois anúncios do mesmo
      // item ao mesmo tempo não podem ler o save antes de reservar.
      return withLock('user:' + userId, async () => {
      const body = await readBody(req);
      const save = (await db.getSave(userId)) || {};
      // Buffs do Shop NUNCA podem ser vendidos nem anunciados (decisão
      // do Lucas, 2026-12-07): Aura e Luvas de Saque são buffs de tempo
      // comprados na loja dos donos, não são itens nem personagens.
      // Só drops de mapa (mochila, desequipados) e membros da equipe
      // podem ser anunciados — e o servidor confere os dois.
      const SHOP_BUFF_NAMES = ['aura', 'luvas de saque', 'luvas'];
      const buffName = String(body.name || '').trim().toLowerCase();
      if (SHOP_BUFF_NAMES.includes(buffName)) return sendJson(res, 400, { error: 'buffs do Shop (Aura e Luvas de Saque) não podem ser vendidos nem anunciados' });
      if (body.kind !== 'item' && body.kind !== 'member') return sendJson(res, 400, { error: 'só drops de mapa e membros da equipe podem ser anunciados — buffs do Shop não' });
      // REGRA DE ANÚNCIO (decisão do Lucas, 2026-12-08): para anunciar
      // precisa (a) nível da máfia 35+ e (b) equipe fechada com 5.
      // Membro ainda precisa (c) de 6 personagens no total (equipe 5 +
      // 1 na bolsa) — depois da venda sobram 5. Item só precisa de
      // (a) e (b). A compra não tem essa regra: qualquer um compra.
      // Checado ANTES de validar preço/chave e de reservar, para um
      // anúncio recusado não tirar nada do save do vendedor.
      const gate = rules.canAnnounceRmt(save, body.kind);
      if (!gate.ok) return sendJson(res, 403, { error: 'para anunciar no RMT precisa: ' + gate.missing.join('; '), mafiaLevel: gate.mafiaLevel, teamSize: gate.teamSize, missing: gate.missing });
      // M12: preço precisa ser número finito, maior que zero e com
      // teto (R$ 5.000). Antes, pricePix:"abc" passava (NaN <= 0 é
      // false) e o Postgres aceitava NaN em DOUBLE PRECISION.
      // ANTI-GOLPE: o preço é CONGELADO em centavos no anúncio — a
      // venda copia este valor e nada depois o altera (nem o vendedor,
      // nem o comprador, nem o dono): o QR, o pago e o repasse usam
      // sempre este número.
      const price = Math.round(Number(body.pricePix) * 100) / 100;
      if (!Number.isFinite(price) || price <= 0 || price > rules.RMT_PRICE_CAP) return sendJson(res, 400, { error: 'preço em Pix inválido — de R$ 0,01 a R$ 5.000,00' });
      // Chave Pix do vendedor é OBRIGATÓRIA: é para onde vai o repasse
      // de 90% depois da venda. Sem ela, o dono não tem como pagar um
      // vendedor que ele não conhece (caso real: o Lucas só conseguiu
      // repassar R$ 1,00 para a Larissa porque já sabia a chave dela).
      // Validado ANTES de reservar o item/membro, para um anúncio
      // recusado não tirar nada do save do vendedor.
      const sellerPixKey = String(body.sellerPixKey || '').trim();
      if (!sellerPixKey || sellerPixKey.length < 4 || sellerPixKey.length > 100 || /\s/.test(sellerPixKey)) return sendJson(res, 400, { error: 'digita sua chave Pix — é para onde vai o repasse de 90% depois da venda (CPF, e-mail, telefone ou chave aleatória)' });
      let payload;
      if (body.kind === 'item') {
        const dropName = Object.keys(rules.DROP_BY_NAME).find(n => n.toLowerCase() === buffName);
        if (!dropName) return sendJson(res, 400, { error: 'só drops de mapa podem ser anunciados' });
        const inv = Array.isArray(save.inventory) ? save.inventory : [];
        const idx = inv.findIndex(i => i && i.name === dropName);
        if (idx < 0) return sendJson(res, 400, { error: 'este item não está na sua mochila' });
        const equipped = Array.isArray(save.equipped) ? save.equipped : [];
        if (equipped.some(i => i && i.name === dropName)) return sendJson(res, 400, { error: 'item equipado não pode ser anunciado — desequipe primeiro' });
        payload = { item: { name: dropName, bonus: rules.DROP_BY_NAME[dropName] } };
      } else {
        // Membro pode estar na equipe ou na bolsa (reserve) — os dois
        // valem pra anunciar; o fundador nunca, nem quem está em campo.
        const inTeam = Array.isArray(save.recruits) && save.recruits.some(r => r && r.id === body.memberId);
        const inReserve = Array.isArray(save.reserve) && save.reserve.some(r => r && r.id === body.memberId);
        if (!inTeam && !inReserve) return sendJson(res, 400, { error: 'só membros da sua equipe ou da bolsa podem ser anunciados' });
        if (save.starterId === body.memberId) return sendJson(res, 400, { error: 'o fundador não pode ser anunciado' });
        // M12: membro em campo não pode ser anunciado.
        if (save.fighter && save.fighter.id === body.memberId) return sendJson(res, 400, { error: 'o membro em campo não pode ser anunciado — troque de personagem primeiro' });
        const rIdx = inTeam ? save.recruits.findIndex(r => r && r.id === body.memberId) : save.reserve.findIndex(r => r && r.id === body.memberId);
        const recruit = inTeam ? save.recruits[rIdx] : save.reserve[rIdx];
        const charState = (save.charState && save.charState[body.memberId]) || null;
        payload = { member: { recruit, charState } };
      }
      // Sem anúncio duplicado do mesmo item/personagem.
      const mine = await db.listUserListings(userId);
      const dup = mine.some(l => {
        if (l.kind !== body.kind) return false;
        if (body.kind === 'item') return String(l.name).toLowerCase() === buffName;
        try { const p = JSON.parse(l.payload_json || '{}'); return p.member && p.member.recruit && p.member.recruit.id === body.memberId; } catch { return false; }
      });
      if (dup) return sendJson(res, 400, { error: 'você já tem um anúncio aberto para este item/personagem' });
      // M9: RESERVA — tira o item/membro do save do vendedor e guarda
      // no anúncio. Sem isso, o mesmo item podia ser anunciado 2x,
      // vendido e continuar equipado/em uso. A reserva volta no
      // cancelamento e sai do anúncio na entrega.
      if (body.kind === 'item') {
        const inv = Array.isArray(save.inventory) ? save.inventory : [];
        inv.splice(inv.findIndex(i => i && i.name === payload.item.name), 1);
      } else {
        // Tira o membro de onde ele estava: equipe ou bolsa.
        const ti = (save.recruits || []).findIndex(r => r && r.id === body.memberId);
        if (ti >= 0) save.recruits.splice(ti, 1);
        else if (Array.isArray(save.reserve)) save.reserve.splice(save.reserve.findIndex(r => r && r.id === body.memberId), 1);
        if (save.charState) delete save.charState[body.memberId];
      }
      await db.putSave(userId, save);
      // Chave Pix do vendedor (obrigatória, validada acima): é para
      // onde o repasse vai depois da venda. Guardada no anúncio, nunca
      // exibida para outros jogadores — só o dono vê no painel de repasses.
      const id = await db.createListing(userId, { kind: body.kind, name: body.kind === 'item' ? payload.item.name : (payload.member.recruit.name || body.name), pricePix: price, payload, sellerPixKey });
      await db.logEvent(userId, 'rmt-announce', { listingId: id, kind: body.kind, price });
      // O anúncio também aparece no chat RMT, para todo mundo ver.
      try {
        const sellerName = await chatDisplayName(userId);
        const itemName = body.kind === 'item' ? payload.item.name : (payload.member.recruit.name || body.name);
        chatPost('rmt', userId, '📢 BOLSA', `${sellerName} anunciou ${itemName} por R$ ${Number(price).toFixed(2).replace('.', ',')} — veja na Bolsa (RMT).`);
      } catch (e) { /* chat não pode quebrar o anúncio */ }
      return sendJson(res, 200, { ok: true, id });
      });
    }
    // Vendedor cancela o próprio anúncio aberto: a reserva volta para
    // o save dele e o anúncio morre (não volta a 'open' — para vender
    // de novo, anuncia outra vez).
    if (url.pathname === '/api/rmt/cancel-listing' && req.method === 'POST') {
      const userId = await authedUserId(req);
      if (!userId) return sendJson(res, 401, { error: 'sem sessão' });
      return withLock('user:' + userId, async () => {
      const body = await readBody(req);
      const listing = await db.getListingById(body.listingId);
      if (!listing) return sendJson(res, 404, { error: 'anúncio não encontrado' });
      if (listing.user_id !== userId) return sendJson(res, 403, { error: 'só o vendedor cancela o próprio anúncio' });
      if (listing.status !== 'open') return sendJson(res, 400, { error: 'só anúncio aberto pode ser cancelado', status: listing.status });
      await restoreReservedToSeller(listing, parseListingPayload(listing));
      await db.setListingStatus(listing.id, 'cancelled');
      await db.logEvent(userId, 'rmt-cancel-listing', { listingId: listing.id });
      return sendJson(res, 200, { ok: true, id: listing.id, status: 'cancelled' });
      });
    }
    // --- Chat global + RMT (item 6) ---
    // GET /api/chat?room=global|rmt&since=<id> — lista as mensagens da
    // sala (só as com id maior que since, quando informado).
    if (url.pathname === '/api/chat' && req.method === 'GET') {
      const userId = await authedUserId(req);
      if (!userId) return sendJson(res, 401, { error: 'sem sessão' });
      const room = url.searchParams.get('room') || 'global';
      if (!CHAT_ROOMS.includes(room)) return sendJson(res, 400, { error: 'sala inválida — global ou rmt' });
      const since = Number(url.searchParams.get('since') || 0);
      const msgs = chatStore[room].filter(m => !Number.isFinite(since) || m.id > since);
      return sendJson(res, 200, { ok: true, room, messages: msgs });
    }
    if (url.pathname === '/api/chat' && req.method === 'POST') {
      const userId = await authedUserId(req);
      if (!userId) return sendJson(res, 401, { error: 'sem sessão' });
      const body = await readBody(req);
      const room = body.room || 'global';
      if (!CHAT_ROOMS.includes(room)) return sendJson(res, 400, { error: 'sala inválida — global ou rmt' });
      const text = String(body.text || '').trim();
      if (!text) return sendJson(res, 400, { error: 'mensagem vazia' });
      if (text.length > CHAT_MAX_LEN) return sendJson(res, 400, { error: 'mensagem longa demais (máx. 300 caracteres)' });
      const now = Date.now();
      const last = chatLastPost.get(userId) || 0;
      if (now - last < CHAT_COOLDOWN_MS) return sendJson(res, 429, { error: 'calma — espere 2 s entre mensagens', retryInMs: CHAT_COOLDOWN_MS - (now - last) });
      chatLastPost.set(userId, now);
      const msg = chatPost(room, userId, await chatDisplayName(userId), text);
      return sendJson(res, 200, { ok: true, message: msg });
    }
    // --- RMT via Pix com escrow (o jogo no meio) ---
    // Enquanto PIX_ENABLED não for "1" (e PIX_KEY não estiver no
    // Render), NENHUMA compra é criada: o botão Comprar do jogo
    // continua mostrando "Pix em construção". Nada é cobrado.
    if (url.pathname === '/api/rmt/pix-config' && req.method === 'GET') {
      const userId = await authedUserId(req);
      if (!userId) return sendJson(res, 401, { error: 'sem sessão' });
      return sendJson(res, 200, { enabled: rmtPix.pixEnabled(), feePercent: rmtPix.feePercent(), pixKeyConfigured: rmtPix.pixKeyConfigured() });
    }
    if (url.pathname === '/api/rmt/buy' && req.method === 'POST') {
      const userId = await authedUserId(req);
      if (!userId) return sendJson(res, 401, { error: 'sem sessão' });
      if (!rmtPix.pixEnabled()) return sendJson(res, 403, { error: 'Pix em construção — a compra ainda não está ligada', pixEnabled: false });
      const body = await readBody(req);
      if (!body.listingId || typeof body.listingId !== 'string') return sendJson(res, 400, { error: 'anúncio inválido' });
      // ANTI-GOLPE (condição de corrida): a compra inteira roda sob
      // trava do comprador + trava do anúncio. Antes, "se open, cria
      // venda, depois marca reserved" deixava dois compradores
      // passarem no "se" juntos — duas vendas, um item, dois QRs.
      return withLock('buyer:' + userId, async () => withLock('listing:' + body.listingId, async () => {
      let listing = await db.getListingById(body.listingId);
      if (!listing) return sendJson(res, 400, { error: 'anúncio não encontrado' });
      // Reserva travada expira: quem reservou e nunca pagou não segura
      // o item do vendedor para sempre (ver expireStaleReservation).
      await expireStaleReservation(listing);
      listing = await db.getListingById(body.listingId);
      if (!listing || listing.status !== 'open') return sendJson(res, 409, { error: 'anúncio não está mais disponível — outra compra já reservou este item/personagem' });
      if (listing.user_id === userId) return sendJson(res, 400, { error: 'você não pode comprar o próprio anúncio' });
      // O comprador precisa ter save (é para onde vai a entrega); se
      // for membro e a equipe estiver cheia, a entrega vai pra bolsa
      // dele (não barra a compra).
      const buyerSave = await db.getSave(userId);
      if (!buyerSave) return sendJson(res, 400, { error: 'crie seu fundador antes de comprar' });
      // Teto de compras aguardando pagamento (anti-trava de reserva).
      if ((await db.countBuyerActiveSales(userId)) >= rmtPix.MAX_ACTIVE_UNPAID_PER_BUYER) return sendJson(res, 400, { error: 'você já tem 3 compras aguardando pagamento — pague ou cancele uma antes de comprar outra' });
      // Reserva ATÔMICA (open -> reserved num só UPDATE com condição):
      // só o primeiro comprador vira a reserva; o outro leva 409.
      if (!(await db.reserveListing(listing.id))) return sendJson(res, 409, { error: 'anúncio não está mais disponível — outra compra já reservou este item/personagem' });
      // Segunda camada contra venda duplicada: nunca duas vendas ativas
      // no mesmo anúncio (se aparecer uma, desfaz a reserva).
      if (await db.getActiveSaleForListing(listing.id)) {
        await db.setListingStatus(listing.id, 'open');
        return sendJson(res, 409, { error: 'este anúncio já tem uma venda em andamento' });
      }
      // Preço, taxa e chave Pix do vendedor são CONGELADOS na venda a
      // partir do anúncio: nada depois os altera. A chave do repasse é
      // a daqui — se o vendedor "trocar a chave" depois, não vale.
      const split = rmtPix.splitSale(listing.price_pix);
      let saleId;
      try {
        saleId = await db.createSale({
          listingId: listing.id, sellerId: listing.user_id, buyerId: userId,
          kind: listing.kind, name: listing.name, pricePix: split.price,
          feePercent: rmtPix.feePercent(), feeAmount: split.fee, sellerAmount: split.seller,
          sellerPixKey: listing.seller_pix_key || '',
        });
      } catch (e) {
        await db.setListingStatus(listing.id, 'open');
        throw e;
      }
      await db.logEvent(userId, 'rmt-buy', { saleId, listingId: listing.id, price: split.price });
      // Pix (item 12): gera o BR Code com a PIX_KEY do servidor e o
      // QR Code dele. A chave NUNCA volta em texto visível — só o
      // payload de pagamento e o QR. A confirmação continua manual:
      // o Lucas confere no app do banco e marca como pago no painel.
      let pix = null;
      try {
        const payload = pixPayload.buildPixPayload({
          pixKey: rmtPix.pixKey(), amount: split.price, txid: 'BTI' + String(saleId).replace(/[^A-Za-z0-9]/g, '').slice(0, 21),
        });
        const made = qr.makeQrSvg(payload);
        pix = { payload, qrSvg: made.svg, version: made.version };
      } catch (e) {
        console.error('pix qr falhou:', e && e.message);
      }
      if (!pix) {
        // Sem QR não há compra: desfaz tudo (venda cancelada, item
        // de volta ao vendedor, anúncio morto) em vez de deixar uma
        // venda fantasma reservando o item.
        await db.updateSaleStatus(saleId, 'cancelado', {});
        await restoreReservedToSeller(listing, parseListingPayload(listing));
        await db.setListingStatus(listing.id, 'cancelled');
        return sendJson(res, 500, { error: 'não foi possível gerar o QR do Pix — tente de novo' });
      }
      return sendJson(res, 200, { ok: true, saleId, status: 'aguardando_pagamento', price: split.price, fee: split.fee, sellerAmount: split.seller, pix });
      }));
    }
    // Painel do dono no RMT (VENDAS / REPASSES): TODAS as vendas, com
    // nome do vendedor e do comprador. Só o dono vê. O /api/rmt/payouts
    // continua existindo, mas só devolve entregue/repasse/repassado —
    // a venda aguardando pagamento (ex.: a da Larissa) não aparecia lá.
    if (url.pathname === '/api/rmt/sales' && req.method === 'GET') {
      const userId = await authedUserId(req);
      if (!userId) return sendJson(res, 401, { error: 'sem sessão' });
      if (!(await isOwnerUser(userId))) return sendJson(res, 403, { error: 'só o dono do jogo vê as vendas — falta configurar RMT_OWNER_USER_ID no Render (id ou e-mail do dono).' });
      const sales = await db.listSales();
      const users = await db.listUsers();
      const byId = {};
      users.forEach(function (u) { byId[u.id] = u.name; });
      const out = [];
      for (const sale of sales) {
        // Miniatura no painel: o id do membro vem do anúncio (payload),
        // para o front resolver a imagem pelo catálogo.
        let memberId = null;
        if (sale.kind === 'member') {
          const listing = await db.getListingById(sale.listing_id);
          const payload = parseListingPayload(listing);
          if (payload.member && payload.member.recruit) memberId = payload.member.recruit.id;
        }
        out.push(Object.assign({}, sale, {
          sellerName: byId[sale.seller_id] || 'Outro jogador',
          buyerName: byId[sale.buyer_id] || 'Outro jogador',
          memberId,
        }));
      }
      return sendJson(res, 200, { ok: true, sales: out });
    }
    // Painel do dono: repasses pendentes + últimos repassados.
    // Só o dono (RMT_OWNER_USER_ID no Render) vê — e só ele marca os passos.
    if (url.pathname === '/api/rmt/payouts' && req.method === 'GET') {
      const userId = await authedUserId(req);
      if (!userId) return sendJson(res, 401, { error: 'sem sessão' });
      if (!(await isOwnerUser(userId))) return sendJson(res, 403, { error: 'só o dono do jogo vê os repasses — falta configurar RMT_OWNER_USER_ID no Render (id ou e-mail do dono).' });
      return sendJson(res, 200, await db.listPayouts());
    }
    // ANTI-GOLPE: comprador ou vendedor cancelam a PRÓPRIA venda só
    // antes do pagamento (aguardando_pagamento) — é o destrave da
    // reserva quando o comprador desiste ou some. Depois de pago não
    // há cancelamento por aqui: o dinheiro já está no escrow e o
    // cancelamento devolveria o item com o Pix já caído.
    const partyCancel = url.pathname.match(/^\/api\/rmt\/sale\/([^/]+)\/cancel-request$/);
    if (partyCancel && req.method === 'POST') {
      const userId = await authedUserId(req);
      if (!userId) return sendJson(res, 401, { error: 'sem sessão' });
      const sale = await db.getSale(partyCancel[1]);
      if (!sale) return sendJson(res, 404, { error: 'venda não encontrada' });
      if (sale.buyer_id !== userId && sale.seller_id !== userId) return sendJson(res, 403, { error: 'só o comprador ou o vendedor cancelam esta venda' });
      if (sale.status !== 'aguardando_pagamento') return sendJson(res, 400, { error: `só dá para cancelar antes do pagamento (status atual: ${sale.status}) — depois de pago, fala com o dono do jogo` });
      return withLock('sale:' + sale.id, async () => {
        const fresh = await db.getSale(sale.id);
        if (!fresh || fresh.status !== 'aguardando_pagamento') return sendJson(res, 409, { error: 'a venda mudou de estado — recarregue e tente de novo' });
        const listing = await db.getListingById(fresh.listing_id);
        if (listing) {
          await restoreReservedToSeller(listing, parseListingPayload(listing));
          await db.setListingStatus(listing.id, 'cancelled');
        }
        if (!(await db.updateSaleStatusIfFrom(fresh.id, 'aguardando_pagamento', 'cancelado', {}))) return sendJson(res, 409, { error: 'a venda mudou de estado — recarregue e tente de novo' });
        await db.logEvent(userId, 'rmt-sale-cancel-party', { saleId: fresh.id });
        return sendJson(res, 200, { ok: true, saleId: fresh.id, status: 'cancelado' });
      });
    }
    const saleAction = url.pathname.match(/^\/api\/rmt\/sale\/([^/]+)\/(mark-paid|mark-delivered|queue-payout|mark-payout|cancel|redeliver)$/);
    if (saleAction && req.method === 'POST') {
      const userId = await authedUserId(req);
      if (!userId) return sendJson(res, 401, { error: 'sem sessão' });
      if (!(await isOwnerUser(userId))) return sendJson(res, 403, { error: 'só o dono do jogo marca os passos da venda' });
      const sale = await db.getSale(saleAction[1]);
      if (!sale) return sendJson(res, 404, { error: 'venda não encontrada' });
      // ANTI-GOLPE: as ações do dono rodam sob trava da venda — duas
      // marcações concorrentes não passam no "se" juntas.
      return withLock('sale:' + sale.id, async () => {
      const fresh = await db.getSale(sale.id);
      if (!fresh) return sendJson(res, 404, { error: 'venda não encontrada' });
      // M9b — REENTREGA: a venda da Larissa (Paulão, R$ 1,00) já estava
      // ENTREGUE no painel, mas o membro tinha sido apagado do save
      // dela por um save velho do cliente antes deste fix — e o status
      // entregue não permitia marcar entregue de novo. Reentregar
      // reexecuta a entrega (sem duplicar quem já tem o membro) e
      // registra a entrega durável; vale para entregue, repasse
      // pendente e repassado. Não muda o status da venda.
      if (saleAction[2] === 'redeliver') {
        if (!['entregue', 'repasse_pendente', 'repassado'].includes(fresh.status)) return sendJson(res, 400, { error: `só dá para reentregar uma venda já entregue (status atual: ${fresh.status})` });
        const listing = await db.getListingById(fresh.listing_id);
        if (!listing) return sendJson(res, 400, { error: 'anúncio da venda não encontrado' });
        const delivered = await deliverReservedToBuyer(fresh, parseListingPayload(listing));
        if (delivered.error) return sendJson(res, 400, { error: delivered.error });
        await db.logEvent(userId, 'rmt-sale-redeliver', { saleId: fresh.id });
        return sendJson(res, 200, { ok: true, saleId: fresh.id, status: fresh.status, redelivered: true });
      }
      const next = { 'mark-paid': 'pago', 'mark-delivered': 'entregue', 'queue-payout': 'repasse_pendente', 'mark-payout': 'repassado', 'cancel': 'cancelado' }[saleAction[2]];
      if (!rmtPix.canTransition(fresh.status, next)) return sendJson(res, 400, { error: `não dá para ir de "${fresh.status}" para "${next}"`, status: fresh.status });
      const body = await readBody(req);
      const extra = { payoutNote: body.payoutNote };
      // ANTI-GOLPE (compra sem verificação / "aleguei que paguei"):
      // marcar como pago exige a EVIDÊNCIA do que o dono conferiu no
      // app do banco — valor exato da venda (em centavos) + referência
      // do comprovante Pix. Sem isso, qualquer um com acesso ao painel
      // marcava pago no clique, e o comprador alegava pagamento sem
      // pagar. O comprador NUNCA marca pago: só o dono, e só com prova.
      if (saleAction[2] === 'mark-paid') {
        if (!rmtPix.amountsEqual(body.paidAmount, fresh.price_pix)) return sendJson(res, 400, { error: `o valor conferido no banco não bate com o preço da venda (R$ ${Number(fresh.price_pix).toFixed(2).replace('.', ',')}) — confira o Pix no app do banco antes de marcar como pago` });
        if (!rmtPix.validRef(body.paymentRef)) return sendJson(res, 400, { error: 'informe a referência do comprovante Pix (ID da transação / end-to-end, como está no app do banco) — sem ela não dá para marcar como pago' });
        extra.paidAmount = Number(body.paidAmount);
        extra.paymentRef = String(body.paymentRef).trim();
      }
      // ANTI-GOLPE (repasse errado / chave trocada): o repasse só é
      // marcado com o valor EXATO de 90% congelado na venda, a chave
      // Pix EXATA congelada na venda e a referência do comprovante.
      // A chave que vale é a da venda — se o vendedor "trocou a
      // chave" depois da compra, o repasse continua indo para a chave
      // da venda, e o dono é avisado se tentar outra.
      if (saleAction[2] === 'mark-payout') {
        if (!fresh.seller_pix_key) return sendJson(res, 400, { error: 'esta venda não tem chave Pix do vendedor — não dá para repassar sem saber para onde vai o dinheiro' });
        if (!rmtPix.amountsEqual(body.payoutAmount, fresh.seller_amount)) return sendJson(res, 400, { error: `o repasse tem que ser exatamente R$ ${Number(fresh.seller_amount).toFixed(2).replace('.', ',')} (90% da venda) — confira o valor no app do banco` });
        if (String(body.payoutPixKey || '').trim() !== fresh.seller_pix_key) return sendJson(res, 400, { error: 'a chave Pix do repasse tem que ser exatamente a chave Pix do vendedor registrada na venda — confira no painel antes de marcar' });
        if (!rmtPix.validRef(body.payoutRef)) return sendJson(res, 400, { error: 'informe a referência do comprovante do repasse (ID da transação / end-to-end) — sem ela não dá para marcar o repasse como feito' });
        extra.payoutAmount = Number(body.payoutAmount);
        extra.payoutRef = String(body.payoutRef).trim();
      }
      if (saleAction[2] === 'mark-delivered') {
        // M9: a entrega TRANSFERE o item/personagem reservado no
        // anúncio para o save do comprador — antes só mudava o status.
        // Só acontece a partir de 'pago' (a transição acima já barra
        // entregar sem pagamento): entregar sem Pix caído era o golpe.
        const listing = await db.getListingById(fresh.listing_id);
        if (!listing) return sendJson(res, 400, { error: 'anúncio da venda não encontrado' });
        const delivered = await deliverReservedToBuyer(fresh, parseListingPayload(listing));
        if (delivered.error) return sendJson(res, 400, { error: delivered.error });
        await db.setListingStatus(listing.id, 'sold');
      }
      if (saleAction[2] === 'cancel') {
        // m20: cancelar a venda devolve a reserva ao vendedor e mata
        // o anúncio (nunca fica 'open' com a reserva fora do save).
        // Só vale em 'aguardando_pagamento' (a transição acima barra
        // cancelar depois de pago — o dinheiro já está no escrow).
        const listing = await db.getListingById(fresh.listing_id);
        if (listing) {
          await restoreReservedToSeller(listing, parseListingPayload(listing));
          await db.setListingStatus(listing.id, 'cancelled');
        }
      }
      // Mudança CONDICIONAL de status: se outra ação mudou a venda
      // no meio do caminho, nada é aplicado (409) em vez de entregar
      // ou repassar duas vezes.
      if (!(await db.updateSaleStatusIfFrom(fresh.id, fresh.status, next, extra))) return sendJson(res, 409, { error: 'a venda mudou de estado — recarregue o painel e tente de novo' });
      await db.logEvent(userId, 'rmt-sale-' + next, { saleId: fresh.id, paidAmount: extra.paidAmount, paymentRef: extra.paymentRef, payoutAmount: extra.payoutAmount, payoutRef: extra.payoutRef });
      return sendJson(res, 200, { ok: true, saleId: fresh.id, status: next });
      });
    }
    // --- jogo estático ---
    if (req.method === 'GET') return serveGame(req, res);
    return sendJson(res, 404, { error: 'rota não encontrada' });
  } catch (e) {
    console.error(e);
    // m21: nunca expor detalhe interno (e.message) no JSON de erro.
    return sendJson(res, 500, { error: 'erro interno — tente de novo' });
  }
});

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`Brasil Trash Idle — servidor em http://localhost:${PORT}`);
    console.log(`Jogo servido de: ${GAME_DIR}`);
    console.log(`Google OAuth configurado: ${auth.configured ? 'sim' : 'NÃO — falta GOOGLE_CLIENT_ID/SECRET/REDIRECT_URI'}`);
    console.log(`Banco: ${db.DB_PATH} (Postgres quando DATABASE_URL existe; senão SQLite local)`);
  });
}
module.exports = server;
