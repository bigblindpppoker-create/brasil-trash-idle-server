// gameRules.js — regras autoritativas do Brasil Trash Idle, as
// mesmas do jogo (index.html). O servidor
// é a autoridade: o cliente propõe eventos, o servidor valida e rola
// drops/tickets/recrutas. Números aprovados pelo Lucas — não mudar
// sem ele pedir. Calibragem de balanceamento de 2026-12-07 (simulação
// Monte Carlo): Boate possível no Nv. 20, ticket 1/1.200, farm Nv. 10
// sem poção com no máximo ~4 mortes, pity de drop e de recruta.
//
// Progressão e catálogos (mesmos do jogo):
//  xpTotalForLevel, dmgAtkCalc, fighterHpForLevel, fighterDamageForLevel,
//  fighterDefForLevel, defReductionFrac, applyDefReduction, MAPS,
//  BOATE_MAP, POSTO_HEAL_COST/FREE_UNTIL, BUFFS, rollDrop,
//  CARAVANA_RECRUITS, POTIONS, REVIVES, rollCaravanaOnExit.
'use strict';

// --- Progressão (mesmo cálculo do jogo; aqui é código de servidor,
// não texto do jogo)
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
  larissa: { id: 'larissa', name: 'Larissa', dmg: 12, anchor: 2, stats: { hp: 38, atk: 53, def: 44 } },
  tereza:  { id: 'tereza',  name: 'Tereza',  dmg: 12, anchor: 2, stats: { hp: 43, atk: 49, def: 57 } },
};
// Stats sorteados ±6 por personagem (só jogáveis, na escolha/recruta).
// Os três deltas nunca são 0 ao mesmo tempo — se cair tudo zero, sorteia de novo.
function rollStats(base) {
  const r = () => Math.floor(Math.random() * 13) - 6;
  let d, out;
  do {
    d = { hp: r(), atk: r(), def: r() };
    out = { hp: base.hp + d.hp, atk: base.atk + d.atk, def: base.def + d.def };
  } while (d.hp === 0 && d.atk === 0 && d.def === 0);
  return out;
}

const MAPS = [
  // Nv. 1 — nivelados: mesma dificuldade e mesma recompensa nos 4.
  // O golpe do inimigo é calculado do ATK dele (enemyDmgRange).
  // Os mapas não guardam mais dmgMin/dmgMax.
  { id: 'parque', name: 'Cracolândia', level: 1, xp: 27, gold: 42, npcHp: 11, npcAtk: 6, npcDef: 5, drop: { name: 'Soco Inglês', bonus: 15 } },
  { id: 'morumba', name: 'Capão Redondo', level: 1, xp: 27, gold: 42, npcHp: 11, npcAtk: 6, npcDef: 5, drop: { name: 'Canivete', bonus: 18 } },
  { id: 'itaquera', name: 'Paraisópolis', level: 1, xp: 27, gold: 42, npcHp: 11, npcAtk: 6, npcDef: 5, drop: { name: 'Taser', bonus: 22 } },
  { id: 'serra', name: 'Heliópolis', level: 1, xp: 27, gold: 42, npcHp: 11, npcAtk: 6, npcDef: 5, drop: { name: 'Cano de Ferro', bonus: 26 } },
  // Nv. 10 — recompensa por dificuldade (calibrado 2026-12-07): o mapa
  // mais difícil dá mais XP/ouro. Moinho (ATK 10, HP 27)
  // 150/225; Brasilândia (ATK 10, HP 25) 140/210; Vila (ATK 8,
  // HP 23) 130/195; Tiradentes (ATK 6, HP 25) 120/180.
  // Viagem Nv. 10→20 sem poção: no máximo ~4 mortes pra qualquer fundador.
  { id: 'vila', name: 'Jardim Ângela', level: 10, xp: 130, gold: 195, npcHp: 23, npcAtk: 8, npcDef: 17, drop: { name: 'Taco de Sinuca Rachado', bonus: 30 }, ticket: true },
  { id: 'botecos-morumba', name: 'Brasilândia', level: 10, xp: 140, gold: 210, npcHp: 25, npcAtk: 10, npcDef: 13, drop: { name: 'Espeto de Churrasco Enferrujado', bonus: 34 }, ticket: true },
  { id: 'palestra', name: 'Cidade Tiradentes', level: 10, xp: 120, gold: 180, npcHp: 25, npcAtk: 6, npcDef: 14, drop: { name: 'Rolo de Massa Macabro', bonus: 38 }, ticket: true },
  { id: 'bares-itaquera', name: 'Favela do Moinho', level: 10, xp: 150, gold: 225, npcHp: 27, npcAtk: 10, npcDef: 16, drop: { name: 'Garrafa Quebrada de Boteco', bonus: 42 }, ticket: true },
];
// NÃO existe mapa Nv. 15 — só depois do servidor, com 4 mapas (decisão do Lucas).
// BOATE (calibrado 2026-12-07): o Segurança é um muro lento — HP 290,
// DEF 22, ATK 3 (calculado do ATK) e golpe lento
// (npcAtkMs 7000: um golpe a cada ~7s). No Nv. 20 o fundador solo
// sobrevive aos 12 min com os level-ups do meio do caminho; com +15 ou
// no Nv. 23 ainda precisa de 7-8 golpes por Segurança: sem one-shot.
// Recompensa 380 XP / 350 ouro por abate rende ~2.800-3.400 XP/min —
// MENOS que o farm Nv. 10 no mesmo nível e gear: o prêmio é o recruta.
const BOATE = {
  id: 'boate', level: 15, lockLevel: 20, stayMs: 12 * 60 * 1000,
  npcHp: 290, npcAtk: 3, npcDef: 22, npcAtkMs: 7000, xp: 380, gold: 350,
};
// Golpe do inimigo, calculado do ATK dele (não é decorativo):
// quanto maior o ATK, mais forte o golpe.
function enemyDmgRange(map) {
  const atk = (map && map.npcAtk != null) ? map.npcAtk : ((map && map.stats && map.stats.atk) || 0);
  const mn = Math.max(1, Math.floor(atk / 2));
  const mx = Math.max(mn, Math.ceil(atk * 2 / 3));
  return { min: mn, max: mx };
}
// Recrutas: 6 comuns 3%, 5 incomuns 1,5%, 2 raros 0,8%, 5 ultra-raros 0,2%.
// Total por saída vitoriosa: 28,1% (56,2% com Aura) — valores confirmados
// pelo Lucas em 2026-12-07 (a rodada de lançamento tinha inflado para 51,5%).
const RECRUIT_CHANCES = { comum: 0.03, incomum: 0.015, raro: 0.008, ultra: 0.002 };
const RECRUIT_TOTAL = 6 * 0.03 + 5 * 0.015 + 2 * 0.008 + 5 * 0.002; // 0,281
const RECRUIT_PITY_EXITS = 5; // pity de recruta: 5 saídas vitoriosas sem recruta -> a próxima garante um

// Catálogo dos 18 recrutas da Boate, igual ao CARAVANA_RECRUITS do
// jogo (só o que o servidor precisa validar/rolar: id, nome, raridade,
// dano-base e stats-base). anchor: 1 — o cliente fixa anchor:1 em
// recruitAsFighter; o servidor antes usava o padrão 2 e calculava
// HP/dano/DEF dos recrutas errado (M7). Recrutas entram no Nv. 10 —
// ver recruitEntryLevel. Poder dos ultras uniformizado no Nv. 10
// (2026-12-07): Baleia DEF 49 (era 65) e Santo atkMs 950 no cliente
// (o servidor não usa atkMs).
const CARAVANA_RARITIES = {
  comum: { label: 'COMUM', chance: 0.03, chanceLabel: '3%' },
  incomum: { label: 'INCOMUM', chance: 0.015, chanceLabel: '1,5%' },
  raro: { label: 'RARO', chance: 0.008, chanceLabel: '0,8%' },
  ultra: { label: 'ULTRA RARO', chance: 0.002, chanceLabel: '0,2%' },
};
const CARAVANA_RECRUITS = [
  { id: 'daniel', name: 'Daniel', rarity: 'comum', dmg: 9, anchor: 1, stats: { hp: 34, atk: 26, def: 18 } },
  { id: 'paulao', name: 'Paulão', rarity: 'comum', dmg: 9, anchor: 1, stats: { hp: 36, atk: 24, def: 22 } },
  { id: 'ana', name: 'Ana', rarity: 'comum', dmg: 8, anchor: 1, stats: { hp: 28, atk: 25, def: 14 } },
  { id: 'roberto', name: 'Roberto', rarity: 'comum', dmg: 8, anchor: 1, stats: { hp: 30, atk: 22, def: 16 } },
  { id: 'tiago', name: 'Tiago', rarity: 'comum', dmg: 9, anchor: 1, stats: { hp: 29, atk: 26, def: 15 } },
  { id: 'wesley', name: 'Wesley', rarity: 'comum', dmg: 9, anchor: 1, stats: { hp: 35, atk: 25, def: 20 } },
  { id: 'juca', name: 'Juca', rarity: 'incomum', dmg: 11, anchor: 1, stats: { hp: 44, atk: 30, def: 28 } },
  { id: 'borges', name: 'Tenente Borges', rarity: 'incomum', dmg: 13, anchor: 1, stats: { hp: 40, atk: 36, def: 24 } },
  { id: 'bete', name: 'Bete', rarity: 'incomum', dmg: 11, anchor: 1, stats: { hp: 38, atk: 32, def: 22 } },
  { id: 'joaobobo', name: 'João Bobo', rarity: 'incomum', dmg: 12, anchor: 1, stats: { hp: 48, atk: 34, def: 26 } },
  { id: 'charles', name: 'Charles', rarity: 'incomum', dmg: 12, anchor: 1, stats: { hp: 46, atk: 35, def: 27 } },
  { id: 'jorge', name: 'Jorge', rarity: 'raro', dmg: 16, anchor: 1, stats: { hp: 58, atk: 42, def: 40 } },
  { id: 'richard', name: 'Richard', rarity: 'raro', dmg: 17, anchor: 1, stats: { hp: 52, atk: 46, def: 34 } },
  { id: 'macaca', name: 'A Macaca', rarity: 'ultra', dmg: 22, anchor: 1, stats: { hp: 70, atk: 58, def: 48 } },
  { id: 'ultra-mancha', name: 'Mancha Verde', rarity: 'ultra', dmg: 12, anchor: 1, stats: { hp: 45, atk: 49, def: 49 } },
  { id: 'ultra-santo', name: 'Santo Paulo', rarity: 'ultra', dmg: 10, anchor: 1, stats: { hp: 39, atk: 52, def: 43 } },
  { id: 'ultra-mosqueteiro', name: 'Mosqueteiro', rarity: 'ultra', dmg: 14, anchor: 1, stats: { hp: 35, atk: 55, def: 40 } },
  { id: 'ultra-baleia', name: 'Baleia', rarity: 'ultra', dmg: 11, anchor: 1, stats: { hp: 44, atk: 48, def: 49 } },
];
const RECRUIT_BY_ID = {};
CARAVANA_RECRUITS.forEach(c => { RECRUIT_BY_ID[c.id] = c; });
// Piso de validação de saves antigos: recrutas entram no Nv. 10.
// (A rodada de lançamento fez os recrutas entrarem no nível do
// fundador, mín. Nv. 20 — revertido em 2026-12-07 a pedido do Lucas:
// os novos recrutas da primeira Boate começam no Nv. 10, como era
// originalmente.)
const BOATE_RECRUIT_LEVEL = 10;
function recruitEntryLevel() { return BOATE_RECRUIT_LEVEL; }
// XP: SÓ o personagem em campo ganha XP — membro no banco não upa
// (decisão do Lucas, 2026-12-06, reafirmada em 2026-12-07; o XP do
// banco, 50% por abate, foi removido em 2026-12-07).

// Poções e revives do Market (nomes exatos do jogo — POTIONS/REVIVES).
const POTION_NAMES = ['Cerveja', 'Whisky', 'Vodka', 'Cachaça', 'Caipirinha', 'Gin'];
const REVIVE_NAMES = ['Água', 'Glicose'];
// Drops reais de mapa (nome -> bônus exato), para validar inventário.
const DROP_BY_NAME = {};
MAPS.forEach(m => { DROP_BY_NAME[m.drop.name] = m.drop.bonus; });

// Stats-base de qualquer personagem jogável (fundador ou recruta).
function catalogStatsFor(id) {
  if (STARTERS[id]) return STARTERS[id].stats;
  if (RECRUIT_BY_ID[id]) return RECRUIT_BY_ID[id].stats;
  return null;
}
function catalogFighterFor(id) {
  if (STARTERS[id]) return STARTERS[id];
  if (RECRUIT_BY_ID[id]) return RECRUIT_BY_ID[id];
  return null;
}

const DROP_CHANCE = 1 / 24000;       // por saque (1/12.000 com Luvas; com pity, até 1/2.000)
const DROP_PITY_STEP = 12000;        // pity: a cada 12.000 saques sem drop, a chance DOBRA
const DROP_PITY_CAP = 1 / 2000;      // teto do pity sem Luvas; com Luvas o teto é 1/1.000
// Chance EFETIVA do drop por saque, com pity e Luvas: a cada 12.000
// saques sem drop a chance dobra (1/24.000 -> 1/12.000 -> 1/6.000 ->
// 1/3.000), com teto de 1/2.000. As Luvas dobram a chance base e o
// teto vira 1/1.000. Na Boate não cai item (só recrutas).
function dropChanceWithPity(sinceDrop, luvas) {
  const steps = Math.floor((sinceDrop || 0) / DROP_PITY_STEP);
  const ch = DROP_CHANCE * Math.pow(2, steps) * (luvas ? 2 : 1);
  const cap = luvas ? 1 / 1000 : DROP_PITY_CAP;
  return Math.min(ch, cap);
}
const TICKET_CHANCE = 1 / 1200;      // por saque em mapa Nv. 10 (1/600 com Luvas) — mudado em 2026-12-07 a pedido do Lucas (era 1/800, fácil demais)
const POSTO_HEAL_COST = 250;
const POSTO_HEAL_FREE_UNTIL = 15;
const UNEQUIP_COST = 15000;
const DEATH_GOLD_LOSS_PCT = 0.05;    // morte tem custo: perde 5% do ouro (sem perder XP)
const VIP_PRICE = 7.50;
const SHOP_BUFFS = [
  { id: 'luvas', name: 'Luvas de Saque', prices: { '1h': 10, '2h': 18, '3h': 25 } },
  // Aura: pacote ÚNICO de 20min por R$ 5,00 (a Boate dura 12 min; os 8 min
  // de sobra se perdem se a Aura for comprada cedo demais).
  // Comprar de novo soma +20min — sem pacotes de 1h/2h/3h (decisão do Lucas, 2026-12-07).
  { id: 'aura', name: 'Aura', prices: { '20min': 5 } },
];
// Só Luvas e Aura existem. As categorias vazias criadas sem pedido foram removidas.
const SHOP_BUFF_IDS = SHOP_BUFFS.map(b => b.id);

// Durações válidas (ms) de cada buff, derivadas das chaves de preço:
// Luvas 1h/2h/3h; Aura só 20min. Usado pelo /api/shop/activate-buff.
function shopBuffDurationsMs(buffId) {
  const b = SHOP_BUFFS.find(x => x.id === buffId);
  if (!b) return [];
  return Object.keys(b.prices).map(k => {
    const m = k.match(/^(\d+)(min|h)$/);
    if (!m) return 0;
    return m[2] === 'min' ? parseInt(m[1], 10) * 60000 : parseInt(m[1], 10) * 3600000;
  }).filter(ms => ms > 0);
}

// --- VIP e buffs: SÓ o servidor marca, com expiração registrada ---
// VIP pago: vipPaidUntil (ms desde a época, null = nunca pagou).
// VIP de teste: vipTrialUntil, no máximo VIP_TRIAL_MS, uma única vez
// por conta (vipTrialUsed) — expira sozinho, sem apagar VIP pago.
// O cliente NUNCA manda esses campos como verdade: o POST /api/save
// ignora os valores do cliente e preserva os do save do servidor.
const VIP_TRIAL_MS = 24 * 3600 * 1000; // trial grátis: 24 h, uma vez por conta
const RMT_PRICE_CAP = 5000; // teto de preço de anúncio em Pix (M12)
// TEMPORÁRIO — teste da noite de 2026-12-07 (Lucas): VIP liberado para
// TODOS os jogadores, sem pagar e sem trial, só para Higor e Larissa
// testarem. Para voltar ao normal (só pago R$ 7,50 + trial 24 h 1x),
// basta trocar VIP_FREE_FOR_ALL para false e fazer Manual Deploy.
// Nenhum preço, trial ou outra regra foi mudado — só esta chave.
const VIP_FREE_FOR_ALL = true;
function vipPaidOrTrial(save, now) {
  now = now || Date.now();
  if (!save || typeof save !== 'object') return false;
  return Boolean(
    (Number.isFinite(save.vipPaidUntil) && save.vipPaidUntil > now) ||
    (Number.isFinite(save.vipTrialUntil) && save.vipTrialUntil > now));
}
function vipActive(save, now) {
  if (VIP_FREE_FOR_ALL) return true;
  return vipPaidOrTrial(save, now);
}
function buffActiveIn(save, buffId, now) {
  now = now || Date.now();
  if (!save || !Array.isArray(save.activeBuffs)) return false;
  return save.activeBuffs.some(b => b && b.id === buffId && Number.isFinite(b.expiresAt) && b.expiresAt > now);
}
// Tira buffs vencidos ou de id desconhecido (nunca confia no cliente).
function pruneBuffs(activeBuffs, now) {
  now = now || Date.now();
  if (!Array.isArray(activeBuffs)) return [];
  return activeBuffs.filter(b => b && SHOP_BUFF_IDS.includes(b.id) && Number.isFinite(b.expiresAt) && b.expiresAt > now);
}

// --- Validação de save (o servidor rejeita o que o cliente não poderia ter) ---
// Rigorosa (G5/G6): hp, kills, equipped/inventory (só drops reais, com o
// bônus exato), poções/revives (só os do Market, com teto), recrutas
// (só os 18 reais, stats dentro do sorteio ±6), charState (só membros
// conhecidos, nível/XP/HP coerentes), buffs (só forma — a origem é o
// servidor, que descarta os do cliente no POST /api/save), mapa e
// lutador em campo. Rejeitar = 400 no POST /api/save.
// Nota: S.level é o nível de QUEM ESTÁ EM CAMPO (o jogo troca ao trocar
// de personagem), não necessariamente o do fundador — por isso o nível
// do fundador é lido de charState[starterId] onde importa. O custo do
// Posto usa o nível MÁXIMO da equipe (fundador + recrutas), não o de
// quem está em campo — ver postoHealCost: quem chama passa o nível
// máximo da equipe.
const MAX_LEVEL = 1000;
const MAX_COUNT = 99999; // teto de poções/revives por tipo (anti-forja)
function validateSave(save, now) {
  const errors = [];
  now = now || Date.now();
  if (!save || typeof save !== 'object' || Array.isArray(save)) return ['save inválido'];
  const isInt = Number.isInteger;
  if (!STARTERS[save.starterId]) errors.push('starterId inválido');
  if (save.name !== undefined && (typeof save.name !== 'string' || save.name.trim().length < 2 || save.name.length > 40)) errors.push('nome inválido');
  if (!isInt(save.level) || save.level < 2 || save.level > MAX_LEVEL) errors.push('level inválido');
  else if (!isInt(save.xp) || save.xp < 0 || save.xp >= xpNeededForLevel(save.level)) errors.push('xp fora do nível');
  if (!isInt(save.gold) || save.gold < 0) errors.push('ouro inválido');
  if (!isInt(save.tickets) || save.tickets < 0) errors.push('tickets inválidos');
  if (save.kills !== undefined && (!isInt(save.kills) || save.kills < 0)) errors.push('kills inválido');
  if (save.bags !== undefined && (!isInt(save.bags) || save.bags < 0)) errors.push('bags inválido');
  if (save.sinceDrop !== undefined && (!isInt(save.sinceDrop) || save.sinceDrop < 0)) errors.push('sinceDrop inválido');
  if (save.recruitPity !== undefined && (!isInt(save.recruitPity) || save.recruitPity < 0)) errors.push('recruitPity inválido');
  // VIP: só a forma é validada aqui — o valor que vale é o do servidor.
  if (save.vip !== undefined && typeof save.vip !== 'boolean') errors.push('vip inválido');
  ['vipPaidUntil', 'vipTrialUntil'].forEach(f => {
    if (save[f] !== undefined && save[f] !== null && (!Number.isFinite(save[f]) || save[f] < 0)) errors.push(f + ' inválido');
  });
  if (save.vipTrialUsed !== undefined && typeof save.vipTrialUsed !== 'boolean') errors.push('vipTrialUsed inválido');
  // Drops: nome real de mapa + bônus exato. Equipar o mesmo item 2x no
  // mesmo personagem é bloqueado (regra do jogo); na mochila pode repetir.
  function checkItems(list, label, unique) {
    if (list === undefined) return;
    if (!Array.isArray(list)) { errors.push(label + ' inválido'); return; }
    const seen = new Set();
    list.forEach(it => {
      if (!it || typeof it !== 'object' || typeof it.name !== 'string' || DROP_BY_NAME[it.name] === undefined) {
        errors.push(label + ' com item desconhecido: ' + (it && it.name));
        return;
      }
      if (it.bonus !== DROP_BY_NAME[it.name]) errors.push(label + ' com bônus forjado: ' + it.name);
      if (unique) {
        if (seen.has(it.name)) errors.push(label + ' com item duplicado: ' + it.name);
        seen.add(it.name);
      }
    });
  }
  checkItems(save.equipped, 'equipped', true);
  checkItems(save.inventory, 'inventory', false);
  // Poções/revives: só os nomes do Market, quantidade inteira com teto.
  function checkCounts(obj, names, label) {
    if (obj === undefined) return;
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) { errors.push(label + ' inválido'); return; }
    Object.keys(obj).forEach(k => {
      if (!names.includes(k)) errors.push(label + ' desconhecido: ' + k);
      else if (!isInt(obj[k]) || obj[k] < 0 || obj[k] > MAX_COUNT) errors.push(label + ' com quantidade inválida: ' + k);
    });
  }
  checkCounts(save.potions, POTION_NAMES, 'potions');
  checkCounts(save.revives, REVIVE_NAMES, 'revives');
  // Recrutas: só os 18 reais, sem repetir, nível de entrada Nv. 10
  // (ver recruitEntryLevel).
  const ownedRecruitIds = new Set();
  if (save.recruits !== undefined) {
    if (!Array.isArray(save.recruits)) errors.push('recruits inválido');
    else {
      if (save.recruits.length > CARAVANA_RECRUITS.length) errors.push('recruits demais');
      save.recruits.forEach(r => {
        if (!r || typeof r.id !== 'string' || !RECRUIT_BY_ID[r.id]) { errors.push('recruta desconhecido: ' + (r && r.id)); return; }
        if (ownedRecruitIds.has(r.id)) errors.push('recruta duplicado: ' + r.id);
        ownedRecruitIds.add(r.id);
        if (r.level !== undefined && (!isInt(r.level) || r.level < BOATE_RECRUIT_LEVEL || r.level > MAX_LEVEL)) errors.push('nível de recruta inválido: ' + r.id);
      });
    }
  }
  // Reserva (bolsa de personagens): recrutas que entraram com a equipe
  // cheia (5/5) e ficaram guardados na bolsa — não ocupam slot da
  // equipe na esquerda e não entram em campo. Só os 18 reais, sem
  // repetir e sem repetir alguém que já está na equipe.
  if (save.reserve !== undefined) {
    if (!Array.isArray(save.reserve)) errors.push('reserve inválido');
    else {
      if (save.reserve.length > CARAVANA_RECRUITS.length) errors.push('reserve demais');
      save.reserve.forEach(r => {
        if (!r || typeof r.id !== 'string' || !RECRUIT_BY_ID[r.id]) { errors.push('reserva desconhecida: ' + (r && r.id)); return; }
        if (ownedRecruitIds.has(r.id)) errors.push('personagem duplicado (equipe e bolsa): ' + r.id);
        ownedRecruitIds.add(r.id);
        if (r.level !== undefined && (!isInt(r.level) || r.level < BOATE_RECRUIT_LEVEL || r.level > MAX_LEVEL)) errors.push('nível de reserva inválido: ' + r.id);
      });
    }
  }
  // charState: só fundadores/recrutas conhecidos; sorteio ±6 por stat;
  // nível/XP coerentes; HP dentro do máximo do nível (com os stats sorteados).
  const cs = save.charState;
  if (cs !== undefined && (!cs || typeof cs !== 'object' || Array.isArray(cs))) errors.push('charState inválido');
  else if (cs) {
    Object.keys(cs).forEach(id => {
      const base = catalogStatsFor(id);
      if (!base) { errors.push('charState de personagem desconhecido: ' + id); return; }
      const st = cs[id];
      if (!st || typeof st !== 'object') { errors.push('charState inválido: ' + id); return; }
      const isRecruit = Boolean(RECRUIT_BY_ID[id]);
      const minLevel = isRecruit ? BOATE_RECRUIT_LEVEL : 2;
      const lvl = isInt(st.level) ? st.level : minLevel;
      if (st.level !== undefined && (!isInt(st.level) || st.level < minLevel || st.level > MAX_LEVEL)) errors.push('nível inválido: ' + id);
      if (st.xp !== undefined && (!isInt(st.xp) || st.xp < 0 || st.xp >= xpNeededForLevel(lvl))) errors.push('xp inválido: ' + id);
      if (st.rolledStats !== undefined) {
        const rs = st.rolledStats;
        if (!rs || typeof rs !== 'object') errors.push('rolledStats inválido: ' + id);
        else ['hp', 'atk', 'def'].forEach(k => {
          if (!isInt(rs[k]) || rs[k] < 1 || Math.abs(rs[k] - base[k]) > 6) errors.push('rolledStats fora do ±6: ' + id + '.' + k);
        });
      }
      if (st.hp !== undefined && st.hp !== null) {
        const rolled = (st.rolledStats && isInt(st.rolledStats.hp)) ? st.rolledStats : base;
        const maxHp = fighterHpForLevel({ stats: rolled, anchor: isRecruit ? 1 : 2 }, lvl);
        if (typeof st.hp !== 'number' || !Number.isFinite(st.hp) || st.hp < 0 || st.hp > maxHp) errors.push('hp inválido: ' + id);
      }
    });
  }
  // Recruta pendente da Boate (só o sorteio do servidor cria): id real
  // + stats sorteados dentro do ±6 da base.
  if (save.pendingRecruit !== undefined && save.pendingRecruit !== null) {
    const p = save.pendingRecruit;
    const base = (p && typeof p.id === 'string') ? RECRUIT_BY_ID[p.id] : null;
    if (!p || typeof p !== 'object' || !base) errors.push('pendingRecruit inválido');
    else if (p.rolledStats) {
      ['hp', 'atk', 'def'].forEach(k => {
        if (!isInt(p.rolledStats[k]) || Math.abs(p.rolledStats[k] - base.stats[k]) > 6) errors.push('pendingRecruit fora do ±6: ' + k);
      });
    }
  }
  // Buffs: só a forma (id conhecido + expiração numérica). A origem é o
  // servidor: o POST /api/save descarta os buffs do cliente e usa os do
  // save guardado — um buff forjado aqui nunca vira buff de verdade.
  if (save.activeBuffs !== undefined) {
    if (!Array.isArray(save.activeBuffs)) errors.push('activeBuffs inválido');
    else save.activeBuffs.forEach(b => {
      if (!b || !SHOP_BUFF_IDS.includes(b.id) || !Number.isFinite(b.expiresAt)) errors.push('buff inválido');
    });
  }
  if (save.buffs !== undefined && (!save.buffs || typeof save.buffs !== 'object' || Array.isArray(save.buffs))) errors.push('buffs inválido');
  else if (save.buffs) {
    Object.keys(save.buffs).forEach(k => {
      if (!SHOP_BUFF_IDS.includes(k)) errors.push('buff desconhecido: ' + k);
      else if (!isInt(save.buffs[k]) || save.buffs[k] < 0) errors.push('buff com contagem inválida: ' + k);
    });
  }
  // Mapa: só mapa de farm conhecido ou a Boate. Lutador em campo: só o
  // fundador ou um recruta da equipe.
  if (save.map !== undefined && save.map !== null) {
    const mid = save.map && save.map.id;
    if (typeof mid !== 'string' || (!MAPS.some(m => m.id === mid) && mid !== 'boate')) errors.push('mapa inválido');
  }
  if (save.fighter !== undefined && save.fighter !== null) {
    const fid = save.fighter && save.fighter.id;
    if (typeof fid !== 'string') errors.push('fighter inválido');
    else if (fid !== save.starterId && !ownedRecruitIds.has(fid)) errors.push('fighter fora da equipe');
  }
  // HP em campo (null = cheio): dentro do máximo do lutador em campo.
  if (save.hp !== undefined && save.hp !== null) {
    const fid = save.fighter && save.fighter.id;
    const base = fid ? catalogStatsFor(fid) : null;
    if (fid && base) {
      const st = cs && cs[fid];
      const rolled = (st && st.rolledStats && isInt(st.rolledStats.hp)) ? st.rolledStats : base;
      const lvl = (st && isInt(st.level)) ? st.level : save.level;
      const maxHp = fighterHpForLevel({ stats: rolled, anchor: RECRUIT_BY_ID[fid] ? 1 : 2 }, lvl);
      if (typeof save.hp !== 'number' || !Number.isFinite(save.hp) || save.hp < 0 || save.hp > maxHp) errors.push('hp em campo inválido');
    } else if (typeof save.hp !== 'number' || save.hp < 0) errors.push('hp em campo inválido');
  }
  return errors;
}
// Custo da cura do Posto: quem chama passa o nível MÁXIMO da equipe
// (fundador + recrutas) — a cura é da equipe toda, então trocar pro
// recruta mais fraco antes de curar não abaixa o preço. Grátis até o
// nível máximo da equipe ser 15; 250 de ouro depois disso. O Soro
// Fisiológico só aparece quando o jogador não tem ouro E não tem
// poções/revives que, vendidos, cubram a cura (regra do cliente).
function postoHealCost(level) { return level <= POSTO_HEAL_FREE_UNTIL ? 0 : POSTO_HEAL_COST; }

// --- NÍVEL DA MÁFIA (decisão do Lucas, 2026-12-08) ---
// Nível da máfia = soma do XP TOTAL de todos os membros da equipe —
// cada membro contribui com xpTotalForLevel(nível dele) + XP dentro do
// nível atual. Só quem já foi a campo acumula XP além do nível de
// entrada (fundador entra no Nv. 2, recruta no Nv. 10), então o total
// reflete o farm da equipe inteira, não de um boneco só. O nível da
// máfia é o nível cuja XP total o total atinge: o maior L com
// xpTotalForLevel(L) <= totalXp (mesma curva dos personagens).
// Quem está em campo usa S.level/S.xp do save (valores vivos); os
// outros usam o charState guardado de cada um.
const MAFIA_LEVEL_ANNOUNCE_MIN = 35;
function mafiaTotalXp(save) {
  if (!save || typeof save !== 'object') return 0;
  const cs = (save.charState && typeof save.charState === 'object') ? save.charState : {};
  const fieldId = save.fighter && save.fighter.id;
  const ids = [];
  if (save.starterId) ids.push(save.starterId);
  (Array.isArray(save.recruits) ? save.recruits : []).forEach(r => { if (r && r.id && ids.indexOf(r.id) < 0) ids.push(r.id); });
  let total = 0;
  ids.forEach(id => {
    let lvl, xp;
    if (id === fieldId && Number.isInteger(save.level)) {
      lvl = save.level;
      xp = Number.isInteger(save.xp) ? save.xp : 0;
    } else {
      const st = cs[id] || {};
      lvl = Number.isInteger(st.level) ? st.level : (id === save.starterId ? 2 : BOATE_RECRUIT_LEVEL);
      xp = Number.isInteger(st.xp) ? st.xp : 0;
    }
    total += xpTotalForLevel(lvl) + xp;
  });
  return total;
}
function mafiaLevelFromTotalXp(totalXp) {
  let L = 1;
  while (L < MAX_LEVEL && xpTotalForLevel(L + 1) <= (totalXp || 0)) L++;
  return L;
}
function mafiaLevel(save) { return mafiaLevelFromTotalXp(mafiaTotalXp(save)); }
// Total de personagens do jogador: fundador + equipe + bolsa.
// A equipe trava em 5 (fundador + 4) — quem entra com a equipe cheia
// vai pra bolsa (save.reserve) e não ocupa slot na esquerda.
function totalOwned(save) {
  if (!save || typeof save !== 'object') return 0;
  const recruits = Array.isArray(save.recruits) ? save.recruits.length : 0;
  const reserve = Array.isArray(save.reserve) ? save.reserve.length : 0;
  // Equipe = fundador (sempre 1 num save com fundador) + recrutas.
  return 1 + recruits + reserve;
}
// Regra de anúncio do RMT (decisão do Lucas, 2026-12-08): para anunciar
// precisa (a) nível da máfia 35 ou mais e (b) equipe fechada com 5
// bonecos (fundador + 4). Para anunciar um MEMBRO, precisa ainda (c)
// ter pelo menos 6 personagens no total — equipe de 5 + 1 na bolsa:
// depois de vender o 6º, sobram 5; pra vender de novo precisa ganhar
// +1 na Boate. Para anunciar um ITEM, basta (a) e (b): o item sai da
// mochila e não tira boneco nenhum. A compra não tem essa regra.
function canAnnounceRmt(save, kind) {
  const ml = mafiaLevel(save);
  const teamSize = 1 + (Array.isArray(save.recruits) ? save.recruits.length : 0);
  const owned = totalOwned(save);
  const missing = [];
  if (ml < MAFIA_LEVEL_ANNOUNCE_MIN) missing.push('nível da máfia ' + ml + ' (precisa do Nv. ' + MAFIA_LEVEL_ANNOUNCE_MIN + ')');
  if (teamSize < 5) missing.push('equipe incompleta (' + teamSize + '/5)');
  if (kind === 'member' && owned < 6) missing.push('só ' + owned + ' personagens no total (precisa de 6: equipe 5 + 1 na bolsa)');
  return { ok: missing.length === 0, mafiaLevel: ml, mafiaTotalXp: mafiaTotalXp(save), teamSize, totalOwned: owned, missing };
}

// Sorteios autoritativos (o servidor rola; o cliente só mostra o resultado).
// random() injetável para testes.
function rollDrop(mapId, { luvas = false, sinceDrop = 0 } = {}, random = Math.random) {
  const map = MAPS.find(m => m.id === mapId);
  if (!map) return { error: 'mapa inválido' };
  const dropChance = dropChanceWithPity(sinceDrop, luvas);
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
// Sorteio de recruta na saída vitoriosa da Boate — mesma conta do jogo
// (rollCaravanaOnExit): só quem ainda não está na equipe entra no pool;
// com Aura ativa, TODAS as chances dobram (28,1% -> 56,2%). O teto de
// 95% no total nunca dispara com essas chances (é só segurança, como
// no cliente). PITY: recruitPity conta as saídas
// vitoriosas seguidas sem recruta — com 4, a próxima saída é GARANTIDA
// (a 5ª sem recruta). O retorno traz o contador atualizado (0 quando
// alguém aparece, +1 quando ninguém aparece): quem chama deve guardar
// o valor no save (save.recruitPity) e passar na próxima saída.
// random() injetável para testes.
function rollRecruit(ownedIds, { aura = false, recruitPity = 0 } = {}, random = Math.random) {
  const owned = new Set(ownedIds || []);
  const pool = CARAVANA_RECRUITS.filter(c => !owned.has(c.id));
  if (!pool.length) return { recruit: null, reason: 'coleção completa', recruitPity };
  const mult = aura ? 2 : 1;
  let total = 0;
  pool.forEach(c => { total += RECRUIT_CHANCES[c.rarity] * mult; });
  if (total > 0.95) total = 0.95;
  const guaranteed = (recruitPity || 0) >= RECRUIT_PITY_EXITS - 1;
  if (!guaranteed && random() >= total) return { recruit: null, aura, guaranteed: false, recruitPity: (recruitPity || 0) + 1 };
  const pick = random() * total;
  let acc = 0;
  for (const c of pool) {
    acc += RECRUIT_CHANCES[c.rarity] * mult;
    if (pick < acc) return { recruit: c, aura, guaranteed, recruitPity: 0 };
  }
  return { recruit: pool[pool.length - 1], aura, guaranteed, recruitPity: 0 };
}

module.exports = {
  xpTotalForLevel, xpNeededForLevel, dmgAtkCalc, fighterHpForLevel,
  fighterDamageForLevel, fighterDefForLevel, defReductionFrac, applyDefReduction,
  enemyDmgRange,
  STARTERS, rollStats, MAPS, BOATE, RECRUIT_CHANCES, RECRUIT_TOTAL,
  CARAVANA_RECRUITS, RECRUIT_BY_ID, CARAVANA_RARITIES, BOATE_RECRUIT_LEVEL,
  recruitEntryLevel, RECRUIT_PITY_EXITS,
  POTION_NAMES, REVIVE_NAMES, DROP_BY_NAME, catalogStatsFor, catalogFighterFor,
  DROP_CHANCE, DROP_PITY_STEP, DROP_PITY_CAP, dropChanceWithPity,
  TICKET_CHANCE, POSTO_HEAL_COST, POSTO_HEAL_FREE_UNTIL,
  UNEQUIP_COST, DEATH_GOLD_LOSS_PCT, VIP_PRICE, VIP_TRIAL_MS, RMT_PRICE_CAP,
  SHOP_BUFFS, SHOP_BUFF_IDS, shopBuffDurationsMs, vipActive, vipPaidOrTrial, VIP_FREE_FOR_ALL, buffActiveIn, pruneBuffs,
  validateSave, postoHealCost,
  MAFIA_LEVEL_ANNOUNCE_MIN, mafiaTotalXp, mafiaLevelFromTotalXp, mafiaLevel, canAnnounceRmt, totalOwned,
  rollDrop, rollRecruit, canEnterBoate,
};
