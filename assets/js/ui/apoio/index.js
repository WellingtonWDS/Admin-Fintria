// Módulo Apoio: senhas salvas, anotações, atas de reunião e links de cada empresa.
// #/m/apoio                       empresas (e "Geral da Fintria") com a quantidade de itens
// #/m/apoio/<empresa|geral>[/aba] itens da empresa: senhas, anotacoes, atas, links
import { api } from "../../api.js";
import { colocar, h, icon, toast } from "../../dom.js";
import { formatarDataCurta } from "../../shared/tarefas.js";
import { vazio } from "../tarefas/comum.js";
import { renderEmpresaApoio } from "./empresa.js";

export async function renderApoio(ctx) {
  const [alvo, aba] = ctx.rota || [];
  const area = ctx.page.appendChild(h("div", { class: "stack" }));
  if (alvo) return renderEmpresaApoio({ ...ctx, area }, alvo, aba);

  let dados;
  try {
    dados = await api("/api/support?view=overview");
  } catch (e) {
    return toast(e.message, "error");
  }
  const busca = h("input", { class: "input", type: "search", placeholder: "Buscar empresa", "aria-label": "Buscar empresa" });
  const tabela = h("div");
  const n = (v) => (v ? String(v) : h("span", { class: "muted" }, "—"));
  const desenhar = () => {
    const termo = busca.value.trim().toLocaleLowerCase("pt-BR");
    const lista = dados.companies.filter((c) => !termo || c.name.toLocaleLowerCase("pt-BR").includes(termo));
    colocar(
      tabela,
      lista.length
        ? h(
            "div",
            { class: "table-wrap" },
            h(
              "table",
              { class: "companies" },
              h(
                "thead",
                {},
                h(
                  "tr",
                  {},
                  h("th", {}, "Empresa"),
                  h("th", { class: "num-col" }, "Senhas"),
                  h("th", { class: "num-col" }, "Anotações"),
                  h("th", { class: "num-col" }, "Atas"),
                  h("th", { class: "num-col" }, "Links"),
                  h("th", {}, "Última reunião"),
                ),
              ),
              h(
                "tbody",
                {},
                lista.map((c) =>
                  h(
                    "tr",
                    {},
                    h(
                      "td",
                      {},
                      h("a", { class: "link-strong", href: `#/m/apoio/${c.id}` }, c.name),
                      c.status !== "ativa" ? h("span", { class: "badge badge-off", style: "margin-left:8px" }, c.status === "implantacao" ? "Implantação" : c.status === "suspensa" ? "Suspensa" : "Encerrada") : null,
                    ),
                    h("td", { class: "num-col" }, n(c.secrets)),
                    h("td", { class: "num-col" }, n(c.notes)),
                    h("td", { class: "num-col" }, n(c.minutes)),
                    h("td", { class: "num-col" }, n(c.links)),
                    h("td", { class: "nowrap" }, c.lastMinute ? formatarDataCurta(c.lastMinute) : h("span", { class: "muted" }, "—")),
                  ),
                ),
              ),
            ),
          )
        : vazio(termo ? "Nenhuma empresa encontrada" : "Nenhuma empresa", termo ? "Confira o nome digitado." : "Cadastre empresas no módulo Empresas.", "building"),
    );
  };
  busca.addEventListener("input", desenhar);
  const g = dados.general;
  colocar(
    area,
    !dados.vault
      ? h(
          "div",
          { class: "alert alert-warn" },
          dados.isAdmin
            ? "O cofre de senhas ainda não está configurado: crie a variável VAULT_KEY na Vercel (veja docs/implantacao.md). Anotações, atas e links já funcionam."
            : "O cofre de senhas ainda não está configurado. Peça a um administrador. Anotações, atas e links já funcionam.",
        )
      : null,
    h(
      "a",
      { class: "card support-general", href: "#/m/apoio/geral" },
      h("div", { class: "icon" }, icon("key")),
      h("div", {}, h("strong", {}, "Geral da Fintria"), h("span", { class: "muted small" }, "Acessos, anotações, atas e links internos, que não são de uma empresa.")),
      h("span", { class: "chips" }, [
        [g.secrets, "senha"],
        [g.notes, "anotação", "anotações"],
        [g.minutes, "ata"],
        [g.links, "link"],
      ].map(([v, s, p]) => (v ? h("span", { class: "badge" }, `${v} ${v === 1 ? s : p || `${s}s`}`) : null))),
    ),
    h("div", { class: "card" }, h("div", { class: "toolbar" }, busca), tabela),
  );
  desenhar();
}
