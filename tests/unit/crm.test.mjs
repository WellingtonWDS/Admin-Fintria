import { test } from "node:test";
import assert from "node:assert/strict";
import { indicadoresCrm, validarAtividade, validarLead } from "../../assets/js/shared/crm.js";

const DONO = "11111111-2222-4333-8444-555555555555";

test("validarLead normaliza e aplica a origem padrão", () => {
  const l = validarLead({ name: " Padaria Exemplo ", phone: "(41) 99999-0000", revenue: "1500.456", ownerId: DONO.toUpperCase() }, { origemPadrao: "formulario" });
  assert.equal(l.name, "Padaria Exemplo");
  assert.equal(l.phone, "41999990000");
  assert.equal(l.source, "formulario");
  assert.equal(l.revenue, 1500.46);
  assert.equal(l.value, null);
  assert.equal(l.ownerId, DONO);
});

test("validarLead recusa dados inválidos", () => {
  assert.throws(() => validarLead({ name: "" }), /Informe empresa/);
  assert.throws(() => validarLead({ name: "X", document: "11111111111" }), /CPF inválido/);
  assert.throws(() => validarLead({ name: "X", phone: "9999" }), /Telefone/);
  assert.throws(() => validarLead({ name: "X", source: "tv" }), /Origem/);
  assert.throws(() => validarLead({ name: "X", value: -1 }), /Valor estimado/);
  assert.throws(() => validarLead({ name: "X", ownerId: "abc" }), /Responsável/);
});

test("validarAtividade exige responsável quando há data", () => {
  assert.deepEqual(validarAtividade({ kind: "ligacao", description: "Ligar", due: "2026-03-02T09:30", ownerId: DONO }),
    { kind: "ligacao", description: "Ligar", due: "2026-03-02T09:30", ownerId: DONO });
  assert.throws(() => validarAtividade({ kind: "ligacao", due: "2026-03-02T09:30" }), /responsável/);
  assert.throws(() => validarAtividade({ kind: "ligacao", due: "2026-03-02T24:00", ownerId: DONO }), /Data e hora/);
  assert.throws(() => validarAtividade({ kind: "ligacao" }), /Descreva/);
  assert.throws(() => validarAtividade({ kind: "fax", description: "x" }), /Tipo/);
});

test("indicadoresCrm conta funil, origem, tempo e negociação", () => {
  const leads = [
    { stage: "ganho", reached: ["novo", "proposta", "ganho"], source: "site", createdAt: "2026-03-01T12:00:00Z", closedAt: "2026-03-11T12:00:00Z", value: 900 },
    { stage: "perdido", reached: ["novo", "reuniao", "perdido"], source: "site", createdAt: "2026-03-02T12:00:00Z" },
    { stage: "negociacao", reached: ["novo", "negociacao"], source: "indicacao", createdAt: "2026-03-03T12:00:00Z", value: 1200,
      proposal: { status: "enviada", viewCount: 2 } },
    { stage: "proposta", source: "site", createdAt: "2025-12-01T12:00:00Z", value: 300, proposal: { status: "enviada", viewCount: 0 } },
  ];
  const r = indicadoresCrm(leads, "2026-03-01", "2026-03-31");
  assert.equal(r.total, 3);
  assert.equal(r.ganhos, 1);
  assert.equal(r.perdidos, 1);
  assert.deepEqual(r.porEtapa.map((e) => e.n), [3, 3, 3, 2, 2, 1]);
  assert.deepEqual(r.porOrigem.find((o) => o.origem === "site"), { origem: "site", total: 2, ganhos: 1, pct: 50 });
  assert.equal(r.tempoMedioDias, 10);
  // Negociação e propostas vistas olham a situação atual, fora do período.
  assert.equal(r.valorEmNegociacao, 1500);
  assert.equal(r.emNegociacao, 2);
  assert.equal(r.vistasSemResposta.length, 1);
});
