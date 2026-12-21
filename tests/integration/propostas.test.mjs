// Propostas e contratos contra PostgreSQL + PostgREST reais: proposta com preços calculados,
// link do cliente, aceite do plano, contrato com modelo, código por e-mail (webhook local do
// n8n) e aceite eletrônico criando a empresa ativa com a mensalidade.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { createDevServer } from "../../scripts/serve.js";
import { client, startDb } from "../helpers/db-harness.mjs";
import { empresaVazia } from "../../assets/js/shared/empresas.js";
import { hojeBrasil, somarDias } from "../../assets/js/shared/tarefas.js";

let db, server, base, admin, webhook, vend, leitor, anon;
const SENHA = "Provisoria123";
const hoje = hojeBrasil();
const recebidos = [];
const CNPJ_A = "11222333000181";
const CNPJ_B = "11444777000161";
const CPF = "52998224725";

before(async () => {
  db = await startDb({ adminEmail: "admin@teste.local", adminPassword: "SenhaAdmin123" });
  webhook = createServer((req, res) => {
    let corpo = "";
    req.on("data", (c) => (corpo += c));
    req.on("end", () => {
      recebidos.push(JSON.parse(corpo));
      res.writeHead(200).end("{}");
    });
  });
  await new Promise((ok) => webhook.listen(0, "127.0.0.1", ok));
  const env = {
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
    { key: "propostas", access: "write" },
    { key: "contratos", access: "write" },
  ]);
  leitor = await usuario("leitor@teste.local", [{ key: "propostas", access: "read" }]);
  // Custo da hora preenchido (o da migração vem zerado).
  const c = (await admin.request("/api/pricing")).data.costs;
  const doc = { ...c.doc, itens: [{ id: "pessoal", descricao: "Equipe", categoria: "pessoal", valor: 12000 }] };
  assert.equal((await admin.request("/api/pricing", { action: "saveCosts", revision: c.revision, doc })).status, 200);
  // Tabela modelo com tempo em cada serviço.
  const t = (await admin.request(`/api/pricing?table=${(await admin.request("/api/pricing")).data.tables[0].id}`)).data.table;
  for (const p of t.doc.planos) for (const s of p.servicos) s.minutos = 60;
  const salva = await admin.request("/api/pricing", { action: "saveTable", id: t.id, revision: t.revision, name: t.name, active: true, doc: t.doc });
  assert.equal(salva.status, 200, salva.text);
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
const pub = (body) => anon.request("/api/public", body);
const esperar = async (fn) => {
  for (let i = 0; i < 50 && !fn(); i++) await new Promise((ok) => setTimeout(ok, 50));
  return fn();
};

describe("propostas e contratos", () => {
  let tabela, proposta, contrato, empresaA;

  test("proposta: preços calculados, permissões, envio e visão do cliente", async () => {
    const geral = (await vend.request("/api/pricing")).data;
    const t = (await vend.request(`/api/pricing?table=${geral.tables[0].id}`)).data.table;
    tabela = t;
    const [p0, p1] = t.doc.planos;
    const nova = {
      client: { kind: "pj", document: "11.222.333/0001-81", legalName: "Padaria Pão Quente Ltda", tradeName: "Pão Quente", contactName: "Marta", email: "Marta@Padaria.test", phone: "", taxRegime: "simples", segment: "Padaria" },
      companyId: null,
      tableId: t.id,
      answers: { regimeId: t.doc.regimes[0].id, faturamento: 50000, criterios: {}, extras: [] },
      offers: [{ planId: p0.id, price: null }, { planId: p1.id, price: 999, setupPrice: 450 }],
      validUntil: somarDias(hoje, 15),
      intro: "Olá, Marta!\nSegue a proposta.",
      conditions: "Valores válidos para pagamento por boleto.",
    };
    assert.equal((await leitor.request("/api/proposals", { action: "save", proposal: nova })).status, 403);
    assert.equal((await vend.request("/api/proposals", { action: "save", proposal: { ...nova, client: { ...nova.client, document: "11.222.333/0001-00" } } })).status, 400);
    const r = await vend.request("/api/proposals", { action: "save", proposal: nova });
    assert.equal(r.status, 201, r.text);
    proposta = r.data.proposal;
    assert.equal(proposta.status, "rascunho");
    assert.equal(proposta.client.document, CNPJ_A);
    assert.equal(proposta.client.email, "marta@padaria.test");
    assert.equal(proposta.snapshot.public.planos.length, 2);
    assert.equal(proposta.snapshot.public.planos[1].preco, 999);
    assert.ok(proposta.snapshot.public.planos[0].preco > 0);
    assert.equal(proposta.snapshot.internal.planos[1].ajustado, true);
    assert.equal(proposta.plans[1].price, 999);

    // Leitura: quem só vê não recebe o link.
    const lida = await leitor.request(`/api/proposals?id=${proposta.id}`);
    assert.equal(lida.status, 200);
    assert.equal(lida.data.proposal.token, null);
    assert.equal(lida.data.proposal.canEdit, false);

    assert.equal((await vend.request("/api/proposals", { action: "send", id: proposta.id, revision: 99 })).status, 409);
    const enviada = await vend.request("/api/proposals", { action: "send", id: proposta.id, revision: proposta.revision });
    assert.equal(enviada.status, 200, enviada.text);
    proposta = enviada.data.proposal;
    assert.equal(proposta.status, "enviada");
    assert.match(proposta.token, /^[A-Za-z0-9_-]{43}$/);
    // Enviada não se edita.
    assert.equal((await vend.request("/api/proposals", { action: "save", id: proposta.id, revision: proposta.revision, proposal: nova })).status, 409);

    // Cliente: sem login, só com o link; não vê custo, margem nem hora efetiva.
    assert.equal((await pub({ action: "proposal", token: "x".repeat(43) })).status, 404);
    const v = await pub({ action: "proposal", token: proposta.token });
    assert.equal(v.status, 200, v.text);
    assert.equal(v.data.proposal.client.name, "Padaria Pão Quente Ltda");
    assert.equal(v.data.proposal.offer.planos.length, 2);
    assert.equal(v.data.proposal.from.email, "vendas@teste.local");
    assert.ok(!/margem|custo|horaEfetiva|internal|minutos/i.test(v.text), "dados internos não podem ir ao cliente");
    await pub({ action: "proposal", token: proposta.token });
    assert.equal((await vend.request(`/api/proposals?id=${proposta.id}`)).data.proposal.viewCount, 2);
  });

  test("proposta: cliente aceita um plano e a equipe é avisada", async () => {
    assert.equal((await pub({ action: "decide", token: proposta.token, accept: true, planId: "nada", name: "Marta", email: "marta@padaria.test" })).status, 400);
    assert.equal((await pub({ action: "decide", token: proposta.token, accept: true, planId: tabela.doc.planos[1].id, name: "", email: "marta@padaria.test" })).status, 400);
    const ok = await pub({ action: "decide", token: proposta.token, accept: true, planId: tabela.doc.planos[1].id, name: "Marta Souza", email: "marta@padaria.test" });
    assert.equal(ok.status, 200, ok.text);
    assert.equal(ok.data.status, "aceita");
    assert.equal((await pub({ action: "decide", token: proposta.token, accept: false, name: "Marta" })).status, 409);
    proposta = (await vend.request(`/api/proposals?id=${proposta.id}`)).data.proposal;
    assert.equal(proposta.decision.planId, tabela.doc.planos[1].id);
    assert.equal(proposta.decision.name, "Marta Souza");
    assert.ok(proposta.decision.ip);
    assert.ok(await esperar(() => recebidos.some((x) => x.type === "proposta.aceita")));
    const aviso = recebidos.find((x) => x.type === "proposta.aceita");
    assert.equal(aviso.recipient.email, "vendas@teste.local");
    assert.equal(aviso.link, `${base}/#/m/propostas/${proposta.id}`);
    assert.equal((await vend.request("/api/proposals", { action: "status", id: proposta.id, revision: proposta.revision, status: "cancelada" })).status, 409);
  });

  test("contrato: da proposta ao aceite eletrônico, criando a empresa ativa", async () => {
    assert.equal((await leitor.request("/api/contracts")).status, 403);
    const novo = await vend.request("/api/contracts", { action: "fromProposal", proposal: proposta.id });
    assert.equal(novo.status, 201, novo.text);
    contrato = novo.data.contract;
    assert.equal(contrato.status, "rascunho");
    assert.equal(contrato.terms.monthly, 999);
    // Implantação oferecida no plano escolhido vai para o contrato (sem avulsos nesta proposta).
    assert.equal(contrato.terms.setupFee, 450);
    assert.equal(contrato.terms.planId, tabela.doc.planos[1].id);
    assert.equal(contrato.signer.email, "marta@padaria.test");
    assert.ok(contrato.template?.body.includes("{{cliente.nome}}"));
    assert.equal(contrato.proposalNumber, proposta.number);

    // Faltam endereço, início e dados da contratada.
    const falta = await vend.request("/api/contracts", { action: "send", id: contrato.id, revision: contrato.revision });
    assert.equal(falta.status, 400);
    assert.match(falta.data.error, /Endereço do cliente/);
    assert.match(falta.data.error, /Dados da contratada/);

    const setup = (await vend.request("/api/contracts?setup=1")).data;
    // Dados da contratada: só o administrador altera (migração 042).
    assert.equal((await vend.request("/api/contracts", { action: "settings", revision: setup.settings.revision, doc: {} })).status, 403);
    const s = await admin.request("/api/contracts", {
      action: "settings",
      revision: setup.settings.revision,
      doc: { legalName: "Fintria - Finanças Inteligentes Ltda", document: "11.444.777/0001-61", address: "Rua A, 1, Centro, Curitiba/PR", representative: "Wellington", city: "Curitiba", forum: "Curitiba/PR", email: "" },
    });
    assert.equal(s.status, 200, s.text);
    const doc = structuredClone(contrato.doc);
    doc.client.address = { cep: "80000000", street: "Rua das Flores", number: "100", complement: "", district: "Centro", city: "Curitiba", state: "PR" };
    doc.terms.startDate = `${hoje.slice(0, 7)}-15`;
    doc.terms.termMonths = 12;
    doc.signer.name = "Marta Souza";
    const salvo = await vend.request("/api/contracts", { action: "save", id: contrato.id, revision: contrato.revision, contract: { ...doc, proposalId: contrato.proposalId, companyId: null, templateId: contrato.templateId } });
    assert.equal(salvo.status, 200, salvo.text);
    contrato = salvo.data.contract;
    const env = await vend.request("/api/contracts", { action: "send", id: contrato.id, revision: contrato.revision });
    assert.equal(env.status, 200, env.text);
    contrato = env.data.contract;
    assert.equal(contrato.status, "enviado");
    assert.equal(contrato.hash, createHash("sha256").update(contrato.body, "utf8").digest("hex"));
    assert.ok(!contrato.body.includes("{{"));
    assert.ok(contrato.body.includes("Padaria Pão Quente Ltda"));
    assert.ok(contrato.body.includes("11.222.333/0001-81"));
    const texto = contrato.body.replace(/\u00a0/g, " ");
    assert.ok(texto.includes("R$ 999,00 (novecentos e noventa e nove reais)"));
    assert.ok(contrato.body.includes("Rua das Flores, 100"));
    assert.ok(contrato.body.includes("Fintria - Finanças Inteligentes Ltda"));

    // Cliente abre o contrato: e-mail mascarado.
    const v = await pub({ action: "contract", token: contrato.token });
    assert.equal(v.status, 200, v.text);
    assert.equal(v.data.contract.signer.email, "ma***@padaria.test");
    assert.equal(v.data.contract.hash, contrato.hash);
    assert.equal(v.data.contract.id, undefined);
    assert.equal(v.data.codeReady, true);

    const assinar = (extra) => pub({ action: "sign", token: contrato.token, name: "Marta Souza", cpf: "529.982.247-25", hash: contrato.hash, agree: true, code: "000000", ...extra });
    // Sem código pedido.
    const semCodigo = await assinar();
    assert.equal(semCodigo.status, 400);
    assert.match(semCodigo.data.error, /venceu/);
    assert.equal((await assinar({ agree: false })).status, 400);
    assert.equal((await assinar({ cpf: "111.111.111-11" })).status, 400);

    const c = await pub({ action: "code", token: contrato.token });
    assert.equal(c.status, 200, c.text);
    assert.equal(c.data.sentTo, "ma***@padaria.test");
    const msg = recebidos.findLast((x) => x.type === "cliente.codigo");
    assert.equal(msg.recipient.email, "marta@padaria.test");
    assert.match(msg.data.code, /^\d{6}$/);
    assert.equal((await pub({ action: "code", token: contrato.token })).status, 429);
    const codigo = msg.data.code;
    const errado = codigo === "000000" ? "111111" : "000000";
    const e1 = await assinar({ code: errado });
    assert.equal(e1.status, 400);
    assert.match(e1.data.error, /Código incorreto\. Restam 4/);
    assert.equal((await assinar({ code: codigo, hash: "0".repeat(64) })).status, 409);

    const ok = await assinar({ code: codigo });
    assert.equal(ok.status, 200, ok.text);
    assert.equal(ok.data.ok, true);
    assert.equal((await assinar({ code: codigo })).status, 409);

    contrato = (await vend.request(`/api/contracts?id=${contrato.id}`)).data.contract;
    assert.equal(contrato.status, "assinado");
    assert.equal(contrato.createdCompany, true);
    assert.equal(contrato.signature.cpf, CPF);
    assert.equal(contrato.signature.hash, contrato.hash);
    assert.equal(contrato.signature.email, "marta@padaria.test");
    assert.ok(contrato.signature.ip && contrato.signature.at && contrato.signature.codeSentAt);
    empresaA = contrato.companyId;
    const emp = (await admin.request(`/api/companies?id=${empresaA}`)).data.company;
    assert.equal(emp.status, "ativa");
    assert.equal(emp.document, CNPJ_A);
    assert.equal(emp.pricingPlanId, tabela.doc.planos[1].id);
    assert.equal(emp.clientSince, `${hoje.slice(0, 7)}-15`);
    assert.deepEqual(emp.fees.map((f) => [f.startsOn, Number(f.amount)]), [[hoje.slice(0, 7), 999]]);
    assert.equal(emp.contacts[0].email, "marta@padaria.test");
    assert.ok(await esperar(() => recebidos.some((x) => x.type === "contrato.assinado")));
    assert.equal(recebidos.find((x) => x.type === "contrato.assinado").data.newCompany, true);

    // Cliente vê o aceite registrado (com CPF e e-mail mascarados).
    const depois = await pub({ action: "contract", token: contrato.token });
    assert.equal(depois.data.contract.status, "assinado");
    assert.equal(depois.data.contract.signature.cpf, "***.982.247-**");
    assert.equal((await vend.request("/api/contracts", { action: "status", id: contrato.id, revision: contrato.revision, status: "cancelado" })).status, 409);
  });

  test("contrato de empresa já cadastrada: volta para rascunho, novo link e atualiza a empresa", async () => {
    const e = await admin.request("/api/companies", { action: "save", id: null, revision: null, company: { ...empresaVazia(), document: CNPJ_B, legalName: "Clínica Vida Ltda", status: "implantacao" } });
    assert.equal(e.status, 201, e.text);
    const idB = e.data.company.id;
    const setup = (await vend.request("/api/contracts?setup=1")).data;
    const doc = {
      proposalId: null,
      companyId: null,
      templateId: setup.templates[0].id,
      client: { kind: "pj", document: "11.444.777/0001-61", legalName: "Clínica Vida Ltda", address: { street: "Av. Brasil", number: "10", city: "Curitiba", state: "PR" } },
      signer: { name: "Dr. João", email: "joao@clinica.test" },
      terms: { planName: "Personalizado", services: ["Contas a pagar", "Conciliação"], monthly: 1500.5, setupFee: 300, startDate: somarDias(hoje, 20), dueDay: 5, termMonths: 0 },
    };
    const r = await vend.request("/api/contracts", { action: "save", contract: doc });
    assert.equal(r.status, 201, r.text);
    let c = r.data.contract;
    assert.equal(c.companyId, idB, "liga pelo CNPJ");
    c = (await vend.request("/api/contracts", { action: "send", id: c.id, revision: c.revision })).data.contract;
    assert.ok(c.body.includes("prazo indeterminado"));
    assert.ok(c.body.includes("mil e quinhentos reais e cinquenta centavos"));
    const antigo = c.token;
    c = (await vend.request("/api/contracts", { action: "status", id: c.id, revision: c.revision, status: "rascunho" })).data.contract;
    assert.equal(c.status, "rascunho");
    assert.equal(c.token, null);
    assert.equal(c.body, null);
    assert.equal((await pub({ action: "contract", token: antigo })).status, 404);
    c = (await vend.request("/api/contracts", { action: "send", id: c.id, revision: c.revision })).data.contract;
    assert.notEqual(c.token, antigo);
    assert.equal((await pub({ action: "code", token: c.token })).status, 200);
    const codigo = recebidos.findLast((x) => x.type === "cliente.codigo").data.code;
    const ok = await pub({ action: "sign", token: c.token, code: codigo, name: "João da Silva", cpf: CPF, hash: c.hash, agree: true });
    assert.equal(ok.status, 200, ok.text);
    const emp = (await admin.request(`/api/companies?id=${idB}`)).data.company;
    assert.equal(emp.status, "ativa");
    assert.deepEqual(emp.fees.map((f) => [f.startsOn, Number(f.amount)]), [[somarDias(hoje, 20).slice(0, 7), 1500.5]]);
    assert.equal((await vend.request(`/api/contracts?id=${c.id}`)).data.contract.createdCompany, false);
  });

  test("modelos, rascunho de proposta, duplicar e cancelar", async () => {
    // Modelos: só o administrador altera (migração 042).
    assert.equal((await vend.request("/api/contracts", { action: "template", name: "Outro", body: "# Outro" })).status, 403);
    const ruim = await admin.request("/api/contracts", { action: "template", name: "Outro", body: "Olá {{cliente.apelido}}" });
    assert.equal(ruim.status, 400);
    assert.match(ruim.data.error, /cliente\.apelido/);
    const t = await admin.request("/api/contracts", { action: "template", name: "Aditivo", body: "# Aditivo\n\n{{cliente.nome}} — {{valor.mensal}}" });
    assert.equal(t.status, 201, t.text);
    assert.equal((await admin.request("/api/contracts", { action: "template", name: "aditivo", body: "x" })).status, 409);
    assert.equal((await admin.request("/api/contracts", { action: "template", id: t.data.template.id, revision: 1, name: "Aditivo", body: "y", active: false })).data.template.active, false);

    const dup = await vend.request("/api/proposals", { action: "duplicate", id: proposta.id });
    assert.equal(dup.status, 201, dup.text);
    let p = dup.data.proposal;
    assert.equal(p.status, "rascunho");
    assert.equal(p.token, null);
    p = (await vend.request("/api/proposals", { action: "send", id: p.id, revision: p.revision })).data.proposal;
    const link = p.token;
    p = (await vend.request("/api/proposals", { action: "status", id: p.id, revision: p.revision, status: "rascunho" })).data.proposal;
    assert.equal(p.token, null);
    assert.equal((await pub({ action: "proposal", token: link })).status, 404);
    p = (await vend.request("/api/proposals", { action: "status", id: p.id, revision: p.revision, status: "cancelada" })).data.proposal;
    assert.equal(p.status, "cancelada");
    const lista = (await leitor.request("/api/proposals?status=todas")).data;
    assert.equal(lista.items.length, 2);
    assert.equal(lista.canEdit, false);
    assert.equal((await leitor.request("/api/proposals?status=aceita")).data.items.length, 1);
    // Valores de fechamento só para quem edita Propostas (migração 042).
    assert.ok(lista.items.every((x) => x.valuesHidden && x.plans.every((y) => y.price === undefined)));
    const v = (await leitor.request(`/api/proposals?id=${lista.items[0].id}`)).data.proposal;
    assert.equal(v.snapshot, undefined);
    assert.equal(v.doc, undefined);
    assert.ok((await vend.request(`/api/proposals?id=${lista.items[0].id}`)).data.proposal.snapshot);
  });
});
