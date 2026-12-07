// test-pg.js — teste de integração com Postgres real.
// Requer DATABASE_URL apontando para um Postgres vazio de teste.
// NÃO roda no `npm test` (sem banco, ele falharia por falta de rede).
// Uso local:  DATABASE_URL=postgres://user:senha@localhost:5432/bti_test node test-pg.js
// No Render, a DATABASE_URL é a do brasil-trash-idle-db.
'use strict';
const assert = require('assert');

if (!process.env.DATABASE_URL) {
  console.log('Sem DATABASE_URL: teste do Postgres pulado (rode com um Postgres de teste).');
  process.exit(0);
}

(async () => {
  const db = require('./db');
  assert.strictEqual(db.USE_PG, true, 'DATABASE_URL presente deve ligar o caminho Postgres');

  const user = await db.createUser({ googleSub: 'google-test-123', name: 'Teste PG' });
  assert.ok(user.id.startsWith('u_'));
  assert.strictEqual((await db.findUserByGoogleSub('google-test-123')).id, user.id);
  assert.strictEqual((await db.findUserById(user.id)).name, 'Teste PG');
  assert.strictEqual(await db.findUserByGoogleSub('nao-existe'), null);

  const save = { starterId: 'lucas', level: 5, xp: 100, gold: 777, tickets: 2, vip: false, name: 'Teste PG' };
  await db.putSave(user.id, save);
  const back = await db.getSave(user.id);
  assert.strictEqual(back.gold, 777);
  assert.strictEqual(back.level, 5);
  // Segundo putSave atualiza (ON CONFLICT), não duplica.
  await db.putSave(user.id, Object.assign({}, save, { gold: 888 }));
  assert.strictEqual((await db.getSave(user.id)).gold, 888);

  const token = await db.createSession(user.id);
  assert.strictEqual(await db.userIdForToken(token), user.id);
  assert.strictEqual(await db.userIdForToken('token-invalido'), null);

  await db.logEvent(user.id, 'save', { level: 5, gold: 888 });
  const listingId = await db.createListing(user.id, { kind: 'item', name: 'Soco Inglês', pricePix: 180, payload: { bonus: 15 } });
  assert.ok(listingId.startsWith('l_'));
  const listings = await db.listOpenListings();
  assert.ok(listings.some((l) => l.id === listingId && Number(l.price_pix) === 180), 'anúncio aparece na lista aberta');

  // Tabelas existem nas duas chamadas (init idempotente).
  assert.strictEqual((await db.getSave(user.id)).gold, 888);
  console.log('Postgres: usuário/save/sessão/evento/anúncio OK (DATABASE_URL).');
  process.exit(0);
})().catch((e) => { console.error('FALHA (Postgres):', e); process.exit(1); });
