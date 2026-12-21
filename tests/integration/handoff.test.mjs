// Fase 19 contra PostgreSQL + PostgREST reais: ficha de handoff (rascunho, envio, contatos na
// empresa, check-in na Agenda, aviso à equipe, boas-vindas ao cliente) e a pasta no Drive pelo n8n.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { createDevServer } from "../../scripts/serve.js";
import { assinar } from "../../server/n8n.js";
import { client, startDb } from "../helpers/db-harness.mjs";
import { empresaVazia } from "../../assets/js/shared/empresas.js";

let db, server, base, admin, gestor, gestorId, leitor, opera, webhook, env;
let webhookFora = false;
const SENHA = "Provisoria123";
const recebidos = [];
const doTipo = (t) => recebidos.filter((r) => r.type === t);

before(async () => {
  db = await startDb({ adminEmail: "admin@teste.local", adminPassword: "SenhaAdmin123" });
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
  // A ficha é preenchida por quem edita Contratos (migração 042); Tarefas só consulta.
  ({ c: gestor, id: gestorId } = await usuario("gestor@teste.local", "write", [{ key: "contratos", access: "write" }]));
  ({ c: opera } = await usuario("opera@teste.local", "write"));
  ({ c: leitor } = await usuario("leitor@teste.local", "read"));
});
after(() => {
  server?.close();
  webhook?.close();
  db?.stop();
});

async function usuario(email, access, extra = []) {
  const r = await admin.request("/api/users", { action: "create", name: email.split("@")[0], email, password: SENHA, modules: [{ key: "tarefas", access }, ...extra], team: { role: "gestor", scope: "all", monthlyHours: 160 } });
  assert.equal(r.status, 201, r.text);
  const c = client(base);
  assert.equal((await c.login(email, SENHA)).status, 200);
  return { c, id: r.data.user.id };
}
async function n8n(body) {
  const texto = JSON.stringify(body);
  const r = await fetch(`${base}/api/n8n`, { method: "POST", headers: { "Content-Type": "application/json", "X-Fintria-Signature": assinar(env.N8N_SECRET, texto, Math.floor(Date.now() / 1000)) }, body: texto });
  return { status: r.status, data: await r.json().catch(() => null) };
}

const ficha = (extra = {}) => ({
  clienteNome: "Marta Souza",
  dataContrato: "2026-12-01",
  vendedorId: null,
  decisorNome: "Marta Souza",
  decisorEmail: "marta@padaria.test",
  decisorCargo: "Sócia",
  decisorTelefone: "(41) 99999-0000",
  financeiroNome: "Rui Lima",
  financeiroEmail: "rui@padaria.test",
  porte: "me",
  regime: "simples",
  segmento: "comercio",
  motivos: ["visao", "crescimento"],
  dores: "Sem fluxo de caixa.",
  expectativas: "Relatório mensal confiável.",
  pacote: "Essencial",
  valorMensal: 1200,
  vencimento: "15",
  fidelidade: "12",
  faturamento: 80000,
  nfEmitidas: 40,
  nfRecebidas: 60,
  contasBancarias: 2,
  bpoAtual: "nao",
  erp: "Nenhum",
  emissorNf: "Prefeitura",
  sistemaFinanceiro: "Planilha",
  migracao: "3m",
  comunicacao: ["email", "whatsapp"],
  perfil: "pratico",
  docsBoasVindas: "Cartão CNPJ\n- Extratos de 3 meses",
  ...extra,
});

describe("Ficha de handoff (Fase 19)", () => {
  let cId;

  test("rascunho, permissões e validação", async () => {
    assert.match(db.psql("SELECT string_agg(version, ',') FROM adm_private.schema_migrations;"), /039_ajustes_handoff/);
    const r = await admin.request("/api/companies", { action: "save", id: null, revision: null, company: { ...empresaVazia(), document: "11.222.333/0001-81", legalName: "Padaria Pão Quente Ltda", status: "ativa", members: [{ userId: gestorId, lead: true }] } });
    assert.equal(r.status, 201, r.text);
    cId = r.data.company.id;

    // Sugestões: contrato mensal (não o projeto mais recente) e mensalidade em vigor, já reajustada.
    const contrato = (billing, monthly, dias) => `INSERT INTO adm_private.contracts (status, company_id, doc, body, body_hash, signed_at, signature)
      VALUES ('assinado', '${cId}', '{"terms": {"billing": "${billing}", "monthly": ${monthly}, "planName": "${billing}"}}', 'x', repeat('a', 64), now() - interval '${dias} days', '{}');`;
    db.psql(contrato("mensal", 1000, 400) + contrato("projeto", 5000, 1) +
      `INSERT INTO adm_private.company_fees (company_id, starts_on, amount) VALUES ('${cId}', date_trunc('month', now())::date, 1100);`);
    const sug = (await gestor.request(`/api/tasks?view=handoff&company=${cId}`)).data.defaults;
    assert.deepEqual([sug.pacote, sug.valorMensal], ["mensal", 1100]);

    const g = await leitor.request(`/api/tasks?view=handoff&company=${cId}`);
    assert.equal(g.status, 200, g.text);
    assert.equal(g.data.handoff, null);
    assert.equal(g.data.canEdit, false);
    assert.equal(g.data.inbox, "docs+padaria-pao-quente-ltda@fintria.test");
    assert.equal((await leitor.request("/api/tasks", { action: "handoffSave", company: cId, revision: null, doc: { clienteNome: "x" } })).status, 403);
    // Edita Tarefas mas não Contratos: só consulta, e sem o valor contratado.
    const op = await opera.request(`/api/tasks?view=handoff&company=${cId}`);
    assert.equal(op.status, 200, op.text);
    assert.equal(op.data.canEdit, false);
    assert.equal(op.data.defaults.valorMensal, undefined);
    assert.equal((await opera.request("/api/tasks", { action: "handoffSave", company: cId, revision: null, doc: { clienteNome: "x" } })).status, 403);

    // Rascunho aceita campos vazios; envio exige os obrigatórios; opção desconhecida é recusada.
    const s = await gestor.request("/api/tasks", { action: "handoffSave", company: cId, revision: null, doc: { clienteNome: "Marta" } });
    assert.equal(s.status, 200, s.text);
    assert.equal(s.data.handoff.status, "rascunho");
    const rev = s.data.handoff.revision;
    const falta = await gestor.request("/api/tasks", { action: "handoffSave", company: cId, revision: rev, doc: { clienteNome: "Marta" }, submit: true });
    assert.equal(falta.status, 400);
    assert.match(falta.data.error, /Preencha/);
    assert.equal((await gestor.request("/api/tasks", { action: "handoffSave", company: cId, revision: rev, doc: ficha({ porte: "gigante" }) })).status, 400);
    assert.equal((await gestor.request("/api/tasks", { action: "handoffSave", company: cId, revision: rev, doc: ficha({ motivos: ["visao", "crescimento", "fiscal"], motivosOutro: "Indicação" }) })).status, 400);
    assert.equal((await gestor.request("/api/tasks", { action: "handoffSave", company: cId, revision: rev + 5, doc: ficha() })).status, 409);
  });

  test("envio: contatos, check-in, aviso à equipe e boas-vindas", async () => {
    const rev = (await gestor.request(`/api/tasks?view=handoff&company=${cId}`)).data.handoff.revision;
    // n8n fora do ar: a ficha é enviada mesmo assim; as boas-vindas ficam para o botão.
    webhookFora = true;
    const r = await admin.request("/api/tasks", { action: "handoffSave", company: cId, revision: rev, doc: ficha({ vendedorId: gestorId }), submit: true });
    webhookFora = false;
    assert.equal(r.status, 200, r.text);
    assert.deepEqual([r.data.first, r.data.welcome, r.data.handoff.status], [true, false, "enviada"]);
    assert.ok(r.data.handoff.checkin);

    // Contatos e regime/segmento na empresa (a caixa passa a reconhecer os e-mails).
    const emp = (await admin.request(`/api/companies?id=${cId}`)).data.company;
    assert.deepEqual(emp.contacts.map((c) => [c.email, c.main]), [["marta@padaria.test", true], ["rui@padaria.test", false]]);
    assert.equal(emp.contacts[0].phone, "41999990000");
    assert.deepEqual([emp.taxRegime, emp.segment], ["simples", "Comércio"]);

    // Check-in D+7 na Agenda do responsável principal, em dia de semana, às 10h.
    const ev = db.psql(`SELECT owner_id || '|' || extract(isodow FROM starts_at AT TIME ZONE 'America/Sao_Paulo') || '|' || to_char(starts_at AT TIME ZONE 'America/Sao_Paulo', 'HH24:MI') FROM adm_private.events WHERE company_id = '${cId}';`).split("|");
    assert.equal(ev[0], gestorId);
    assert.ok(Number(ev[1]) <= 5);
    assert.equal(ev[2], "10:00");

    // Aviso à equipe (o responsável principal não é quem enviou).
    assert.equal(db.psql("SELECT count(*) FROM adm_private.outbox WHERE kind = 'handoff.enviada';"), "1");

    const b = await gestor.request("/api/tasks", { action: "handoffWelcome", company: cId });
    assert.equal(b.status, 200, b.text);
    assert.ok(b.data.handoff.welcomeAt);
    const [email] = doTipo("cliente.boasvindas");
    assert.equal(email.recipient.email, "marta@padaria.test");
    assert.deepEqual(email.data.documents, ["Cartão CNPJ", "Extratos de 3 meses"]);
    assert.equal(email.data.inbox, "docs+padaria-pao-quente-ltda@fintria.test");
    assert.equal(email.data.from, "gestor");

    // Editar depois de enviada: grava sem repetir o envio.
    const rev2 = (await gestor.request(`/api/tasks?view=handoff&company=${cId}`)).data.handoff.revision;
    const e2 = await gestor.request("/api/tasks", { action: "handoffSave", company: cId, revision: rev2, doc: ficha({ dores: "Atualizado.", segmento: "terceiro", vendedorId: gestorId }), submit: true });
    assert.equal(e2.status, 200, e2.text);
    assert.equal(e2.data.first, false);
    assert.equal(db.psql(`SELECT count(*) FROM adm_private.events WHERE company_id = '${cId}';`), "1");
  });

  test("pasta no Drive pelo n8n e anexos na subpasta", async () => {
    const j = await n8n({ action: "driveJobs" });
    assert.equal(j.status, 200, JSON.stringify(j.data));
    assert.deepEqual(j.data.jobs, [{ companyId: cId, folderName: "A - Padaria Pão Quente Ltda" }]);
    assert.equal((await n8n({ action: "driveDone", company: cId, root: "../../etc", inbox: null })).status, 400);
    const d = await n8n({ action: "driveDone", company: cId, root: "1AbcDefGhiJkl", inbox: "1InboxFolder99" });
    assert.equal(d.status, 200, JSON.stringify(d.data));
    assert.deepEqual((await n8n({ action: "driveJobs" })).data.jobs, []);
    assert.equal((await admin.request(`/api/companies?id=${cId}`)).data.company.driveUrl, "https://drive.google.com/drive/folders/1AbcDefGhiJkl");
    const l = await n8n({ action: "lookup", to: ["docs+padaria-pao-quente-ltda@fintria.test"], from: "marta@padaria.test" });
    assert.equal(l.data.inboxFolder, "1InboxFolder99");
  });

  // Migração 040: o aviso também fica no sino de quem foi avisado (nunca de quem fez a ação).
  test("notificações no sistema: lista, contador, marcar como lida", async () => {
    assert.equal((await admin.request("/api/account?view=unread")).data.unread, 0);
    const u = await gestor.request("/api/account?view=unread");
    assert.equal(u.status, 200, u.text);
    assert.ok(u.data.unread >= 1);
    const l = await gestor.request("/api/account?view=notifications");
    const n = l.data.items.find((x) => x.type === "handoff.enviada");
    assert.equal(n.data.company, "Padaria Pão Quente Ltda");
    assert.equal(n.data.doc, undefined);
    assert.equal(n.readAt, null);
    assert.equal(l.data.more, false);

    // Outra pessoa não marca a notificação de ninguém; ids inválidos são recusados.
    assert.equal((await leitor.request("/api/account", { action: "notificationsRead", ids: [n.id] })).data.unread, 0);
    assert.equal((await gestor.request("/api/account?view=notifications&unread=1")).data.items.some((x) => x.id === n.id), true);
    assert.equal((await gestor.request("/api/account", { action: "notificationsRead", ids: ["1; drop"] })).status, 400);
    assert.equal((await gestor.request("/api/account?view=notifications&before=abc")).status, 400);

    const r = await gestor.request("/api/account", { action: "notificationsRead", ids: [n.id] });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.data.unread, u.data.unread - 1);
    assert.ok((await gestor.request("/api/account?view=notifications")).data.items.find((x) => x.id === n.id).readAt);
    assert.equal((await gestor.request("/api/account", { action: "notificationsRead" })).data.unread, 0);

    // Sem avisos por e-mail, o sino continua recebendo; a fila do n8n não.
    db.psql(`INSERT INTO adm_private.notification_prefs (user_id, events, digest) VALUES ('${gestorId}', false, false) ON CONFLICT (user_id) DO UPDATE SET events = false;`);
    const antes = db.psql(`SELECT count(*) FROM adm_private.outbox WHERE user_id = '${gestorId}';`);
    db.psql(`SELECT adm_private.notify('${gestorId}', 'crm.lead', '{"lead": "Teste"}');`);
    assert.equal(db.psql(`SELECT count(*) FROM adm_private.outbox WHERE user_id = '${gestorId}';`), antes);
    assert.equal((await gestor.request("/api/account?view=unread")).data.unread, 1);
  });
});
