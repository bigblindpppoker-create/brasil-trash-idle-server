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

| Peça | Estado |
|---|---|
| `gameRules.js` | Regras autoritativas portadas 1:1 (XP, HP, dano, DEF teto 60%, drops 1/24.000, ticket 1/1.500, Boate, Posto/Soro). Testado: XP Nv.10=9.300, Nv.20=98.800; Higor Nv.21 = 54 bruto → 42 após DEF (1 golpe no Segurança). |
| `db.js` | SQLite local (`users`, `saves`, `sessions`, `events`, `listings`). **Produção exige Postgres** — SQLite em disco efêmero não guarda save entre deploys. |
| `auth.js` | Google OAuth 2.0 real implementado (sem dependências), **sem credencial**: `/api/auth/google` responde 501 explicando o que falta. Login de dev só com `DEV_LOGIN=1`, desligado em produção. |
| `server.js` | Node puro, zero dependências. Serve o jogo atual **só leitura** + API (`/api/save`, `/api/event/loot`, `/api/event/boate-enter`, `/api/event/posto-heal`, `/api/rmt/*`). Valida save (rejeita XP fora do nível, ouro negativo, VIP gratuito do cliente). |
| `client.js` | Injetado pelo servidor: remove botões de teste, troca o Google simulado pelo login real, salva a cada 30 s e ao esconder a aba. |
| Botões de teste | Removidos do HTML servido. **Achado e corrigido no teste:** remover o botão de ticket sem proteger a chamada `$("boateTestTicketBtn").addEventListener` quebrava o script inteiro do jogo a partir daquela linha — o servidor agora protege a chamada (`if(_btt)`). Verificado no HTML servido. |
| `render.yaml` | Pronto, **não aplicado** (sem conta/deploy). |

## O que NÃO foi feito (de propósito)

- Artefato estático `ultimate-fight-torcidas-idle-2` **não alterado nem
  apagado** — continua o jogo de teste pelo link público.
- Nenhum mapa Nv. 15 (só depois do servidor, com 4 mapas).
- Nada que o Lucas não pediu.
- Pix/RMT reais: compra continua bloqueada; só anúncio com preço em
  Pix (validação de preço > 0 e item desequipado no servidor).
- Hidratação completa do save no boot do jogo: o save já é guardado e
  carregado pelo servidor (`window.__serverSave`), mas restaurar cada
  campo do `S` no carregamento ainda é a próxima etapa de código.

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
