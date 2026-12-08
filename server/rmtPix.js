// rmtPix.js — RMT via Pix com escrow (o jogo no meio).
//
// Decisão do Lucas (2026-12-07): modelo 2, com escrow.
//   1. O vendedor anuncia item/personagem com preço em Pix.
//   2. O comprador paga o Pix para a CHAVE DO JOGO (conta só do jogo,
//      que o Lucas vai abrir — começa como pessoa física separada).
//   3. O dinheiro fica na conta do jogo. O jogo entrega o item ou o
//      personagem ao comprador.
//   4. O repasse ao vendedor entra numa fila: 90% do valor da venda
//      (taxa do jogo: 10%, configurável por RMT_FEE_PERCENT).
//   5. O Lucas repassa MANUALMENTE pelo app do banco e marca a venda
//      como repassada no painel. Automação via gateway fica para depois.
//
// NADA DE PAGAMENTO REAL ESTÁ LIGADO AQUI. Enquanto PIX_ENABLED não
// for "1" (e PIX_KEY não estiver configurada no Render), o botão
// Comprar do RMT continua mostrando "Pix em construção" e nenhuma
// compra é criada. Não há chave Pix real neste repositório: a chave
// vai em Environment no Render (PIX_KEY), nunca no código nem no chat.
//
// Taxa: RMT_FEE_PERCENT=10 (padrão). Vendedor recebe 90%.
// Ex.: venda R$ 100,00 -> taxa R$ 10,00 -> vendedor R$ 90,00.
'use strict';

const STATUSES = [
  'aguardando_pagamento', // venda criada, esperando o Pix cair na conta do jogo
  'pago',                 // Lucas confirmou que o Pix caiu na conta do jogo
  'entregue',             // item/personagem entregue ao comprador
  'repasse_pendente',     // entregue, na fila de repasse ao vendedor
  'repassado',            // Lucas fez o Pix ao vendedor e marcou como pago
  'cancelado',            // venda cancelada (sem pagamento ou antes da entrega)
];

// Transições permitidas entre status (o dono do jogo marca cada passo).
// ANTI-GOLPE: 'pago' NÃO pode ir para 'cancelado'. Depois que o Pix
// caiu na conta do jogo, cancelar devolveria o item ao vendedor com o
// dinheiro já no escrow — o comprador perderia o pagamento e o item.
// Cancelar só vale em 'aguardando_pagamento' (ainda não houve Pix).
// Depois de pago, o único caminho é entregar -> repassar.
const TRANSITIONS = {
  aguardando_pagamento: ['pago', 'cancelado'],
  pago: ['entregue'],
  entregue: ['repasse_pendente'],
  repasse_pendente: ['repassado'],
  repassado: [],
  cancelado: [],
};

// Reserva de compra: quanto tempo um comprador pode segurar um anúncio
// (aguardando_pagamento) antes de a reserva expirar e o item voltar ao
// vendedor. Sem isso, um comprador travava o item do vendedor para
// sempre sem pagar. Padrão 10 min (decisão do Lucas, 2026-12-08: 24 h
// era muito — um clique por engano travava o anúncio por um dia);
// RMT_RESERVATION_MS sobrescreve.
function reservationMs() {
  const n = Number(process.env.RMT_RESERVATION_MS || '');
  if (Number.isFinite(n) && n > 0) return n;
  return 10 * 60 * 1000;
}
function isReservationExpired(sale, now) {
  return Boolean(sale && sale.status === 'aguardando_pagamento'
    && Number.isFinite(sale.created_at)
    && (now || Date.now()) - sale.created_at > reservationMs());
}

// Teto de compras aguardando pagamento por comprador: sem ele, um
// comprador reservava todos os anúncios e nunca pagava (trava de
// reserva em massa). 3 é o bastante para comprar de verdade.
const MAX_ACTIVE_UNPAID_PER_BUYER = 3;

// Comparação em centavos (evita erro de float: 0,9 !== 0,90 em reais).
function cents(v) { return Math.round(Number(v) * 100); }
function amountsEqual(a, b) {
  return Number.isFinite(Number(a)) && Number.isFinite(Number(b)) && cents(a) === cents(b);
}
// Referência do comprovante Pix (ID da transação / end-to-end): o dono
// tem que informar o que conferiu no app do banco — sem ela, marcar
// como pago/repassado é só palavra, e "aleguei que paguei" vira golpe.
function validRef(s) {
  const t = String(s || '').trim();
  return t.length >= 4 && t.length <= 100;
}

function feePercent() {
  const n = Number(process.env.RMT_FEE_PERCENT || '10');
  if (!Number.isFinite(n) || n < 0 || n > 50) return 10;
  return n;
}

// Valores em reais, arredondados para centavos. fee + seller === price.
function splitSale(pricePix) {
  const price = Math.round(Number(pricePix) * 100) / 100;
  const fee = Math.round(price * feePercent()) / 100;
  const seller = Math.round((price - fee) * 100) / 100;
  return { price, fee, seller };
}

function pixEnabled() {
  return process.env.PIX_ENABLED === '1' && Boolean(process.env.PIX_KEY);
}
function pixKeyConfigured() {
  return Boolean(process.env.PIX_KEY);
}
// Só para uso interno do servidor (montar o payload do Pix). A chave
// nunca é devolvida ao cliente em texto — só dentro do BR Code/QR.
function pixKey() {
  return String(process.env.PIX_KEY || '').trim();
}
function canTransition(from, to) {
  return (TRANSITIONS[from] || []).includes(to);
}

// O dono do jogo é identificado pelo id de usuário dele, configurado
// no Render como RMT_OWNER_USER_ID. Sem ele, ninguém é dono e o painel
// de repasses fica fechado (403 com a instrução). O id é o `id` da
// tabela users do próprio Lucas (a conta Google dele no jogo).
// Aceita também o E-MAIL do dono (o do Lucas começa com "bigblind"):
// se o valor configurado tiver "@", compara com o e-mail salvo do
// usuário; se for só o começo do e-mail (ex.: o nome antes do "@"),
// compara com a parte antes do "@". O id continua valendo como antes.
function isOwner(userId) {
  const owner = process.env.RMT_OWNER_USER_ID || '';
  return Boolean(userId && owner && userId === owner);
}
function ownerMatches(ownerValue, userId, userEmail) {
  const owner = String(ownerValue || '').trim().toLowerCase();
  if (!owner || !userId) return false;
  if (owner === String(userId).toLowerCase()) return true;
  const email = String(userEmail || '').trim().toLowerCase();
  if (!email) return false;
  if (owner === email) return true;
  if (!owner.includes('@') && owner === email.split('@')[0]) return true;
  return false;
}

module.exports = {
  STATUSES, TRANSITIONS, feePercent, splitSale,
  pixEnabled, pixKeyConfigured, pixKey, canTransition, isOwner, ownerMatches,
  reservationMs, isReservationExpired, MAX_ACTIVE_UNPAID_PER_BUYER,
  cents, amountsEqual, validRef,
};
