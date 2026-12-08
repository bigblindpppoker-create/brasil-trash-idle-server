# Migração do Brasil Trash Idle para servidor — estado em 2026-12-06

## Rota escolhida (e por quê)

- **Artefato `web_fullstack` do Muse: descartado como destino final.**
  Ele tem banco/servidor e o Muse continua editando, mas **não tem link
  público**. Os amigos do Lucas não conseguiriam abrir pelo link nem
  jogar juntos — e o objetivo declarado é justamente esse.
- **Hospedagem externa (Render, grátis p/ começar): escolhida.**
  O código do servidor fica aqui, em
  `~/workspace/brasil-trash-idle-server/`, onde o Muse continua tendo
  acesso total para editar. A hospedagem só roda esse código e dá o
  link público. Nenhuma conta criada, nenhum dinheiro gasto até aqui.

## Base construída (testada)

Local: `~/workspace/brasil-trash-idle-server/server/`
Testes: `node test.js` — **todos passaram** (regras + API).
Servidor ao vivo local (porta 3101): jogo servido 200, assets 200,
`/api/health` OK, save por conta funcionando, VIP enviado pelo cliente
descartado pelo servidor.

## Atualização 2026-12-07 — Aura 20min + buffs do Shop nunca vendáveis (Lucas aprovou)

- **Aura no Shop: pacote único de 20min por R$ 5,00** (a Boate dura no máximo 20min). Os pacotes antigos da Aura (1h/2h/3h) foram removidos. Comprar de novo com a Aura ativa **soma +20min** no tempo restante (2 compras = 40min) — cada entrada na Boate usa o tempo que estiver ativo. As **Luvas de Saque NÃO mudam**: 1h R$ 10 / 2h R$ 18 / 3h R$ 25. O efeito da Aura continua o mesmo: só dobra a chance de recruta na saída vitoriosa da Boate (28,1% → 56,2%). Preço definido pelo Lucas: primeiro R$ 4, corrigido por ele para **R$ 5,00**. Implementado em `game/index.html` (catálogo `AURA_PACKAGES`, pacote em minutos via `optDurationMs`/`optDurationLabel`) e em `server/gameRules.js` (`SHOP_BUFFS`: Aura `{ '20min': 5 }`). Novo teste: `server/test-aura-20min.js` (compra 2x = 40min, expiração, recruta 2x, vitrine com 1 opção).
- **Buffs do Shop NUNCA podem ser vendidos nem anunciados** (decisão do Lucas, 2026-12-07): Aura e Luvas de Saque são buffs de tempo da loja dos donos, não itens nem personagens. Só drops de mapa e membros da equipe podem ser anunciados, como já era. Achado na auditoria: na interface não havia caminho para anunciar um buff (só mochila e equipe têm botão Anunciar), mas o `POST /api/rmt/announce` do servidor aceitava qualquer `kind`/`name` — um cliente modificado poderia anunciar um buff. Bloqueado nos dois lados: servidor rejeita `kind: 'buff'`, nome "Aura"/"Luvas de Saque" (400), item que não seja um dos 8 drops reais de mapa (400) e membro fora da equipe (400); interface trava em `rmtCreateItemListing` (só drop real de mapa anuncia) e avisa na Bolsa e na aba Anunciar do RMT.
- **Correção de teste pré-existente**: `test-rmt-pix.js` usava o `brasil-trash-idle.db` compartilhado (o `DB_PATH=':memory:'` era definido depois do require do `db.js`) e falhava a partir da 2ª execução porque o painel "done" acumulava vendas. Agora usa um banco temporário por execução e passa repetidas vezes.

## Atualização 2026-12-06 (v3 — pendências corrigidas, Lucas aprovou)

- **Servidor Live no Render** (https://brasil-trash-idle-server.onrender.com), Google OAuth real funcionando, Lucas entrou no jogo e está no mapa. Banco brasil-trash-idle-db criado (Free, expira 5/jan/2027).
- **Postgres ligado no código (`db.js`)**: com `DATABASE_URL` o servidor usa Postgres (`pg`, tabelas users/saves/sessions/events/listings criadas na primeira chamada, carimbos em BIGINT); sem ela, cai para SQLite local (dev). Todas as funções do banco viraram async; `server.js` e `auth.js` aguardam cada chamada. Novo teste: `node test-pg.js` (precisa de um Postgres de teste via DATABASE_URL; sem ela, pula).
- **Hidratação do save (`client.js`)**: ao abrir com sessão, o save de `/api/save` restaura nome, nível, XP, ouro, abates, tickets, itens equipados/mochila, poções, revives, recrutas, charState (com stats sorteados), automações e mapa de farm — o lutador é reconstruído do catálogo (nunca confia no objeto do cliente) e o sorteio ±6 só acontece se o save não o tinha. `saveNow()` chama `saveFieldState()` antes de enviar e não salva por cima do save do servidor antes da hidratação terminar; ao fechar a aba usa `sendBeacon`.
- **Auto-entrada**: com sessão válida e save com fundador, o cliente chama `startGame()` direto — não volta mais para a tela de login após o callback do Google. Com sessão válida mas sem save com fundador, vai direto para a tela de escolha do fundador (`chooseScreen`); sem sessão, fica na tela de login. A distinção é o status do `GET /api/save`: 200 com `save: null` = logado sem save; 401 = sem sessão.
- **Fontes locais**: Google Fonts removido de `game/index.html`; Press Start 2P e Rubik agora vêm de `game/assets/fonts/` (woff2, latin + latin-ext) via `@font-face`. O servidor serve `.woff2` com o tipo certo.
- **Menu do jogo (pedido do Lucas)**: botões "Início", "Intro" e "Lutadores" removidos do menu de cima do mapa (`game/index.html`, cópia do servidor — o artefato estático NÃO foi alterado); os botões Início/Lutadores dentro das janelas (Market, RMT, Shop, Boate, Posto, Bestiário) ficam. Handlers protegidos contra botão ausente.
- **Pendente para o Lucas (1 passo no painel do Render)**: adicionar `DATABASE_URL` em Environment do web service, com a Internal Database URL do brasil-trash-idle-db. Sem ela o servidor continua em SQLite local e o save some a cada deploy.
- **Pendente de verificação no Render (sem credencial aqui)**: após subir o v3 e a DATABASE_URL, confirmar `/api/health`, login do Google, fechar a aba e voltar com o nível/ouro salvos.

| Peça | Estado |
|---|---|
| `gameRules.js` | Regras autoritativas portadas 1:1 (XP, HP, dano, DEF teto 60%, drops 1/24.000, ticket 1/1.500, Boate, Posto/Soro). Testado: XP Nv.10=9.300, Nv.20=98.800; Higor Nv.21 = 54 bruto → 42 após DEF (1 golpe no Segurança). |
| `db.js` | Postgres com `DATABASE_URL` (tabelas users/saves/sessions/events/listings, criadas na 1ª chamada); SQLite local só em dev, sem DATABASE_URL. Funções async nos dois caminhos. |
| `auth.js` | Google OAuth 2.0 real implementado, credencial já configurada no Render; login testado pelo Lucas (entrou no mapa). Login de dev só com `DEV_LOGIN=1`, desligado em produção. |
| `server.js` | Node, driver `pg` só p/ Postgres. Serve o jogo atual **só leitura** + API (`/api/save`, `/api/event/loot`, `/api/event/boate-enter`, `/api/event/posto-heal`, `/api/rmt/*`). Valida save (rejeita XP fora do nível, ouro negativo, VIP gratuito do cliente). |
| `client.js` | Injetado pelo servidor: remove botões de teste, troca o Google simulado pelo login real, salva a cada 30 s e ao esconder a aba. **Hidrata o save no boot e entra direto no jogo** com sessão + fundador. |
| Botões de teste | Removidos do HTML servido. **Achado e corrigido no teste:** remover o botão de ticket sem proteger a chamada `$("boateTestTicketBtn").addEventListener` quebrava o script inteiro do jogo a partir daquela linha — o servidor agora protege a chamada (`if(_btt)`). Verificado no HTML servido. |
| `render.yaml` | Referência do deploy (o serviço foi criado manual no painel; o Render não lê este arquivo p/ serviço manual). Falta só `DATABASE_URL` no painel. |

## O que NÃO foi feito (de propósito)

- Artefato estático `ultimate-fight-torcidas-idle-2` **não alterado nem
  apagado** — continua o jogo de teste pelo link público.
- Nenhum mapa Nv. 15 (só depois do servidor, com 4 mapas).
- Nada que o Lucas não pediu.
- Pix/RMT reais: compra continua bloqueada; só anúncio com preço em
  Pix (validação no servidor: preço > 0, item desequipado, só os 8
  drops reais de mapa ou membro da equipe — buffs do Shop nunca).
- Hidratação do save: feita na v3 (ver topo deste arquivo).

## Pendente — precisa do Lucas (nada disso foi feito sem ele)

1. **Escolher/aprovar a hospedagem** (Render sugerido: grátis p/ começar;
   Postgres ~US$ 6/mês + web sempre ligada ~US$ 7/mês quando quiser).
2. **Criar a conta na hospedagem** (em nome dele) e conectar o código —
   ou me autorizar a guiar passo a passo.
3. **Google Cloud OAuth**: criar o projeto e o cliente OAuth e passar
   `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` pelo fluxo seguro do
   Muse (nunca em chat). Sem isso, login real não existe.
4. **Pagamento**: nada foi cobrado. Quando for pagar, é ele quem paga
   na conta dele.
5. **Domínio** (~R$ 40/ano): opcional, depois.

## Próximos passos de código (ordem)

1. Hidratação do save no boot + migração dos eventos (kill/loot/Boate)
   para a API do servidor (o cliente passa a pedir o sorteio ao servidor).
2. Deploy de teste no Render (plano grátis) + Postgres de teste.
3. Google OAuth com a credencial do Lucas + teste com amigos (save
   persistente entre atualizações).
4. Só depois: 4 mapas Nv. 15.
5. Pix/RMT reais por último, com autoridade do servidor.

## Animação pixel art (2026-12-07, commit 16753fda)
- Folhas de sprites animadas (31 personagens) em game/assets/sheet-*.png; jogo desenha a célula da folha (drawImage 9 args) com fallback para os PNGs antigos.
- Inimigo no mapa: 38px -> 60px (jogável continua 84px); anel, sombra, HP, nome e rótulo reposicionados; stopDist 46 -> 56.
- Segurança da Boate refeito no estilo blocado; Nóinha com folha nova (descrição neutra).
- Ficha animada usa idle 1-2 da folha; corpo caído usa o frame morto da folha, sem rotação nem X desenhado.

## RMT via Pix com escrow (2026-12-07 — estrutura pronta, pagamento DESLIGADO)
- Decisão do Lucas: modelo 2, jogo no meio. Taxa 10% (padrão, `RMT_FEE_PERCENT`), vendedor recebe 90%. Conta nova só do jogo (começa pessoa física separada; MEI/empresa quando o volume crescer); repasse manual pelo app do banco, automação via gateway depois.
- Pronto: `server/rmtPix.js` (config + divisão + transições), tabela `rmt_sales` em `db.js` (status aguardando_pagamento → pago → entregue → repasse_pendente → repassado/cancelado, sem pular etapa), `POST /api/rmt/buy` bloqueado com 403 "Pix em construção" enquanto `PIX_ENABLED` não for `1`, anúncio guarda `sellerPixKey` (só o dono vê), painel do dono `GET /api/rmt/payouts` + marcar passos (`mark-paid`, `mark-delivered`, `queue-payout`, `mark-payout`, só com `RMT_OWNER_USER_ID`). Teste novo: `server/test-rmt-pix.js` (todos passaram).
- Para ligar (só quando o Lucas mandar, com a conta nova aberta): no Render, `PIX_KEY` (chave Pix da conta do jogo), `PIX_ENABLED=1`, `RMT_FEE_PERCENT=10`, `RMT_OWNER_USER_ID` (id do Lucas no jogo) — nunca no chat nem no código. Ainda falta, na hora de ligar: confirmação automática do Pix caindo e entrega automática do item/personagem (hoje os passos pago/entregue são marcados pelo dono).
- Documento completo em linguagem simples: `workspace/proactivity/rmt-pix-escrow.md`.

## Sessão persistente + entrada no mapa sem flash verde (2026-12-07)
- Bug 1 — tinha que clicar no Google toda vez: o cookie já tinha Max-Age 30 dias, mas (a) o OAuth pedia `prompt=consent` e mostrava a tela de consentimento a cada login; (b) o `loadSave()` do client.js não tinha retry — no plano gratuito o Render dorme após 15 min parado e a primeira tentativa caía no servidor acordando, o que deixava o jogador na tela de login. Correção: removido `prompt=consent` (auth.js); `loadSave()` retenta até 6x com backoff (1s/2s/4s/8s/8s, ~25 s) só em erro de rede — 401 não retenta; mostra "Acordando o servidor..." no login; cookie agora com `Secure` (callback e dev-login, ambos com Max-Age 30 dias). Teste novo: server/test-session-retry.js.
- Bug 2 — flash verde + travada ao entrar no mapa: o loop do jogo pintava o canvas de verde escuro (#14210f) enquanto o fundo do mapa (.webp ~650 KB) não tinha carregado. Correção: fallback virou #000 (preto, igual ao clear do canvas) em game/index.html; na auto-entrada o client.js espera o fundo do mapa + sprites do lutador/inimigo carregarem (até 5 s) antes de chamar startGame.

## Rodada de lançamento (2026-12-07 — análise geral corrigida por inteiro)
- Análise geral (workspace/proactivity/analise-geral-2026-12-07.md): 15 graves, 20 médios, 24 menores. Lucas autorizou corrigir tudo e só voltar a falar quando impecável e 100% testado internamente. Tudo corrigido, nada criado sem pedido (sem mapas novos — os 4 mapas Nv. 15 ficam para depois do lançamento, como decidido).
- **Servidor é a autoridade (G4-G8):** drops/tickets/recrutas/Posto/RMT rolam no servidor; o front chama `window.BTI` (ver server/FRONTEND_HOOKS.md, aplicado). `validateSave` rigoroso (itens, stats ±6, buffs, recrutas); VIP só via servidor (trial 24h 1x por conta; VIP pago via grant do dono); OAuth `state` validado; rate limiting 300 req/min + security headers; dev-login bloqueado sem NODE_ENV; `initDb` sem cache de falha; `serveGame` com separador. Teste novo: server/test-server-authority.js.
- **Integração front<->servidor:** loot e loot-batch (farm minimizado) no servidor com pity; entrada/saída da Boate, aceitar/recusar recruta, Posto (incl. Soro), RMT (anunciar/cancelar/listar) e trial VIP via BTI, com fallback local sem BTI. Teste novo: server/test-integration.js.
- **Balanceamento (simulação Monte Carlo, 500 trials):** Segurança HP 290, DEF 22, ATK 3, golpe a cada 7s, 380 XP/350 ouro — Boate possível no Nv. 20 (100% na simulação ideal, ~85-95% esperado ao vivo) e sem one-shot no Nv. 23 nem com +15. Ticket 1/1.200 (1/600 com Luvas; mudado em 2026-12-07 a pedido do Lucas, era 1/800): mediana ~832 saques. Larissa dmg 10→12, atkMs 1080→900 (DPS Nv. 20 42,2; 1 golpe no Nv. 1); Tereza dmg 11→12 (1 golpe no Nv. 1; DPS Nv. 20 40,0). Mapas Nv. 10 com recompensa por dificuldade (Vila 130/195, Brasilândia 140/210, Tiradentes 120/180, Moinho 150/225) e dano do ATK; farm 10→20 sem poção com no máximo ~4 mortes. Pity de drop (dobra a cada 12.000 saques, teto 1/2.000) e de recruta (5ª saída vitoriosa garante). Recrutas entram no Nv. 10; só o personagem em campo ganha XP — o XP do banco (50% por abate, da rodada de lançamento) foi removido em 2026-12-07 a pedido do Lucas, e a entrada de recrutas no nível do fundador (mín. Nv. 20, da mesma rodada) foi revertida para o Nv. 10 original em 2026-12-07, também a pedido dele. Posto: custo pelo nível máximo da equipe; Soro só sem ouro nem nada vendável; morte perde 5% do ouro. Luvas não travam a Boate. Coleção dos 18: mediana 73 saídas sem Aura (62 com Aura) — corrigido em 2026-12-07 junto com as chances de recruta (antes 70/53, calculados com as chances infladas de 51,5%). Reroll de stats 1x por personagem por 5.000 ouro. Gin com preço dinâmico; auto-revive esperto (Glicose primeiro se a Água não segurar 1 golpe). Preços de referência dos drops recalculados (+15 R$440 … +42 R$720). Baleia DEF 65→49; Santo atkMs 1100→950. Após os 12 min os Seguranças param de atacar. `testCaravanaDialog` e todos os restos de teste removidos do HTML.
- **Artes (31/31 folhas):** idle alinhado em todas (Larissa e Santo refeitos), Santo sem teleporte no ataque, corpos mortos ancorados na base, mancha branca da Mancha Verde removida, sombra da Ana e cassetete do Segurança corrigidos, caminhadas com variação real, efeitos de ataque dentro da célula, f11 zerada, filetes e linhas de costura removidos. Verificação por pixel + render sobre fundo de mapa.
- **Testes:** `npm test` completo passando (9 arquivos, incluindo test-integration.js). E2E local com dev-login: save, loot, loot-batch, save forjado rejeitado, Boate (ticket consumido, recruta garantido com pity 4), trial VIP 1x.
- **Pendente do Lucas:** Manual Deploy no Render (Deploy latest commit) para o link pegar esta versão. Nada foi cobrado; Pix continua desligado.

## VIP no Shop + fim da pausa do farm (2026-12-07)
- Pedido do Lucas: nada de quadrado amarelo do VIP na lateral direita. A caixa amarela do VIP (`vipBox`) e a janela separada dele (`vipDialog`) foram removidas por completo do jogo; o VIP passa a ser comprado DENTRO DO SHOP, num cartão próprio (renderShopVip, R$ 7,50 via Pix — hoje R$ 0,00 nos testes, trial grátis de 24 h uma vez por conta, registrado no servidor como antes). Com VIP ativo o cartão mostra "VIP ATIVO" e some o botão de comprar; sem VIP, tocar num interruptor de automação (poção/revive/saque) abre o Shop direto no cartão do VIP (goBuyVip) — com VIP ativo os interruptores ligam direto.
- Botão e função de pausar o farm removidos: sem `pauseBtn`, sem `S.paused` e sem nenhum bloqueio de pausa no loop, nas partículas, na Boate, nas poções automáticas e no farm minimizado — o farm não pausa mais.
- Testes: `npm test` completo passando; teste de fluxo do VIP no Shop (cartão sem/com VIP, compra pelo diálogo do Shop, trial 24 h, automação sem VIP abre o Shop); smoke test no servidor local (HTML servido sem vipBox/vipDialog/pausa).

## Botão Saquear da lateral removido + barrinha piscando (2026-12-07)
- Pedido do Lucas (layout mais clean): o botão "🧤 Saquear loot (N)" da lateral direita (`lootBtn`, em `.auto-controls`) foi removido por completo, junto com o listener dele e o CSS `.auto-controls`. Sem VIP o saque é SÓ pela barrinha no canto inferior esquerdo dentro do mapa (ou clicando no corpo); com VIP e Saquear Automático o saque continua automático (interruptor `autoLootSwitch` mantido).
- Adendo do Lucas: a barrinha do mapa, para quem NÃO tem VIP, agora pisca (animação `lootBarBlink` na borda/fundo dourado, classe `attention`, respeita prefers-reduced-motion pela regra global) e mostra o texto "🧤 Clique para saquear". Com VIP + Saquear Automático não pisca e mostra "👑 VIP: saqueando automático…"; VIP com o automático desligado volta a piscar. `refreshLootHints()` atualiza texto e piscada ao trocar o automático ou ativar o VIP.
- Testes: `node --check` do script do jogo; teste simulado-DOM da barrinha (7 checks: pisca/texto sem VIP, para com VIP automático, volta com automático desligado, clique saqueia); `npm test` completo passando; smoke test no servidor local (HTML servido sem `lootBtn`, com `lootBars`, blink e interruptor de auto-loot).

## Loading da entrada — botão do Google desabilitado + símbolo da máfia (2026-12-07)
- Pedido do Lucas: com conta e save, ao voltar ao jogo a tela de login ficava visível por alguns segundos (PC mais lento) com o botão do Google ativo, dando a impressão de que dava para clicar de novo. Correção: enquanto o save carrega e o mapa é preparado, o botão "Continuar com o Google" e os atalhos "Ir pra intro / lutadores" ficam DESABILITADOS (CSS `.googlebtn:disabled` / `.btn:disabled`), e o clique no Google é ignorado no listener de captura do client.js.
- Símbolo de carregamento com a cara do jogo: o Lucas de fedora (arte `assets/starter-lucas.png`, já existente, pixel art) balançando (animação `mafiaBob`, respeita prefers-reduced-motion pela regra global) + texto "Carregando sua máfia..." — que muda para "Acordando o servidor..." no retry e "Preparando o mapa..." antes de entrar. Quando termina, entra direto no jogo (com save) ou na escolha do fundador (sem save), como já era; sem sessão (401) o botão volta a ficar habilitado para logar.
- Testes: teste novo `server/test-entry-loading.js` (botão desabilitado + loading com o Lucas + clique bloqueado durante o carregamento, reabilitado após entrar; 401 reabilita sem entrar; CSS e sprite presentes); `npm test` completo passando; smoke test no servidor local (client.js servido com `entryLoading`, sprite 200).

## Textos duplicados removidos — Boate e todos os menus (2026-12-07)
- Pedido do Lucas: o mesmo texto aparecia duas vezes em caixas diferentes da Boate; depois expandiu para todos os menus. Cada informação ficou uma vez só, sem perder nenhum detalhe.
- Boate: cadeado Nv. 20, ticket 1/1.200, 12 min sem poção/revive, Segurança (HP 290/DEF 22/bate devagar ~7s), "não cai item, único drop são os membros", entrada Nv. 10 e "um por saída" estavam repetidos entre a caixa vermelha, a caixa do ticket, as 10 regras, o cartão do Segurança, a nota dos candidatos e a janela de aviso. As 10 regras viraram 5 parágrafos consolidados; o cartão do Segurança ficou só com os stats; a nota dos candidatos ficou só com melee/ranged; a janela de aviso ficou só com nível, ticket, perder o ticket e "por sua conta e risco".
- Outros menus: Escolha do lutador (obrigatoriedade do nome estava no texto e na trava); Bestiário (o "clica num cartão" da aba Máfia aparecia 2x); Posto (preço grátis-250 e "não volta automático" estavam na descrição, na enfermeira e no botão — descrição e enfermeira enxugadas, o preço ficou só no botão dinâmico); RMT (a regra "sai da bolsa/equipe e cancelar devolve" estava nos dois cabeçalhos de Anunciar — ficou só no de item); Shop (o banner repetia efeito e preço das Luvas e da Aura, que já estão nos cartões; o aviso das Luvas e a descrição da Aura repetiam o "só vale na Boate"); painel esquerdo (o parágrafo do RMT repetia banner do RMT, Bolsa e venda — virou uma linha).
- Mantido de propósito (não é duplicata no mesmo lugar): o mesmo aviso em telas diferentes que o jogador vê em momentos diferentes (ex.: "Buffs não podem ser vendidos" na Bolsa e no RMT; "15.000 de ouro" no Inventário e na Bolsa; "Pix em construção" no banner do Shop e nas janelas de compra).
- Testes: node --check do script inline e do servidor; servidor local (200, health OK, "Nível indicado: Nv. 20+" com 0 ocorrências); varredura de frases repetidas no texto visível.

## Farm continua com menus abertos (2026-12-07)
- Pedido do Lucas: farmando os Fogueteiros Nv.10, ao abrir o ícone da Boate só para ler, o boneco parecia parar de farmar. Confirmado na revisão: era verdade — o `loop()` retornava no ato quando `gameScreen` ficava oculta, e todos os menus de tela cheia (Boate, Market, RMT, Shop, Posto, Bestiário) usam `show()`, que oculta a `gameScreen`. Com isso congelavam juntos o combate, o respawn, o cronômetro da Boate, o relógio do saque (15s) e as automações. Os `<dialog>` (Mapas, Bolsa, ficha) nunca paravam, porque não ocultam a tela do jogo.
- Correção: novo `farmSessionActive()` — sessão de jogo viva num mapa de farm/Boate (lutador em campo, vivo, `gameSessionActive`, sem escolha obrigatória de mapa pós-morte pendente e fora do Posto). O loop, `isGameActive()`, `boateTick()` e `tickAutoPotions()` passam a usar essa condição em vez de "tela do jogo visível". O menu vira só uma janela por cima: o farm, o cronômetro da Boate, o saque e o auto-loot/poções continuam por trás dela.
- O que continua parando (regras mantidas): morte (manda pro Posto), escolha obrigatória de mapa após a morte (o farm só volta depois de escolher o mapa) e mapa do Posto. A aba minimizada NÃO para mais (ver a seção seguinte).
- Testes: novo `server/test-farm-menus-open.js` — carrega o jogo inteiro num DOM mínimo e roda o loop de verdade: 27 abates em 30s de menu aberto no Moinho (o código antigo fazia 0 no mesmo teste), cronômetro da Boate de ~2s para ~32s com o Shop aberto, relógio do saque andando com o RMT aberto, e farm parado quando deve (morte/Posto/escolha pós-morte). `npm test` completo passando; `node --check` do script inline.

## Farm continua com a aba oculta / minimizada (2026-12-07)
- Pedido do Lucas: trocar de aba ou minimizar o navegador NÃO pode congelar o mapa — ao voltar é como se o boneco tivesse continuado fazendo a mesma coisa. Antes, o jogo congelava e o resumo (#awayFlash) era uma simulação do tempo fora; agora o jogo roda de verdade por trás e o resumo só mostra o que foi farmado de verdade (abates, XP, ouro, drops/tickets do saque automático VIP, morte). A janela de resumo CONTINUA e aparece na volta — só não é mais o único farm.
- Como funciona: Web Worker com tick de 1s avança a simulação (`simulateAwayFarm`, as mesmas contas do combate ao vivo) enquanto a aba está oculta, com fallback pra setInterval; na volta, o que o worker não cobriu (aba suspensa pelo navegador) é simulado de uma vez pelo tempo real decorrido. O resto de um ciclo incompleto carrega de um avanço pro outro (`awayPartialMs`), pra nenhum segundo se perder. Ao voltar, o lote de saques é rolado no servidor (`/api/event/loot-batch`), o resumo aparece e o save é feito na hora.
- Boate: o cronômetro de 12 min também anda com a aba oculta, sem poção nem revive (regras da Boate mantidas); ao cumprir os 12 min não nasce mais Segurança. Sem VIP, drop/ticket só no saque ao vivo (corpos expiram em 15s); com VIP + Saquear Automático, o saque continua rolando e pegando itens com a aba oculta.
- Testes: novo `server/test-hidden-farm.js` — 60s oculto no Moinho: +42 abates e +9.450 ouro, resumo na volta com os mesmos números e sem contar duas vezes; 30 ticks de 1s rendem o mesmo que 1 avanço de 30s (21 abates nos dois); Boate oculta 60s: cronômetro 0 → ~59s, 8 abates, 0 poções usadas; VIP oculto 60s: 42 abates, 42 saqueados; lote no servidor na volta (42 saques) com drop na mochila e ticket somado; aba oculta não começa no Posto nem morto. `npm test` completo passando.

## Fim da Boate: pergunta antes de gastar outro ticket + janela de resultado sempre (2026-12-07)
- Relato do Lucas: deixou o boneco Nv. 40 na Boate com 7 tickets, voltou, a primeira Boate terminou e OUTRA COMEÇOU SOZINHA gastando ticket sem perguntar; e não apareceu nenhum aviso dizendo se alguém assistiu à batalha / se alguém vai entrar no time ou não, nem apareceu ninguém no time.
- O que estava errado: (1) aos 12 min o jogo só parava de gerar inimigos e deixava o jogador sentado na pista, sem perguntar nada — e o fallback em `startGame()` (`if(!boateEnteredAt) boateStartSession()`) recomeçava a sessão da Boate do zero sem gastar ticket na hora nem pedir confirmação, em qualquer caminho que chamasse `startGame()` com o mapa ainda na Boate e sem sessão ativa. (2) Sem recruta, a saída vitoriosa só escrevia uma linha no log (`onLeaveBoate` com `res.reason` ou sem recruta, e `rollCaravanaOnExit` nos casos de equipe cheia/coleção completa/azar) — nenhuma janela. O caminho de morte após os 12 min (`sendToPosto`) ainda sorteava o recruta NO CLIENTE.
- Correção: aos 12 min abre a janela de fim da Boate (`#boateDoneDialog`): "Entrar de novo — usar 1 ticket" ou "Sair da Boate" (fechar/Esc = sair). Nenhum ticket é gasto sem confirmar; o botão de entrar de novo desabilita sem ticket. A visita só termina quando ele escolhe; a nova Boate só começa DEPOIS da janela de resultado do recruta fechar (`boateReenterPending` + `afterBoateResultClosed`). `startGame()` NÃO abre mais sessão na Boate sozinho: sem sessão, manda pra tela da Boate pra decidir. A saída vitoriosa resolve UMA vez por visita (`resolveBoateExit` + guarda `boateExitResolved`): sorteio NO SERVIDOR (`BTI.exitBoate`) e SEMPRE uma janela — recruta na janela da máfia (aceitar/recusar) ou "👀 NINGUÉM QUIS ENTRAR" (`#boateNoRecruitDialog`, com o motivo: azar, equipe cheia ou coleção completa, e o que vem na próxima saída). Vale pra saída pelos Mapas, pela janela de fim (sair ou entrar de novo), pela morte após os 12 min e com a aba oculta/minimizada (o resumo do farm espera a janela da Boate fechar pra não empilhar duas janelas; a pergunta de fim aparece ao voltar).
- Testes: novo `server/test-boate-exit.js` (7 testes, DOM mínimo com botões clicáveis): pergunta aparece aos 12 min e nada recomeça sozinho (7 tickets intactos); sair sem recruta abre "ninguém quis entrar" e volta pro mapa de farm anterior; entrar de novo com recruta: janela da máfia, aceita, aí sim gasta 1 ticket (7 → 6) e entra; saída pelos Mapas sem recruta mostra a janela; `startGame` sem sessão volta pra tela da Boate sem gastar nada; morte após os 12 min usa o servidor e mostra a janela; saída vitoriosa resolve 1 vez só. `test-farm-menus-open.js` e `test-hidden-farm.js` atualizados pra abrir a sessão da Boate de verdade (`boateStartSession()`) antes do `startGame()`. `npm test` completo passando.

- **Fim da Boate (2026-12-07, pedido do Lucas):** aos 12 min o jogo TRAVA (`boateEndFrozen` — nada de farm, combate, respawn, saque ou automação) e a PRIMEIRA coisa é a janela do recruta (a mesma da saída, no servidor); só depois que ela fecha aparece a pergunta de entrar de novo/sair. A janela de fim ganhou o botão "Trocar de lutador antes" (fecha só a pergunta, jogo continua travado) e o cronômetro da Boate ficou clicável pra pergunta voltar — assim dá pra colocar o membro novo na EQUIPE e escolher com qual boneco entrar na próxima Boate (a troca manual, bloqueada dentro da Boate, foi liberada com o jogo travado no fim). Ticket: 1 em 1.200 por saque (1 em 600 com Luvas).

## Chance de recruta da Boate corrigida para 28,1% (2026-12-07, noite)
- O que estava errado: a análise da noite achou o código usando **51,5% total** por saída vitoriosa (95% com Aura) — Comum 5%, Incomum 3%, Raro 2%, Ultra 0,5% cada — no servidor (`server/gameRules.js`: `RECRUIT_CHANCES`/`CARAVANA_RARITIES`) e no cliente (`game/index.html`: mesma tabela, textos da Boate, descrição da Aura e total exibido). O Lucas confirmou que o que vale é **28,1% total (56,2% com Aura)**.
- Correção: chances por raridade de volta aos valores originais — **Comum 3% cada (6), Incomum 1,5% cada (5), Raro 0,8% cada (2), Ultra Raro 0,2% cada (5: A Macaca + 4 ex-iniciais) = 28,1%**; com Aura dobra para **56,2%**. O teto de 95% no sorteio continua no código como segurança, mas nunca dispara com essas chances. Textos da Boate, vitrine de candidatos (rótulos vêm da tabela) e descrição da Aura atualizados para os valores certos.
- PITY — VERIFICADO POR MONTE CARLO, MANTIDO COMO O LUCAS DEFINIU: o pity da 5ª saída (4 saídas vitoriosas sem recruta → a próxima garante um) **infla a taxa efetiva** acima da nominal: sem Aura a taxa efetiva é **~34,8%** (nominal 28,1%) e com Aura **~57,0%** (nominal 56,2%); mediana até o 1º recruta: 3 saídas sem Aura, 1 com Aura. O pity NÃO foi mexido nem as chances-base foram rebaixadas para compensar, porque isso quebraria os dois valores que o Lucas confirmou (as chances por raridade E a garantia da 5ª saída). Ou seja: 28,1%/56,2% é a chance de cada saída isolada com a lista cheia; na prática, com o pity, o jogador vê um recruta um pouco mais vezes. Coleção dos 18: mediana ~73 saídas sem Aura (~62 com Aura).
- Testes: novo `server/test-recruit-rates.js` (total 0,281, tabela por raridade, sorteio determinístico sem/com Aura, pity na 5ª, e texto visível do cliente sem nenhum "51,5%") incluído no `npm test`. Monte Carlo (200.000 saídas sem Aura, 200.000 com Aura, 2.000 coleções) rodado com `rollRecruit` do servidor. `npm test` completo passando.

## Painel do dono: conceder VIP 30 dias (2026-12-07, noite)
- Pedido do Lucas: VIP já ativo para Higor (higormatsunaga4@gmail.com) e Larissa (laripagoti@gmail.com). O endpoint POST /api/vip/grant já existia, mas só aceitava userId (Google sub) e não havia nenhuma tela para o dono usar — e o e-mail não ficava salvo no banco.
- O que foi feito: (1) coluna `email` na tabela `users` (SQLite e Postgres, com migração leve para bancos já criados); `db.createUser` guarda o e-mail, `db.updateUserEmail` preenche só quando está vazio, `db.listUsers` lista id/nome/e-mail (nunca google_sub). (2) `auth.handleGoogleCallback` salva o e-mail do Google no login e preenche o de quem já tinha conta sem e-mail — Higor e Larissa logaram antes da coluna existir, então o e-mail deles só aparece depois que logarem de novo após o deploy. (3) Novas rotas só do dono: GET /api/owner/status (diz se quem logou é o dono, via RMT_OWNER_USER_ID) e GET /api/owner/players (lista jogadores com nome, e-mail e status do VIP); não-dono é barrado com 403. (4) Painel no Shop (`#ownerVipPanel`, só visível para o dono): lista os jogadores com botão "Conceder VIP 30 dias" que chama /api/vip/grant (30 dias). Preço do VIP (R$ 7,50), trial 24h e demais regras não mudaram.
- Atenção: o painel só aparece para o dono se `RMT_OWNER_USER_ID` estiver configurado no Render com o id do Lucas no jogo; sem ele, ninguém é dono e o painel fica escondido.
- Testes: novo `server/test-owner-vip.js` (e-mail no banco, callback do Google com fetch simulado, não-dono barrado, dono lista e concede VIP 30 dias para 2 jogadores, front com o painel) incluído no `npm test`. `npm test` completo passando; smoke test no servidor local (health 200, painel no HTML servido).
