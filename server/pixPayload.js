// pixPayload.js — monta o payload EMV (BR Code) do Pix para a compra
// no RMT e o CRC16-CCITT dele. A chave Pix (PIX_KEY) só existe no
// servidor e só entra no payload; nunca é devolvida em texto visível
// ao cliente — o que o comprador vê é o QR Code e o código copia-e-cola.
'use strict';

// CRC16-CCITT (polinômio 0x1021, init 0xFFFF). Vetor conhecido:
// crc16('123456789') = 0x29B1.
function crc16Ccitt(str) {
  let crc = 0xFFFF;
  for (let i = 0; i < str.length; i++) {
    crc ^= (str.charCodeAt(i) << 8);
    for (let j = 0; j < 8; j++) {
      crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) : (crc << 1);
      crc &= 0xFFFF;
    }
  }
  return crc;
}

function emv(id, value) {
  return id + String(value.length).padStart(2, '0') + value;
}

// Monta o BR Code. `opts`: { pixKey, amount (número, R$), txid,
// merchantName (máx. 25), merchantCity (máx. 15) }.
// Campos: 00 payload format "01"; 26 merchant account (00 "br.gov.bcb.pix"
// + 01 chave); 52 MCC "0000"; 53 moeda "986" (BRL); 54 valor; 58 "BR";
// 59 nome; 60 cidade; 62 dados adicionais (05 txid); 63 CRC16.
function buildPixPayload(opts) {
  const pixKey = String(opts.pixKey || '').trim();
  if (!pixKey) throw new Error('chave Pix não configurada');
  const amount = Number(opts.amount);
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('valor inválido');
  const txid = String(opts.txid || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 25) || 'BTI';
  const merchantName = String(opts.merchantName || 'BRASIL TRASH IDLE').slice(0, 25);
  const merchantCity = String(opts.merchantCity || 'SAO PAULO').slice(0, 15);
  const gui = emv('00', 'br.gov.bcb.pix') + emv('01', pixKey);
  let payload = '';
  payload += emv('00', '01');
  payload += emv('26', gui);
  payload += emv('52', '0000');
  payload += emv('53', '986');
  payload += emv('54', amount.toFixed(2));
  payload += emv('58', 'BR');
  payload += emv('59', merchantName);
  payload += emv('60', merchantCity);
  payload += emv('62', emv('05', txid));
  payload += '6304';
  const crc = crc16Ccitt(payload).toString(16).toUpperCase().padStart(4, '0');
  return payload + crc;
}

module.exports = { crc16Ccitt, buildPixPayload };
