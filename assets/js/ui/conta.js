import { api } from "../api.js";
import { anexar, h, toast } from "../dom.js";
import { validarSenha } from "../shared/senha.js";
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
    h(
      "div",
      { class: "card" },
      h(
        "div",
        { class: "card-body" },
        h("dl", { class: "kv" }, h("dt", {}, "Nome"), h("dd", {}, user.name), h("dt", {}, "E-mail"), h("dd", {}, user.email), h("dt", {}, "Perfil"), h("dd", {}, user.isAdmin ? "Administrador" : "Usuário")),
      ),
    ),
    aparencia(),
    user.mustChangePassword ? null : avisos(),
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
