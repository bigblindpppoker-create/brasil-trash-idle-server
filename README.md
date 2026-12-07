# Brasil Trash Idle — Servidor (migração)

Base do servidor, iniciada em 2026-12-06. O artefato estático atual
(`ultimate-fight-torcidas-idle-2`, 100% client-side) **não foi alterado
nem apagado** — ele continua sendo o jogo de teste pelo link público.

## Decisão de rota (avaliada em 2026-12-06)

| Rota | Serve para | Veredito |
|---|---|---|
| Artefato `web_fullstack` do Muse | Protótipo interno com banco, onde o Muse continua editando | **Não serve como destino final**: não tem link público. Amigos não conseguiriam abrir pelo link nem jogar juntos. |
| Hospedagem externa (Render / Railway / Fly.io) | Link público + servidor + banco, com save por conta | **Rota escolhida para o lançamento/teste com amigos.** Código-fonte do servidor fica aqui, em `~/workspace/brasil-trash-idle-server/`, onde o Muse continua tendo acesso para editar. O deploy é só a publicação desse código. |
| Manter só o estático | Teste local | Insuficiente: sem save, login falso, economia 100% no cliente (DevTools libera VIP/ticket/recruta). |

Ou seja: o servidor é construído **aqui**, com acesso total do Muse;
a hospedagem externa é só onde ele roda e onde fica o link público.
Conta no Render criada pelo Lucas em 2026-12-06; nada foi cobrado até aqui.

## Estado em 2026-12-06 (v3 — servidor no ar)

- **Live no Render**: https://brasil-trash-idle-server.onrender.com (plano Free).
- **Login Google real funcionando** (cliente OAuth criado, Lucas entrou no jogo e está no mapa).
- **Banco**: brasil-trash-idle-db criado no Render (Free, expira 5/jan/2027).
- **Falta ligar no painel do Render**: `DATABASE_URL` em Environment do web service (Internal Database URL do banco). Sem ela, o servidor usa SQLite local e o save some a cada deploy.

## O que já existe aqui

- `server/server.js` — servidor HTTP em Node, serve o jogo atual (só leitura, de `game/`) + API.
- `server/gameRules.js` — regras autoritativas portadas do jogo, com os
  números exatos aprovados: XP, HP, dano, DEF, drops 1/24.000, ticket
  1/1.500, Boate, Posto/Soro, Shop, VIP.
- `server/db.js` — Postgres com `DATABASE_URL` (tabelas `users`, `saves`, `sessions`, `listings`, `events`); SQLite local só em dev, sem DATABASE_URL.
- `server/auth.js` — login Google real (OAuth 2.0), credencial configurada no Render. Login de desenvolvimento só com `DEV_LOGIN=1`, desligado em produção.
- `server/client.js` — script injetado pelo servidor no jogo servido:
  remove os botões de teste do DOM, troca o botão Google simulado
  pelo login real, salva/carrega o progresso em `/api/save`, **hidrata
  o save no boot e entra direto no jogo** com sessão + fundador.
- `server/test.js` — testes das regras + da API; `test-hydration.js` — hidratação/auto-entrada; `test-choose-after-login.js` — decisão de tela inicial (com fundador / logado sem save / sem sessão); `test-pg-mem.js` — caminho Postgres (emulador); `test-pg.js` — Postgres real (precisa de DATABASE_URL). Rode `npm test` em `server/`.
- `game/` — cópia do jogo servida pelo servidor (com fontes locais em `assets/fonts/` e sem os botões Início/Intro/Lutadores no menu de cima). O artefato estático `ultimate-fight-torcidas-idle-2` **não foi alterado**.

## Como rodar localmente (teste, sem gastar nada)

```bash
cd ~/workspace/brasil-trash-idle-server/server
npm install
node server.js
# abre http://localhost:3000
```

O servidor serve o jogo a partir de `game/` (via `GAME_DIR`). Nada é escrito lá.

## O que falta (pendente)

1. **DATABASE_URL no Render** — copiar a Internal Database URL do brasil-trash-idle-db e colar em Environment do web service (ver `render.yaml`).
2. **Testar no Render depois do deploy do v3** — login do Google, fechar a aba e voltar com o nível/ouro salvos.
3. **Pix / RMT reais** — só depois da autoridade do servidor estar
   pronta. Hoje a compra segue bloqueada, como no jogo atual.
   Estrutura do escrow pronta em 2026-12-07 (taxa 10%, vendedor 90%,
   repasse manual): ver `server/rmtPix.js`, tabela `rmt_sales` e o
   documento `workspace/proactivity/rmt-pix-escrow.md`. Para ligar, o
   Lucas configura no Render `PIX_KEY`, `PIX_ENABLED=1`,
   `RMT_FEE_PERCENT=10` e `RMT_OWNER_USER_ID` — nunca no chat.
4. **Domínio** (~R$ 40/ano) — opcional, depois.

## Regras preservadas (não mudar sem o Lucas)

- 4 iniciais: Lucas, Higor, Larissa, Tereza. Escolha permanente.
- 4 mapas Nv. 1 (27 XP / 42 ouro) e 4 mapas Nv. 10 (120 XP / 180 ouro).
- Drops 1/24.000 por saque; ticket 1/1.500 por saque (só no saque,
  para forçar o VIP).
- Boate: cadeado Nv. 20, Segurança Nv. 15 (HP 42, DEF 22, dano 12–15),
  12 min, sem poção/revive, recruta só na saída vitoriosa (28,1%).
- Posto: cura grátis até Nv. 15, 250 de ouro depois; Soro Fisiológico
  só aparece sem ouro para curar.
- Só upa quem está em campo. Sem mapa Nv. 15 agora (só depois do
  servidor, com 4 mapas).
- Tudo em pixel art; zero referências externas no jogo.
