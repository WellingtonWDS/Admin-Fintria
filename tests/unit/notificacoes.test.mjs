import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { rotaDoAviso, textoDoAviso } from "../../assets/js/shared/notificacoes.js";

test("notificações: todo tipo de aviso tem título e rota", () => {
  // Tipos aceitos na fila (última versão da restrição, migração 038).
  const sql = readFileSync(new URL("../../database/migrations/038_ficha_handoff.sql", import.meta.url), "utf8");
  const tipos = sql.slice(sql.indexOf("ADD CONSTRAINT outbox_kind_check")).split(";")[0].match(/'[a-z_]+\.[a-z_]+'/g).map((t) => t.slice(1, -1));
  assert.equal(tipos.length, 14);
  for (const t of tipos) {
    assert.notEqual(textoDoAviso(t, {}).titulo, "Aviso do sistema", t);
    assert.match(rotaDoAviso(t, { companyId: "c1", proposalId: "p1", contractId: "k1", leadId: "l1" }), /^#\/m\//, t);
  }
  assert.equal(rotaDoAviso("comunicacao.recebida", { companyId: "c1" }), "#/m/tarefas/empresa/c1/comunicacoes");
  assert.equal(rotaDoAviso("comunicacao.recebida", {}), "#/m/tarefas/comunicacoes");
  assert.deepEqual(textoDoAviso("tarefa.atribuida", { task: "Conciliação", company: "Padaria", by: "Ana", date: "2026-12-21" }), {
    titulo: "Nova tarefa: Conciliação (Padaria)",
    texto: "Passada para você por Ana. Data: 21/12/2026.",
  });
});
