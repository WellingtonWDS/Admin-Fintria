// Módulo Empresas: lista (#/m/empresas) e ficha (#/m/empresas/<id> ou /nova).
import { api } from "../../api.js";
import { anexar, h } from "../../dom.js";
import { renderFicha } from "./ficha.js";
import { renderLista } from "./lista.js";

export async function renderEmpresas(ctx) {
  const [id] = ctx.rota || [];
  const area = h("div", { class: "stack" });
  anexar(ctx.page, area);
  const dados = await api("/api/companies");
  const c = { ...ctx, area, dados };
  return id ? renderFicha(c, id) : renderLista(c);
}
