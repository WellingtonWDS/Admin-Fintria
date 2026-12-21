// Fase 10 contra PostgreSQL + PostgREST reais: contrato de projeto (valor vira receita avulsa,
// sem mensalidade), reajuste anual (aditivo, nova mensalidade e e-mail ao cliente pelo n8n) e a
// lista de reajustes a fazer e projetos terminando.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { createDevServer } from "../../scripts/serve.js";
import { client, startDb } from "../helpers/db-harness.mjs";
import { empresaVazia } from "../../assets/js/shared/empresas.js";
import { hojeBrasil, somarDias } from "../../assets/js/shared/tarefas.js";

let db, server, base, admin, webhook, vend, leitor, anon, setup;
const SENHA = "Provisoria123";
const hoje = hojeBrasil();
const recebidos = [];
const CPF = "52998224725";
const sem = (t) => String(t).replace(/ /g, " ");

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
  vend = await usuario("vendas@teste.local", [{ key: "contratos", access: "write" }]);
  leitor = await usuario("leitor@teste.local", [{ key: "contratos", access: "read" }]);
  setup = (await vend.request("/api/contracts?setup=1")).data;
  // Dados da contratada: só o administrador altera (migração 042).
  const s = await admin.request("/api/contracts", {
    action: "settings",
    revision: setup.settings.revision,
    doc: { legalName: "Fintria - Finanças Inteligentes Ltda", document: "11.444.777/0001-61", address: "Rua A, 1, Centro, Curitiba/PR", representative: "Responsável", city: "Curitiba", forum: "Curitiba/PR", email: "" },
  });
  assert.equal(s.status, 200, s.text);
  setup = (await vend.request("/api/contracts?setup=1")).data;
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
const modelo = (nome) => setup.templates.find((t) => t.name.startsWith(nome)).id;
const endereco = { cep: "80000000", street: "Rua das Flores", number: "100", complement: "", district: "Centro", city: "Curitiba", state: "PR" };

// Cria, envia e assina um contrato; devolve o contrato assinado.
async function assinado(doc) {
  const r = await vend.request("/api/contracts", { action: "save", contract: doc });
  assert.equal(r.status, 201, r.text);
  const e = await vend.request("/api/contracts", { action: "send", id: r.data.contract.id, revision: r.data.contract.revision });
  assert.equal(e.status, 200, e.text);
  const c = e.data.contract;
  assert.equal((await pub({ action: "code", token: c.token })).status, 200);
  const codigo = recebidos.findLast((x) => x.type === "cliente.codigo").data.code;
  const ok = await pub({ action: "sign", token: c.token, code: codigo, name: "Pessoa Teste", cpf: CPF, hash: c.hash, agree: true });
  assert.equal(ok.status, 200, ok.text);
  return (await vend.request(`/api/contracts?id=${c.id}`)).data.contract;
}
const receitas = (empresa) =>
  db
    .psql(`SELECT month || '|' || amount || '|' || description FROM adm_private.company_extra_revenue WHERE company_id = '${empresa}' ORDER BY month, amount, description`)
    .split("\n")
    .filter(Boolean);

describe("contratos: projeto e reajuste anual", () => {
  test("projeto: parcelas viram receita avulsa e não há mensalidade", async () => {
    const fim = somarDias(hoje, 60);
    const doc = {
      templateId: modelo("Projeto"),
      client: { kind: "pj", document: "11.222.333/0001-81", legalName: "Loja Exemplo Ltda", address: endereco },
      signer: { name: "Ana Teste", email: "ana@loja.test" },
      terms: {
        billing: "projeto",
        planName: "Precificação",
        services: ["Diagnóstico", "Tabela de preços"],
        monthly: 6000,
        setupFee: 0,
        startDate: hoje,
        termMonths: 1,
        installments: [
          { dueDate: hoje, amount: 3000 },
          { dueDate: fim, amount: 2000 },
        ],
      },
    };
    // Soma das parcelas diferente do valor: não envia.
    const r = await vend.request("/api/contracts", { action: "save", contract: doc });
    assert.equal(r.status, 201, r.text);
    assert.equal(r.data.contract.terms.billing, "projeto");
    const falta = await vend.request("/api/contracts", { action: "send", id: r.data.contract.id, revision: r.data.contract.revision });
    assert.equal(falta.status, 400);
    assert.match(falta.data.error, /soma/);

    doc.terms.installments[1].amount = 3000;
    const c = await assinado(doc);
    assert.equal(c.status, "assinado");
    const texto = sem(c.body);
    assert.ok(texto.includes("R$ 6.000,00 (seis mil reais)"));
    // Cláusulas com título por extenso; o anexo continua a numeração (migração 029).
    assert.ok(texto.includes("# CLÁUSULA PRIMEIRA — ESTRUTURA DO CONTRATO"));
    assert.ok(texto.includes("# CLÁUSULA DÉCIMA OITAVA — OBJETIVO"));
    assert.ok(texto.includes("Atendimento: de segunda a sexta-feira"));
    assert.ok(texto.includes(`2ª parcela: R$ 3.000,00, com vencimento em ${fim.split("-").reverse().join("/")}`));
    assert.ok(!texto.includes("{{"));

    const emp = (await admin.request(`/api/companies?id=${c.companyId}`)).data.company;
    assert.equal(emp.status, "ativa");
    assert.deepEqual(emp.fees, [], "projeto não vira mensalidade");
    assert.deepEqual(receitas(c.companyId), [
      `${hoje.slice(0, 7)}-01|3000.00|Contrato nº ${c.number} — parcela 1/2 (vence ${hoje.split("-").reverse().join("/")})`,
      `${fim.slice(0, 7)}-01|3000.00|Contrato nº ${c.number} — parcela 2/2 (vence ${fim.split("-").reverse().join("/")})`,
    ]);

    // Projeto termina em menos de 30 dias: aparece na lista. Quem só vê Contratos não recebe a
    // lista (traz valores; migração 042).
    assert.equal((await leitor.request("/api/contracts?due=30")).status, 403);
    const d = (await vend.request("/api/contracts?due=30")).data;
    assert.equal(d.canEdit, true);
    const p = d.projects.find((x) => x.contractId === c.id);
    assert.ok(p, "projeto terminando aparece");
    assert.equal(p.amount, 6000);
    assert.ok(!d.adjustments.some((x) => x.contractId === c.id), "projeto não tem reajuste");
    assert.equal((await vend.request("/api/contracts", { action: "adjustSkip", id: c.id, due: hoje })).status, 409);
  });

  test("registro de assinatura: trilha, evidências congeladas e cópia ao cliente", async () => {
    const r = await vend.request("/api/contracts", {
      action: "save",
      contract: {
        templateId: modelo("BPO Financeiro"),
        client: { kind: "pj", document: "22.333.444/0001-81", legalName: "Padaria Registro Ltda", address: endereco },
        signer: { name: "Bia Teste", email: "bia@padaria.test" },
        terms: { billing: "mensal", planName: "Essencial", services: ["Contas a pagar"], monthly: 800, setupFee: 0, startDate: hoje, dueDay: 10, termMonths: 12 },
      },
    });
    assert.equal(r.status, 201, r.text);
    const e = await vend.request("/api/contracts", { action: "send", id: r.data.contract.id, revision: r.data.contract.revision });
    const c = e.data.contract;
    // Duas aberturas seguidas do mesmo IP contam uma vez.
    assert.equal((await pub({ action: "contract", token: c.token })).status, 200);
    assert.equal((await pub({ action: "contract", token: c.token })).status, 200);
    assert.equal((await pub({ action: "code", token: c.token })).status, 200);
    const codigo = recebidos.findLast((x) => x.type === "cliente.codigo").data.code;
    // Código vale 30 minutos a partir do pedido.
    assert.equal(recebidos.findLast((x) => x.type === "cliente.codigo").data.validMinutes, 30);
    const minutos = Number(db.psql(`SELECT round(extract(epoch FROM code_expires - code_sent_at) / 60) FROM adm_private.contracts WHERE id = '${c.id}'`));
    assert.equal(minutos, 30);
    const errado = codigo === "000000" ? "111111" : "000000";
    assert.equal((await pub({ action: "sign", token: c.token, code: errado, name: "Bia Teste", cpf: CPF, hash: c.hash, agree: true })).status, 400);
    const ok = await pub({ action: "sign", token: c.token, code: codigo, name: "Bia Teste", cpf: CPF, hash: c.hash, agree: true });
    assert.equal(ok.status, 200, ok.text);
    assert.equal(ok.data.copySent, true);
    assert.match(ok.data.evidenceHash, /^[0-9a-f]{64}$/);

    // Cópia ao cliente, com o texto e o registro.
    const copia = recebidos.findLast((x) => x.type === "cliente.contrato_assinado");
    assert.equal(copia.recipient.email, "bia@padaria.test");
    assert.equal(copia.data.hash, c.hash);
    assert.equal(copia.data.evidenceHash, ok.data.evidenceHash);
    assert.equal(copia.data.cpf, "***.982.247-**");
    assert.ok(copia.data.text.includes("Padaria Registro Ltda"));
    assert.ok(copia.link.endsWith(`/cliente.html#contrato/${c.token}`));

    // Quem só vê Contratos não recebe os valores nem o texto (migração 042).
    const lido = (await leitor.request(`/api/contracts?id=${c.id}`)).data.contract;
    assert.equal(lido.valuesHidden, true);
    assert.equal(lido.terms.monthly, undefined);
    assert.equal(lido.body, undefined);
    assert.ok((await vend.request(`/api/contracts?id=${c.id}`)).data.contract.body);

    // Trilha na equipe, em ordem; evidências congeladas e conferíveis pelo hash.
    const t = (await leitor.request(`/api/contracts?events=${c.id}`)).data;
    assert.deepEqual(
      t.events.map((x) => x.kind),
      ["enviado", "visualizado", "codigo_enviado", "codigo_incorreto", "assinado", "copia_enviada"],
    );
    assert.equal(t.events[0].by, "vendas");
    assert.equal(t.evidenceHash, ok.data.evidenceHash);
    assert.equal(t.evidence.hashDoTexto, c.hash);
    assert.equal(t.evidence.aceite.cpf, CPF);
    assert.equal(t.evidence.contratada.razaoSocial, "Fintria - Finanças Inteligentes Ltda");
    assert.deepEqual(t.evidence.eventos.map((x) => x.evento), ["enviado", "visualizado", "codigo_enviado", "codigo_incorreto", "assinado"]);
    assert.equal(db.psql(`SELECT encode(sha256(convert_to(evidence::text, 'UTF8')), 'hex') = evidence_hash FROM adm_private.contracts WHERE id = '${c.id}'`), "t");
    assert.throws(() => db.psql(`UPDATE adm_private.contract_events SET ip = 'x' WHERE contract_id = '${c.id}'`), /não pode ser alterado/);
    assert.throws(() => db.psql(`DELETE FROM adm_private.contract_events WHERE contract_id = '${c.id}'`), /não pode ser alterado/);

    // Página do cliente mostra a trilha e o código do registro.
    const v = (await pub({ action: "contract", token: c.token })).data.contract;
    assert.equal(v.evidenceHash, ok.data.evidenceHash);
    assert.ok(v.events.some((x) => x.kind === "assinado"));

    // Equipe reenvia a cópia; leitor não pode.
    assert.equal((await leitor.request("/api/contracts", { action: "sendCopy", id: c.id })).status, 403);
    const de = await vend.request("/api/contracts", { action: "sendCopy", id: c.id });
    assert.equal(de.status, 200, de.text);
    const t2 = (await vend.request(`/api/contracts?events=${c.id}`)).data;
    assert.equal(t2.events.filter((x) => x.kind === "copia_enviada").length, 2);
    assert.equal(t2.evidenceHash, t.evidenceHash, "o registro congelado não muda");
  });

  test("cliente pessoa física: exige o modelo de pessoa física (consumidor)", async () => {
    const doc = {
      templateId: modelo("BPO Financeiro — Condições"),
      client: { kind: "pf", document: "529.982.247-25", legalName: "Carla Teste", address: endereco },
      signer: { name: "Carla Teste", email: "carla@pessoal.test" },
      terms: { billing: "mensal", planName: "Essencial", services: ["Contas a pagar"], monthly: 350, setupFee: 0, startDate: hoje, dueDay: 10, termMonths: 12 },
    };
    const r = await vend.request("/api/contracts", { action: "save", contract: doc });
    assert.equal(r.status, 201, r.text);
    const falta = await vend.request("/api/contracts", { action: "send", id: r.data.contract.id, revision: r.data.contract.revision });
    assert.equal(falta.status, 400);
    assert.match(falta.data.error, /pessoa física/);

    // O modelo de pessoa física, por sua vez, não serve para empresa.
    const pj = await vend.request("/api/contracts", {
      action: "save",
      contract: { ...doc, templateId: modelo("BPO Financeiro — Pessoa física"), client: { kind: "pj", document: "22.333.444/0001-81", legalName: "Outra Ltda", address: endereco } },
    });
    const erroPj = await vend.request("/api/contracts", { action: "send", id: pj.data.contract.id, revision: pj.data.contract.revision });
    assert.equal(erroPj.status, 400);
    assert.match(erroPj.data.error, /só serve para cliente com CPF/);

    const c = await assinado({ ...doc, templateId: modelo("BPO Financeiro — Pessoa física") });
    const texto = sem(c.body);
    assert.ok(texto.includes("inscrito(a) no CPF sob o nº 529.982.247-25"));
    assert.ok(texto.includes("foro do domicílio do CLIENTE"));
    assert.ok(texto.includes("desistir deste contrato em até 7 (sete) dias"));
    assert.ok(!texto.includes("limitada ao valor total das mensalidades"));
    assert.ok(!texto.includes("{{"));
    const emp = (await admin.request(`/api/companies?id=${c.companyId}`)).data.company;
    assert.equal(emp.kind, "pf");
    assert.deepEqual(emp.fees.map((f) => Number(f.amount)), [350]);
    // Projeto de pessoa física: modelo próprio, parcelas como receita avulsa, sem nova mensalidade.
    const p = await assinado({
      templateId: modelo("Projeto — Pessoa física"),
      client: { kind: "pf", document: "529.982.247-25", legalName: "Carla Teste", address: endereco },
      signer: { name: "Carla Teste", email: "carla@pessoal.test" },
      terms: { billing: "projeto", planName: "Organização financeira", services: ["Diagnóstico", "Plano"], monthly: 1200, setupFee: 0, startDate: hoje, termMonths: 2, installments: [] },
    });
    const tp = sem(p.body);
    assert.ok(tp.includes("POR PROJETO — PESSOA FÍSICA"));
    // Anexo de Precificação, não de organização financeira pessoal (migração 046).
    assert.ok(tp.includes("PARTE II — ANEXO DE PROJETO: PRECIFICAÇÃO"));
    assert.ok(!tp.includes("ORGANIZAÇÃO FINANCEIRA PESSOAL"));
    assert.ok(tp.includes("Parcela única: R$ 1.200,00"));
    assert.ok(tp.includes("foro do domicílio do CLIENTE"));
    assert.ok(!tp.includes("{{"));
    assert.equal(p.companyId, c.companyId);
    assert.deepEqual((await admin.request(`/api/companies?id=${c.companyId}`)).data.company.fees.map((f) => Number(f.amount)), [350]);
  });

  test("parcelas por etapa: só a da assinatura entra ao assinar; a da etapa, quando ela é aceita", async () => {
    const c = await assinado({
      templateId: modelo("Projeto (ex.: Precificação)"),
      client: { kind: "pj", document: "33.444.555/0001-81", legalName: "Mercado Etapas Ltda", address: endereco },
      signer: { name: "Rui Teste", email: "rui@mercado.test" },
      terms: {
        billing: "projeto",
        planName: "Precificação",
        services: ["Diagnóstico"],
        monthly: 5000,
        setupFee: 0,
        startDate: hoje,
        termMonths: 3,
        installments: [
          { trigger: "assinatura", amount: 1500 },
          { trigger: "etapa", stage: 2, amount: 2000 },
          { trigger: "etapa", stage: 3, amount: 1500 },
        ],
      },
    });
    const texto = sem(c.body);
    assert.ok(texto.includes("1ª parcela: R$ 1.500,00, em até 15 (quinze) dias corridos após a assinatura deste contrato"), texto);
    assert.ok(texto.includes("2ª parcela: R$ 2.000,00, em até 15 (quinze) dias corridos após a aceitação da entrega da Etapa 2 (Cláusula Quinta)"));
    assert.ok(texto.includes("A parcela ligada a uma etapa vence depois da aceitação da entrega dessa etapa"));
    const hojeBr = hoje.split("-").reverse().join("/");
    const mes = `${hoje.slice(0, 7)}-01`;
    assert.deepEqual(receitas(c.companyId).filter((x) => x.includes(`nº ${c.number} `)), [`${mes}|1500.00|Contrato nº ${c.number} — parcela 1/3 (na assinatura)`]);

    assert.equal((await leitor.request(`/api/contracts?installments=${c.id}`)).status, 403);
    let p = (await vend.request(`/api/contracts?installments=${c.id}`)).data.items;
    assert.deepEqual(p.map((x) => [x.trigger, x.stage, x.amount, !!x.releasedOn]), [["assinatura", null, 1500, true], ["etapa", 2, 2000, false], ["etapa", 3, 1500, false]]);
    let d = (await vend.request("/api/contracts?due=30")).data;
    assert.deepEqual(d.stages.filter((x) => x.contractId === c.id).map((x) => [x.index, x.stage, x.amount]), [[2, 2, 2000], [3, 3, 1500]]);

    // Leitor não lança; parcela da assinatura não é de etapa; etapa aceita lança a parcela do mês.
    assert.equal((await leitor.request("/api/contracts", { action: "stageDone", id: c.id, index: 2 })).status, 403);
    assert.equal((await vend.request("/api/contracts", { action: "stageDone", id: c.id, index: 1 })).status, 400);
    const ok = await vend.request("/api/contracts", { action: "stageDone", id: c.id, index: 2 });
    assert.equal(ok.status, 200, ok.text);
    assert.equal(ok.data.items[1].releasedOn, hoje);
    assert.equal((await vend.request("/api/contracts", { action: "stageDone", id: c.id, index: 2 })).status, 409);
    assert.ok(receitas(c.companyId).includes(`${mes}|2000.00|Contrato nº ${c.number} — parcela 2/3 (Etapa 2 aceita em ${hojeBr})`));
    d = (await vend.request("/api/contracts?due=30")).data;
    assert.deepEqual(d.stages.filter((x) => x.contractId === c.id).map((x) => x.index), [3]);
    const t = (await vend.request(`/api/contracts?events=${c.id}`)).data;
    assert.equal(t.events.at(-1).kind, "etapa_aceita");
    assert.equal(t.events.at(-1).details.etapa, 2);
  });

  test("projeto de empresa que já tem mensalidade: não mexe na mensalidade nem no plano", async () => {
    const e = await admin.request("/api/companies", {
      action: "save",
      id: null,
      revision: null,
      company: { ...empresaVazia(), document: "11444777000161", legalName: "Clínica Vida Ltda", status: "ativa", contractEnd: "2030-12-31", fees: [{ startsOn: "2026-01", amount: 1200, note: "" }] },
    });
    assert.equal(e.status, 201, e.text);
    const id = e.data.company.id;
    const c = await assinado({
      templateId: modelo("Projeto"),
      client: { kind: "pj", document: "11.444.777/0001-61", legalName: "Clínica Vida Ltda", address: endereco },
      signer: { name: "João Teste", email: "joao@clinica.test" },
      terms: { billing: "projeto", planName: "Precificação", services: ["Diagnóstico"], monthly: 4500, setupFee: 500, startDate: hoje, termMonths: 3, installments: [] },
    });
    assert.equal(c.companyId, id);
    const emp = (await admin.request(`/api/companies?id=${id}`)).data.company;
    assert.deepEqual(emp.fees.map((f) => [f.startsOn, Number(f.amount)]), [["2026-01", 1200]]);
    assert.equal(emp.contractEnd, "2030-12-31");
    const mes = `${hoje.slice(0, 7)}-01`;
    assert.deepEqual(receitas(id), [`${mes}|500.00|Contrato nº ${c.number} — implantação`, `${mes}|4500.00|Contrato nº ${c.number} — projeto (vence ${hoje.split("-").reverse().join("/")})`]);
    assert.ok(await esperar(() => recebidos.some((x) => x.type === "contrato.assinado" && x.data.number === c.number)));
    assert.equal(recebidos.find((x) => x.type === "contrato.assinado" && x.data.number === c.number).data.billing, "projeto");
  });

  test("reajuste anual: lista, aditivo, nova mensalidade e aviso ao cliente", async () => {
    // Início no dia 1º deste mês, um ano atrás: a data-base é o dia 1º deste mês (já chegou).
    const [a, m] = hoje.split("-");
    const inicio = `${Number(a) - 1}-${m}-01`;
    const dataBase = `${a}-${m}-01`;
    const c = await assinado({
      templateId: modelo("BPO Financeiro"),
      client: { kind: "pj", document: "33.444.555/0001-81", legalName: "Mercado Bom Preço", address: endereco },
      signer: { name: "Rita Teste", email: "rita@mercado.test" },
      terms: { billing: "mensal", planName: "Essencial", services: ["Contas a pagar"], monthly: 1500.5, setupFee: 0, startDate: inicio, dueDay: 10, termMonths: 12 },
    });
    const emp0 = (await admin.request(`/api/companies?id=${c.companyId}`)).data.company;
    assert.deepEqual(emp0.fees.map((f) => [f.startsOn, Number(f.amount)]), [[inicio.slice(0, 7), 1500.5]]);

    let d = (await vend.request("/api/contracts?due=30")).data;
    const item = d.adjustments.find((x) => x.contractId === c.id);
    assert.ok(item, "reajuste aparece na lista");
    assert.equal(item.dueOn, dataBase);
    assert.equal(item.currentAmount, 1500.5);
    assert.equal(d.emailReady, true);

    // Leitor não registra; índice inválido; modelo obrigatório.
    const aditivo = modelo("Reajuste anual");
    assert.equal((await leitor.request("/api/contracts", { action: "adjust", id: c.id, due: dataBase, pct: 4.5, templateId: aditivo })).status, 403);
    assert.equal((await vend.request("/api/contracts", { action: "adjust", id: c.id, due: dataBase, pct: 200, templateId: aditivo })).status, 400);
    assert.equal((await vend.request("/api/contracts", { action: "adjust", id: c.id, due: dataBase, pct: 4.5, templateId: null })).status, 400);

    const r = await vend.request("/api/contracts", { action: "adjust", id: c.id, due: dataBase, pct: "4,5", templateId: aditivo, notify: true });
    assert.equal(r.status, 201, r.text);
    assert.equal(r.data.emailError, null);
    const aj = r.data.adjustment;
    assert.equal(aj.oldAmount, 1500.5);
    assert.equal(aj.newAmount, 1568.02);
    assert.equal(aj.startsOn, dataBase);
    assert.ok(aj.notifiedAt);
    const corpo = sem(aj.body);
    assert.ok(corpo.includes("de R$ 1.500,50 para R$ 1.568,02 (mil quinhentos e sessenta e oito reais e dois centavos)"), corpo);
    assert.ok(corpo.includes("4,50%"));
    assert.ok(!corpo.includes("{{"));

    const msg = recebidos.findLast((x) => x.type === "cliente.reajuste");
    assert.equal(msg.recipient.email, "rita@mercado.test");
    assert.equal(msg.data.amount, 1568.02);
    assert.equal(msg.data.previous, 1500.5);
    assert.equal(msg.data.index, 4.5);
    assert.equal(msg.data.text, aj.body);

    // Nova mensalidade com vigência no mês da data-base; a anterior continua no histórico.
    const emp = (await admin.request(`/api/companies?id=${c.companyId}`)).data.company;
    assert.deepEqual(
      emp.fees.map((f) => [f.startsOn, Number(f.amount)]),
      [
        [inicio.slice(0, 7), 1500.5],
        [dataBase.slice(0, 7), 1568.02],
      ],
    );

    // Saiu da lista; repetir dá 409; histórico no contrato, com a próxima data-base.
    d = (await vend.request("/api/contracts?due=30")).data;
    assert.ok(!d.adjustments.some((x) => x.contractId === c.id));
    assert.equal((await vend.request("/api/contracts", { action: "adjust", id: c.id, due: dataBase, pct: 4.5, templateId: aditivo })).status, 409);
    const h = (await vend.request(`/api/contracts?adjustments=${c.id}`)).data;
    assert.equal(h.items.length, 1);
    assert.equal(h.next, `${Number(a) + 1}-${m}-01`);
    // Próxima data-base ainda longe: não registra.
    assert.equal((await vend.request("/api/contracts", { action: "adjustSkip", id: c.id, due: h.next })).status, 400);

    // Reenviar o aviso.
    const n = await vend.request("/api/contracts", { action: "adjustNotify", id: c.id, adjustment: aj.id });
    assert.equal(n.status, 200, n.text);
  });

  test("reajuste com variação negativa não reduz e pode ser marcado como tratado fora", async () => {
    const [a, m] = hoje.split("-");
    const inicio = `${Number(a) - 2}-${m}-01`;
    const c = await assinado({
      templateId: modelo("BPO Financeiro"),
      client: { kind: "pj", document: "11.222.333/0001-81", legalName: "Loja Exemplo Ltda", address: endereco },
      signer: { name: "Ana Teste", email: "ana@loja.test" },
      terms: { billing: "mensal", planName: "Essencial", services: ["Contas a pagar"], monthly: 1000, setupFee: 0, startDate: inicio, dueDay: 10, termMonths: 0 },
    });
    // Duas datas-base passaram: a mais antiga vem primeiro.
    let item = (await vend.request("/api/contracts?due=30")).data.adjustments.find((x) => x.contractId === c.id);
    assert.equal(item.dueOn, `${Number(a) - 1}-${m}-01`);
    assert.equal(item.overdue, true);
    const s = await vend.request("/api/contracts", { action: "adjustSkip", id: c.id, due: item.dueOn });
    assert.equal(s.status, 200, s.text);
    assert.equal(s.data.adjustment.skipped, true);
    item = (await vend.request("/api/contracts?due=30")).data.adjustments.find((x) => x.contractId === c.id);
    assert.equal(item.dueOn, `${a}-${m}-01`);
    const r = await vend.request("/api/contracts", { action: "adjust", id: c.id, due: item.dueOn, pct: -1.2, templateId: modelo("Reajuste anual"), notify: false });
    assert.equal(r.status, 201, r.text);
    assert.equal(r.data.adjustment.newAmount, 1000);
    assert.equal(r.data.adjustment.notifiedAt, null);
  });
});

const esperar = async (fn) => {
  for (let i = 0; i < 50 && !fn(); i++) await new Promise((ok) => setTimeout(ok, 50));
  return fn();
};
