// Relatório mensal ao cliente (Fase 16): lista das empresas do mês e editor (destaques, prévia,
// enviar). Os números vêm sempre do servidor; o responsável revisa e envia.
import { api } from "../../api.js";
import { colocar, formatDateTime, h, icon, toast } from "../../dom.js";
import { nomeMes } from "../../shared/relatorio-cliente.js";
import { hojeBrasil, somarDias } from "../../shared/tarefas.js";
import { rotulo } from "../campos.js";
import { documentoRelatorio, imprimir } from "../documentos.js";
import { copiar } from "../vendas.js";
import { vazio } from "./comum.js";

const BASE = "#/m/tarefas/relatorio-cliente";
const mesAnterior = (hoje) => somarDias(`${hoje.slice(0, 7)}-01`, -1).slice(0, 7);
const mesValido = (m) => /^\d{4}-(0[1-9]|1[0-2])$/.test(m || "");

function situacao(r) {
  if (!r) return h("span", { class: "badge badge-off" }, "Não iniciado");
  if (r.status === "rascunho") return h("span", { class: "badge badge-warn" }, "Rascunho");
  return h("span", { class: "badge badge-ok" }, r.viewedAt ? `Enviado · visto em ${formatDateTime(r.viewedAt)}` : `Enviado em ${formatDateTime(r.sentAt)}`);
}

export async function renderRelatorioCliente(ctx, mes, empresa) {
  const hoje = hojeBrasil();
  mes = mesValido(mes) && mes <= hoje.slice(0, 7) ? mes : mesAnterior(hoje);
  return empresa ? editor(ctx, mes, empresa) : lista(ctx, mes);
}

async function lista({ area }, mes) {
  const d = await api(`/api/tasks?view=clientReports&month=${mes}`);
  const sel = h("input", { class: "input", type: "month", value: mes, max: d.today.slice(0, 7), "aria-label": "Mês" });
  sel.addEventListener("change", () => mesValido(sel.value) && (location.hash = `${BASE}/${sel.value}`));
  const enviados = d.companies.filter((c) => c.report?.status === "enviado").length;
  colocar(
    area,
    h(
      "div",
      { class: "card" },
      h("div", { class: "toolbar" }, sel, h("span", { class: "muted small grow" }, `${enviados} de ${d.companies.length} enviados · ${nomeMes(mes)}`)),
      h("p", { class: "hint" }, "No início de cada mês, o responsável de cada empresa revisa o relatório do mês anterior (tarefas, prazos, pendências e destaques) e envia ao cliente por e-mail."),
    ),
    d.companies.length
      ? h(
          "div",
          { class: "card" },
          h(
            "div",
            { class: "table-wrap" },
            h(
              "table",
              { class: "companies" },
              h("thead", {}, h("tr", {}, h("th", {}, "Empresa"), h("th", {}, "Responsável"), h("th", {}, "Situação"), h("th", {}, ""))),
              h(
                "tbody",
                {},
                d.companies.map((c) =>
                  h(
                    "tr",
                    {},
                    h("td", {}, c.name),
                    h("td", {}, c.lead || "—"),
                    h("td", {}, situacao(c.report)),
                    h("td", { class: "num-col" }, h("a", { class: "btn btn-sm", href: `${BASE}/${mes}/${c.id}` }, c.report?.status === "enviado" ? "Ver" : "Revisar")),
                  ),
                ),
              ),
            ),
          ),
        )
      : h("div", { class: "card" }, vazio("Nenhuma empresa ativa", "Os relatórios aparecem para as empresas ativas ou em implantação.", "check")),
  );
}

async function editor({ area }, mes, empresa) {
  const d = await api(`/api/tasks?view=clientReport&company=${encodeURIComponent(empresa)}&month=${mes}`);
  let rep = d.report;
  let link = d.link;
  let resumo = d.summary;
  const destaques = h("textarea", {
    class: "input",
    rows: 6,
    maxlength: 4000,
    disabled: !d.canEdit,
    placeholder: "Ex.: Conciliação bancária em dia; regularizamos as notas de outubro; sugerimos revisar o contrato de aluguel.",
  });
  destaques.value = rep?.highlights || "";
  const para = h("input", { class: "input", type: "email", maxlength: 254, value: rep?.recipient || d.defaultRecipient || "", disabled: !d.canEdit });
  const previa = h("div", { class: "doc-preview" });
  const info = h("p", { class: "muted small" });
  const desenhar = () => {
    colocar(previa, documentoRelatorio({ month: mes, company: d.company, summary: resumo, highlights: destaques.value.trim(), from: null }));
    info.textContent = rep
      ? `${rep.status === "enviado" ? `Enviado em ${formatDateTime(rep.sentAt)}${rep.sentBy ? ` por ${rep.sentBy}` : ""}` : "Rascunho"} · salvo em ${formatDateTime(rep.updatedAt)}${rep.viewCount ? ` · aberto ${rep.viewCount}× pelo cliente` : ""}`
      : "Ainda não salvo.";
    copiarLink.hidden = !link;
    enviar.textContent = rep?.status === "enviado" ? "Reenviar ao cliente" : "Enviar ao cliente";
  };
  destaques.addEventListener("input", desenhar);
  const gravar = async (acao) => {
    const r = await api("/api/tasks", { action: acao, company: empresa, month: mes, revision: rep?.revision ?? null, highlights: destaques.value, recipient: para.value });
    rep = r.report;
    link = r.link;
    resumo = r.summary;
    desenhar();
  };
  const salvar = h("button", { class: "btn", type: "button", disabled: !d.canEdit }, "Salvar rascunho");
  const enviar = h("button", { class: "btn btn-primary", type: "button", disabled: !d.canEdit }, "Enviar ao cliente");
  const copiarLink = h("button", { class: "btn btn-ghost", type: "button", onclick: () => copiar(link) }, icon("copy"), "Copiar link");
  salvar.addEventListener("click", async () => {
    salvar.disabled = true;
    try {
      await gravar("reportSave");
      toast("Rascunho salvo.");
    } catch (e) {
      toast(e.message, "error");
    } finally {
      salvar.disabled = false;
    }
  });
  enviar.addEventListener("click", async () => {
    if (!para.value.trim()) return para.focus();
    if (!confirm(`Enviar o relatório de ${nomeMes(mes)} para ${para.value.trim()}?`)) return;
    enviar.disabled = true;
    try {
      await gravar("reportSend");
      toast("Relatório enviado ao cliente.");
    } catch (e) {
      toast(e.message, "error");
    } finally {
      enviar.disabled = false;
    }
  });
  colocar(
    area,
    h("a", { class: "muted small back no-print", href: `${BASE}/${mes}` }, `‹ Relatórios de ${nomeMes(mes)}`),
    h(
      "div",
      { class: "card no-print" },
      h("div", { class: "card-head" }, h("h2", {}, `${d.company} · ${nomeMes(mes)}`), rep ? situacao(rep) : null),
      h(
        "div",
        { class: "card-body" },
        info,
        rotulo("Destaques do mês", destaques, "Escreva o que o cliente precisa saber. Os números abaixo são calculados pelo sistema e atualizados ao salvar."),
        rotulo("E-mail do cliente", para),
        h(
          "div",
          { class: "row" },
          salvar,
          enviar,
          copiarLink,
          h("button", { class: "btn btn-ghost", type: "button", onclick: () => imprimir(`Relatório ${mes} - ${d.company} - Fintria`) }, "Baixar PDF"),
        ),
      ),
    ),
    previa,
  );
  desenhar();
}
