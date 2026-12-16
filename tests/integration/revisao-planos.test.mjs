// Revisão de planos (Fase 12) contra PostgreSQL + PostgREST reais: empresas acima e abaixo do
// plano, tempo por serviço, plano sugerido e permissões (Rentabilidade; Propostas para propor).
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createDevServer } from "../../scripts/serve.js";
import { client, startDb } from "../helpers/db-harness.mjs";
import { empresaVazia } from "../../assets/js/shared/empresas.js";
import { hojeBrasil } from "../../assets/js/shared/tarefas.js";
import { janelaRevisao } from "../../assets/js/shared/revisao-planos.js";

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
  const r = await admin.request("/api/users", { action: "create", name: email.split("@")[0], email, password: SENHA, modules, ...(team ? { team } : {}) });
  assert.equal(r.status, 201, r.text);
  const c = client(base);
  assert.equal((await c.login(email, SENHA)).status, 200);
  return { c, id: r.data.user.id };
}

describe("revisão de planos", () => {
  test("acima e abaixo do plano, tempo por serviço, sugestão e permissões", async () => {
    assert.match(db.psql("SELECT string_agg(version, ',' ORDER BY version) FROM adm_private.schema_migrations;"), /(^|,)021_revisao_planos(,|$)/);
    const { c: gestor, id: gestorId } = await usuario("gestor@teste.local", [{ key: "tarefas", access: "write" }], { role: "gestor", scope: "all", monthlyHours: 160 });
    const { c: analista } = await usuario("analista@teste.local", [{ key: "rentabilidade", access: "read" }]);

    // Tabela modelo (criada pela migração 002): planos em ordem crescente de tempo.
    const [tabela] = (await admin.request("/api/pricing")).data.tables;
    // A tabela modelo vem com os tempos zerados: 60 minutos por serviço (planos de 5, 8 e 10 serviços).
    const modelo = (await admin.request(`/api/pricing?table=${tabela.id}`)).data.table.doc;
    const doc = { ...modelo, planos: modelo.planos.map((p) => ({ ...p, servicos: p.servicos.map((x) => ({ ...x, minutos: 60 })) })) };
    db.psql(`UPDATE adm_private.pricing_tables SET doc = $j$${JSON.stringify(doc)}$j$::jsonb, revision = revision + 1 WHERE id = '${tabela.id}';`);
    const minutos = (p) => p.servicos.reduce((t, s) => t + s.minutos, 0);
    const planos = [...doc.planos].sort((a, b) => minutos(a) - minutos(b));
    const menor = planos[0];
    const maior = planos.at(-1);
    assert.ok(minutos(maior) > minutos(menor), "a tabela modelo precisa de planos de tamanhos diferentes");

    const empresa = async (docId, nome, plano) => {
      const r = await admin.request("/api/companies", { action: "save", id: null, revision: null, company: { ...empresaVazia(), document: docId, legalName: nome, status: "ativa", pricingTableId: tabela.id, pricingPlanId: plano.id } });
      assert.equal(r.status, 201, r.text);
      return r.data.company.id;
    };
    const acimaId = await empresa("11.222.333/0001-81", "Padaria Ltda", menor);
    const abaixoId = await empresa("11.444.777/0001-61", "Clínica Ltda", maior);

    // Tarefa ligada ao primeiro serviço do plano menor.
    const servico = menor.servicos[0].servicoId;
    const inicio = hojeBrasil().slice(0, 8) + "01";
    const r0 = await gestor.request("/api/tasks", {
      action: "saveRoutines",
      company: acimaId,
      revision: null,
      doc: { rotinas: [{ id: "r1", nome: "Rotina do serviço", servico, prioridade: "media", inicio, repeticao: { tipo: "mensal", regraDia: "util", dia: 5 } }] },
    });
    assert.equal(r0.status, 200, r0.text);

    // Tempo nos 3 últimos meses fechados: Padaria a 150% do plano menor, Clínica a 20% do maior.
    const janela = janelaRevisao(`${hojeBrasil().slice(0, 7)}-01`, hojeBrasil());
    const sessao = (cid, rotina, mes, min) =>
      db.psql(`INSERT INTO adm_private.time_sessions (user_id, company_id, routine_id, due_key, started_at, ended_at, source)
        VALUES ('${gestorId}', '${cid}', ${rotina ? `'${rotina}'` : "NULL"}, ${rotina ? `'${mes.slice(0, 8)}10'` : "NULL"}, '${mes.slice(0, 8)}10T13:00:00Z', '${mes.slice(0, 8)}10T13:00:00Z'::timestamptz + interval '${min} minutes', 'manual');`);
    const real = Math.round(minutos(menor) * 1.5);
    for (const mes of janela.slice(-3)) {
      sessao(acimaId, "r1", mes, real);
      sessao(abaixoId, null, mes, Math.round(minutos(maior) * 0.2));
    }

    // Sem o módulo Rentabilidade: recusado.
    assert.equal((await gestor.request("/api/profit?view=review")).status, 403);

    const r = await analista.request("/api/profit?view=review");
    assert.equal(r.status, 200, r.text);
    assert.equal(r.data.canPropose, false, "sem o módulo Propostas não propõe");
    const rev = r.data.review;
    assert.deepEqual(rev.janela, janela);
    assert.deepEqual(rev.acima.map((e) => e.nome), ["Padaria Ltda"]);
    assert.deepEqual(rev.abaixo.map((e) => e.nome), ["Clínica Ltda"]);
    const a = rev.acima[0];
    assert.equal(a.seqAcima, 3);
    assert.equal(a.mediaReal, real);
    assert.equal(a.previsto, minutos(menor));
    assert.ok(a.sugestao.planoId !== menor.id, "sugere um plano maior");
    assert.ok(a.sugestao.minutos >= real || !a.sugestao.cobre);
    const linha = a.servicos.find((s) => s.id === servico);
    assert.deepEqual(linha.meses.slice(-3), [real, real, real]);
    assert.equal(linha.previsto, menor.servicos[0].minutos);
    const b = rev.abaixo[0];
    assert.equal(b.seqAbaixo, 6, "nos meses mais antigos não teve tempo: também abaixo");
    assert.ok(b.servicos.some((s) => s.id === "sem-tarefa"));

    // Limites na consulta: com 2 meses e acima de 200%, a Padaria (150%) sai da lista.
    const r2 = await analista.request("/api/profit?view=review&above=200&months=2");
    assert.equal(r2.data.review.limites.acimaPct, 200);
    assert.equal(r2.data.review.acima.length, 0);

    // Admin pode propor (tem Propostas com escrita).
    assert.equal((await admin.request("/api/profit?view=review")).data.canPropose, true);
  });
});
