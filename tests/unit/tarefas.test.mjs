// Motor de tarefas: feriados, dias úteis, recorrência e lista do dia.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  configVazia,
  criarCalendario,
  feriadosDoAno,
  hojeBrasil,
  montarTarefas,
  ocorrencias,
  pascoa,
  validarConfig,
  validarItemChecklist,
  validarRotinas,
} from "../../assets/js/shared/tarefas.js";

const cal = criarCalendario(configVazia());
const datas = (r, de, ate, c = cal) => ocorrencias(r, de, ate, c).map((o) => (o.chave === o.data ? o.data : `${o.chave}>${o.data}`));
const rot = (repeticao, inicio = "2026-01-01", extra = {}) => ({ id: "x", nome: "X", inicio, fim: null, repeticao, ativa: true, prioridade: "media", ...extra });

test("feriados: Páscoa, móveis e cadastrados", () => {
  assert.equal(pascoa(2026), "2026-04-05");
  assert.equal(pascoa(2027), "2027-03-28");
  const f2026 = new Map(feriadosDoAno(2026, configVazia()).map((f) => [f.data, f.nome]));
  assert.equal(f2026.get("2026-04-03"), "Sexta-feira Santa");
  assert.equal(f2026.get("2026-02-16"), "Carnaval (segunda-feira)");
  assert.equal(f2026.get("2026-02-17"), "Carnaval (terça-feira)");
  assert.equal(f2026.get("2026-06-04"), "Corpus Christi");
  assert.equal(f2026.get("2026-11-20"), "Dia Nacional de Zumbi e da Consciência Negra");
  assert.equal(f2026.has("2026-02-18"), false);
  const c = { ...configVazia(), carnaval: false, quartaCinzas: true, feriados: [
    { data: "2020-01-25", nome: "Aniversário de SP", anual: true, tipo: "feriado" },
    { data: "2026-06-04", nome: "Expediente normal", anual: false, tipo: "util" },
  ] };
  const f = new Map(feriadosDoAno(2026, c).map((x) => [x.data, x.nome]));
  assert.equal(f.has("2026-02-16"), false);
  assert.equal(f.get("2026-02-18"), "Quarta-feira de Cinzas");
  assert.equal(f.get("2026-01-25"), "Aniversário de SP");
  assert.equal(f.has("2026-06-04"), false);
  const k = criarCalendario(c);
  assert.equal(k.util("2026-06-04"), true);
  assert.equal(k.util("2026-01-25"), false); // domingo de qualquer forma
  assert.equal(cal.util("2026-06-04"), false);
  assert.equal(cal.proximoUtil("2026-04-03", 1), "2026-04-06");
  assert.equal(cal.proximoUtil("2026-04-03", -1), "2026-04-02");
});

test("recorrência: diária, semanal, quinzenal", () => {
  assert.deepEqual(datas(rot({ tipo: "diaria", diasUteis: true }), "2026-04-01", "2026-04-07"), ["2026-04-01", "2026-04-02", "2026-04-06", "2026-04-07"]);
  assert.equal(datas(rot({ tipo: "diaria", diasUteis: false }), "2026-04-01", "2026-04-07").length, 7);
  // Toda segunda e quarta; 06/04 normal; Tiradentes 21/04 (terça) não afeta.
  assert.deepEqual(datas(rot({ tipo: "semanal", diasSemana: [1, 3], ajuste: "postergar" }), "2026-04-06", "2026-04-15"), ["2026-04-06", "2026-04-08", "2026-04-13", "2026-04-15"]);
  // Sexta-feira Santa: postergar para segunda, antecipar para quinta, manter.
  const sexta = (ajuste) => datas(rot({ tipo: "semanal", diasSemana: [5], ajuste }), "2026-03-30", "2026-04-06");
  assert.deepEqual(sexta("postergar"), ["2026-04-03>2026-04-06"]);
  assert.deepEqual(sexta("antecipar"), ["2026-04-03>2026-04-02"]);
  assert.deepEqual(sexta("manter"), ["2026-04-03"]);
  // Quinzenal: semanas contadas a partir da segunda-feira da semana do início.
  assert.deepEqual(datas(rot({ tipo: "quinzenal", diasSemana: [2], ajuste: "postergar" }, "2026-03-04"), "2026-03-01", "2026-04-01"), ["2026-03-17", "2026-03-31"]);
  // Início e fim respeitados.
  assert.deepEqual(datas(rot({ tipo: "diaria", diasUteis: true }, "2026-04-02", { fim: "2026-04-06" }), "2026-04-01", "2026-04-10"), ["2026-04-02", "2026-04-06"]);
});

test("recorrência: mensal, dia útil, último dia útil, trimestral", () => {
  const mensal = (rec, inicio = "2026-01-01") => datas(rot({ tipo: "mensal", ...rec }, inicio), "2026-01-01", "2026-06-30");
  // Dia 5: abril/2026 cai num domingo → 06/04.
  assert.deepEqual(mensal({ regraDia: "fixo", dia: 5, ajuste: "postergar" }), ["2026-01-05", "2026-02-05", "2026-03-05", "2026-04-05>2026-04-06", "2026-05-05", "2026-06-05"]);
  // Dia 31 vira o último dia em meses curtos.
  assert.deepEqual(mensal({ regraDia: "fixo", dia: 31, ajuste: "manter" }).slice(0, 2), ["2026-01-31", "2026-02-28"]);
  // 5º dia útil: janeiro (1º é feriado) → 08/01; fevereiro (carnaval 16 e 17) → 06/02.
  assert.deepEqual(mensal({ regraDia: "util", dia: 5 }).slice(0, 2), ["2026-01-08", "2026-02-06"]);
  // Último dia útil: maio/2026 termina num domingo → 29/05.
  assert.equal(mensal({ regraDia: "ultimoUtil" })[4], "2026-05-29");
  assert.equal(mensal({ regraDia: "ultimo" })[1], "2026-02-28");
  // Trimestral a partir de fevereiro: fev e mai.
  assert.deepEqual(datas(rot({ tipo: "trimestral", regraDia: "fixo", dia: 10, ajuste: "manter" }, "2026-02-01"), "2026-01-01", "2026-06-30"), ["2026-02-10", "2026-05-10"]);
  // Anual.
  assert.deepEqual(datas(rot({ tipo: "anual", regraDia: "fixo", dia: 20, ajuste: "postergar" }, "2026-03-01"), "2026-01-01", "2027-12-31"), ["2026-03-20", "2027-03-20>2027-03-22"]);
  // Avulsa.
  assert.deepEqual(datas(rot({ tipo: "unica" }, "2026-03-10"), "2026-03-01", "2026-03-31"), ["2026-03-10"]);
});

test("lista do dia: atrasadas, feitas, movidas e diárias que não atrasam", () => {
  const empresas = [{ id: "e1", name: "Alfa", members: [{ userId: "u-lider", lead: true }] }];
  const rotinas = [
    rot({ tipo: "diaria", diasUteis: true }, "2026-04-01", { id: "d", nome: "Diária" }),
    rot({ tipo: "mensal", regraDia: "fixo", dia: 1, ajuste: "postergar" }, "2026-04-01", { id: "m", nome: "Mensal", prioridade: "alta", responsavel: "u-outro" }),
    rot({ tipo: "unica" }, "2026-04-20", { id: "a", nome: "Avulsa" }),
  ];
  const registros = new Map([
    ["e1|d|2026-04-07", { doneAt: "2026-04-07T12:00:00Z", doneByName: "Ana" }],
    ["e1|a|2026-04-20", { movedTo: "2026-04-08" }],
  ]);
  const base = { empresas, rotinasPorEmpresa: new Map([["e1", rotinas]]), registros, cal, de: "2026-04-08", ate: "2026-04-08", hoje: "2026-04-08", comAtrasadas: true };
  const itens = montarTarefas({ ...base, config: configVazia() });
  const resumo = itens.map((i) => `${i.rotinaId}:${i.chave}:${i.situacao}`);
  assert.deepEqual(resumo, ["m:2026-04-01:atrasada", "d:2026-04-01:atrasada", "d:2026-04-02:atrasada", "d:2026-04-06:atrasada", "a:2026-04-20:hoje", "d:2026-04-08:hoje"]);
  assert.equal(itens.find((i) => i.rotinaId === "m").responsavel, "u-outro");
  assert.equal(itens.find((i) => i.rotinaId === "a").responsavel, "u-lider");
  assert.equal(itens.find((i) => i.rotinaId === "a").movida, true);
  assert.equal(itens.filter((i) => i.situacao === "atrasada").length, 4);
  assert.equal(itens.some((i) => i.situacao === "feita"), false); // 07/04 feita fica fora do dia 08
  const sem = montarTarefas({ ...base, config: { ...configVazia(), diariasNaoAtrasam: true } });
  assert.deepEqual(sem.filter((i) => i.situacao === "atrasada").map((i) => i.rotinaId), ["m"]);
  // No dia 07 a diária aparece como feita, com quem fez.
  const dia7 = montarTarefas({ ...base, de: "2026-04-07", ate: "2026-04-07", comAtrasadas: false, config: configVazia() });
  const feita = dia7.find((i) => i.rotinaId === "d");
  assert.deepEqual([feita.situacao, feita.feitaPor], ["feita", "Ana"]);
  // Setor da rotina, ou o da tarefa padrão de onde ela veio; sem nenhum, vale para todos (nulo).
  const S = "11111111-1111-4111-8111-111111111111";
  const comSetor = montarTarefas({
    ...base,
    rotinasPorEmpresa: new Map([["e1", [{ ...rotinas[1], setor: S }, { ...rotinas[0], modelo: "t1" }, rotinas[2]]]]),
    config: { ...configVazia(), modelos: [{ id: "t1", setor: S }] },
  });
  assert.deepEqual([...new Set(comSetor.map((i) => `${i.rotinaId}:${i.setor}`))].sort(), [`a:null`, `d:${S}`, `m:${S}`]);
});

test("validações de rotinas, configuração e checklist", () => {
  const ok = validarRotinas({ rotinas: [{ id: "abc", nome: " Conciliar ", inicio: "2026-01-01", repeticao: { tipo: "semanal", diasSemana: [3, 1, 1] }, subitens: ["Banco A"] }] });
  assert.deepEqual(ok.rotinas[0].repeticao, { tipo: "semanal", diasSemana: [1, 3], ajuste: "postergar" });
  assert.equal(ok.rotinas[0].nome, "Conciliar");
  assert.equal(ok.rotinas[0].ativa, true);
  assert.throws(() => validarRotinas({ rotinas: [{ id: "A B", nome: "x", inicio: "2026-01-01", repeticao: { tipo: "diaria" } }] }), /identificador/);
  assert.throws(() => validarRotinas({ rotinas: [{ id: "a", nome: "x", inicio: "2026-02-30", repeticao: { tipo: "diaria" } }] }), /início/);
  assert.throws(() => validarRotinas({ rotinas: [{ id: "a", nome: "x", inicio: "2026-01-01", repeticao: { tipo: "mensal", regraDia: "util", dia: 30 } }] }), /1 a 22/);
  assert.throws(() => validarRotinas({ rotinas: [{ id: "a", nome: "x", inicio: "2026-01-01", repeticao: { tipo: "semanal", diasSemana: [] } }] }), /dia da semana/);
  assert.throws(() => validarRotinas({ rotinas: [{ id: "a", nome: "x", inicio: "2026-03-01", fim: "2026-02-01", repeticao: { tipo: "diaria" } }] }), /anterior/);
  const cfg = validarConfig({ diasAtraso: 30, feriados: [{ data: "2026-01-25", nome: "SP", anual: true }], checklist: [{ id: "c1", nome: "Item", prazoDias: "5" }] });
  assert.deepEqual([cfg.diasAtraso, cfg.carnaval, cfg.feriados[0].tipo, cfg.checklist[0].prazoDias], [30, true, "feriado", 5]);
  assert.throws(() => validarConfig({ diasAtraso: 0 }), /1 a 365/);
  assert.throws(() => validarItemChecklist({ nome: "x", link: "javascript:alert(1)" }), /https/);
  assert.equal(validarItemChecklist({ nome: "x", link: "https://drive.google.com/a" }).link, "https://drive.google.com/a");
});

test("hoje no fuso de Brasília", () => {
  assert.equal(hojeBrasil(new Date("2026-04-09T02:30:00Z")), "2026-04-08");
  assert.equal(hojeBrasil(new Date("2026-04-09T03:30:00Z")), "2026-04-09");
});
