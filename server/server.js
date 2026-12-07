// server.js — Brasil Trash Idle (servidor).
// Node puro, zero dependências externas. Serve o jogo atual (só
// leitura, a partir de GAME_DIR) + API com autoridade do servidor.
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

const PORT = Number(process.env.PORT || 3000);
const GAME_DIR = process.env.GAME_DIR
  || path.resolve(__dirname, '../../ts-spaces/ultimate-fight-torcidas-idle-2');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.webp': 'image/webp', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf' };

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

// Serve o jogo, injetando /server/client.js antes de </body> e
// removendo os botões de teste do HTML servido (o arquivo original
// NÃO é alterado). Se o jogo não estiver no GAME_DIR, responde 404.
function serveGame(req, res) {
  let urlPath = req.url.split('?')[0];
  if (urlPath === '/') urlPath = '/index.html';
  const file = path.normalize(path.join(GAME_DIR, decodeURIComponent(urlPath)));
  if (!file.startsWith(GAME_DIR)) return sendJson(res, 403, { error: 'caminho inválido' });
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
      html = html.replace(/<button[^>]*class="[^"]*\bbtn test\b[^"]*"[^>]*>[\s\S]*?<\/button>/g, '');
      html = html.replace(/<div[^>]*class="[^"]*testbanner[^"]*"[^>]*>[\s\S]*?<\/div>/g, '');
      html = html.replace(
        '$("boateTestTicketBtn").addEventListener("click", function(){',
        'var _btt=$("boateTestTicketBtn"); if(_btt) _btt.addEventListener("click", function(){'
      );
      html = html.replace('</body>', '<script src="/server/client.js"></script></body>');
      return res.end(html);
    }
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  try {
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
      res.writeHead(302, { Location: auth.googleAuthUrl(state) });
      return res.end();
    }
    if (url.pathname === '/api/auth/google/callback') {
      if (!auth.configured) return sendJson(res, 501, { error: 'Login Google ainda não configurado.' });
      const { user, token } = await auth.handleGoogleCallback(url.searchParams.get('code') || '');
      res.writeHead(302, { Location: '/', 'Set-Cookie': `bti_session=${token}; HttpOnly; Secure; Path=/; SameSite=Lax; Max-Age=${30 * 24 * 3600}` });
      return res.end();
    }
    if (url.pathname === '/api/auth/dev-login' && req.method === 'POST') {
      const body = await readBody(req);
      try {
        const { user, token } = await auth.devLogin(body.name);
        res.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': `bti_session=${token}; HttpOnly; Secure; Path=/; SameSite=Lax; Max-Age=${30 * 24 * 3600}` });
        return res.end(JSON.stringify({ ok: true, user }));
      } catch (e) { return sendJson(res, 403, { error: e.message }); }
    }
    // --- API autenticada ---
    if (url.pathname === '/api/save') {
      const userId = await authedUserId(req);
      if (!userId) return sendJson(res, 401, { error: 'sem sessão — faça login' });
      if (req.method === 'GET') {
        const save = await db.getSave(userId);
        return sendJson(res, 200, { save });
      }
      if (req.method === 'POST') {
        const body = await readBody(req);
        const errors = rules.validateSave(body.save);
        if (errors.length) return sendJson(res, 400, { error: 'save rejeitado pelo servidor', errors });
        // O servidor NUNCA aceita vip/buffs vindos do cliente: VIP e
        // buffs só são marcados após pagamento (ainda não implementado).
        const clean = Object.assign({}, body.save, { vip: false });
        const prev = await db.getSave(userId);
        if (prev && prev.vip) clean.vip = prev.vip; // mantém o VIP pago que já existia
        await db.putSave(userId, clean);
        await db.logEvent(userId, 'save', { level: clean.level, gold: clean.gold });
        return sendJson(res, 200, { ok: true });
      }
    }
    if (url.pathname === '/api/event/loot' && req.method === 'POST') {
      const userId = await authedUserId(req);
      if (!userId) return sendJson(res, 401, { error: 'sem sessão' });
      const body = await readBody(req);
      const out = rules.rollDrop(body.mapId, { luvas: !!body.luvas });
      if (out.error) return sendJson(res, 400, out);
      await db.logEvent(userId, 'loot', { mapId: body.mapId, drop: out.drop && out.drop.name, ticket: out.ticket });
      return sendJson(res, 200, out); // o servidor rolou; o cliente só mostra
    }
    if (url.pathname === '/api/event/boate-enter' && req.method === 'POST') {
      const userId = await authedUserId(req);
      if (!userId) return sendJson(res, 401, { error: 'sem sessão' });
      const body = await readBody(req);
      const check = rules.canEnterBoate(body.level, body.tickets);
      if (!check.ok) return sendJson(res, 403, check);
      await db.logEvent(userId, 'boate-enter', { level: body.level });
      return sendJson(res, 200, { ok: true, stayMs: rules.BOATE.stayMs });
    }
    if (url.pathname === '/api/event/posto-heal' && req.method === 'POST') {
      const userId = await authedUserId(req);
      if (!userId) return sendJson(res, 401, { error: 'sem sessão' });
      const body = await readBody(req);
      const cost = rules.postoHealCost(body.level);
      // O Soro só existe quando a cura é paga e o jogador não tem ouro:
      // o servidor confirma a condição em vez de confiar no cliente.
      const soro = cost > 0 && (body.gold || 0) < cost;
      await db.logEvent(userId, 'posto-heal', { level: body.level, cost, soro });
      return sendJson(res, 200, { ok: true, cost, soro });
    }
    if (url.pathname === '/api/rmt/list' && req.method === 'GET') {
      const userId = await authedUserId(req);
      if (!userId) return sendJson(res, 401, { error: 'sem sessão' });
      const rows = await db.listOpenListings();
      return sendJson(res, 200, { listings: rows });
    }
    if (url.pathname === '/api/rmt/announce' && req.method === 'POST') {
      const userId = await authedUserId(req);
      if (!userId) return sendJson(res, 401, { error: 'sem sessão' });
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
      if (body.kind === 'item') {
        const realDrop = rules.MAPS.some(m => m.drop && m.drop.name.toLowerCase() === buffName);
        if (!realDrop) return sendJson(res, 400, { error: 'só drops de mapa podem ser anunciados' });
      }
      if (body.kind === 'member') {
        const inTeam = Array.isArray(save.recruits) && save.recruits.some(r => r && r.id === body.memberId);
        if (!inTeam) return sendJson(res, 400, { error: 'só membros da sua equipe podem ser anunciados' });
      }
      // Regra do Lucas: item só anuncia desequipado, na bolsa.
      // O cliente envia equipped=false; o servidor confere o save.
      if (body.kind === 'item' && body.equipped) return sendJson(res, 400, { error: 'item equipado não pode ser anunciado — desequipe primeiro' });
      if (!body.pricePix || Number(body.pricePix) <= 0) return sendJson(res, 400, { error: 'preço em Pix obrigatório e maior que zero' });
      if (body.kind === 'member' && save.starterId === body.memberId) return sendJson(res, 400, { error: 'o fundador não pode ser anunciado' });
      // Chave Pix do vendedor (opcional por enquanto): é para onde o
      // repasse vai depois da venda. Guardada no anúncio, nunca exibida
      // para outros jogadores — só o dono vê no painel de repasses.
      const id = await db.createListing(userId, { kind: body.kind, name: body.name, pricePix: Number(body.pricePix), payload: body.payload || {}, sellerPixKey: body.sellerPixKey || '' });
      return sendJson(res, 200, { ok: true, id });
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
      const listing = await db.getListingById(body.listingId);
      if (!listing || listing.status !== 'open') return sendJson(res, 400, { error: 'anúncio não está mais disponível' });
      if (listing.user_id === userId) return sendJson(res, 400, { error: 'você não pode comprar o próprio anúncio' });
      const split = rmtPix.splitSale(listing.price_pix);
      const saleId = await db.createSale({
        listingId: listing.id, sellerId: listing.user_id, buyerId: userId,
        kind: listing.kind, name: listing.name, pricePix: split.price,
        feePercent: rmtPix.feePercent(), feeAmount: split.fee, sellerAmount: split.seller,
        sellerPixKey: listing.seller_pix_key || '',
      });
      await db.setListingStatus(listing.id, 'reserved');
      await db.logEvent(userId, 'rmt-buy', { saleId, listingId: listing.id, price: split.price });
      return sendJson(res, 200, { ok: true, saleId, status: 'aguardando_pagamento', price: split.price, fee: split.fee, sellerAmount: split.seller });
    }
    // Painel do dono: repasses pendentes + últimos repassados.
    // Só o dono (RMT_OWNER_USER_ID no Render) vê — e só ele marca os passos.
    if (url.pathname === '/api/rmt/payouts' && req.method === 'GET') {
      const userId = await authedUserId(req);
      if (!userId) return sendJson(res, 401, { error: 'sem sessão' });
      if (!rmtPix.isOwner(userId)) return sendJson(res, 403, { error: 'só o dono do jogo vê os repasses — falta configurar RMT_OWNER_USER_ID no Render' });
      return sendJson(res, 200, await db.listPayouts());
    }
    const saleAction = url.pathname.match(/^\/api\/rmt\/sale\/([^/]+)\/(mark-paid|mark-delivered|queue-payout|mark-payout)$/);
    if (saleAction && req.method === 'POST') {
      const userId = await authedUserId(req);
      if (!userId) return sendJson(res, 401, { error: 'sem sessão' });
      if (!rmtPix.isOwner(userId)) return sendJson(res, 403, { error: 'só o dono do jogo marca os passos da venda' });
      const sale = await db.getSale(saleAction[1]);
      if (!sale) return sendJson(res, 404, { error: 'venda não encontrada' });
      const next = { 'mark-paid': 'pago', 'mark-delivered': 'entregue', 'queue-payout': 'repasse_pendente', 'mark-payout': 'repassado' }[saleAction[2]];
      if (!rmtPix.canTransition(sale.status, next)) return sendJson(res, 400, { error: `não dá para ir de "${sale.status}" para "${next}"`, status: sale.status });
      const body = await readBody(req);
      await db.updateSaleStatus(sale.id, next, { payoutNote: body.payoutNote });
      await db.logEvent(userId, 'rmt-sale-' + next, { saleId: sale.id });
      return sendJson(res, 200, { ok: true, saleId: sale.id, status: next });
    }
    // --- jogo estático ---
    if (req.method === 'GET') return serveGame(req, res);
    return sendJson(res, 404, { error: 'rota não encontrada' });
  } catch (e) {
    console.error(e);
    return sendJson(res, 500, { error: e.message });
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
