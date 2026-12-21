// Integração com o n8n (avisos assinados, resumo diário e caixa de recebimento) contra
// PostgreSQL + PostgREST reais. O webhook do n8n é um servidor local que guarda o que recebe.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { createDevServer } from "../../scripts/serve.js";
import { client, startDb } from "../helpers/db-harness.mjs";
import { assinar, conferirAssinatura } from "../../server/n8n.js";
import { empresaVazia } from "../../assets/js/shared/empresas.js";
import { hojeBrasil, somarDias } from "../../assets/js/shared/tarefas.js";

let db, server, base, admin, webhook;
const SENHA = "Provisoria123";
const SECRET = randomBytes(32).toString("hex");
const hoje = hojeBrasil();
const recebidos = [];
let webhookFora = false;

before(async () => {
  db = await startDb({ adminEmail: "admin@teste.local", adminPassword: "SenhaAdmin123" });
  webhook = createServer((req, res) => {
    let corpo = "";
    req.on("data", (c) => (corpo += c));
    req.on("end", () => {
      if (webhookFora) return res.writeHead(502).end();
      recebidos.push({ assinatura: req.headers["x-fintria-signature"], corpo, dados: JSON.parse(corpo) });
      res.writeHead(200).end("{}");
    });
  });
  await new Promise((ok) => webhook.listen(0, "127.0.0.1", ok));
  const env = {
      AUTH_SESSION_SECRET: randomBytes(32).toString("hex"),
      DB_API_URL: db.apiUrl,
      DB_JWT_SECRET: db.jwtSecret,
      DB_ALLOW_LOCAL_HTTP: "true",
      N8N_SECRET: SECRET,
      N8N_WEBHOOK_URL: `http://127.0.0.1:${webhook.address().port}/webhook/fintria`,
      INBOX_ADDRESS: "docs@fintria.test",
  };
  server = createDevServer({ env });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${server.address().port}`;
  env.APP_ORIGIN = base; // links dos avisos
  admin = client(base);
  assert.equal((await admin.login("admin@teste.local", "SenhaAdmin123")).status, 200);
});
after(() => {
  server?.close();
  webhook?.close();
  db?.stop();
});

async function usuario(email, modules, team) {
  const r = await admin.request("/api/users", { action: "create", name: email.split("@")[0], email, password: SENHA, modules, ...(team ? { team } : {}) });
  assert.equal(r.status, 201, r.text);
  const c = client(base);
  assert.equal((await c.login(email, SENHA)).status, 200);
  return { c, id: r.data.user.id };
}
async function empresa(doc, nome, tradeName, members = []) {
  const r = await admin.request("/api/companies", { action: "save", id: null, revision: null, company: { ...empresaVazia(), document: doc, legalName: nome, tradeName, status: "ativa", members } });
  assert.equal(r.status, 201, r.text);
  return r.data.company.id;
}
// Chamada do n8n, assinada.
async function n8n(body, { segredo = SECRET, t = Math.floor(Date.now() / 1000), corpo } = {}) {
  const texto = corpo ?? JSON.stringify(body);
  const r = await fetch(`${base}/api/n8n`, { method: "POST", headers: { "Content-Type": "application/json", "X-Fintria-Signature": assinar(segredo, texto, t) }, body: texto });
  const text = await r.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {}
  return { status: r.status, data, text };
}
const tarefa = (c, company, routine, key, op, value = {}) => c.request("/api/tasks", { action: "task", company, routine, key, op, value });
const doTipo = (tipo) => recebidos.filter((r) => r.dados.type === tipo);

describe("n8n", () => {
  let op, opId, gestor, aId, bId, semEmpresa;

  test("migração, chave de recebimento e assinatura", async () => {
    assert.match(db.psql("SELECT string_agg(version, ',' ORDER BY version) FROM adm_private.schema_migrations;"), /(^|,)009_n8n(,|$)/);
    ({ c: op, id: opId } = await usuario("op@teste.local", [{ key: "tarefas", access: "write" }], { role: "operador", scope: "linked", monthlyHours: 160 }));
    ({ c: gestor } = await usuario("gestor@teste.local", [{ key: "tarefas", access: "write" }], { role: "gestor", scope: "all", monthlyHours: 160 }));
    aId = await empresa("11.222.333/0001-81", "Padaria Pao Quente Ltda", "Padaria Pão Quente", [{ userId: opId, lead: true }]);
    bId = await empresa("11.444.777/0001-61", "Clínica Vida Ltda", "");
    assert.equal(db.psql(`SELECT inbox_key FROM adm_private.companies WHERE id = '${aId}';`), "padaria-pao-quente");
    assert.equal(db.psql(`SELECT inbox_key FROM adm_private.companies WHERE id = '${bId}';`), "clinica-vida-ltda");

    assert.equal((await n8n({ action: "ping" })).status, 200);
    assert.equal((await n8n({ action: "ping" }, { segredo: randomBytes(32).toString("hex") })).status, 401);
    assert.equal((await n8n({ action: "ping" }, { t: Math.floor(Date.now() / 1000) - 600 })).status, 401);
    // Mesmo JSON com outra formatação continua valendo; conteúdo diferente, não.
    const r = await fetch(`${base}/api/n8n`, { method: "POST", headers: { "Content-Type": "application/json", "X-Fintria-Signature": assinar(SECRET, '{"action":"ping"}', Math.floor(Date.now() / 1000)) }, body: '{ "action": "ping" }' });
    assert.equal(r.status, 200);
    const r2 = await fetch(`${base}/api/n8n`, { method: "POST", headers: { "Content-Type": "application/json", "X-Fintria-Signature": assinar(SECRET, '{"action":"ping"}', Math.floor(Date.now() / 1000)) }, body: '{"action":"flush"}' });
    assert.equal(r2.status, 401);
    // Um usuário logado não chega às funções do n8n pela API do sistema.
    assert.equal((await admin.request("/api/n8n", { action: "ping" })).status, 401);

    const c = await op.request(`/api/comms?company=${aId}`);
    assert.equal(c.status, 200, c.text);
    assert.equal(c.data.inbox.address, "docs+padaria-pao-quente@fintria.test");
    assert.equal(c.data.inboxReady, true);
  });

  test("avisos de tarefa atribuída e reaberta vão assinados ao webhook", async () => {
    const doc = { rotinas: [{ id: "conciliar", nome: "Conciliar banco", prioridade: "alta", inicio: somarDias(hoje, -2), repeticao: { tipo: "diaria", diasUteis: false }, responsavel: opId }] };
    const r = await gestor.request("/api/tasks", { action: "saveRoutines", company: aId, revision: null, doc });
    assert.equal(r.status, 200, r.text);
    const [aviso] = doTipo("tarefa.atribuida");
    assert.ok(aviso, "aviso de tarefa atribuída");
    assert.ok(conferirAssinatura(SECRET, aviso.assinatura, aviso.corpo, Date.now()));
    assert.equal(aviso.dados.recipient.email, "op@teste.local");
    assert.equal(aviso.dados.data.task, "Conciliar banco");
    assert.equal(aviso.dados.data.company, "Padaria Pão Quente");
    assert.equal(aviso.dados.data.by, "gestor");
    assert.equal(aviso.dados.link, `${base}/#/m/tarefas/empresa/${aId}`);
    // Salvar de novo sem trocar o responsável não avisa outra vez.
    const rev = (await gestor.request(`/api/tasks?view=routines&company=${aId}`)).data.revision;
    assert.equal((await gestor.request("/api/tasks", { action: "saveRoutines", company: aId, revision: rev, doc })).status, 200);
    assert.equal(doTipo("tarefa.atribuida").length, 1);
    // Quem reabre a própria tarefa não recebe aviso; reaberta por outra pessoa, sim.
    assert.equal((await tarefa(op, aId, "conciliar", hoje, "complete")).status, 200);
    assert.equal((await tarefa(op, aId, "conciliar", hoje, "reopen", { reason: "Faltou o cartão" })).status, 200);
    assert.equal(doTipo("tarefa.reaberta").length, 0);
    assert.equal((await tarefa(op, aId, "conciliar", hoje, "complete")).status, 200);
    assert.equal((await tarefa(gestor, aId, "conciliar", hoje, "reopen", { reason: "Saldo não confere" })).status, 200);
    const [reaberta] = doTipo("tarefa.reaberta");
    assert.equal(reaberta.dados.data.reason, "Saldo não confere");
    assert.equal(reaberta.dados.recipient.id, opId);
    assert.equal(db.psql("SELECT count(*) FROM adm_private.outbox WHERE state = 'enviado';"), "2");
  });

  test("caixa de recebimento: empresa pelo endereço, repetidas e anexos", async () => {
    const l = await n8n({ action: "lookup", to: "Fintria Docs <docs+padaria-pao-quente@fintria.test>", from: "Marta <marta@padaria.test>" });
    assert.equal(l.status, 200, l.text);
    assert.deepEqual([l.data.found, l.data.companyId, l.data.blocked, l.data.key], [true, aId, false, "padaria-pao-quente"]);
    const email = {
      action: "communication",
      to: ["docs+padaria-pao-quente@fintria.test"],
      from: "Marta <MARTA@padaria.test>",
      fromName: "Marta",
      subject: "Boletos de dezembro",
      text: "Seguem os boletos para agendar.",
      receivedAt: new Date().toISOString(),
      messageId: "<msg-1@padaria.test>",
      attachments: [{ name: "boleto.pdf", url: "https://drive.google.com/file/d/1", size: 1200, mimeType: "application/pdf" }],
    };
    const c = await n8n(email);
    assert.equal(c.status, 201, c.text);
    assert.equal(c.data.status, "registrada");
    assert.equal((await n8n(email)).data.status, "repetida");
    assert.equal((await n8n({ ...email, messageId: "<x>", attachments: [{ name: "a", url: "javascript:alert(1)" }] })).status, 400);
    const aviso = doTipo("comunicacao.recebida").at(-1);
    assert.equal(aviso.dados.recipient.id, opId); // responsável principal
    assert.equal(aviso.dados.link, `${base}/#/m/tarefas/empresa/${aId}/comunicacoes`);
    const lista = await op.request(`/api/comms?company=${aId}`);
    assert.equal(lista.data.items.length, 1);
    assert.equal(lista.data.items[0].from, "marta@padaria.test");
    assert.equal(lista.data.items[0].attachments[0].name, "boleto.pdf");
    assert.equal(lista.data.pending, 1);

    // Não foi para a caixa (newsletter numa caixa pessoal, o próprio aviso do sistema): não entra.
    const fora = await n8n({ action: "lookup", to: ["pessoa@fintria.test"], from: "Sympla <noreply@sympla.test>" });
    assert.deepEqual([fora.status, fora.data.found, fora.data.blocked, !!fora.data.ignored], [200, false, true, true]);
    const avisosAntes = doTipo("comunicacao.recebida").length;
    const ig = await n8n({ ...email, to: ["pessoa@fintria.test"], messageId: "<aviso@x>", subject: "E-mail recebido (empresa não identificada): Oferta" });
    assert.deepEqual([ig.status, ig.data.status], [200, "ignorada"]);
    assert.equal(db.psql("SELECT count(*) FROM adm_private.communications WHERE message_id = '<aviso@x>';"), "0");
    assert.equal(doTipo("comunicacao.recebida").length, avisosAntes);

    // Sem chave conhecida: fica sem empresa, visível só para gestores, que a levam à empresa certa.
    const s = await n8n({ ...email, to: "docs@fintria.test", messageId: "<msg-2@x>", from: "contador@escritorio.test", subject: "Guias" });
    assert.equal(s.data.status, "registrada");
    semEmpresa = s.data.id;
    assert.equal((await op.request("/api/comms")).data.items.some((i) => i.id === semEmpresa), false);
    const g = await gestor.request("/api/comms");
    assert.ok(g.data.items.some((i) => i.id === semEmpresa && i.companyId === null));
    assert.equal((await op.request("/api/comms", { action: "assign", id: semEmpresa, company: bId })).status, 404);
    const mov = await gestor.request("/api/comms", { action: "assign", id: semEmpresa, company: bId });
    assert.equal(mov.status, 200, mov.text);
    assert.equal(mov.data.item.company, "Clínica Vida Ltda");
  });

  test("caixa geral: empresa pelo remetente (contato, contador, domínio) e o resto ignorado", async () => {
    const contato = (name, email) => ({ name, role: "", email, phone: "", main: false, notes: "" });
    const salvar = async (doc, nome, extra) => {
      const r = await admin.request("/api/companies", { action: "save", id: null, revision: null, company: { ...empresaVazia(), document: doc, legalName: nome, status: "ativa", ...extra } });
      assert.equal(r.status, 201, r.text);
      return r.data.company.id;
    };
    const contador = { name: "Escritório", firm: "Contábil Ltda", email: "fiscal@contabil.test", phone: "" };
    const cId = await salvar("45.723.174/0001-10", "Mercado Bom Preço Ltda", { contacts: [contato("Ana", "ana@bompreco.test"), contato("Dono", "dono.mercado@gmail.com")], accountant: contador });
    const dId = await salvar("04.252.011/0001-10", "Oficina Rápida Ltda", { accountant: contador });
    let n = 0;
    const chega = (from, extra = {}) =>
      n8n({ action: "communication", to: ["wellington@fintria.test"], from, fromName: "", subject: "Documento", text: "Segue.", receivedAt: new Date().toISOString(), messageId: `<geral-${++n}@x>`, attachments: [], ...extra });
    const como = async (from) => (await n8n({ action: "lookup", to: ["wellington@fintria.test"], from })).data;

    // Contato exato, mesmo mandando para outra caixa.
    assert.deepEqual(await como("Ana <ANA@bompreco.test>"), { found: true, companyId: cId, company: "Mercado Bom Preço Ltda", driveUrl: "", blocked: false, how: "remetente", ambiguous: false, key: null, inboxFolder: "" });
    let r = await chega("Ana <ana@bompreco.test>");
    assert.deepEqual([r.status, r.data.status, r.data.companyId, r.data.how], [201, "registrada", cId, "remetente"]);
    // Outro e-mail do mesmo domínio da empresa.
    r = await chega("financeiro@bompreco.test");
    assert.deepEqual([r.data.status, r.data.companyId, r.data.how], ["registrada", cId, "dominio"]);
    // Gmail: só o endereço exato do contato; o domínio gratuito não vale.
    assert.equal((await chega("dono.mercado@gmail.com")).data.companyId, cId);
    assert.equal((await chega("outra.pessoa@gmail.com")).data.status, "ignorada");
    // Contador de duas empresas: entra sem empresa, para um gestor escolher.
    r = await chega("fiscal@contabil.test");
    assert.deepEqual([r.data.status, r.data.companyId], ["registrada", null]);
    assert.equal((await como("fiscal@contabil.test")).ambiguous, true);
    assert.ok(dId);
    // Newsletter e a própria equipe (ex.: avisos do sistema) não entram nem geram aviso.
    const avisos = doTipo("comunicacao.recebida").length;
    for (const de of ["Sympla <noreply@sympla.test>", "op@teste.local"]) {
      assert.equal((await chega(de)).data.status, "ignorada", de);
      assert.equal((await como(de)).blocked, true, de);
    }
    assert.equal(doTipo("comunicacao.recebida").length, avisos);
    // A equipe encaminhando para a caixa (docs+chave@) continua valendo.
    r = await chega("op@teste.local", { to: ["docs+clinica-vida-ltda@fintria.test"] });
    assert.deepEqual([r.data.status, r.data.companyId], ["registrada", bId]);
  });

  test("tratar, bloquear remetente e mudar o endereço", async () => {
    const [item] = (await op.request(`/api/comms?company=${aId}`)).data.items;
    const t = await op.request("/api/comms", { action: "handle", id: item.id, status: "tratada", note: "Boletos agendados." });
    assert.equal(t.status, 200, t.text);
    assert.equal(t.data.item.handledBy, "op");
    assert.equal((await op.request(`/api/comms?company=${aId}`)).data.items.length, 0);
    assert.equal((await op.request(`/api/comms?company=${aId}&status=tratada`)).data.items[0].note, "Boletos agendados.");
    assert.equal((await op.request(`/api/comms?company=${bId}`)).status, 404);

    assert.equal((await op.request("/api/comms", { action: "block", company: aId, sender: "propaganda" })).status, 400);
    assert.equal((await op.request("/api/comms", { action: "block", company: aId, sender: "@spam.test" })).status, 200);
    assert.equal((await op.request("/api/comms", { action: "block", company: null, sender: "x@y.test" })).status, 403);
    assert.equal((await gestor.request("/api/comms", { action: "block", company: null, sender: "newsletter@banco.test" })).status, 200);
    assert.equal((await n8n({ action: "lookup", to: "docs+padaria-pao-quente@fintria.test", from: "ofertas@spam.test" })).data.blocked, true);
    assert.equal((await n8n({ action: "lookup", to: "docs+clinica-vida-ltda@fintria.test", from: "newsletter@banco.test" })).data.blocked, true);
    assert.equal((await n8n({ action: "lookup", to: "docs+clinica-vida-ltda@fintria.test", from: "ofertas@spam.test" })).data.blocked, false);
    const b = await n8n({ action: "communication", to: "docs+padaria-pao-quente@fintria.test", from: "ofertas@spam.test", messageId: "<spam>", subject: "Promoção" });
    assert.equal(b.data.status, "bloqueada");
    assert.equal(db.psql("SELECT count(*) FROM adm_private.communications WHERE message_id = '<spam>';"), "0");
    assert.deepEqual((await op.request(`/api/comms?company=${aId}`)).data.inbox.blocked.map((x) => x.sender), ["@spam.test"]);

    assert.equal((await op.request("/api/comms", { action: "key", company: aId, key: "padaria" })).status, 403);
    assert.equal((await gestor.request("/api/comms", { action: "key", company: aId, key: "Pão!" })).status, 400);
    assert.equal((await gestor.request("/api/comms", { action: "key", company: aId, key: "clinica-vida-ltda" })).status, 409);
    const k = await gestor.request("/api/comms", { action: "key", company: aId, key: "padaria" });
    assert.deepEqual(k.data, { key: "padaria", address: "docs+padaria@fintria.test" });
    assert.equal((await n8n({ action: "lookup", to: "docs+padaria@fintria.test", from: "a@b.test" })).data.companyId, aId);
  });

  test("resumo diário: atrasadas, do dia e checklist vencido", async () => {
    assert.equal((await op.request("/api/tasks", { action: "checklistSave", company: aId, item: { nome: "Certificado digital", responsavel: opId, prazo: somarDias(hoje, -2) } })).status, 201);
    const r = await n8n({ action: "digest" });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.data.date, hoje);
    const p = r.data.people.find((x) => x.id === opId);
    assert.ok(p, JSON.stringify(r.data.people));
    assert.equal(p.email, "op@teste.local");
    assert.ok(p.totals.overdue >= 1, JSON.stringify(p)); // dias anteriores não concluídos
    assert.equal(p.today.length, 1); // reaberta hoje
    assert.deepEqual(p.checklist.map((c) => c.item), ["Certificado digital"]);
    assert.ok(r.data.people.every((x) => Object.values(x.totals).some(Boolean)));
    // Quem desliga o resumo sai da lista.
    assert.equal((await op.request("/api/account", { action: "prefs", events: true, digest: false })).status, 200);
    assert.equal((await n8n({ action: "digest" })).data.people.some((x) => x.id === opId), false);
    assert.deepEqual((await op.request("/api/account?view=prefs")).data.prefs, { events: true, digest: false });
  });

  test("webhook fora do ar: aviso fica na fila e sai depois; quem desliga os avisos não recebe", async () => {
    webhookFora = true;
    const antes = recebidos.length;
    assert.equal((await tarefa(gestor, aId, "conciliar", hoje, "complete")).status, 200);
    assert.equal((await tarefa(gestor, aId, "conciliar", hoje, "reopen", { reason: "De novo" })).status, 200);
    assert.equal(db.psql("SELECT count(*) FROM adm_private.outbox WHERE state = 'pendente' AND attempts = 1;"), "1");
    webhookFora = false;
    db.psql("UPDATE adm_private.outbox SET next_try = now() WHERE state = 'pendente';");
    const f = await n8n({ action: "flush" });
    assert.deepEqual([f.data.enviados, f.data.falhas], [1, 0]);
    assert.equal(recebidos.length, antes + 1);
    assert.equal((await op.request("/api/account", { action: "prefs", events: false, digest: true })).status, 200);
    assert.equal((await tarefa(gestor, aId, "conciliar", hoje, "complete")).status, 200);
    assert.equal((await tarefa(gestor, aId, "conciliar", hoje, "reopen", { reason: "Mais uma" })).status, 200);
    assert.equal(recebidos.length, antes + 1);
  });
});
