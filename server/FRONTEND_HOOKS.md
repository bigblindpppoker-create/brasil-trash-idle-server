# Integração front (game/index.html) ↔ autoridade do servidor

> **APLICADO em 2026-12-07 (rodada de lançamento): o front chama os
> endpoints via window.BTI — ver o histórico no docs/MIGRACAO.md.
> O servidor já estava pronto. O front agora chama os endpoints.**
> Este documento lista, ponto por ponto, o que `game/index.html` precisa
> trocar para os sorteios passarem a valer no servidor (G4/G7). O
> `server/client.js` (injetado pelo servidor) já expõe todos os hooks em
> `window.BTI` — o front só precisa chamá-los nos lugares certos.
> A frente de servidor não aplicou nada ao `index.html`; a integração
> foi feita depois pelo coordenador (rollDrop/BTI, Boate, Posto, RMT, VIP,
> loot-batch) — tudo aplicado e testado (server/test-integration.js).

Regra geral: o servidor rola e persiste; o cliente só mostra o resultado
e aplica no `S` o que o hook já devolve. Nunca rolar `Math.random()` no
front para drop/ticket/recruta depois da migração — o `POST /api/save`
rejeita (400) qualquer save com item/recruta/buff forjado.

## 1. Saque (drop/ticket) — `rollDrop()`, `index.html:4006`

Hoje: `rollDrop()` rola drop 1/24.000 e ticket 1/1.500 com
`Math.random()` no cliente (chamado em `collectBagById`, `:4124`, e no
farm minimizado, `:6774` com `offlineLoot`).

Trocar por:
```js
// antes: rollDrop(); updateHUD();
// depois (o servidor rola com as Luvas do save do servidor e já guarda
// o drop/ticket no save; BTI.loot aplica o resultado no S):
BTI.loot(S.map.id).then(function (res) {
  if (res.drop) { /* abrir a janela de drop com res.drop, como hoje */ }
  if (res.ticket) { /* toast/janela de ticket, como hoje */ }
  updateHUD();
});
```
- Farm minimizado (`:6774`, `rollDrop(offlineLoot)`): chamar
  `BTI.loot()` uma vez por saque coletado (o endpoint rola 1 por
  chamada); acumular os `res.drop`/`res.ticket` no resumo como hoje.
- Na Boate o servidor não rola nada (`drop: null, ticket: false`) — o
  único drop lá é o recruta na saída.
- `S.sinceDrop`/`S.tickets`/`S.inventory` já vêm certos no `res` e o
  hook aplica no `S`; o próximo `saveNow()` persiste o mesmo estado.

## 2. Entrada na Boate — handler de `#boateEnterBtn`, `index.html:2966`

Hoje: o front confere `S.level < 20`, ticket e morte localmente e entra;
o ticket é gasto (ou não) no cliente.

Trocar por: manter as checagens locais como pré-filtro (mensagem rápida),
mas **só entrar depois que o servidor confirmar**:
```js
BTI.enterBoate().then(function (res) {
  if (!res.ok) { /* res.reason: "cadeado Nv. 20" ou "sem ticket" — mostrar e NÃO entrar */ return; }
  // res.stayMs (12 min) e res.tickets (já com -1) — S.tickets já atualizado pelo hook.
  startGame(); // entrar na Boate
});
```
O servidor lê nível/ticket do save e consome 1 ticket por entrada.

## 3. Saída da Boate (recruta) — `onLeaveBoate()` / `rollCaravanaOnExit()`, `index.html:4958` e `:4928`

Hoje: `rollCaravanaOnExit(stayedMs)` rola o recruta no cliente e abre
`openCaravanaWindow(ch)`; o botão Aceitar (`caravanaAcceptBtn`) sorteia
os stats localmente (`ensureRolledStats`) e empurra o recruta no `S`.

Trocar por:
```js
// em onLeaveBoate(), no lugar de: if (done) rollCaravanaOnExit(stayed);
if (done) {
  BTI.exitBoate(stayed).then(function (res) {
    if (res.recruit) openCaravanaWindow(recruitAsFighter({ id: res.recruit.id }));
    // sem recruta: log de "ninguém se ofereceu", como hoje.
  });
}
```
- O servidor já rolou (com a Aura do save do servidor) e deixou o
  recruta **pendente** — ele NÃO está na equipe ainda.
- Aceitar (`caravanaAcceptBtn`): **não** chamar `ensureRolledStats` nem
  dar `S.recruits.push` local. Chamar `BTI.acceptRecruit()` — o servidor
  põe o recruta na equipe com os stats sorteados dele; o hook aplica no
  `S`. Só então `renderFighterMini()`/log/toast.
- Recusar (`caravanaDeclineBtn`): chamar `BTI.declineRecruit()` — o
  servidor limpa o pendente.
- Se o jogador fechar e voltar com um recruta pendente (ex.: aceitou
  sem clicar), o save traz `pendingRecruit` em `window.__serverSave` —
  ao hidratar, se existir, reabrir `openCaravanaWindow` com ele.
- Equipe cheia (5/5) e coleção completa: o servidor devolve
  `recruit: null` com `reason` — mostrar o log correspondente.

## 4. Cura no Posto — `healAllTeam` / `#postoHealBtn`, `index.html:3191`

Hoje: `postoHealCost()` usa `S.level` (nível de quem está em campo) e
o front decide custo/Soro e cura localmente.

Trocar por:
```js
BTI.postoHeal().then(function (res) {
  // res = { ok, cost, soro, gold } — o servidor cobrou pelo nível do
  // FUNDADOR (não dá mais pra trocar pra um recruta Nv. 10 e curar
  // grátis), curou a equipe toda e já atualizou S.gold/S.hp.
  if (res.soro) { /* abrir a janela do Soro Fisiológico, como hoje */ }
  updateHUD();
});
```
Manter a janela do Soro como apresentação; a decisão (custo/Soro) é do
servidor.

## 5. RMT — `rmtCreateItemListing` (`:2553`), `rmtCreateMemberListing` (`:2572`), `rmtCancelListing`

Hoje: o anúncio é local (`S.rmtListings.push` + `splice` da mochila/
equipe) e nunca chega ao servidor.

Trocar por:
```js
// item: no lugar do splice + push local:
BTI.announce('item', it.name, null, price, sellerPixKey).then(function (res) {
  if (res.error) { toast(res.error); return; } // ex.: preço inválido, item equipado
  // o hook já tirou o item da mochila; só atualizar a lista/mensagens.
});
// membro: idem, com BTI.announce('member', entry.name, recruitId, price, sellerPixKey).
// cancelar anúncio próprio: BTI.cancelListing(listingId) — o servidor
// devolve o item/membro reservado para a mochila/equipe (o hook NÃO
// restaura local; o próximo saveNow/hidratação traz o estado certo —
// ou aplicar a restaura localmente a partir do retorno, se preferir).
// lista de anúncios à venda: BTI.listRmt() (GET /api/rmt/list).
// comprar: BTI.buyRmt(listingId) (só funciona com Pix ligado).
```
Regras do servidor (já ativas): preço R$ 0,01–R$ 5.000,00; item precisa
estar na mochila e desequipado; membro precisa estar na equipe e fora
de campo; sem anúncio duplicado; o item/membro sai do save na hora do
anúncio (reserva) e só volta se o anúncio for cancelado — ou vai para
o comprador quando o dono marca a entrega.

## 6. VIP grátis de teste — `#confirmVipBtn`, `index.html:6443`

Hoje: `S.vip = true` direto no cliente; o servidor descartava a cada save.

Trocar por:
```js
BTI.trialVip().then(function (res) {
  if (res.error) { toast(res.error); return; } // trial já usado
  // res.vipTrialUntil: expiração (24 h). O hook já ligou S.vip.
  S.autoLoot = true; $("vipDialog").close(); refreshAutoPanel(); updateHUD();
  /* ... resto da apresentação atual ... */
});
```
- O trial vale 24 h e só pode ser usado uma vez por conta; expira
  sozinho no servidor. VIP pago nunca é apagado por um save do cliente.
- VIP pago: não há botão no jogo — o dono concede após confirmar o
  pagamento (`POST /api/vip/grant`, só dono). Quando o pagamento Pix
  existir, ele vai chamar o mesmo registro.

## 7. Pendências que NÃO são desta frente (ficam para a frente de balanceamento)

- **M11 — remover `testCaravanaDialog` e restos de teste do HTML
  servido**: `<dialog id="testCaravanaDialog">` (`index.html:1445`),
  CSS `#testCaravanaDialog` (`:165`), `openTestCaravana` (`:4846`),
  handlers (`:4912-4914`) e comentários de teste. O servidor só
  remove os botões `.btn.test` na hora de servir; o diálogo em si
  continua no HTML e é abrível via console.
