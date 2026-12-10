// Módulo Empresas e dados de equipe contra PostgreSQL + PostgREST reais.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createDevServer } from "../../scripts/serve.js";
import { client, startDb } from "../helpers/db-harness.mjs";
import { empresaVazia } from "../../assets/js/shared/empresas.js";

let db, server, base, admin;
const SENHA = "Provisoria123";

before(async () => {
  db = await startDb({ adminEmail: "admin@teste.local", adminPassword: "SenhaAdmin123" });
  server = createDevServer({
    env: { AUTH_SESSION_SECRET: randomBytes(32).toString("hex"), DB_API_URL: db.apiUrl, DB_JWT_SECRET: db.jwtSecret, DB_ALLOW_LOCAL_HTTP: "true" },
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${server.address().port}`;
  admin = client(base);
  assert.equal((await admin.login("admin@teste.local", "SenhaAdmin123")).status, 200);
});
after(() => {
  server?.close();
  db?.stop();
});

async function usuario(email, modules, team) {
  const r = await admin.request("/api/users", { action: "create", name: email.split("@")[0], email, password: SENHA, modules, ...(team !== undefined ? { team } : {}) });
  assert.equal(r.status, 201, r.text);
  const c = client(base);
  assert.equal((await c.login(email, SENHA)).status, 200);
  return { c, user: r.data.user };
}
const empresa = (extra = {}) => ({ ...empresaVazia(), document: "11.222.333/0001-81", legalName: "Empresa A Ltda", ...extra });
const salvar = (c, company, id = null, revision = null) => c.request("/api/companies", { action: "save", id, revision, company });

describe("empresas e equipe", () => {
  let op, opUser, gestor, gestorUser, leitor, sem, aId, bId;

  test("migração: módulo disponível e lista vazia", async () => {
    const me = (await admin.request("/api/auth")).data.user;
    assert.equal(me.modules[0].key, "empresas");
    assert.equal(me.modules[0].available, true);
    const r = await admin.request("/api/companies");
    assert.equal(r.status, 200, r.text);
    assert.deepEqual([r.data.canEdit, r.data.canSeeFees, r.data.seesAll, r.data.companies.length], [true, true, true, 0]);
    assert.equal(r.data.pricing.length, 1);
    assert.match(db.psql("SELECT string_agg(version, ',' ORDER BY version) FROM adm_private.schema_migrations;"), /(^|,)003_empresas(,|$)/);
  });

  test("equipe: perfil pelo cadastro de usuários, salário só para admin", async () => {
    ({ c: op, user: opUser } = await usuario("op@teste.local", [{ key: "empresas", access: "write" }], {
      role: "operador",
      scope: "linked",
      phone: "(11) 98888-7777",
      salary: 3500,
      monthlyHours: 220,
    }));
    assert.deepEqual(opUser.team, { role: "operador", scope: "linked", phone: "11988887777", salary: 3500, monthlyHours: 220, countsHours: true, companies: 0 });
    ({ c: gestor, user: gestorUser } = await usuario("gestor@teste.local", [{ key: "empresas", access: "read" }], { role: "gestor", scope: "all", monthlyHours: 180 }));
    ({ c: leitor } = await usuario("leitor@teste.local", [{ key: "empresas", access: "read" }]));
    ({ c: sem } = await usuario("sem@teste.local", [{ key: "precificacao", access: "read" }]));

    // Validação do perfil.
    const ruim = await admin.request("/api/users", { action: "save", id: opUser.id, revision: opUser.revision, name: "op", email: "op@teste.local", isAdmin: false, active: true, modules: opUser.modules, team: { role: "chefe", scope: "all", monthlyHours: 220 } });
    assert.equal(ruim.status, 400);
    // Sem "team" no corpo, o perfil não muda.
    const r = await admin.request("/api/users", { action: "save", id: opUser.id, revision: opUser.revision, name: "Operador Um", email: "op@teste.local", isAdmin: false, active: true, modules: opUser.modules });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.data.user.team.salary, 3500);
    opUser = r.data.user;

    const equipe = (await admin.request("/api/companies")).data.team;
    assert.deepEqual(equipe.map((t) => [t.name, t.role]), [["gestor", "gestor"], ["Operador Um", "operador"]]);
    assert.ok(equipe.every((t) => !("salary" in t)));
    // Auditoria não guarda o salário.
    const audit = db.psql("SELECT details::text FROM adm_private.audit WHERE action = 'user.team' ORDER BY id LIMIT 1;");
    assert.doesNotMatch(audit, /3500/);
    assert.match(audit, /"salaryChanged": true/);
  });

  test("cadastro: criar, ler, validar, CNPJ repetido e conflito de revisão", async () => {
    const r = await salvar(admin, empresa({
      tradeName: "A",
      taxRegime: "simples",
      fees: [{ startsOn: "2026-01", amount: 1000 }, { startsOn: "2099-01", amount: 2000 }],
      members: [{ userId: opUser.id, lead: true }],
      contacts: [{ name: "Ana", email: "ana@a.com", main: true }],
      links: [{ title: "Banco", url: "https://banco.exemplo.com" }],
    }));
    assert.equal(r.status, 201, r.text);
    aId = r.data.company.id;
    const a = r.data.company;
    assert.equal(a.document, "11222333000181");
    assert.equal(a.fee.amount, 1000); // a de 2099 ainda não vale
    assert.equal(a.fees.length, 2);
    assert.deepEqual(a.members, [{ userId: opUser.id, name: "Operador Um", lead: true }]);
    assert.equal(a.createdBy, "Admin Teste");

    assert.equal((await salvar(admin, empresa({ legalName: "Outra" }))).status, 409);
    assert.equal((await salvar(admin, empresa({ document: "11.222.333/0001-82" }))).status, 400);
    assert.equal((await salvar(admin, empresa({ document: "11222333000262", members: [{ userId: "6f9619ff-8b86-d011-b42d-00c04fc964ff" }] }))).status, 400);
    assert.equal((await admin.request(`/api/companies?id=nao-e-uuid`)).status, 400);

    const ed = await salvar(admin, { ...empresa(), ...pick(a), legalName: "Empresa A Ltda ME" }, aId, a.revision);
    assert.equal(ed.status, 200, ed.text);
    assert.equal(ed.data.company.revision, 2);
    assert.equal((await salvar(admin, { ...empresa(), ...pick(a) }, aId, a.revision)).status, 409);

    // CNPJ com letras.
    const b = await salvar(admin, empresa({ document: "12.ABC.345/01DE-35", legalName: "Empresa B", status: "ativa" }));
    assert.equal(b.status, 201, b.text);
    bId = b.data.company.id;
    assert.equal(b.data.company.document, "12ABC34501DE35");
  });

  test("permissões e escopo: só vinculadas, leitura sem valores, sem módulo", async () => {
    assert.equal((await sem.request("/api/companies")).status, 403);
    assert.equal((await sem.request(`/api/companies?id=${aId}`)).status, 403);

    const lista = await op.request("/api/companies");
    assert.equal(lista.status, 200);
    assert.equal(lista.data.seesAll, false);
    assert.deepEqual(lista.data.companies.map((c) => c.id), [aId]);
    assert.equal((await op.request(`/api/companies?id=${bId}`)).status, 404);
    const bAtual = (await admin.request(`/api/companies?id=${bId}`)).data.company;
    const outra = await salvar(op, { ...empresa(), ...pick(bAtual) }, bId, bAtual.revision);
    assert.equal(outra.status, 404, outra.text);

    // Operador com escopo "vinculadas" que cadastra fica vinculado à nova empresa.
    const nova = await salvar(op, empresa({ document: "11222333000343", legalName: "Cadastrada pelo operador" }));
    assert.equal(nova.status, 201, nova.text);
    assert.deepEqual(nova.data.company.members.map((m) => m.userId), [opUser.id]);
    assert.equal((await op.request("/api/companies")).data.companies.length, 2);

    for (const c of [gestor, leitor]) {
      const r = await c.request("/api/companies");
      assert.equal(r.data.canEdit, false);
      assert.equal(r.data.canSeeFees, false);
      assert.equal(r.data.companies.length, 3);
      assert.ok(r.data.companies.every((x) => !("fee" in x)));
      assert.deepEqual(r.data.pricing, []);
      const f = (await c.request(`/api/companies?id=${aId}`)).data.company;
      assert.equal(f.fees, null);
      assert.equal(f.hasFee, true);
      assert.equal((await salvar(c, { ...empresa(), ...pick(f) }, aId, f.revision)).status, 403);
      assert.equal((await c.request("/api/companies?cep=01310100")).status, 403);
    }
  });

  test("excluir, restaurar, histórico e importação tudo ou nada", async () => {
    const a = (await admin.request(`/api/companies?id=${aId}`)).data.company;
    assert.equal((await admin.request("/api/companies", { action: "delete", id: aId, revision: a.revision - 1 })).status, 409);
    const del = await admin.request("/api/companies", { action: "delete", id: aId, revision: a.revision });
    assert.equal(del.status, 200, del.text);
    assert.ok(!(await admin.request("/api/companies")).data.companies.some((c) => c.id === aId));
    assert.ok((await admin.request("/api/companies?deleted=1")).data.companies.some((c) => c.id === aId && c.deletedAt));
    assert.equal((await op.request("/api/companies")).data.companies.length, 1);
    assert.equal((await op.request("/api/companies?deleted=1")).data.companies.length, 2);
    // Com a A excluída, o mesmo CNPJ pode ser cadastrado; aí a restauração conflita.
    const dup = await salvar(admin, empresa({ legalName: "Nova A" }));
    assert.equal(dup.status, 201, dup.text);
    const conflito = await admin.request("/api/companies", { action: "restore", id: aId });
    assert.equal(conflito.status, 409, conflito.text);
    const dupAtual = dup.data.company;
    assert.equal((await admin.request("/api/companies", { action: "delete", id: dupAtual.id, revision: dupAtual.revision })).status, 200);
    assert.equal((await admin.request("/api/companies", { action: "restore", id: aId })).status, 200);

    const hist = await admin.request(`/api/companies?history=${aId}`);
    assert.equal(hist.status, 200);
    assert.deepEqual(hist.data.history.map((x) => x.action), ["company.restore", "company.delete", "company.update", "company.create"]);
    assert.deepEqual(hist.data.history[2].changes, ["legalName"]);

    const itens = [
      { line: 2, company: empresa({ document: "AB123456000110", legalName: "Importada 1" }) },
      { line: 3, company: empresa({ legalName: "Repetida" }) },
    ];
    const falha = await admin.request("/api/companies", { action: "import", items: itens });
    assert.equal(falha.status, 400);
    assert.match(falha.data.error, /^Linha 3:/);
    assert.equal(db.psql("SELECT count(*) FROM adm_private.companies WHERE legal_name = 'Importada 1';"), "0");
    const ok = await admin.request("/api/companies", { action: "import", items: [itens[0], { line: 3, company: empresa({ kind: "estrangeira", document: "", legalName: "Foreign Inc." }) }] });
    assert.equal(ok.status, 200, ok.text);
    assert.equal(ok.data.imported, 2);
    assert.equal((await gestor.request("/api/companies", { action: "import", items: itens })).status, 403);

    const acoes = db.psql("SELECT string_agg(DISTINCT action, ',' ORDER BY action) FROM adm_private.audit WHERE target_type = 'company';");
    assert.equal(acoes, "company.create,company.delete,company.import,company.restore,company.update");
  });

  test("tirar da equipe mantém os vínculos e some da lista de equipe", async () => {
    const u = (await admin.request("/api/users")).data.users.find((x) => x.id === opUser.id);
    const r = await admin.request("/api/users", { action: "save", id: u.id, revision: u.revision, name: u.name, email: u.email, isAdmin: false, active: true, modules: u.modules, team: null });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.data.user.team, null);
    const dados = (await admin.request("/api/companies")).data;
    assert.ok(!dados.team.some((t) => t.id === opUser.id));
    assert.ok(dados.companies.find((c) => c.id === aId).members.some((m) => m.userId === opUser.id));
    // Sem perfil, passa a ver todas (não é mais da equipe com visão restrita).
    assert.equal((await op.request("/api/companies")).data.seesAll, true);
  });
});

// Campos editáveis de uma empresa vinda da API (o formato que validarEmpresa recebe).
function pick(c) {
  return {
    kind: c.kind,
    document: c.document,
    legalName: c.legalName,
    tradeName: c.tradeName,
    status: c.status,
    priority: c.priority,
    clientSince: c.clientSince,
    contractEnd: c.contractEnd,
    taxRegime: c.taxRegime,
    segment: c.segment,
    address: c.address,
    contacts: c.contacts,
    accountant: c.accountant,
    billingRules: c.billingRules,
    notes: c.notes,
    driveUrl: c.driveUrl,
    links: c.links,
    pricingTableId: c.pricingTableId,
    pricingPlanId: c.pricingPlanId,
    fees: c.fees || [],
    members: c.members.map((m) => ({ userId: m.userId, lead: m.lead })),
  };
}
