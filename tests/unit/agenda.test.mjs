import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import {
  diasDoEvento,
  distribuirDia,
  eventoParaGoogle,
  gradeMes,
  googleParaItem,
  inicioSemana,
  localDeInstante,
  noTopoDoDia,
  somarMes,
  validarEvento,
} from "../../assets/js/shared/agenda.js";
import { createGoogle, ESCOPO_AGENDA } from "../../server/google.js";

const ID = "6f1c1c3e-1111-4222-8333-444455556666";

test("validarEvento: horário, dia inteiro e erros", () => {
  const e = validarEvento({ title: " Reunião ", date: "2026-12-14", startTime: "09:00", endTime: "10:30", participants: [ID.toUpperCase(), ID] });
  assert.equal(e.title, "Reunião");
  assert.equal(e.start, "2026-12-14T09:00");
  assert.equal(e.end, "2026-12-14T10:30");
  assert.deepEqual(e.participants, [ID]);
  assert.equal(e.allDay, false);
  const d = validarEvento({ title: "Férias", allDay: true, date: "2026-12-20", endDate: "2026-12-31" });
  assert.equal(d.start, "2026-12-20T00:00");
  assert.equal(d.end, "2026-12-31T00:00");
  assert.throws(() => validarEvento({ title: "", date: "2026-12-14", startTime: "09:00", endTime: "10:00" }), /título/i);
  assert.throws(() => validarEvento({ title: "x", date: "2026-12-14", startTime: "10:00", endTime: "09:00" }), /depois do início/);
  assert.throws(() => validarEvento({ title: "x", date: "2026-12-14", endDate: "2026-12-13", allDay: true }), /antes/);
  assert.throws(() => validarEvento({ title: "x", date: "2026-01-01", endDate: "2026-06-01", allDay: true }), /62 dias/);
  assert.throws(() => validarEvento({ title: "x", date: "2026-12-14", startTime: "25:00", endTime: "26:00" }), /início/);
  assert.throws(() => validarEvento({ title: "x", date: "2026-12-14", startTime: "09:00", endTime: "10:00", participants: ["abc"] }), /Participantes/);
});

test("datas do calendário", () => {
  assert.equal(inicioSemana("2026-12-13"), "2026-12-07"); // domingo → segunda anterior
  assert.equal(inicioSemana("2026-12-14"), "2026-12-14");
  assert.deepEqual(gradeMes("2026-12"), { de: "2026-11-30", ate: "2027-01-10" });
  assert.equal(somarMes("2026-12", 1), "2027-01");
  assert.equal(somarMes("2026-01", -1), "2025-12");
  assert.deepEqual(diasDoEvento({ allDay: true, start: "2026-12-30T00:00", end: "2027-01-01T00:00" }), ["2026-12-30", "2026-12-31", "2027-01-01"]);
  assert.deepEqual(diasDoEvento({ allDay: false, start: "2026-12-14T22:00", end: "2026-12-15T00:00" }), ["2026-12-14"]);
  assert.deepEqual(diasDoEvento({ allDay: false, start: "2026-12-14T22:00", end: "2026-12-15T01:00" }), ["2026-12-14", "2026-12-15"]);
  assert.equal(noTopoDoDia({ allDay: false, start: "2026-12-13T10:00", end: "2026-12-16T10:00" }, "2026-12-14"), true);
  assert.equal(noTopoDoDia({ allDay: false, start: "2026-12-13T10:00", end: "2026-12-16T10:00" }, "2026-12-13"), false);
});

test("distribuirDia: sobreposição em colunas", () => {
  const ev = (start, end) => ({ allDay: false, start: `2026-12-14T${start}`, end: `2026-12-14T${end}` });
  const r = distribuirDia([ev("09:00", "10:00"), ev("09:30", "11:00"), ev("10:00", "10:30"), ev("13:00", "14:00")], "2026-12-14");
  const [a, b, c, d] = r;
  assert.deepEqual([a.ini, a.fim, a.col, a.cols], [540, 600, 0, 2]);
  assert.deepEqual([b.col, b.cols], [1, 2]);
  assert.deepEqual([c.col, c.cols], [0, 2]); // 10:00 cabe na coluna que liberou
  assert.deepEqual([d.col, d.cols], [0, 1]);
  // Atravessa a meia-noite: recortado ao dia.
  const [x] = distribuirDia([{ allDay: false, start: "2026-12-13T23:00", end: "2026-12-14T01:00" }], "2026-12-14");
  assert.deepEqual([x.ini, x.fim], [0, 60]);
});

test("Google: conversões de ida e volta", () => {
  assert.equal(localDeInstante("2026-12-14T12:00:00Z"), "2026-12-14T09:00");
  assert.equal(localDeInstante("2026-12-14T09:00:00-03:00"), "2026-12-14T09:00");
  const g = googleParaItem({ id: "a", summary: "Dentista", start: { dateTime: "2026-12-14T13:00:00Z" }, end: { dateTime: "2026-12-14T14:00:00Z" }, htmlLink: "https://www.google.com/calendar/event?eid=x" });
  assert.deepEqual(g, { id: "a", title: "Dentista", location: "", allDay: false, start: "2026-12-14T10:00", end: "2026-12-14T11:00", link: "https://www.google.com/calendar/event?eid=x" });
  const dia = googleParaItem({ id: "b", start: { date: "2026-12-24" }, end: { date: "2026-12-26" }, htmlLink: "javascript:alert(1)" });
  assert.equal(dia.start, "2026-12-24T00:00");
  assert.equal(dia.end, "2026-12-25T00:00");
  assert.equal(dia.title, "(sem título)");
  assert.equal(dia.link, "");
  assert.equal(googleParaItem({ id: "c", status: "cancelled", start: { date: "2026-12-24" } }), null);
  assert.equal(googleParaItem({ id: "d", start: { date: "2026-12-24" }, extendedProperties: { private: { fintriaId: ID } } }), null);

  const ida = eventoParaGoogle({ id: ID, title: "Fechamento", company: "Alfa", description: "Pauta", location: "Sala 2", allDay: false, start: "2026-12-14T09:00", end: "2026-12-14T10:00", private: true });
  assert.equal(ida.summary, "Fechamento (Alfa)");
  assert.deepEqual(ida.start, { dateTime: "2026-12-14T09:00:00", timeZone: "America/Sao_Paulo" });
  assert.equal(ida.visibility, "private");
  assert.equal(ida.extendedProperties.private.fintriaId, ID);
  assert.match(ida.description, /Empresa: Alfa\n\nPauta/);
  const idaDia = eventoParaGoogle({ id: ID, title: "Férias", allDay: true, start: "2026-12-20T00:00", end: "2026-12-31T00:00" });
  assert.deepEqual([idaDia.start, idaDia.end], [{ date: "2026-12-20" }, { date: "2027-01-01" }]); // fim exclusivo no Google
});

test("Google OAuth: state preso à sessão, PKCE e troca do código", async () => {
  const env = { AUTH_SESSION_SECRET: randomBytes(32).toString("hex"), GOOGLE_CLIENT_ID: "cliente.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "segredo-de-teste" };
  let agora = Date.parse("2026-12-11T12:00:00Z");
  const chamadas = [];
  const fetchImpl = async (url, init) => {
    chamadas.push({ url: String(url), body: init?.body ? String(init.body) : "" });
    const idToken = `x.${Buffer.from(JSON.stringify({ email: "ana@exemplo.com" })).toString("base64url")}.y`;
    return new Response(JSON.stringify({ access_token: "at", refresh_token: "rt", expires_in: 3600, scope: `openid ${ESCOPO_AGENDA}`, id_token: idToken }), { status: 200 });
  };
  const g = createGoogle({ env, fetchImpl, now: () => agora });
  assert.equal(g.configurado, true);
  assert.equal(createGoogle({ env: { AUTH_SESSION_SECRET: env.AUTH_SESSION_SECRET } }).configurado, false);
  const sessao = { userId: ID, sessionId: "7f1c1c3e-1111-4222-8333-444455556666" };
  const url = new URL(g.urlAutorizacao(sessao, "https://admin.exemplo/api/google"));
  assert.equal(url.hostname, "accounts.google.com");
  assert.equal(url.searchParams.get("access_type"), "offline");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.match(url.searchParams.get("scope"), /calendar\.events/);
  const state = url.searchParams.get("state");
  assert.equal(g.conferirState(state, { ...sessao, sessionId: ID }), null, "outra sessão");
  assert.equal(g.conferirState(state.replace(/.$/, (c) => (c === "A" ? "B" : "A")), sessao), null, "assinatura alterada");
  const nonce = g.conferirState(state, sessao);
  assert.ok(nonce);
  const conta = await g.trocarCodigo("codigo", nonce, "https://admin.exemplo/api/google");
  assert.deepEqual([conta.email, conta.refreshToken], ["ana@exemplo.com", "rt"]);
  const corpo = new URLSearchParams(chamadas[0].body);
  assert.equal(corpo.get("grant_type"), "authorization_code");
  assert.ok(corpo.get("code_verifier").length >= 43);
  // O verificador bate com o desafio enviado ao Google.
  const { createHash } = await import("node:crypto");
  assert.equal(createHash("sha256").update(corpo.get("code_verifier")).digest("base64url"), url.searchParams.get("code_challenge"));
  agora += 11 * 60 * 1000;
  assert.equal(g.conferirState(state, sessao), null, "expirado");
  // Token de acesso fica em memória enquanto vale.
  const antes = chamadas.length;
  await g.acesso(ID, "rt");
  await g.acesso(ID, "rt");
  assert.equal(chamadas.length, antes + 1);
});

test("Google: conexão revogada e falta da permissão da agenda", async () => {
  const env = { AUTH_SESSION_SECRET: randomBytes(32).toString("hex"), GOOGLE_CLIENT_ID: "c", GOOGLE_CLIENT_SECRET: "s" };
  const g = createGoogle({ env, fetchImpl: async () => new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 }) });
  await assert.rejects(g.acesso(ID, "rt"), (e) => e.conexao === true && /Conecte de novo/.test(e.message));
  const semEscopo = createGoogle({ env, fetchImpl: async () => new Response(JSON.stringify({ access_token: "a", refresh_token: "r", scope: "openid email" }), { status: 200 }) });
  await assert.rejects(semEscopo.trocarCodigo("c", "n", "https://x/api/google"), (e) => e.message === "escopo");
  // 403 por limite de uso não derruba a conexão.
  const limite = createGoogle({ env, fetchImpl: async () => new Response(JSON.stringify({ error: { errors: [{ reason: "rateLimitExceeded" }] } }), { status: 403 }) });
  await assert.rejects(limite.listar("a", "primary", "2026-12-01", "2026-12-31"), (e) => e.conexao === false);
});
