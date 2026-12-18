// Fase 16 contra PostgreSQL + PostgREST reais: pedido de documento ao cliente (e-mail, lembretes,
// fechamento automático pela caixa de recebimento), atraso do cliente nos relatórios de prazo e
// relatório mensal ao cliente (rascunho, envio, página pública, aviso do início do mês).
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { createDevServer } from "../../scripts/serve.js";
import { assinar } from "../../server/n8n.js";
import { createN8nHandler } from "../../server/n8n-api.js";
import { client, startDb } from "../helpers/db-harness.mjs";
import { empresaVazia } from "../../assets/js/shared/empresas.js";
import { criarCalendario, hojeBrasil, somarDias } from "../../assets/js/shared/tarefas.js";

let db, server, base, admin, gestor, gestorId, op, opId, leitor, webhook, env;
let webhookFora = false;
const SENHA = "Provisoria123";
const hoje = hojeBrasil();
const mes = hoje.slice(0, 7);
const recebidos = [];
const doTipo = (t) => recebidos.filter((r) => r.type === t);

before(async () => {
  db = await startDb();
  webhook = createServer((req, res) => {
    let corpo = "";
    req.on("data", (c) => (corpo += c));
    req.on("end", () => {
      if (webhookFora) return res.writeHead(502).end();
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
    INBOX_ADDRESS: "docs@fintria.test",
  };
  server = createDevServer({ env });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${server.address().port}`;
  env.APP_ORIGIN = base;
  admin = client(base);
  assert.equal((await admin.login("admin@teste.local", "SenhaAdmin123")).status, 200);
  ({ c: gestor, id: gestorId } = await usuario("gestor@teste.local", "write"));
  ({ c: op, id: opId } = await usuario("op@teste.local", "write"));
  ({ c: leitor } = await usuario("leitor@teste.local", "read"));
});
after(() => {
  server?.close();
  webhook?.close();
  db?.stop();
});

async function usuario(email, access) {
  const r = await admin.request("/api/users", { action: "create", name: email.split("@")[0], email, password: SENHA, modules: [{ key: "tarefas", access }], team: { role: "gestor", scope: "all", monthlyHours: 160 } });
  assert.equal(r.status, 201, r.text);
  const c = client(base);
  assert.equal((await c.login(email, SENHA)).status, 200);
  return { c, id: r.data.user.id };
}
async function empresa(doc, nome, contacts = []) {
  const r = await admin.request("/api/companies", { action: "save", id: null, revision: null, company: { ...empresaVazia(), document: doc, legalName: nome, status: "ativa", contacts, members: [{ userId: gestorId, lead: true }] } });
  assert.equal(r.status, 201, r.text);
  return r.data.company.id;
}
// Chamada do n8n, assinada. "quando" (instante em ms): hora dos lembretes de documento.
async function n8n(body, quando = null) {
  const texto = JSON.stringify(body);
  const req = new Request(`${base}/api/n8n`, { method: "POST", headers: { "Content-Type": "application/json", "X-Fintria-Signature": assinar(env.N8N_SECRET, texto, Math.floor(Date.now() / 1000)) }, body: texto });
  const r = quando === null ? await fetch(req) : await createN8nHandler({ env, relogio: () => quando })(req);
  return { status: r.status, data: await r.json().catch(() => null) };
}
const meioDia = (dia) => Date.parse(`${dia}T15:00:00Z`); // 12h em Brasília
const pedido = (c, extra) => c.request("/api/tasks", { action: "docRequest", company: aId, routine: "conciliar", key: hoje, item: "Extrato de novembro", message: "Pode ser em PDF.", recipient: "marta@padaria.test", ...extra });
let aId;

describe("Documentos do cliente e relatório mensal", () => {
  let p1;

  test("pedido de documento: contexto, permissões e e-mail ao cliente", async () => {
    aId = await empresa("11.222.333/0001-81", "Padaria Pão Quente Ltda", [{ name: "Marta Souza", role: "Sócia", email: "marta@padaria.test", phone: "(41) 99999-0000", main: true }]);
    const doc = { rotinas: [{ id: "conciliar", nome: "Conciliar banco", prioridade: "media", inicio: somarDias(hoje, -6), repeticao: { tipo: "diaria", diasUteis: false }, responsavel: opId }] };
    assert.equal((await gestor.request("/api/tasks", { action: "saveRoutines", company: aId, revision: null, doc })).status, 200);

    const ctx = await gestor.request(`/api/tasks?view=docContext&company=${aId}`);
    assert.equal(ctx.status, 200, ctx.text);
    assert.equal(ctx.data.contact.email, "marta@padaria.test");
    assert.equal(ctx.data.contact.name, "Marta Souza");
    assert.equal(ctx.data.inbox, "docs+padaria-pao-quente-ltda@fintria.test");
    assert.equal(ctx.data.emailReady, true);

    assert.equal((await pedido(leitor)).status, 403);
    assert.equal((await pedido(gestor, { recipient: "nao-e-email" })).status, 400);
    assert.equal((await pedido(gestor, { item: " " })).status, 400);
    assert.equal((await pedido(gestor, { routine: "outra" })).status, 404);

    // n8n fora do ar: o pedido não fica registrado.
    webhookFora = true;
    assert.equal((await pedido(gestor)).status, 503);
    webhookFora = false;
    assert.equal(db.psql("SELECT count(*) FROM adm_private.doc_requests;"), "0");

    const r = await pedido(gestor);
    assert.equal(r.status, 201, r.text);
    p1 = r.data.request;
    const [email] = doTipo("cliente.documento");
    assert.equal(email.recipient.email, "marta@padaria.test");
    assert.equal(email.data.item, "Extrato de novembro");
    assert.equal(email.data.inbox, "docs+padaria-pao-quente-ltda@fintria.test");
    assert.equal(email.data.reminder, 0);
    assert.ok(p1.nextReminder > hoje);

    const dia = await op.request(`/api/tasks?view=day&date=${hoje}&user=all&company=${aId}`);
    const item = dia.data.items.find((i) => i.chave === hoje);
    assert.equal(item.aguardandoCliente, true);
    assert.equal(item.pedidos[0].item, "Extrato de novembro");
  });

  test("lembretes: em dia útil a partir das 9h, até o máximo, e aviso quando acabam", async () => {
    const proximo = p1.nextReminder;
    // Antes da data do lembrete: nada sai.
    const r0 = await n8n({ action: "reminders" }, meioDia(hoje) < Date.now() ? Date.now() : meioDia(hoje));
    assert.equal(r0.status, 200, JSON.stringify(r0.data));
    assert.equal(r0.data.documents, 0);
    // 8h no dia do lembrete: ainda não.
    const r8 = await n8n({ action: "reminders" }, meioDia(proximo) - 4 * 3600e3);
    assert.equal(r8.status, 200, JSON.stringify(r8.data));
    assert.equal(r8.data.documents, 0);
    const r = await n8n({ action: "reminders" }, meioDia(proximo));
    assert.equal(r.status, 200);
    assert.equal(r.data.documents, 1);
    assert.equal(doTipo("cliente.documento").at(-1).data.reminder, 1);
    assert.equal(db.psql(`SELECT reminders FROM adm_private.doc_requests WHERE id = '${p1.id}';`), "1");
    // De novo no mesmo dia: o próximo já foi para frente.
    assert.equal((await n8n({ action: "reminders" }, meioDia(proximo))).data.documents, 0);

    // Último lembrete: para e avisa quem pediu e o responsável da tarefa.
    db.psql(`UPDATE adm_private.doc_requests SET reminders = 3, next_reminder_on = '${proximo}' WHERE id = '${p1.id}';`);
    assert.equal((await n8n({ action: "reminders" }, meioDia(proximo))).data.documents, 1);
    assert.equal(db.psql(`SELECT reminders || '|' || coalesce(next_reminder_on::text, '-') FROM adm_private.doc_requests WHERE id = '${p1.id}';`), "4|-");
    const avisos = doTipo("documento.sem_resposta");
    assert.deepEqual(avisos.map((a) => a.recipient.id).sort(), [gestorId, opId].sort());
    assert.equal(avisos[0].link, `${base}/#/m/tarefas/empresa/${aId}`);
  });

  test("e-mail com anexo avisa para conferir; \"Já recebi\" fecha como recebido por e-mail", async () => {
    const semAnexo = { action: "communication", to: ["docs+padaria-pao-quente-ltda@fintria.test"], from: "marta@padaria.test", fromName: "Marta", subject: "Oi", text: "Já mando.", receivedAt: new Date().toISOString(), messageId: "<sem-anexo@x>", attachments: [] };
    assert.equal((await n8n(semAnexo)).status, 201);
    assert.equal(db.psql(`SELECT closed_at IS NULL FROM adm_private.doc_requests WHERE id = '${p1.id}';`), "t");
    const r = await n8n({ ...semAnexo, subject: "Extrato", messageId: "<com-anexo@x>", attachments: [{ name: "extrato.pdf", url: "https://drive.google.com/file/d/1", size: 1000, mimeType: "application/pdf" }] });
    assert.equal(r.status, 201);
    // Não fecha sozinho (o anexo pode ser outro arquivo): marca o anexo e avisa para conferir.
    assert.equal(db.psql(`SELECT (closed_at IS NULL) || '|' || (attachment_at IS NOT NULL) FROM adm_private.doc_requests WHERE id = '${p1.id}';`), "true|true");
    const avisos = doTipo("documento.recebido");
    assert.deepEqual(avisos.map((a) => a.recipient.id).sort(), [gestorId, opId].sort());
    assert.equal(avisos[0].data.item, "Extrato de novembro");
    const dia = await op.request(`/api/tasks?view=day&date=${hoje}&user=all&company=${aId}`);
    const item = dia.data.items.find((i) => i.chave === hoje);
    assert.equal(item.aguardandoCliente, true);
    assert.equal(item.anexoChegou, true);
    assert.equal(item.pedidos[0].email.subject, "Extrato");
    assert.equal(item.pedidos[0].email.attachments, 1);
    const f = await op.request("/api/tasks", { action: "docClose", id: p1.id, received: true });
    assert.equal(f.status, 200, f.text);
    assert.equal(f.data.request.closedHow, "email");
    const depois = (await op.request(`/api/tasks?view=day&date=${hoje}&user=all&company=${aId}`)).data.items.find((i) => i.chave === hoje);
    assert.deepEqual([depois.aguardandoCliente, depois.anexoChegou], [false, false]);
  });

  test("fechar à mão e atraso do cliente no relatório de prazos", async () => {
    // Pedido feito antes do dia previsto de uma ocorrência que atrasou: atraso do cliente.
    const atrasada = somarDias(hoje, -2);
    const r = await pedido(gestor, { key: atrasada, item: "Fatura do cartão" });
    assert.equal(r.status, 201, r.text);
    db.psql(`UPDATE adm_private.doc_requests SET requested_at = now() - interval '4 days' WHERE id = '${r.data.request.id}';`);
    const rel = await gestor.request(`/api/tasks?view=report&from=${somarDias(hoje, -5)}&to=${hoje}&company=${aId}`);
    assert.equal(rel.status, 200, rel.text);
    const t = rel.data.tasks.total;
    assert.equal(t.atrasoCliente, 1);
    assert.ok(t.pctNoPrazoFintria === null || t.pctNoPrazoFintria >= t.pctNoPrazo);

    assert.equal((await leitor.request("/api/tasks", { action: "docClose", id: r.data.request.id, received: true })).status, 403);
    const f = await op.request("/api/tasks", { action: "docClose", id: r.data.request.id, received: true });
    assert.equal(f.status, 200, f.text);
    assert.equal(f.data.request.closedHow, "manual");
    assert.equal((await op.request("/api/tasks", { action: "docClose", id: r.data.request.id, received: false })).status, 409);
  });

  test("relatório ao cliente: rascunho, envio, página pública", async () => {
    const g = await gestor.request(`/api/tasks?view=clientReport&company=${aId}&month=${mes}`);
    assert.equal(g.status, 200, g.text);
    assert.equal(g.data.report, null);
    assert.equal(g.data.defaultRecipient, "marta@padaria.test");
    assert.ok(g.data.summary.total > 0);
    assert.equal(g.data.summary.tarefas[0].nome, "Conciliar banco");
    assert.ok(g.data.summary.pendencias.some((p) => p.item === "Extrato de novembro"));
    assert.equal((await gestor.request(`/api/tasks?view=clientReport&company=${aId}&month=2999-01`)).status, 400);
    assert.equal((await gestor.request("/api/tasks", { action: "reportSave", company: aId, month: "2999-01", revision: null })).status, 400);

    const base0 = { company: aId, month: mes, highlights: "Conciliação em dia.", recipient: "marta@padaria.test" };
    assert.equal((await leitor.request("/api/tasks", { action: "reportSave", ...base0, revision: null })).status, 403);
    const s = await gestor.request("/api/tasks", { action: "reportSave", ...base0, revision: null });
    assert.equal(s.status, 200, s.text);
    assert.equal(s.data.report.status, "rascunho");
    assert.equal(s.data.link, null);
    assert.equal((await gestor.request("/api/tasks", { action: "reportSend", ...base0, revision: 9 })).status, 409);
    // n8n fora do ar: o texto fica salvo com o link, mas o relatório não conta como enviado.
    webhookFora = true;
    assert.equal((await gestor.request("/api/tasks", { action: "reportSend", ...base0, revision: s.data.report.revision })).status, 503);
    webhookFora = false;
    const falhou = await gestor.request(`/api/tasks?view=clientReport&company=${aId}&month=${mes}`);
    assert.equal(falhou.data.report.status, "rascunho");
    assert.ok(falhou.data.link);
    const e = await gestor.request("/api/tasks", { action: "reportSend", ...base0, revision: falhou.data.report.revision });
    assert.equal(e.status, 200, e.text);
    assert.equal(e.data.report.status, "enviado");
    const [email] = doTipo("cliente.relatorio");
    assert.equal(email.recipient.email, "marta@padaria.test");
    assert.equal(email.link, e.data.link);
    assert.equal(e.data.link, falhou.data.link); // o mesmo link gravado antes
    const token = e.data.link.split("#relatorio/")[1];

    const anon = await fetch(`${base}/api/public`, { method: "POST", headers: { "Content-Type": "application/json", Origin: base }, body: JSON.stringify({ action: "report", token }) });
    assert.equal(anon.status, 200);
    const pub = (await anon.json()).report;
    assert.equal(pub.company, "Padaria Pão Quente Ltda");
    assert.equal(pub.highlights, "Conciliação em dia.");
    assert.equal(pub.from.name, "gestor");
    assert.equal(db.psql(`SELECT view_count FROM adm_private.client_reports WHERE company_id = '${aId}';`), "1");

    // Reenviar mantém o mesmo link.
    const e2 = await gestor.request("/api/tasks", { action: "reportSend", ...base0, revision: e.data.report.revision });
    assert.equal(e2.data.link, e.data.link);
    const lista = await leitor.request(`/api/tasks?view=clientReports&month=${mes}`);
    assert.equal(lista.data.companies.find((c) => c.id === aId).report.status, "enviado");
  });

  test("início do mês: avisa o responsável uma vez dos relatórios que faltam", async () => {
    const bId = await empresa("11.444.777/0001-61", "Clínica Vida Ltda");
    const cfg = await admin.request("/api/tasks?view=config");
    const cal = criarCalendario(cfg.data.doc);
    let dia = `${somarDias(`${mes}-01`, 40).slice(0, 7)}-01`;
    while (!cal.util(dia)) dia = somarDias(dia, 1);
    assert.ok(Number(dia.slice(8)) <= 7);
    await n8n({ action: "reminders" }, meioDia(dia));
    await n8n({ action: "reminders" }, meioDia(dia));
    const avisos = doTipo("relatorio.mensal");
    assert.equal(avisos.length, 1);
    assert.equal(avisos[0].recipient.id, gestorId);
    assert.deepEqual(avisos[0].data.companies, ["Clínica Vida Ltda"]); // a Padaria já recebeu o do mês
    assert.equal(avisos[0].link, `${base}/#/m/tarefas/relatorio-cliente`);
    assert.ok(bId);
  });
});
