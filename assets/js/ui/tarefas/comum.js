// Peças comuns do módulo Tarefas: linha de tarefa, diálogo da tarefa, editor de repetição
// e diálogo de tarefa avulsa.
import { api } from "../../api.js";
import { anexar, colocar, formatDateTime, h, icon, openDialog, toast } from "../../dom.js";
import { campoData } from "../datas.js";
import {
  AJUSTES,
  DIAS_SEMANA,
  PRIORIDADES_TAREFA,
  REGRAS_DIA,
  REPETICOES,
  criarCalendario,
  formatarDataCurta,
  ocorrencias,
  somarDias,
} from "../../shared/tarefas.js";
import { perguntarTempo } from "../barra-tempo.js";
import { campoSelect, rotulo } from "../campos.js";
import { secaoDocumentos } from "./documentos-cliente.js";

export const CORES_PRIORIDADE = { alta: "badge-danger", media: "", baixa: "badge-off" };

// Serviço da precificação ligado a uma tarefa (base do "Tempo real por serviço").
// vazio: "Nenhum", ou, numa rotina que veio de uma tarefa padrão, o serviço dela.
export const nomeServico = (servicos, id) => (id ? servicos.find((s) => s.id === id)?.nome || "Serviço removido" : "");
export function campoServico(servicos, valor, { desabilitado, aoMudar, herdado } = {}) {
  const opcoes = [["", herdado === undefined ? "Nenhum" : herdado ? `Da tarefa padrão: ${nomeServico(servicos, herdado)}` : "Nenhum (a tarefa padrão não tem)"], ...servicos.map((s) => [s.id, s.nome])];
  if (valor && !servicos.some((s) => s.id === valor)) opcoes.push([valor, "Serviço removido da precificação"]);
  return campoSelect({ valor: valor || "", opcoes, desabilitado, aoMudar: (v) => aoMudar(v || null) });
}
export const DICA_SERVICO = "Liga o tempo registrado nesta tarefa ao serviço da tabela de preço (relatório Precificação › Tempo real).";
const rotuloPrioridade = (p) => PRIORIDADES_TAREFA.find(([k]) => k === p)?.[1] || p;
export const nomePessoa = (team, id) => (id ? team.find((t) => t.id === id)?.name || "Pessoa removida" : "Sem responsável");

export const acao = (item, op, value = {}) => api("/api/tasks", { action: "task", company: item.empresaId, routine: item.rotinaId, key: item.chave, op, value });

// Uma tarefa na lista: marcar como feita, abrir detalhes.
export function linhaTarefa(item, { podeEditar, team, mostrarEmpresa = true, mostrarData = false, aoMudar }) {
  const feita = item.situacao === "feita";
  const cb = h("input", { type: "checkbox", checked: feita, disabled: !podeEditar, "aria-label": feita ? "Reabrir tarefa" : "Concluir tarefa" });
  cb.addEventListener("change", async () => {
    cb.disabled = true;
    try {
      if (cb.checked) {
        await acao(item, "complete");
        perguntarTempo(item);
      } else {
        const motivo = await pedirMotivo(item);
        if (motivo === undefined) {
          cb.checked = true;
          return;
        }
        await acao(item, "reopen", { reason: motivo });
      }
      await aoMudar();
    } catch (e) {
      cb.checked = !cb.checked;
      toast(e.message, "error");
    } finally {
      cb.disabled = !podeEditar;
    }
  });
  const sub = item.subitens.length ? `${item.marcados.filter((n) => n < item.subitens.length).length}/${item.subitens.length}` : null;
  return h(
    "li",
    { class: `task task-${item.situacao}` },
    h("label", { class: "task-check" }, cb),
    h(
      "button",
      { class: "task-main", type: "button", onclick: () => abrirTarefa(item, { podeEditar, team, aoMudar }) },
      h("strong", {}, item.nome),
      h(
        "span",
        { class: "task-meta" },
        mostrarEmpresa ? h("span", {}, item.empresa) : null,
        h("span", {}, item.repeticao),
        h("span", {}, nomePessoa(team, item.responsavel)),
      ),
    ),
    h(
      "span",
      { class: "chips task-tags" },
      item.situacao === "atrasada" ? h("span", { class: "badge badge-danger" }, `Atrasada · ${formatarDataCurta(item.data)}`) : mostrarData ? h("span", { class: "badge" }, formatarDataCurta(item.data)) : null,
      item.movida ? h("span", { class: "badge badge-warn", title: `Data prevista: ${formatarDataCurta(item.chave)}` }, "Data alterada") : null,
      item.anexoChegou
        ? h("span", { class: "badge badge-warn", title: "Chegou e-mail com anexo do cliente: confira se é o documento pedido" }, "Conferir anexo")
        : item.aguardandoCliente
          ? h("span", { class: "badge badge-brand", title: "Documento pedido ao cliente" }, "Aguardando cliente")
          : null,
      item.reaberturas ? h("span", { class: "badge badge-warn" }, `Reaberta ${item.reaberturas}×`) : null,
      sub ? h("span", { class: "badge" }, `☑ ${sub}`) : null,
      item.prioridade !== "media" ? h("span", { class: `badge ${CORES_PRIORIDADE[item.prioridade]}` }, rotuloPrioridade(item.prioridade)) : null,
    ),
  );
}

// Conclui várias ocorrências de uma vez (com confirmação).
async function concluirVarias(itens, pergunta, aoMudar) {
  if (!confirm(pergunta)) return false;
  const r = await api("/api/tasks", { action: "completeMany", items: itens.map((i) => ({ company: i.empresaId, routine: i.rotinaId, key: i.chave })) });
  toast(`${r.completed} tarefa${r.completed === 1 ? "" : "s"} concluída${r.completed === 1 ? "" : "s"}.`);
  await aoMudar();
  return true;
}

// Atrasadas da mesma rotina numa linha só ("Conciliar banco · 12 atrasadas desde 24/11"),
// com os dias à mostra ao clicar. Uma só atrasada continua como linha comum.
function pacoteAtrasadas(itens, opcoes) {
  if (itens.length === 1) return linhaTarefa(itens[0], opcoes);
  const { podeEditar, team, mostrarEmpresa = true, aoMudar } = opcoes;
  const p = itens[0];
  const dias = h("ul", { class: "task-list task-sub", hidden: true }, itens.map((i) => linhaTarefa(i, { ...opcoes, mostrarEmpresa: false })));
  const cb = h("input", { type: "checkbox", disabled: !podeEditar, "aria-label": `Concluir as ${itens.length} atrasadas` });
  cb.addEventListener("change", async () => {
    cb.disabled = true;
    try {
      if (!(await concluirVarias(itens, `Concluir as ${itens.length} ocorrências atrasadas de "${p.nome}"?`, aoMudar))) cb.checked = false;
    } catch (e) {
      cb.checked = false;
      toast(e.message, "error");
    } finally {
      cb.disabled = !podeEditar;
    }
  });
  const abrir = h(
    "button",
    {
      class: "task-main",
      type: "button",
      "aria-expanded": "false",
      onclick: () => {
        dias.hidden = !dias.hidden;
        abrir.setAttribute("aria-expanded", String(!dias.hidden));
      },
    },
    h("strong", {}, p.nome),
    h(
      "span",
      { class: "task-meta" },
      mostrarEmpresa ? h("span", {}, p.empresa) : null,
      h("span", {}, p.repeticao),
      h("span", {}, nomePessoa(team, p.responsavel)),
      h("span", { class: "task-pack-hint" }, "ver os dias", icon("chevron")),
    ),
  );
  return h(
    "li",
    { class: "task-pack" },
    h(
      "div",
      { class: "task task-atrasada" },
      h("label", { class: "task-check", title: "Concluir todas" }, cb),
      abrir,
      h(
        "span",
        { class: "chips task-tags" },
        h("span", { class: "badge badge-danger" }, `${itens.length} atrasadas · desde ${formatarDataCurta(itens[0].data)}`),
        p.prioridade !== "media" ? h("span", { class: `badge ${CORES_PRIORIDADE[p.prioridade]}` }, rotuloPrioridade(p.prioridade)) : null,
      ),
    ),
    dias,
  );
}

// Junta as atrasadas por empresa + rotina, na ordem da mais antiga.
function agruparPorRotina(itens) {
  const grupos = new Map();
  for (const i of [...itens].sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : 0))) {
    const k = `${i.empresaId}|${i.rotinaId}`;
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(i);
  }
  return [...grupos.values()];
}

// Grupo de tarefas com título e, opcionalmente, "Finalizar todas".
// agrupar: atrasadas da mesma rotina numa linha só. recolhido: começa fechado (ex.: concluídas).
export function grupoTarefas(titulo, itens, opcoes, { finalizarTodas = false, agrupar = false, recolhido = false } = {}) {
  if (!itens.length) return null;
  const abertas = itens.filter((i) => i.situacao !== "feita");
  const botao =
    finalizarTodas && opcoes.podeEditar && abertas.length > 1
      ? h(
          "button",
          {
            class: "btn btn-sm",
            type: "button",
            onclick: async (e) => {
              e.preventDefault();
              e.target.disabled = true;
              try {
                if (!(await concluirVarias(abertas, `Concluir as ${abertas.length} tarefas de "${titulo}"?`, opcoes.aoMudar))) e.target.disabled = false;
              } catch (ex) {
                toast(ex.message, "error");
                e.target.disabled = false;
              }
            },
          },
          "Finalizar todas",
        )
      : null;
  const linhas = agrupar ? agruparPorRotina(itens).map((g) => pacoteAtrasadas(g, opcoes)) : itens.map((i) => linhaTarefa(i, opcoes));
  const cabeca = h("h3", {}, titulo, h("span", { class: "count" }, String(itens.length)));
  if (recolhido)
    return h(
      "details",
      { class: "task-group" },
      h("summary", { class: "task-group-head" }, cabeca, h("span", { class: "muted small" }, "mostrar")),
      h("ul", { class: "task-list" }, linhas),
    );
  return h("section", { class: "task-group" }, h("div", { class: "task-group-head" }, cabeca, botao), h("ul", { class: "task-list" }, linhas));
}

// As três partes de uma lista de tarefas: atrasadas (agrupadas), do dia e concluídas (recolhidas).
export function blocosTarefas(itens, opcoes, { tituloDia = "Do dia" } = {}) {
  const atrasadas = itens.filter((i) => i.situacao === "atrasada");
  const doDia = itens.filter((i) => i.situacao !== "feita" && i.situacao !== "atrasada");
  const feitas = itens.filter((i) => i.situacao === "feita");
  return [
    grupoTarefas("Atrasadas", atrasadas, opcoes, { finalizarTodas: true, agrupar: true }),
    grupoTarefas(tituloDia, doDia, opcoes, { finalizarTodas: true }),
    grupoTarefas("Concluídas", feitas, opcoes, { recolhido: true }),
  ];
}

function pedirMotivo(item) {
  return openDialog((close) => {
    const texto = h("textarea", { class: "input", rows: 3, maxlength: 500, placeholder: "Ex.: faltou conciliar uma conta" });
    const form = h(
      "form",
      { class: "dialog", method: "dialog" },
      h("div", { class: "dialog-head" }, h("h2", {}, "Reabrir tarefa"), h("p", { class: "muted small" }, item.nome)),
      h("div", { class: "dialog-body" }, rotulo("Motivo da reabertura", texto, "Ajuda a acompanhar o retrabalho.")),
      h(
        "div",
        { class: "dialog-foot" },
        h("button", { class: "btn", type: "button", onclick: () => close(undefined) }, "Cancelar"),
        h("button", { class: "btn btn-primary", type: "submit" }, "Reabrir"),
      ),
    );
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      close(texto.value.trim());
    });
    return form;
  });
}

// Detalhes da tarefa: subitens, concluir/reabrir, mudar a data.
export async function abrirTarefa(item, { podeEditar, team, aoMudar }) {
  let mudou = false;
  let marcados = new Set(item.marcados);
  const erro = h("div", { class: "alert alert-error", hidden: true });
  const falhar = (e) => {
    erro.textContent = e.message;
    erro.hidden = false;
  };
  await openDialog((close) => {
    const subitens = item.subitens.length
      ? h(
          "div",
          { class: "check-list" },
          item.subitens.map((s, n) => {
            const cb = h("input", { type: "checkbox", checked: marcados.has(n), disabled: !podeEditar });
            cb.addEventListener("change", async () => {
              cb.checked ? marcados.add(n) : marcados.delete(n);
              try {
                await acao(item, "checks", { checks: [...marcados] });
                mudou = true;
              } catch (e) {
                falhar(e);
              }
            });
            return h("label", { class: "switch" }, cb, s);
          }),
        )
      : null;
    const novaData = h("input", { class: "input", type: "date", value: item.data, min: somarDias(item.chave, -366), max: somarDias(item.chave, 366) });
    const mover = async (to) => {
      try {
        await acao(item, "move", { to });
        mudou = true;
        close();
      } catch (e) {
        falhar(e);
      }
    };
    const feita = item.situacao === "feita";
    const principal = h(
      "button",
      {
        class: `btn ${feita ? "" : "btn-primary"}`,
        type: "button",
        disabled: !podeEditar,
        // A janela abre com o foco na ação principal, e não no campo de data.
        autofocus: true,
        onclick: async () => {
          try {
            if (feita) {
              const motivo = await pedirMotivo(item);
              if (motivo === undefined) return;
              await acao(item, "reopen", { reason: motivo });
            } else {
              await acao(item, "complete", { checks: [...marcados] });
              queueMicrotask(() => perguntarTempo(item));
            }
            mudou = true;
            close();
          } catch (e) {
            falhar(e);
          }
        },
      },
      feita ? "Reabrir" : "Concluir",
    );
    return h(
      "div",
      { class: "dialog" },
      h(
        "div",
        { class: "dialog-head" },
        h("h2", {}, item.nome),
        h("p", { class: "muted small" }, `${item.empresa} · ${item.repeticao}`),
      ),
      h(
        "div",
        { class: "dialog-body" },
        erro,
        h(
          "dl",
          { class: "kv" },
          h("dt", {}, "Data"),
          h("dd", {}, formatarDataCurta(item.data), item.movida ? h("span", { class: "muted small" }, ` (prevista: ${formatarDataCurta(item.chave)})`) : null),
          h("dt", {}, "Responsável"),
          h("dd", {}, nomePessoa(team, item.responsavel)),
          h("dt", {}, "Prioridade"),
          h("dd", {}, rotuloPrioridade(item.prioridade)),
          feita ? [h("dt", {}, "Concluída"), h("dd", {}, `${formatDateTime(item.feitaEm)}${item.feitaPor ? ` por ${item.feitaPor}` : ""}`)] : null,
          item.reaberturas ? [h("dt", {}, "Reaberturas"), h("dd", {}, String(item.reaberturas))] : null,
        ),
        item.observacoes ? h("div", { class: "formula pre" }, item.observacoes) : null,
        item.procedimento ? h("a", { class: "btn btn-sm", href: item.procedimento, target: "_blank", rel: "noopener noreferrer" }, icon("external"), "Ver procedimento") : null,
        subitens ? h("div", { class: "stack-sm" }, h("strong", {}, "Subitens"), subitens) : null,
        secaoDocumentos(item, {
          podeEditar,
          falhar,
          pronto: () => {
            mudou = true;
            close();
          },
        }),
        podeEditar && !feita
          ? h(
              "div",
              { class: "subcard" },
              h("strong", {}, "Antecipar ou adiar"),
              h(
                "div",
                { class: "row" },
                campoData(novaData),
                h("button", { class: "btn btn-sm", type: "button", onclick: () => novaData.value && mover(novaData.value) }, "Mudar data"),
                item.movida ? h("button", { class: "btn btn-sm btn-ghost", type: "button", onclick: () => mover(null) }, "Voltar à data prevista") : null,
              ),
            )
          : null,
      ),
      h("div", { class: "dialog-foot" }, h("button", { class: "btn", type: "button", onclick: () => close() }, "Fechar"), principal),
    );
  });
  if (mudou) await aoMudar();
}

// --------------------------------------------------------------- repetição ---
export function editorRepeticao(inicial, { aoMudar, desabilitado, semUnica = false }) {
  let rec = { ...inicial };
  const caixa = h("div", { class: "rec-editor" });
  const mudar = (novo) => {
    rec = novo;
    aoMudar(rec);
  };
  function desenhar() {
    const tipos = semUnica ? REPETICOES.filter(([k]) => k !== "unica") : REPETICOES;
    const tipo = campoSelect({
      valor: rec.tipo,
      opcoes: tipos,
      desabilitado,
      "aria-label": "Repetição",
      aoMudar: (t) => {
        const base = { tipo: t };
        if (t === "diaria") base.diasUteis = true;
        if (t === "semanal" || t === "quinzenal") Object.assign(base, { diasSemana: rec.diasSemana?.length ? rec.diasSemana : [1], ajuste: "postergar" });
        if (["mensal", "trimestral", "semestral", "anual"].includes(t)) Object.assign(base, { regraDia: rec.regraDia || "fixo", dia: rec.dia || 5, ajuste: rec.ajuste || "postergar" });
        mudar(base);
        desenhar();
      },
    });
    const extra = [];
    if (rec.tipo === "diaria") {
      const cb = h("input", { type: "checkbox", checked: rec.diasUteis !== false, disabled: desabilitado });
      cb.addEventListener("change", () => mudar({ ...rec, diasUteis: cb.checked }));
      extra.push(h("label", { class: "switch small" }, cb, "Só em dias úteis"));
    }
    if (rec.tipo === "semanal" || rec.tipo === "quinzenal") {
      extra.push(
        h(
          "div",
          { class: "dias-semana", role: "group", "aria-label": "Dias da semana" },
          DIAS_SEMANA.map((nome, d) => {
            const cb = h("input", { type: "checkbox", checked: (rec.diasSemana || []).includes(d), disabled: desabilitado });
            cb.addEventListener("change", () => {
              const dias = new Set(rec.diasSemana || []);
              cb.checked ? dias.add(d) : dias.delete(d);
              mudar({ ...rec, diasSemana: [...dias].sort() });
            });
            return h("label", {}, cb, h("span", {}, nome));
          }),
        ),
      );
    }
    if (["mensal", "trimestral", "semestral", "anual"].includes(rec.tipo)) {
      const regra = campoSelect({
        valor: rec.regraDia || "fixo",
        opcoes: REGRAS_DIA,
        desabilitado,
        "aria-label": "Regra do dia",
        aoMudar: (v) => {
          const novo = { ...rec, regraDia: v };
          if (v === "fixo" || v === "util") novo.dia = Math.min(novo.dia || 5, v === "util" ? 22 : 31);
          mudar(novo);
          desenhar();
        },
      });
      extra.push(regra);
      if (rec.regraDia === "fixo" || rec.regraDia === "util" || !rec.regraDia) {
        const dia = h("input", { class: "input num dia", type: "number", min: 1, max: rec.regraDia === "util" ? 22 : 31, value: rec.dia || 1, disabled: desabilitado, "aria-label": "Dia" });
        dia.addEventListener("input", () => mudar({ ...rec, dia: Number(dia.value) }));
        extra.push(h("label", { class: "row nowrap small" }, rec.regraDia === "util" ? "Nº do dia útil" : "Dia", dia));
      }
    }
    if (rec.ajuste && (rec.tipo === "semanal" || rec.tipo === "quinzenal" || rec.regraDia === "fixo")) {
      extra.push(
        campoSelect({ valor: rec.ajuste, opcoes: AJUSTES.map(([k, t]) => [k, `Se não for dia útil: ${t.toLowerCase()}`]), desabilitado, "aria-label": "Dia não útil", aoMudar: (v) => mudar({ ...rec, ajuste: v }) }),
      );
    }
    colocar(caixa, tipo, extra);
  }
  desenhar();
  return caixa;
}

// Próximas datas de uma rotina, para conferência na edição.
export function proximasDatas(rotina, config, hoje, n = 4) {
  try {
    const cal = criarCalendario(config);
    const de = rotina.inicio > hoje ? rotina.inicio : hoje;
    const lista = ocorrencias(rotina, de, somarDias(de, 400), cal).slice(0, n);
    return lista.length ? lista.map((o) => formatarDataCurta(o.data)).join(" · ") : "Nenhuma data a partir de hoje.";
  } catch {
    return "";
  }
}

// ------------------------------------------------------------ setores ---
// Setor = perfil de acesso. Quem não vê todos os setores só escolhe o seu (ou "Todos os setores").
// d: {sectors, mySector, seesAllSectors} (vindos de /api/tasks); seesAllSectors ausente = todos.
export function opcoesSetor(d, vazio = "Todos os setores") {
  const lista = (d.sectors || []).filter((s) => d.seesAllSectors !== false || s.id === d.mySector);
  return [["", vazio], ...lista.map((s) => [s.id, s.name])];
}
export const nomeSetor = (d, id) => (id ? (d.sectors || []).find((s) => s.id === id)?.name || "Setor excluído" : "Todos os setores");

// ------------------------------------------------------------ tarefa avulsa ---
export async function novaAvulsa({ empresas, team, empresaFixa, hoje, setores = {} }) {
  return openDialog((close) => {
    const erro = h("div", { class: "alert alert-error", hidden: true });
    const empresa = empresaFixa
      ? null
      : h("select", { class: "input", required: true }, h("option", { value: "" }, "Escolha a empresa"), empresas.map((e) => h("option", { value: e.id }, e.name)));
    const nome = h("input", { class: "input", required: true, maxlength: 160 });
    const data = h("input", { class: "input", type: "date", required: true, value: hoje });
    const prioridade = h("select", { class: "input" }, PRIORIDADES_TAREFA.map(([k, t]) => h("option", { value: k, selected: k === "media" }, t)));
    const responsavel = h("select", { class: "input" }, h("option", { value: "" }, "Principal da empresa"), team.map((t) => h("option", { value: t.id }, t.name)));
    const obs = h("textarea", { class: "input", rows: 3, maxlength: 4000 });
    let setor = setores.mySector || "";
    const campoSetor = campoSelect({ valor: setor, opcoes: opcoesSetor(setores), aoMudar: (v) => (setor = v) });
    const salvar = h("button", { class: "btn btn-primary", type: "submit" }, "Criar tarefa");
    const form = h(
      "form",
      { class: "dialog" },
      h("div", { class: "dialog-head" }, h("h2", {}, "Nova tarefa avulsa"), h("p", { class: "muted small" }, empresaFixa ? empresaFixa.name : "Acontece uma vez, na data escolhida.")),
      h(
        "div",
        { class: "dialog-body" },
        erro,
        empresa ? rotulo("Empresa", empresa) : null,
        rotulo("O que fazer", nome),
        h("div", { class: "two" }, rotulo("Data", campoData(data)), rotulo("Prioridade", prioridade)),
        h("div", { class: "two" }, rotulo("Responsável", responsavel), rotulo("Setor", campoSetor, "Quem vê a tarefa.")),
        rotulo("Observações", obs),
      ),
      h("div", { class: "dialog-foot" }, h("button", { class: "btn", type: "button", onclick: () => close() }, "Cancelar"), salvar),
    );
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      salvar.disabled = true;
      try {
        await api("/api/tasks", {
          action: "addTask",
          company: empresaFixa ? empresaFixa.id : empresa.value,
          task: { nome: nome.value, inicio: data.value, prioridade: prioridade.value, responsavel: responsavel.value || null, setor: setor || null, observacoes: obs.value, repeticao: { tipo: "unica" } },
        });
        toast("Tarefa criada.");
        close(true);
      } catch (ex) {
        erro.textContent = ex.message;
        erro.hidden = false;
        salvar.disabled = false;
      }
    });
    return form;
  });
}

// Navegação de datas (‹ data ›, Hoje).
// sentido: quais atalhos de data aparecem ("ambos", "passado" ou "futuro").
export function navegadorData(data, hoje, aoMudar, formatar, sentido = "ambos") {
  const input = h("input", { class: "input", type: "date", value: data, "aria-label": "Escolher data" });
  input.addEventListener("change", () => input.value && aoMudar(input.value));
  return h(
    "div",
    { class: "row nowrap date-nav" },
    h("button", { class: "btn btn-sm", type: "button", "aria-label": "Dia anterior", onclick: () => aoMudar(somarDias(data, -1)) }, "‹"),
    h("strong", { class: "date-title" }, formatar(data)),
    h("button", { class: "btn btn-sm", type: "button", "aria-label": "Próximo dia", onclick: () => aoMudar(somarDias(data, 1)) }, "›"),
    data !== hoje ? h("button", { class: "btn btn-sm btn-ghost", type: "button", onclick: () => aoMudar(hoje) }, "Hoje") : null,
    campoData(input, { sentido }),
  );
}

export const vazio = (titulo, texto, iconName = "check") =>
  h("div", { class: "empty" }, h("div", { class: "icon" }, icon(iconName)), h("h2", {}, titulo), texto ? h("p", {}, texto) : null);

export { anexar };
