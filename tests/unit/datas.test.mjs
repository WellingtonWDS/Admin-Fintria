// Atalhos de data: um dia (campo de data) e um intervalo (filtro de período).
import { test } from "node:test";
import assert from "node:assert/strict";
import { ATALHOS_DATA, atalhoDoPeriodo, atalhosPara, dataDoAtalho, periodoDoAtalho, somarMeses } from "../../assets/js/shared/datas.js";

const HOJE = "2026-03-31";

test("ordem e rótulos pedidos", () => {
  assert.deepEqual(ATALHOS_DATA.map(([, r]) => r), ["Último ano", "Mês passado", "7 dias atrás", "Este mês", "Ontem", "Hoje", "Amanhã", "Daqui 7 dias", "Mês que vem", "Próximo ano"]);
  assert.deepEqual(atalhosPara("passado").map(([k]) => k), ["ano_passado", "mes_passado", "sete_atras", "este_mes", "ontem", "hoje"]);
  assert.deepEqual(atalhosPara("futuro").map(([k]) => k), ["este_mes", "hoje", "amanha", "sete_frente", "mes_que_vem", "proximo_ano"]);
  assert.equal(atalhosPara().length, 10);
});

test("somar meses respeita o fim do mês", () => {
  assert.equal(somarMeses("2026-03-31", -1), "2026-02-28");
  assert.equal(somarMeses("2028-03-31", -1), "2028-02-29");
  assert.equal(somarMeses("2026-12-15", 1), "2027-01-15");
  assert.equal(somarMeses("2026-01-31", 1), "2026-02-28");
});

test("campo de uma data", () => {
  const r = Object.fromEntries(ATALHOS_DATA.map(([k]) => [k, dataDoAtalho(k, HOJE)]));
  assert.deepEqual(r, {
    ano_passado: "2025-03-31",
    mes_passado: "2026-02-01",
    sete_atras: "2026-03-24",
    este_mes: "2026-03-01",
    ontem: "2026-03-30",
    hoje: "2026-03-31",
    amanha: "2026-04-01",
    sete_frente: "2026-04-07",
    mes_que_vem: "2026-04-01",
    proximo_ano: "2027-03-31",
  });
  // Campos de fim: último dia do mês.
  assert.deepEqual(["mes_passado", "este_mes", "mes_que_vem"].map((k) => dataDoAtalho(k, HOJE, "fim")), ["2026-02-28", "2026-03-31", "2026-04-30"]);
  assert.equal(dataDoAtalho("hoje", HOJE, "fim"), HOJE);
});

test("filtro de período", () => {
  const r = Object.fromEntries(ATALHOS_DATA.map(([k]) => [k, Object.values(periodoDoAtalho(k, HOJE)).join("..")]));
  assert.deepEqual(r, {
    ano_passado: "2025-03-31..2026-03-31",
    mes_passado: "2026-02-01..2026-02-28",
    sete_atras: "2026-03-24..2026-03-31",
    este_mes: "2026-03-01..2026-03-31",
    ontem: "2026-03-30..2026-03-30",
    hoje: "2026-03-31..2026-03-31",
    amanha: "2026-04-01..2026-04-01",
    sete_frente: "2026-03-31..2026-04-07",
    mes_que_vem: "2026-04-01..2026-04-30",
    proximo_ano: "2026-03-01..2027-03-31",
  });
  assert.equal(periodoDoAtalho("mes_passado", "2026-01-10").de, "2025-12-01");
  assert.equal(atalhoDoPeriodo("2026-03-01", "2026-03-31", HOJE), "este_mes");
  assert.equal(atalhoDoPeriodo("2026-03-02", "2026-03-31", HOJE), null);
  assert.throws(() => dataDoAtalho("x", HOJE));
});
