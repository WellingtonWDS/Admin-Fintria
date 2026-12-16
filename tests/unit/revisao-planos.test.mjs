// Revisão de planos (Fase 12): janela, limites, sequência acima/abaixo, plano sugerido,
// preço pelo tempo real e tempo por serviço.
import { test } from "node:test";
import assert from "node:assert/strict";
import { calcularHora, arredondar } from "../../assets/js/shared/precificacao.js";
import { janelaRevisao, lerLimites, planoSugerido, revisarPlanos, sequencia, situacaoMes } from "../../assets/js/shared/revisao-planos.js";

const HOJE = "2026-07-15";
const custos = {
  itens: [{ categoria: "pessoal", valor: 9000 }],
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
};
const MESES = ["2026-01-01", "2026-02-01", "2026-03-01", "2026-04-01", "2026-05-01", "2026-06-01"];
const tabela = {
  id: "t1",
  name: "BPO",
  active: true,
  modalidade: "mensal",
  arredondarPara: 10,
  servicos: [
    { id: "s-pag", nome: "Contas a pagar" },
    { id: "s-conc", nome: "Conciliação" },
  ],
  planos: [
    { id: "p-ess", nome: "Essencial", valorFixo: 0, servicos: [{ servicoId: "s-pag", minutos: 300 }, { servicoId: "s-conc", minutos: 300 }] },
    { id: "p-pro", nome: "Profissional", valorFixo: 50, servicos: [{ servicoId: "s-pag", minutos: 500 }, { servicoId: "s-conc", minutos: 400 }] },
    { id: "p-top", nome: "Completo", valorFixo: 100, servicos: [{ servicoId: "s-pag", minutos: 700 }, { servicoId: "s-conc", minutos: 500 }] },
  ],
};

// Alfa: plano Essencial (600 min), real 800 min nos 3 últimos meses → acima há 3 meses.
// Beta: tempo previsto informado (1000 min), real 400 min nos 4 últimos → abaixo há 4 meses.
// Gama: dentro do plano, mas o último mês acima (em observação). Delta: sem previsto.
function dados() {
  const comp = (id, name, extra) => ({ id, name, status: "ativa", fees: [{ startsOn: "2025-01-01", amount: 2000 }], plan: null, planned: null, ...extra });
  const time = [];
  const add = (c, mes, min, u = "u1") => time.push({ m: mes, c, u, s: min * 60 });
  MESES.forEach((m, i) => {
    add("a", m, i >= 3 ? 800 : 600);
    add("b", m, i >= 2 ? 400 : 1000);
    add("g", m, i === 5 ? 900 : 600);
    add("d", m, 100);
  });
  add("a", "2026-06-01", 500, "adm"); // tempo de administrador: só conta com o interruptor
  return {
    costs: custos,
    calendar: {},
    months: [],
    companies: [
      comp("a", "Alfa", { plan: { table: "BPO", name: "Essencial", minutes: 600 } }),
      comp("b", "Beta", { planned: 1000, plan: { table: "BPO", name: "Completo", minutes: 1200 } }),
      comp("g", "Gama", { plan: { table: "BPO", name: "Essencial", minutes: 600 } }),
      comp("d", "Delta"),
    ],
    extras: [],
    people: [
      { id: "u1", name: "Ana", admin: false, active: true, monthlyHours: 160, countsHours: true },
      { id: "adm", name: "Dono", admin: true, active: true, monthlyHours: 100, countsHours: true },
    ],
    time,
  };
}
function review() {
  const time = [];
  MESES.forEach((m, i) => {
    // Alfa: contas a pagar na tarefa r1 (serviço próprio), conciliação na r2 (vem da tarefa padrão)
    time.push({ companyId: "a", routineId: "r1", month: m, admin: false, minutes: i >= 3 ? 500 : 300 });
    time.push({ companyId: "a", routineId: "r2", month: m, admin: false, minutes: 300 });
  });
  time.push({ companyId: "a", routineId: "r3", month: "2026-06-01", admin: false, minutes: 40 }); // tarefa sem serviço
  time.push({ companyId: "a", routineId: null, month: "2026-06-01", admin: true, minutes: 500 }); // admin, sem tarefa
  return {
    canPropose: true,
    services: [{ id: "s-pag", nome: "Contas a pagar" }, { id: "s-conc", nome: "Conciliação" }],
    tables: [tabela],
    companies: [
      { id: "a", tableId: "t1", planId: "p-ess", routines: [{ id: "r1", nome: "Pagar", servico: "s-pag" }, { id: "r2", nome: "Conciliar", modelo: "m-conc" }, { id: "r3", nome: "Outra" }] },
      { id: "b", tableId: "t1", planId: "p-top", routines: [] },
      { id: "g", tableId: "t1", planId: "p-ess", routines: [] },
      { id: "d", tableId: null, planId: null, routines: [] },
    ],
    templates: [{ id: "m-conc", nome: "Conciliação bancária", servico: "s-conc" }],
    time,
  };
}

test("janela de meses fechados e limites", () => {
  assert.deepEqual(janelaRevisao("2026-07-01", HOJE), MESES);
  assert.deepEqual(janelaRevisao("2026-09-01", HOJE), MESES, "mês futuro vale o mês atual");
  assert.equal(janelaRevisao("2026-03-01", HOJE).at(-1), "2026-03-01", "mês passado fechado entra");
  assert.deepEqual(lerLimites({}), { acimaPct: 120, abaixoPct: 60, meses: 3 });
  assert.deepEqual(lerLimites({ acimaPct: "150", abaixoPct: "50", meses: "4" }), { acimaPct: 150, abaixoPct: 50, meses: 4 });
  assert.deepEqual(lerLimites({ acimaPct: 90, abaixoPct: 100, meses: 9 }), { acimaPct: 120, abaixoPct: 60, meses: 3 });
  const lim = lerLimites({});
  assert.equal(situacaoMes(121, lim), "acima");
  assert.equal(situacaoMes(120, lim), "dentro");
  assert.equal(situacaoMes(59, lim), "abaixo");
  assert.equal(situacaoMes(null, lim), "sem-dado");
  const s = (xs) => xs.map((situacao) => ({ situacao }));
  assert.equal(sequencia(s(["acima", "dentro", "acima", "acima"]), "acima"), 2);
  assert.equal(sequencia(s(["acima", "acima", "dentro"]), "acima"), 0);
});

test("plano sugerido: o menor que cobre o tempo real", () => {
  assert.equal(planoSugerido(tabela, 800).plano.id, "p-pro");
  assert.equal(planoSugerido(tabela, 600).plano.id, "p-ess");
  const maior = planoSugerido(tabela, 1500);
  assert.equal(maior.plano.id, "p-top");
  assert.equal(maior.cobre, false);
  assert.equal(planoSugerido({ ...tabela, modalidade: "projeto" }, 100), null);
  assert.equal(planoSugerido(null, 100), null);
});

test("clientes acima, abaixo, em observação e sem previsto", () => {
  const r = revisarPlanos(dados(), review(), { alvo: "2026-07-01", hoje: HOJE });
  assert.deepEqual(r.janela, MESES);
  assert.deepEqual(r.acima.map((e) => e.nome), ["Alfa"]);
  assert.deepEqual(r.abaixo.map((e) => e.nome), ["Beta"]);
  assert.deepEqual(r.observar.map((e) => e.nome), ["Gama"]);
  assert.deepEqual(r.semPrevisto.map((e) => e.nome), ["Delta"]);

  const a = r.acima[0];
  assert.equal(a.seqAcima, 3);
  assert.equal(a.mediaReal, 800, "admin fora por padrão");
  assert.ok(Math.abs(a.mediaPct - 133.33) < 0.01);
  assert.deepEqual(a.meses.map((m) => m.situacao), ["dentro", "dentro", "dentro", "acima", "acima", "acima"]);
  assert.equal(a.sugestao.planoId, "p-pro");
  assert.equal(a.sugestao.mesmoPlano, false);
  const hora = calcularHora(custos);
  assert.equal(a.sugestao.preco, arredondar((900 / 60) * hora.horaVenda + 50, 10));
  assert.equal(a.precoPeloReal, arredondar((800 / 60) * hora.horaVenda, 10));
  assert.ok(a.margemPct !== null);

  const b = r.abaixo[0];
  assert.equal(b.seqAbaixo, 4);
  assert.equal(b.previstoManual, true);
  assert.equal(b.mediaReal, 400, "média da sequência inteira");
  assert.equal(b.sugestao.planoId, "p-ess");
});

test("tempo por serviço e interruptor das horas do admin", () => {
  const r = revisarPlanos(dados(), review(), { alvo: "2026-07-01", hoje: HOJE });
  const a = r.empresas.find((e) => e.id === "a");
  const linha = (id) => a.servicos.find((s) => s.id === id);
  assert.deepEqual(a.servicos.map((s) => s.id), ["s-pag", "s-conc", "sem-servico"]);
  assert.equal(linha("s-pag").previsto, 300);
  assert.deepEqual(linha("s-pag").meses, [300, 300, 300, 500, 500, 500]);
  assert.deepEqual(linha("s-conc").meses, [300, 300, 300, 300, 300, 300], "serviço da tarefa padrão");
  assert.equal(linha("sem-servico").previsto, null);

  const comAdmin = revisarPlanos(dados(), review(), { alvo: "2026-07-01", hoje: HOJE, opcoes: { horasAdmin: true } });
  const a2 = comAdmin.empresas.find((e) => e.id === "a");
  assert.equal(a2.meses.at(-1).real, 1300);
  assert.ok(a2.servicos.some((s) => s.id === "sem-tarefa"));

  const limites = revisarPlanos(dados(), review(), { alvo: "2026-07-01", hoje: HOJE, limites: { acimaPct: 140, meses: 2 } });
  assert.deepEqual(limites.acima.map((e) => e.nome), [], "Alfa a 133% fica dentro com limite de 140%");
  assert.deepEqual(limites.observar.map((e) => e.nome), ["Gama"], "Gama: 1 mês acima, de 2");
  assert.deepEqual(limites.abaixo.map((e) => e.nome), ["Beta"]);
});
