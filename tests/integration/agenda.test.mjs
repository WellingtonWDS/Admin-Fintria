// Agenda e Google Agenda contra PostgreSQL + PostgREST reais. O Google é simulado aqui:
// as chamadas a oauth2.googleapis.com e www.googleapis.com vão para um falso em memória.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createDevServer } from "../../scripts/serve.js";
import { client, startDb } from "../helpers/db-harness.mjs";
import { empresaVazia } from "../../assets/js/shared/empresas.js";
import { hojeBrasil, somarDias } from "../../assets/js/shared/tarefas.js";

let db, server, base, admin;
const SENHA = "Provisoria123";
const hoje = hojeBrasil();
const amanha = somarDias(hoje, 1);

// ---------------------------------------------------------------- Google falso ---
const google = {
  calendarios: new Map(), // e-mail → Map(id → evento)
  falhar: new Set(), // e-mails cujo envio falha (500)
  revogados: new Set(), // tokens de renovação recusados
  revogacoes: [],
  seq: 0,
};
const agendaDe = (email) => {
  if (!google.calendarios.has(email)) google.calendarios.set(email, new Map());
  return google.calendarios.get(email);
};
const resposta = (status, corpo) => new Response(corpo === undefined ? null : JSON.stringify(corpo), { status, headers: { "Content-Type": "application/json" } });
async function fakeFetch(url, init = {}) {
  const u = new URL(String(url));
  if (u.hostname === "oauth2.googleapis.com" && u.pathname === "/token") {
    const p = new URLSearchParams(String(init.body));
    if (p.get("grant_type") === "authorization_code") {
      if (!p.get("code_verifier")) return resposta(400, { error: "invalid_request" });
      const email = p.get("code"); // no teste, o "código" é o e-mail da conta
      const idToken = `h.${Buffer.from(JSON.stringify({ email })).toString("base64url")}.s`;
      const scope = email.startsWith("semescopo") ? "openid email" : "openid email https://www.googleapis.com/auth/calendar.events";
      return resposta(200, { access_token: `at:${email}`, refresh_token: `rt:${email}`, expires_in: 3600, scope, id_token: idToken });
    }
    const rt = p.get("refresh_token");
    if (google.revogados.has(rt)) return resposta(400, { error: "invalid_grant" });
    return resposta(200, { access_token: `at:${rt.slice(3)}`, expires_in: 3600 });
  }
  if (u.hostname === "oauth2.googleapis.com" && u.pathname === "/revoke") {
    google.revogacoes.push(new URLSearchParams(String(init.body)).get("token"));
    return resposta(200, {});
  }
  if (u.hostname === "www.googleapis.com") {
    const email = String(init.headers?.Authorization || "").replace("Bearer at:", "");
    if (google.revogados.has(`rt:${email}`)) return resposta(401, { error: { message: "invalid credentials" } });
    const cal = agendaDe(email);
    const m = u.pathname.match(/^\/calendar\/v3\/calendars\/([^/]+)\/events(?:\/([^/]+))?$/);
    if (!m) return resposta(404, {});
    const id = m[2] && decodeURIComponent(m[2]);
    const metodo = init.method || "GET";
    if (metodo === "GET") return resposta(200, { items: [...cal.values()] });
    if (metodo === "DELETE") return cal.delete(id) ? resposta(204) : resposta(410, {});
    if (google.falhar.has(email)) return resposta(500, { error: { message: "falha" } });
    const corpo = JSON.parse(init.body);
    if (metodo === "PUT") {
      if (!cal.has(id)) return resposta(404, {});
      cal.set(id, { ...corpo, id });
      return resposta(200, { id });
    }
    const novo = `g${++google.seq}`;
    cal.set(novo, { ...corpo, id: novo });
    return resposta(200, { id: novo });
  }
  return fetch(url, init);
}

function iniciar(extra = {}) {
  const s = createDevServer({
    fetchImpl: fakeFetch,
    env: { AUTH_SESSION_SECRET: randomBytes(32).toString("hex"), DB_API_URL: db.apiUrl, DB_JWT_SECRET: db.jwtSecret, DB_ALLOW_LOCAL_HTTP: "true", ...extra },
  });
  return new Promise((ok) => s.listen(0, "127.0.0.1", () => ok(s)));
}

before(async () => {
  db = await startDb({ adminEmail: "admin@teste.local", adminPassword: "SenhaAdmin123" });
  server = await iniciar({ VAULT_KEY: randomBytes(32).toString("base64"), GOOGLE_CLIENT_ID: "cliente-teste", GOOGLE_CLIENT_SECRET: "segredo-teste" });
  base = `http://127.0.0.1:${server.address().port}`;
  admin = client(base);
  assert.equal((await admin.login("admin@teste.local", "SenhaAdmin123")).status, 200);
});
after(() => {
  server?.close();
  db?.stop();
});

async function usuario(email, modules, team) {
  const r = await admin.request("/api/users", { action: "create", name: email.split("@")[0], email, password: SENHA, modules, ...(team ? { team } : {}) });
  assert.equal(r.status, 201, r.text);
  const c = client(base);
  assert.equal((await c.login(email, SENHA)).status, 200);
  return { c, id: r.data.user.id };
}
async function empresa(doc, nome, members = []) {
  const r = await admin.request("/api/companies", { action: "save", id: null, revision: null, company: { ...empresaVazia(), document: doc, legalName: nome, status: "ativa", members } });
  assert.equal(r.status, 201, r.text);
  return r.data.company.id;
}
// Conecta a conta Google (o "código" do Google falso é o e-mail).
async function conectar(c, email) {
  const ida = await c.request("/api/google?action=connect");
  assert.equal(ida.status, 303, ida.text);
  const destino = new URL(ida.headers.get("location"));
  assert.equal(destino.hostname, "accounts.google.com");
  const volta = await c.request(`/api/google?code=${encodeURIComponent(email)}&state=${encodeURIComponent(destino.searchParams.get("state"))}`);
  return volta.headers.get("location");
}
const periodo = (c) => c.request(`/api/agenda?view=range&from=${somarDias(hoje, -3)}&to=${somarDias(hoje, 10)}`);
const evento = (extra = {}) => ({ title: "Reunião de fechamento", date: amanha, startTime: "09:00", endTime: "10:00", ...extra });

describe("agenda", () => {
  let ana, anaId, bia, biaId, leitor, opB, aId, bId, evId, evRev;

  test("migração, módulo e acesso", async () => {
    assert.match(db.psql("SELECT string_agg(version, ',' ORDER BY version) FROM adm_private.schema_migrations;"), /(^|,)008_agenda(,|$)/);
    ({ c: ana, id: anaId } = await usuario("ana@teste.local", [{ key: "agenda", access: "write" }]));
    ({ c: bia, id: biaId } = await usuario("bia@teste.local", [{ key: "agenda", access: "write" }, { key: "tarefas", access: "write" }]));
    ({ c: leitor } = await usuario("leitor@teste.local", [{ key: "agenda", access: "read" }]));
    const op = await usuario("op@teste.local", [{ key: "agenda", access: "write" }], { role: "operador", scope: "linked", monthlyHours: 160 });
    opB = op.c;
    const sem = (await usuario("sem@teste.local", [{ key: "tarefas", access: "read" }])).c;
    aId = await empresa("11.222.333/0001-81", "Alfa Ltda", [{ userId: op.id, lead: true }]);
    bId = await empresa("11.444.777/0001-61", "Beta Ltda");
    assert.equal((await sem.request(`/api/agenda?view=range&from=${hoje}&to=${hoje}`)).status, 403);
    assert.equal((await sem.request("/api/google?action=connect")).headers.get("location"), "/#/m/agenda/google/sem-acesso");
    const r = await periodo(ana);
    assert.equal(r.status, 200, r.text);
    assert.equal(r.data.googleReady, true);
    assert.equal(r.data.google, null);
    assert.equal(r.data.hasTasks, false);
    assert.deepEqual(r.data.companies.map((c) => c.name), ["Alfa Ltda", "Beta Ltda"]);
    assert.equal((await opB.request(`/api/agenda?view=range&from=${hoje}&to=${hoje}`)).data.companies.length, 1);
    assert.equal((await ana.request(`/api/agenda?view=range&from=${hoje}&to=${somarDias(hoje, 70)}`)).status, 400);
    const tb = await periodo(bia);
    assert.equal(tb.data.hasTasks, true);
    assert.ok(Array.isArray(tb.data.tasks));
  });

  test("conexão com o Google: state, recusa e permissão", async () => {
    // State de outra sessão (ou adulterado) não vale.
    const ida = await ana.request("/api/google?action=connect");
    const state = new URL(ida.headers.get("location")).searchParams.get("state");
    assert.equal((await bia.request(`/api/google?code=bia@gmail.test&state=${encodeURIComponent(state)}`)).headers.get("location"), "/#/m/agenda/google/expirado");
    assert.equal((await ana.request("/api/google?error=access_denied&state=x")).headers.get("location"), "/#/m/agenda/google/negado");
    assert.equal(await conectar(ana, "semescopo@gmail.test"), "/#/m/agenda/google/escopo");
    assert.equal(await conectar(ana, "ana@gmail.test"), "/#/m/agenda/google/conectado");
    assert.equal(await conectar(bia, "bia@gmail.test"), "/#/m/agenda/google/conectado");
    // O token fica cifrado no banco.
    const cifra = db.psql(`SELECT token_cipher FROM adm_private.google_accounts WHERE user_id = '${anaId}';`);
    assert.doesNotMatch(cifra, /rt:/);
    assert.match(cifra, /^[A-Za-z0-9_-]+:[A-Za-z0-9_.-]+$/);
    const r = await periodo(ana);
    assert.equal(r.data.google.email, "ana@gmail.test");
    assert.equal(r.data.google.status, "ativa");
    assert.ok(r.data.team.find((t) => t.id === biaId).google);
    // Sem as variáveis do Google, a conexão avisa que falta configurar.
    const semGoogle = await iniciar({ VAULT_KEY: randomBytes(32).toString("base64") });
    try {
      const c = client(`http://127.0.0.1:${semGoogle.address().port}`);
      assert.equal((await c.login("ana@teste.local", SENHA)).status, 200);
      assert.equal((await c.request("/api/google?action=connect")).headers.get("location"), "/#/m/agenda/google/config");
      assert.equal((await c.request(`/api/agenda?view=range&from=${hoje}&to=${hoje}`)).data.googleReady, false);
    } finally {
      semGoogle.close();
    }
  });

  test("compromisso vai para o Google de quem participa", async () => {
    agendaDe("ana@gmail.test").set("externo", { id: "externo", summary: "Dentista", start: { dateTime: `${amanha}T14:00:00-03:00` }, end: { dateTime: `${amanha}T15:00:00-03:00` }, htmlLink: "https://calendar.google.com/x" });
    assert.equal((await ana.request("/api/agenda", { action: "save", event: evento({ endTime: "08:00" }) })).status, 400);
    assert.equal((await ana.request("/api/agenda", { action: "save", company: bId, event: evento({ participants: ["00000000-0000-4000-8000-000000000000"] }) })).status, 400);
    const r = await ana.request("/api/agenda", { action: "save", company: aId, event: evento({ participants: [biaId, anaId], location: "https://meet.google.com/abc" }) });
    assert.equal(r.status, 201, r.text);
    ({ id: evId, revision: evRev } = r.data.event);
    assert.deepEqual(r.data.event.participants, [biaId]); // o dono não se repete
    assert.equal(r.data.event.company, "Alfa Ltda");
    assert.deepEqual(r.data.event.sync.map((s) => s.state), ["ok", "ok"]);
    const naAna = [...agendaDe("ana@gmail.test").values()].find((e) => e.extendedProperties?.private?.fintriaId === evId);
    assert.equal(naAna.summary, "Reunião de fechamento (Alfa Ltda)");
    assert.deepEqual(naAna.start, { dateTime: `${amanha}T09:00:00`, timeZone: "America/Sao_Paulo" });
    assert.ok([...agendaDe("bia@gmail.test").values()].some((e) => e.extendedProperties?.private?.fintriaId === evId));

    const lista = await periodo(ana);
    assert.equal(lista.data.events.length, 1);
    assert.equal(lista.data.events[0].start, `${amanha}T09:00`);
    // Do Google, só o evento de lá (a cópia do sistema não aparece duas vezes).
    assert.deepEqual(lista.data.googleEvents.map((g) => [g.title, g.start]), [["Dentista", `${amanha}T14:00`]]);
    assert.equal(lista.data.googleError, null);
  });

  test("quem vê e quem altera", async () => {
    const privado = await ana.request("/api/agenda", { action: "save", event: evento({ title: "Médico", allDay: true, private: true }) });
    assert.equal(privado.status, 201, privado.text);
    const leit = await periodo(leitor);
    assert.deepEqual(leit.data.events.map((e) => e.title), ["Reunião de fechamento"]); // particular não aparece
    assert.equal(leit.data.events[0].canEdit, false);
    assert.equal((await leitor.request("/api/agenda", { action: "save", event: evento() })).status, 403);
    // Operador só com a empresa Alfa vê o compromisso de Alfa, mas não pode alterá-lo (não participa).
    const op = await periodo(opB);
    assert.deepEqual(op.data.events.map((e) => [e.title, e.canEdit]), [["Reunião de fechamento", false]]);
    assert.equal((await opB.request("/api/agenda", { action: "save", id: evId, revision: evRev, company: aId, event: evento({ title: "x" }) })).status, 403);
    assert.equal((await opB.request("/api/agenda", { action: "save", company: bId, event: evento() })).status, 404);
    // Participante altera; só o dono (ou admin) exclui.
    const alt = await bia.request("/api/agenda", { action: "save", id: evId, revision: evRev, company: aId, event: evento({ startTime: "11:00", endTime: "12:00", participants: [biaId] }) });
    assert.equal(alt.status, 200, alt.text);
    evRev = alt.data.event.revision;
    assert.equal((await bia.request("/api/agenda", { action: "save", id: evId, revision: 1, company: aId, event: evento() })).status, 409);
    assert.equal((await bia.request("/api/agenda", { action: "delete", id: evId, revision: evRev })).status, 403);
    const naAna = [...agendaDe("ana@gmail.test").values()].find((e) => e.extendedProperties?.private?.fintriaId === evId);
    assert.equal(naAna.start.dateTime, `${amanha}T11:00:00`);
    // Ninguém além do sistema lê o compromisso privado de Ana no banco pela API.
    assert.equal((await bia.request("/api/agenda", { action: "sync", id: privado.data.event.id })).status, 404);
  });

  test("participante removido e compromisso excluído saem do Google", async () => {
    const r = await ana.request("/api/agenda", { action: "save", id: evId, revision: evRev, company: aId, event: evento({ startTime: "11:00", endTime: "12:00", participants: [] }) });
    assert.equal(r.status, 200, r.text);
    evRev = r.data.event.revision;
    assert.deepEqual(r.data.event.sync.map((s) => s.userId), [anaId]);
    assert.ok(![...agendaDe("bia@gmail.test").values()].some((e) => e.extendedProperties?.private?.fintriaId === evId));
    assert.equal((await ana.request("/api/agenda", { action: "delete", id: evId, revision: evRev })).status, 200);
    assert.ok(![...agendaDe("ana@gmail.test").values()].some((e) => e.extendedProperties?.private?.fintriaId === evId));
    assert.equal(db.psql(`SELECT count(*) FROM adm_private.event_sync WHERE event_id = '${evId}';`), "0");
  });

  test("falha no Google fica pendente e é tentada de novo", async () => {
    google.falhar.add("bia@gmail.test");
    const r = await ana.request("/api/agenda", { action: "save", event: evento({ title: "Planejamento", participants: [biaId] }) });
    assert.equal(r.status, 201, r.text);
    const sync = Object.fromEntries(r.data.event.sync.map((s) => [s.userId, s.state]));
    assert.deepEqual([sync[anaId], sync[biaId]], ["ok", "erro"]);
    google.falhar.delete("bia@gmail.test");
    // Quando Bia abre a agenda, as pendências dela são enviadas.
    assert.equal((await periodo(bia)).status, 200);
    const depois = (await periodo(ana)).data.events.find((e) => e.title === "Planejamento");
    assert.ok(depois.sync.every((s) => s.state === "ok"), JSON.stringify(depois.sync));
  });

  test("conexão revogada no Google e desconectar", async () => {
    google.revogados.add("rt:bia@gmail.test");
    const r = await periodo(bia);
    assert.equal(r.status, 200, r.text);
    assert.equal(r.data.google.status, "erro");
    assert.match(r.data.google.error, /Conecte de novo/);
    assert.match(r.data.googleError, /Conecte de novo/);
    google.revogados.delete("rt:bia@gmail.test");
    assert.equal(await conectar(bia, "bia@gmail.test"), "/#/m/agenda/google/conectado");
    assert.equal((await periodo(bia)).data.google.status, "ativa");
    const d = await bia.request("/api/google", { action: "disconnect" });
    assert.equal(d.status, 200, d.text);
    assert.ok(google.revogacoes.includes("rt:bia@gmail.test"));
    assert.equal((await periodo(bia)).data.google, null);
    assert.equal(db.psql(`SELECT count(*) FROM adm_private.event_sync WHERE user_id = '${biaId}';`), "0");
  });
});
