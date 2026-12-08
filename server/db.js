// db.js — persistência do save por conta.
//
// Produção (Render): Postgres, via DATABASE_URL. O banco
// brasil-trash-idle-db já existe no Render; o Render injeta a
// DATABASE_URL no serviço (ou pode ser adicionada em Environment).
// Postgres exige SSL; o pool usa ssl com rejectUnauthorized:false,
// que é o padrão aceito pelo Render.
// Dev/local: SQLite (node:sqlite, sem dependências externas além do
// driver `pg`, usado só quando DATABASE_URL existe). SQLite em disco
// efêmero de hospedagem gratuita NÃO guarda o save entre deploys /
// restarts — por isso o banco final é Postgres.
//
// Interface: todas as funções são async (mesmo no caminho SQLite),
// para o servidor usar `await` igual nos dois bancos. As tabelas
// são criadas na primeira chamada (init preguiçoso, uma única vez).
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const USE_PG = Boolean(process.env.DATABASE_URL);
const DB_PATH = USE_PG
  ? 'postgres (DATABASE_URL)' // nunca registrar o valor da URL (é segredo)
  : (process.env.DB_PATH || path.join(__dirname, 'brasil-trash-idle.db'));

let sqliteDb = null;
let pgPool = null;
let initPromise = null;

const SQLITE_DDL = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  google_sub TEXT UNIQUE,
  name TEXT NOT NULL,
  email TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS saves (
  user_id TEXT PRIMARY KEY REFERENCES users(id),
  save_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  type TEXT NOT NULL,
  detail_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS listings (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  price_pix REAL NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}',
  seller_pix_key TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',
  created_at INTEGER NOT NULL
);
-- Vendas do RMT via Pix com escrow (o jogo no meio). Uma linha por
-- venda: do pagamento à entrega e ao repasse manual ao vendedor.
-- status: aguardando_pagamento | pago | entregue | repasse_pendente |
-- repassado | cancelado. fee_amount + seller_amount em reais (a taxa
-- padrão é 10%: vendedor recebe 90% do preço).
CREATE TABLE IF NOT EXISTS rmt_sales (
  id TEXT PRIMARY KEY,
  listing_id TEXT NOT NULL,
  seller_id TEXT NOT NULL,
  buyer_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  price_pix REAL NOT NULL,
  fee_percent REAL NOT NULL,
  fee_amount REAL NOT NULL,
  seller_amount REAL NOT NULL,
  seller_pix_key TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'aguardando_pagamento',
  created_at INTEGER NOT NULL,
  paid_at INTEGER,
  delivered_at INTEGER,
  payout_at INTEGER,
  payout_note TEXT NOT NULL DEFAULT '',
  paid_amount REAL,
  payment_ref TEXT NOT NULL DEFAULT '',
  payout_amount REAL,
  payout_ref TEXT NOT NULL DEFAULT ''
);
`;

// No Postgres os carimbos de tempo são milissegundos desde a época
// (Date.now()): INTEGER de 32 bits estoura, por isso BIGINT aqui.
// price_pix vira DOUBLE PRECISION; events.id vira SERIAL.
const PG_DDL = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  google_sub TEXT UNIQUE,
  name TEXT NOT NULL,
  email TEXT,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS saves (
  user_id TEXT PRIMARY KEY REFERENCES users(id),
  save_json TEXT NOT NULL,
  updated_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  created_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS events (
  id SERIAL PRIMARY KEY,
  user_id TEXT NOT NULL,
  type TEXT NOT NULL,
  detail_json TEXT NOT NULL DEFAULT '{}',
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS listings (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  price_pix DOUBLE PRECISION NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}',
  seller_pix_key TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS rmt_sales (
  id TEXT PRIMARY KEY,
  listing_id TEXT NOT NULL,
  seller_id TEXT NOT NULL,
  buyer_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  price_pix DOUBLE PRECISION NOT NULL,
  fee_percent DOUBLE PRECISION NOT NULL,
  fee_amount DOUBLE PRECISION NOT NULL,
  seller_amount DOUBLE PRECISION NOT NULL,
  seller_pix_key TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'aguardando_pagamento',
  created_at BIGINT NOT NULL,
  paid_at BIGINT,
  delivered_at BIGINT,
  payout_at BIGINT,
  payout_note TEXT NOT NULL DEFAULT '',
  paid_amount DOUBLE PRECISION,
  payment_ref TEXT NOT NULL DEFAULT '',
  payout_amount DOUBLE PRECISION,
  payout_ref TEXT NOT NULL DEFAULT ''
);
`;

function initDb() {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    if (USE_PG) {
      const { Pool } = require('pg');
      pgPool = new Pool({
        connectionString: process.env.DATABASE_URL,
        ssl: { rejectUnauthorized: false },
        max: 5,
      });
      pgPool.on('error', (err) => console.error('[db] erro no pool do Postgres:', err.message));
      await pgPool.query(PG_DDL);
      // Migração leve p/ bancos já criados antes da coluna existir.
      await pgPool.query('ALTER TABLE listings ADD COLUMN IF NOT EXISTS seller_pix_key TEXT NOT NULL DEFAULT \'\'');
      // Anti-golpe RMT: evidência do pagamento/repasse na venda.
      await pgPool.query('ALTER TABLE rmt_sales ADD COLUMN IF NOT EXISTS paid_amount DOUBLE PRECISION');
      await pgPool.query('ALTER TABLE rmt_sales ADD COLUMN IF NOT EXISTS payment_ref TEXT NOT NULL DEFAULT \'\'');
      await pgPool.query('ALTER TABLE rmt_sales ADD COLUMN IF NOT EXISTS payout_amount DOUBLE PRECISION');
      await pgPool.query('ALTER TABLE rmt_sales ADD COLUMN IF NOT EXISTS payout_ref TEXT NOT NULL DEFAULT \'\'');
      // E-mail do login Google (painel do dono p/ conceder VIP): bancos
      // criados antes desta coluna não a têm — Higor e Larissa já
      // logaram sem e-mail salvo; no próximo login o e-mail é preenchido.
      await pgPool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS email TEXT');
    } else {
      const { DatabaseSync } = require('node:sqlite');
      sqliteDb = new DatabaseSync(DB_PATH);
      sqliteDb.exec(SQLITE_DDL);
      // SQLite não tem ADD COLUMN IF NOT EXISTS: tenta e ignora o erro
      // de coluna duplicada em bancos já migrados.
      try { sqliteDb.exec('ALTER TABLE listings ADD COLUMN seller_pix_key TEXT NOT NULL DEFAULT \'\''); } catch { /* já existe */ }
      // Anti-golpe RMT: evidência do pagamento/repasse na venda.
      for (const col of [
        'ALTER TABLE rmt_sales ADD COLUMN paid_amount REAL',
        'ALTER TABLE rmt_sales ADD COLUMN payment_ref TEXT NOT NULL DEFAULT \'\'',
        'ALTER TABLE rmt_sales ADD COLUMN payout_amount REAL',
        'ALTER TABLE rmt_sales ADD COLUMN payout_ref TEXT NOT NULL DEFAULT \'\'',
      ]) { try { sqliteDb.exec(col); } catch { /* já existe */ } }
      try { sqliteDb.exec('ALTER TABLE users ADD COLUMN email TEXT'); } catch { /* já existe */ }
    }
  })();
  // M18: falha na inicialização NÃO fica cacheada — limpa a promise (e
  // os handles) para a próxima chamada tentar de novo (ex.: Postgres
  // acordando). Sem isso, um erro transitório deixava o servidor sem
  // banco até reiniciar o processo.
  initPromise = initPromise.catch((e) => {
    initPromise = null;
    pgPool = null;
    sqliteDb = null;
    throw e;
  });
  return initPromise;
}

// --- Camada Postgres ---
async function pgQuery(sql, params) {
  const res = await pgPool.query(sql, params);
  return res.rows;
}

async function createUser({ googleSub = null, name, email = null }) {
  await initDb();
  const id = 'u_' + crypto.randomUUID();
  const now = Date.now();
  const cleanEmail = (typeof email === 'string' && email.includes('@')) ? email.slice(0, 120) : null;
  if (USE_PG) {
    const rows = await pgQuery(
      'INSERT INTO users (id, google_sub, name, email, created_at) VALUES ($1, $2, $3, $4, $5) RETURNING *',
      [id, googleSub, name, cleanEmail, now]);
    return rows[0];
  }
  sqliteDb.prepare('INSERT INTO users (id, google_sub, name, email, created_at) VALUES (?, ?, ?, ?, ?)').run(id, googleSub, name, cleanEmail, now);
  return { id, google_sub: googleSub, name, email: cleanEmail };
}
// Preenche o e-mail de quem já tinha conta antes da coluna existir
// (ex.: Higor e Larissa logaram sem e-mail salvo): só preenche quando
// está vazio, nunca sobrescreve um e-mail já guardado.
async function updateUserEmail(id, email) {
  if (!id || typeof email !== 'string' || !email.includes('@')) return false;
  await initDb();
  const clean = email.slice(0, 120);
  if (USE_PG) {
    const rows = await pgQuery('UPDATE users SET email = $1 WHERE id = $2 AND (email IS NULL OR email = \'\') RETURNING *', [clean, id]);
    return rows.length > 0;
  }
  const r = sqliteDb.prepare('UPDATE users SET email = ? WHERE id = ? AND (email IS NULL OR email = \'\')').run(clean, id);
  return r.changes > 0;
}
// Lista de jogadores p/ o painel do dono (conceder VIP): nome + e-mail.
// Nunca devolve google_sub nem token — só o id interno (o grant usa ele).
async function listUsers() {
  await initDb();
  if (USE_PG) {
    return pgQuery('SELECT id, name, email, created_at FROM users ORDER BY created_at ASC LIMIT 200', []);
  }
  return sqliteDb.prepare('SELECT id, name, email, created_at FROM users ORDER BY created_at ASC LIMIT 200').all();
}
async function findUserByGoogleSub(sub) {
  await initDb();
  if (USE_PG) {
    const rows = await pgQuery('SELECT * FROM users WHERE google_sub = $1', [sub]);
    return rows[0] || null;
  }
  return sqliteDb.prepare('SELECT * FROM users WHERE google_sub = ?').get(sub) || null;
}
async function findUserById(id) {
  await initDb();
  if (USE_PG) {
    const rows = await pgQuery('SELECT * FROM users WHERE id = $1', [id]);
    return rows[0] || null;
  }
  return sqliteDb.prepare('SELECT * FROM users WHERE id = ?').get(id) || null;
}
async function getSave(userId) {
  await initDb();
  if (USE_PG) {
    const rows = await pgQuery('SELECT save_json FROM saves WHERE user_id = $1', [userId]);
    return rows[0] ? JSON.parse(rows[0].save_json) : null;
  }
  const row = sqliteDb.prepare('SELECT save_json FROM saves WHERE user_id = ?').get(userId);
  return row ? JSON.parse(row.save_json) : null;
}
async function putSave(userId, save) {
  await initDb();
  const now = Date.now();
  const json = JSON.stringify(save);
  if (USE_PG) {
    await pgQuery(
      `INSERT INTO saves (user_id, save_json, updated_at) VALUES ($1, $2, $3)
       ON CONFLICT (user_id) DO UPDATE SET save_json = EXCLUDED.save_json, updated_at = EXCLUDED.updated_at`,
      [userId, json, now]);
    return true;
  }
  sqliteDb.prepare(`INSERT INTO saves (user_id, save_json, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET save_json = excluded.save_json, updated_at = excluded.updated_at`)
    .run(userId, json, now);
  return true;
}
async function createSession(userId, ttlMs = 30 * 24 * 3600 * 1000) {
  await initDb();
  const token = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  if (USE_PG) {
    await pgQuery('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES ($1, $2, $3, $4)',
      [token, userId, now, now + ttlMs]);
    return token;
  }
  sqliteDb.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(token, userId, now, now + ttlMs);
  return token;
}
async function userIdForToken(token) {
  if (!token) return null;
  await initDb();
  if (USE_PG) {
    const rows = await pgQuery('SELECT user_id FROM sessions WHERE token = $1 AND expires_at > $2', [token, Date.now()]);
    return rows[0] ? rows[0].user_id : null;
  }
  const row = sqliteDb.prepare('SELECT user_id, expires_at FROM sessions WHERE token = ?').get(token);
  if (!row || row.expires_at < Date.now()) return null;
  return row.user_id;
}
async function logEvent(userId, type, detail = {}) {
  await initDb();
  const json = JSON.stringify(detail);
  if (USE_PG) {
    await pgQuery('INSERT INTO events (user_id, type, detail_json, created_at) VALUES ($1, $2, $3, $4)',
      [userId, type, json, Date.now()]);
    return;
  }
  sqliteDb.prepare('INSERT INTO events (user_id, type, detail_json, created_at) VALUES (?, ?, ?, ?)').run(userId, type, json, Date.now());
}
async function createListing(userId, { kind, name, pricePix, payload, sellerPixKey = '' }) {
  await initDb();
  const id = 'l_' + crypto.randomUUID();
  const now = Date.now();
  const key = String(sellerPixKey || '').slice(0, 100);
  if (USE_PG) {
    await pgQuery(
      'INSERT INTO listings (id, user_id, kind, name, price_pix, payload_json, seller_pix_key, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
      [id, userId, kind, name, pricePix, JSON.stringify(payload || {}), key, now]);
    return id;
  }
  sqliteDb.prepare('INSERT INTO listings (id, user_id, kind, name, price_pix, payload_json, seller_pix_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, userId, kind, name, pricePix, JSON.stringify(payload || {}), key, now);
  return id;
}
async function getListingById(id) {
  await initDb();
  if (USE_PG) {
    const rows = await pgQuery('SELECT * FROM listings WHERE id = $1', [id]);
    return rows[0] || null;
  }
  return sqliteDb.prepare('SELECT * FROM listings WHERE id = ?').get(id) || null;
}
async function setListingStatus(id, status) {
  await initDb();
  if (USE_PG) {
    await pgQuery('UPDATE listings SET status = $1 WHERE id = $2', [status, id]);
    return;
  }
  sqliteDb.prepare('UPDATE listings SET status = ? WHERE id = ?').run(status, id);
}
// --- Vendas do RMT via Pix (escrow) ---
async function createSale({ listingId, sellerId, buyerId, kind, name, pricePix, feePercent, feeAmount, sellerAmount, sellerPixKey = '' }) {
  await initDb();
  const id = 's_' + crypto.randomUUID();
  const now = Date.now();
  if (USE_PG) {
    await pgQuery(
      `INSERT INTO rmt_sales (id, listing_id, seller_id, buyer_id, kind, name, price_pix,
        fee_percent, fee_amount, seller_amount, seller_pix_key, status, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'aguardando_pagamento', $12)`,
      [id, listingId, sellerId, buyerId, kind, name, pricePix, feePercent, feeAmount, sellerAmount, String(sellerPixKey || '').slice(0, 100), now]);
    return id;
  }
  sqliteDb.prepare(
    `INSERT INTO rmt_sales (id, listing_id, seller_id, buyer_id, kind, name, price_pix,
      fee_percent, fee_amount, seller_amount, seller_pix_key, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'aguardando_pagamento', ?)`)
    .run(id, listingId, sellerId, buyerId, kind, name, pricePix, feePercent, feeAmount, sellerAmount, String(sellerPixKey || '').slice(0, 100), now);
  return id;
}
async function getSale(id) {
  await initDb();
  if (USE_PG) {
    const rows = await pgQuery('SELECT * FROM rmt_sales WHERE id = $1', [id]);
    return rows[0] || null;
  }
  return sqliteDb.prepare('SELECT * FROM rmt_sales WHERE id = ?').get(id) || null;
}
// Monta o SET de uma mudança de status da venda, incluindo a
// evidência do pagamento/repasse (valor conferido + referência do
// comprovante) — o que prova que o dono conferiu no app do banco.
function saleStatusSets(status, extra = {}) {
  const sets = ['status = ?'];
  const vals = [status];
  const now = Date.now();
  if (status === 'pago') { sets.push('paid_at = ?'); vals.push(now); }
  if (status === 'entregue') { sets.push('delivered_at = ?'); vals.push(now); }
  if (status === 'repassado') { sets.push('payout_at = ?'); vals.push(now); }
  if (extra.payoutNote !== undefined) { sets.push('payout_note = ?'); vals.push(String(extra.payoutNote).slice(0, 200)); }
  if (extra.paidAmount !== undefined) { sets.push('paid_amount = ?'); vals.push(Number(extra.paidAmount)); }
  if (extra.paymentRef !== undefined) { sets.push('payment_ref = ?'); vals.push(String(extra.paymentRef).trim().slice(0, 100)); }
  if (extra.payoutAmount !== undefined) { sets.push('payout_amount = ?'); vals.push(Number(extra.payoutAmount)); }
  if (extra.payoutRef !== undefined) { sets.push('payout_ref = ?'); vals.push(String(extra.payoutRef).trim().slice(0, 100)); }
  return { sets, vals };
}
async function updateSaleStatus(id, status, extra = {}) {
  await initDb();
  const { sets, vals } = saleStatusSets(status, extra);
  vals.push(id);
  if (USE_PG) {
    const pgSets = sets.map((s, i) => s.replace('?', '$' + (i + 1))).join(', ');
    await pgQuery(`UPDATE rmt_sales SET ${pgSets} WHERE id = $${vals.length}`, vals);
    return;
  }
  sqliteDb.prepare(`UPDATE rmt_sales SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
}
// ANTI-GOLPE: mudança de status CONDICIONAL — só muda se a venda ainda
// estiver no estado esperado. Sem isso, duas marcações concorrentes
// (ex.: dois mark-delivered) passavam no "se" e as duas entregavam.
// Devolve false quando outra ação já mudou a venda (409 no servidor).
async function updateSaleStatusIfFrom(id, from, status, extra = {}) {
  await initDb();
  const { sets, vals } = saleStatusSets(status, extra);
  vals.push(id, from);
  if (USE_PG) {
    const pgSets = sets.map((s, i) => s.replace('?', '$' + (i + 1))).join(', ');
    const res = await pgPool.query(
      `UPDATE rmt_sales SET ${pgSets} WHERE id = $${vals.length - 1} AND status = $${vals.length}`, vals);
    return res.rowCount > 0;
  }
  const r = sqliteDb.prepare(`UPDATE rmt_sales SET ${sets.join(', ')} WHERE id = ? AND status = ?`).run(...vals);
  return r.changes > 0;
}
// ANTI-GOLPE: reserva ATÔMICA do anúncio — open -> reserved só se ainda
// estiver open. Dois compradores chegando juntos: só um vira a reserva;
// o outro recebe false (409). O "se open, então reserva" em duas
// chamadas separadas era a condição de corrida.
async function reserveListing(id) {
  await initDb();
  if (USE_PG) {
    const res = await pgPool.query("UPDATE listings SET status = 'reserved' WHERE id = $1 AND status = 'open'", [id]);
    return res.rowCount > 0;
  }
  const r = sqliteDb.prepare("UPDATE listings SET status = 'reserved' WHERE id = ? AND status = 'open'").run(id);
  return r.changes > 0;
}
// Venda em andamento (não cancelada) de um anúncio — segunda camada
// contra venda duplicada: mesmo com a reserva, nunca pode haver duas.
async function getActiveSaleForListing(listingId) {
  await initDb();
  if (USE_PG) {
    const rows = await pgQuery("SELECT * FROM rmt_sales WHERE listing_id = $1 AND status <> 'cancelado' ORDER BY created_at DESC LIMIT 1", [listingId]);
    return rows[0] || null;
  }
  return sqliteDb.prepare("SELECT * FROM rmt_sales WHERE listing_id = ? AND status <> 'cancelado' ORDER BY created_at DESC LIMIT 1").get(listingId) || null;
}
// Compras aguardando pagamento de um comprador (teto anti-trava).
async function countBuyerActiveSales(buyerId) {
  await initDb();
  if (USE_PG) {
    const rows = await pgQuery("SELECT COUNT(*) AS n FROM rmt_sales WHERE buyer_id = $1 AND status = 'aguardando_pagamento'", [buyerId]);
    return Number(rows[0] && rows[0].n) || 0;
  }
  const row = sqliteDb.prepare("SELECT COUNT(*) AS n FROM rmt_sales WHERE buyer_id = ? AND status = 'aguardando_pagamento'").get(buyerId);
  return Number(row && row.n) || 0;
}
// Painel do dono: repasses pendentes (entregue ou na fila) + últimos repassados.
async function listPayouts() {
  await initDb();
  const q = `SELECT id, listing_id, seller_id, buyer_id, kind, name, price_pix,
    fee_percent, fee_amount, seller_amount, seller_pix_key, status,
    created_at, paid_at, delivered_at, payout_at, payout_note,
    paid_amount, payment_ref, payout_amount, payout_ref
    FROM rmt_sales WHERE status IN ('entregue', 'repasse_pendente')
    ORDER BY created_at ASC LIMIT 100`;
  const qDone = `SELECT id, listing_id, seller_id, buyer_id, kind, name, price_pix,
    fee_percent, fee_amount, seller_amount, seller_pix_key, status,
    created_at, paid_at, delivered_at, payout_at, payout_note,
    paid_amount, payment_ref, payout_amount, payout_ref
    FROM rmt_sales WHERE status = 'repassado'
    ORDER BY payout_at DESC LIMIT 50`;
  if (USE_PG) {
    return { pending: await pgQuery(q, []), done: await pgQuery(qDone, []) };
  }
  return { pending: sqliteDb.prepare(q).all(), done: sqliteDb.prepare(qDone).all() };
}
async function listOpenListings() {
  await initDb();
  if (USE_PG) {
    return pgQuery("SELECT id, user_id, kind, name, price_pix, payload_json, status, created_at FROM listings WHERE status='open' ORDER BY created_at DESC LIMIT 100", []);
  }
  return sqliteDb.prepare("SELECT id, user_id, kind, name, price_pix, payload_json, status, created_at FROM listings WHERE status='open' ORDER BY created_at DESC LIMIT 100").all();
}
// Painel do dono (VENDAS / REPASSES no RMT): TODAS as vendas, em
// qualquer status — inclusive aguardando_pagamento e pago, que o
// listPayouts (só entregue/repasse/repassado) não devolve. Sem isso o
// dono não via a venda para marcar como pago.
async function listSales() {
  await initDb();
  const q = `SELECT id, listing_id, seller_id, buyer_id, kind, name, price_pix,
    fee_percent, fee_amount, seller_amount, seller_pix_key, status,
    created_at, paid_at, delivered_at, payout_at, payout_note,
    paid_amount, payment_ref, payout_amount, payout_ref
    FROM rmt_sales ORDER BY created_at ASC LIMIT 100`;
  if (USE_PG) return pgQuery(q, []);
  return sqliteDb.prepare(q).all();
}
// Anúncios de um vendedor (abertos ou reservados) — para barrar anúncio
// duplicado do mesmo item/personagem (M9).
async function listUserListings(userId) {
  await initDb();
  if (USE_PG) {
    return pgQuery("SELECT id, kind, name, price_pix, payload_json, status, created_at FROM listings WHERE user_id = $1 AND status IN ('open', 'reserved') ORDER BY created_at DESC LIMIT 100", [userId]);
  }
  return sqliteDb.prepare("SELECT id, kind, name, price_pix, payload_json, status, created_at FROM listings WHERE user_id = ? AND status IN ('open', 'reserved') ORDER BY created_at DESC LIMIT 100").all(userId);
}

module.exports = {
  DB_PATH,
  USE_PG,
  initDb,
  createUser, findUserByGoogleSub, findUserById, updateUserEmail, listUsers, getSave, putSave,
  createSession, userIdForToken, logEvent, createListing, listOpenListings, listUserListings,
  getListingById, setListingStatus, reserveListing, getActiveSaleForListing, countBuyerActiveSales,
  createSale, getSale, updateSaleStatus, updateSaleStatusIfFrom, listPayouts, listSales,
};
