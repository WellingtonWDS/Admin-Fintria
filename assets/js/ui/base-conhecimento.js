// Busca na Base de Conhecimento da Fintria (Notion), na Central de Soluções. Sem a integração
// configurada (NOTION_TOKEN na Vercel), mostra um aviso. Cada resultado abre a página no Notion.
import { api } from "../api.js";
import { h, icon } from "../dom.js";
import { formatarDataCurta } from "../shared/tarefas.js";

export function buscaBase() {
  const campo = h("input", { class: "input", type: "search", maxlength: 100, placeholder: "Ex.: pró-labore, OFX, onboarding", "aria-label": "Buscar na Base de Conhecimento" });
  const botao = h("button", { class: "btn", type: "submit" }, icon("search"), "Buscar");
  const resultado = h("div", { "aria-live": "polite" });
  const secao = h(
    "section",
    { class: "card dash-panel" },
    h("div", { class: "dash-panel-head" }, h("h2", {}, icon("ajuda"), "Base de Conhecimento")),
    h(
      "div",
      { class: "dash-body" },
      h(
        "div",
        { class: "dash-msg stack-sm" },
        h("p", { class: "muted small" }, "Procedimentos, modelos e treinamentos da Fintria no Notion."),
        h("form", { class: "row nowrap", onsubmit: (e) => (e.preventDefault(), buscar()) }, campo, botao),
      ),
      resultado,
    ),
  );

  async function buscar() {
    const q = campo.value.trim();
    if (q.length < 2) return resultado.replaceChildren(h("p", { class: "muted small dash-msg" }, "Digite ao menos 2 letras."));
    botao.disabled = true;
    resultado.replaceChildren(h("p", { class: "muted small dash-msg" }, "Buscando…"));
    try {
      const { results } = await api(`/api/notion?q=${encodeURIComponent(q)}`);
      resultado.replaceChildren(
        results.length
          ? h(
              "ul",
              { class: "dash-list" },
              results.map((r) =>
                h(
                  "li",
                  {},
                  h("a", { href: r.url, target: "_blank", rel: "noopener noreferrer" }, h("div", { class: "dash-item" }, h("strong", {}, r.title), r.editedAt ? h("span", {}, `Atualizada em ${formatarDataCurta(r.editedAt.slice(0, 10))}`) : null)),
                ),
              ),
            )
          : h("p", { class: "muted small dash-msg" }, "Nada encontrado. A busca procura pelo título das páginas."),
      );
    } catch (e) {
      resultado.replaceChildren(h("p", { class: "muted small dash-msg" }, e.message));
    } finally {
      botao.disabled = false;
    }
  }

  const avisar = (texto) => resultado.replaceChildren(h("p", { class: "muted small dash-msg" }, texto));
  api("/api/notion")
    .then((r) => r.configured || ((campo.disabled = botao.disabled = true), avisar("A ligação com o Notion ainda não está configurada. Fale com o administrador.")))
    .catch((e) => avisar(e.message));
  return secao;
}
