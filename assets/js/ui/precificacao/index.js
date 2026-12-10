// Módulo Precificação: abas Custo da hora, Tabelas de preço e Simulador.
import { api } from "../../api.js";
import { anexar, colocar, h } from "../../dom.js";
import { renderCustos } from "./custos.js";
import { renderSimulador } from "./simulador.js";
import { renderEditorTabela, renderTabelas } from "./tabelas.js";

const ABAS = [
  ["custos", "Custo da hora"],
  ["tabelas", "Tabelas de preço"],
  ["simulador", "Simulador"],
];

export async function renderPrecificacao(ctx) {
  const [aba = "custos", id] = ctx.rota || [];
  const atual = ABAS.some(([k]) => k === aba) ? aba : "custos";
  anexar(ctx.page, 
    h(
      "nav",
      { class: "tabs", "aria-label": "Seções da precificação" },
      ABAS.map(([k, t]) => h("a", { href: `#/m/precificacao/${k}`, "aria-current": k === atual ? "page" : null }, t)),
    ),
  );
  const area = h("div", { class: "stack" });
  anexar(ctx.page, area);
  const dados = await api("/api/pricing");
  const c = { ...ctx, area, dados, recarregar: () => renderDe(c) };
  async function renderDe(x) {
    colocar(x.area);
    x.dados = await api("/api/pricing");
    return mostrar(x);
  }
  function mostrar(x) {
    if (atual === "custos") return renderCustos(x);
    if (atual === "tabelas") return id ? renderEditorTabela(x, id) : renderTabelas(x);
    return renderSimulador(x);
  }
  return mostrar(c);
}
