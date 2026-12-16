import { api } from "../api.js";
import { anexar, colocar, h, icon, toast } from "../dom.js";
import { validarSenha } from "../shared/senha.js";
import { cartaoDuasEtapas } from "./duas-etapas.js";
import { aoMudarInstalacao, ativarAvisos, desativarAvisos, ehIphone, instalado, instalar, podeInstalar, situacaoAvisos } from "./avisos.js";
import { TEMAS, aoMudarTema, escolherTema, temaEscolhido } from "./tema.js";

export function renderConta({ user, page, refreshUser }) {
  const erro = h("div", { class: "alert alert-error", role: "alert", hidden: true });
  const campo = (name, label, autocomplete) =>
    h("label", { class: "field" }, h("span", {}, label), h("input", { class: "input", type: "password", name, autocomplete, required: true }));
  const form = h(
    "form",
    { class: "form-narrow", novalidate: true },
    campo("currentPassword", user.mustChangePassword ? "Senha provisória (a que você recebeu)" : "Senha atual", "current-password"),
    campo("newPassword", "Nova senha", "new-password"),
    h("p", { class: "hint" }, "Pelo menos 10 caracteres, com letras e números."),
    campo("confirm", "Repita a nova senha", "new-password"),
    erro,
    h("div", {}, h("button", { class: "btn btn-primary", type: "submit" }, "Trocar senha")),
  );
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    erro.hidden = true;
    const d = Object.fromEntries(new FormData(form));
    const msg = !d.currentPassword
      ? "Informe a senha atual."
      : validarSenha(d.newPassword) || (d.newPassword !== d.confirm ? "As duas senhas novas não são iguais." : null);
    if (msg) {
      erro.textContent = msg;
      erro.hidden = false;
      return;
    }
    const botao = form.querySelector("button");
    botao.disabled = true;
    try {
      await api("/api/account", { action: "changePassword", currentPassword: d.currentPassword, newPassword: d.newPassword });
      toast("Senha alterada.");
      form.reset();
      if (user.mustChangePassword) {
        await refreshUser();
        location.hash = "#/inicio";
      }
    } catch (ex) {
      erro.textContent = ex.message;
      erro.hidden = false;
    } finally {
      botao.disabled = false;
    }
  });

  anexar(
    page,
    h("div", { class: "page-head" }, h("div", {}, h("h1", {}, "Minha conta"), h("p", {}, "Seus dados de acesso."))),
    user.mustChangePassword
      ? h("div", { class: "alert alert-warn" }, "Você entrou com uma senha provisória. Crie uma senha sua para continuar.")
      : null,
    !user.mustChangePassword && user.mfa?.setupRequired
      ? h("div", { class: "alert alert-warn" }, "Para continuar usando o sistema, ative a verificação em duas etapas abaixo. Ela é obrigatória para administradores e para quem acessa o cofre de senhas.")
      : null,
    h(
      "div",
      { class: "card" },
      h(
        "div",
        { class: "card-body" },
        h("dl", { class: "kv" }, h("dt", {}, "Nome"), h("dd", {}, user.name), h("dt", {}, "E-mail"), h("dd", {}, user.email), h("dt", {}, "Perfil"), h("dd", {}, user.isAdmin ? "Administrador" : "Usuário")),
      ),
    ),
    user.mustChangePassword ? null : cartaoDuasEtapas(user, refreshUser),
    aparencia(),
    user.mustChangePassword || user.mfa?.setupRequired ? null : lembretes(user),
    user.mustChangePassword || user.mfa?.setupRequired ? null : avisos(),
    user.mustChangePassword || user.mfa?.setupRequired ? null : aplicativo(user),
    h("div", { class: "card" }, h("div", { class: "card-body" }, h("h2", {}, "Trocar senha"), h("p", { class: "muted small" }, "Ao trocar, as suas sessões abertas em outros aparelhos são encerradas."), form)),
  );
}

// Aparência: automático (segue o sistema do aparelho), claro ou escuro. Vale para este navegador.
function aparencia() {
  const seg = h(
    "div",
    { class: "seg", role: "radiogroup", "aria-label": "Tema" },
    TEMAS.map(([k, t]) => {
      const r = h("input", { type: "radio", name: "tema", value: k, checked: k === temaEscolhido() });
      r.addEventListener("change", () => escolherTema(k));
      return h("label", {}, r, h("span", {}, t));
    }),
  );
  aoMudarTema(() => {
    for (const r of seg.querySelectorAll("input")) r.checked = r.value === temaEscolhido();
  });
  return h(
    "div",
    { class: "card" },
    h("div", { class: "card-body" }, h("h2", {}, "Aparência"), h("p", { class: "muted small" }, "Automático segue o modo claro ou escuro do seu aparelho. A escolha vale para este navegador."), h("div", {}, seg)),
  );
}

// Avisos por e-mail (enviados pelo n8n): tarefa atribuída ou reaberta, comunicação recebida e
// resumo diário das atrasadas.
function avisos() {
  const opcoes = [
    ["events", "Avisos na hora", "Tarefa atribuída a você, tarefa reaberta e comunicação recebida de empresa em que você é responsável."],
    ["digest", "Resumo diário", "Pela manhã: suas tarefas atrasadas e do dia, itens de checklist vencidos e comunicações pendentes."],
  ];
  const caixas = Object.fromEntries(opcoes.map(([k]) => [k, h("input", { type: "checkbox", disabled: true })]));
  const salvar = async () => {
    for (const c of Object.values(caixas)) c.disabled = true;
    try {
      await api("/api/account", { action: "prefs", events: caixas.events.checked, digest: caixas.digest.checked });
      toast("Preferência salva.");
    } catch (e) {
      toast(e.message, "error");
    } finally {
      for (const c of Object.values(caixas)) c.disabled = false;
    }
  };
  for (const c of Object.values(caixas)) c.addEventListener("change", salvar);
  api("/api/account?view=prefs")
    .then(({ prefs }) => {
      for (const [k, c] of Object.entries(caixas)) {
        c.checked = !!prefs[k];
        c.disabled = false;
      }
    })
    .catch((e) => toast(e.message, "error"));
  return h(
    "div",
    { class: "card" },
    h(
      "div",
      { class: "card-body stack-sm" },
      h("h2", {}, "Avisos por e-mail"),
      opcoes.map(([k, t, d]) => h("label", { class: "switch" }, caixas[k], h("span", { class: "stack-sm" }, h("span", {}, t), h("span", { class: "muted small" }, d)))),
    ),
  );
}

// Lembretes de tempo: avisos neste aparelho (Web Push), quando avisar e instalar o aplicativo.
function lembretes(user) {
  const temTarefas = user.modules.some((m) => m.key === "tarefas" && m.available);
  const situacao = h("div", { class: "push-state" });
  const acoes = h("div", { class: "row" });
  const instalarBox = h("div", { class: "stack-sm" });
  const form = h("div", { class: "stack-sm" });
  let dados = null;

  const TEXTOS = {
    ativo: ["ok", "check", "Avisos ativados neste aparelho."],
    inativo: ["", "alerta", "Avisos desligados neste aparelho."],
    bloqueado: ["danger", "lock", "Os avisos estão bloqueados no navegador. Libere em Configurações do site › Notificações e volte aqui."],
    instalar: ["warn", "alerta", "No iPhone e no iPad, os avisos só funcionam com o Fintria instalado: toque em Compartilhar › Adicionar à Tela de Início e abra por lá."],
    "sem-suporte": ["warn", "alerta", "Este navegador não recebe avisos. Use Chrome, Edge, Firefox ou Safari atualizados."],
  };
  async function desenharSituacao() {
    const s = await situacaoAvisos();
    const [tom, ic, txt] = TEXTOS[s];
    colocar(situacao, h("span", { class: `push-dot ${tom}` }, icon(ic)), h("span", {}, txt));
    const botao = (texto, classe, fn) =>
      h("button", { class: `btn ${classe}`, type: "button", onclick: async (e) => {
        e.currentTarget.disabled = true;
        try {
          await fn();
        } catch (ex) {
          toast(ex.message, "error");
        }
        await carregar();
      } }, texto);
    colocar(
      acoes,
      s === "inativo" ? botao("Ativar avisos neste aparelho", "btn-primary", async () => {
        await ativarAvisos(dados?.publicKey);
        toast("Avisos ativados.");
      }) : null,
      (() => {
        // Sempre visível; só funciona com os avisos ativados neste aparelho.
        const b = botao("Enviar aviso de teste", "", async () => {
          const r = await api("/api/account", { action: "pushTest" });
          toast(r.sent ? "Aviso enviado. Ele deve aparecer em alguns segundos." : "Não foi possível entregar o aviso.", r.sent ? "info" : "error");
        });
        if (s !== "ativo") {
          b.disabled = true;
          b.title = "Ative os avisos neste aparelho primeiro";
        }
        return b;
      })(),
      s === "ativo" ? botao("Desativar neste aparelho", "btn-ghost", async () => {
        await desativarAvisos();
        toast("Avisos desativados neste aparelho.");
      }) : null,
    );
    if (s === "inativo") acoes.append(h("span", { class: "muted small" }, "Primeiro ative; o navegador vai perguntar se pode mostrar notificações: responda Permitir."));
    const n = dados?.devices.length || 0;
    if (n) acoes.append(h("span", { class: "muted small" }, n === 1 ? "1 aparelho recebe seus avisos." : `${n} aparelhos recebem seus avisos.`));
  }
  function desenharInstalar() {
    colocar(
      instalarBox,
      h("strong", {}, "Instalar o aplicativo"),
      instalado()
        ? h("p", { class: "muted small" }, "Você está usando o Fintria instalado neste aparelho.")
        : podeInstalar()
          ? h("div", { class: "row" }, h("button", { class: "btn", type: "button", onclick: () => instalar() }, icon("download"), "Instalar o Fintria"), h("span", { class: "muted small" }, "Abre em janela própria, com ícone na barra de tarefas ou na tela inicial."))
          : h("p", { class: "muted small" }, ehIphone() ? "No iPhone: Compartilhar › Adicionar à Tela de Início." : "No Chrome ou no Edge: menu ⋮ › Instalar Fintria Admin (ou o ícone de instalar na barra de endereço)."),
    );
  }
  aoMudarInstalacao(desenharInstalar);

  function desenharForm() {
    const p = dados.prefs;
    const caixa = (k) => h("input", { type: "checkbox", checked: p[k] });
    const c = { idle: caixa("idle"), longRunning: caixa("longRunning"), dayEnd: caixa("dayEnd"), dayEndEmail: caixa("dayEndEmail") };
    const sel = (valores, atual, rotulo) => {
      const s = h("select", { class: "input inline-select", "aria-label": rotulo }, valores.map(([v, t]) => h("option", { value: v }, t)));
      s.value = String(atual);
      return s;
    };
    const ociosos = sel([[15, "15 min"], [30, "30 min"], [45, "45 min"], [60, "1 hora"], [90, "1h30"], [120, "2 horas"]], p.idleMinutes, "Tempo sem cronômetro");
    const horas = sel([1, 2, 3, 4, 5, 6].map((x) => [x, `${x} h`]), p.longHours, "Horas de cronômetro ligado");
    const ini = h("input", { class: "input tempo", type: "time", value: p.workStart, min: "05:00", max: "12:00", "aria-label": "Início do expediente" });
    const fim = h("input", { class: "input tempo", type: "time", value: p.workEnd, min: "12:00", max: "22:00", "aria-label": "Fim do expediente" });
    const linha = (cb, titulo, descricao) => h("label", { class: "switch" }, cb, h("span", { class: "stack-sm" }, h("span", {}, titulo), h("span", { class: "muted small" }, descricao)));
    const salvar = async () => {
      try {
        const r = await api("/api/account", { action: "reminders", prefs: {
          idle: c.idle.checked, longRunning: c.longRunning.checked, dayEnd: c.dayEnd.checked, dayEndEmail: c.dayEndEmail.checked,
          workStart: ini.value, workEnd: fim.value, idleMinutes: Number(ociosos.value), longHours: Number(horas.value),
        } });
        dados.prefs = r.prefs;
        toast("Preferências salvas.");
      } catch (e) {
        toast(e.message, "error");
      }
    };
    for (const x of [...Object.values(c), ociosos, horas, ini, fim]) x.addEventListener("change", salvar);
    colocar(
      form,
      h("strong", {}, "Quando avisar"),
      h("div", { class: "row push-hours" }, h("span", { class: "muted small" }, "Seu expediente:"), ini, h("span", { class: "muted" }, "às"), fim, h("span", { class: "muted small" }, "(dias úteis)")),
      linha(c.idle, h("span", {}, "Sem cronômetro por ", ociosos), "No expediente, se você entrou no sistema hoje e nada está sendo contado. No máximo 2 vezes por dia."),
      linha(c.longRunning, h("span", {}, "Cronômetro ligado há mais de ", horas), "Para conferir se você ainda está na mesma empresa (uma vez por cronômetro)."),
      linha(c.dayEnd, "Fechar o dia (no aparelho)", "Depois do fim do expediente, se faltar tempo para a jornada."),
      linha(c.dayEndEmail, "Fechar o dia (por e-mail)", "O mesmo lembrete, por e-mail, para quem prefere não ativar avisos no aparelho."),
    );
  }

  async function carregar() {
    try {
      dados = await api("/api/account?view=reminders");
    } catch (e) {
      colocar(situacao, h("span", { class: "muted small" }, e.message));
      return;
    }
    if (!dados.publicKey) colocar(acoes, h("p", { class: "muted small" }, "Os avisos no navegador ainda não foram configurados no servidor (chaves VAPID). Avise o administrador."));
    else await desenharSituacao();
    desenharForm();
  }
  desenharInstalar();
  if (!temTarefas) return null;
  carregar();
  return h(
    "div",
    { class: "card", id: "lembretes" },
    h(
      "div",
      { class: "card-body stack" },
      h("div", {}, h("h2", {}, "Lembretes de tempo"), h("p", { class: "muted small" }, "Avisos curtos no computador ou no celular para não esquecer o cronômetro e fechar o dia.")),
      h("div", { class: "stack-sm" }, situacao, acoes),
      form,
      instalarBox,
    ),
  );
}

// Aplicativo de tempo da área de trabalho (Fase 14): download e computadores conectados.
const DOWNLOAD_APP = "https://github.com/WellingtonWDS/admin-fintria/releases/latest";
const quando = (iso) => new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });

function aplicativo(user) {
  if (!user.modules.some((m) => m.key === "tarefas" && m.available)) return null;
  const lista = h("div", { class: "stack-sm" }, h("p", { class: "muted small" }, "Carregando…"));
  function desenhar(devices) {
    colocar(
      lista,
      devices.length
        ? h(
            "ul",
            { class: "lista-aparelhos" },
            devices.map((d) =>
              h(
                "li",
                { class: "row" },
                icon("monitor"),
                h("div", { class: "stack-sm grow" }, h("strong", {}, d.name), h("span", { class: "muted small" }, [d.platform, d.version && `versão ${d.version}`, `conectado em ${quando(d.createdAt)}`, `último uso ${quando(d.lastUsedAt)}`].filter(Boolean).join(" · "))),
                h(
                  "button",
                  {
                    class: "btn btn-sm btn-ghost",
                    type: "button",
                    onclick: async (e) => {
                      if (!confirm(`Desconectar "${d.name}"? O aplicativo nesse computador vai pedir e-mail e senha de novo.`)) return;
                      e.currentTarget.disabled = true;
                      try {
                        desenhar((await api("/api/account", { action: "deviceRevoke", id: d.id })).devices);
                        toast("Computador desconectado.");
                      } catch (ex) {
                        toast(ex.message, "error");
                        e.currentTarget.disabled = false;
                      }
                    },
                  },
                  "Desconectar",
                ),
              ),
            ),
          )
        : h("p", { class: "muted small" }, "Nenhum computador conectado."),
    );
  }
  api("/api/account?view=devices")
    .then((r) => desenhar(r.devices))
    .catch((e) => colocar(lista, h("p", { class: "muted small" }, e.message)));
  return h(
    "div",
    { class: "card", id: "aplicativo" },
    h(
      "div",
      { class: "card-body stack" },
      h(
        "div",
        {},
        h("h2", {}, "Aplicativo de tempo"),
        h("p", { class: "muted small" }, "Para Windows: fica na bandeja e numa barra pequena acima da barra de tarefas, com a empresa e o tempo correndo. Inicie, pause e troque de empresa sem abrir o navegador, inclusive sem internet."),
      ),
      h("div", { class: "row" }, h("a", { class: "btn", href: DOWNLOAD_APP, target: "_blank", rel: "noopener" }, icon("download"), "Baixar o aplicativo")),
      h("strong", {}, "Computadores conectados"),
      lista,
      h("p", { class: "muted small" }, "Ao trocar a senha, todos os computadores são desconectados."),
    ),
  );
}
