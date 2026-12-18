import { test } from "node:test";
import assert from "node:assert/strict";
import { calcularCapacidade, horasDisponiveis, simular, validarAusencia } from "../../assets/js/shared/capacidade.js";

const perto = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} ≠ ${b}`);

test("horas disponíveis: carga, feriados e ausências", () => {
  // Junho/2026: 22 dias de segunda a sexta (calendário só com fins de semana).
  const base = horasDisponiveis(220, "2026-06-01", { util: (d) => ![0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay()) }, [], "2026-06-30");
  perto(base.horaDia, 10);
  perto(base.disponivel, 220);
  const ferias = horasDisponiveis(220, "2026-06-01", { util: (d) => ![0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay()) }, [{ from: "2026-06-08", to: "2026-06-14" }], "2026-06-10");
  assert.equal(ferias.diasAusente, 5);
  perto(ferias.disponivel, 170);
  perto(ferias.disponivelAteHoje, 50); // 01 a 05/06
});

test("capacidade, simulação e hora de contratar", () => {
  const dados = {
    calendar: {},
    people: [
      { id: "a", name: "Ana", admin: false, active: true, monthlyHours: 100, countsHours: true },
      { id: "b", name: "Bia", admin: false, active: true, monthlyHours: 100, countsHours: true },
      { id: "x", name: "Admin", admin: true, active: true, monthlyHours: 100, countsHours: true },
    ],
    absences: [],
    companies: [
      { id: "1", name: "Alfa", status: "ativa", leadId: "a", planned: 4800 }, // 80h
      { id: "2", name: "Beta", status: "ativa", leadId: "b", planned: 1200 }, // 20h
      { id: "3", name: "Gama", status: "ativa", leadId: null, planned: 0 },
      { id: "4", name: "Delta", status: "suspensa", leadId: "b", planned: 6000 },
    ],
    time: { a: 600 },
  };
  const cap = calcularCapacidade(dados, "2026-06-01", "2026-06-30");
  assert.deepEqual(cap.equipe.map((p) => p.id), ["a", "b"]);
  const ana = cap.equipe[0];
  perto(ana.previsto, 80);
  perto(ana.real, 10);
  assert.deepEqual(cap.semPrevisto.map((c) => c.nome), ["Gama"]);
  perto(cap.total.previsto, 100);
  perto(cap.total.previstoPct, (100 / cap.total.disponivel) * 100);
  assert.equal(cap.contratar, cap.total.previstoPct >= 85);
  assert.equal(calcularCapacidade(dados, "2026-06-01", "2026-06-30", { horasAdmin: true }).equipe.length, 3);

  const s = simular(cap, 30 * 60);
  assert.deepEqual(s.quemPode.map((p) => p.id), ["b"]); // Bia: 20h + 30h cabe; Ana: 80h + 30h não
  assert.equal(s.contratar, 0);
  const grande = simular(cap, 200 * 60);
  assert.equal(grande.quemPode.length, 0);
  assert.ok(grande.contratar >= 1 && grande.horasFaltando > 0);
});

test("validação de férias e ausências", () => {
  assert.deepEqual(validarAusencia({ kind: "ferias", from: "2026-07-01", to: "2026-07-10", note: " x " }), { kind: "ferias", from: "2026-07-01", to: "2026-07-10", note: "x" });
  assert.throws(() => validarAusencia({ kind: "folga", from: "2026-07-01", to: "2026-07-01" }));
  assert.throws(() => validarAusencia({ kind: "ausencia", from: "2026-07-02", to: "2026-07-01" }));
  assert.throws(() => validarAusencia({ kind: "ausencia", from: "", to: "2026-07-01" }));
});
