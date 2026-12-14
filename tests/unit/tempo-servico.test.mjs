import { test } from "node:test";
import assert from "node:assert/strict";
import { lerMes, periodoPadrao, sugestaoTempo, tempoPorServico } from "../../assets/js/shared/tempo-servico.js";
import { validarConfig, validarRotinas } from "../../assets/js/shared/tarefas.js";

const dados = {
  templates: [
    { id: "conciliar", nome: "Conciliar banco", servico: "conciliacao" },
    { id: "pagar", nome: "Pagar contas", servico: null },
  ],
  companies: [
    { id: "a", name: "Padaria", tableId: "t1", planId: "essencial", routines: [
      { id: "r1", nome: "Conciliar banco", modelo: "conciliar", servico: null }, // herda do padrão
      { id: "r2", nome: "Pagar contas", modelo: "pagar", servico: "pagar" }, // própria
      { id: "r3", nome: "Arquivar notas", modelo: null, servico: null }, // sem serviço
    ] },
    { id: "b", name: "Clínica", tableId: "t1", planId: "executivo", routines: [{ id: "r1", nome: "Conciliação", modelo: "conciliar", servico: null }] },
  ],
  time: [
    { companyId: "a", routineId: "r1", month: "2026-09-01", minutes: 60 },
    { companyId: "a", routineId: "r1", month: "2026-10-01", minutes: 120 },
    { companyId: "a", routineId: "r2", month: "2026-10-01", minutes: 30 },
    { companyId: "a", routineId: "r3", month: "2026-10-01", minutes: 15 },
    { companyId: "a", routineId: null, month: "2026-10-01", minutes: 45 },
    { companyId: "b", routineId: "r1", month: "2026-10-01", minutes: 300 },
    { companyId: "b", routineId: "sumiu", month: "2026-10-01", minutes: 10 },
  ],
};
const servicos = [
  { id: "conciliacao", nome: "Conciliação bancária" },
  { id: "pagar", nome: "Contas a pagar" },
];

test("tempo por serviço: herda da tarefa padrão, média por empresa e mês, sem serviço e sem tarefa", () => {
  const r = tempoPorServico(dados, servicos);
  assert.equal(r.total, 580);
  assert.equal(r.comServico, 510);
  assert.equal(Math.round(r.coberturaPct), 88);
  const conc = r.servicos.find((s) => s.id === "conciliacao");
  // Padaria: 180 min em 2 meses = 90/mês; Clínica: 300 em 1 mês.
  assert.deepEqual(conc.empresas.map((e) => [e.nome, e.meses, e.mediaMes]), [["Clínica", 1, 300], ["Padaria", 2, 90]]);
  assert.equal(conc.mediaMes, 195);
  assert.deepEqual([conc.minMes, conc.maxMes, conc.minutos], [90, 300, 480]);
  assert.equal(r.servicos.find((s) => s.id === "pagar").mediaMes, 30);
  assert.deepEqual(r.tarefasSemServico.map((x) => [x.empresa, x.tarefa, x.minutos]), [["Padaria", "Arquivar notas", 15], ["Clínica", "Tarefa removida", 10]]);
  assert.deepEqual(r.foraDeTarefa, [{ empresaId: "a", empresa: "Padaria", minutos: 45 }]);
  assert.equal(tempoPorServico({ companies: [], time: [] }).coberturaPct, null);
});

test("sugestão: média das empresas do plano; sem nenhuma, de todas", () => {
  const r = tempoPorServico(dados, servicos);
  assert.deepEqual(sugestaoTempo(r, "conciliacao", { tableId: "t1", planId: "essencial" }), { minutos: 90, empresas: 1, escopo: "plano" });
  assert.deepEqual(sugestaoTempo(r, "conciliacao", { tableId: "t1", planId: "estrategico" }), { minutos: 195, empresas: 2, escopo: "todas" });
  assert.equal(sugestaoTempo(r, "dre", { tableId: "t1", planId: "essencial" }), null);
});

test("período padrão: meses completos; mês no formato AAAA-MM", () => {
  assert.deepEqual(periodoPadrao("2026-12-14"), { de: "2026-09", ate: "2026-11" });
  assert.deepEqual(periodoPadrao("2026-01-10", 6), { de: "2025-07", ate: "2025-12" });
  assert.equal(lerMes("2026-03", "Mês"), "2026-03-01");
  for (const ruim of ["2026-13", "2026-3", "", null]) assert.throws(() => lerMes(ruim, "Mês"));
});

test("tarefas guardam o serviço ligado (opcional, no formato do catálogo)", () => {
  const rot = { id: "r1", nome: "Conciliar", inicio: "2026-01-01", repeticao: { tipo: "mensal", regraDia: "util", dia: 5 } };
  assert.equal(validarRotinas({ rotinas: [{ ...rot, servico: "conciliacao" }] }).rotinas[0].servico, "conciliacao");
  assert.equal(validarRotinas({ rotinas: [{ ...rot, servico: "" }] }).rotinas[0].servico, null);
  assert.throws(() => validarRotinas({ rotinas: [{ ...rot, servico: "Conciliação!" }] }), /serviço inválido/);
  const cfg = validarConfig({ modelos: [{ id: "m1", nome: "Conciliar", servico: "q4i9_ffgb", repeticao: rot.repeticao }] });
  assert.equal(cfg.modelos[0].servico, "q4i9_ffgb");
});
