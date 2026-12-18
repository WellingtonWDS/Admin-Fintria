import { test } from "node:test";
import assert from "node:assert/strict";
import { marcarPedidos, nomeMes, proximoLembrete, resumoMensal, textoWhatsapp } from "../../assets/js/shared/relatorio-cliente.js";
import { relatorioTarefas } from "../../assets/js/shared/relatorios.js";
import { criarCalendario } from "../../assets/js/shared/tarefas.js";

const item = (chave, situacao, feitaEm = null) => ({ empresaId: "e1", empresa: "Padaria", rotinaId: "conciliar", chave, data: chave, nome: "Conciliar banco", situacao, feitaEm, responsavel: null });
// Instantes em Brasília (UTC-3).
const br = (dia, hora = "10:00") => new Date(`${dia}T${hora}:00-03:00`).toISOString();
const pedido = (k, requestedAt, closedAt = null, closedHow = closedAt ? "email" : null) => ({ c: "e1", r: "conciliar", k, item: "Extrato", requestedAt, closedAt, closedHow, reminders: 1 });

test("atraso do cliente: pedido até o dia previsto e documento depois dele", () => {
  const itens = marcarPedidos(
    [
      item("2026-11-10", "atrasada"), // pedido antes, ainda aberto → cliente
      item("2026-11-11", "feita", br("2026-11-13")), // pedido antes, chegou depois do dia → cliente
      item("2026-11-12", "feita", br("2026-11-14")), // documento chegou no prazo, atraso é da Fintria
      item("2026-11-13", "atrasada"), // pedido feito só depois do dia → Fintria
      item("2026-11-16", "feita", br("2026-11-16")), // no prazo
      item("2026-11-17", "atrasada"), // pedido cancelado não conta
      item("2026-11-18", "feita", br("2026-11-20")), // anexo chegou no dia, equipe confirmou depois → Fintria
      item("2026-11-19", "atrasada"), // anexo chegou e ainda não foi conferido → cliente, mas avisa
    ],
    [
      pedido("2026-11-10", br("2026-11-09")),
      pedido("2026-11-11", br("2026-11-11", "08:00"), br("2026-11-12")),
      pedido("2026-11-12", br("2026-11-10"), br("2026-11-12", "23:30")),
      pedido("2026-11-13", br("2026-11-14")),
      pedido("2026-11-17", br("2026-11-16"), br("2026-11-16"), "cancelado"),
      { ...pedido("2026-11-18", br("2026-11-17"), br("2026-11-20")), attachmentAt: br("2026-11-18") },
      { ...pedido("2026-11-19", br("2026-11-17")), attachmentAt: br("2026-11-19") },
    ],
  );
  assert.deepEqual(itens.map((i) => i.atrasoCliente), [true, true, false, false, false, false, false, true]);
  assert.deepEqual(itens.map((i) => i.aguardandoCliente), [true, false, false, true, false, false, false, true]);
  assert.deepEqual(itens.map((i) => i.anexoChegou), [false, false, false, false, false, false, false, true]);
  const t = relatorioTarefas(itens, [], new Map()).total;
  assert.equal(t.atrasoCliente, 3);
  assert.equal(t.noPrazo, 1);
  assert.equal(Math.round(t.pctNoPrazo), 13); // 1 de 8
  assert.equal(Math.round(t.pctNoPrazoFintria), 20); // 1 de 5
});

test("resumo do mês e pendências", () => {
  const itens = marcarPedidos([item("2026-11-10", "feita", br("2026-11-10")), item("2026-11-11", "feita", br("2026-11-12")), item("2026-11-30", "hoje")], []);
  const pedidos = [
    pedido("2026-11-10", br("2026-11-05"), br("2026-11-06")), // recebido no mês
    pedido("2026-10-10", br("2026-10-05"), br("2026-10-06")), // de outro mês: fora
    pedido("2026-11-20", br("2026-11-20")), // aberto
    pedido("2026-11-21", br("2026-11-21"), br("2026-11-22"), "cancelado"),
  ];
  const r = resumoMensal(itens, pedidos, "2026-11");
  assert.deepEqual([r.total, r.feitas, r.noPrazo, r.abertas], [3, 2, 1, 1]);
  assert.deepEqual(r.tarefas, [{ nome: "Conciliar banco", total: 3, feitas: 2, noPrazo: 1 }]);
  assert.deepEqual(r.pendencias.map((p) => [p.pedidoEm, p.recebidoEm]), [["2026-11-05", "2026-11-06"], ["2026-11-20", null]]);
  assert.equal(nomeMes("2026-03"), "março de 2026");
});

test("próximo lembrete pula fim de semana e feriado", () => {
  const cal = criarCalendario({});
  assert.equal(proximoLembrete(cal, "2026-12-17"), "2026-12-21"); // qui → seg (2 dias úteis)
  assert.equal(proximoLembrete(cal, "2026-12-23"), "2026-12-28"); // 25/12 é feriado
});

test("texto para WhatsApp: pedido e lembrete", () => {
  const base = { contato: "Marta Souza", empresa: "Padaria", item: "Extrato de novembro", mensagem: "Pode ser PDF.", endereco: "docs+padaria@fintria.com.br", remetente: "Ana" };
  const t = textoWhatsapp(base);
  assert.match(t, /^Olá, Marta! Tudo bem\?/);
  assert.match(t, /precisamos do seguinte documento/);
  assert.match(t, /\*Extrato de novembro\*/);
  assert.match(t, /Pode ser PDF\./);
  assert.match(t, /docs\+padaria@fintria\.com\.br/);
  assert.match(t, /Ana — Fintria$/);
  const l = textoWhatsapp({ ...base, contato: "", lembrete: 2, pedidoEm: "2026-11-05T13:00:00Z", remetente: "" });
  assert.match(l, /^Olá! Tudo bem\?/);
  assert.match(l, /lembrar do documento que pedimos em 05\/11\/2026/);
  assert.match(l, /Equipe Fintria$/);
});
