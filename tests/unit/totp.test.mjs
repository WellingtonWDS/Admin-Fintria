import { test } from "node:test";
import assert from "node:assert/strict";
import {
  base32, codigoDoPasso, conferirCodigo, deBase32, enderecoOtp, hashRecuperacao, matrizQr, novoSegredo,
  novosCodigosRecuperacao, pareceRecuperacao, passoAtual,
} from "../../server/totp.js";
import { issueMfaTicket, issueSession, readMfaTicket, readSession } from "../../server/session.js";

const RFC = base32(Buffer.from("12345678901234567890"));

test("TOTP confere com os vetores da RFC 6238 (SHA-1)", () => {
  assert.equal(RFC, "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  assert.equal(deBase32(RFC).toString(), "12345678901234567890");
  for (const [t, esperado] of [[59, "94287082"], [1111111109, "07081804"], [1234567890, "89005924"], [2000000000, "69279037"]])
    assert.equal(codigoDoPasso(RFC, Math.floor(t / 30), 8), esperado);
});

test("conferirCodigo aceita um passo de diferença e recusa o já usado", () => {
  const s = novoSegredo();
  assert.equal(deBase32(s).length, 20);
  const agora = 1_800_000_000_000;
  const p = passoAtual(agora);
  assert.equal(conferirCodigo(s, codigoDoPasso(s, p), agora), p);
  assert.equal(conferirCodigo(s, codigoDoPasso(s, p - 1).replace(/(\d{3})/, "$1 "), agora), p - 1);
  assert.equal(conferirCodigo(s, codigoDoPasso(s, p + 1), agora), p + 1);
  assert.equal(conferirCodigo(s, codigoDoPasso(s, p - 2), agora), null);
  assert.equal(conferirCodigo(s, codigoDoPasso(s, p), agora, p), null);
  assert.equal(conferirCodigo(s, "12a456", agora), null);
});

test("códigos de recuperação e QR code", () => {
  const cods = novosCodigosRecuperacao();
  assert.equal(cods.length, 10);
  assert.equal(new Set(cods).size, 10);
  for (const c of cods) assert.match(c, /^[A-Z2-7]{5}-[A-Z2-7]{5}$/);
  assert.equal(hashRecuperacao(cods[0].toLowerCase().replace("-", " ")), hashRecuperacao(cods[0]));
  assert.ok(pareceRecuperacao(cods[0]) && !pareceRecuperacao("123456"));
  assert.equal(hashRecuperacao("OIBAA-22222"), hashRecuperacao("01baa 22222"));
  const uri = enderecoOtp("ABCD", "ana@exemplo.com.br");
  assert.equal(uri, "otpauth://totp/Fintria%20Admin%3Aana%40exemplo.com.br?secret=ABCD&issuer=Fintria%20Admin&algorithm=SHA1&digits=6&period=30");
  const m = matrizQr(uri);
  assert.ok(m.length >= 21 && m.every((l) => l.length === m.length && /^[01]+$/.test(l)));
});

test("passe da segunda etapa: 5 minutos e não serve como sessão", async () => {
  const env = { AUTH_SESSION_SECRET: "x".repeat(64) };
  const id = "11111111-2222-4333-8444-555555555555";
  const t = await issueMfaTicket(env, id, 1000);
  assert.equal(await readMfaTicket(env, t, 1000 + 299_000), id);
  assert.equal(await readMfaTicket(env, t, 1000 + 300_001), null);
  assert.equal(await readMfaTicket({ AUTH_SESSION_SECRET: "y".repeat(64) }, t, 2000), null);
  assert.equal(await readSession(`fa_session=${t}`, env, 2000), null);
  const sessao = await issueSession(env, { userId: id, sessionId: id, expiresAt: 10_000_000 }, 1000);
  assert.equal(await readMfaTicket(env, sessao, 2000), null);
});
