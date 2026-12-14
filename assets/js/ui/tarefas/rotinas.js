// Rotinas da empresa: o que se repete, quando e com quem. Salva tudo de uma vez (com revisão).
import { api } from "../../api.js";
import { colocar, h, icon, openDialog, registrarPendencias, toast } from "../../dom.js";
import { campoData } from "../datas.js";
import { PRIORIDADES_TAREFA, novoIdTarefa, validarRotinas } from "../../shared/tarefas.js";
import { barraSalvar, clonar, erroBox } from "../comum.js";
import { campoSelect, campoTexto, rotulo } from "../campos.js";
import { editorRepeticao, proximasDatas, vazio } from "./comum.js";

export async function renderRotinas(ctx, id) {
  const { area } = ctx;
  let dados = await api(`/api/tasks?view=routines&company=${id}`);
  let salvo = clonar(dados.doc.rotinas);
  let rotinas = clonar(salvo);
  const pode = dados.canEdit;
  const hoje = dados.today;
  const erro = erroBox();
  const lista = h("div", { class: "stack" });
  let filtro = "ativas";

  const { barra, marcar, sujo } = barraSalvar({
    podeEditar: pode,
    info: "As alterações valem para as próximas datas; o que já foi concluído continua registrado.",
    aoSalvar: salvar,
    aoDescartar: () => {
      rotinas = clonar(salvo);
      marcar(false);
      erro.limpar();
      desenhar();
    },
  });
  registrarPendencias(sujo);
  const mudou = () => marcar(true);

  const filtros = h(
    "div",
    { class: "seg", role: "radiogroup", "aria-label": "Mostrar" },
    [
      ["ativas", "Ativas"],
      ["inativas", "Pausadas"],
      ["todas", "Todas"],
    ].map(([k, t]) => {
      const r = h("input", { type: "radio", name: "filtro-rotinas", value: k, checked: k === filtro });
      r.addEventListener("change", () => {
        filtro = k;
        desenhar();
      });
      return h("label", {}, r, h("span", {}, t));
    }),
  );

  colocar(
    area,
    h("a", { class: "muted small back", href: `#/m/tarefas/empresa/${id}` }, `‹ ${dados.company.name}`),
    h(
      "div",
      { class: "section-head" },
      h("div", {}, h("h2", {}, "Rotinas"), h("p", { class: "muted" }, `${dados.company.name} — tarefas que se repetem e as avulsas cadastradas.`)),
      pode
        ? h(
            "div",
            { class: "row" },
            h("button", { class: "btn btn-sm", type: "button", onclick: doPadrao }, icon("download"), "Adicionar do padrão"),
            h("button", { class: "btn btn-primary btn-sm", type: "button", onclick: () => incluir(nova()) }, icon("plus"), "Nova rotina"),
          )
        : null,
    ),
    erro.el,
    h("div", { class: "row" }, filtros, h("span", { class: "muted small" }, "Sem responsável definido, a tarefa fica com o responsável principal da empresa.")),
    lista,
    barra,
  );

  function nova(modelo) {
    return {
      id: novoIdTarefa(),
      modelo: modelo?.id || null,
      nome: modelo?.nome || "",
      prioridade: modelo?.prioridade || "media",
      responsavel: null,
      inicio: hoje,
      fim: null,
      repeticao: clonar(modelo?.repeticao || { tipo: "mensal", regraDia: "util", dia: 5 }),
      subitens: [...(modelo?.subitens || [])],
      observacoes: modelo?.observacoes || "",
      ativa: true,
    };
  }
  function incluir(...novas) {
    rotinas.unshift(...novas);
    filtro = "ativas";
    mudou();
    desenhar();
    lista.querySelector("input")?.focus();
  }

  async function doPadrao() {
    const usados = new Set(rotinas.map((r) => r.modelo).filter(Boolean));
    const escolhidos = await openDialog((close) => {
      const caixas = dados.templates.map((m) => [m, h("input", { type: "checkbox", disabled: usados.has(m.id) })]);
      return h(
        "div",
        { class: "dialog" },
        h("div", { class: "dialog-head" }, h("h2", {}, "Adicionar tarefas padrão"), h("p", { class: "muted small" }, "Depois de adicionar, ajuste datas e responsáveis para esta empresa.")),
        h(
          "div",
          { class: "dialog-body" },
          dados.templates.length
            ? h(
                "div",
                { class: "check-list tall" },
                caixas.map(([m, cb]) => h("label", { class: "switch" }, cb, h("span", {}, m.nome, usados.has(m.id) ? h("span", { class: "muted small" }, " (já adicionada)") : null))),
              )
            : h("p", { class: "muted" }, "Nenhuma tarefa padrão cadastrada em Configurações."),
        ),
        h(
          "div",
          { class: "dialog-foot" },
          h("button", { class: "btn", type: "button", onclick: () => close() }, "Cancelar"),
          h("button", { class: "btn btn-primary", type: "button", onclick: () => close(caixas.filter(([, cb]) => cb.checked).map(([m]) => m)) }, "Adicionar"),
        ),
      );
    });
    if (escolhidos?.length) incluir(...escolhidos.map(nova));
  }

  function cartao(r) {
    const proximas = h("span", { class: "muted small" });
    const atualizarProximas = () => (proximas.textContent = r.ativa ? `Próximas: ${proximasDatas(r, dados.config, hoje)}` : "Pausada: não gera tarefas.");
    const alterar = (campo, v) => {
      r[campo] = v;
      mudou();
      atualizarProximas();
    };
    const ativa = h("input", { type: "checkbox", checked: r.ativa, disabled: !pode });
    ativa.addEventListener("change", () => {
      alterar("ativa", ativa.checked);
      card.classList.toggle("paused", !r.ativa);
    });
    const inicio = h("input", { class: "input", type: "date", value: r.inicio, disabled: !pode, required: true });
    inicio.addEventListener("change", () => inicio.value && alterar("inicio", inicio.value));
    const fim = h("input", { class: "input", type: "date", value: r.fim || "", disabled: !pode });
    fim.addEventListener("change", () => alterar("fim", fim.value || null));
    const subitens = h("textarea", { class: "input", rows: Math.min(6, Math.max(2, r.subitens.length + 1)), disabled: !pode, placeholder: "Um por linha" }, r.subitens.join("\n"));
    subitens.addEventListener("input", () => alterar("subitens", subitens.value.split("\n").map((s) => s.trim()).filter(Boolean)));
    const obs = h("textarea", { class: "input", rows: 2, disabled: !pode, maxlength: 4000 }, r.observacoes);
    obs.addEventListener("input", () => alterar("observacoes", obs.value));
    const pessoas = [["", "Principal da empresa"], ...dados.team.map((t) => [t.id, t.name])];
    if (r.responsavel && !dados.team.some((t) => t.id === r.responsavel)) pessoas.push([r.responsavel, "Pessoa fora da equipe"]);
    const card = h(
      "div",
      { class: `card routine${r.ativa ? "" : " paused"}` },
      h(
        "div",
        { class: "routine-head" },
        campoTexto({ valor: r.nome, aoMudar: (v) => alterar("nome", v), desabilitado: !pode, class: "input title-input", placeholder: "Nome da tarefa", maxlength: 160, "aria-label": "Nome da tarefa" }),
        h("label", { class: "switch small" }, ativa, "Ativa"),
        pode
          ? h(
              "button",
              {
                class: "btn btn-sm btn-ghost",
                type: "button",
                title: "Excluir rotina",
                "aria-label": "Excluir rotina",
                onclick: () => {
                  if (!confirm(`Excluir "${r.nome || "rotina sem nome"}"? O histórico do que já foi concluído deixa de aparecer. Para só parar de gerar tarefas, desmarque "Ativa".`)) return;
                  rotinas = rotinas.filter((x) => x !== r);
                  mudou();
                  desenhar();
                },
              },
              icon("trash"),
            )
          : null,
      ),
      h(
        "div",
        { class: "form-grid" },
        h("div", { class: "field span-2" }, h("span", {}, "Repetição"), editorRepeticao(r.repeticao, { desabilitado: !pode, aoMudar: (rec) => alterar("repeticao", rec) })),
        rotulo("Prioridade", campoSelect({ valor: r.prioridade, opcoes: PRIORIDADES_TAREFA, desabilitado: !pode, aoMudar: (v) => alterar("prioridade", v) })),
        rotulo("Responsável", campoSelect({ valor: r.responsavel || "", opcoes: pessoas, desabilitado: !pode, aoMudar: (v) => alterar("responsavel", v || null) })),
        rotulo(r.repeticao.tipo === "unica" ? "Data" : "Começa em", campoData(inicio)),
        r.repeticao.tipo === "unica" ? null : rotulo("Termina em", campoData(fim, { sentido: "futuro", ponta: "fim" }), "Opcional"),
        rotulo("Subitens (checklist da tarefa)", subitens),
        rotulo("Observações / instruções", obs),
      ),
      proximas,
    );
    atualizarProximas();
    return card;
  }

  function desenhar() {
    const visiveis = rotinas.filter((r) => filtro === "todas" || (filtro === "ativas" ? r.ativa : !r.ativa));
    colocar(
      lista,
      visiveis.length
        ? visiveis.map(cartao)
        : h("div", { class: "card" }, vazio(rotinas.length ? "Nenhuma rotina neste filtro" : "Nenhuma rotina cadastrada", pode && !rotinas.length ? "Comece por “Adicionar do padrão” para trazer as tarefas padrão da Fintria." : null)),
    );
  }

  async function salvar() {
    erro.limpar();
    let doc;
    try {
      doc = validarRotinas({ rotinas });
    } catch (e) {
      return erro.mostrar(e.message);
    }
    try {
      const r = await api("/api/tasks", { action: "saveRoutines", company: id, revision: dados.revision, doc });
      dados.revision = r.revision;
      salvo = clonar(doc.rotinas);
      rotinas = clonar(salvo);
      marcar(false);
      desenhar();
      toast("Rotinas salvas.");
    } catch (e) {
      erro.mostrar(e.message);
    }
  }

  desenhar();
}
