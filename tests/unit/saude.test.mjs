import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { MIGRACOES } from "../../server/migracoes.js";
import { migracoesFaltando, situacaoFluxos } from "../../assets/js/shared/saude.js";

test("saúde: toda migração do repositório está na lista do servidor", () => {
  const arquivos = readdirSync(new URL("../../database/migrations/", import.meta.url)).filter((f) => f.endsWith(".sql")).map((f) => f.replace(/\.sql$/, "")).sort();
  assert.deepEqual(MIGRACOES, arquivos, "acrescente a migração nova em server/migracoes.js");
  assert.deepEqual(migracoesFaltando(["001", "002", "003"], ["001", "003"]), ["002"]);
});

const atrasados = (hb, quando) => situacaoFluxos(hb, quando).filter((f) => f.atrasado).map((f) => f.acao);

test("saúde: fluxo atrasado só no horário em que deveria rodar", () => {
  // Segunda-feira, 10h em Brasília (13h UTC).
  const seg10 = "2026-12-28T13:00:00Z";
  const emDia = { flush: "2026-12-28T12:50:00Z", reminders: "2026-12-28T12:45:00Z", digest: "2026-12-28T10:30:00Z", driveJobs: "2026-12-28T12:00:00Z" };
  assert.deepEqual(atrasados(emDia, seg10), []);
  assert.deepEqual(atrasados({}, seg10), ["flush", "reminders", "digest", "driveJobs"]);
  // Resumo de sexta não vale para segunda depois das 8h.
  assert.deepEqual(atrasados({ ...emDia, digest: "2026-12-25T10:30:00Z" }, seg10), ["digest"]);
  // Segunda, 7h50: o fim de semana sem lembretes, resumo e pasta não é atraso.
  assert.deepEqual(atrasados({ flush: "2026-12-28T10:45:00Z", reminders: "2026-12-26T00:45:00Z", digest: "2026-12-25T10:30:00Z", driveJobs: "2026-12-25T21:00:00Z" }, "2026-12-28T10:50:00Z"), []);
  // Domingo: só o reenvio de avisos conta.
  assert.deepEqual(atrasados({}, "2026-12-27T15:00:00Z"), ["flush"]);
  // Fluxos que dependem de e-mail ou formulário nunca aparecem como atrasados.
  assert.equal(situacaoFluxos({}, seg10).find((f) => f.acao === "lead").atrasado, false);
});

test("alertas do sistema: só fluxo que já rodou e fila travada", async () => {
  const { alertasDoSistema } = await import("../../assets/js/shared/saude.js");
  const agora = new Date("2026-12-29T15:00:00Z"); // terça, 12h em Brasília
  const velho = new Date(agora - 3 * 3600_000).toISOString();
  assert.deepEqual(alertasDoSistema({ heartbeats: {}, outbox: { stuck: 0 } }, agora), []);
  const a = alertasDoSistema({ heartbeats: { flush: velho, reminders: velho, communication: velho }, outbox: { stuck: 2 } }, agora);
  assert.deepEqual(a.map((x) => x.key), ["fluxo:flush", "fluxo:reminders", "fila:avisos"]);
  assert.ok(a.every((x) => /^[a-z]+:[A-Za-z]{1,40}$/.test(x.key)), "chave aceita pelo banco");
});
