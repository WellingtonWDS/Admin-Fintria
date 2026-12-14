// Web Push (avisos no navegador) sem bibliotecas externas: criptografia do conteúdo
// (RFC 8291, "aes128gcm") e identificação do servidor (VAPID, RFC 8292).
// Chaves: VAPID_PUBLIC_KEY e VAPID_PRIVATE_KEY (gere com `npm run vapid`) e VAPID_SUBJECT
// (mailto: ou https: de contato; se faltar, usa APP_ORIGIN).
import { createCipheriv, createECDH, createHmac, createPrivateKey, randomBytes, sign } from "node:crypto";

export const b64url = (buf) => Buffer.from(buf).toString("base64url");
export const deB64url = (txt) => Buffer.from(String(txt), "base64url");
const hmac = (chave, dados) => createHmac("sha256", chave).update(dados).digest();

export function vapidConfigurado(env) {
  return !!(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY && (env.VAPID_SUBJECT || env.APP_ORIGIN));
}

// Cifra o conteúdo para a inscrição { p256dh, auth } (um único registro).
export function cifrar(texto, { p256dh, auth }, { salt = randomBytes(16), ecdh = null } = {}) {
  const uaPublic = deB64url(p256dh);
  const segredo = deB64url(auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 4 || segredo.length !== 16) throw new Error("Inscrição de aviso inválida.");
  const local = ecdh || createECDH("prime256v1");
  if (!ecdh) local.generateKeys();
  const asPublic = local.getPublicKey();
  const compartilhado = local.computeSecret(uaPublic);
  const prkKey = hmac(segredo, compartilhado);
  const ikm = hmac(prkKey, Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01")).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from("Content-Encoding: nonce\0\x01")).subarray(0, 12);
  const cifra = createCipheriv("aes-128-gcm", cek, nonce);
  const corpo = Buffer.concat([cifra.update(Buffer.concat([Buffer.from(texto, "utf8"), Buffer.from([2])])), cifra.final(), cifra.getAuthTag()]);
  const rs = Buffer.alloc(4);
  rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, corpo]);
}

// Cabeçalho Authorization do VAPID para o serviço de push do endereço.
export function vapid(endpoint, env, agora = Date.now()) {
  const pub = deB64url(env.VAPID_PUBLIC_KEY);
  if (pub.length !== 65) throw new Error("VAPID_PUBLIC_KEY inválida.");
  const chave = createPrivateKey({
    key: { kty: "EC", crv: "P-256", d: env.VAPID_PRIVATE_KEY, x: b64url(pub.subarray(1, 33)), y: b64url(pub.subarray(33, 65)) },
    format: "jwk",
  });
  const cab = b64url(JSON.stringify({ typ: "JWT", alg: "ES256" }));
  const dados = b64url(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(agora / 1000) + 12 * 3600, sub: env.VAPID_SUBJECT || env.APP_ORIGIN }));
  const assinatura = sign("sha256", Buffer.from(`${cab}.${dados}`), { key: chave, dsaEncoding: "ieee-p1363" });
  return `vapid t=${cab}.${dados}.${b64url(assinatura)}, k=${env.VAPID_PUBLIC_KEY}`;
}

// Envia um aviso. mensagem: { title, body, url, tag }. Devolve { ok, gone, status }.
// gone = a inscrição não vale mais (o navegador saiu ou a pessoa bloqueou): pode apagar.
export async function enviarPush(inscricao, mensagem, env, { fetchImpl = fetch, now = Date.now, ttl = 4 * 3600 } = {}) {
  const url = new URL(inscricao.endpoint);
  if (url.protocol !== "https:") return { ok: false, gone: true, status: 0 };
  try {
    const r = await fetchImpl(inscricao.endpoint, {
      method: "POST",
      headers: {
        Authorization: vapid(inscricao.endpoint, env, now()),
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: String(ttl),
        Urgency: "normal",
        ...(mensagem.tag ? { Topic: b64url(String(mensagem.tag)).slice(0, 32) } : {}),
      },
      body: cifrar(JSON.stringify(mensagem), inscricao),
      signal: AbortSignal.timeout(10000),
    });
    return { ok: r.status >= 200 && r.status < 300, gone: r.status === 404 || r.status === 410, status: r.status };
  } catch {
    return { ok: false, gone: false, status: 0 };
  }
}
