// Administração de usuários: cadastro, perfil, situação, senha provisória e módulos liberados.
import { api } from "../api.js";
import { accessLabel, formatDateTime, h, icon, openDialog, toast } from "../dom.js";
import { validarSenha } from "../shared/senha.js";

export async function renderUsuarios(ctx) {
  const { page } = ctx;
  const busca = h("input", { class: "input", type: "search", placeholder: "Buscar por nome ou e-mail", "aria-label": "Buscar usuários" });
  const corpo = h("tbody");
  const resumo = h("span", { class: "muted small" });
  let dados = { users: [], modules: [] };

  const novo = h("button", { class: "btn btn-primary", type: "button", onclick: () => editar(null) }, icon("plus"), "Novo usuário");
  page.append(
    h("div", { class: "page-head" }, h("div", {}, h("h1", {}, "Usuários"), h("p", {}, "Quem acessa o sistema e quais módulos cada pessoa pode usar.")), novo),
    h(
      "div",
      { class: "card" },
      h("div", { class: "toolbar" }, busca, resumo),
      h(
        "div",
        { class: "table-wrap" },
        h(
          "table",
          {},
          h("thead", {}, h("tr", {}, h("th", {}, "Usuário"), h("th", {}, "Perfil"), h("th", {}, "Módulos"), h("th", { class: "hide-sm" }, "Último acesso"), h("th", {}, "Situação"), h("th", {}, h("span", { class: "sr-only" }, "Ações")))),
          corpo,
        ),
      ),
    ),
  );

  const nomeModulo = (key) => dados.modules.find((m) => m.key === key)?.name || key;

  function desenhar() {
    const termo = busca.value.trim().toLowerCase();
    const lista = dados.users.filter((u) => !termo || u.name.toLowerCase().includes(termo) || u.email.includes(termo));
    resumo.textContent = `${dados.users.filter((u) => u.active).length} ativos de ${dados.users.length}`;
    corpo.replaceChildren(
      ...lista.map((u) =>
        h(
          "tr",
          { class: u.active ? "" : "inactive" },
          h("td", {}, h("div", { class: "who" }, h("strong", {}, u.name, u.id === ctx.user.id ? " (você)" : ""), h("span", {}, u.email))),
          h("td", {}, u.isAdmin ? h("span", { class: "badge badge-brand" }, "Administrador") : h("span", { class: "badge" }, "Usuário")),
          h(
            "td",
            {},
            u.isAdmin
              ? h("span", { class: "muted small" }, "Todos")
              : u.modules.length
                ? h("div", { class: "chips" }, u.modules.map((m) => h("span", { class: "badge", title: accessLabel(m.access) }, nomeModulo(m.key), m.access === "read" ? " · leitura" : "")))
                : h("span", { class: "muted small" }, "Nenhum"),
          ),
          h("td", { class: "hide-sm muted small" }, formatDateTime(u.lastLoginAt)),
          h(
            "td",
            {},
            !u.active
              ? h("span", { class: "badge badge-off" }, "Inativo")
              : u.mustChangePassword
                ? h("span", { class: "badge badge-warn", title: "Ainda não trocou a senha provisória" }, "Senha provisória")
                : h("span", { class: "badge badge-ok" }, "Ativo"),
          ),
          h("td", { class: "actions" }, h("button", { class: "btn btn-sm", type: "button", onclick: () => editar(u) }, "Editar")),
        ),
      ),
    );
    if (!lista.length) corpo.append(h("tr", {}, h("td", { colspan: 6, class: "muted" }, termo ? "Nenhum usuário encontrado." : "Nenhum usuário cadastrado.")));
  }

  async function carregar() {
    dados = await api("/api/users");
    desenhar();
  }

  async function editar(usuario) {
    const salvo = await openDialog((close) => formulario(usuario, dados.modules, ctx.user, close));
    if (!salvo) return;
    if (salvo.senha) await mostrarSenha(salvo.user, salvo.senha);
    await carregar();
  }

  busca.addEventListener("input", desenhar);
  try {
    await carregar();
  } catch (e) {
    toast(e.message, "error");
  }
}

function gerarSenha() {
  // 14 caracteres sem ambíguos (0/O, 1/l), sempre com letras e números.
  const letras = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ";
  const numeros = "23456789";
  const todos = letras + numeros;
  const v = crypto.getRandomValues(new Uint32Array(14));
  let s = Array.from(v, (n) => todos[n % todos.length]).join("");
  s = letras[v[0] % letras.length] + numeros[v[1] % numeros.length] + s.slice(2);
  return s;
}

function formulario(usuario, modulos, eu, close) {
  const novo = !usuario;
  const proprio = usuario?.id === eu.id;
  const erro = h("div", { class: "alert alert-error", role: "alert", hidden: true });
  const nome = h("input", { class: "input", name: "name", value: usuario?.name || "", required: true, maxLength: 160, autocomplete: "off" });
  const email = h("input", { class: "input", name: "email", type: "email", value: usuario?.email || "", required: true, autocomplete: "off" });
  const admin = h("input", { type: "checkbox", checked: !!usuario?.isAdmin, disabled: proprio });
  const ativo = h("input", { type: "checkbox", checked: novo || !!usuario?.active, disabled: proprio });
  const senha = h("input", { class: "input", name: "password", value: novo ? gerarSenha() : "", autocomplete: "off", spellcheck: false });

  const atual = new Map((usuario?.modules || []).map((m) => [m.key, m.access]));
  const linhas = modulos.map((m) => {
    const nomeGrupo = `mod-${m.key}`;
    const opcao = (valor, texto) =>
      h("label", {}, h("input", { type: "radio", name: nomeGrupo, value: valor, checked: (atual.get(m.key) || "") === valor }), h("span", {}, texto));
    return h(
      "div",
      { class: "perm" },
      h("div", {}, h("strong", {}, m.name, " "), m.available ? null : h("span", { class: "badge badge-warn" }, "em breve"), h("span", { class: "hint" }, m.description)),
      h("div", { class: "seg", role: "radiogroup", "aria-label": `Acesso a ${m.name}` }, opcao("", "Sem acesso"), opcao("read", "Ver"), opcao("write", "Editar")),
    );
  });
  const listaModulos = h("div", { class: "perm-list" }, linhas);
  const avisoAdmin = h("p", { class: "hint" }, "Administradores acessam todos os módulos e gerenciam usuários.");
  const sincronizar = () => {
    listaModulos.querySelectorAll("input").forEach((i) => (i.disabled = admin.checked));
    avisoAdmin.hidden = !admin.checked;
  };
  admin.addEventListener("change", sincronizar);
  sincronizar();

  const form = h("form", { class: "dialog", novalidate: true });
  const salvar = h("button", { class: "btn btn-primary", type: "submit" }, novo ? "Cadastrar" : "Salvar");
  const redefinir = novo || proprio ? null : h("button", { class: "btn btn-ghost spacer", type: "button", onclick: redefinirSenha }, "Definir senha provisória");

  form.append(
    h("div", { class: "dialog-head" }, h("h2", {}, novo ? "Novo usuário" : "Editar usuário"), novo ? h("p", { class: "muted small" }, "A pessoa entra com a senha provisória e cria a própria senha no primeiro acesso.") : null),
    h(
      "div",
      { class: "dialog-body" },
      h("div", { class: "two" }, h("label", { class: "field" }, h("span", {}, "Nome"), nome), h("label", { class: "field" }, h("span", {}, "E-mail"), email)),
      novo
        ? h(
            "label",
            { class: "field" },
            h("span", {}, "Senha provisória"),
            h("div", { class: "input-row" }, senha, h("button", { class: "btn", type: "button", onclick: () => (senha.value = gerarSenha()) }, "Gerar outra")),
            h("span", { class: "hint" }, "Você verá a senha de novo ao cadastrar, para enviar à pessoa."),
          )
        : null,
      h("label", { class: "switch" }, admin, "Administrador"),
      proprio ? h("p", { class: "hint" }, "Você não pode tirar o seu próprio acesso de administrador nem se desativar.") : null,
      novo ? null : h("label", { class: "switch" }, ativo, "Ativo (pode entrar no sistema)"),
      h("div", { class: "field" }, h("span", {}, "Módulos liberados"), avisoAdmin, listaModulos),
      erro,
    ),
    h("div", { class: "dialog-foot" }, redefinir, h("button", { class: "btn", type: "button", onclick: () => close() }, "Cancelar"), salvar),
  );

  function falha(msg) {
    erro.textContent = msg;
    erro.hidden = false;
    erro.scrollIntoView({ block: "nearest" });
  }

  async function redefinirSenha() {
    const provisoria = gerarSenha();
    if (!confirm(`Definir uma nova senha provisória para ${usuario.name}? As sessões abertas dessa pessoa serão encerradas.`)) return;
    try {
      const r = await api("/api/users", { action: "resetPassword", id: usuario.id, password: provisoria });
      close({ user: r.user, senha: provisoria });
    } catch (e) {
      falha(e.message);
    }
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    erro.hidden = true;
    if (!nome.value.trim()) return falha("Informe o nome.");
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.value.trim())) return falha("Informe um e-mail válido.");
    if (novo) {
      const m = validarSenha(senha.value);
      if (m) return falha(m);
    }
    const modulesSel = admin.checked
      ? []
      : modulos.map((m) => ({ key: m.key, access: form.querySelector(`input[name="mod-${m.key}"]:checked`)?.value || "" })).filter((m) => m.access);
    salvar.disabled = true;
    try {
      const r = novo
        ? await api("/api/users", { action: "create", name: nome.value, email: email.value, password: senha.value, isAdmin: admin.checked, modules: modulesSel })
        : await api("/api/users", { action: "save", id: usuario.id, revision: usuario.revision, name: nome.value, email: email.value, isAdmin: admin.checked, active: ativo.checked, modules: modulesSel });
      toast(novo ? "Usuário cadastrado." : "Alterações salvas.");
      close(novo ? { user: r.user, senha: senha.value } : { user: r.user });
    } catch (ex) {
      falha(ex.message);
    } finally {
      salvar.disabled = false;
    }
  });
  return form;
}

function mostrarSenha(user, senha) {
  return openDialog((close) => {
    const copiar = h(
      "button",
      {
        class: "btn",
        type: "button",
        onclick: async () => {
          try {
            await navigator.clipboard.writeText(`Acesso ao sistema Fintria\nEndereço: ${location.origin}\nE-mail: ${user.email}\nSenha provisória: ${senha}`);
            copiar.textContent = "Copiado";
          } catch {
            copiar.textContent = "Não foi possível copiar";
          }
        },
      },
      "Copiar mensagem de acesso",
    );
    return h(
      "div",
      { class: "dialog" },
      h("div", { class: "dialog-head" }, h("h2", {}, "Senha provisória"), h("p", { class: "muted small" }, `Envie para ${user.name} por um canal seguro. Ela não será mostrada de novo.`)),
      h("div", { class: "dialog-body" }, h("dl", { class: "kv" }, h("dt", {}, "E-mail"), h("dd", {}, user.email)), h("div", { class: "secret" }, senha), h("p", { class: "hint" }, "No primeiro acesso, o sistema pede para criar uma senha nova.")),
      h("div", { class: "dialog-foot" }, copiar, h("button", { class: "btn btn-primary", type: "button", onclick: () => close() }, "Concluir")),
    );
  });
}
