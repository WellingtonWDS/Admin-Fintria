// Configurações de tarefas: regras, feriados, tarefas padrão e checklist padrão.
// Só administradores e gestores (com edição em Tarefas) alteram.
import { api } from "../../api.js";
import { colocar, h, icon, openDialog, registrarPendencias, toast } from "../../dom.js";
import { PRIORIDADES_TAREFA, descreverRepeticao, feriadosDoAno, formatarDataCurta, novoIdTarefa, validarConfig } from "../../shared/tarefas.js";
import { barraSalvar, clonar, erroBox, infoAtualizacao } from "../comum.js";
import { campoSelect, campoTexto, rotulo } from "../campos.js";
import { CORES_PRIORIDADE, DICA_SERVICO, campoServico, editorRepeticao, nomeServico, nomeSetor, opcoesSetor } from "./comum.js";

const slug = (t) =>
  t
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 30) || "item";

export async function renderConfig(ctx) {
  const { area } = ctx;
  let [dados, relogio] = await Promise.all([api("/api/tasks?view=config"), api("/api/time?view=current")]);
  const pode = dados.canManage;
  const servicos = () => dados.services || [];
  let salvo = clonar(dados.doc);
  let doc = clonar(salvo);
  // Cronômetro (outra API): rascunho próprio, salvo pela mesma barra.
  let relogioSalvo = { ...relogio.settings };
  let rel = { ...relogioSalvo };
  const relogioMudou = () => rel.maxHours !== relogioSalvo.maxHours || rel.startOnEnter !== relogioSalvo.startOnEnter || rel.perTask !== relogioSalvo.perTask;
  const cronometro = h("div");
  let ano = Number(dados.today.slice(0, 4));
  const erro = erroBox();
  const corpo = h("div", { class: "stack" });
  // Seções (uma por vez); a barra salva tudo junto.
  const SECOES = [
    ["modelos", "Tarefas padrão"],
    ["checklist", "Checklist padrão"],
    ["feriados", "Feriados"],
    ["regras", "Regras e cronômetro"],
  ];
  let secao = sessionStorage.getItem("fintria.tarefas.config") || "modelos";
  if (!SECOES.some(([k]) => k === secao)) secao = "modelos";
  const navSecoes = h("div", { class: "seg", role: "radiogroup", "aria-label": "Seção" });

  const { barra, marcar, sujo } = barraSalvar({
    podeEditar: pode,
    info: infoAtualizacao(dados.updatedBy, dados.updatedAt),
    aoSalvar: salvar,
    aoDescartar: () => {
      doc = clonar(salvo);
      rel = { ...relogioSalvo };
      marcar(false);
      desenhar();
    },
  });
  registrarPendencias(sujo);
  const mudou = (redesenhar = false) => {
    marcar(true);
    if (redesenhar) desenhar();
  };

  colocar(
    area,
    pode ? null : h("div", { class: "alert alert-warn" }, "Somente administradores e gestores alteram estas configurações."),
    navSecoes,
    erro.el,
    corpo,
    barra,
  );

  const caixa = (campo, texto, dica) => {
    const cb = h("input", { type: "checkbox", checked: doc[campo] === true || (doc[campo] !== false && ["carnaval", "corpusChristi"].includes(campo)), disabled: !pode });
    cb.addEventListener("change", () => {
      doc[campo] = cb.checked;
      mudou(true);
    });
    return h("label", { class: "perm" }, h("div", {}, h("strong", {}, texto), dica ? h("span", { class: "hint" }, dica) : null), cb);
  };

  // Cronômetro: mesmas regras de antes, agora salvas pela barra junto com o resto.
  function secaoCronometro() {
    const horas = h("input", { class: "input num", type: "number", min: 1, max: 24, value: rel.maxHours, disabled: !pode, style: "max-width:100px" });
    const entrar = h("input", { type: "checkbox", checked: rel.startOnEnter, disabled: !pode });
    const tarefa = h("input", { type: "checkbox", checked: rel.perTask, disabled: !pode });
    horas.addEventListener("input", () => ((rel.maxHours = Number(horas.value)), mudou()));
    entrar.addEventListener("change", () => ((rel.startOnEnter = entrar.checked), mudou()));
    tarefa.addEventListener("change", () => ((rel.perTask = tarefa.checked), mudou()));
    return h(
      "div",
      { class: "card" },
      h("div", { class: "card-head" }, h("div", {}, h("h2", {}, "Cronômetro"), h("p", { class: "muted small" }, "Como o tempo de cada empresa é marcado."))),
      h(
        "div",
        { class: "card-body" },
        h(
          "div",
          { class: "perm-list" },
          h("label", { class: "perm" }, h("div", {}, h("strong", {}, "Iniciar ao entrar na empresa"), h("span", { class: "hint" }, "Abre o cronômetro ao entrar no ambiente da empresa, se a pessoa não tiver outro aberto.")), entrar),
          h("label", { class: "perm" }, h("div", {}, h("strong", {}, "Tempo por tarefa"), h("span", { class: "hint" }, "Permite escolher a tarefa em que se está trabalhando; trocar de tarefa divide o tempo.")), tarefa),
          h(
            "label",
            { class: "perm" },
            h("div", {}, h("strong", {}, "Encerrar cronômetro esquecido após"), h("span", { class: "hint" }, "Sessões abertas por mais tempo, ou desde o dia anterior, são encerradas e ficam marcadas para revisão.")),
            h("span", { class: "row nowrap" }, horas, "horas"),
          ),
        ),
      ),
    );
  }

  function secaoRegras() {
    const dias = h("input", { class: "input num", type: "number", min: 1, max: 365, value: doc.diasAtraso, disabled: !pode, style: "max-width:100px" });
    dias.addEventListener("input", () => {
      doc.diasAtraso = Number(dias.value);
      mudou();
    });
    return h(
      "div",
      { class: "card" },
      h("div", { class: "card-head" }, h("div", {}, h("h2", {}, "Regras"), h("p", { class: "muted small" }, "Valem para todas as empresas."))),
      h(
        "div",
        { class: "card-body stack" },
        h(
          "div",
          { class: "perm-list" },
          caixa("diariasNaoAtrasam", "Tarefas diárias não ficam atrasadas", "Se não forem feitas no dia, somem da lista no dia seguinte."),
          h("label", { class: "perm" }, h("div", {}, h("strong", {}, "Mostrar atrasadas dos últimos"), h("span", { class: "hint" }, "Dias para trás considerados na lista de atrasadas.")), h("span", { class: "row nowrap" }, dias, "dias")),
        ),
      ),
    );
  }

  function secaoFeriados() {
    const nacionais = feriadosDoAno(ano, doc);
    const linhas = doc.feriados.map((f, n) => {
      const data = h("input", { class: "input", type: "date", value: f.data, disabled: !pode, "aria-label": "Data" });
      data.addEventListener("change", () => {
        f.data = data.value;
        mudou(true);
      });
      const anual = h("input", { type: "checkbox", checked: f.anual, disabled: !pode });
      anual.addEventListener("change", () => {
        f.anual = anual.checked;
        mudou(true);
      });
      return h(
        "div",
        { class: "holiday-row" },
        data,
        campoTexto({ valor: f.nome, desabilitado: !pode, placeholder: "Nome", maxlength: 120, "aria-label": "Nome", aoMudar: (v) => ((f.nome = v), mudou()) }),
        campoSelect({ valor: f.tipo, desabilitado: !pode, "aria-label": "Tipo", opcoes: [["feriado", "Feriado"], ["util", "Dia útil (anula feriado)"]], aoMudar: (v) => ((f.tipo = v), mudou(true)) }),
        h("label", { class: "switch small" }, anual, "Todo ano"),
        pode ? h("button", { class: "btn btn-sm btn-ghost", type: "button", "aria-label": "Remover", onclick: () => (doc.feriados.splice(n, 1), mudou(true)) }, icon("trash")) : null,
      );
    });
    return h(
      "div",
      { class: "card" },
      h(
        "div",
        { class: "card-head" },
        h("div", {}, h("h2", {}, "Feriados"), h("p", { class: "muted small" }, "Os nacionais são calculados automaticamente. Cadastre os estaduais e municipais e as pontes.")),
        pode ? h("button", { class: "btn btn-sm", type: "button", onclick: () => (doc.feriados.push({ data: dados.today, nome: "", anual: true, tipo: "feriado" }), mudou(true)) }, icon("plus"), "Cadastrar") : null,
      ),
      h(
        "div",
        { class: "card-body stack" },
        h("div", { class: "perm-list" }, caixa("carnaval", "Carnaval (segunda e terça)"), caixa("quartaCinzas", "Quarta-feira de Cinzas", "Marque se não houver expediente."), caixa("corpusChristi", "Corpus Christi")),
        linhas.length ? h("div", { class: "stack-sm" }, linhas) : null,
        h(
          "details",
          { class: "subcard" },
          h("summary", {}, `Feriados de ${ano} (${nacionais.length})`),
          h(
            "div",
            { class: "row" },
            h("button", { class: "btn btn-sm", type: "button", onclick: () => ((ano -= 1), desenhar(true)) }, "‹"),
            h("strong", {}, String(ano)),
            h("button", { class: "btn btn-sm", type: "button", onclick: () => ((ano += 1), desenhar(true)) }, "›"),
          ),
          h("ul", { class: "holiday-list" }, nacionais.map((f) => h("li", {}, h("span", { class: "num-col" }, formatarDataCurta(f.data)), f.nome, f.origem === "cadastrado" ? h("span", { class: "badge" }, "cadastrado") : null))),
        ),
      ),
    );
  }

  // Janela de uma tarefa padrão. Aplicar leva para a lista; a barra salva.
  async function editarModelo(original) {
    const m = clonar(original || { id: "", nome: "", servico: null, prioridade: "media", repeticao: { tipo: "mensal", regraDia: "util", dia: 5 }, subitens: [], observacoes: "" });
    const nome = campoTexto({ valor: m.nome, desabilitado: !pode, placeholder: "Ex.: Conciliar banco", maxlength: 160, aoMudar: (v) => (m.nome = v) });
    const sub = h("textarea", { class: "input", rows: 5, disabled: !pode, placeholder: "Um por linha" }, m.subitens.join("\n"));
    sub.addEventListener("input", () => (m.subitens = sub.value.split("\n").map((x) => x.trim()).filter(Boolean)));
    const ok = await openDialog((close) => {
      const aviso = h("div", { class: "alert alert-error", role: "alert", hidden: true });
      return h(
        "div",
        { class: "dialog dialog-wide" },
        h("div", { class: "dialog-head" }, h("h2", {}, original ? "Editar tarefa padrão" : "Nova tarefa padrão"), h("p", { class: "muted small" }, "Modelo para as rotinas das empresas. Mudar aqui não altera as rotinas já criadas.")),
        h(
          "div",
          { class: "dialog-body" },
          h("div", { class: "two" }, rotulo("Nome", nome), rotulo("Prioridade", campoSelect({ valor: m.prioridade, opcoes: PRIORIDADES_TAREFA, desabilitado: !pode, aoMudar: (v) => (m.prioridade = v) }))),
          rotulo("Serviço da precificação", campoServico(servicos(), m.servico, { desabilitado: !pode, aoMudar: (v) => (m.servico = v) }), DICA_SERVICO),
          rotulo("Setor", campoSelect({ valor: m.setor || "", opcoes: opcoesSetor(dados), desabilitado: !pode, aoMudar: (v) => (m.setor = v || null) }), "Rotinas criadas desta tarefa padrão, sem setor próprio, seguem este setor."),
          rotulo("Procedimento (link da página no Notion)", campoTexto({ valor: m.procedimento || "", type: "url", maxlength: 1000, desabilitado: !pode, placeholder: "https://", aoMudar: (v) => (m.procedimento = v.trim()) }), "Aparece como \"Ver procedimento\" nas tarefas criadas deste modelo."),
          h("div", { class: "field" }, h("span", {}, "Repetição"), editorRepeticao(m.repeticao, { desabilitado: !pode, semUnica: true, aoMudar: (rec) => (m.repeticao = rec) })),
          rotulo("Subitens (checklist da tarefa)", sub),
          aviso,
        ),
        h(
          "div",
          { class: "dialog-foot" },
          h("button", { class: "btn", type: "button", onclick: () => close(false) }, pode ? "Cancelar" : "Fechar"),
          pode
            ? h("button", { class: "btn btn-primary", type: "button", onclick: () => (m.nome.trim() ? close(true) : ((aviso.textContent = "Informe o nome."), (aviso.hidden = false), nome.focus())) }, "Aplicar")
            : null,
        ),
      );
    });
    if (!ok) return;
    if (original) Object.assign(original, m);
    else doc.modelos.push(m);
    mudou(true);
    toast("Alteração aplicada. Clique em Salvar para gravar.");
  }

  function secaoModelos() {
    return h(
      "div",
      { class: "card" },
      h(
        "div",
        { class: "card-head" },
        h("div", {}, h("h2", {}, "Tarefas padrão"), h("p", { class: "muted small" }, "Modelos que podem ser adicionados às rotinas de cada empresa.")),
        pode ? h("button", { class: "btn btn-sm", type: "button", onclick: () => editarModelo(null) }, icon("plus"), "Nova tarefa padrão") : null,
      ),
      doc.modelos.length
        ? h(
            "ul",
            { class: "rot-list" },
            doc.modelos.map((m, n) =>
              h(
                "li",
                { class: "rot-row sem-check" },
                h(
                  "button",
                  { class: "rot-main", type: "button", onclick: () => editarModelo(m) },
                  h("strong", {}, m.nome || "Sem nome"),
                  h("span", {}, [descreverRepeticao(m.repeticao), nomeSetor(dados, m.setor), m.servico ? `Serviço: ${nomeServico(servicos(), m.servico)}` : null, m.subitens.length ? `${m.subitens.length} subite${m.subitens.length > 1 ? "ns" : "m"}` : null].filter(Boolean).join(" · ")),
                ),
                h("span", { class: `badge ${CORES_PRIORIDADE[m.prioridade] || ""}` }, PRIORIDADES_TAREFA.find(([k]) => k === m.prioridade)?.[1] || m.prioridade),
                h(
                  "div",
                  { class: "row nowrap" },
                  h("button", { class: "btn btn-sm", type: "button", onclick: () => editarModelo(m) }, icon("edit"), pode ? "Editar" : "Ver"),
                  pode
                    ? h("button", { class: "btn btn-sm btn-ghost", type: "button", "aria-label": `Remover ${m.nome}`, title: "Remover", onclick: () => confirm(`Remover "${m.nome || "tarefa"}" das tarefas padrão? As rotinas das empresas não mudam.`) && (doc.modelos.splice(n, 1), mudou(true)) }, icon("trash"))
                    : null,
                ),
              ),
            ),
          )
        : h("p", { class: "muted small dash-msg" }, "Nenhuma tarefa padrão."),
    );
  }

  function secaoChecklist() {
    return h(
      "div",
      { class: "card" },
      h(
        "div",
        { class: "card-head" },
        h("div", {}, h("h2", {}, "Checklist padrão de implantação"), h("p", { class: "muted small" }, "Copiado para cada empresa nova. O prazo conta a partir do cadastro da empresa.")),
        pode ? h("button", { class: "btn btn-sm", type: "button", onclick: () => (doc.checklist.push({ id: "", nome: "", descricao: "", prazoDias: 7 }), mudou(true)) }, icon("plus"), "Novo item") : null,
      ),
      h(
        "div",
        { class: "card-body stack-sm" },
        doc.checklist.map((c, n) => {
          const prazo = h("input", { class: "input num", type: "number", min: 0, max: 365, value: c.prazoDias ?? "", disabled: !pode, "aria-label": "Prazo em dias", placeholder: "—" });
          prazo.addEventListener("input", () => ((c.prazoDias = prazo.value === "" ? null : Number(prazo.value)), mudou()));
          return h(
            "div",
            { class: "checklist-row" },
            campoTexto({ valor: c.nome, desabilitado: !pode, placeholder: "Item", maxlength: 160, "aria-label": "Item", aoMudar: (v) => ((c.nome = v), mudou()) }),
            campoTexto({ valor: c.descricao, desabilitado: !pode, placeholder: "Descrição (opcional)", maxlength: 1000, "aria-label": "Descrição", aoMudar: (v) => ((c.descricao = v), mudou()) }),
            campoTexto({ valor: c.procedimento || "", type: "url", desabilitado: !pode, placeholder: "Procedimento no Notion (link)", maxlength: 1000, "aria-label": "Procedimento no Notion", aoMudar: (v) => ((c.procedimento = v.trim()), mudou()) }),
            h("label", { class: "row nowrap small" }, prazo, "dias"),
            (dados.sectors || []).length ? campoSelect({ valor: c.setor || "", opcoes: opcoesSetor(dados), desabilitado: !pode, aoMudar: (v) => ((c.setor = v || null), mudou()) }) : null,
            pode ? h("button", { class: "btn btn-sm btn-ghost", type: "button", "aria-label": "Remover", onclick: () => (doc.checklist.splice(n, 1), mudou(true)) }, icon("trash")) : null,
          );
        }),
      ),
    );
  }

  function desenhar(manterRolagem = true) {
    const y = window.scrollY;
    colocar(
      navSecoes,
      SECOES.map(([k, t]) => {
        const r = h("input", { type: "radio", name: "secao-config", value: k, checked: k === secao });
        r.addEventListener("change", () => {
          secao = k;
          sessionStorage.setItem("fintria.tarefas.config", k);
          desenhar(false);
        });
        return h("label", {}, r, h("span", {}, t));
      }),
    );
    if (secao === "regras") {
      colocar(cronometro, secaoCronometro());
      colocar(corpo, secaoRegras(), cronometro);
    } else colocar(corpo,secao === "feriados" ? secaoFeriados() : secao === "checklist" ? secaoChecklist() : secaoModelos());
    if (manterRolagem) window.scrollTo(0, y);
  }

  // Itens novos ganham identificador a partir do nome (sem repetir).
  function identificar(lista) {
    const usados = new Set(lista.map((x) => x.id).filter(Boolean));
    for (const x of lista)
      if (!x.id) {
        let base = slug(x.nome || "");
        let id = base;
        for (let i = 2; usados.has(id); i++) id = `${base}-${i}`;
        if (!/^[a-z0-9-]{1,40}$/.test(id)) id = novoIdTarefa();
        usados.add(id);
        x.id = id;
      }
  }

  async function salvar() {
    erro.limpar();
    identificar(doc.modelos);
    identificar(doc.checklist);
    let limpo;
    try {
      limpo = validarConfig(doc);
    } catch (e) {
      return erro.mostrar(e.message);
    }
    try {
      if (pode && relogioMudou()) {
        if (!Number.isInteger(rel.maxHours) || rel.maxHours < 1 || rel.maxHours > 24) return erro.mostrar("Cronômetro: encerrar após de 1 a 24 horas.");
        const rr = await api("/api/time", { action: "settings", maxHours: rel.maxHours, startOnEnter: rel.startOnEnter, perTask: rel.perTask });
        relogioSalvo = { ...rr.settings };
        rel = { ...relogioSalvo };
      }
      const r = await api("/api/tasks", { action: "saveConfig", revision: dados.revision, doc: limpo });
      dados = { ...dados, revision: r.revision };
      salvo = clonar(limpo);
      doc = clonar(limpo);
      marcar(false);
      desenhar();
      toast("Configurações salvas.");
    } catch (e) {
      erro.mostrar(e.message);
    }
  }

  desenhar(false);
}
