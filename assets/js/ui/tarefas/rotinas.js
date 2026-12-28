// Rotinas da empresa: o que se repete, quando e com quem. Lista compacta; cada rotina é editada
// numa janela ("Aplicar") e a barra salva tudo de uma vez (com revisão).
import { api } from "../../api.js";
import { colocar, h, icon, openDialog, registrarPendencias, toast } from "../../dom.js";
import { campoData } from "../datas.js";
import { PRIORIDADES_TAREFA, descreverRepeticao, novoIdTarefa, validarRotinas } from "../../shared/tarefas.js";
import { barraSalvar, clonar, erroBox } from "../comum.js";
import { campoSelect, campoTexto, rotulo } from "../campos.js";
import { CORES_PRIORIDADE, DICA_SERVICO, campoServico, editorRepeticao, nomeServico, nomeSetor, opcoesSetor, proximasDatas, vazio } from "./comum.js";

// Aba Rotinas da empresa (o cabeçalho com o nome e as abas vem de empresa.js).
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
    h(
      "div",
      { class: "section-head" },
      h(
        "div",
        {},
        h("h2", {}, "O que esta empresa faz e quando"),
        h("p", { class: "muted" }, "Tarefas que se repetem e as avulsas cadastradas. Cada rotina gera as tarefas do dia nas datas certas."),
      ),
      pode
        ? h(
            "div",
            { class: "row" },
            h("button", { class: "btn btn-sm", type: "button", onclick: doPadrao }, icon("download"), "Adicionar do padrão"),
            h("button", { class: "btn btn-primary btn-sm", type: "button", onclick: () => editar(null) }, icon("plus"), "Nova rotina"),
          )
        : null,
    ),
    erro.el,
    h("div", { class: "row" }, filtros, h("span", { class: "muted small" }, "Sem responsável definido, a tarefa fica com o responsável principal da empresa.")),
    lista,
    barra,
  );

  const servicoDoModelo = (id) => dados.templates.find((m) => m.id === id)?.servico || null;
  const servicoEfetivo = (r) => r.servico || (r.modelo ? servicoDoModelo(r.modelo) : null);
  const setorDoModelo = (id) => dados.templates.find((m) => m.id === id)?.setor || null;
  const setorEfetivo = (r) => r.setor || (r.modelo ? setorDoModelo(r.modelo) : null);

  function nova(modelo) {
    return {
      id: novoIdTarefa(),
      modelo: modelo?.id || null,
      servico: null, // vazio = segue o serviço da tarefa padrão
      setor: modelo ? null : dados.mySector || null, // vazio = segue o setor da tarefa padrão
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

  // Formulário de uma rotina (usado na janela). Altera só o rascunho recebido.
  function formulario(r) {
    const proximas = h("p", { class: "muted small" });
    const atualizarProximas = () => (proximas.textContent = r.ativa ? `Próximas: ${proximasDatas(r, dados.config, hoje) || "—"}` : "Pausada: não gera tarefas.");
    const alterar = (campo, v) => {
      r[campo] = v;
      atualizarProximas();
    };
    const ativa = h("input", { type: "checkbox", checked: r.ativa, disabled: !pode });
    ativa.addEventListener("change", () => alterar("ativa", ativa.checked));
    const inicio = h("input", { class: "input", type: "date", value: r.inicio, disabled: !pode, required: true });
    inicio.addEventListener("change", () => inicio.value && alterar("inicio", inicio.value));
    const fim = h("input", { class: "input", type: "date", value: r.fim || "", disabled: !pode });
    fim.addEventListener("change", () => alterar("fim", fim.value || null));
    const subitens = h("textarea", { class: "input", rows: Math.min(6, Math.max(3, r.subitens.length + 1)), disabled: !pode, placeholder: "Um por linha" }, r.subitens.join("\n"));
    subitens.addEventListener("input", () => alterar("subitens", subitens.value.split("\n").map((x) => x.trim()).filter(Boolean)));
    const obs = h("textarea", { class: "input", rows: 3, disabled: !pode, maxlength: 4000 }, r.observacoes);
    obs.addEventListener("input", () => alterar("observacoes", obs.value));
    const pessoas = [["", "Principal da empresa"], ...dados.team.map((t) => [t.id, t.name])];
    if (r.responsavel && !dados.team.some((t) => t.id === r.responsavel)) pessoas.push([r.responsavel, "Pessoa fora da equipe"]);
    const datas = h("div", { class: "two" });
    const desenharDatas = () =>
      colocar(
        datas,
        rotulo(r.repeticao.tipo === "unica" ? "Data" : "Começa em", campoData(inicio)),
        r.repeticao.tipo === "unica" ? h("span") : rotulo("Termina em", campoData(fim, { sentido: "futuro", ponta: "fim" }), "Opcional"),
      );
    desenharDatas();
    const nome = campoTexto({ valor: r.nome, aoMudar: (v) => alterar("nome", v), desabilitado: !pode, placeholder: "Ex.: Conciliar banco", maxlength: 160, required: true });
    atualizarProximas();
    return {
      nome,
      corpo: [
        h("div", { class: "row between" }, h("label", { class: "field grow" }, h("span", {}, "Nome da tarefa"), nome), h("label", { class: "switch small" }, ativa, "Ativa")),
        h("div", { class: "field" }, h("span", {}, "Repetição"), editorRepeticao(r.repeticao, { desabilitado: !pode, aoMudar: (rec) => (alterar("repeticao", rec), desenharDatas()) })),
        h(
          "div",
          { class: "two" },
          rotulo("Prioridade", campoSelect({ valor: r.prioridade, opcoes: PRIORIDADES_TAREFA, desabilitado: !pode, aoMudar: (v) => alterar("prioridade", v) })),
          rotulo("Responsável", campoSelect({ valor: r.responsavel || "", opcoes: pessoas, desabilitado: !pode, aoMudar: (v) => alterar("responsavel", v || null) })),
        ),
        h(
          "div",
          { class: "two" },
          rotulo("Serviço da precificação", campoServico(dados.services || [], r.servico, { desabilitado: !pode, herdado: r.modelo ? servicoDoModelo(r.modelo) : undefined, aoMudar: (v) => alterar("servico", v) }), DICA_SERVICO),
          rotulo(
            "Setor",
            campoSelect({ valor: r.setor || "", opcoes: opcoesSetor(dados, r.modelo ? `Igual à tarefa padrão (${nomeSetor(dados, setorDoModelo(r.modelo))})` : "Todos os setores"), desabilitado: !pode, aoMudar: (v) => alterar("setor", v || null) }),
            "Só quem é do setor vê a tarefa (administradores e gestores veem todas).",
          ),
        ),
        datas,
        rotulo(
          "Procedimento (link da página no Notion)",
          campoTexto({ valor: r.procedimento || "", type: "url", maxlength: 1000, desabilitado: !pode, placeholder: (r.modelo && dados.templates.find((m) => m.id === r.modelo)?.procedimento) || "https://", aoMudar: (v) => alterar("procedimento", v.trim()) }),
          r.modelo ? "Vazio = usa o procedimento da tarefa padrão." : "Aparece como \"Ver procedimento\" ao abrir a tarefa.",
        ),
        rotulo("Subitens (checklist da tarefa)", subitens),
        rotulo("Observações / instruções", obs),
        proximas,
      ],
    };
  }

  // Abre a janela de edição. Aplicar leva o rascunho para a lista (salvar fica na barra).
  async function editar(original) {
    const rascunho = clonar(original || nova());
    const form = formulario(rascunho);
    const ok = await openDialog((close) => {
      const aviso = h("div", { class: "alert alert-error", role: "alert", hidden: true });
      return h(
        "div",
        { class: "dialog dialog-wide" },
        h("div", { class: "dialog-head" }, h("h2", {}, original ? "Editar rotina" : "Nova rotina"), h("p", { class: "muted small" }, dados.company.name)),
        h("div", { class: "dialog-body" }, ...form.corpo, aviso),
        h(
          "div",
          { class: "dialog-foot" },
          h("button", { class: "btn", type: "button", onclick: () => close(false) }, pode ? "Cancelar" : "Fechar"),
          pode
            ? h(
                "button",
                {
                  class: "btn btn-primary",
                  type: "button",
                  onclick: () => {
                    if (!rascunho.nome.trim()) {
                      aviso.textContent = "Informe o nome da tarefa.";
                      aviso.hidden = false;
                      return form.nome.focus();
                    }
                    close(true);
                  },
                },
                "Aplicar",
              )
            : null,
        ),
      );
    });
    if (!ok) return;
    if (original) Object.assign(original, rascunho);
    else rotinas.unshift(rascunho);
    mudou();
    desenhar();
    toast("Alteração aplicada. Clique em Salvar para gravar.");
  }

  function linha(r) {
    const ativa = h("input", { type: "checkbox", checked: r.ativa, disabled: !pode, "aria-label": r.ativa ? "Pausar rotina" : "Ativar rotina", title: r.ativa ? "Ativa (desmarque para pausar)" : "Pausada" });
    ativa.addEventListener("change", () => {
      r.ativa = ativa.checked;
      mudou();
      desenhar();
    });
    const resp = r.responsavel ? dados.team.find((t) => t.id === r.responsavel)?.name || "Pessoa fora da equipe" : "Principal da empresa";
    const prioridade = PRIORIDADES_TAREFA.find(([k]) => k === r.prioridade)?.[1] || r.prioridade;
    return h(
      "li",
      { class: `rot-row${r.ativa ? "" : " paused"}` },
      h("label", { class: "rot-check" }, ativa),
      h(
        "button",
        { class: "rot-main", type: "button", onclick: () => editar(r) },
        h("strong", {}, r.nome || "Sem nome"),
        h(
          "span",
          {},
          [descreverRepeticao(r.repeticao), resp, nomeSetor(dados, setorEfetivo(r)), servicoEfetivo(r) ? `Serviço: ${nomeServico(dados.services || [], servicoEfetivo(r))}` : null, r.subitens.length ? `${r.subitens.length} subite${r.subitens.length > 1 ? "ns" : "m"}` : null].filter(Boolean).join(" · "),
        ),
        h("small", {}, r.ativa ? `Próximas: ${proximasDatas(r, dados.config, hoje) || "—"}` : "Pausada: não gera tarefas."),
      ),
      h("span", { class: `badge ${CORES_PRIORIDADE[r.prioridade] || ""}` }, prioridade),
      h(
        "div",
        { class: "row nowrap" },
        h("button", { class: "btn btn-sm", type: "button", onclick: () => editar(r) }, icon("edit"), pode ? "Editar" : "Ver"),
        pode
          ? h(
              "button",
              {
                class: "btn btn-sm btn-ghost",
                type: "button",
                title: "Excluir rotina",
                "aria-label": `Excluir ${r.nome}`,
                onclick: () => {
                  if (!confirm(`Excluir "${r.nome || "rotina sem nome"}"? O histórico do que já foi concluído deixa de aparecer. Para só parar de gerar tarefas, desmarque a caixa da rotina (pausar).`)) return;
                  rotinas = rotinas.filter((x) => x !== r);
                  mudou();
                  desenhar();
                },
              },
              icon("trash"),
            )
          : null,
      ),
    );
  }

  function desenhar() {
    const visiveis = rotinas.filter((r) => filtro === "todas" || (filtro === "ativas" ? r.ativa : !r.ativa));
    colocar(
      lista,
      visiveis.length
        ? h("div", { class: "card" }, h("ul", { class: "rot-list" }, visiveis.map(linha)))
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
