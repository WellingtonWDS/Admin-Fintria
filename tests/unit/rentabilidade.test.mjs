// Rentabilidade: datas, gasto do mês, valor do minuto, interruptores, capacidade,
// projeção, tendência, simulador e validações.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  calcularMes,
  diasUteis,
  fimDoMes,
  gastoDoMes,
  projetar,
  rotuloMes,
  rotuloMesLongo,
  simular,
  somarMeses,
  tendencia,
  validarAvulsa,
  validarGasto,
} from "../../assets/js/shared/rentabilidade.js";
import { criarCalendario } from "../../assets/js/shared/tarefas.js";

const perto = (a, b, msg = "") => assert.ok(Math.abs(a - b) < 1e-6, `${msg} ${a} ≠ ${b}`);
const MES = "2026-03-01";
const custos = (valor) => ({
  itens: [{ categoria: "pessoal", valor }],
  reservaPct: 0,
  impostoPct: 10,
  diasSemana: 5,
  feriadosAno: 10,
  feriasDiasUteis: 20,
  horasDia: 8,
  pessoas: 2,
  faturavelPct: 80,
  margemSegurancaPct: 10,
  margemLucroPct: 30,
});

function base() {
  return {
    costs: custos(9000),
    calendar: {},
    months: [],
    companies: [
      { id: "a", name: "Alfa", status: "ativa", fees: [{ startsOn: "2025-01-01", amount: 3000 }], plan: { table: "T", name: "Plano", minutes: 600 }, planned: null },
      { id: "b", name: "Beta", status: "ativa", fees: [{ startsOn: "2025-06-01", amount: 1000 }], plan: null, planned: 300 },
      { id: "c", name: "Gama", status: "ativa", fees: [{ startsOn: "2025-01-01", amount: 500 }], plan: null, planned: null },
      { id: "d", name: "Delta", status: "suspensa", fees: [{ startsOn: "2025-01-01", amount: 800 }], plan: null, planned: null },
      { id: "e", name: "Épsilon", status: "ativa", clientSince: "2026-04-10", fees: [{ startsOn: "2026-04-01", amount: 700 }], plan: null, planned: null },
    ],
    extras: [{ id: "x1", companyId: "b", month: MES, description: "IRPF", amount: 500 }],
    people: [
      { id: "u1", name: "Ana", admin: false, active: true, monthlyHours: 160, countsHours: true },
      { id: "u2", name: "Bruno", admin: false, active: true, monthlyHours: 160, countsHours: true },
      { id: "adm", name: "Dono", admin: true, active: true, monthlyHours: 100, countsHours: true },
      { id: "u3", name: "Estagiária", admin: false, active: true, monthlyHours: null, countsHours: false },
    ],
    time: [
      { m: MES, c: "a", u: "u1", s: 600 * 60 },
      { m: MES, c: "b", u: "u2", s: 300 * 60 },
      { m: MES, c: "b", u: "adm", s: 300 * 60 },
      { m: MES, c: "d", u: "u1", s: 100 * 60 },
      { m: MES, c: "a", u: "u3", s: 60 * 60 },
      { m: "2026-02-01", c: "a", u: "u1", s: 1000 * 60 },
    ],
  };
}

test("datas de mês", () => {
  assert.equal(somarMeses("2026-01-01", -1), "2025-12-01");
  assert.equal(somarMeses("2026-11-01", 3), "2027-02-01");
  assert.equal(fimDoMes("2028-02-01"), "2028-02-29");
  assert.equal(rotuloMes("2026-03-01"), "mar/26");
  assert.equal(rotuloMesLongo("2026-12-01"), "Dezembro de 2026");
  const cal = criarCalendario({});
  assert.deepEqual(diasUteis(MES, "2026-03-10", cal), { total: 22, ate: 7 });
  assert.deepEqual(diasUteis(MES, "2026-04-02", cal), { total: 22, ate: 22 });
  assert.deepEqual(diasUteis(MES, "2026-02-20", cal), { total: 22, ate: 0 });
});

test("gasto do mês: custo da hora ou informado", () => {
  const d = base();
  assert.deepEqual(
    { valor: gastoDoMes(d, MES).valor, origem: gastoDoMes(d, MES).origem },
    { valor: 9000, origem: "custos" },
  );
  d.months.push({ month: MES, source: "informado", amount: "12000.50" });
  assert.equal(gastoDoMes(d, MES).valor, 12000.5);
  assert.equal(gastoDoMes(d, MES).origem, "informado");
  d.costs = null;
  assert.equal(gastoDoMes(d, "2026-02-01").semCustos, true);
  assert.equal(gastoDoMes(d, "2026-02-01").valor, 0);
});

test("mês: receita, valor do minuto, resultado por empresa e previsto × real", () => {
  const r = calcularMes(base(), MES, {}, "2026-04-15");
  // Consideradas: Alfa, Beta, Gama (Delta suspensa; Épsilon só vira cliente em abril).
  assert.deepEqual(r.empresas.map((e) => e.id).sort(), ["a", "b", "c"]);
  assert.equal(r.mensalidades, 4500);
  assert.equal(r.avulsas, 500);
  assert.equal(r.receita, 5000);
  perto(r.imposto, 500);
  // Minutos sem o admin: Alfa 600 + 60 (estagiária) e Beta 300 = 960.
  assert.equal(r.minutos, 960);
  perto(r.valorMinuto, 9000 / 960);
  perto(r.valorHora, (9000 / 960) * 60);
  perto(r.resultado, 5000 - 500 - 9000);
  const [alfa, beta, gama] = ["a", "b", "c"].map((id) => r.empresas.find((e) => e.id === id));
  perto(alfa.gasto, 660 * (9000 / 960));
  perto(beta.resultado, 1500 - 150 - 300 * (9000 / 960));
  assert.equal(alfa.previsto, 600);
  assert.equal(alfa.previstoManual, false);
  perto(alfa.realPct, 110);
  assert.equal(beta.previsto, 300);
  assert.equal(beta.previstoManual, true);
  assert.equal(gama.semTrabalho, true);
  assert.equal(gama.gasto, 0);
  // Ordenado do melhor para o pior resultado.
  assert.deepEqual(
    r.empresas.map((e) => e.id),
    [...r.empresas].sort((x, y) => y.resultado - x.resultado).map((e) => e.id),
  );
});

test("interruptores: horas do admin e empresas desativadas", () => {
  const comAdmin = calcularMes(base(), MES, { horasAdmin: true }, "2026-04-15");
  assert.equal(comAdmin.minutos, 1260);
  assert.equal(comAdmin.capacidade.equipe.length, 3);
  const comInativas = calcularMes(base(), MES, { desativadas: true }, "2026-04-15");
  assert.ok(comInativas.empresas.some((e) => e.id === "d"));
  assert.equal(comInativas.receita, 5800);
  assert.equal(comInativas.minutos, 1060);
});

test("capacidade: carga proporcional no mês em andamento e quem fica de fora", () => {
  const fechado = calcularMes(base(), MES, {}, "2026-04-15").capacidade;
  assert.equal(fechado.carga, 320);
  assert.equal(fechado.cargaAteHoje, 320);
  // A capacidade conta todo o trabalho da pessoa, mesmo em empresa suspensa: Ana 700 min, Bruno 300.
  perto(fechado.horas, 1000 / 60);
  perto(fechado.ocupacaoPct, (1000 / 60 / 320) * 100);
  assert.deepEqual(fechado.fora.map((p) => p.nome), ["Estagiária"]);
  const andamento = calcularMes(base(), MES, {}, "2026-03-10").capacidade;
  perto(andamento.cargaAteHoje, 320 * (7 / 22));
});

test("sem tempo apontado o gasto não é distribuído, mas pesa no resultado", () => {
  const d = base();
  d.time = [];
  const r = calcularMes(d, MES, {}, "2026-04-15");
  assert.equal(r.valorMinuto, 0);
  assert.equal(r.gastoAlocado, 0);
  perto(r.resultado, 5000 - 500 - 9000);
  assert.ok(r.empresas.every((e) => e.gasto === 0 && e.semTrabalho));
});

test("projeção linear e tendência", () => {
  assert.deepEqual(projetar([10, 20, 30], 3), [40, 50, 60]);
  assert.deepEqual(projetar([5], 2), [5, 5]);
  assert.deepEqual(projetar([], 2), [0, 0]);
  const meses = Array.from({ length: 3 }, (_, i) => somarMeses("2026-02-01", i));
  const t = tendencia(base(), meses, {}, "2026-04-15");
  assert.deepEqual(t.serie.map((s) => s.mes), ["2026-02-01", "2026-03-01", "2026-04-01"]);
  assert.equal(t.projecao.length, 3);
  assert.equal(t.projecao[0].mes, "2026-05-01");
  // Abril (mês corrente) fica fora da base.
  assert.equal(t.baseMeses, 2);
  assert.ok(t.projecao.every((p) => p.receita >= 0 && p.gasto >= 0));
});

test("simulador", () => {
  const r = calcularMes(base(), MES, {}, "2026-04-15");
  const igual = simular(r, {});
  perto(igual.resultado, r.resultado);
  perto(igual.horas, 16);
  const s = simular(r, { clientes: 2, mensalidadeMedia: 1000, horasPorCliente: 10, pessoas: 1, cargaPorPessoa: 160, custoPorPessoa: 4000, custoExtra: 500 });
  perto(s.receita, 7000);
  perto(s.imposto, 700);
  perto(s.gasto, 13500);
  perto(s.resultado, 7000 - 700 - 13500);
  perto(s.horas, 36);
  perto(s.carga, 480);
  perto(s.ocupacaoPct, (36 / 480) * 100);
  perto(s.horasLivres, 444);
});

test("validações", () => {
  assert.deepEqual(validarGasto({ source: "custos", amount: 50 }), { source: "custos", amount: null, notes: "" });
  assert.deepEqual(validarGasto({ source: "informado", amount: 1234.567, notes: " ok " }), { source: "informado", amount: 1234.57, notes: "ok" });
  assert.throws(() => validarGasto({ source: "informado", amount: -1 }), /Informe/);
  assert.throws(() => validarGasto({ source: "outro" }), /origem/);
  assert.deepEqual(validarAvulsa({ description: " IRPF ", amount: "350" }), { description: "IRPF", amount: 350 });
  assert.throws(() => validarAvulsa({ description: "", amount: 10 }), /Descreva/);
  assert.throws(() => validarAvulsa({ description: "x", amount: 0 }), /valor/);
});
