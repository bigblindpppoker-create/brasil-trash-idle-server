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
//  7. SESSÃO PERSISTENTE: o /api/save é tentado de novo quando a rede
//     falha (o plano gratuito do Render dorme após 15 min parado e a
//     primeira tentativa pode cair no servidor acordando — sem retry o
//     jogo caía na tela de login e o jogador tinha que clicar no Google
//     de novo toda vez). Um 401 é "sem sessão" de verdade e não retenta.
//     Enquanto retenta, mostra "acordando o servidor..." no login.
//  8. ENTRADA NO MAPA SEM FLASH VERDE: na auto-entrada, espera o fundo
//     do mapa e os sprites do lutador/inimigo terminarem de carregar
//     (até 5 s) antes de chamar startGame — antes o mapa abria com o
//     fundo verde de fallback (#14210f) enquanto o .webp carregava.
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

  function saveNow() {
    if (hydrating) return; // save do servidor ainda não foi lido: não apagar com o S zerado
    if (typeof window.S === 'undefined' || !window.S || !window.S.fighter) return;
    try { if (typeof window.saveFieldState === 'function') window.saveFieldState(); } catch (e) { /* segue sem sincronizar charState */ }
    api('/api/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ save: window.S }),
    }).catch(function () { /* sem rede: o jogo continua; o save tenta de novo em 30 s */ });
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
  // Mostra um aviso discreto na tela de login enquanto o servidor
  // acorda / o save é carregado (some quando a decisão é tomada).
  var loginStatusEl = null;
  function setLoginStatus(msg) {
    if (msg) {
      if (!loginStatusEl) {
        var card = (document.querySelector && document.querySelector('#accountScreen .cardbox')) || null;
        if (!card || typeof document.createElement !== 'function') return;
        loginStatusEl = document.createElement('p');
        loginStatusEl.id = 'serverWakeStatus';
        loginStatusEl.style.cssText = 'margin:12px 0 0;text-align:center;font-size:13.5px;color:#9aa79c;line-height:1.5';
        card.appendChild(loginStatusEl);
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
  // Retry só em erro de rede (servidor gratuito acordando): um 401
  // volta na hora, sem retentar. Até 6 tentativas (~25 s no total).
  function loadSave(attempt) {
    attempt = attempt || 1;
    return api('/api/save').then(function (r) {
      if (!r.ok) return { ok: false, save: null };
      return r.json().then(function (d) { return { ok: true, save: d && d.save ? d.save : null }; });
    }).catch(function (err) {
      if (attempt >= 6) return { ok: false, save: null };
      setLoginStatus('⏳ Acordando o servidor... tentando de novo (' + attempt + '/6)');
      var wait = Math.min(8000, 1000 * Math.pow(2, attempt - 1));
      return new Promise(function (resolve) { setTimeout(resolve, wait); })
        .then(function () { return loadSave(attempt + 1); });
    });
  }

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
    var gb = document.getElementById('googleBtn');
    if (gb) {
      gb.addEventListener('click', function (ev) {
        ev.preventDefault(); ev.stopPropagation();
        window.location.href = '/api/auth/google';
      }, true);
    }
    // Carrega o save do servidor e decide a tela inicial:
    //   save com fundador -> espera os assets do mapa e entra direto no jogo;
    //   sessão válida sem fundador -> direto para a escolha do fundador;
    //   sem sessão -> fica na tela de login ("Entrar pra máfia").
    setLoginStatus('⏳ Carregando seu save...');
    loadSave().then(function (data) {
      hydrating = false;
      var save = data && data.save;
      if (save && save.starterId) {
        try { hydrate(save); } catch (e) { hydrated = false; }
        if (hydrated && window.S && window.S.fighter && typeof window.startGame === 'function') {
          setLoginStatus('⏳ Preparando o mapa...');
          waitForMapAssets().then(function () {
            setLoginStatus(null);
            window.startGame();
          });
          return;
        }
      }
      setLoginStatus(null);
      if (save) window.__serverSave = save;
      if (data && data.ok && typeof window.show === 'function') {
        window.show('chooseScreen');
      }
    }).catch(function () { hydrating = false; setLoginStatus(null); });
    setInterval(saveNow, 30000);
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) saveNow();
    });
    window.addEventListener('beforeunload', saveOnUnload);
  });
})();
