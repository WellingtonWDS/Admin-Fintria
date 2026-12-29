// Empresa no módulo Tarefas: tarefas do dia, rotinas (o que se repete), checklist de
// implantação, implantação (responsáveis ao assinar), e-mails recebidos e calendário do mês. Cada aba tem endereço próprio
// (#/m/tarefas/empresa/<id>/<aba>), assim o aviso de alterações não salvas vale ao trocar.
import { api } from "../../api.js";
import { colocar, h, icon, openDialog, toast } from "../../dom.js";
import { campoData } from "../datas.js";
import { DIAS_SEMANA, formatarDataCurta, formatarDataLonga, somarDias } from "../../shared/tarefas.js";
import { iniciarAoEntrar } from "../cronometro.js";
import { painelComunicacoes } from "./comunicacoes.js";
import { abrirTarefa, blocosTarefas, navegadorData, nomePessoa, nomeSetor, novaAvulsa, opcoesSetor, vazio } from "./comum.js";
import { renderImplantacao } from "./implantacao.js";
import { renderRotinas } from "./rotinas.js";

const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

const ABAS = [
  ["dia", "Tarefas"],
  ["rotinas", "Rotinas"],
  ["checklist", "Checklist"],
  ["implantacao", "Implantação"],
  ["comunicacoes", "E-mails"],
  ["calendario", "Calendário"],
];

export async function renderAmbiente(ctx, id, abaInicial) {
  const { area } = ctx;
  let aba = ABAS.some(([k]) => k === abaInicial) ? abaInicial : "dia";
  let data = null;
  let mes = null;
  let dados;

  const cabeca = h("div", { class: "section-head" });
  const abas = h("nav", { class: "tabs", "aria-label": "Seções da empresa" });
  const conteudo = h("div", { class: "stack" });
  // O cronômetro fica na barra de tempo do topo (iniciar, pausar, trocar de tarefa).
  colocar(area, h("a", { class: "muted small back", href: "#/m/tarefas/empresas" }, "‹ Empresas"), cabeca, abas, conteudo);

  const erroCarga = (e) => toast(e.message, "error");

  async function carregar() {
    if (aba === "calendario") {
      const q = new URLSearchParams({ view: "calendar", company: id, user: "all" });
      if (mes) q.set("month", mes);
      dados = await api(`/api/tasks?${q}`);
      mes = dados.month;
    } else {
      const q = new URLSearchParams({ view: "day", company: id, user: "all" });
      if (data) q.set("date", data);
      dados = await api(`/api/tasks?${q}`);
      data = dados.date;
    }
    desenhar();
  }

  function desenhar() {
    const empresa = dados.companies[0];
    const lider = empresa.members.find((m) => m.lead);
    colocar(
      cabeca,
      h(
        "div",
        {},
        h("h2", {}, empresa.name),
        h("p", { class: "muted" }, lider ? `Responsável principal: ${lider.name}` : "Sem responsável principal definido."),
      ),
      h(
        "div",
        { class: "row" },
        h("a", { class: "btn btn-sm", href: `#/m/empresas/${id}` }, icon("building"), "Ficha"),
        ctx.user?.modules?.some((m) => m.key === "agenda" && m.available) ? h("a", { class: "btn btn-sm", href: `#/m/agenda/empresa/${id}` }, icon("calendar"), "Agenda") : null,
        ctx.user?.modules?.some((m) => m.key === "apoio" && m.available) ? h("a", { class: "btn btn-sm", href: `#/m/apoio/${id}` }, icon("key"), "Apoio") : null,
        dados.canEdit
          ? h(
              "button",
              {
                class: "btn btn-primary btn-sm",
                type: "button",
                onclick: async () => {
                  if (await novaAvulsa({ team: dados.team, empresaFixa: empresa, hoje: data || dados.today, setores: dados })) await carregar();
                },
              },
              icon("plus"),
              "Tarefa avulsa",
            )
          : null,
      ),
    );
    colocar(
      abas,
      ABAS.map(([k, t]) => h("a", { href: `#/m/tarefas/empresa/${id}${k === "dia" ? "" : "/" + k}`, "aria-current": k === aba ? "page" : null }, t)),
    );
    // Em telas estreitas as abas rolam na horizontal: mostra a aba atual.
    const atual = abas.querySelector("[aria-current]");
    if (atual && abas.scrollWidth > abas.clientWidth) abas.scrollLeft += atual.getBoundingClientRect().left - abas.getBoundingClientRect().left - 16;
    if (aba === "calendario") return desenharCalendario();
    if (aba === "checklist") return desenharChecklist();
    if (aba === "implantacao") return renderImplantacao({ ...ctx, area: conteudo }, id).catch(erroCarga);
    if (aba === "comunicacoes") return painelComunicacoes(conteudo, id).catch(erroCarga);
    if (aba === "rotinas") return renderRotinas({ ...ctx, area: conteudo }, id).catch(erroCarga);
    desenharDia();
  }

  function desenharDia() {
    const opcoes = { podeEditar: dados.canEdit, team: dados.team, aoMudar: carregar, mostrarEmpresa: false };
    colocar(
      conteudo,
      h(
        "div",
        { class: "row between" },
        navegadorData(data, dados.today, (d) => {
          data = d;
          carregar().catch(erroCarga);
        }, (d) => (d === dados.today ? `Hoje, ${formatarDataLonga(d).toLowerCase()}` : formatarDataLonga(d))),
        dados.holiday ? h("span", { class: "badge badge-warn" }, `Feriado: ${dados.holiday}`) : null,
      ),
      dados.items.length
        ? h("div", { class: "card task-card" }, blocosTarefas(dados.items, opcoes, { tituloDia: data === dados.today ? "Para hoje" : `Para ${formatarDataCurta(data)}` }))
        : h(
            "div",
            { class: "card" },
            vazio("Nada para este dia", "As tarefas que se repetem são cadastradas na aba Rotinas."),
            h("div", { class: "card-foot" }, h("a", { class: "btn btn-sm", href: `#/m/tarefas/empresa/${id}/rotinas` }, "Abrir rotinas")),
          ),
    );
  }

  function desenharCalendario() {
    const porDia = new Map();
    for (const i of dados.items) {
      if (!porDia.has(i.data)) porDia.set(i.data, []);
      porDia.get(i.data).push(i);
    }
    const [ano, m] = mes.split("-").map(Number);
    const mudarMes = (passo) => {
      const d = new Date(Date.UTC(ano, m - 1 + passo, 1));
      mes = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
      carregar().catch(erroCarga);
    };
    const dias = [];
    for (let d = dados.from; d <= dados.to; d = somarDias(d, 1)) dias.push(d);
    const celula = (d) => {
      const itens = porDia.get(d) || [];
      const fora = !d.startsWith(mes);
      const feriado = dados.holidays[d];
      const abertas = itens.filter((i) => i.situacao !== "feita").length;
      return h(
        "div",
        { class: `cal-day${fora ? " out" : ""}${d === dados.today ? " today" : ""}${feriado ? " holiday" : ""}` },
        h(
          "button",
          {
            class: "cal-num",
            type: "button",
            title: "Ver tarefas do dia",
            onclick: () => {
              data = d;
              aba = "dia";
              carregar().catch(erroCarga);
            },
          },
          String(Number(d.slice(8))),
        ),
        feriado ? h("span", { class: "cal-holiday" }, feriado) : null,
        itens.slice(0, 4).map((i) =>
          h(
            "button",
            { class: `cal-item cal-${i.situacao}`, type: "button", title: `${i.nome} · ${nomePessoa(dados.team, i.responsavel)}`, onclick: () => abrirTarefa(i, { podeEditar: dados.canEdit, team: dados.team, aoMudar: carregar }) },
            i.nome,
          ),
        ),
        itens.length > 4 ? h("span", { class: "cal-more" }, `+${itens.length - 4} (${abertas} em aberto)`) : null,
      );
    };
    colocar(
      conteudo,
      h(
        "div",
        { class: "row" },
        h("button", { class: "btn btn-sm", type: "button", "aria-label": "Mês anterior", onclick: () => mudarMes(-1) }, "‹"),
        h("strong", { class: "date-title" }, `${MESES[m - 1][0].toUpperCase()}${MESES[m - 1].slice(1)} de ${ano}`),
        h("button", { class: "btn btn-sm", type: "button", "aria-label": "Próximo mês", onclick: () => mudarMes(1) }, "›"),
        mes !== dados.today.slice(0, 7)
          ? h(
              "button",
              {
                class: "btn btn-sm btn-ghost",
                type: "button",
                onclick: () => {
                  mes = dados.today.slice(0, 7);
                  carregar().catch(erroCarga);
                },
              },
              "Mês atual",
            )
          : null,
        h("span", { class: "grow" }),
        h("span", { class: "row small muted cal-legend" }, h("i", { class: "cal-feita" }), "Concluída", h("i", { class: "cal-atrasada" }), "Atrasada", h("i", { class: "cal-futura" }), "A fazer"),
      ),
      h(
        "div",
        { class: "card cal-wrap" },
        h(
          "div",
          { class: "cal" },
          [1, 2, 3, 4, 5, 6, 0].map((d) => h("div", { class: "cal-head" }, DIAS_SEMANA[d])),
          dias.map(celula),
        ),
      ),
    );
  }

  function desenharChecklist() {
    const itens = dados.checklist;
    const feitos = itens.filter((i) => i.feitoEm).length;
    const pct = itens.length ? Math.round((feitos / itens.length) * 100) : 0;
    colocar(
      conteudo,
      h(
        "div",
        { class: "card" },
        h(
          "div",
          { class: "card-head" },
          h(
            "div",
            { class: "stack-sm grow" },
            h("h2", {}, "Checklist de implantação"),
            h("div", { class: "row small muted" }, h("span", { class: "progress-mini" }, h("span", { style: `width:${pct}%` })), `${feitos} de ${itens.length} itens concluídos`),
          ),
          dados.canEdit
            ? h(
                "div",
                { class: "row" },
                h(
                  "button",
                  {
                    class: "btn btn-sm",
                    type: "button",
                    title: "Inclui os itens do checklist padrão que esta empresa ainda não tem",
                    onclick: async () => {
                      try {
                        const r = await api("/api/tasks", { action: "checklistApply", company: id });
                        toast(r.added ? `${r.added} itens incluídos.` : "A empresa já tem todos os itens do padrão.");
                        await carregar();
                      } catch (e) {
                        toast(e.message, "error");
                      }
                    },
                  },
                  "Aplicar padrão",
                ),
                h(
                  "button",
                  {
                    class: "btn btn-primary btn-sm",
                    type: "button",
                    onclick: async () => {
                      if (await editarItem(id, null, dados.team, dados)) await carregar();
                    },
                  },
                  icon("plus"),
                  "Novo item",
                ),
              )
            : null,
        ),
        itens.length
          ? h("ul", { class: "task-list checklist" }, itens.map((i) => itemChecklist(i, { podeEditar: dados.canEdit, team: dados.team, hoje: dados.today, aoMudar: carregar, editar: true, setores: dados })))
          : vazio("Checklist vazio", "Use “Aplicar padrão” para incluir os itens do checklist padrão."),
      ),
    );
  }

  await carregar();
  // Cronômetro: lista as tarefas em aberto do dia para associar o tempo (se configurado).
  iniciarAoEntrar(id);
}

// Um item de checklist (usado também na aba Hoje).
export function itemChecklist(i, { podeEditar, team, hoje, aoMudar, empresa, editar = false, setores = null }) {
  const cb = h("input", { type: "checkbox", checked: !!i.feitoEm, disabled: !podeEditar, "aria-label": "Concluído" });
  cb.addEventListener("change", async () => {
    try {
      await api("/api/tasks", { action: "checklistToggle", company: i.companyId, id: i.id, done: cb.checked });
      await aoMudar();
    } catch (e) {
      cb.checked = !cb.checked;
      toast(e.message, "error");
    }
  });
  const vencido = !i.feitoEm && i.prazo && i.prazo < hoje;
  return h(
    "li",
    { class: `task${i.feitoEm ? " task-feita" : vencido ? " task-atrasada" : ""}` },
    h("label", { class: "task-check" }, cb),
    h(
      "div",
      { class: "task-main static" },
      h("strong", {}, i.nome),
      h(
        "span",
        { class: "task-meta" },
        empresa ? h("span", {}, empresa) : null,
        i.descricao ? h("span", {}, i.descricao) : null,
        i.responsavel ? h("span", {}, nomePessoa(team, i.responsavel)) : null,
        i.setor && setores ? h("span", {}, `Setor: ${nomeSetor(setores, i.setor)}`) : null,
        i.feitoEm ? h("span", {}, `Concluído${i.feitoPor ? ` por ${i.feitoPor}` : ""}`) : null,
        i.link ? h("a", { href: i.link, target: "_blank", rel: "noopener noreferrer" }, "Abrir link") : null,
        i.procedimento ? h("a", { href: i.procedimento, target: "_blank", rel: "noopener noreferrer" }, "Ver procedimento") : null,
      ),
    ),
    h(
      "span",
      { class: "chips task-tags" },
      i.prazo && !i.feitoEm ? h("span", { class: `badge ${vencido ? "badge-danger" : i.prazo === hoje ? "badge-warn" : ""}` }, `Prazo ${formatarDataCurta(i.prazo)}`) : null,
      editar && podeEditar
        ? h(
            "button",
            {
              class: "btn btn-sm btn-ghost",
              type: "button",
              onclick: async () => {
                if (await editarItem(i.companyId, i, team, setores)) await aoMudar();
              },
            },
            "Editar",
          )
        : null,
    ),
  );
}

function editarItem(company, item, team, setores) {
  return openDialog((close) => {
    const erro = h("div", { class: "alert alert-error", hidden: true });
    const nome = h("input", { class: "input", required: true, maxlength: 160, value: item?.nome || "" });
    const descricao = h("textarea", { class: "input", rows: 2, maxlength: 1000 }, item?.descricao || "");
    const responsavel = h("select", { class: "input" }, h("option", { value: "" }, "Ninguém"), team.map((t) => h("option", { value: t.id, selected: t.id === item?.responsavel }, t.name)));
    const prazo = h("input", { class: "input", type: "date", value: item?.prazo || "" });
    const link = h("input", { class: "input", type: "url", maxlength: 1000, placeholder: "https://", value: item?.link || "" });
    // Setor: novo item começa no setor de quem cria (quem vê todos escolhe qualquer um).
    const opSetor = opcoesSetor(setores || {});
    // Item de outro setor (a pessoa é a responsável): mantém o setor dele como opção.
    if (item?.setor && !opSetor.some(([v]) => v === item.setor)) opSetor.push([item.setor, nomeSetor(setores || {}, item.setor)]);
    const setor = h("select", { class: "input" }, opSetor.map(([v, t]) => h("option", { value: v }, t)));
    setor.value = item ? item.setor || "" : setores?.seesAllSectors === false ? setores.mySector || "" : "";
    const enviar = async (fn) => {
      try {
        await fn();
        close(true);
      } catch (e) {
        erro.textContent = e.message;
        erro.hidden = false;
      }
    };
    const form = h(
      "form",
      { class: "dialog" },
      h("div", { class: "dialog-head" }, h("h2", {}, item ? "Editar item" : "Novo item do checklist")),
      h(
        "div",
        { class: "dialog-body" },
        erro,
        h("label", { class: "field" }, h("span", {}, "Item"), nome),
        h("label", { class: "field" }, h("span", {}, "Descrição"), descricao),
        h("div", { class: "two" }, h("label", { class: "field" }, h("span", {}, "Responsável"), responsavel), h("label", { class: "field" }, h("span", {}, "Prazo"), campoData(prazo, { sentido: "futuro", ponta: "fim" }))),
        h("label", { class: "field" }, h("span", {}, "Link (pasta, documento…)"), link),
        opSetor.length > 1 ? h("label", { class: "field" }, h("span", {}, "Setor"), setor, h("small", { class: "hint" }, "Só quem é do setor vê o item (administradores e gestores veem todos).")) : null,
      ),
      h(
        "div",
        { class: "dialog-foot" },
        item
          ? h(
              "button",
              {
                class: "btn btn-danger spacer",
                type: "button",
                onclick: () => confirm(`Excluir o item "${item.nome}"?`) && enviar(() => api("/api/tasks", { action: "checklistDelete", company, id: item.id })),
              },
              icon("trash"),
              "Excluir",
            )
          : null,
        h("button", { class: "btn", type: "button", onclick: () => close() }, "Cancelar"),
        h("button", { class: "btn btn-primary", type: "submit" }, "Salvar"),
      ),
    );
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      enviar(() =>
        api("/api/tasks", {
          action: "checklistSave",
          company,
          id: item?.id || null,
          item: { nome: nome.value, descricao: descricao.value, responsavel: responsavel.value || null, prazo: prazo.value || null, link: link.value, setor: setor.value || null },
        }),
      );
    });
    return form;
  });
}
