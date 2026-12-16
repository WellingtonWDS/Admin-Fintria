import { test } from "node:test";
import assert from "node:assert/strict";
import { guard, safeNext } from "../../server/guard.js";
import { COOKIE, SESSION_MS, issueBearer, issueSession, readBearer, readSession, requestSession } from "../../server/session.js";

const env = { AUTH_SESSION_SECRET: "x".repeat(40) };
const ids = { userId: crypto.randomUUID(), sessionId: crypto.randomUUID() };
const cookieDe = (t) => `outro=1; ${COOKIE}=${t}`;

test("cookie válido é lido; adulterado, expirado ou de outra chave não", async () => {
  const now = Date.now();
  const token = await issueSession(env, { ...ids, expiresAt: now + SESSION_MS }, now);
  assert.deepEqual(await readSession(cookieDe(token), env, now + 1000), { ...ids, exp: now + SESSION_MS });
  assert.equal(await readSession(cookieDe(token), env, now + SESSION_MS + 1), null);
  assert.equal(await readSession(cookieDe(token), { AUTH_SESSION_SECRET: "y".repeat(40) }, now), null);
  const [payload, assinatura] = token.split(".");
  const alterado = JSON.parse(atob(payload.replaceAll("-", "+").replaceAll("_", "/")));
  alterado.userId = crypto.randomUUID();
  const novo = btoa(JSON.stringify(alterado)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  assert.equal(await readSession(cookieDe(`${novo}.${assinatura}`), env, now), null);
  assert.equal(await readSession(undefined, env, now), null);
  assert.equal(await readSession(cookieDe(token), {}, now), null);
});

test("validade do cookie nunca passa de 12 h", async () => {
  const now = Date.now();
  const token = await issueSession(env, { ...ids, expiresAt: now + 3 * SESSION_MS }, now);
  assert.equal((await readSession(cookieDe(token), env, now)).exp, now + SESSION_MS);
});

test("guard: páginas protegidas vão para o login; recursos públicos passam", async () => {
  const r = await guard(new Request("https://admin.fintria.com.br/?x=1"), env);
  assert.equal(r.status, 303);
  assert.equal(r.headers.get("location"), "/login.html?next=%2F%3Fx%3D1");
  for (const p of ["/login.html", "/cliente.html", "/assets/css/app.css", "/api/auth", "/favicon.svg"])
    assert.equal(await guard(new Request("https://admin.fintria.com.br" + p), env), null, p);
  const token = await issueSession(env, { ...ids, expiresAt: Date.now() + 60000 });
  assert.equal(await guard(new Request("https://admin.fintria.com.br/", { headers: { cookie: cookieDe(token) } }), env), null);
  assert.equal((await guard(new Request("https://admin.fintria.com.br/"), {})).status, 503);
});

test("safeNext só aceita caminhos internos", () => {
  assert.equal(safeNext("/#/usuarios"), "/#/usuarios");
  for (const v of ["//evil.com", "https://evil.com", "/api/users", "/login.html", "/\\evil", "/\t/evil.com", "/\n/evil.com", "/\u0000/evil.com", null]) assert.equal(safeNext(v), "/");
});

test("token do aplicativo (Bearer) e cookie não servem um no lugar do outro", async () => {
  const now = Date.now();
  const identidade = { ...ids, expiresAt: now + SESSION_MS };
  const bearer = await issueBearer(env, identidade, now);
  const cookie = await issueSession(env, identidade, now);
  const req = (h) => new Request("https://admin.test/api/time", { headers: h });
  assert.deepEqual(await readBearer(req({ authorization: `Bearer ${bearer}` }), env, now), { ...ids, exp: now + SESSION_MS });
  assert.equal(await readBearer(req({ authorization: `Bearer ${cookie}` }), env, now), null);
  assert.equal(await readSession(cookieDe(bearer), env, now), null);
  assert.equal(await readBearer(req({ authorization: `Basic ${bearer}` }), env, now), null);
  assert.deepEqual(await requestSession(req({ cookie: cookieDe(cookie) }), env, now), { ...ids, exp: now + SESSION_MS });
  assert.deepEqual(await requestSession(req({ authorization: `Bearer ${bearer}` }), env, now), { ...ids, exp: now + SESSION_MS });
});
