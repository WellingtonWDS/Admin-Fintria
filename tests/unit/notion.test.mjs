import { test } from "node:test";
import assert from "node:assert/strict";
import { linkDoNotion, resultadosDaBusca } from "../../server/notion-api.js";
import { procedimentoDaRotina, validarConfig, validarRotinas } from "../../assets/js/shared/tarefas.js";

const pagina = (titulo, parent, extra = {}) => ({
  object: "page",
  url: "https://www.notion.so/Pagina-abc",
  last_edited_time: "2026-10-23T13:16:25.000Z",
  parent,
  properties: { title: { type: "title", title: [{ plain_text: titulo }] } },
  ...extra,
});

test("busca no Notion: só páginas de conteúdo, com título e link do Notion", () => {
  const r = resultadosDaBusca({
    results: [
      pagina("Emissão de Pró-Labore", { type: "page_id", page_id: "x" }),
      pagina("Linha de banco antigo", { type: "database_id", database_id: "y" }),
      pagina("Arquivada", { type: "page_id" }, { archived: true }),
      pagina("", { type: "page_id" }),
      pagina("Link estranho", { type: "page_id" }, { url: "javascript:alert(1)" }),
    ],
  });
  assert.deepEqual(r, [{ title: "Emissão de Pró-Labore", url: "https://www.notion.so/Pagina-abc", editedAt: "2026-10-23T13:16:25.000Z" }]);
  assert.equal(resultadosDaBusca(null).length, 0);
  assert.equal(linkDoNotion("https://app.notion.com/p/123"), "https://app.notion.com/p/123");
  assert.equal(linkDoNotion("https://notion.so.exemplo.com/x"), null);
});

test("procedimento: na tarefa padrão, na rotina (herda) e no checklist padrão", () => {
  const cfg = validarConfig({
    modelos: [{ id: "pro-labore", nome: "Pró-labore", repeticao: { tipo: "mensal", regraDia: "util", dia: 5 }, procedimento: " https://www.notion.so/Pro-Labore " }],
    checklist: [{ id: "acesso-banco", nome: "Acesso ao banco", procedimento: "https://www.notion.so/Acesso" }],
  });
  assert.equal(cfg.modelos[0].procedimento, "https://www.notion.so/Pro-Labore");
  assert.equal(cfg.checklist[0].procedimento, "https://www.notion.so/Acesso");
  assert.throws(() => validarConfig({ modelos: [{ id: "a", nome: "A", repeticao: { tipo: "mensal", regraDia: "util", dia: 5 }, procedimento: "notion.so" }] }), /procedimento/);
  const { rotinas } = validarRotinas({ rotinas: [
    { id: "r1", nome: "Pró-labore", modelo: "pro-labore", inicio: "2026-01-01", repeticao: { tipo: "unica" } },
    { id: "r2", nome: "Própria", modelo: "pro-labore", inicio: "2026-01-01", repeticao: { tipo: "unica" }, procedimento: "https://www.notion.so/Outro" },
  ] });
  assert.equal(procedimentoDaRotina(rotinas[0], cfg.modelos), "https://www.notion.so/Pro-Labore");
  assert.equal(procedimentoDaRotina(rotinas[1], cfg.modelos), "https://www.notion.so/Outro");
  assert.equal(procedimentoDaRotina({ procedimento: "" }, []), "");
});
