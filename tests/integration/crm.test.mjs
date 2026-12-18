// CRM contra PostgreSQL + PostgREST reais: lead, etapas (perdido exige motivo), atividade com
// data na Agenda e aviso ao responsável, proposta a partir do lead (enviada → "Proposta
// enviada", aceita → ganho) e lead criado pelo formulário de contato (n8n).
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { createDevServer } from "../../scripts/serve.js";
import { assinar } from "../../server/n8n.js";
import { client, startDb } from "../helpers/db-harness.mjs";
import { hojeBrasil, somarDias } from "../../assets/js/shared/tarefas.js";

let db, server, base, admin, vend, leitor, anon, env, webhook;
const SENHA = "Provisoria123";
const hoje = hojeBrasil();
const recebidos = [];

before(async () => {
  db = await startDb();
  webhook = createServer((req, res) => {
    let corpo = "";
    req.on("data", (c) => (corpo += c));
    req.on("end", () => {
      recebidos.push(JSON.parse(corpo));
      res.writeHead(200).end("{}");
    });
  });
  await new Promise((ok) => webhook.listen(0, "127.0.0.1", ok));
  env = {
    AUTH_SESSION_SECRET: randomBytes(32).toString("hex"),
    DB_API_URL: db.apiUrl,
    DB_JWT_SECRET: db.jwtSecret,
    DB_ALLOW_LOCAL_HTTP: "true",
    N8N_SECRET: randomBytes(32).toString("hex"),
    N8N_WEBHOOK_URL: `http://127.0.0.1:${webhook.address().port}/webhook/fintria`,
  };
  server = createDevServer({ env });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${server.address().port}`;
  env.APP_ORIGIN = base;
  admin = client(base);
  anon = client(base);
  assert.equal((await admin.login("admin@teste.local", "SenhaAdmin123")).status, 200);
  vend = await usuario("vendas@teste.local", [
    { key: "crm", access: "write" },
    { key: "propostas", access: "write" },
    { key: "agenda", access: "read" },
  ]);
  leitor = await usuario("leitor@teste.local", [{ key: "crm", access: "read" }]);
  const c = (await admin.request("/api/pricing")).data.costs;
  assert.equal((await admin.request("/api/pricing", { action: "saveCosts", revision: c.revision, doc: { ...c.doc, itens: [{ id: "pessoal", descricao: "Equipe", categoria: "pessoal", valor: 12000 }] } })).status, 200);
});
after(() => {
  server?.close();
  webhook?.close();
  db?.stop();
});

async function usuario(email, modules) {
  const r = await admin.request("/api/users", { action: "create", name: email.split("@")[0], email, password: SENHA, modules });
  assert.equal(r.status, 201, r.text);
  const c = client(base);
  assert.equal((await c.login(email, SENHA)).status, 200);
  return Object.assign(c, { id: r.data.user.id });
}
const esperar = async (fn) => {
  for (let i = 0; i < 50 && !fn(); i++) await new Promise((ok) => setTimeout(ok, 50));
  return fn();
};

describe("CRM", () => {
  let lead;

  test("lead: criar, permissões e validação", async () => {
    const dados = { name: "Clínica Sorriso", contactName: "Rui", email: "Rui@Sorriso.test", phone: "(41) 99999-0000", source: "indicacao", segment: "Clínica", revenue: 80000, ownerId: vend.id };
    assert.equal((await leitor.request("/api/crm", { action: "save", lead: dados })).status, 403);
    assert.equal((await vend.request("/api/crm", { action: "save", lead: { ...dados, source: "nada" } })).status, 400);
    assert.equal((await vend.request("/api/crm", { action: "save", lead: { ...dados, document: "11222333000100" } })).status, 400);
    const r = await vend.request("/api/crm", { action: "save", lead: dados });
    assert.equal(r.status, 201, r.text);
    lead = r.data.lead;
    assert.equal(lead.stage, "novo");
    assert.equal(lead.email, "rui@sorriso.test");
    assert.equal(lead.phone, "41999990000");
    assert.equal(lead.owner, "vendas");
    assert.equal(lead.history[0].kind, "criado");
    const lista = await leitor.request("/api/crm");
    assert.equal(lista.status, 200);
    assert.equal(lista.data.canEdit, false);
    assert.equal(lista.data.leads.length, 1);
  });

  test("etapas: perdido exige o motivo; reabrir limpa o fechamento", async () => {
    let r = await vend.request("/api/crm", { action: "stage", id: lead.id, revision: lead.revision, stage: "qualificado" });
    assert.equal(r.status, 200, r.text);
    assert.equal((await vend.request("/api/crm", { action: "stage", id: lead.id, revision: lead.revision, stage: "reuniao" })).status, 409);
    lead = r.data.lead;
    assert.equal((await vend.request("/api/crm", { action: "stage", id: lead.id, revision: lead.revision, stage: "perdido", reason: " " })).status, 400);
    r = await vend.request("/api/crm", { action: "stage", id: lead.id, revision: lead.revision, stage: "perdido", reason: "Achou caro" });
    assert.equal(r.data.lead.lostReason, "Achou caro");
    assert.ok(r.data.lead.closedAt);
    r = await vend.request("/api/crm", { action: "stage", id: lead.id, revision: r.data.lead.revision, stage: "reuniao" });
    assert.equal(r.data.lead.closedAt, null);
    assert.equal(r.data.lead.lostReason, "");
    assert.deepEqual([...r.data.lead.reached].sort(), ["perdido", "qualificado", "reuniao"]);
    lead = (await vend.request(`/api/crm?id=${lead.id}`)).data.lead;
    assert.deepEqual(lead.history.filter((x) => x.kind === "etapa").map((x) => [x.from, x.to]), [["perdido", "reuniao"], ["qualificado", "perdido"], ["novo", "qualificado"]]);
  });

  test("atividade com data entra na Agenda do responsável e avisa quando é de outra pessoa", async () => {
    const dia = somarDias(hoje, 2);
    const r = await admin.request("/api/crm", { action: "activity", leadId: lead.id, activity: { kind: "reuniao", description: "Apresentar a proposta", due: `${dia}T14:30`, ownerId: vend.id } });
    assert.equal(r.status, 200, r.text);
    const a = r.data.lead.activities[0];
    assert.equal(a.due, `${dia}T14:30`);
    assert.ok(a.eventId);
    assert.equal(r.data.lead.next.kind, "reuniao");
    const ag = await vend.request(`/api/agenda?view=range&from=${dia}&to=${dia}`);
    assert.equal(ag.status, 200, ag.text);
    const ev = ag.data.events.find((e) => e.id === a.eventId);
    assert.equal(ev.title, "Reunião: Clínica Sorriso");
    assert.equal(ev.start, `${dia}T14:30`);
    assert.equal(ev.end, `${dia}T15:30`);
    assert.ok(await esperar(() => recebidos.some((m) => m.type === "crm.atividade" && m.recipient.email === "vendas@teste.local" && m.link.endsWith(`/#/m/crm/${lead.id}`))));
    // Sem responsável não dá para ter data.
    assert.equal((await vend.request("/api/crm", { action: "activity", leadId: lead.id, activity: { kind: "ligacao", due: `${dia}T10:00` } })).status, 400);
    // Apagar a atividade tira o compromisso da Agenda.
    const d = await vend.request("/api/crm", { action: "activityDelete", id: a.id });
    assert.equal(d.data.lead.activities.length, 0);
    assert.ok(!(await vend.request(`/api/agenda?view=range&from=${dia}&to=${dia}`)).data.events.some((e) => e.id === a.eventId));
    const n = await vend.request("/api/crm", { action: "note", id: lead.id, text: "Pediu retorno na sexta." });
    assert.equal(n.data.lead.history[0].text, "Pediu retorno na sexta.");
  });

  test("proposta a partir do lead: enviada move o lead; aceita fecha como ganho", async () => {
    const t = (await vend.request(`/api/pricing?table=${(await vend.request("/api/pricing")).data.tables[0].id}`)).data.table;
    const nova = {
      client: { kind: "pj", document: "", legalName: "Clínica Sorriso", tradeName: "", contactName: "Rui", email: "rui@sorriso.test", phone: "", taxRegime: null, segment: "Clínica" },
      companyId: null, tableId: t.id,
      answers: { regimeId: t.doc.regimes[0].id, faturamento: 80000, criterios: {}, extras: [] },
      offers: [{ planId: t.doc.planos[0].id, price: 1500 }], validUntil: somarDias(hoje, 15), intro: "", conditions: "",
    };
    const s = await vend.request("/api/proposals", { action: "save", proposal: nova, leadId: lead.id });
    assert.equal(s.status, 201, s.text);
    const enviada = await vend.request("/api/proposals", { action: "send", id: s.data.proposal.id, revision: s.data.proposal.revision });
    assert.equal(enviada.status, 200, enviada.text);
    lead = (await vend.request(`/api/crm?id=${lead.id}`)).data.lead;
    assert.equal(lead.stage, "proposta");
    assert.equal(Number(lead.value), 1500);
    assert.equal(lead.proposals[0].status, "enviada");
    const ok = await anon.request("/api/public", { action: "decide", token: enviada.data.proposal.token, accept: true, planId: t.doc.planos[0].id, name: "Rui", email: "rui@sorriso.test" });
    assert.equal(ok.status, 200, ok.text);
    lead = (await vend.request(`/api/crm?id=${lead.id}`)).data.lead;
    assert.equal(lead.stage, "ganho");
    assert.ok(lead.closedAt);
    assert.ok(lead.history.some((x) => x.kind === "proposta" && /aceita/.test(x.text)));
  });

  test("formulário de contato (n8n): cria o lead uma vez e avisa a equipe", async () => {
    const corpo = JSON.stringify({ action: "lead", lead: { name: "Padaria Boa", contactName: "Ana", email: "ana@padaria.test", phone: "41988887777", notes: "Quero saber os planos" } });
    const enviar = () => fetch(`${base}/api/n8n`, { method: "POST", headers: { "Content-Type": "application/json", "X-Fintria-Signature": assinar(env.N8N_SECRET, corpo, Math.floor(Date.now() / 1000)) }, body: corpo });
    const r = await enviar();
    assert.equal(r.status, 201, await r.clone().text());
    const r2 = await (await enviar()).json();
    assert.equal(r2.duplicate, true);
    const leads = (await vend.request("/api/crm")).data.leads.filter((l) => l.name === "Padaria Boa");
    assert.equal(leads.length, 1);
    assert.equal(leads[0].source, "formulario");
    assert.ok(await esperar(() => recebidos.some((m) => m.type === "crm.lead" && m.recipient.email === "vendas@teste.local")));
    // Armadilha preenchida (robô): responde OK e não cria nada.
    const robo = JSON.stringify({ action: "lead", armadilha: "http://spam.test", lead: { name: "Robô", email: "robo@spam.test" } });
    const rr = await fetch(`${base}/api/n8n`, { method: "POST", headers: { "Content-Type": "application/json", "X-Fintria-Signature": assinar(env.N8N_SECRET, robo, Math.floor(Date.now() / 1000)) }, body: robo });
    assert.deepEqual(await rr.json(), { ignored: true });
    assert.equal((await vend.request("/api/crm")).data.leads.filter((l) => l.name === "Robô").length, 0);
    // Sem assinatura, nada.
    assert.equal((await fetch(`${base}/api/n8n`, { method: "POST", headers: { "Content-Type": "application/json" }, body: corpo })).status, 401);
  });

  test("formulário de contato: limite por telefone e por hora", async () => {
    const mandar = async (lead) => {
      const c = JSON.stringify({ action: "lead", lead });
      const r = await fetch(`${base}/api/n8n`, { method: "POST", headers: { "Content-Type": "application/json", "X-Fintria-Signature": assinar(env.N8N_SECRET, c, Math.floor(Date.now() / 1000)) }, body: c });
      return r.json();
    };
    // O telefone do teste anterior já tem 1 lead: mais 2 passam, o quarto devolve o último.
    const a = await mandar({ name: "Padaria Boa 2", email: "b@padaria.test", phone: "41988887777" });
    const b = await mandar({ name: "Padaria Boa 3", email: "c@padaria.test", phone: "41988887777" });
    const c = await mandar({ name: "Padaria Boa 4", email: "d@padaria.test", phone: "41988887777" });
    assert.equal(a.duplicate, false);
    assert.equal(b.duplicate, false);
    assert.deepEqual([c.duplicate, c.limited, c.id], [true, true, b.id]);
    // Acima de 20 por hora: grava, mas sem avisar a equipe.
    let n = 0;
    let r;
    do r = await mandar({ name: `Lead ${++n}`, email: `l${n}@massa.test` });
    while (r.notified && n < 30);
    assert.equal(r.notified, false);
    assert.equal(db.psql("SELECT count(*) FROM adm_private.leads WHERE created_by IS NULL").trim(), "21");
  });

  test("apagar o lead tira do funil", async () => {
    assert.equal((await leitor.request("/api/crm", { action: "delete", id: lead.id })).status, 403);
    assert.equal((await vend.request("/api/crm", { action: "delete", id: lead.id })).status, 200);
    assert.equal((await vend.request(`/api/crm?id=${lead.id}`)).status, 404);
  });
});
