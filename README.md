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
Nenhuma conta foi criada e nenhum dinheiro foi gasto nesta etapa.

## O que já existe aqui

- `server/server.js` — servidor HTTP em Node puro (zero dependências
  externas), serve o jogo atual (só leitura) + API.
- `server/gameRules.js` — regras autoritativas portadas do jogo, com os
  números exatos aprovados: XP, HP, dano, DEF, drops 1/24.000, ticket
  1/1.500, Boate, Posto/Soro, Shop, VIP.
- `server/db.js` — banco SQLite local (`node:sqlite`, Node 24) com
  tabelas `users`, `saves`, `sessions`, `listings`, `events`.
  Em produção (Render) o banco deve ser Postgres — o `db.js` isola o
  acesso para essa troca; SQLite em disco efêmero **não** é aceitável
  como banco final.
- `server/auth.js` — login Google real (OAuth 2.0, sem dependências),
  **pendente de credenciais** (ver abaixo). Enquanto não houver
  credencial, só existe login de desenvolvimento, explicitamente
  marcado e desligado em produção.
- `server/client.js` — script injetado pelo servidor no jogo servido:
  remove os botões de teste do DOM, troca o botão Google simulado
  pelo login real e salva/carrega o progresso em `/api/save`.
- `server/test.js` — testes das regras + da API (rode `node test.js`).

## Como rodar localmente (teste, sem gastar nada)

```bash
cd ~/workspace/brasil-trash-idle-server/server
node server.js
# abre http://localhost:3000
```

O servidor serve o jogo a partir de
`~/workspace/ts-spaces/ultimate-fight-torcidas-idle-2` (só leitura,
via `GAME_DIR`). Nada é escrito lá.

## O que falta (pendente — precisa do Lucas)

1. **Conta na hospedagem + deploy** — Render (grátis p/ começar;
   Postgres pago ~US$ 6/mês; web sempre ligada ~US$ 7/mês) ou Railway
   (~US$ 5/mês mínimo). Lucas escolhe/aprova; eu preparo o deploy
   (`render.yaml` já está aqui).
2. **Login Google real** — criar o projeto no Google Cloud e o
   cliente OAuth, e me passar `GOOGLE_CLIENT_ID` /
   `GOOGLE_CLIENT_SECRET` pelo fluxo seguro do Muse (nunca em chat).
   Sem isso o botão Google continua simulado.
3. **Pix / RMT reais** — só depois da autoridade do servidor estar
   pronta. Hoje a compra segue bloqueada, como no jogo atual.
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
