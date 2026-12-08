// Teste: botões da EQUIPE cabem na barra + ícones Shop/Bolsa em pixel art.
// Checagens estáticas no game/index.html (sem navegador).
"use strict";
const fs = require("fs");
const path = require("path");
const html = fs.readFileSync(path.join(__dirname, "..", "game", "index.html"), "utf8");
function assert(c, msg) { if (!c) { console.error("FALHOU: " + msg); process.exit(1); } }

// 1) Botões da EQUIPE numa 2ª linha compacta da barra
assert(html.includes(".team-actions{flex:1 1 100%;display:flex;gap:6px"), "team-actions (2a linha da barra) não existe");
assert(html.includes(".team-actions .btn{flex:1;min-width:0;min-height:28px;padding:5px 6px;font-size:11px"), "botões da EQUIPE não estão compactos (28px/11px)");
assert(html.includes("team-actions") && html.includes("actionsHtml"), "renderTeam não monta a div .team-actions");
assert(html.includes("team-switch-btn"), "botão Ir pra campo sumiu");
assert(html.includes("team-bag-btn"), "botão Bolsa da equipe sumiu");
// selo EM CAMPO continua na 1ª linha, não foi pra linha de ações
assert(html.includes("'<span class=\"team-tag\">EM CAMPO</span>'"), "selo EM CAMPO sumiu");

// 2) Shop: lojinha em pixel art (toldo listrado + porta + janelas), sem o ícone antigo
const shop = html.match(/id="navShopBtn"[^>]*>([\s\S]*?)<\/button>/);
assert(shop, "navShopBtn não achado");
assert(shop[1].includes("<svg"), "Shop sem SVG em pixel art");
assert(shop[1].includes("#dc2626") && shop[1].includes("#fef3c7"), "toldo listrado da lojinha não encontrado");
assert(shop[1].includes("#78350f"), "porta da lojinha não encontrada");
assert(shop[1].includes("#38bdf8"), "janelas da lojinha não encontradas");

// 3) Bolsa (menu de cima): mochila em pixel art, sem emoji genérico
const bag = html.match(/id="navBagBtn"[^>]*>([\s\S]*?)<\/button>/);
assert(bag, "navBagBtn não achado");
assert(bag[1].includes("<svg"), "Bolsa sem SVG em pixel art");
assert(!bag[1].includes("🎒"), "Bolsa ainda usa emoji 🎒 no menu de cima");
assert(bag[1].includes("#92400e") && bag[1].includes("#f59e0b"), "mochila (corpo + bolso) não encontrada");
// botão Bolsa da equipe também usa a mochila em SVG, não emoji
assert(!html.includes("team-bag-btn") || !/team-bag-btn[^<]*🎒/.test(html), "botão Bolsa da equipe ainda usa emoji");
assert(html.includes("bagSvg"), "SVG da mochila no botão da equipe não existe");

console.log("test-team-icons: OK");
