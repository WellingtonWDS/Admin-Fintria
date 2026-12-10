// Apoio (senhas cifradas, anotações, atas, links) e relatórios de Tarefas contra
// PostgreSQL + PostgREST reais.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createDevServer } from "../../scripts/serve.js";
import { client, startDb } from "../helpers/db-harness.mjs";
import { empresaVazia } from "../../assets/js/shared/empresas.js";
import { hojeBrasil, somarDias } from "../../assets/js/shared/tarefas.js";

let db, server, base, admin;
const SENHA = "Provisoria123";
const VAULT_KEY = randomBytes(32).toString("base64");
const hoje = hojeBrasil();

function iniciar(extra = {}) {
  const s = createDevServer({
    env: { AUTH_SESSION_SECRET: randomBytes(32).toString("hex"), DB_API_URL: db.apiUrl, DB_JWT_SECRET: db.jwtSecret, DB_ALLOW_LOCAL_HTTP: "true", ...extra },
  });
  return new Promise((ok) => s.listen(0, "127.0.0.1", () => ok(s)));
}

before(async () => {
  db = await startDb({ adminEmail: "admin@teste.local", adminPassword: "SenhaAdmin123" });
  server = await iniciar({ VAULT_KEY });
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

describe("apoio", () => {
  let aId, bId, op, opId, leitor, secretId;

  test("migração, módulo e escopo de empresas", async () => {
    assert.match(db.psql("SELECT string_agg(version, ',' ORDER BY version) FROM adm_private.schema_migrations;"), /(^|,)007_apoio(,|$)/);
    ({ c: op, id: opId } = await usuario("op@teste.local", [{ key: "apoio", access: "write" }], { role: "operador", scope: "linked", monthlyHours: 160 }));
    ({ c: leitor } = await usuario("leitor@teste.local", [{ key: "apoio", access: "read" }]));
    const sem = (await usuario("sem@teste.local", [{ key: "tarefas", access: "read" }])).c;
    aId = await empresa("11.222.333/0001-81", "Alfa Ltda", [{ userId: opId, lead: true }]);
    bId = await empresa("11.444.777/0001-61", "Beta Ltda");
    assert.equal((await sem.request("/api/support?view=overview")).status, 403);
    const ov = await op.request("/api/support?view=overview");
    assert.equal(ov.status, 200, ov.text);
    assert.deepEqual(ov.data.companies.map((c) => c.id), [aId]);
    assert.equal(ov.data.vault, true);
    assert.equal((await op.request(`/api/support?view=company&company=${bId}`)).status, 404);
    assert.equal((await leitor.request(`/api/support?view=company&company=${bId}`)).status, 200);
  });

  test("anotações, atas e links com revisão", async () => {
    const nota = await op.request("/api/support", { action: "itemSave", company: aId, item: { kind: "nota", title: "Banco principal", body: "Conciliar sempre pelo OFX.", pinned: true } });
    assert.equal(nota.status, 201, nota.text);
    const ata = await op.request("/api/support", {
      action: "itemSave",
      company: aId,
      item: { kind: "ata", title: "Reunião de implantação", date: hoje, participants: "Ana, Bruno; Ana", body: "Combinado o envio dos extratos.", url: "https://drive.google.com/x" },
    });
    assert.equal(ata.status, 201, ata.text);
    assert.deepEqual(ata.data.item.participants, ["Ana", "Bruno"]);
    assert.equal((await op.request("/api/support", { action: "itemSave", company: aId, item: { kind: "ata", title: "Sem data" } })).status, 400);
    assert.equal((await op.request("/api/support", { action: "itemSave", company: aId, item: { kind: "link", title: "Portal", url: "javascript:alert(1)" } })).status, 400);
    assert.equal((await op.request("/api/support", { action: "itemSave", company: null, item: { kind: "link", title: "e-CAC", url: "https://cav.receita.fazenda.gov.br" } })).status, 201);
    assert.equal((await leitor.request("/api/support", { action: "itemSave", company: aId, item: { kind: "nota", title: "x" } })).status, 403);
    assert.equal((await op.request("/api/support", { action: "itemSave", company: bId, item: { kind: "nota", title: "x" } })).status, 404);

    const it = nota.data.item;
    const ed = await op.request("/api/support", { action: "itemSave", id: it.id, revision: it.revision, item: { kind: "nota", title: "Banco principal", body: "OFX diário." } });
    assert.equal(ed.status, 200, ed.text);
    assert.equal((await op.request("/api/support", { action: "itemSave", id: it.id, revision: it.revision, item: { kind: "nota", title: "Velha" } })).status, 409);
    assert.equal((await op.request("/api/support", { action: "itemDelete", id: it.id, revision: ed.data.item.revision })).status, 200);
    const lista = (await op.request(`/api/support?view=company&company=${aId}`)).data;
    assert.deepEqual(lista.items.map((i) => i.kind), ["ata"]);
    assert.equal((await op.request("/api/support?view=company&company=general")).data.items.length, 1);
  });

  test("senhas: cifradas no banco, acesso auditado, restritas só para admin", async () => {
    const r = await op.request("/api/support", { action: "secretSave", company: aId, secret: { title: "Internet banking", login: "alfa.fin", secret: "S3nh@-Muito-Secreta", url: "https://banco.exemplo" } });
    assert.equal(r.status, 201, r.text);
    secretId = r.data.secret.id;
    assert.equal(r.data.secret.cipher, undefined);
    const guardado = db.psql(`SELECT secret_cipher FROM adm_private.support_secrets WHERE id = '${secretId}';`);
    assert.ok(!guardado.includes("S3nh@") && /^[\w-]{8}:/.test(guardado), "o banco só tem o texto cifrado");
    const lista = (await op.request(`/api/support?view=company&company=${aId}`)).data;
    assert.equal(JSON.stringify(lista).includes("S3nh@"), false);
    assert.equal(lista.secrets[0].login, "alfa.fin");

    const v = await leitor.request("/api/support", { action: "reveal", id: secretId, purpose: "copiar" });
    assert.equal(v.status, 200, v.text);
    assert.equal(v.data.secret, "S3nh@-Muito-Secreta");
    assert.equal((await leitor.request("/api/support", { action: "reveal", id: secretId, purpose: "outro" })).status, 400);
    assert.equal((await leitor.request("/api/support", { action: "secretSave", company: aId, secret: { title: "x", secret: "y" } })).status, 403);
    assert.equal(Number(db.psql(`SELECT count(*) FROM adm_private.audit WHERE action = 'support.secret.reveal' AND target_id = '${secretId}';`)), 1);
    assert.equal((await op.request(`/api/support?view=company&company=${aId}`)).data.secrets[0].lastAccess.by, "leitor");

    // O texto cifrado de um registro não abre em outro (dado associado = id).
    const outro = (await op.request("/api/support", { action: "secretSave", company: aId, secret: { title: "ERP", secret: "outra" } })).data.secret;
    db.psql(`UPDATE adm_private.support_secrets SET secret_cipher = (SELECT secret_cipher FROM adm_private.support_secrets WHERE id = '${secretId}') WHERE id = '${outro.id}';`);
    assert.equal((await op.request("/api/support", { action: "reveal", id: outro.id, purpose: "exibir" })).status, 500);

    // Edição sem senha mantém a atual; com senha, troca.
    const e1 = await op.request("/api/support", { action: "secretSave", id: secretId, revision: 1, company: aId, secret: { title: "Internet banking PJ", login: "alfa.fin" } });
    assert.equal(e1.status, 200, e1.text);
    assert.equal((await op.request("/api/support", { action: "reveal", id: secretId, purpose: "exibir" })).data.secret, "S3nh@-Muito-Secreta");
    await op.request("/api/support", { action: "secretSave", id: secretId, revision: 2, company: aId, secret: { title: "Internet banking PJ", secret: "nova-senha" } });
    assert.equal((await op.request("/api/support", { action: "reveal", id: secretId, purpose: "exibir" })).data.secret, "nova-senha");

    // Restrita: operador não cria, não vê nem lista.
    assert.equal((await op.request("/api/support", { action: "secretSave", company: aId, secret: { title: "Cofre", secret: "x", restricted: true } })).status, 403);
    const restrita = (await admin.request("/api/support", { action: "secretSave", company: aId, secret: { title: "Conta da diretoria", secret: "top", restricted: true } })).data.secret;
    assert.equal((await op.request(`/api/support?view=company&company=${aId}`)).data.secrets.some((s) => s.id === restrita.id), false);
    assert.equal((await op.request("/api/support", { action: "reveal", id: restrita.id, purpose: "copiar" })).status, 404);
    assert.equal((await admin.request("/api/support", { action: "reveal", id: restrita.id, purpose: "copiar" })).data.secret, "top");

    // Histórico só para administradores.
    assert.equal((await op.request(`/api/support?view=history&id=${secretId}`)).status, 403);
    const hist = (await admin.request(`/api/support?view=history&id=${secretId}`)).data.history;
    assert.ok(hist.filter((h) => h.action === "support.secret.reveal").length >= 3);
    assert.ok(hist.some((h) => h.secretChanged === true));

    // Exclusão apaga o texto cifrado.
    assert.equal((await op.request("/api/support", { action: "secretDelete", id: secretId, revision: 3 })).status, 200);
    assert.equal(db.psql(`SELECT secret_cipher FROM adm_private.support_secrets WHERE id = '${secretId}';`), "apagada:x");
  });

  test("sem VAULT_KEY: listas funcionam, senhas avisam", async () => {
    const s2 = await iniciar();
    try {
      const c = client(`http://127.0.0.1:${s2.address().port}`);
      assert.equal((await c.login("admin@teste.local", "SenhaAdmin123")).status, 200);
      const ov = await c.request("/api/support?view=overview");
      assert.equal(ov.data.vault, false);
      const r = await c.request("/api/support", { action: "secretSave", company: aId, secret: { title: "x", secret: "y" } });
      assert.equal(r.status, 503);
      assert.match(r.data.error, /VAULT_KEY/);
    } finally {
      s2.close();
    }
  });
});

describe("relatórios de tarefas", () => {
  test("prazos, reaberturas e checklists", async () => {
    const { c: gestor } = await usuario("gestor@teste.local", [{ key: "tarefas", access: "write" }], { role: "gestor", scope: "all", monthlyHours: 160 });
    const cId = await empresa("45.997.418/0001-53", "Gama Ltda");
    const ini = somarDias(hoje, -10);
    const r = await gestor.request("/api/tasks", {
      action: "saveRoutines",
      company: cId,
      revision: null,
      doc: { rotinas: [{ id: "diaria", nome: "Conciliar", prioridade: "media", inicio: ini, repeticao: { tipo: "diaria", diasUteis: false } }] },
    });
    assert.equal(r.status, 200, r.text);
    const feita = somarDias(hoje, -2);
    assert.equal((await gestor.request("/api/tasks", { action: "task", company: cId, routine: "diaria", key: feita, op: "complete", value: {} })).status, 200);
    assert.equal((await gestor.request("/api/tasks", { action: "task", company: cId, routine: "diaria", key: feita, op: "reopen", value: { reason: "Faltou o extrato" } })).status, 200);
    assert.equal((await gestor.request("/api/tasks", { action: "task", company: cId, routine: "diaria", key: feita, op: "complete", value: {} })).status, 200);

    const rel = await gestor.request(`/api/tasks?view=report&from=${ini}&to=${hoje}&company=${cId}`);
    assert.equal(rel.status, 200, rel.text);
    const t = rel.data.tasks.total;
    assert.equal(t.total, 11);
    assert.equal(t.feitas, 1);
    assert.equal(t.comAtraso, 1); // concluída hoje, prevista para 2 dias atrás
    assert.equal(t.atrasadas, 10 - 1);
    assert.equal(t.reaberturas, 1);
    assert.equal(rel.data.reopens[0].motivo, "Faltou o extrato");
    assert.equal(rel.data.reopens[0].tarefa, "Conciliar");
    const ck = rel.data.checklists.porEmpresa.find((e) => e.id === cId);
    assert.ok(ck.total > 0 && ck.feitos === 0);
    assert.equal((await gestor.request(`/api/tasks?view=report&from=${hoje}&to=${ini}`)).status, 400);
    assert.equal((await gestor.request(`/api/tasks?view=report&from=2024-01-01&to=${hoje}`)).status, 400);
  });
});
