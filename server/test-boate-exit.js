// test-boate-exit.js — saída da Boate (pedido do Lucas, 2026-12-07):
// 1) Aos 12 min o jogo TRAVA e a PRIMEIRA coisa é a janela do RECRUTA
//    (a mesma da saída) — a pergunta de entrar de novo só aparece
//    DEPOIS que ela fecha. Nenhuma outra Boate começa sozinha, nenhum
//    ticket é gasto sem confirmação, e dá pra trocar de lutador na
//    EQUIPE antes de entrar de novo (botão "Trocar de lutador antes"
//    + clique no cronômetro pra pergunta voltar).
// 2) Ao sair vitorioso, SEMPRE aparece uma janela de resultado: recruta
//    (aceitar/recusar) ou "ninguém quis entrar" — nunca some só no log.
// 3) Ticket da Boate: 1 em 1.200 por saque (1 em 600 com Luvas).
// O sorteio do recruta acontece no servidor (BTI.exitBoate), inclusive
// com a aba oculta/minimizada, e a morte após os 12 min usa o mesmo
// caminho (antes sorteava no cliente e sumia no log).
//
// Carrega o jogo INTEIRO (game/index.html) num DOM mínimo em Node, com
// os botões clicáveis (o stub registra os listeners). Rodar:
//   node test-boate-exit.js
// Uso: node test-boate-exit.js [caminho-do-index.html]
'use strict';
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

const GAME_PATH = process.argv[2] || '../game/index.html';
const flush = () => new Promise((r) => setImmediate(r));

function makeClassList() {
  const set = new Set();
  return {
    add(c) { set.add(c); },
    remove(c) { set.delete(c); },
    toggle(c, force) {
      if (force === undefined) { if (set.has(c)) set.delete(c); else set.add(c); }
      else if (force) set.add(c); else set.delete(c);
    },
    contains(c) { return set.has(c); },
  };
}
function makeCtx() {
  return new Proxy({}, {
    get(t, p) {
      if (p === 'createLinearGradient') return () => ({ addColorStop() {} });
      if (p === 'measureText') return () => ({ width: 0 });
      if (typeof p === 'string') return (...args) => undefined;
      return undefined;
    },
    set(t, p, v) { t[p] = v; return true; },
  });
}
function makeEl(id) {
  const el = {
    id: id || '',
    tagName: 'DIV',
    classList: makeClassList(),
    style: {},
    dataset: {},
    children: [],
    listeners: {},
    get firstElementChild() { return el.children[0] || null; },
    get firstChild() { return el.children[0] || null; },
    textContent: '',
    innerHTML: '',
    value: '',
    width: 960,
    height: 600,
    open: false,
    complete: false,
    naturalWidth: 0,
    className: '',
    disabled: false,
    appendChild(c) { el.children.push(c); return c; },
    removeChild(c) { const i = el.children.indexOf(c); if (i >= 0) el.children.splice(i, 1); },
    remove() {},
    addEventListener(type, fn) { (el.listeners[type] = el.listeners[type] || []).push(fn); },
    removeEventListener(type, fn) {
      if (!el.listeners[type]) return;
      el.listeners[type] = el.listeners[type].filter((f) => f !== fn);
    },
    setAttribute() {},
    getAttribute() { return null; },
    removeAttribute() {},
    querySelector() { return makeEl('q'); },
    querySelectorAll() { return []; },
    getContext() { return makeCtx(); },
    getBoundingClientRect() { return { width: 0, height: 0 }; },
    showModal() { el.open = true; },
    close() { el.open = false; },
    click() { (el.listeners.click || []).forEach((fn) => fn({ preventDefault() {} })); },
    focus() {},
  };
  return el;
}

function loadGame(path) {
  const html = fs.readFileSync(path, 'utf-8');
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert(m, 'script inline não encontrado em ' + path);
  const rafQueue = [];
  let fakeNow = 100000;
  const els = {};
  const documentStub = {
    hidden: false,
    body: makeEl('body'),
    documentElement: makeEl('html'),
    getElementById(id) {
      if (!els[id]) els[id] = makeEl(id);
      return els[id];
    },
    createElement(tag) {
      const el = makeEl('el');
      el.tagName = (tag || 'div').toUpperCase();
      return el;
    },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    addEventListener() {},
  };
  const sandbox = {
    console,
    setInterval: () => 0,
    setTimeout: () => 0,
    clearTimeout: () => {},
    clearInterval: () => {},
    performance: { now: () => fakeNow },
    requestAnimationFrame(cb) { rafQueue.push(cb); return rafQueue.length; },
    document: documentStub,
    navigator: {},
    location: { href: 'http://localhost/', search: '' },
    localStorage: {
      _d: {},
      getItem(k) { return this._d[k] == null ? null : this._d[k]; },
      setItem(k, v) { this._d[k] = String(v); },
      removeItem(k) { delete this._d[k]; },
    },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    getComputedStyle: () => ({}),
    Image: class { constructor() { this.complete = false; this.naturalWidth = 0; } },
    Audio: class { play() { return Promise.resolve(); } pause() {} },
    Blob: class {},
    URL: { createObjectURL: () => '' },
    fetch: async () => ({ ok: false, json: async () => ({}) }),
    Math, JSON, Date, Promise, Set, Map, Array, Object, Number, String, Boolean, RegExp, Error,
  };
  sandbox.window = sandbox;
  sandbox.window.addEventListener = () => {};
  sandbox.window.scrollTo = () => {};
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(m[1], sandbox, { filename: 'game-inline.js' });
  // Overlays começam escondidos no HTML (class="hidden"); o stub não lê
  // classes do HTML, então marca aqui.
  documentStub.getElementById('caravanaFlash').classList.add('hidden');
  documentStub.getElementById('awayFlash').classList.add('hidden');
  return {
    ctx: sandbox,
    els,
    rafQueue,
    advance(ms) { fakeNow += ms; },
    runFrames(n, stepMs) {
      for (let i = 0; i < n; i++) {
        fakeNow += stepMs;
        const cb = rafQueue.pop();
        assert(cb, 'loop não reagendou requestAnimationFrame');
        cb(fakeNow);
      }
    },
    click(id) {
      const el = documentStub.getElementById(id);
      assert(el.listeners.click && el.listeners.click.length, 'botão ' + id + ' sem listener de clique');
      el.click();
    },
  };
}

function setupFighter(g, level) {
  const { ctx } = g;
  const fighter = ctx.FIGHTERS.find((f) => f.id === 'lucas');
  assert(fighter, 'fundador Lucas não encontrado');
  ctx.S.name = 'Teste';
  ctx.S.fighter = fighter;
  ctx.S.starterId = 'lucas';
  ctx.S.level = level;
  ctx.S.xp = 0;
  ctx.S.hp = null;
  ctx.S.gold = 0;
  ctx.S.kills = 0;
  ctx.S.vip = false;
  ctx.S.autoLoot = false;
  ctx.S.map = ctx.MAPS.find((mm) => mm.id === 'bares-itaquera');
  assert(ctx.S.map, 'mapa bares-itaquera não encontrado');
  ctx.startGame();
  assert(ctx.gameSessionActive, 'sessão de jogo deveria estar ativa após startGame');
}

// BTI de mentira: o servidor rola o recruta e consome o ticket.
function mockBTI(ctx, opts) {
  opts = opts || {};
  let exitCalls = 0;
  let enterCalls = 0;
  ctx.BTI = {
    exitBoate: () => {
      exitCalls++;
      return Promise.resolve(opts.exitRes !== undefined ? opts.exitRes : { recruit: null });
    },
    enterBoate: () => {
      enterCalls++;
      ctx.S.tickets = Math.max(0, (ctx.S.tickets || 0) - 1);
      return Promise.resolve({ ok: true, tickets: ctx.S.tickets });
    },
    acceptRecruit: () => {
      const r = opts.recruit || { id: 'daniel', name: 'Daniel', rarity: 'comum', rolledStats: { hp: 40, atk: 40, def: 40 }, baseStats: { hp: 40, atk: 40, def: 40 } };
      if (!ctx.S.recruits) ctx.S.recruits = [];
      if (!ctx.S.recruits.some((x) => x.id === r.id)) ctx.S.recruits.push({ id: r.id, name: r.name, level: 10 });
      return Promise.resolve({ ok: true, recruit: r });
    },
    declineRecruit: () => Promise.resolve({ ok: true }),
    saveNow: () => Promise.resolve(true),
  };
  return {
    get exitCalls() { return exitCalls; },
    get enterCalls() { return enterCalls; },
  };
}

function enterBoate(g, tickets) {
  const { ctx } = g;
  ctx.S.tickets = tickets;
  // como no enterBoateNow de verdade: guarda o mapa de farm de onde veio
  ctx.boatePrevMapId = ctx.S.map.id;
  ctx.S.map = ctx.BOATE_MAP;
  ctx.boateStartSession();
  ctx.startGame();
  assert(ctx.inBoate(), 'deveria estar na Boate');
  assert(ctx.boateEnteredAt, 'sessão da Boate deveria estar ativa');
}

// Deixa o cronômetro da Boate nos 12 min e roda o loop: o jogo trava e
// a janela do RECRUTA aparece primeiro — a pergunta de entrar de novo
// NÃO pode aparecer antes dela fechar.
async function completeStay(g) {
  const { ctx, els } = g;
  ctx.boateAccumMs = ctx.BOATE_STAY_MS;
  g.runFrames(10, 16.7);
  await flush(); await flush();
  assert(ctx.boateEndFrozen, 'aos 12 min o jogo deveria TRAVAR (boateEndFrozen)');
  assert(!ctx.farmSessionActive(), 'com o jogo travado, o farm não pode continuar');
  assert(!els.boateDoneDialog.open, 'a pergunta de entrar de novo NÃO pode aparecer antes da janela do recruta');
  assert(els.boateNoRecruitDialog.open || !els.caravanaFlash.classList.contains('hidden'),
    'a janela do recruta deveria ter aberto primeiro aos 12 min');
}

// Depois de confirmar "entrar de novo" no fim dos 12 min, o jogador
// NÃO teleporta: anda devagar até o meio da pista e só então a nova
// Boate começa (item 10). Roda os quadros do loop até a caminhada
// terminar (no máximo 400 quadros — do tapete ao meio são ~282).
async function driveReenterWalk(g) {
  const { ctx } = g;
  for (let i = 0; i < 400 && ctx.boateEndWalk; i++) g.runFrames(1, 16.7);
  await flush(); await flush();
}

async function main() {
  // --- Teste 1: aos 12 min TRAVA o jogo, recruta primeiro, e NADA recomeça sozinho ---
  {
    const g = loadGame(GAME_PATH);
    const { ctx, els } = g;
    setupFighter(g, 40);
    mockBTI(ctx, { exitRes: { recruit: null } });
    enterBoate(g, 7);
    const enteredAt = ctx.boateEnteredAt;
    const kills0 = ctx.S.kills;
    await completeStay(g);
    assert.strictEqual(ctx.S.tickets, 7, 'nenhum ticket pode ser gasto antes de escolher');
    // mais 10s de jogo travado: nenhum abate, nenhuma sessão nova
    g.runFrames(600, 16.7);
    assert.strictEqual(ctx.S.kills, kills0, 'com o jogo travado, nenhum abate pode acontecer');
    assert.strictEqual(ctx.boateEnteredAt, enteredAt, 'uma Boate nova COMEÇOU SOZINHA sem perguntar');
    assert.strictEqual(ctx.S.tickets, 7, 'ticket sumiu sem confirmação');
    assert(els.boateNoRecruitDialog.open, 'a janela do recruta deveria continuar aberta');
    // fecha o resultado: SÓ AGORA aparece a pergunta de entrar de novo
    g.click('boateNoRecruitOkBtn');
    assert(els.boateDoneDialog.open, 'a pergunta só deveria aparecer depois da janela do recruta fechar');
    assert(ctx.boateEndFrozen, 'o jogo continua travado até escolher entrar de novo ou sair');
    console.log('  12 min: jogo trava, recruta primeiro, depois a pergunta, 7 tickets intactos: OK');
  }

  // --- Teste 2: sem recruta, fecha o resultado, pergunta aparece, "Sair" volta pro farm ---
  {
    const g = loadGame(GAME_PATH);
    const { ctx, els } = g;
    setupFighter(g, 40);
    const bti = mockBTI(ctx, { exitRes: { recruit: null } });
    enterBoate(g, 7);
    await completeStay(g);
    assert(els.boateNoRecruitDialog.open, 'janela "ninguém quis entrar" deveria ter aberto primeiro');
    assert(/ninguém/i.test(els.boateNoRecruitText.innerHTML), 'a janela deveria dizer que ninguém quis entrar, e não só logar');
    assert(els.caravanaFlash.classList.contains('hidden'), 'janela da máfia não deveria abrir sem recruta');
    g.click('boateNoRecruitOkBtn');
    assert(!els.boateNoRecruitDialog.open, 'janela deveria fechar no Entendi');
    assert(els.boateDoneDialog.open, 'a pergunta deveria aparecer depois do resultado fechar');
    g.click('boateDoneLeaveBtn');
    await flush(); await flush();
    assert.strictEqual(bti.exitCalls, 1, 'o sorteio da saída deveria rolar 1 vez no servidor');
    assert.strictEqual(ctx.S.tickets, 7, 'sair não gasta ticket');
    assert(!ctx.inBoate(), 'deveria ter saído da Boate');
    assert.strictEqual(ctx.S.map.id, 'bares-itaquera', 'deveria voltar pro mapa de farm anterior');
    assert.strictEqual(bti.enterCalls, 0, 'não pediu pra entrar de novo');
    assert(!ctx.boateEndFrozen, 'ao sair, o jogo destrava e o farm volta');
    console.log('  sair sem recruta: resultado, pergunta, sair, farm destravado: OK');
  }

  // --- Teste 3: "Entrar de novo" com recruta: janela da máfia, aceita, aí sim entra outra ---
  {
    const g = loadGame(GAME_PATH);
    const { ctx, els } = g;
    setupFighter(g, 40);
    const bti = mockBTI(ctx, {
      exitRes: { recruit: { id: 'daniel', name: 'Daniel', rarity: 'comum' } },
      recruit: { id: 'daniel', name: 'Daniel', rarity: 'comum', rolledStats: { hp: 40, atk: 40, def: 40 }, baseStats: { hp: 40, atk: 40, def: 40 } },
    });
    enterBoate(g, 7);
    const enteredAt0 = ctx.boateEnteredAt;
    await completeStay(g);
    assert.strictEqual(bti.exitCalls, 1, 'o sorteio da saída deveria rolar 1 vez');
    assert(!els.caravanaFlash.classList.contains('hidden'), 'janela da máfia deveria abrir com o recruta');
    assert(!els.boateDoneDialog.open, 'a pergunta não pode aparecer antes da janela do recruta fechar');
    assert.strictEqual(bti.enterCalls, 0, 'a nova Boate NÃO pode começar antes da janela do recruta fechar');
    assert.strictEqual(ctx.S.tickets, 7, 'ticket não pode ser gasto antes da decisão do recruta');
    g.click('caravanaAcceptBtn');
    await flush(); await flush();
    assert(ctx.S.recruits.some((r) => r.id === 'daniel'), 'Daniel deveria ter entrado pra equipe');
    assert(els.caravanaFlash.classList.contains('hidden'), 'janela da máfia deveria fechar ao aceitar');
    assert(els.boateDoneDialog.open, 'a pergunta deveria aparecer depois de aceitar o recruta');
    assert(ctx.boateEndFrozen, 'o jogo continua travado até decidir entrar de novo ou sair');
    g.click('boateDoneReenterBtn');
    await driveReenterWalk(g);
    assert.strictEqual(bti.enterCalls, 1, 'a nova Boate deveria começar depois de confirmar entrar de novo');
    assert.strictEqual(ctx.S.tickets, 6, 'entrar de novo usa 1 ticket (7 -> 6)');
    assert(ctx.inBoate(), 'deveria estar na Boate nova');
    assert(ctx.boateEnteredAt && ctx.boateEnteredAt !== enteredAt0, 'sessão nova da Boate deveria ter começado');
    assert(ctx.boateAccumMs < ctx.BOATE_STAY_MS, 'cronômetro da Boate nova deveria começar do zero');
    assert(!ctx.boateEndFrozen, 'na Boate nova o jogo destrava');
    console.log('  entrar de novo com recruta: janela, aceita, pergunta, aí sim gasta 1 ticket e entra: OK');
  }

  // --- Teste 4: sair pela janela de Mapas (caminho antigo) também mostra a janela ---
  {
    const g = loadGame(GAME_PATH);
    const { ctx, els } = g;
    setupFighter(g, 40);
    mockBTI(ctx, { exitRes: { recruit: null } });
    enterBoate(g, 7);
    ctx.boateAccumMs = ctx.BOATE_STAY_MS;
    ctx.onLeaveBoate();
    await flush(); await flush();
    assert(els.boateNoRecruitDialog.open, 'sair pelos Mapas sem recruta também deveria mostrar a janela');
    console.log('  saída pelos Mapas sem recruta: janela aparece: OK');
  }

  // --- Teste 5: startGame com mapa da Boate e SEM sessão não recomeça sozinho ---
  {
    const g = loadGame(GAME_PATH);
    const { ctx, els } = g;
    setupFighter(g, 40);
    ctx.S.tickets = 7;
    ctx.S.map = ctx.BOATE_MAP;
    ctx.startGame();
    assert.strictEqual(ctx.boateEnteredAt, 0, 'startGame NÃO pode abrir sessão na Boate sozinho');
    assert.strictEqual(ctx.S.tickets, 7, 'nenhum ticket gasto');
    assert(!els.boateScreen.classList.contains('hidden'), 'jogador deveria ir pra tela da Boate pra decidir, e não pra pista');
    assert(els.gameScreen.classList.contains('hidden'), 'tela do jogo não deveria abrir sem sessão na Boate');
    console.log('  startGame sem sessão na Boate: volta pra tela da Boate, sem gastar nada: OK');
  }

  // --- Teste 6: morrer após os 12 min usa o servidor e mostra a janela ---
  {
    const g = loadGame(GAME_PATH);
    const { ctx, els } = g;
    setupFighter(g, 40);
    const bti = mockBTI(ctx, { exitRes: { recruit: null } });
    enterBoate(g, 7);
    ctx.boateAccumMs = ctx.BOATE_STAY_MS;
    ctx.sendToPosto();
    await flush(); await flush();
    assert.strictEqual(bti.exitCalls, 1, 'a morte após os 12 min deveria resolver a saída no servidor');
    assert(els.boateNoRecruitDialog.open, 'a morte após os 12 min também deveria mostrar a janela de resultado');
    console.log('  morte após os 12 min: sorteio no servidor + janela: OK');
  }

  // --- Teste 7: a saída vitoriosa só resolve 1 vez (sem sorteio duplo) ---
  {
    const g = loadGame(GAME_PATH);
    const { ctx } = g;
    setupFighter(g, 40);
    const bti = mockBTI(ctx, { exitRes: { recruit: null } });
    enterBoate(g, 7);
    ctx.boateAccumMs = ctx.BOATE_STAY_MS;
    ctx.onLeaveBoate();
    ctx.onLeaveBoate();
    await flush(); await flush();
    assert.strictEqual(bti.exitCalls, 1, 'onLeaveBoate duas vezes não pode sortear duas vezes');
    console.log('  saída vitoriosa resolve 1 vez só: OK');
  }

  // --- Teste 8: "Trocar de lutador antes" — troca na EQUIPE com o jogo travado, cronômetro reabre a pergunta, entra com o novo boneco ---
  {
    const g = loadGame(GAME_PATH);
    const { ctx, els } = g;
    setupFighter(g, 40);
    const bti = mockBTI(ctx, { exitRes: { recruit: null } });
    // Daniel já está na equipe (como se tivesse entrado numa Boate anterior)
    ctx.S.recruits.push({ id: 'daniel', name: 'Daniel', level: 10, stats: { hp: 40, atk: 40, def: 40 } });
    ctx.S.charState['daniel'] = { level: 10, xp: 0, hp: null };
    enterBoate(g, 7);
    await completeStay(g);
    g.click('boateNoRecruitOkBtn');
    assert(els.boateDoneDialog.open, 'a pergunta deveria aparecer depois do resultado');
    g.click('boateDoneSwapBtn');
    assert(!els.boateDoneDialog.open, 'a pergunta fecha pra trocar de lutador');
    assert(ctx.boateEndFrozen, 'o jogo continua travado enquanto troca de lutador');
    assert(ctx.inBoate(), 'ainda está na Boate enquanto troca');
    ctx.switchFieldMember('daniel');
    assert.strictEqual(ctx.S.fighter.id, 'daniel', 'Daniel deveria entrar em campo mesmo dentro da Boate travada no fim');
    g.click('boateTimer');
    assert(els.boateDoneDialog.open, 'clicar no cronômetro deveria reabrir a pergunta');
    g.click('boateDoneReenterBtn');
    await driveReenterWalk(g);
    assert.strictEqual(bti.enterCalls, 1, 'a nova Boate deveria começar depois de confirmar');
    assert.strictEqual(ctx.S.fighter.id, 'daniel', 'a nova Boate deveria começar com o Daniel, o boneco escolhido');
    assert.strictEqual(ctx.S.tickets, 6, 'entrar de novo usa 1 ticket (7 -> 6)');
    console.log('  trocar de lutador antes: troca na EQUIPE travada, cronômetro reabre, entra com o novo boneco: OK');
  }

  // --- Teste 9: ticket 1 em 1.200 (1 em 600 com Luvas) ---
  {
    const g = loadGame(GAME_PATH);
    const { ctx } = g;
    assert.strictEqual(ctx.TICKET_CHANCE, 1 / 1200, 'TICKET_CHANCE do cliente deveria ser 1/1.200');
    assert.strictEqual(ctx.ticketChanceNow(), 1 / 1200, 'sem Luvas, ticket 1/1.200');
    ctx.S.activeBuffs = [{ id: 'luvas', expiresAt: Date.now() + 3600000 }];
    assert.strictEqual(ctx.ticketChanceNow(), 1 / 600, 'com Luvas, ticket 1/600');
    const rules = require('./gameRules.js');
    assert.strictEqual(rules.TICKET_CHANCE, 1 / 1200, 'TICKET_CHANCE do servidor deveria ser 1/1.200');
    console.log('  ticket 1/1.200 (1/600 com Luvas) no cliente e no servidor: OK');
  }

  console.log('test-boate-exit.js: OK (9 testes)');
}

main().catch((e) => { console.error(e); process.exit(1); });
