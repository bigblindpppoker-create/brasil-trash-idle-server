// gameRules.js — regras autoritativas do Brasil Trash Idle, portadas
// 1:1 do jogo estático atual (index.html, ~6.805 linhas, build
// 5cd12499). O servidor é a autoridade: o cliente propõe eventos, o
// servidor valida e rola drops/tickets/recrutas. Números aprovados
// pelo Lucas — não mudar sem ele pedir.
//
// Referências no jogo original:
//  xpTotalForLevel, dmgAtkCalc, fighterHpForLevel, fighterDamageForLevel,
//  fighterDefForLevel, defReductionFrac, applyDefReduction, MAPS,
//  BOATE_MAP, POSTO_HEAL_COST/FREE_UNTIL, BUFFS, rollDrop.
'use strict';

// --- Progressão (fórmulas exatas do jogo; o texto da fórmula NÃO vai
// para o jogo visível — aqui é código de servidor, não texto do jogo)
function xpTotalForLevel(L) {
  L = Math.max(1, Math.floor(L));
  if (L <= 1) return 0;
  return Math.round((50 / 3) * (L * L * L - 6 * L * L + 17 * L - 12));
}
function xpNeededForLevel(L) { return xpTotalForLevel(L + 1) - xpTotalForLevel(L); }
function dmgAtkCalc(baseAtk, L) { return Math.floor((2 * baseAtk * L) / 100) + L + 10; }
function statForLevel(base, L, anchor) {
  L = Math.max(1, Math.floor(L || 2));
  return base + (dmgAtkCalc(base, L) - dmgAtkCalc(base, anchor || 2));
}
// HP usa a mesma conta de stat (fighterHpBaseCalc == dmgAtkCalc) e DEF idem.
function fighterHpForLevel(f, L) { return statForLevel(f.stats.hp, L, f.anchor || 2); }
function fighterDamageForLevel(f, L) {
  return (f.dmg || 0) + (dmgAtkCalc(f.stats.atk, L) - dmgAtkCalc(f.stats.atk, f.anchor || 2));
}
function fighterDefForLevel(f, L) { return statForLevel(f.stats.def, L, f.anchor || 2); }

const DEF_REDUCTION_CAP = 0.60;
function defReductionFrac(defVal) {
  const d = Math.max(0, defVal || 0);
  if (!d) return 0;
  const r = d / (d + 80);
  return r > DEF_REDUCTION_CAP ? DEF_REDUCTION_CAP : r;
}
function applyDefReduction(rawDmg, defVal) {
  const raw = Math.max(0, Math.floor(rawDmg || 0));
  if (!raw) return 0;
  const out = Math.round(raw * (1 - defReductionFrac(defVal)));
  return out < 1 ? 1 : out;
}

// --- Personagens, mapas, drops (constantes aprovadas) ---
const STARTERS = {
  lucas:   { id: 'lucas',   name: 'Lucas',   dmg: 12, anchor: 2, stats: { hp: 46, atk: 48, def: 50 } },
  higor:   { id: 'higor',   name: 'Higor',   dmg: 14, anchor: 2, stats: { hp: 36, atk: 56, def: 41 } },
  larissa: { id: 'larissa', name: 'Larissa', dmg: 10, anchor: 2, stats: { hp: 38, atk: 53, def: 44 } },
  tereza:  { id: 'tereza',  name: 'Tereza',  dmg: 11, anchor: 2, stats: { hp: 43, atk: 49, def: 57 } },
};
// Stats sorteados ±6 por personagem (só jogáveis, na escolha/recruta).
function rollStats(base) {
  const r = () => Math.floor(Math.random() * 13) - 6;
  return { hp: base.hp + r(), atk: base.atk + r(), def: base.def + r() };
}

const MAPS = [
  { id: 'parque', name: 'Cracolândia', level: 1, xp: 27, gold: 42, npcHp: 11, npcDef: 5, dmgMin: 3, dmgMax: 4, drop: { name: 'Soco Inglês', bonus: 15 } },
  { id: 'morumba', name: 'Capão Redondo', level: 1, xp: 27, gold: 42, npcHp: 11, npcDef: 5, dmgMin: 3, dmgMax: 4, drop: { name: 'Canivete', bonus: 18 } },
  { id: 'itaquera', name: 'Paraisópolis', level: 1, xp: 27, gold: 42, npcHp: 11, npcDef: 5, dmgMin: 3, dmgMax: 4, drop: { name: 'Taser', bonus: 22 } },
  { id: 'serra', name: 'Heliópolis', level: 1, xp: 27, gold: 42, npcHp: 11, npcDef: 5, dmgMin: 3, dmgMax: 4, drop: { name: 'Cano de Ferro', bonus: 26 } },
  { id: 'vila', name: 'Jardim Ângela', level: 10, xp: 120, gold: 180, npcHp: 31, npcDef: 17, dmgMin: 10, dmgMax: 13, drop: { name: 'Taco de Sinuca Rachado', bonus: 30 }, ticket: true },
  { id: 'botecos-morumba', name: 'Brasilândia', level: 10, xp: 120, gold: 180, npcHp: 33, npcDef: 13, dmgMin: 10, dmgMax: 12, drop: { name: 'Espeto de Churrasco Enferrujado', bonus: 34 }, ticket: true },
  { id: 'palestra', name: 'Cidade Tiradentes', level: 10, xp: 120, gold: 180, npcHp: 33, npcDef: 14, dmgMin: 7, dmgMax: 9, drop: { name: 'Rolo de Massa Macabro', bonus: 38 }, ticket: true },
  { id: 'bares-itaquera', name: 'Favela do Moinho', level: 10, xp: 120, gold: 180, npcHp: 36, npcDef: 15, dmgMin: 7, dmgMax: 9, drop: { name: 'Garrafa Quebrada de Boteco', bonus: 42 }, ticket: true },
];
// NÃO existe mapa Nv. 15 — só depois do servidor, com 4 mapas (decisão do Lucas).
const BOATE = {
  id: 'boate', level: 15, lockLevel: 20, stayMs: 12 * 60 * 1000,
  npcHp: 42, npcDef: 22, dmgMin: 12, dmgMax: 15, xp: 200, gold: 350,
};
// Recrutas: 6 comuns 3%, 5 incomuns 1,5%, 2 raros 0,8%, 5 ultra-raros 0,2%.
const RECRUIT_CHANCES = { comum: 0.03, incomum: 0.015, raro: 0.008, ultra: 0.002 };
const RECRUIT_TOTAL = 6 * 0.03 + 5 * 0.015 + 2 * 0.008 + 5 * 0.002; // 0,281

const DROP_CHANCE = 1 / 24000;       // por saque (1/12.000 com Luvas)
const TICKET_CHANCE = 1 / 1500;      // por saque em mapa Nv. 10 (1/750 com Luvas)
const POSTO_HEAL_COST = 250;
const POSTO_HEAL_FREE_UNTIL = 15;
const UNEQUIP_COST = 15000;
const VIP_PRICE = 7.50;
const SHOP_BUFFS = [
  { id: 'luvas', name: 'Luvas de Saque', prices: { '1h': 10, '2h': 18, '3h': 25 } },
  // Aura: pacote ÚNICO de 20min por R$ 5,00 (a Boate dura no máximo 20min).
  // Comprar de novo soma +20min — sem pacotes de 1h/2h/3h (decisão do Lucas, 2026-12-07).
  { id: 'aura', name: 'Aura', prices: { '20min': 5 } },
];
// Só Luvas e Aura existem. As categorias vazias criadas sem pedido foram removidas.

// --- Validação de save (o servidor rejeita o que o cliente não poderia ter) ---
function validateSave(save) {
  const errors = [];
  if (!save || typeof save !== 'object') return ['save inválido'];
  if (!STARTERS[save.starterId]) errors.push('starterId inválido');
  if (!Number.isInteger(save.level) || save.level < 2 || save.level > 1000) errors.push('level inválido');
  if (!Number.isInteger(save.xp) || save.xp < 0 || save.xp >= xpNeededForLevel(save.level || 2)) errors.push('xp fora do nível');
  if (typeof save.gold !== 'number' || save.gold < 0 || !Number.isFinite(save.gold)) errors.push('ouro inválido');
  if (typeof save.tickets !== 'number' || save.tickets < 0 || !Number.isInteger(save.tickets)) errors.push('tickets inválidos');
  if (save.vip !== true && save.vip !== false) errors.push('vip inválido');
  // VIP/buffs NUNCA vêm do cliente como "true" gratuito: só o servidor
  // marca vip=true após pagamento (ainda não implementado — Pix depois).
  return errors;
}
function postoHealCost(level) { return level <= POSTO_HEAL_FREE_UNTIL ? 0 : POSTO_HEAL_COST; }

// Sorteios autoritativos (o servidor rola; o cliente só mostra o resultado).
// random() injetável para testes.
function rollDrop(mapId, { luvas = false } = {}, random = Math.random) {
  const map = MAPS.find(m => m.id === mapId);
  if (!map) return { error: 'mapa inválido' };
  const dropChance = luvas ? DROP_CHANCE * 2 : DROP_CHANCE;
  const ticketChance = luvas ? TICKET_CHANCE * 2 : TICKET_CHANCE;
  const out = { drop: null, ticket: false };
  if (random() < dropChance) out.drop = map.drop;
  if (map.ticket && random() < ticketChance) out.ticket = true;
  return out;
}
function canEnterBoate(level, tickets) {
  if (level < BOATE.lockLevel) return { ok: false, reason: 'cadeado Nv. 20' };
  if (tickets < 1) return { ok: false, reason: 'sem ticket' };
  return { ok: true };
}

module.exports = {
  xpTotalForLevel, xpNeededForLevel, dmgAtkCalc, fighterHpForLevel,
  fighterDamageForLevel, fighterDefForLevel, defReductionFrac, applyDefReduction,
  STARTERS, rollStats, MAPS, BOATE, RECRUIT_CHANCES, RECRUIT_TOTAL,
  DROP_CHANCE, TICKET_CHANCE, POSTO_HEAL_COST, POSTO_HEAL_FREE_UNTIL,
  UNEQUIP_COST, VIP_PRICE, SHOP_BUFFS, validateSave, postoHealCost,
  rollDrop, canEnterBoate,
};
