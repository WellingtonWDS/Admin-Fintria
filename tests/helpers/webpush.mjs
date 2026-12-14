// Lado do navegador do Web Push, só para os testes: chaves de um "navegador" e decifra (RFC 8291).
import assert from "node:assert/strict";
import { createDecipheriv, createECDH, createHmac, randomBytes } from "node:crypto";
import { b64url } from "../../server/webpush.js";

const hmac = (k, d) => createHmac("sha256", k).update(d).digest();
export function decifrar(corpo, ua, auth) {
  const salt = corpo.subarray(0, 16);
  const idlen = corpo[20];
  const asPublic = corpo.subarray(21, 21 + idlen);
  const dados = corpo.subarray(21 + idlen);
  const prkKey = hmac(auth, ua.computeSecret(asPublic));
  const ikm = hmac(prkKey, Buffer.concat([Buffer.from("WebPush: info\0"), ua.getPublicKey(), asPublic, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01")).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from("Content-Encoding: nonce\0\x01")).subarray(0, 12);
  const d = createDecipheriv("aes-128-gcm", cek, nonce);
  d.setAuthTag(dados.subarray(-16));
  const claro = Buffer.concat([d.update(dados.subarray(0, -16)), d.final()]);
  assert.equal(claro.at(-1), 2, "delimitador do último registro");
  return claro.subarray(0, -1).toString("utf8");
}
export function navegador(endpoint = "https://push.exemplo.test/envio/abc") {
  const ua = createECDH("prime256v1");
  ua.generateKeys();
  const auth = randomBytes(16);
  return { ua, auth, inscricao: { endpoint, p256dh: b64url(ua.getPublicKey()), auth: b64url(auth) } };
}
export function chavesVapid() {
  const k = createECDH("prime256v1");
  k.generateKeys();
  let d = k.getPrivateKey();
  if (d.length < 32) d = Buffer.concat([Buffer.alloc(32 - d.length), d]);
  return { k, env: { VAPID_PUBLIC_KEY: b64url(k.getPublicKey()), VAPID_PRIVATE_KEY: b64url(d), VAPID_SUBJECT: "mailto:contato@exemplo.test" } };
}

