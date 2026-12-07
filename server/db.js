// db.js — persistência do save por conta.
// Local/dev: SQLite (node:sqlite, sem dependências). Produção: o
// acesso passa por aqui para trocar por Postgres (DATABASE_URL) —
// SQLite em disco efêmero de hospedagem gratuita NÃO guarda o save
// entre deploys/restarts, por isso o banco final tem que ser Postgres.
'use strict';
const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const path = require('path');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'brasil-trash-idle.db');
const db = new DatabaseSync(DB_PATH);

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  google_sub TEXT UNIQUE,
  name TEXT NOT NULL,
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
  kind TEXT NOT NULL,          -- 'item' | 'member'
  name TEXT NOT NULL,
  price_pix REAL NOT NULL,     -- preço em Pix digitado pelo player
  payload_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'open',  -- open | sold | cancelled
  created_at INTEGER NOT NULL
);
`);

function createUser({ googleSub = null, name }) {
  const id = 'u_' + require('crypto').randomUUID();
  db.prepare('INSERT INTO users (id, google_sub, name, created_at) VALUES (?, ?, ?, ?)')
    .run(id, googleSub, name, Date.now());
  return { id, google_sub: googleSub, name };
}
function findUserByGoogleSub(sub) {
  return db.prepare('SELECT * FROM users WHERE google_sub = ?').get(sub) || null;
}
function findUserById(id) {
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id) || null;
}
function getSave(userId) {
  const row = db.prepare('SELECT save_json FROM saves WHERE user_id = ?').get(userId);
  return row ? JSON.parse(row.save_json) : null;
}
function putSave(userId, save) {
  const now = Date.now();
  db.prepare(`INSERT INTO saves (user_id, save_json, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET save_json = excluded.save_json, updated_at = excluded.updated_at`)
    .run(userId, JSON.stringify(save), now);
  return true;
}
function createSession(userId, ttlMs = 30 * 24 * 3600 * 1000) {
  const token = require('crypto').randomBytes(32).toString('hex');
  const now = Date.now();
  db.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .run(token, userId, now, now + ttlMs);
  return token;
}
function userIdForToken(token) {
  if (!token) return null;
  const row = db.prepare('SELECT user_id, expires_at FROM sessions WHERE token = ?').get(token);
  if (!row || row.expires_at < Date.now()) return null;
  return row.user_id;
}
function logEvent(userId, type, detail = {}) {
  db.prepare('INSERT INTO events (user_id, type, detail_json, created_at) VALUES (?, ?, ?, ?)')
    .run(userId, type, JSON.stringify(detail), Date.now());
}
function createListing(userId, { kind, name, pricePix, payload }) {
  const id = 'l_' + require('crypto').randomUUID();
  db.prepare('INSERT INTO listings (id, user_id, kind, name, price_pix, payload_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, userId, kind, name, pricePix, JSON.stringify(payload || {}), Date.now());
  return id;
}

module.exports = { db, DB_PATH, createUser, findUserByGoogleSub, findUserById, getSave, putSave, createSession, userIdForToken, logEvent, createListing };
