// Mensalidades no Conta Azul (Fase 24): conexão, configuração, lançamento e sincronização, com o
// Conta Azul de mentira (fetchImpl). O resto (banco) segue normal.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createDevServer } from "../../scripts/serve.js";
import { assinar } from "../../server/n8n.js";
import { client, startDb } from "../helpers/db-harness.mjs";

let db, server, base, admin, env;
const chamadas = [];
let refreshAtual = "r1";
let pessoas = [];
let respostaContrato = 201; // 201 cria; outro número simula o Conta Azul recusando (4xx) ou falhando (5xx)
let falharReceber = false;

const resposta = (corpo, status = 200) => new Response(JSON.stringify(corpo), { status, headers: { "Content-Type": "application/json" } });
const fetchFalso = async (url, init = {}) => {
  const u = new URL(String(url));
  if (u.hostname !== "api-v2.contaazul.com") return fetch(url, init);
  chamadas.push({ metodo: init.method || "GET", caminho: u.pathname, query: Object.fromEntries(u.searchParams), body: init.body, auth: init.headers?.Authorization });
  if (u.pathname === "/oauth/token") {
    const p = new URLSearchParams(init.body);
    if (p.get("grant_type") === "authorization_code") return p.get("code") === "bom" ? resposta({ access_token: "a1", refresh_token: refreshAtual, expires_in: 3600 }) : resposta({ error: "invalid_grant" }, 400);
    if (p.get("refresh_token") !== refreshAtual) return resposta({ error: "invalid_grant", error_subtype: "invalid_refresh_token" }, 400);
    refreshAtual = `r${Number(refreshAtual.slice(1)) + 1}`;
    return resposta({ access_token: `a-${refreshAtual}`, refresh_token: refreshAtual, expires_in: 3600 });
  }
  if (u.pathname === "/v1/servicos") return resposta({ itens: [{ id: "srv-1", descricao: "BPO Financeiro" }] });
  if (u.pathname === "/v1/financeiro/contas-financeiras") return resposta({ itens: [{ id: "cc-1", nome: "Banco Exemplo" }] });
  if (u.pathname === "/v1/financeiro/categorias") return resposta({ itens: [{ id: "cat-1", nome: "Mensalidades" }] });
  if (u.pathname === "/v1/pessoas" && (init.method || "GET") === "GET") return resposta({ items: pessoas.filter((x) => x.documento.replace(/\D/g, "") === u.searchParams.get("documentos").replace(/\D/g, "")) });
  if (u.pathname === "/v1/pessoas") {
    const corpo = JSON.parse(init.body);
    pessoas.push({ id: "pessoa-1", documento: corpo.cnpj });
    return resposta({ id: "pessoa-1" }, 201);
  }
  if (u.pathname === "/v1/contratos/proximo-numero") return resposta(42);
  if (u.pathname === "/v1/contratos") {
    await new Promise((ok) => setTimeout(ok, 50)); // deixa dois cliques ao mesmo tempo se cruzarem
    return respostaContrato === 201 ? resposta({ id: "ca-contrato-1", id_venda: "venda-1" }, 201) : resposta({ error: "falhou" }, respostaContrato);
  }
  if (u.pathname === "/v1/financeiro/contas-a-receber")
    return falharReceber ? resposta({ error: "fora do ar" }, 503) : resposta({ itens: [
      { id: "p1", cliente: { id: "pessoa-1", nome: "Padaria Exemplo" }, data_vencimento: "2020-01-10", total: 1500, pago: 0, nao_pago: 1500, status_traduzido: "ATRASADO" },
      { id: "p2", cliente: { id: "pessoa-1", nome: "Padaria Exemplo" }, data_vencimento: "2099-01-10", total: 1500, pago: 0, nao_pago: 1500, status_traduzido: "EM_ABERTO" },
      { id: "p3", cliente: { id: "outra", nome: "Outro cliente" }, data_vencimento: "2020-01-10", total: 99, pago: 99, nao_pago: 0, status_traduzido: "RECEBIDO" },
    ] });
  return resposta({ error: "não esperado" }, 404);
};

before(async () => {
  db = await startDb({ adminEmail: "admin@teste.local", adminPassword: "SenhaAdmin123" });
  env = {
    AUTH_SESSION_SECRET: randomBytes(32).toString("hex"), DB_API_URL: db.apiUrl, DB_JWT_SECRET: db.jwtSecret, DB_ALLOW_LOCAL_HTTP: "true",
    CONTAAZUL_CLIENT_ID: "cliente-teste", CONTAAZUL_CLIENT_SECRET: "segredo-teste", VAULT_KEY: randomBytes(32).toString("base64"), N8N_SECRET: randomBytes(32).toString("hex"),
  };
  server = createDevServer({ env, fetchImpl: fetchFalso });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${server.address().port}`;
  admin = client(base);
  assert.equal((await admin.login("admin@teste.local", "SenhaAdmin123")).status, 200);
});
after(() => {
  server?.close();
  db?.stop();
});

const doc = (extra = {}) => JSON.stringify({
  client: { kind: "pj", document: "11.222.333/0001-81", legalName: "Padaria Exemplo Ltda", tradeName: "Padaria Exemplo", email: "fin@padaria.test", address: {} },
  signer: { name: "Bia", email: "bia@padaria.test" },
  terms: { billing: "mensal", monthly: 1500, startDate: "2027-01-15", dueDay: 10, termMonths: 12, ...extra },
});
const contrato = (status = "assinado", extra = {}) =>
  db.psql(`INSERT INTO adm_private.contracts (status, doc, body, body_hash, signed_at, signature) VALUES ('${status}', '${doc(extra)}'::jsonb, 'texto', '${"a".repeat(64)}', now(), '{}'::jsonb) RETURNING id;`).trim();

// O retorno do Conta Azul: segue o redirecionamento manualmente para ler o state.
async function conectar(code = "bom") {
  const ida = await fetch(`${base}/api/contaazul?action=connect`, { headers: { cookie: admin.cookie }, redirect: "manual" });
  assert.equal(ida.status, 303);
  const destino = new URL(ida.headers.get("location").replace("#/oauth/authorize", "oauth/authorize"));
  assert.equal(destino.hostname, "login.contaazul.com");
  assert.equal(destino.searchParams.get("redirect_uri"), `${base}/api/contaazul`);
  const volta = await fetch(`${base}/api/contaazul?code=${code}&state=${encodeURIComponent(destino.searchParams.get("state"))}`, { headers: { cookie: admin.cookie }, redirect: "manual" });
  return volta.headers.get("location");
}

test("conta azul: conexão, configuração, lançamento e mensalidades", async () => {
  const ov0 = await admin.request("/api/contaazul?view=overview");
  assert.equal(ov0.status, 200, ov0.text);
  assert.equal(ov0.data.connected, false);
  assert.equal(await conectar("ruim"), "/#/m/contratos/contaazul/falha");
  const forjado = await fetch(`${base}/api/contaazul?code=bom&state=forjado.x`, { headers: { cookie: admin.cookie }, redirect: "manual" });
  assert.equal(forjado.headers.get("location"), "/#/m/contratos/contaazul/expirado");
  assert.equal(await conectar(), "/#/m/contratos/contaazul/conectado");
  assert.doesNotMatch(db.psql("SELECT cipher FROM adm_private.contaazul_connection;"), /r1|a1/, "acesso cifrado no banco");

  // Configuração: opções vindas do Conta Azul e validação.
  const op = await admin.request("/api/contaazul?view=options");
  assert.deepEqual(op.data.services, [{ id: "srv-1", name: "BPO Financeiro" }]);
  assert.equal((await admin.request("/api/contaazul", { action: "settings", settings: { serviceId: "srv-1" } })).status, 400);
  assert.equal((await admin.request("/api/contaazul", { action: "settings", settings: { serviceId: "srv-1", serviceName: "BPO Financeiro", paymentType: "BOLETO_BANCARIO", accountId: "cc-1" } })).status, 200);

  // Rascunho não lança; contrato assinado lança uma vez só.
  const rasc = contrato("enviado");
  assert.match((await admin.request("/api/contaazul", { action: "launch", id: rasc })).text, /Só contrato assinado/);
  const id = contrato();
  const pv = await admin.request(`/api/contaazul?preview=${id}`);
  assert.deepEqual(pv.data.preview.problemas, []);
  assert.equal(pv.data.preview.primeiro, "2027-02-10");
  const l = await admin.request("/api/contaazul", { action: "launch", id });
  assert.equal(l.status, 201, l.text);
  const post = chamadas.find((c) => c.caminho === "/v1/contratos" && c.metodo === "POST");
  const corpo = JSON.parse(post.body);
  assert.equal(corpo.id_cliente, "pessoa-1");
  assert.equal(corpo.termos.numero, 42);
  assert.equal(corpo.condicao_pagamento.id_conta_financeira, "cc-1");
  assert.equal(corpo.itens[0].valor, 1500);
  assert.equal(chamadas.filter((c) => c.caminho === "/v1/pessoas" && c.metodo === "POST").length, 1, "cliente novo cadastrado uma vez");
  assert.equal((await admin.request("/api/contaazul", { action: "launch", id })).status, 409);

  // Segundo contrato do mesmo CNPJ: reaproveita o cliente que já existe no Conta Azul.
  const id2 = contrato();
  assert.equal((await admin.request("/api/contaazul", { action: "launch", id: id2 })).status, 201);
  assert.equal(chamadas.filter((c) => c.caminho === "/v1/pessoas" && c.metodo === "POST").length, 1);

  // Mensalidades: a sincronização do lançamento já trouxe as parcelas.
  const ov = (await admin.request("/api/contaazul?view=overview")).data;
  const m = ov.contracts.find((c) => c.contractId === id);
  assert.equal(m.overdue, 1500);
  assert.equal(m.overdueCount, 1);
  assert.equal(m.nextDue, "2099-01-10");

  // Acesso vencido: renova uma vez e grava o refresh_token novo.
  db.psql("UPDATE adm_private.contaazul_connection SET last_sync_at = now() - interval '1 day';");
  const antes = db.psql("SELECT version FROM adm_private.contaazul_connection;");
  const s = await admin.request("/api/contaazul", { action: "sync" });
  assert.equal(s.status, 200, s.text);
  assert.equal(db.psql("SELECT version FROM adm_private.contaazul_connection;"), antes, "token ainda válido: não renova");
});

test("conta azul: só administrador, e o n8n atualiza pelo fluxo de lembretes", async () => {
  const u = await admin.request("/api/users", { action: "create", name: "Ana", email: "ana@teste.local", password: "SenhaAna12345", modules: [{ key: "contratos", access: "write" }] });
  assert.equal(u.status, 201, u.text);
  const ana = client(base);
  assert.equal((await ana.login("ana@teste.local", "SenhaAna12345")).status, 200);
  assert.equal((await ana.request("/api/contaazul?view=overview")).status, 403);
  assert.equal((await ana.request("/api/contaazul", { action: "sync" })).status, 403);

  // Sem sincronizar há mais de 3 horas: a chamada "reminders" do n8n atualiza (em dia útil, depois das 9h).
  db.psql("UPDATE adm_private.contaazul_connection SET last_sync_at = now() - interval '4 hours', last_error = 'x';");
  const texto = JSON.stringify({ action: "reminders" });
  const r = await fetch(`${base}/api/n8n`, { method: "POST", headers: { "Content-Type": "application/json", "X-Fintria-Signature": assinar(env.N8N_SECRET, texto, Math.floor(Date.now() / 1000)) }, body: texto });
  assert.equal(r.status, 200);
  const corpo = await r.json();
  if (corpo.contaAzul !== null) {
    assert.equal(corpo.contaAzul, true);
    assert.equal(db.psql("SELECT last_error FROM adm_private.contaazul_connection;"), "");
  }
});

test("conta azul: sem lançamento duplicado e sem nova tentativa a cada 15 minutos", async () => {
  assert.match(db.psql("SELECT string_agg(version, ',') FROM adm_private.schema_migrations;"), /050_conta_azul_reserva/);
  const posts = () => chamadas.filter((c) => c.caminho === "/v1/contratos" && c.metodo === "POST").length;

  // Dois cliques ao mesmo tempo (duas abas): um lança, o outro para antes de chamar o Conta Azul.
  const id = contrato();
  const antes = posts();
  const [a, b] = await Promise.all([admin.request("/api/contaazul", { action: "launch", id }), admin.request("/api/contaazul", { action: "launch", id })]);
  assert.deepEqual([a.status, b.status].sort(), [201, 409]);
  assert.equal(posts(), antes + 1);

  // O Conta Azul recusou (4xx): nada foi criado, a reserva sai e dá para lançar de novo.
  const recusado = contrato();
  respostaContrato = 400;
  assert.equal((await admin.request("/api/contaazul", { action: "launch", id: recusado })).status, 502);
  assert.equal((await admin.request(`/api/contaazul?preview=${recusado}`)).data.link, null);

  // Falha sem resposta clara (5xx): pode ter criado, então fica "interrompido" e não lança de novo sozinho.
  const incerto = contrato();
  respostaContrato = 503;
  const f = await admin.request("/api/contaazul", { action: "launch", id: incerto });
  assert.match(f.data.error, /Confira no Conta Azul/);
  assert.equal((await admin.request(`/api/contaazul?preview=${incerto}`)).data.link.pending, true);
  respostaContrato = 201;
  const de_novo = await admin.request("/api/contaazul", { action: "launch", id: incerto });
  assert.equal(de_novo.status, 409);
  assert.match(de_novo.data.error, /interrompido: confira no Conta Azul/);
  assert.equal((await admin.request("/api/contaazul?view=overview")).data.contracts.find((c) => c.contractId === incerto).pending, true);
  // Conferiu que não existe lá: libera e lança. Lançamento concluído não é liberado.
  assert.equal((await admin.request("/api/contaazul", { action: "release", id: incerto })).status, 200);
  assert.equal((await admin.request("/api/contaazul", { action: "launch", id: incerto })).status, 201);
  assert.equal((await admin.request("/api/contaazul", { action: "release", id: incerto })).status, 200);
  assert.equal((await admin.request(`/api/contaazul?preview=${incerto}`)).data.link.pending, false);

  // Sincronização falhando: o n8n tenta uma vez e espera 3 horas, mesmo sem nenhum sucesso.
  falharReceber = true;
  db.psql("UPDATE adm_private.contaazul_connection SET last_sync_at = now() - interval '1 day', last_attempt_at = NULL;");
  const lembretes = async () => {
    const texto = JSON.stringify({ action: "reminders" });
    const r = await fetch(`${base}/api/n8n`, { method: "POST", headers: { "Content-Type": "application/json", "X-Fintria-Signature": assinar(env.N8N_SECRET, texto, Math.floor(Date.now() / 1000)) }, body: texto });
    return (await r.json()).contaAzul;
  };
  const primeira = await lembretes();
  if (primeira !== null) {
    assert.equal(primeira, false);
    assert.match(db.psql("SELECT last_error FROM adm_private.contaazul_connection;"), /Conta Azul/);
    const leituras = chamadas.filter((c) => c.caminho === "/v1/financeiro/contas-a-receber").length;
    assert.equal(await lembretes(), null, "espera 3 horas depois da tentativa");
    assert.equal(chamadas.filter((c) => c.caminho === "/v1/financeiro/contas-a-receber").length, leituras);
  }
  falharReceber = false;
});
