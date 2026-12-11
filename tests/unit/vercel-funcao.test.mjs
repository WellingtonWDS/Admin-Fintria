// A API inteira roda numa só função da Vercel (o plano Hobby aceita no máximo 12).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { API_PATHS } from "../../server/routes.js";
import { handleVercel, rotaDaRequisicao } from "../../server/vercel-adapter.js";

test("uma só função em api/ e o vercel.json reescreve cada rota para ela", () => {
  assert.deepEqual(readdirSync(new URL("../../api/", import.meta.url)), ["index.js"]);
  const v = JSON.parse(readFileSync(new URL("../../vercel.json", import.meta.url), "utf8"));
  assert.deepEqual(v.rewrites, [{ source: "/api/:rota", destination: "/api/index?__rota=:rota" }]);
  // ":rota" casa com um só trecho do caminho: toda rota da API tem de ser /api/<nome>.
  for (const p of API_PATHS) assert.match(p, /^\/api\/[a-z0-9-]+$/);
});

test("rota pela URL original ou pelo __rota da reescrita, sem repassar o __rota", () => {
  const u = (x) => { const r = rotaDaRequisicao(x); return r.pathname + r.search; };
  assert.equal(u("/api/proposals?id=1"), "/api/proposals?id=1");
  assert.equal(u("/api/proposals?__rota=proposals&id=1"), "/api/proposals?id=1");
  assert.equal(u("/api/index?__rota=proposals&id=1"), "/api/proposals?id=1");
  assert.equal(u("/api/index.js?__rota=auth"), "/api/index.js");
  assert.equal(u("/api?__rota=n8n"), "/api/n8n");
  // Como a Vercel entrega de fato (vercel build): dest "/api/index?__rota=$1&rota=$1".
  assert.equal(u("/api/index?__rota=proposals&rota=proposals&id=7"), "/api/proposals?id=7");
  assert.equal(u("/api/proposals?id=7&__rota=proposals&rota=proposals"), "/api/proposals?id=7");
  assert.equal(u("/api/public?__rota=users"), "/api/public");
});

async function chamar(url, method = "GET", body) {
  const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(t) { this.body = t; } };
  await handleVercel({ url, method, headers: { host: "admin.test", "content-type": "application/json" }, body }, res);
  return res;
}

test("a função atende rotas diferentes (URL reescrita) e devolve 404 para rota desconhecida", async () => {
  const antes = { ...process.env };
  Object.assign(process.env, { AUTH_SESSION_SECRET: "x".repeat(64), APP_ORIGIN: "https://admin.test" });
  try {
    const auth = await chamar("/api/index?__rota=auth");
    // Chegou ao handler da /api/auth (que, sem banco configurado aqui, responde 503).
    assert.equal(auth.statusCode, 503, auth.body);
    assert.match(auth.body, /Banco de dados não configurado/);
    const pub = await chamar("/api/index?__rota=public", "GET");
    assert.equal(pub.statusCode, 405, pub.body);
    const nada = await chamar("/api/index?__rota=nada");
    assert.equal(nada.statusCode, 404);
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in antes)) delete process.env[k];
    Object.assign(process.env, antes);
  }
});
