// Importação de empresas por planilha (CSV salvo pelo Excel ou Google Planilhas).
import { api } from "../../api.js";
import { baixarArquivo, colocar, escolherArquivo, h, icon, openDialog } from "../../dom.js";
import {
  COLUNAS_IMPORTACAO,
  PRIORIDADES,
  REGIMES,
  SITUACOES,
  formatarDocumento,
  gerarCsv,
  interpretarImportacao,
  lerCsv,
  rotuloDe,
} from "../../shared/empresas.js";
import { formatarMoeda } from "../../shared/precificacao.js";

function baixarModelo() {
  const exemplo = {
    documento: "11.222.333/0001-81",
    razao_social: "Associação Exemplo",
    nome_fantasia: "Exemplo",
    situacao: "Ativa",
    prioridade: "Média",
    regime: "Imunes ou isentas",
    mensalidade: "1.290,00",
    cliente_desde: "01/03/2026",
    fim_contrato: "28/02/2027",
    segmento: "Terceiro setor",
    cep: "01310-100",
    cidade: "São Paulo",
    uf: "SP",
    contato_nome: "Maria Silva",
    contato_email: "maria@exemplo.org",
    contato_telefone: "(11) 98888-7777",
    observacoes: "",
  };
  baixarArquivo(
    "modelo-importacao-empresas.csv",
    gerarCsv([COLUNAS_IMPORTACAO.map(([, t]) => t), COLUNAS_IMPORTACAO.map(([k]) => exemplo[k])]),
    "text/csv;charset=utf-8",
  );
}

export function abrirImportacao() {
  return openDialog((close) => {
    let validas = [];
    const area = h("div", { class: "stack-sm" });
    const enviar = h("button", { class: "btn btn-primary", type: "button", disabled: true }, "Importar");
    const erro = h("div", { class: "alert alert-error", role: "alert", hidden: true });

    async function escolher() {
      erro.hidden = true;
      try {
        const texto = await escolherArquivo(".csv,text/csv", 2000000);
        if (texto === null) return;
        const r = interpretarImportacao(lerCsv(texto));
        validas = r.erros.length ? [] : r.empresas;
        if (r.empresas.length > 500) {
          validas = [];
          r.erros.unshift({ linha: "-", mensagem: "Até 500 empresas por importação. Divida a planilha." });
        }
        enviar.disabled = !validas.length;
        enviar.textContent = validas.length ? `Importar ${validas.length} empresa(s)` : "Importar";
        colocar(
          area,
          r.erros.length
            ? h(
                "div",
                { class: "alert alert-error" },
                h("strong", {}, `${r.erros.length} problema(s) — corrija a planilha e escolha de novo:`),
                h("ul", {}, r.erros.slice(0, 30).map((e) => h("li", {}, `Linha ${e.linha}: ${e.mensagem}`))),
                r.erros.length > 30 ? h("p", {}, `… e mais ${r.erros.length - 30}.`) : null,
              )
            : h("div", { class: "alert alert-ok" }, `${r.empresas.length} empresa(s) prontas para importar. Confira a prévia.`),
          r.empresas.length
            ? h(
                "div",
                { class: "table-wrap preview" },
                h(
                  "table",
                  { class: "mini-table" },
                  h("thead", {}, h("tr", {}, ["Linha", "Empresa", "CNPJ/CPF", "Situação", "Regime", "Mensalidade"].map((t) => h("th", {}, t)))),
                  h(
                    "tbody",
                    {},
                    r.empresas.slice(0, 50).map(({ linha, empresa: e }) =>
                      h(
                        "tr",
                        {},
                        h("td", {}, linha),
                        h("td", {}, e.tradeName || e.legalName),
                        h("td", {}, formatarDocumento(e.kind, e.document) || "—"),
                        h("td", {}, rotuloDe(SITUACOES, e.status)),
                        h("td", {}, rotuloDe(REGIMES, e.taxRegime) || "—"),
                        h("td", { class: "num-col" }, e.fees[0] ? formatarMoeda(e.fees[0].amount) : "—"),
                      ),
                    ),
                  ),
                ),
              )
            : null,
        );
      } catch (e) {
        erro.textContent = e.message;
        erro.hidden = false;
      }
    }

    enviar.addEventListener("click", async () => {
      enviar.disabled = true;
      erro.hidden = true;
      try {
        const r = await api("/api/companies", { action: "import", items: validas.map(({ linha, empresa }) => ({ line: linha, company: empresa })) });
        close(r.imported);
      } catch (e) {
        erro.textContent = e.message;
        erro.hidden = false;
        enviar.disabled = false;
      }
    });

    return h(
      "div",
      { class: "dialog dialog-wide" },
      h("div", { class: "dialog-head" }, h("h2", {}, "Importar empresas"), h("p", { class: "muted small" }, "Planilha em CSV (no Excel: Salvar como → CSV). A primeira linha deve ter os nomes das colunas.")),
      h(
        "div",
        { class: "dialog-body" },
        h(
          "div",
          { class: "subcard" },
          h("p", { class: "small" }, "Colunas aceitas: ", COLUNAS_IMPORTACAO.map(([, t]) => t).join(", "), "."),
          h(
            "p",
            { class: "hint" },
            `Só "CNPJ/CPF" ou "Razão social" são obrigatórias. Situação: ${SITUACOES.map(([, t]) => t).join(", ")} (vazio = Ativa). Prioridade: ${PRIORIDADES.map(([, t]) => t).join(", ")}. Datas em dd/mm/aaaa. A importação é tudo ou nada: se uma linha falhar, nada é gravado.`,
          ),
          h("div", { class: "row" }, h("button", { class: "btn btn-sm", type: "button", onclick: baixarModelo }, icon("download"), "Baixar modelo"), h("button", { class: "btn btn-sm", type: "button", onclick: escolher }, icon("upload"), "Escolher arquivo")),
        ),
        area,
        erro,
      ),
      h("div", { class: "dialog-foot" }, h("button", { class: "btn", type: "button", onclick: () => close() }, "Cancelar"), enviar),
    );
  });
}
