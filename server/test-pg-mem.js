// test-pg-mem.js — valida o caminho Postgres de db.js contra o
// emulador pg-mem (sem servidor Postgres real). Roda no `npm test`
// junto com os demais, sem rede.
// O adaptador pg-mem substitui o módulo `pg` no cache do require
// antes de db.js ser carregado.
'use strict';
const assert = require('assert');
const { newDb } = require('pg-mem');

const mem = newDb();
const pgAdapter = mem.adapters.createPg();
require.cache[require.resolve('pg')] = { exports: pgAdapter };
process.env.DATABASE_URL = 'postgres://test:test@localhost:5432/bti_test';

(async () => {
  const db = require('./db');
  assert.strictEqual(db.USE_PG, true);

  const user = await db.createUser({ googleSub: 'google-mem-1', name: 'Teste Mem' });
  assert.ok(user.id.startsWith('u_'));
  assert.strictEqual((await db.findUserByGoogleSub('google-mem-1')).id, user.id);
  assert.strictEqual(await db.findUserByGoogleSub('nao-existe'), null);

  const save = { starterId: 'lucas', level: 5, xp: 100, gold: 777, tickets: 2, vip: false };
  await db.putSave(user.id, save);
  assert.strictEqual((await db.getSave(user.id)).gold, 777);
  await db.putSave(user.id, Object.assign({}, save, { gold: 888 }));
  assert.strictEqual((await db.getSave(user.id)).gold, 888);

  const token = await db.createSession(user.id);
  assert.strictEqual(await db.userIdForToken(token), user.id);
  assert.strictEqual(await db.userIdForToken('invalido'), null);

  await db.logEvent(user.id, 'save', { level: 5, gold: 888 });
  const listingId = await db.createListing(user.id, { kind: 'item', name: 'Soco Inglês', pricePix: 180, payload: { bonus: 15 } });
  const listings = await db.listOpenListings();
  assert.ok(listings.some((l) => l.id === listingId && Number(l.price_pix) === 180));
  console.log('Postgres (pg-mem): usuário/save/sessão/evento/anúncio OK.');
})().catch((e) => { console.error('FALHA (pg-mem):', e); process.exit(1); });
