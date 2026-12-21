// Fase 13 contra PostgreSQL + PostgREST reais: ao assinar, a empresa recebe as rotinas dos
// serviços do plano e o checklist com prazo; o gestor escolhe os responsáveis (com avisos);
// troca de plano lista as rotinas que saem; preparar pelo plano atual; permissões.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { createDevServer } from "../../scripts/serve.js";
import { client, startDb } from "../helpers/db-harness.mjs";
import { empresaVazia } from "../../assets/js/shared/empresas.js";
import { hojeBrasil, somarDias } from "../../assets/js/shared/tarefas.js";

let db, server, webhook, base, admin, anon, vend, gestor, ana, curioso, setup, tabela;
const SENHA = "Provisoria123";
const hoje = hojeBrasil();
const recebidos = [];
const CPF = "52998224725";
const DOC = "11.222.333/0001-81";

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
  gestor = await usuario("gestor@teste.local", [{ key: "tarefas", access: "write" }], { role: "gestor", scope: "all", monthlyHours: 160 });
  ana = await usuario("ana@teste.local", [{ key: "tarefas", access: "write" }], { role: "operador", scope: "all", monthlyHours: 160 });
  curioso = await usuario("curioso@teste.local", [{ key: "rentabilidade", access: "read" }]);
  setup = (await vend.request("/api/contracts?setup=1")).data;
  // Dados da contratada: só o administrador altera (migração 042).
  const s = await admin.request("/api/contracts", {
    action: "settings",
    revision: setup.settings.revision,
    doc: { legalName: "Fintria - Finanças Inteligentes Ltda", document: "11.444.777/0001-61", address: "Rua A, 1, Centro, Curitiba/PR", representative: "Responsável", city: "Curitiba", forum: "Curitiba/PR", email: "" },
  });
  assert.equal(s.status, 200, s.text);
  [tabela] = (await admin.request("/api/pricing")).data.tables;

  // Tarefas padrão: três ligadas a serviços da tabela modelo e uma sem serviço; checklist padrão.
  const cfg = (await admin.request("/api/tasks?view=config")).data;
  const rep = { tipo: "mensal", regraDia: "util", dia: 5 };
  const doc = {
    ...cfg.doc,
    modelos: [
      { id: "m-pagar", nome: "Pagar contas", servico: "pagar", prioridade: "alta", repeticao: rep },
      { id: "m-conc", nome: "Conciliar bancos", servico: "conciliacao", prioridade: "media", repeticao: rep },
      { id: "m-nfs", nome: "Emitir notas", servico: "nfs", prioridade: "media", repeticao: rep },
      { id: "m-livre", nome: "Arquivar documentos", prioridade: "baixa", repeticao: rep },
    ],
    checklist: [
      { id: "acessos", nome: "Coletar acessos do banco", descricao: "Login de consulta", prazoDias: 5 },
      { id: "contas", nome: "Cadastrar plano de contas", descricao: "", prazoDias: null },
    ],
  };
  const r = await admin.request("/api/tasks", { action: "saveConfig", revision: cfg.revision, doc });
  assert.equal(r.status, 200, r.text);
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
  return Object.assign(c, { id: r.data.user.id });
}
const pub = (body) => anon.request("/api/public", body);
const modelo = (nome) => setup.templates.find((t) => t.name.startsWith(nome)).id;
const endereco = { cep: "80000000", street: "Rua das Flores", number: "100", complement: "", district: "Centro", city: "Curitiba", state: "PR" };

async function assinar(planId, startDate) {
  const r = await vend.request("/api/contracts", {
    action: "save",
    contract: {
      templateId: modelo("BPO Financeiro"),
      client: { kind: "pj", document: DOC, legalName: "Padaria Aurora Ltda", address: endereco },
      signer: { name: "Bia Teste", email: "bia@padaria.test" },
      terms: { billing: "mensal", tableId: tabela.id, planId, planName: planId, services: ["Contas a pagar"], monthly: 1500, setupFee: 0, startDate, dueDay: 10, termMonths: 12 },
    },
  });
  assert.equal(r.status, 201, r.text);
  const e = await vend.request("/api/contracts", { action: "send", id: r.data.contract.id, revision: r.data.contract.revision });
  assert.equal(e.status, 200, e.text);
  const c = e.data.contract;
  const cod = await pub({ action: "code", token: c.token });
  assert.equal(cod.status, 200, cod.text);
  const codigo = recebidos.findLast((x) => x.type === "cliente.codigo").data.code;
  const ok = await pub({ action: "sign", token: c.token, code: codigo, name: "Bia Teste", cpf: CPF, hash: c.hash, agree: true });
  assert.equal(ok.status, 200, ok.text);
  return (await vend.request(`/api/contracts?id=${c.id}`)).data.contract;
}
const avisos = (tipo) => db.psql(`SELECT coalesce(string_agg(u.email, ',' ORDER BY u.email), '') FROM adm_private.outbox o JOIN adm_private.users u ON u.id = o.user_id WHERE o.kind = '${tipo}';`);

describe("implantação ao assinar", () => {
  test("contrato novo, responsáveis, troca de plano e preparar pelo plano", async () => {
    assert.match(db.psql("SELECT string_agg(version, ',' ORDER BY version) FROM adm_private.schema_migrations;"), /(^|,)023_implantacao_projeto(,|$)/);
    const inicio = somarDias(hoje, 3);

    // 1) Contrato novo no plano Estratégico (pagar, conciliação, nfs…): três rotinas e o checklist com prazo.
    const c = await assinar("estrategico", inicio);
    const empresa = c.companyId;
    const rot = (await gestor.request(`/api/tasks?view=routines&company=${empresa}`)).data.doc.rotinas;
    assert.deepEqual(rot.map((r) => r.modelo).sort(), ["m-conc", "m-nfs", "m-pagar"]);
    assert.ok(rot.every((r) => r.responsavel === null && r.inicio === inicio && r.ativa));
    assert.equal(rot.find((r) => r.modelo === "m-pagar").prioridade, "alta");

    const ob = await gestor.request(`/api/tasks?view=onboarding&company=${empresa}`);
    assert.equal(ob.status, 200, ob.text);
    const o = ob.data.onboarding;
    assert.equal(o.status, "pendente");
    assert.equal(o.change, false);
    assert.equal(o.contractNumber, c.number);
    assert.equal(o.plan, "Estratégico");
    assert.equal(o.added.length, 3);
    assert.equal(o.leaving.length, 0);
    const acessos = o.checklist.find((i) => i.name === "Coletar acessos do banco");
    assert.equal(acessos.due, somarDias(inicio, 5));
    assert.equal(o.checklist.find((i) => i.name === "Cadastrar plano de contas").due, null);
    assert.deepEqual((await gestor.request("/api/tasks?view=onboardings")).data.items.map((i) => i.companyId), [empresa]);
    assert.equal(avisos("implantacao.pendente"), "vendas@teste.local", "quem criou o contrato é avisado");

    // Sem o módulo Tarefas: recusado. Quem só lê Tarefas não conclui.
    assert.equal((await curioso.request(`/api/tasks?view=onboarding&company=${empresa}`)).status, 403);

    // 2) Concluir: rotinas para a Ana, item de acessos para a Ana; pessoa de fora da equipe é recusada.
    const escolhas = Object.fromEntries(o.added.map((r) => [r.id, ana.id]));
    const fora = await gestor.request("/api/tasks", { action: "onboardingFinish", id: o.id, routines: escolhas, checklist: { [acessos.id]: vend.id }, leaving: {} });
    assert.equal(fora.status, 400, fora.text);
    assert.equal((await gestor.request("/api/tasks", { action: "onboardingFinish", id: o.id, routines: { "Inválido!": ana.id } })).status, 400);
    const fim = await gestor.request("/api/tasks", { action: "onboardingFinish", id: o.id, routines: escolhas, checklist: { [acessos.id]: ana.id }, leaving: {} });
    assert.equal(fim.status, 200, fim.text);
    assert.equal(fim.data.onboarding.status, "concluida");
    const rot2 = (await gestor.request(`/api/tasks?view=routines&company=${empresa}`)).data.doc.rotinas;
    assert.ok(rot2.every((r) => r.responsavel === ana.id));
    assert.equal(avisos("checklist.atribuido"), "ana@teste.local");
    assert.match(avisos("tarefa.atribuida"), /ana@teste\.local/);
    assert.equal((await gestor.request("/api/tasks", { action: "onboardingFinish", id: o.id, routines: {} })).status, 409);
    assert.equal((await gestor.request("/api/tasks?view=onboardings")).data.items.length, 0);

    // 3) Troca para o Essencial (sem nfs): nada entra, a rotina de notas aparece para decidir.
    await assinar("essencial", hoje);
    const troca = (await gestor.request(`/api/tasks?view=onboarding&company=${empresa}`)).data.onboarding;
    assert.equal(troca.status, "pendente");
    assert.equal(troca.change, true);
    assert.equal(troca.added.length, 0);
    assert.deepEqual(troca.leaving.map((r) => r.modelo), ["m-nfs"]);
    const nfs = troca.leaving[0].id;
    const fim2 = await gestor.request("/api/tasks", { action: "onboardingFinish", id: troca.id, routines: {}, checklist: {}, leaving: { [nfs]: "encerrar" } });
    assert.equal(fim2.status, 200, fim2.text);
    const rot3 = (await gestor.request(`/api/tasks?view=routines&company=${empresa}`)).data.doc.rotinas;
    assert.equal(rot3.find((r) => r.id === nfs).ativa, false, "ainda não tinha começado: fica inativa");
    assert.equal(rot3.filter((r) => r.ativa && r.fim === null).length, 2);

    // 3b) Contrato de projeto da mesma empresa: não é troca de plano, nada muda na implantação.
    const antes = db.psql(`SELECT count(*) FROM adm_private.company_onboarding WHERE company_id = '${empresa}';`);
    const projeto = await vend.request("/api/contracts", {
      action: "save",
      contract: {
        templateId: modelo("Projeto"),
        client: { kind: "pj", document: DOC, legalName: "Padaria Aurora Ltda", address: endereco },
        signer: { name: "Bia Teste", email: "bia@padaria.test" },
        terms: { billing: "projeto", tableId: tabela.id, planId: "essencial", planName: "Precificação", services: ["Diagnóstico"], monthly: 3000, setupFee: 0, startDate: hoje, termMonths: 1, installments: [] },
      },
    });
    assert.equal(projeto.status, 201, projeto.text);
    const env = await vend.request("/api/contracts", { action: "send", id: projeto.data.contract.id, revision: projeto.data.contract.revision });
    const pc = env.data.contract;
    assert.equal((await pub({ action: "code", token: pc.token })).status, 200);
    const cod2 = recebidos.findLast((x) => x.type === "cliente.codigo").data.code;
    assert.equal((await pub({ action: "sign", token: pc.token, code: cod2, name: "Bia Teste", cpf: CPF, hash: pc.hash, agree: true })).status, 200);
    assert.equal(db.psql(`SELECT count(*) FROM adm_private.company_onboarding WHERE company_id = '${empresa}';`), antes, "projeto não abre implantação");

    // 4) Preparar pelo plano atual: nada a fazer (409); empresa sem plano (400); empresa à mão com plano.
    assert.equal((await gestor.request("/api/tasks", { action: "onboardingPrepare", company: empresa })).status, 409);
    const nova = async (doc, extra) => {
      const r = await admin.request("/api/companies", { action: "save", id: null, revision: null, company: { ...empresaVazia(), document: doc, legalName: "Loja " + doc.slice(0, 2), status: "ativa", ...extra } });
      assert.equal(r.status, 201, r.text);
      return r.data.company.id;
    };
    const semPlano = await nova("11.444.777/0001-61");
    const prep0 = await gestor.request("/api/tasks", { action: "onboardingPrepare", company: semPlano });
    assert.equal(prep0.status, 400);
    assert.match(prep0.data.error, /plano vinculado/);
    const aMao = await nova("45.723.174/0001-10", { pricingTableId: tabela.id, pricingPlanId: "essencial" });
    const prep = await gestor.request("/api/tasks", { action: "onboardingPrepare", company: aMao });
    assert.equal(prep.status, 200, prep.text);
    assert.deepEqual(prep.data.onboarding.added.map((r) => r.modelo).sort(), ["m-conc", "m-pagar"]);
    assert.equal(prep.data.onboarding.contractNumber, null);
    assert.equal((await ana.request("/api/tasks", { action: "onboardingPrepare", company: aMao })).status, 409, "já preparada: nada a fazer");
  });
});
