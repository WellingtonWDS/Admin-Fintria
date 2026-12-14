// Web Push: o conteúdo cifrado abre com a chave do navegador e a assinatura VAPID confere.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createECDH, createPublicKey, verify } from "node:crypto";
import { b64url, cifrar, enviarPush, vapid, vapidConfigurado } from "../../server/webpush.js";
import { chavesVapid, decifrar, navegador } from "../helpers/webpush.mjs";

test("conteúdo cifrado (aes128gcm) abre do lado do navegador", () => {
  const { ua, auth, inscricao } = navegador();
  const msg = JSON.stringify({ title: "Cronômetro ligado há 3 horas", body: "Ainda está na Padaria Exemplo?" });
  const corpo = cifrar(msg, inscricao);
  assert.equal(corpo.readUInt32BE(16), 4096);
  assert.equal(decifrar(corpo, ua, auth), msg);
  assert.throws(() => cifrar("x", { p256dh: "abc", auth: "def" }), /inválida/);
});

test("VAPID: assinatura ES256 confere e o público é a origem do serviço", () => {
  const { k, env } = chavesVapid();
  assert.equal(vapidConfigurado(env), true);
  assert.equal(vapidConfigurado({}), false);
  const h = vapid("https://fcm.googleapis.com/fcm/send/xyz", env, Date.UTC(2026, 0, 1));
  const [, t, kk] = h.match(/^vapid t=([^,]+), k=(.+)$/);
  assert.equal(kk, env.VAPID_PUBLIC_KEY);
  const [a, b, s] = t.split(".");
  const dados = JSON.parse(Buffer.from(b, "base64url"));
  assert.equal(dados.aud, "https://fcm.googleapis.com");
  assert.equal(dados.sub, "mailto:contato@exemplo.test");
  assert.equal(dados.exp, Date.UTC(2026, 0, 1) / 1000 + 12 * 3600);
  const pub = k.getPublicKey();
  const chave = createPublicKey({ key: { kty: "EC", crv: "P-256", x: b64url(pub.subarray(1, 33)), y: b64url(pub.subarray(33)) }, format: "jwk" });
  assert.ok(verify("sha256", Buffer.from(`${a}.${b}`), { key: chave, dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url")));
});

test("envio: cabeçalhos, inscrição vencida (410) e falha de rede", async () => {
  const { env } = chavesVapid();
  const { ua, auth, inscricao } = navegador();
  let pedido;
  const ok = await enviarPush(inscricao, { title: "Oi", body: "Teste", tag: "teste" }, env, {
    fetchImpl: async (url, init) => {
      pedido = { url, init };
      return new Response(null, { status: 201 });
    },
  });
  assert.deepEqual(ok, { ok: true, gone: false, status: 201 });
  assert.equal(pedido.init.headers["Content-Encoding"], "aes128gcm");
  assert.equal(pedido.init.headers.TTL, String(4 * 3600));
  assert.match(pedido.init.headers.Authorization, /^vapid t=/);
  assert.deepEqual(JSON.parse(decifrar(pedido.init.body, ua, auth)), { title: "Oi", body: "Teste", tag: "teste" });
  const vencida = await enviarPush(inscricao, { title: "x" }, env, { fetchImpl: async () => new Response(null, { status: 410 }) });
  assert.deepEqual(vencida, { ok: false, gone: true, status: 410 });
  const rede = await enviarPush(inscricao, { title: "x" }, env, { fetchImpl: async () => { throw new Error("rede"); } });
  assert.deepEqual(rede, { ok: false, gone: false, status: 0 });
  assert.equal((await enviarPush({ ...inscricao, endpoint: "http://inseguro.test/x" }, { title: "x" }, env)).gone, true);
});
