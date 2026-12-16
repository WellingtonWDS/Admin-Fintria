// Fintria Tempo (aplicativo da área de trabalho): cronômetro sem internet e sugestão de empresa.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ErroLocal,
  aplicarOffline,
  chaveEmpresa,
  descartarOciosoOffline,
  formatarTempo,
  pacoteSync,
  resumoSync,
  sugerirEmpresa,
  temPendencia,
  vazio,
} from "../../desktop/src/logica.js";

const MIN = 60000;
const T0 = Date.parse("2026-12-16T13:00:00Z");
let n = 0;
const novoId = () => `id-${++n}`;
const alfa = { company: "a", companyName: "Alfa" };
const beta = { company: "b", companyName: "Beta", routine: "banco", key: "2026-12-16", taskName: "Conciliar banco" };
const sessao = { id: "s1", companyId: "a", companyName: "Alfa", routineId: null, dueKey: null, taskName: null, pausedSince: null };

test("sem internet: iniciar, pausar, retomar, trocar e parar viram períodos", () => {
  let o = aplicarOffline(vazio(), null, "start", alfa, T0, novoId);
  assert.equal(o.local.inicio, T0);
  o = aplicarOffline(o, null, "pause", null, T0 + 10 * MIN, novoId);
  assert.equal(o.local.inicio, null);
  assert.throws(() => aplicarOffline(o, null, "pause", null, T0 + 11 * MIN, novoId), ErroLocal);
  o = aplicarOffline(o, null, "resume", null, T0 + 15 * MIN, novoId);
  o = aplicarOffline(o, null, "switch", beta, T0 + 20 * MIN, novoId);
  o = aplicarOffline(o, null, "stop", null, T0 + 50 * MIN, novoId);
  assert.equal(o.local, null);
  assert.deepEqual(
    o.fila.map((p) => [p.company, p.routine || null, (Date.parse(p.end) - Date.parse(p.start)) / MIN]),
    [["a", null, 10], ["a", null, 5], ["b", "banco", 30]],
  );
  assert.equal(o.fechar, null);
  assert.throws(() => aplicarOffline(o, null, "stop", null, T0, novoId), /Nenhum cronômetro/);
});

test("cronômetro aberto no servidor e parado sem internet: encerra no horário certo", () => {
  let o = aplicarOffline(vazio(), sessao, "switch", beta, T0, novoId);
  assert.deepEqual(o.fechar, { id: "s1", at: new Date(T0).toISOString() });
  assert.equal(o.local.company, "b");
  // A mesma sessão não é encerrada duas vezes.
  o = aplicarOffline(o, sessao, "stop", null, T0 + 5 * MIN, novoId);
  assert.equal(o.fechar.at, new Date(T0).toISOString());
  assert.equal(o.fila.length, 1);
  // Pausado no servidor: o encerramento é no início da pausa; retomar começa a contar aqui.
  const pausada = { ...sessao, pausedSince: new Date(T0 - 20 * MIN).toISOString() };
  const p = aplicarOffline(vazio(), pausada, "resume", null, T0, novoId);
  assert.equal(p.fechar.at, pausada.pausedSince);
  assert.equal(p.local.inicio, T0);
});

test("pacote de envio: período até agora e reabertura no servidor", () => {
  let o = aplicarOffline(vazio(), sessao, "pause", null, T0, novoId);
  assert.equal(o.local.inicio, null);
  let p = pacoteSync(o, T0 + MIN, novoId);
  assert.equal(p.items.length, 0);
  assert.equal(p.reabrir, null);
  assert.equal(p.parado.company, "a");
  assert.equal(p.close.id, "s1");
  o = aplicarOffline(o, sessao, "resume", null, T0 + 2 * MIN, novoId);
  p = pacoteSync(o, T0 + 12 * MIN, novoId);
  assert.equal(p.items.length, 1);
  assert.equal((Date.parse(p.items[0].end) - Date.parse(p.items[0].start)) / MIN, 10);
  assert.equal(p.reabrir.company, "a");
  assert.ok(temPendencia(o));
  assert.ok(!temPendencia(vazio()));
});

test("tempo sem uso descartado sem internet", () => {
  let o = aplicarOffline(vazio(), null, "start", alfa, T0, novoId);
  o = descartarOciosoOffline(o, null, T0 + 30 * MIN, T0 + 60 * MIN, false, novoId);
  assert.equal(o.fila.length, 1);
  assert.equal((Date.parse(o.fila[0].end) - Date.parse(o.fila[0].start)) / MIN, 30);
  assert.equal(o.local.inicio, T0 + 60 * MIN);
  const parado = descartarOciosoOffline(o, null, T0 + 70 * MIN, T0 + 90 * MIN, true, novoId);
  assert.equal(parado.local, null);
  // Cronômetro do servidor: encerra quando a pessoa parou de usar o computador.
  const s = descartarOciosoOffline(vazio(), sessao, T0 - 40 * MIN, T0, false, novoId);
  assert.equal(s.fechar.at, new Date(T0 - 40 * MIN).toISOString());
  assert.equal(s.local.inicio, T0);
});

test("resumo do envio", () => {
  assert.equal(resumoSync([{ status: "ok" }, { status: "ja_enviado" }]), "");
  assert.match(resumoSync([{ status: "parcial" }, { status: "sobreposto" }, { status: "sem_empresa" }]), /2 períodos coincidiam.*1 período não pôde/);
});

test("empresa sugerida pelo título da janela", () => {
  const empresas = [
    { id: "1", nome: "Padaria São João Ltda" },
    { id: "2", nome: "São João" },
    { id: "3", nome: "ABC ME" },
    { id: "4", nome: "Comércio Ômega EIRELI" },
  ];
  assert.equal(chaveEmpresa("Padaria São João Ltda"), "padaria sao joao");
  assert.equal(sugerirEmpresa("Conta Azul - PADARIA SAO JOAO LTDA - Lançamentos", empresas, null).id, "1");
  assert.equal(sugerirEmpresa("Planilha São João.xlsx - Excel", empresas, null).id, "2");
  assert.equal(sugerirEmpresa("ABC - Banco", empresas, null), null); // nome curto demais
  assert.equal(sugerirEmpresa("Extrato comercio omega", empresas, null).id, "4");
  assert.equal(sugerirEmpresa("Extrato comercio omega", empresas, "4"), null); // já é a atual
  assert.equal(sugerirEmpresa("Ômegaville", empresas, null), null);
});

test("formato do tempo", () => {
  assert.equal(formatarTempo(59), "0:59");
  assert.equal(formatarTempo(3600 + 61), "1:01:01");
  assert.equal(formatarTempo(-5), "0:00");
});
