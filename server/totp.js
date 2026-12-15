// Verificação em duas etapas: TOTP (RFC 6238: HMAC-SHA1, 30 s, 6 dígitos), compatível com
// Google Authenticator, Microsoft Authenticator, Authy, 1Password etc.
// Códigos de recuperação: 10 por pessoa, 10 caracteres cada; o banco guarda só o SHA-256.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import qrcode from "qrcode-generator";

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export const PASSO = 30;
export const EMISSOR = "Fintria Admin";

export function base32(bytes) {
  let bits = 0;
  let valor = 0;
  let out = "";
  for (const b of bytes) {
    valor = (valor << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32[(valor >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(valor << (5 - bits)) & 31];
  return out;
}

export function deBase32(texto) {
  const limpo = String(texto).toUpperCase().replace(/[\s=-]/g, "");
  let bits = 0;
  let valor = 0;
  const out = [];
  for (const c of limpo) {
    const i = B32.indexOf(c);
    if (i < 0) throw new Error("base32 inválido");
    valor = (valor << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((valor >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export const novoSegredo = () => base32(randomBytes(20));

export function codigoDoPasso(segredo, passo, digitos = 6) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(passo));
  const h = createHmac("sha1", deBase32(segredo)).update(msg).digest();
  const o = h[h.length - 1] & 15;
  const n = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 10 ** digitos).padStart(digitos, "0");
}

export const passoAtual = (agoraMs) => Math.floor(agoraMs / 1000 / PASSO);

// Confere o código aceitando um passo antes ou depois (relógio do celular um pouco diferente).
// Devolve o passo que bateu (para o banco recusar o mesmo código de novo) ou null.
export function conferirCodigo(segredo, codigo, agoraMs, ultimoPasso = 0) {
  const c = String(codigo ?? "").replace(/\s/g, "");
  if (!/^\d{6}$/.test(c)) return null;
  const atual = passoAtual(agoraMs);
  for (const p of [atual - 1, atual, atual + 1]) {
    if (p <= ultimoPasso) continue;
    const esperado = Buffer.from(codigoDoPasso(segredo, p));
    if (timingSafeEqual(esperado, Buffer.from(c))) return p;
  }
  return null;
}

// Códigos de recuperação: XXXXX-XXXXX (letras A-Z e dígitos 2 a 7).
export function novosCodigosRecuperacao(qtd = 10) {
  return Array.from({ length: qtd }, () => {
    const s = base32(randomBytes(7)).slice(0, 10);
    return `${s.slice(0, 5)}-${s.slice(5)}`;
  });
}

// Aceita 0 por O, 1 por I e 8 por B (fáceis de confundir ao copiar à mão).
export const normalizarRecuperacao = (codigo) =>
  String(codigo ?? "").toUpperCase().replace(/0/g, "O").replace(/1/g, "I").replace(/8/g, "B").replace(/[^A-Z2-7]/g, "");
export const hashRecuperacao = (codigo) => createHash("sha256").update(normalizarRecuperacao(codigo)).digest("hex");
export const pareceRecuperacao = (codigo) => normalizarRecuperacao(codigo).length === 10;

export function enderecoOtp(segredo, email) {
  const rotulo = encodeURIComponent(`${EMISSOR}:${email}`);
  return `otpauth://totp/${rotulo}?secret=${segredo}&issuer=${encodeURIComponent(EMISSOR)}&algorithm=SHA1&digits=6&period=${PASSO}`;
}

// QR code como matriz de 0/1 (a tela desenha em SVG, sem innerHTML).
export function matrizQr(texto) {
  const q = qrcode(0, "M");
  q.addData(texto);
  q.make();
  const n = q.getModuleCount();
  const linhas = [];
  for (let y = 0; y < n; y++) {
    let l = "";
    for (let x = 0; x < n; x++) l += q.isDark(y, x) ? "1" : "0";
    linhas.push(l);
  }
  return linhas;
}
