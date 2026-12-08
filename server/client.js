// client.js — injetado PELO SERVIDOR no jogo servido (não altera o
// arquivo original do artefato estático). Faz:
//  1. Remove os botões de teste do DOM (Testar outro lutador, Testar os
//     18 da máfia, Ticket de teste) — no servidor eles não existem.
//  2. Troca o botão Google simulado pelo login real (/api/auth/google).
//  3. Salva/carrega o progresso no servidor (/api/save) em vez de viver
//     só na memória: a cada 30 s, ao esconder a aba e ao fechar a aba.
//  4. HIDRATAÇÃO: ao abrir com sessão válida, restaura nível, ouro,
//     XP, equipe, itens e demais campos de S a partir de /api/save,
//     antes do jogo começar — fechar e voltar volta com o progresso.
//  5. AUTO-ENTRADA: com sessão válida E save com fundador, pula a
//     tela de login e entra direto no jogo (o callback do Google
//     voltava para a tela de login e exigia clicar "Ir pra intro").
//  6. SESSÃO PERSISTENTE: o /api/save é tentado de novo quando a rede
//     falha (o plano gratuito do Render dorme após 15 min parado e a
//     primeira tentativa pode cair no servidor acordando — sem retry o
//     jogo caía na tela de login e o jogador tinha que clicar no Google
//     de novo toda vez). Um 401 é "sem sessão" de verdade e não retenta.
//     Enquanto retenta, mostra "acordando o servidor..." no login.
//  7. ENTRADA NO MAPA SEM FLASH VERDE: na auto-entrada, espera o fundo
//     do mapa e os sprites do lutador/inimigo terminarem de carregar
//     (até 5 s) antes de chamar startGame — antes o mapa abria com o
//     fundo verde de fallback (#14210f) enquanto o .webp carregava.
//  8. AUTORIDADE DO SERVIDOR (window.BTI): drops, tickets, recrutas,
//     entrada na Boate, cura no Posto e RMT rolam no servidor
//     (/api/event/*, /api/rmt/*) — o jogo chama BTI.loot(),
//     BTI.enterBoate(), BTI.exitBoate(), BTI.acceptRecruit(),
//     BTI.declineRecruit(), BTI.postoHeal() e BTI.announce() em vez de
//     rolar no cliente. Ver server/FRONTEND_HOOKS.md com os pontos
//     exatos a trocar no front.
//  9. SAVE COM FILA/RETRY: saveNow() retenta erro de rede e erro HTTP
//     (até 5x, com backoff) e mostra um aviso visível se o save falhar
//     de vez — antes, um save rejeitado sumia em silêncio.
// 10. ERRO DE LOGIN: se o callback do Google falhar, o servidor volta
//     para /?login=erro e o login mostra "o login falhou, tente de novo".
// 11. LOADING DA ENTRADA: enquanto o save carrega e o mapa é preparado,
//     o botão do Google (e os atalhos "Ir pra intro / lutadores") ficam
//     DESABILITADOS e aparece o símbolo de carregamento da máfia — o
//     Lucas de fedora (arte que já existe no jogo) + "Carregando sua
//     máfia...". Num PC lento a tela de login fica visível por alguns
//     segundos e o jogador não pode clicar no Google de novo. Quando
//     termina, entra direto no jogo (com save) ou na escolha do
//     fundador (sem save), como já era.
//     Desde 2026-12-08 os botões já nascem DESABILITADOS no HTML e o
//     bloco de loading já vem no HTML (#entryLoadingStatic): antes, o
//     client.js só travava o botão depois de carregar pela rede, e no
//     reload o botão do Google piscava habilitado — quem clicasse
//     rápido caía na intro simulada em vez de esperar a sessão.
(function () {
  'use strict';
  var hydrating = true; // true até a hidratação terminar: nada salva por cima do save do servidor antes disso
  var hydrated = false;

  function removeTestButtons() {
    document.querySelectorAll('.btn.test, .testbanner').forEach(function (el) { el.remove(); });
  }
  function api(path, opts) {
    return fetch(path, Object.assign({ credentials: 'same-origin' }, opts || {}));
  }
  function num(v, dflt) { var n = Number(v); return Number.isFinite(n) ? n : dflt; }
  function int(v, dflt) { var n = Math.floor(Number(v)); return Number.isFinite(n) ? n : dflt; }
  function bool(v, dflt) { return typeof v === 'boolean' ? v : dflt; }
  function arr(v) { return Array.isArray(v) ? v : []; }
  function obj(v) { return (v && typeof v === 'object' && !Array.isArray(v)) ? v : {}; }

  // m23: o clique no botão Google é interceptado na CAPTURA, no
  // document — antes de chegar ao botão. Com stopImmediatePropagation
  // aqui, o listener original do jogo no mesmo botão (que abriria a
  // intro simulada) nunca roda: a ordem entre os dois não importa mais.
  if (typeof document !== 'undefined' && document && typeof document.addEventListener === 'function') {
    document.addEventListener('click', function (ev) {
      var t = ev.target && ev.target.closest ? ev.target.closest('#googleBtn') : null;
      if (!t) return;
      ev.preventDefault();
      if (ev.stopImmediatePropagation) ev.stopImmediatePropagation();
      ev.stopPropagation();
      // Entrada ainda carregando (item 11): o botão está desabilitado e
      // o clique não pode nem chegar aqui — se chegar (ex.: teclado),
      // ignora em vez de mandar para o Google de novo.
      if (entryLoading) return;
      window.location.href = '/api/auth/google';
    }, true);
  }

  function saveNow() {
    if (hydrating) return Promise.resolve(false); // save do servidor ainda não foi lido: não apagar com o S zerado
    if (typeof window.S === 'undefined' || !window.S || !window.S.fighter) return Promise.resolve(false);
    if (saveInFlight) return saveInFlight; // já tem um save (com retry) em andamento: não empilha outro
    var body;
    try { if (typeof window.saveFieldState === 'function') window.saveFieldState(); } catch (e) { /* segue sem sincronizar charState */ }
    try { body = JSON.stringify({ save: window.S }); } catch (e) { return Promise.resolve(false); }
    var attempt = 0;
    function attemptSave() {
      attempt++;
      return api('/api/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: body,
      }).then(function (r) {
        // M17: erro HTTP também é falha de save (antes só erro de rede
        // caía no catch — 400/401/500 sumiam em silêncio).
        if (!r.ok) throw new Error('save HTTP ' + r.status);
        return r.json().catch(function () { return {}; });
      }).then(function () {
        saveInFlight = null;
        setSaveFail(null);
        refreshDeliveredFromServer(); // aba aberta: mostra o que o RMT entregou
        return true;
      }).catch(function () {
        if (attempt >= 5) {
          saveInFlight = null;
          setSaveFail('⚠ O save falhou — seu progresso pode se perder se fechar a aba. O jogo tenta de novo sozinho em 30 s.');
          return false;
        }
        setSaveFail('⚠ Save falhou — tentando de novo (' + attempt + '/5)...');
        var wait = Math.min(8000, 1000 * Math.pow(2, attempt - 1));
        return new Promise(function (resolve) { setTimeout(resolve, wait); }).then(attemptSave);
      });
    }
    saveInFlight = attemptSave();
    return saveInFlight;
  }
  // M9b: depois de um save OK, puxa do servidor o que foi entregue
  // por RMT enquanto a aba estava aberta — sem isso, quem comprou só
  // veria o membro/item novo ao fechar e abrir o jogo (e o save velho
  // da aba aberta apagaria a entrega antes disso; o servidor agora
  // também protege, mas a aba viva precisa mostrar o que chegou).
  // Só ADOTA o que o servidor tem a mais (recruta/item entregue);
  // nunca sobrescreve nível, ouro, XP ou HP locais.
  function refreshDeliveredFromServer() {
    if (hydrating || typeof window.S === 'undefined' || !window.S || !window.S.fighter) return Promise.resolve(false);
    return api('/api/save').then(function (r) {
      if (!r.ok) return false;
      return r.json().catch(function () { return null; });
    }).then(function (d) {
      var save = d && d.save;
      if (!save || typeof window.S === 'undefined' || !window.S) return false;
      var changed = false;
      arr(save.recruits).forEach(function (r) {
        if (!r || !r.id) return;
        var inTeam = arr(window.S.recruits).some(function (x) { return x && x.id === r.id; });
        var inReserve = arr(window.S.reserve).some(function (x) { return x && x.id === r.id; });
        if (!inTeam && !inReserve) {
          // Equipe cheia: o entregue vai pra bolsa, não pro 6º slot.
          var teamSize = (window.S.fighter ? 1 : 0) + arr(window.S.recruits).length;
          if (teamSize < 5) {
            if (!Array.isArray(window.S.recruits)) window.S.recruits = [];
            window.S.recruits.push({ id: r.id, name: r.name, level: r.level });
          } else {
            if (!Array.isArray(window.S.reserve)) window.S.reserve = [];
            window.S.reserve.push({ id: r.id, name: r.name, level: r.level });
          }
          if (save.charState && save.charState[r.id]) {
            if (!window.S.charState) window.S.charState = {};
            window.S.charState[r.id] = save.charState[r.id];
          }
          changed = true;
        }
      });
      arr(save.reserve).forEach(function (r) {
        if (!r || !r.id) return;
        if (!arr(window.S.reserve).some(function (x) { return x && x.id === r.id; }) &&
            !arr(window.S.recruits).some(function (x) { return x && x.id === r.id; })) {
          if (!Array.isArray(window.S.reserve)) window.S.reserve = [];
          window.S.reserve.push({ id: r.id, name: r.name, level: r.level });
          if (save.charState && save.charState[r.id]) {
            if (!window.S.charState) window.S.charState = {};
            window.S.charState[r.id] = save.charState[r.id];
          }
          changed = true;
        }
      });
      arr(save.inventory).forEach(function (it) {
        if (!it || !it.name) return;
        if (!arr(window.S.inventory).some(function (x) { return x && x.name === it.name && x.bonus === it.bonus; })) {
          if (!Array.isArray(window.S.inventory)) window.S.inventory = [];
          window.S.inventory.push({ name: it.name, bonus: it.bonus });
          changed = true;
        }
      });
      if (changed) {
        try { if (typeof window.renderTeam === 'function') window.renderTeam(); } catch (e) {}
        try { if (typeof window.renderInventory === 'function') window.renderInventory(); } catch (e) {}
        try { if (typeof window.updateHUD === 'function') window.updateHUD(); } catch (e) {}
      }
      return changed;
    }).catch(function () { return false; });
  }
  // Aviso visível de falha de save (canto inferior direito; some no próximo save OK).
  var saveFailEl = null;
  var saveInFlight = null; // promise do save em andamento (coalesce)
  function setSaveFail(msg) {
    if (typeof document === 'undefined' || !document || typeof document.createElement !== 'function') return;
    if (msg) {
      if (!saveFailEl) {
        saveFailEl = document.createElement('div');
        saveFailEl.id = 'serverSaveFail';
        saveFailEl.style.cssText = 'position:fixed;right:12px;bottom:12px;z-index:9999;max-width:320px;padding:10px 12px;border-radius:8px;background:#5b1a1a;color:#ffe1e1;font:13px/1.5 Rubik,system-ui,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.5)';
        if (document.body && document.body.appendChild) document.body.appendChild(saveFailEl);
      }
      saveFailEl.textContent = msg;
    } else if (saveFailEl) {
      if (saveFailEl.remove) saveFailEl.remove();
      saveFailEl = null;
    }
  }
  // Ao fechar a aba, o fetch comum pode morrer antes de sair: sendBeacon tem mais chance de chegar.
  function saveOnUnload() {
    if (hydrating) return;
    if (typeof window.S === 'undefined' || !window.S || !window.S.fighter) return;
    try { if (typeof window.saveFieldState === 'function') window.saveFieldState(); } catch (e) {}
    try {
      if (navigator.sendBeacon) {
        var blob = new Blob([JSON.stringify({ save: window.S })], { type: 'application/json' });
        if (navigator.sendBeacon('/api/save', blob)) return;
      }
    } catch (e) { /* cai para o fetch normal */ }
    saveNow();
  }
  // Loading da entrada (item 11): enquanto o save está sendo carregado
  // e o mapa preparado, o botão do Google e os atalhos da tela de login
  // ficam DESABILITADOS e aparece o símbolo de carregamento da máfia
  // (o Lucas de fedora, arte que já existe no jogo, + o texto de
  // status). Quando a decisão é tomada, tudo é reabilitado/removido.
  var entryLoading = false;
  var loadingEl = null;
  var loginStatusEl = null;
  function setEntryLoading(on) {
    entryLoading = !!on;
    if (typeof document !== 'undefined' && document && typeof document.getElementById === 'function') {
      ['googleBtn', 'skipToIntroBtn', 'skipToChooseBtn'].forEach(function (id) {
        var b = document.getElementById(id);
        if (b) b.disabled = entryLoading;
      });
    }
    if (entryLoading) {
      try {
        if (!loadingEl) {
          // O bloco de loading já vem no HTML (#entryLoadingStatic),
          // visível desde a primeira pintura: reaproveita ele em vez
          // de criar outro (evita duplicar o Lucas + o texto).
          var staticEl = (typeof document.getElementById === 'function') ? document.getElementById('entryLoadingStatic') : null;
          if (staticEl) {
            loadingEl = staticEl;
            loginStatusEl = (typeof document.getElementById === 'function') ? document.getElementById('serverWakeStatus') : null;
          } else {
            var card = (document.querySelector && document.querySelector('#accountScreen .cardbox')) || null;
            if (!card || typeof document.createElement !== 'function') return;
            loadingEl = document.createElement('div');
            loadingEl.className = 'entryLoading';
            var img = document.createElement('img');
            img.src = 'assets/starter-lucas.png';
            img.alt = 'Lucas, o chefão, com fedora';
            loadingEl.appendChild(img);
            loginStatusEl = document.createElement('p');
            loginStatusEl.id = 'serverWakeStatus';
            loginStatusEl.textContent = 'Carregando sua máfia...';
            loadingEl.appendChild(loginStatusEl);
            card.appendChild(loadingEl);
          }
        }
        if (loadingEl) {
          if (loadingEl.style) loadingEl.style.display = '';
          var card2 = (document.querySelector && document.querySelector('#accountScreen .cardbox')) || null;
          if (card2 && loadingEl.parentNode !== card2) card2.appendChild(loadingEl);
        }
      } catch (e) { loadingEl = null; }
    } else if (loadingEl) {
      if (loadingEl.remove) loadingEl.remove();
      loadingEl = null;
      loginStatusEl = null;
    }
  }
  // Mostra um aviso discreto na tela de login enquanto o servidor
  // acorda / o save é carregado (some quando a decisão é tomada).
  // Durante o carregamento, o texto vive dentro do bloco de loading.
  function setLoginStatus(msg) {
    if (msg) {
      if (entryLoading) {
        setEntryLoading(true);
        if (loginStatusEl) { loginStatusEl.textContent = msg; return; }
      }
      if (!loginStatusEl) {
        var existing = (typeof document.getElementById === 'function') ? document.getElementById('serverWakeStatus') : null;
        if (existing) { loginStatusEl = existing; }
        else {
          var card = (document.querySelector && document.querySelector('#accountScreen .cardbox')) || null;
          if (!card || typeof document.createElement !== 'function') return;
          loginStatusEl = document.createElement('p');
          loginStatusEl.id = 'serverWakeStatus';
          loginStatusEl.style.cssText = 'margin:12px 0 0;text-align:center;font-size:13.5px;color:#9aa79c;line-height:1.5';
          card.appendChild(loginStatusEl);
        }
      }
      loginStatusEl.textContent = msg;
    } else if (loginStatusEl) {
      loginStatusEl.remove();
      loginStatusEl = null;
    }
  }
  // Distingue os 3 casos do /api/save — é o que decide para onde ir:
  //   { ok: true, save: {...} }  = sessão válida, com save
  //   { ok: true, save: null }   = sessão válida, sem save (novo jogador)
  //   { ok: false }              = sem sessão (401) — fica no login
  // Retry em erro de rede E em HTTP 502/503/504 (servidor gratuito
  // acordando): um 401 volta na hora, sem retentar. Até 6 tentativas (~25 s no total).
  function loadSave(attempt) {
    attempt = attempt || 1;
    return api('/api/save').then(function (r) {
      if (r.ok) return r.json().then(function (d) { return { ok: true, save: d && d.save ? d.save : null, userId: d && d.userId, email: d && d.email }; });
      // M10: 502/503/504 (Render Free acordando) retentam como erro de
      // rede — antes, só o .catch retentava e um 502 caía no login.
      if ((r.status === 502 || r.status === 503 || r.status === 504) && attempt < 6) {
        setLoginStatus('⏳ Acordando o servidor... tentando de novo (' + attempt + '/6)');
        var wait = Math.min(8000, 1000 * Math.pow(2, attempt - 1));
        return new Promise(function (resolve) { setTimeout(resolve, wait); })
          .then(function () { return loadSave(attempt + 1); });
      }
      return { ok: false, save: null };
    }).catch(function (err) {
      if (attempt >= 6) return { ok: false, save: null };
      setLoginStatus('⏳ Acordando o servidor... tentando de novo (' + attempt + '/6)');
      var wait = Math.min(8000, 1000 * Math.pow(2, attempt - 1));
      return new Promise(function (resolve) { setTimeout(resolve, wait); })
        .then(function () { return loadSave(attempt + 1); });
    });
  }

  // --- Hooks de autoridade do servidor (window.BTI) ---
  // O jogo (game/index.html) DEVE chamar estes hooks em vez de rolar
  // drop/ticket/recruta e anunciar RMT no cliente — ver
  // server/FRONTEND_HOOKS.md com os pontos exatos a trocar no front.
  // Cada hook chama o endpoint autoritativo e aplica o resultado no S;
  // o próximo saveNow persiste o mesmo estado no servidor.
  function btiPost(path, body) {
    return api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) })
      .then(function (r) {
        return r.json().then(function (d) { return { status: r.status, ok: r.ok, data: d }; })
          .catch(function () { return { status: r.status, ok: r.ok, data: {} }; });
      });
  }
  window.BTI = {
    saveNow: saveNow,
    // Saque: o servidor rola drop/ticket (com as Luvas do save do
    // servidor) e já guarda o resultado; o cliente só mostra.
    loot: function (mapId) {
      return btiPost('/api/event/loot', { mapId: mapId || (window.S && window.S.map && window.S.map.id) }).then(function (res) {
        var d = res.data || {};
        if (!res.ok || !window.S) return d;
        if (d.drop) { if (!Array.isArray(window.S.inventory)) window.S.inventory = []; window.S.inventory.push(d.drop); }
        if (typeof d.sinceDrop === 'number') window.S.sinceDrop = d.sinceDrop;
        if (d.ticket) window.S.tickets = d.tickets;
        return d;
      });
    },
    // Entrada na Boate: o servidor confere nível/ticket no save e
    // consome 1 ticket. Sem ticket ou abaixo do Nv. 20, barra (403).
    // Com Luvas de Saque ativas, só entra com forfeitGloves=true — aí o
    // servidor tira as Luvas na hora (decisão do Lucas, 2026-12-08).
    enterBoate: function (forfeitGloves) {
      return btiPost('/api/event/boate-enter', { forfeitGloves: !!forfeitGloves }).then(function (res) {
        var d = res.data || {};
        if (res.ok && window.S && typeof d.tickets === 'number') window.S.tickets = d.tickets;
        if (res.ok && d.glovesForfeited && window.S && Array.isArray(window.S.activeBuffs)) {
          window.S.activeBuffs = window.S.activeBuffs.filter(function (b) { return !b || b.id !== 'luvas'; });
        }
        return d;
      });
    },
    // Saída da Boate: o servidor rola o recruta (com a Aura do save do
    // servidor) e o deixa PENDENTE — ele só entra na equipe se o
    // jogador aceitar na janela da máfia (BTI.acceptRecruit).
    exitBoate: function (stayedMs) {
      return btiPost('/api/event/boate-exit', { stayedMs: stayedMs }).then(function (res) {
        var d = res.data || {};
        if (res.ok && d.recruit && window.S) window.__pendingRecruit = d.recruit;
        return d;
      });
    },
    // Aceitar o recruta pendente: o servidor o põe na equipe com os
    // stats sorteados dele — ou na BOLSA, se a equipe já estava cheia
    // (5/5). Recusar dispensa sem entrar.
    acceptRecruit: function () {
      return btiPost('/api/event/boate-recruit-accept', {}).then(function (res) {
        var d = res.data || {};
        if (res.ok && d.recruit && window.S) {
          // O recruta entra no Nv. 10 — o
          // servidor já guardou esse nível no save; aqui só espelha.
          var entryLevel = (typeof window.recruitEntryLevel === 'function') ? window.recruitEntryLevel() : 10;
          var cat = (typeof window.recruitById === 'function') ? window.recruitById(d.recruit.id) : null;
          var entry = { id: d.recruit.id, name: d.recruit.name, level: entryLevel };
          if (cat) {
            entry.role = cat.role; entry.rarity = cat.rarity; entry.combat = cat.combat;
            entry.weapon = cat.weapon; entry.img = cat.img; entry.dmg = cat.dmg;
          }
          if (d.toReserve) {
            if (!Array.isArray(window.S.reserve)) window.S.reserve = [];
            if (!window.S.reserve.some(function (x) { return x && x.id === entry.id; })) window.S.reserve.push(entry);
          } else {
            if (!Array.isArray(window.S.recruits)) window.S.recruits = [];
            window.S.recruits.push(entry);
          }
          if (!window.S.charState) window.S.charState = {};
          window.S.charState[d.recruit.id] = { level: entryLevel, xp: 0, hp: null, rolledStats: d.recruit.rolledStats, baseStats: d.recruit.baseStats };
          window.__pendingRecruit = null;
        }
        return d;
      });
    },
    // Lote de saques do farm minimizado: o servidor rola N saques e
    // devolve os drops/tickets; o cliente só aplica no S.
    lootBatch: function (count) {
      return btiPost('/api/event/loot-batch', { count: count, mapId: (window.S && window.S.map && window.S.map.id) }).then(function (res) {
        var d = res.data || {};
        if (!res.ok || !window.S) return d;
        (d.drops || []).forEach(function (drop) {
          if (!Array.isArray(window.S.inventory)) window.S.inventory = [];
          window.S.inventory.push(drop);
        });
        if (typeof d.sinceDrop === 'number') window.S.sinceDrop = d.sinceDrop;
        if (typeof d.ticketsTotal === 'number') window.S.tickets = d.ticketsTotal;
        return d;
      });
    },
    declineRecruit: function () {
      return btiPost('/api/event/boate-recruit-decline', {}).then(function (res) {
        if (res.ok) window.__pendingRecruit = null;
        return res.data || {};
      });
    },
    // Cura no Posto: o servidor cobra (ou dá o Soro) pelo nível do
    // fundador e cura a equipe toda.
    postoHeal: function () {
      return btiPost('/api/event/posto-heal', {}).then(function (res) {
        var d = res.data || {};
        if (res.ok && window.S) {
          if (typeof d.gold === 'number') window.S.gold = d.gold;
          window.S.hp = null;
          if (window.S.charState) Object.keys(window.S.charState).forEach(function (id) { if (window.S.charState[id]) window.S.charState[id].hp = null; });
        }
        return d;
      });
    },
    listRmt: function () { return api('/api/rmt/list').then(function (r) { return r.json(); }); },
    // Anúncio RMT: só via servidor (reserva o item/membro no anúncio).
    announce: function (kind, name, memberId, pricePix, sellerPixKey) {
      return btiPost('/api/rmt/announce', { kind: kind, name: name, memberId: memberId, pricePix: pricePix, sellerPixKey: sellerPixKey }).then(function (res) {
        var d = res.data || {};
        if (res.ok && window.S) {
          if (kind === 'item' && Array.isArray(window.S.inventory)) {
            var idx = -1;
            for (var i = 0; i < window.S.inventory.length; i++) if (window.S.inventory[i] && window.S.inventory[i].name === name) { idx = i; break; }
            if (idx >= 0) window.S.inventory.splice(idx, 1);
          }
          if (kind === 'member') {
            if (Array.isArray(window.S.recruits)) window.S.recruits = window.S.recruits.filter(function (r) { return r && r.id !== memberId; });
            if (Array.isArray(window.S.reserve)) window.S.reserve = window.S.reserve.filter(function (r) { return r && r.id !== memberId; });
            if (window.S.charState) delete window.S.charState[memberId];
          }
        }
        return d;
      });
    },
    buyRmt: function (listingId) { return btiPost('/api/rmt/buy', { listingId: listingId }).then(function (res) { return res.data; }); },
    cancelListing: function (listingId) { return btiPost('/api/rmt/cancel-listing', { listingId: listingId }).then(function (res) { return res.data; }); },
    // VIP de teste: 24 h, uma vez por conta, registrado no servidor.
    trialVip: function () {
      return btiPost('/api/vip/trial', {}).then(function (res) {
        var d = res.data || {};
        if (res.ok && window.S) { window.S.vip = true; window.S.vipTrialUntil = d.vipTrialUntil; }
        return d;
      });
    },
    // Buff do Shop (Luvas/Aura): ativa no SERVIDOR e espelha no S.
    // Sem isso o buff sumia ao atualizar a página (só existia local).
    activateBuff: function (buffId, durationMs) {
      return btiPost('/api/shop/activate-buff', { buffId: buffId, durationMs: durationMs }).then(function (res) {
        var d = res.data || {};
        if (res.ok && window.S) {
          if (!Array.isArray(window.S.activeBuffs)) window.S.activeBuffs = [];
          var ex = null;
          for (var i = 0; i < window.S.activeBuffs.length; i++) if (window.S.activeBuffs[i] && window.S.activeBuffs[i].id === buffId) ex = window.S.activeBuffs[i];
          if (ex) ex.expiresAt = d.expiresAt; else window.S.activeBuffs.push({ id: buffId, expiresAt: d.expiresAt });
          if (!window.S.buffs || typeof window.S.buffs !== 'object') window.S.buffs = {};
          window.S.buffs[buffId] = (window.S.buffs[buffId] || 0) + 1;
        }
        return d;
      });
    },
    // Chat global + RMT: lista (poll) e envia. O nome exibido é o do
    // servidor (nome da máfia), nunca o que o cliente mandar.
    chatList: function (room, since) {
      return api('/api/chat?room=' + encodeURIComponent(room || 'global') + '&since=' + encodeURIComponent(since || 0)).then(function (r) { return r.json().catch(function () { return {}; }); });
    },
    chatSend: function (room, text) {
      return btiPost('/api/chat', { room: room || 'global', text: text }).then(function (res) { return res.data || {}; });
    },
    // Quem sou eu: id + e-mail do jogador logado (só ele vê) — usado
    // pelo painel do dono; não é mais exibido no painel do jogador.
    me: function () {
      return api('/api/me').then(function (r) { return r.json().catch(function () { return {}; }); });
    },
    // Painel do dono (só no Shop, só se /api/owner/status disser que
    // quem está logado é o dono): lista os jogadores que já logaram
    // (nome + e-mail) e concede VIP 30 dias pelo /api/vip/grant.
    ownerStatus: function () {
      return api('/api/owner/status').then(function (r) { return r.json().catch(function () { return {}; }); });
    },
    listOwnerPlayers: function () {
      return api('/api/owner/players').then(function (r) { return r.json().catch(function () { return {}; }); });
    },
    // Painel do dono no RMT (VENDAS / REPASSES): lista todas as vendas
    // e marca os passos (pago -> entregue -> fila -> repassado).
    listRmtSales: function () {
      return api('/api/rmt/sales').then(function (r) { return r.json().catch(function () { return {}; }); });
    },
    rmtSaleAction: function (saleId, action, body) {
      return btiPost('/api/rmt/sale/' + encodeURIComponent(saleId) + '/' + encodeURIComponent(action), body || {}).then(function (res) { return res.data || {}; });
    },
    grantVip: function (userId, days) {
      return btiPost('/api/vip/grant', { userId: userId, days: days || 30 }).then(function (res) { return res.data || {}; });
    },
  };

  // Espera o fundo do mapa e os sprites do lutador/inimigo carregarem
  // antes de entrar no mapa (no máximo 5 s — depois entra mesmo assim,
  // para uma imagem lenta nunca travar a entrada).
  function mapAssetsReady() {
    var imgs = window.imgs || {};
    if (!window.S || !window.S.map || !window.S.fighter) return true;
    var keys = ['bg_' + window.S.map.id, 'npc_' + window.S.map.id,
      'f_' + window.S.fighter.id, 'sheet_' + window.S.fighter.id,
      'npcsheet_' + window.S.map.id];
    for (var i = 0; i < keys.length; i++) {
      var im = imgs[keys[i]];
      if (im && !im.complete) return false;
    }
    return true;
  }
  function waitForMapAssets() {
    return new Promise(function (resolve) {
      var started = Date.now();
      (function check() {
        if (mapAssetsReady() || Date.now() - started > 5000) return resolve();
        setTimeout(check, 100);
      })();
    });
  }

  // --- Hidratação: reconstrói S a partir do save do servidor ---
  // Ordem importa: charState e recrutas primeiro (o lutador em campo
  // usa os stats sorteados guardados neles — reconstruir o lutador
  // antes faria o jogo sortear stats novos), depois o lutador, o
  // mapa e os escalares. Tudo que não for reconhecido é descartado,
  // nunca inventado: id de lutador/mapa/recruta desconhecido volta
  // para o padrão do jogo.
  function hydrate(save) {
    if (!save || typeof save !== 'object') return false;
    var S = window.S;
    if (!S) return false;
    var MAPS = window.MAPS || [];
    var FIGHTERS = window.FIGHTERS || [];
    var knownFighter = function (id) { return FIGHTERS.some(function (f) { return f.id === id; }); };
    var knownRecruit = function (id) { return typeof window.recruitById === 'function' && !!window.recruitById(id); };

    // Nome do chefão (o campo de nome da tela de escolha usa S.name como fallback).
    if (typeof save.name === 'string' && save.name.trim().length >= 2) S.name = save.name.trim();

    // Recrutas da equipe: só entradas com id conhecido.
    S.recruits = arr(save.recruits).filter(function (r) {
      return r && typeof r.id === 'string' && knownRecruit(r.id);
    }).map(function (r) {
      var clean = { id: r.id };
      if (typeof r.name === 'string') clean.name = r.name;
      if (r.level != null) clean.level = int(r.level, 10);
      if (r.hpPct != null) clean.hpPct = num(r.hpPct, 100);
      if (r.stats && typeof r.stats === 'object') clean.stats = r.stats;
      return clean;
    });

    // Bolsa de personagens: recrutas que entraram com a equipe cheia
    // (5/5) — ficam guardados pra vender, sem ocupar slot da equipe.
    S.reserve = arr(save.reserve).filter(function (r) {
      return r && typeof r.id === 'string' && knownRecruit(r.id);
    }).map(function (r) {
      var clean = { id: r.id };
      if (typeof r.name === 'string') clean.name = r.name;
      if (r.level != null) clean.level = int(r.level, 10);
      if (r.hpPct != null) clean.hpPct = num(r.hpPct, 100);
      if (r.stats && typeof r.stats === 'object') clean.stats = r.stats;
      return clean;
    });

    // Estado guardado de cada membro (nível/XP/HP + stats sorteados):
    // só membros conhecidos (fundador ou recruta da equipe).
    var cs = obj(save.charState);
    S.charState = {};
    Object.keys(cs).forEach(function (id) {
      if (!knownFighter(id) && !knownRecruit(id)) return;
      var st = obj(cs[id]);
      var clean = {};
      if (st.level != null) clean.level = Math.max(1, int(st.level, 2));
      if (st.xp != null) clean.xp = Math.max(0, num(st.xp, 0));
      if (st.hp != null) clean.hp = num(st.hp, null);
      if (st.rolledStats && typeof st.rolledStats === 'object') {
        clean.rolledStats = {
          hp: Math.max(1, int(st.rolledStats.hp, 1)),
          atk: Math.max(1, int(st.rolledStats.atk, 1)),
          def: Math.max(1, int(st.rolledStats.def, 1)),
        };
      }
      if (st.baseStats && typeof st.baseStats === 'object') clean.baseStats = st.baseStats;
      if (st.roll && typeof st.roll === 'object') clean.roll = st.roll;
      S.charState[id] = clean;
    });

    // Escalares e coleções do save.
    S.level = Math.max(2, int(save.level, 2));
    S.xp = Math.max(0, num(save.xp, 0));
    S.gold = Math.max(0, num(save.gold, 0));
    S.kills = Math.max(0, int(save.kills, 0));
    S.tickets = Math.max(0, int(save.tickets, 0));
    S.vip = bool(save.vip, false); // VIP só vale se o servidor guardou (só pagamento marca)
   
    S.equipped = arr(save.equipped).filter(function (i) {
      return i && typeof i.name === 'string' && Number.isFinite(Number(i.bonus));
    });
    S.inventory = arr(save.inventory).filter(function (i) {
      return i && typeof i.name === 'string' && Number.isFinite(Number(i.bonus));
    });
    S.potions = obj(save.potions);
    S.revives = obj(save.revives);
    S.rmtListings = arr(save.rmtListings);
    S.buffs = obj(save.buffs);
    S.activeBuffs = arr(save.activeBuffs);
    S.bags = Math.max(0, int(save.bags, 0));
    S.sinceDrop = Math.max(0, int(save.sinceDrop, 0));
    S.autoPotions = bool(save.autoPotions, true);
    S.potionThreshold = Math.max(1, Math.min(100, int(save.potionThreshold, 70)));
    S.autoLoot = bool(save.autoLoot, false);
    S.autoRevive = bool(save.autoRevive, false);
    if (typeof save.starterId === 'string' && knownFighter(save.starterId)) S.starterId = save.starterId;

    // Mapa: só mapa de farm conhecido volta; Boate/Posto não voltam
    // no meio de uma sessão (o cronômetro da Boate não sobrevive ao
    // fechar a aba) — volta para o primeiro mapa de farm.
    var mapId = save.map && typeof save.map.id === 'string' ? save.map.id : null;
    var map = null;
    for (var i = 0; i < MAPS.length; i++) if (MAPS[i].id === mapId) map = MAPS[i];
    S.map = map || MAPS[0] || S.map;

    // Lutador em campo: id salvo, senão o fundador. Reconstrói a
    // partir do catálogo (com os stats sorteados do charState) — nunca
    // confia no objeto inteiro que veio do cliente.
    var fieldId = (save.fighter && typeof save.fighter.id === 'string') ? save.fighter.id : S.starterId;
    var fighter = null;
    if (fieldId && typeof window.fieldObjForMember === 'function') fighter = window.fieldObjForMember(fieldId);
    if (!fighter && S.starterId && typeof window.fieldObjForMember === 'function') fighter = window.fieldObjForMember(S.starterId);
    if (fighter) {
      // Garante o sorteio ±6 uma única vez se o save não o tinha
      // (save antigo); se já tinha, não rola de novo.
      if (typeof window.acquireInstance === 'function') fighter = window.acquireInstance(fighter);
      S.fighter = fighter;
      if (!S.starterId && !fighter.isRecruit) S.starterId = fighter.id;
    } else {
      S.fighter = null;
    }

    // HP em campo: null = cheio; 0 = caído (o jogo manda para o Posto
    // ao entrar, como se tivesse morrido). Limita ao máximo do nível.
    if (S.fighter && typeof window.playerMaxHp === 'function') {
      var mx = window.playerMaxHp();
      S.hp = (save.hp == null) ? null : Math.max(0, Math.min(mx, num(save.hp, null)));
    } else {
      S.hp = null;
    }
    try { if (typeof window.saveFieldState === 'function') window.saveFieldState(); } catch (e) {}
    window.__serverSave = save;
    hydrated = true;
    return true;
  }

  document.addEventListener('DOMContentLoaded', function () {
    removeTestButtons();
    // Se o callback do Google falhou, o servidor volta para
    // /?login=erro — mostra o aviso se não houver sessão válida.
    var loginFailed = ((window.location && window.location.search) || '').indexOf('login=erro') >= 0;
    // Carrega o save do servidor e decide a tela inicial:
    //   save com fundador -> espera os assets do mapa e entra direto no jogo;
    //   sessão válida sem fundador -> direto para a escolha do fundador;
    //   sem sessão -> fica na tela de login ("Entrar pra máfia").
    setEntryLoading(true);
    setLoginStatus('Carregando sua máfia...');
    loadSave().then(function (data) {
      hydrating = false;
      var save = data && data.save;
      if (save && save.starterId) {
        try { hydrate(save); } catch (e) { hydrated = false; }
        if (hydrated && window.S && window.S.fighter && typeof window.startGame === 'function') {
          setLoginStatus('Preparando o mapa...');
          waitForMapAssets().then(function () {
            setEntryLoading(false);
            window.startGame();
            // Recruta pendente da Boate (saiu sem aceitar/recusar):
            // reabre a janela da máfia para decidir.
            if (save.pendingRecruit && save.pendingRecruit.id && typeof window.recruitById === 'function' && typeof window.openCaravanaWindow === 'function') {
              var entry = window.recruitById(save.pendingRecruit.id);
              if (entry) { window.__caravanaFromServer = true; window.openCaravanaWindow(entry); }
            }
          });
          return;
        }
      }
      setEntryLoading(false);
      if (save) window.__serverSave = save;
      if (data && data.ok && typeof window.show === 'function') {
        window.show('chooseScreen');
      } else if (loginFailed) {
        setLoginStatus('⚠ O login com o Google falhou — tente de novo.');
      }
    }).catch(function () { hydrating = false; setEntryLoading(false); });
    setInterval(saveNow, 30000);
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) saveNow();
    });
    window.addEventListener('beforeunload', saveOnUnload);
  });
})();
