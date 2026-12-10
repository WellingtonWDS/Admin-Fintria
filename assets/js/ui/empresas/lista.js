// Lista de empresas: indicadores, filtros, colunas escolhidas, exportação e importação.
import { api } from "../../api.js";
import { anexar, baixarArquivo, colocar, formatDate, h, icon, toast } from "../../dom.js";
import {
  PRIORIDADES,
  REGIMES,
  SITUACOES,
  formatarDocumento,
  gerarCsv,
  nomeEmpresa,
  progressoImplantacao,
  rotuloDe,
} from "../../shared/empresas.js";
import { formatarMoeda } from "../../shared/precificacao.js";
import { indicador } from "../comum.js";
import { abrirImportacao } from "./importar.js";

const CHAVE_COLUNAS = "fintria.empresas.colunas";
const COLUNAS = [
  ["situacao", "Situação"],
  ["prioridade", "Prioridade"],
  ["regime", "Regime"],
  ["equipe", "Equipe"],
  ["mensalidade", "Mensalidade"],
  ["implantacao", "Implantação"],
  ["inicio", "Cliente desde"],
  ["fim", "Fim do contrato"],
  ["cidade", "Cidade"],
];
const PADRAO = ["situacao", "regime", "equipe", "mensalidade", "implantacao", "fim"];

export const CORES_SITUACAO = { implantacao: "badge-warn", ativa: "badge-ok", suspensa: "badge-danger", encerrada: "badge-off" };
export const CORES_PRIORIDADE = { alta: "badge-danger", media: "", baixa: "badge-off" };

function hojeIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function diasAte(iso) {
  if (!iso) return null;
  return Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${hojeIso()}T00:00:00Z`)) / 86400000);
}

function lerColunas() {
  try {
    const v = JSON.parse(localStorage.getItem(CHAVE_COLUNAS));
    if (Array.isArray(v)) return v.filter((k) => COLUNAS.some(([c]) => c === k));
  } catch {}
  return PADRAO;
}

export async function renderLista(ctx) {
  const { area } = ctx;
  let dados = ctx.dados;
  const pode = dados.canEdit;
  let colunas = lerColunas();
  let comExcluidas = false;

  const busca = h("input", { class: "input", type: "search", placeholder: "Buscar por nome ou CNPJ/CPF", "aria-label": "Buscar empresas" });
  const filtroSituacao = h(
    "select",
    { class: "input", "aria-label": "Situação" },
    h("option", { value: "atendimento" }, "Em atendimento"),
    h("option", { value: "" }, "Todas as situações"),
    SITUACOES.map(([k, t]) => h("option", { value: k }, t)),
  );
  const filtroEquipe = h("select", { class: "input", "aria-label": "Pessoa da equipe" });
  const filtroRegime = h("select", { class: "input", "aria-label": "Regime" }, h("option", { value: "" }, "Todos os regimes"), REGIMES.map(([k, t]) => h("option", { value: k }, t)));
  const resumo = h("span", { class: "muted small" });
  const kpis = h("div", { class: "kpi-row" });
  const cabeca = h("thead");
  const corpo = h("tbody");

  const menuColunas = h(
    "details",
    { class: "menu" },
    h("summary", { class: "btn btn-sm" }, icon("columns"), "Colunas"),
    h(
      "div",
      { class: "menu-body" },
      COLUNAS.filter(([k]) => k !== "mensalidade" || dados.canSeeFees).map(([k, t]) => {
        const cb = h("input", { type: "checkbox", checked: colunas.includes(k) });
        cb.addEventListener("change", () => {
          colunas = COLUNAS.map(([c]) => c).filter((c) => (c === k ? cb.checked : colunas.includes(c)));
          localStorage.setItem(CHAVE_COLUNAS, JSON.stringify(colunas));
          desenhar();
        });
        return h("label", { class: "switch" }, cb, t);
      }),
    ),
  );
  const excluidas = pode ? h("input", { type: "checkbox" }) : null;
  excluidas?.addEventListener("change", async () => {
    comExcluidas = excluidas.checked;
    await recarregar();
  });

  anexar(
    area,
    h(
      "div",
      { class: "section-head" },
      h("div", {}, h("h2", {}, "Empresas atendidas"), h("p", { class: "muted" }, dados.seesAll ? "Todas as empresas da Fintria." : "Empresas em que você está na equipe.")),
      h(
        "div",
        { class: "row" },
        pode ? h("button", { class: "btn btn-sm", type: "button", onclick: importar }, icon("upload"), "Importar") : null,
        h("button", { class: "btn btn-sm", type: "button", onclick: exportar }, icon("download"), "Exportar"),
        pode ? h("a", { class: "btn btn-primary", href: "#/m/empresas/nova" }, icon("plus"), "Nova empresa") : null,
      ),
    ),
    kpis,
    h(
      "div",
      { class: "card" },
      h(
        "div",
        { class: "toolbar" },
        busca,
        filtroSituacao,
        filtroEquipe,
        filtroRegime,
        menuColunas,
        excluidas ? h("label", { class: "switch small" }, excluidas, "Mostrar excluídas") : null,
        h("span", { class: "grow" }),
        resumo,
      ),
      h("div", { class: "table-wrap" }, h("table", { class: "companies" }, cabeca, corpo)),
    ),
  );

  function opcoesEquipe() {
    const atual = filtroEquipe.value;
    colocar(
      filtroEquipe,
      h("option", { value: "" }, "Toda a equipe"),
      h("option", { value: "-" }, "Sem ninguém vinculado"),
      dados.team.map((t) => h("option", { value: t.id, selected: t.id === atual }, t.name)),
    );
  }

  function filtradas() {
    const termo = busca.value.trim().toLowerCase();
    const termoDoc = termo.replace(/[^0-9a-z]/g, "");
    const sit = filtroSituacao.value;
    const pessoa = filtroEquipe.value;
    const reg = filtroRegime.value;
    return dados.companies.filter((c) => {
      if (sit === "atendimento" && !(c.status === "ativa" || c.status === "implantacao") && !c.deletedAt) return false;
      if (sit && sit !== "atendimento" && c.status !== sit) return false;
      if (reg && c.taxRegime !== reg) return false;
      if (pessoa === "-" && c.members.length) return false;
      if (pessoa && pessoa !== "-" && !c.members.some((m) => m.userId === pessoa)) return false;
      if (!termo) return true;
      return (
        c.legalName.toLowerCase().includes(termo) ||
        c.tradeName.toLowerCase().includes(termo) ||
        (termoDoc && (c.document || "").toLowerCase().includes(termoDoc))
      );
    });
  }

  function desenharKpis() {
    const ativas = dados.companies.filter((c) => !c.deletedAt);
    const conta = (s) => ativas.filter((c) => c.status === s).length;
    const vencendo = ativas.filter((c) => {
      const d = diasAte(c.contractEnd);
      return (c.status === "ativa" || c.status === "implantacao") && d !== null && d <= 60;
    }).length;
    const total = ativas.filter((c) => c.status === "ativa" || c.status === "implantacao").reduce((t, c) => t + (c.fee?.amount || 0), 0);
    colocar(
      kpis,
      indicador("Ativas", String(conta("ativa"))),
      indicador("Em implantação", String(conta("implantacao"))),
      indicador("Suspensas", String(conta("suspensa"))),
      dados.canSeeFees ? indicador("Mensalidades do mês", formatarMoeda(total), "Ativas e em implantação", true) : null,
      indicador("Contratos vencendo", String(vencendo), "Nos próximos 60 dias (ou vencidos)"),
    );
  }

  const mostra = (k) => colunas.includes(k) && (k !== "mensalidade" || dados.canSeeFees);

  function celula(k, c) {
    if (k === "situacao")
      return h("td", {}, c.deletedAt ? h("span", { class: "badge badge-off" }, "Excluída") : h("span", { class: `badge ${CORES_SITUACAO[c.status]}` }, rotuloDe(SITUACOES, c.status)));
    if (k === "prioridade") return h("td", {}, h("span", { class: `badge ${CORES_PRIORIDADE[c.priority]}` }, rotuloDe(PRIORIDADES, c.priority)));
    if (k === "regime") return h("td", { class: "small" }, rotuloDe(REGIMES, c.taxRegime) || h("span", { class: "muted" }, "—"));
    if (k === "equipe")
      return h(
        "td",
        { class: "small" },
        c.members.length ? h("div", { class: "chips" }, c.members.map((m) => h("span", { class: `badge${m.lead ? " badge-brand" : ""}`, title: m.lead ? "Responsável principal" : null }, m.name.split(/\s+/)[0]))) : h("span", { class: "muted" }, "—"),
      );
    if (k === "mensalidade") return h("td", { class: "num-col" }, c.fee ? formatarMoeda(c.fee.amount) : h("span", { class: "muted" }, "—"));
    if (k === "implantacao") {
      const p = progressoImplantacao(c);
      return h(
        "td",
        { class: "nowrap", title: p.itens.filter((i) => !i.feito).map((i) => `Falta: ${i.rotulo}`).join("\n") || "Completa" },
        h("div", { class: "progress-mini" }, h("span", { style: `width:${Math.round((p.feitos / p.total) * 100)}%` })),
        h("span", { class: "muted small" }, `${p.feitos} de ${p.total}`),
      );
    }
    if (k === "inicio") return h("td", { class: "small" }, formatDate(c.clientSince));
    if (k === "fim") {
      const d = diasAte(c.contractEnd);
      const alerta = d !== null && d <= 60 && (c.status === "ativa" || c.status === "implantacao");
      return h("td", { class: `small${alerta ? " text-warn" : ""}`, title: alerta ? (d < 0 ? "Contrato vencido" : `Vence em ${d} dia(s)`) : null }, formatDate(c.contractEnd));
    }
    if (k === "cidade") return h("td", { class: "small" }, c.city ? `${c.city}${c.state ? "/" + c.state : ""}` : h("span", { class: "muted" }, "—"));
    return h("td");
  }

  function desenhar() {
    const lista = filtradas();
    resumo.textContent = `${lista.length} de ${dados.companies.filter((c) => !c.deletedAt).length}`;
    const vis = COLUNAS.map(([k]) => k).filter(mostra);
    colocar(cabeca, h("tr", {}, h("th", {}, "Empresa"), vis.map((k) => h("th", { class: k === "mensalidade" ? "num-col" : "" }, rotuloDe(COLUNAS, k))), h("th", {}, h("span", { class: "sr-only" }, "Ações"))));
    colocar(
      corpo,
      lista.map((c) =>
        h(
          "tr",
          { class: `clickable${c.deletedAt ? " inactive" : ""}`, onclick: (ev) => !ev.target.closest("button,a") && (location.hash = `#/m/empresas/${c.id}`) },
          h(
            "td",
            {},
            h(
              "div",
              { class: "who" },
              h("a", { href: `#/m/empresas/${c.id}`, class: "link-strong" }, nomeEmpresa(c)),
              h("span", {}, [c.tradeName ? c.legalName : null, formatarDocumento(c.kind, c.document)].filter(Boolean).join(" · ") || "—"),
            ),
          ),
          vis.map((k) => celula(k, c)),
          h(
            "td",
            { class: "actions" },
            c.deletedAt && pode ? h("button", { class: "btn btn-sm", type: "button", onclick: () => restaurar(c) }, "Restaurar") : null,
          ),
        ),
      ),
    );
    if (!lista.length)
      anexar(corpo, h("tr", {}, h("td", { colspan: vis.length + 2, class: "muted" }, dados.companies.length ? "Nenhuma empresa com esses filtros." : pode ? "Nenhuma empresa cadastrada. Use “Nova empresa” ou “Importar”." : "Nenhuma empresa para mostrar.")));
  }

  async function recarregar() {
    dados = await api(`/api/companies${comExcluidas ? "?deleted=1" : ""}`);
    opcoesEquipe();
    desenharKpis();
    desenhar();
  }

  async function restaurar(c) {
    if (!confirm(`Restaurar ${nomeEmpresa(c)}?`)) return;
    try {
      await api("/api/companies", { action: "restore", id: c.id });
      toast("Empresa restaurada.");
      await recarregar();
    } catch (e) {
      toast(e.message, "error");
    }
  }

  function exportar() {
    const lista = filtradas();
    const cab = ["Nome fantasia", "Razão social", "CNPJ/CPF", "Situação", "Prioridade", "Regime tributário", ...(dados.canSeeFees ? ["Mensalidade"] : []), "Cliente desde", "Fim do contrato", "Segmento", "Cidade", "UF", "Equipe", "Implantação"];
    const linhas = lista.map((c) => {
      const p = progressoImplantacao(c);
      return [
        c.tradeName,
        c.legalName,
        formatarDocumento(c.kind, c.document),
        c.deletedAt ? "Excluída" : rotuloDe(SITUACOES, c.status),
        rotuloDe(PRIORIDADES, c.priority),
        rotuloDe(REGIMES, c.taxRegime),
        ...(dados.canSeeFees ? [c.fee ? c.fee.amount.toLocaleString("pt-BR", { minimumFractionDigits: 2 }) : ""] : []),
        c.clientSince ? formatDate(c.clientSince) : "",
        c.contractEnd ? formatDate(c.contractEnd) : "",
        c.segment,
        c.city,
        c.state,
        c.members.map((m) => m.name).join(", "),
        `${p.feitos}/${p.total}`,
      ];
    });
    baixarArquivo(`empresas-${hojeIso()}.csv`, gerarCsv([cab, ...linhas]), "text/csv;charset=utf-8");
  }

  async function importar() {
    const n = await abrirImportacao();
    if (n) {
      toast(`${n} empresa(s) importada(s).`);
      await recarregar();
    }
  }

  for (const el of [busca]) el.addEventListener("input", desenhar);
  for (const el of [filtroSituacao, filtroEquipe, filtroRegime]) el.addEventListener("change", desenhar);
  opcoesEquipe();
  desenharKpis();
  desenhar();
}
