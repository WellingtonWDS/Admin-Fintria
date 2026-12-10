// Tempo: durações, períodos, lançamentos e agregações.
import { test } from "node:test";
import assert from "node:assert/strict";
import { formatarDuracao, partesBrasil, periodo, resumirTempo, validarLancamento, validarPeriodo } from "../../assets/js/shared/tempo.js";

test("durações e fuso de Brasília", () => {
  assert.equal(formatarDuracao(3725), "1:02");
  assert.equal(formatarDuracao(3725, true), "1:02:05");
  assert.equal(formatarDuracao(-5), "0:00");
  assert.deepEqual(partesBrasil("2026-04-09T02:30:00Z"), { data: "2026-04-08", hora: "23:30" });
});

test("períodos", () => {
  assert.deepEqual(periodo("mes", "2026-02-10"), { de: "2026-02-01", ate: "2026-02-28" });
  assert.deepEqual(periodo("mesPassado", "2026-01-15"), { de: "2025-12-01", ate: "2025-12-31" });
  assert.deepEqual(periodo("semana", "2026-04-09"), { de: "2026-04-06", ate: "2026-04-12" });
  assert.deepEqual(periodo("90dias", "2026-04-09").de, "2026-01-10");
  assert.throws(() => validarPeriodo("2026-02-01", "2026-01-01"), /anterior/);
  assert.throws(() => validarPeriodo("2024-01-01", "2026-01-01"), /um ano/);
});

test("lançamento: horários, virada de dia e pausas", () => {
  assert.deepEqual(validarLancamento({ data: "2026-04-08", inicio: "08:00", fim: "12:00", pausas: "30" }), {
    inicio: "2026-04-08T08:00:00",
    fim: "2026-04-08T12:00:00",
    pausas: 30,
    observacao: "",
    minutos: 210,
  });
  const noite = validarLancamento({ data: "2026-04-08", inicio: "22:00", fim: "01:30" });
  assert.deepEqual([noite.fim, noite.minutos], ["2026-04-09T01:30:00", 210]);
  assert.throws(() => validarLancamento({ data: "2026-04-08", inicio: "8:00", fim: "12:00" }), /início/);
  assert.throws(() => validarLancamento({ data: "2026-04-08", inicio: "08:00", fim: "08:00" }), /diferente/);
  assert.throws(() => validarLancamento({ data: "2026-04-08", inicio: "08:00", fim: "09:00", pausas: 60 }), /pausas/i);
  assert.throws(() => validarLancamento({ data: "2026-04-08", inicio: "08:00", fim: "09:00", pausas: 1.5 }), /inteiro/);
});

test("resumo por empresa, pessoa e pausas", () => {
  const e = (id, user, comp, start, seconds) => ({ id, userId: user, userName: user.toUpperCase(), companyId: comp, companyName: `Emp ${comp}`, startedAt: start, seconds });
  const r = resumirTempo(
    [e("1", "a", "x", "2026-04-08T12:00:00Z", 3600), e("2", "a", "y", "2026-04-09T12:00:00Z", 1800), e("3", "b", "x", "2026-04-09T13:00:00Z", 7200)],
    [{ s: "1", a: "2026-04-08T12:10:00Z", b: "2026-04-08T12:25:00Z" }],
  );
  assert.equal(r.total, 12600);
  assert.deepEqual(r.empresas.map((x) => [x.id, x.segundos, x.pessoas]), [["x", 10800, ["A", "B"]], ["y", 1800, ["A"]]]);
  const a = r.pessoas.find((p) => p.id === "a");
  assert.deepEqual([a.dias, a.empresas, a.mediaDia, a.pausas, a.segundosPausa], [2, 2, 2700, 1, 900]);
  assert.deepEqual(r.dias.map((d) => d.data), ["2026-04-08", "2026-04-09"]);
});
