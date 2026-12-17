// Botão "Exportar" comum: planilha CSV, Excel (XLSX) e impressão / PDF.
// abas() devolve [{ nome, linhas }] na hora do clique (a primeira aba vai para o CSV).
import { baixarArquivo, h, icon } from "../dom.js";
import { csvTabela, gerarXlsx } from "../shared/planilha.js";
import { imprimir as imprimirPagina } from "./documentos.js";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export function botaoExportar({ arquivo, abas, imprimir = true }) {
  const menu = h("details", { class: "menu export-menu no-print" });
  const item = (texto, dica, acao) =>
    h(
      "button",
      {
        class: "menu-item",
        type: "button",
        onclick: () => {
          menu.open = false;
          acao();
        },
      },
      h("strong", {}, texto),
      h("span", {}, dica),
    );
  menu.append(
    h("summary", { class: "btn btn-sm" }, icon("download"), "Exportar"),
    h(
      "div",
      { class: "menu-body" },
      item("Excel (.xlsx)", "Todas as tabelas, uma por aba", () => baixarArquivo(`${arquivo}.xlsx`, gerarXlsx(abas()), XLSX)),
      item("Planilha CSV", "A tabela principal, separada por ponto e vírgula", () => baixarArquivo(`${arquivo}.csv`, csvTabela(abas()[0].linhas), "text/csv;charset=utf-8")),
      imprimir ? item("Imprimir ou salvar em PDF", "Use “Salvar como PDF” na janela de impressão", () => imprimirPagina(arquivo)) : null,
    ),
  );
  if (!ouvindo) {
    ouvindo = true;
    // Fecha os menus abertos ao clicar fora deles.
    document.addEventListener("click", (e) => {
      for (const m of document.querySelectorAll("details.export-menu[open]")) if (!m.contains(e.target)) m.open = false;
    });
  }
  return menu;
}
let ouvindo = false;
