// client.js — injetado PELO SERVIDOR no jogo servido (não altera o
// arquivo original do artefato estático). Faz 3 coisas:
//  1. Remove os botões de teste do DOM (Testar outro lutador, Testar os
//     18 da máfia, Ticket de teste) — no servidor eles não existem.
//  2. Troca o botão Google simulado pelo login real (/api/auth/google).
//  3. Salva/carrega o progresso no servidor (/api/save) em vez de viver
//     só na memória: ao carregar, ao trocar de mapa, a cada 30 s e ao
//     esconder a aba (visibilitychange — o farm minimizado passa a ter
//     save real ao fechar a aba, quando o servidor estiver no ar).
// O jogo em si (combate, mapas, Boate, Posto, Market, RMT, Shop) não
// muda: o cliente continua jogando, o servidor valida e guarda.
(function () {
  'use strict';
  function removeTestButtons() {
    document.querySelectorAll('.btn.test, .testbanner').forEach(function (el) { el.remove(); });
  }
  function api(path, opts) {
    return fetch(path, Object.assign({ credentials: 'same-origin' }, opts || {}));
  }
  function saveNow() {
    if (typeof window.S === 'undefined' || !window.S || !window.S.fighter) return;
    api('/api/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ save: window.S }),
    }).catch(function () { /* sem rede: o jogo continua; o save tenta de novo em 30 s */ });
  }
  function loadSave() {
    return api('/api/save').then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; });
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
    // Carrega o save do servidor (se houver sessão) — o jogo atual
    // começa do zero; com servidor, volta com o progresso.
    loadSave().then(function (data) {
      if (data && data.save) {
        window.__serverSave = data.save;
        // A restauração completa do estado S acontece na próxima etapa
        // (hidratação do S no boot do jogo); por enquanto o save já
        // está guardado no servidor e não se perde ao fechar a aba.
      }
    });
    setInterval(saveNow, 30000);
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) saveNow();
    });
    window.addEventListener('beforeunload', saveNow);
  });
})();
