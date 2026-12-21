// Administração de usuários: cadastro, perfil de acesso, situação, senha provisória e módulos liberados.
// Perfis de acesso: conjuntos de módulos; ao alterar um perfil, os usuários com ele são atualizados.
import { api } from "../api.js";
import { accessLabel, formatDateTime, h, icon, openDialog, toast } from "../dom.js";
import { PAPEIS, rotuloDe } from "../shared/empresas.js";
import { validarSenha } from "../shared/senha.js";
import { campoNumero, rotulo } from "./campos.js";
import { cartaoSegurancaEquipe } from "./duas-etapas.js";

export async function renderUsuarios(ctx) {
  const { page } = ctx;
  const busca = h("input", { class: "input", type: "search", placeholder: "Buscar por nome ou e-mail", "aria-label": "Buscar usuários" });
  const corpo = h("tbody");
  const resumo = h("span", { class: "muted small" });
  let dados = { users: [], modules: [], profiles: [] };

  const novo = h("button", { class: "btn btn-primary", type: "button", onclick: () => editar(null) }, icon("plus"), "Novo usuário");
  const corpoPerfis = h("tbody");
  const cartaoPerfis = h(
    "div",
    { class: "card", style: "margin-top:20px" },
    h(
      "div",
      { class: "toolbar" },
      h("div", {}, h("strong", {}, "Perfis de acesso"), h("p", { class: "muted small", style: "margin:2px 0 0" }, "Conjuntos de módulos para escolher ao cadastrar um usuário. Ao alterar um perfil, todos os usuários com ele são atualizados.")),
      h("button", { class: "btn", type: "button", style: "margin-left:auto", onclick: () => editarPerfil(null) }, icon("plus"), "Novo perfil"),
    ),
    h("div", { class: "table-wrap" }, h("table", {}, h("thead", {}, h("tr", {}, h("th", {}, "Perfil"), h("th", {}, "Módulos"), h("th", {}, "Usuários ativos"), h("th", {}, h("span", { class: "sr-only" }, "Ações")))), corpoPerfis)),
  );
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
          h("thead", {}, h("tr", {}, h("th", {}, "Usuário"), h("th", {}, "Perfil"), h("th", {}, "Módulos"), h("th", {}, "Equipe"), h("th", { class: "hide-sm" }, "Último acesso"), h("th", {}, "Situação"), h("th", {}, h("span", { class: "sr-only" }, "Ações")))),
          corpo,
        ),
      ),
    ),
    cartaoPerfis,
    cartaoSegurancaEquipe(ctx),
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
          h("td", {}, u.isAdmin ? h("span", { class: "badge badge-brand" }, "Administrador") : h("span", { class: "badge" }, dados.profiles.find((p) => p.id === u.profileId)?.name || "Personalizado")),
          h(
            "td",
            {},
            u.isAdmin
              ? h("span", { class: "muted small" }, "Todos")
              : chips(u.modules),
          ),
          h(
            "td",
            { class: "small" },
            u.team
              ? h("div", { class: "stack-sm" }, h("span", {}, rotuloDe(PAPEIS, u.team.role)), h("span", { class: "muted" }, `${u.team.companies} empresa(s) · ${u.team.scope === "all" ? "vê todas" : "só vinculadas"}`))
              : h("span", { class: "muted" }, "—"),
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
    if (!lista.length) corpo.append(h("tr", {}, h("td", { colspan: 7, class: "muted" }, termo ? "Nenhum usuário encontrado." : "Nenhum usuário cadastrado.")));
    corpoPerfis.replaceChildren(
      ...dados.profiles.map((p) =>
        h(
          "tr",
          {},
          h("td", {}, h("div", { class: "who" }, h("strong", {}, p.name), p.description ? h("span", {}, p.description) : null)),
          h("td", {}, chips(p.modules)),
          h("td", {}, String(p.users)),
          h("td", { class: "actions" }, h("button", { class: "btn btn-sm", type: "button", onclick: () => editarPerfil(p) }, "Editar")),
        ),
      ),
    );
    if (!dados.profiles.length) corpoPerfis.append(h("tr", {}, h("td", { colspan: 4, class: "muted" }, "Nenhum perfil cadastrado.")));
  }

  function chips(lista) {
    return lista.length
      ? h("div", { class: "chips" }, lista.map((m) => h("span", { class: "badge", title: accessLabel(m.access) }, nomeModulo(m.key), m.access === "read" ? " · leitura" : "")))
      : h("span", { class: "muted small" }, "Nenhum");
  }

  async function editarPerfil(perfil) {
    const salvo = await openDialog((close) => formularioPerfil(perfil, dados.modules, close));
    if (salvo) await carregar();
  }

  async function carregar() {
    dados = await api("/api/users");
    desenhar();
  }

  async function editar(usuario) {
    const salvo = await openDialog((close) => formulario(usuario, dados.modules, dados.profiles, ctx.user, close));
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

// Escolha de acesso por módulo (Sem acesso / Ver / Editar).
function seletorModulos(modulos, lista, prefixo = "mod") {
  const atual = new Map((lista || []).map((m) => [m.key, m.access]));
  const linhas = modulos.map((m) => {
    const nomeGrupo = `${prefixo}-${m.key}`;
    const opcao = (valor, texto) =>
      h("label", {}, h("input", { type: "radio", name: nomeGrupo, value: valor, checked: (atual.get(m.key) || "") === valor }), h("span", {}, texto));
    return h(
      "div",
      { class: "perm" },
      h("div", {}, h("strong", {}, m.name, " "), m.available ? null : h("span", { class: "badge badge-warn" }, "em breve"), h("span", { class: "hint" }, m.description)),
      h("div", { class: "seg", role: "radiogroup", "aria-label": `Acesso a ${m.name}` }, opcao("", "Sem acesso"), opcao("read", "Ver"), opcao("write", "Editar")),
    );
  });
  const el = h("div", { class: "perm-list" }, linhas);
  return {
    el,
    valores: () => modulos.map((m) => ({ key: m.key, access: el.querySelector(`input[name="${prefixo}-${m.key}"]:checked`)?.value || "" })).filter((m) => m.access),
    definir: (nova) => {
      const mapa = new Map(nova.map((m) => [m.key, m.access]));
      el.querySelectorAll("input").forEach((i) => (i.checked = (mapa.get(i.name.slice(prefixo.length + 1)) || "") === i.value));
    },
    travar: (sim) => el.querySelectorAll("input").forEach((i) => (i.disabled = sim)),
  };
}

function formularioPerfil(perfil, modulos, close) {
  const novo = !perfil;
  const erro = h("div", { class: "alert alert-error", role: "alert", hidden: true });
  const nome = h("input", { class: "input", value: perfil?.name || "", required: true, maxLength: 80, autocomplete: "off" });
  const descricao = h("input", { class: "input", value: perfil?.description || "", maxLength: 300, autocomplete: "off" });
  const sel = seletorModulos(modulos, perfil?.modules, "perfil");
  const salvar = h("button", { class: "btn btn-primary", type: "submit" }, novo ? "Criar perfil" : "Salvar");
  const excluir = novo
    ? null
    : h("button", { class: "btn btn-ghost spacer", type: "button", onclick: async () => {
        if (!confirm(`Excluir o perfil "${perfil.name}"? Quem usa este perfil fica como Personalizado, com os mesmos módulos de hoje.`)) return;
        try {
          await api("/api/users", { action: "profileDelete", id: perfil.id });
          toast("Perfil excluído.");
          close(true);
        } catch (e) {
          falha(e.message);
        }
      } }, icon("trash"), "Excluir perfil");
  const falha = (msg) => {
    erro.textContent = msg;
    erro.hidden = false;
    erro.scrollIntoView({ block: "nearest" });
  };
  const form = h(
    "form",
    { class: "dialog", novalidate: true },
    h("div", { class: "dialog-head" }, h("h2", {}, novo ? "Novo perfil de acesso" : "Editar perfil de acesso"), perfil?.users ? h("p", { class: "muted small" }, `${perfil.users} usuário(s) ativo(s) com este perfil recebem as alterações ao salvar.`) : null),
    h(
      "div",
      { class: "dialog-body" },
      h("div", { class: "two" }, h("label", { class: "field" }, h("span", {}, "Nome"), nome), h("label", { class: "field" }, h("span", {}, "Descrição"), descricao)),
      h("div", { class: "field" }, h("span", {}, "Módulos"), sel.el),
      erro,
    ),
    h("div", { class: "dialog-foot" }, excluir, h("button", { class: "btn", type: "button", onclick: () => close() }, "Cancelar"), salvar),
  );
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    erro.hidden = true;
    if (!nome.value.trim()) return falha("Informe o nome do perfil.");
    salvar.disabled = true;
    try {
      await api("/api/users", { action: "profileSave", id: perfil?.id ?? null, revision: perfil?.revision ?? null, name: nome.value, description: descricao.value, modules: sel.valores() });
      toast(novo ? "Perfil criado." : "Perfil salvo.");
      close(true);
    } catch (ex) {
      falha(ex.message);
    } finally {
      salvar.disabled = false;
    }
  });
  return form;
}

function formulario(usuario, modulos, perfis, eu, close) {
  const novo = !usuario;
  const proprio = usuario?.id === eu.id;
  const erro = h("div", { class: "alert alert-error", role: "alert", hidden: true });
  const nome = h("input", { class: "input", name: "name", value: usuario?.name || "", required: true, maxLength: 160, autocomplete: "off" });
  const email = h("input", { class: "input", name: "email", type: "email", value: usuario?.email || "", required: true, autocomplete: "off" });
  const admin = h("input", { type: "checkbox", checked: !!usuario?.isAdmin, disabled: proprio });
  const ativo = h("input", { type: "checkbox", checked: novo || !!usuario?.active, disabled: proprio });
  const senha = h("input", { class: "input", name: "password", value: novo ? gerarSenha() : "", autocomplete: "off", spellcheck: false });

  const sel = seletorModulos(modulos, usuario?.modules);
  const perfil = h(
    "select",
    { class: "input", "aria-label": "Perfil de acesso" },
    h("option", { value: "" }, "Personalizado (escolher os módulos abaixo)"),
    perfis.map((p) => h("option", { value: p.id, selected: p.id === usuario?.profileId }, p.name)),
  );
  const avisoAdmin = h("p", { class: "hint" }, "Administradores acessam todos os módulos e gerenciam usuários.");
  const avisoPerfil = h("p", { class: "hint" }, "Os módulos vêm do perfil. Para mudar só para esta pessoa, escolha Personalizado.");
  const sincronizar = () => {
    const p = perfis.find((x) => x.id === perfil.value);
    if (p) sel.definir(p.modules);
    sel.travar(admin.checked || !!p);
    avisoAdmin.hidden = !admin.checked;
    avisoPerfil.hidden = admin.checked || !p;
  };
  admin.addEventListener("change", sincronizar);
  perfil.addEventListener("change", sincronizar);
  sincronizar();

  // Equipe: dados de colaborador (papel, visão das empresas, carga horária, salário).
  const t0 = usuario?.team || null;
  const equipe = { role: t0?.role || "", scope: t0?.scope || "linked", phone: t0?.phone || "", salary: t0?.salary ?? null, monthlyHours: t0?.monthlyHours ?? 220, countsHours: t0?.countsHours ?? true };
  const camposEquipe = h("div", { class: "stack-sm" });
  const papel = h("select", { class: "input", "aria-label": "Papel na equipe" }, h("option", { value: "" }, "Não faz parte da equipe operacional"), PAPEIS.map(([k, t]) => h("option", { value: k, selected: equipe.role === k }, t)));
  const desenharEquipe = () => {
    camposEquipe.replaceChildren();
    if (!equipe.role) return;
    const visao = h("select", { class: "input" }, h("option", { value: "linked", selected: equipe.scope === "linked" }, "Só as vinculadas a ela"), h("option", { value: "all", selected: equipe.scope === "all" }, "Todas as empresas"));
    visao.addEventListener("change", () => (equipe.scope = visao.value));
    const fone = h("input", { class: "input", value: equipe.phone, inputmode: "tel", placeholder: "(00) 00000-0000" });
    fone.addEventListener("input", () => (equipe.phone = fone.value));
    const conta = h("input", { type: "checkbox", checked: equipe.countsHours });
    conta.addEventListener("change", () => (equipe.countsHours = conta.checked));
    camposEquipe.append(
      h(
        "div",
        { class: "two" },
        rotulo("Visão das empresas", visao, admin.checked ? "Administradores sempre veem todas." : null),
        rotulo("Celular", fone),
        rotulo("Salário mensal (R$)", campoNumero({ valor: equipe.salary, nulo: true, placeholder: "Opcional", aoMudar: (v) => (equipe.salary = v) }), "Só administradores veem. Usado na rentabilidade."),
        rotulo("Carga horária (h/mês)", campoNumero({ valor: equipe.monthlyHours, casas: 0, aoMudar: (v) => (equipe.monthlyHours = v) })),
      ),
      h("label", { class: "switch" }, conta, "Contar as horas desta pessoa na capacidade da equipe"),
    );
  };
  papel.addEventListener("change", () => {
    if (!equipe.role && papel.value === "gestor") equipe.scope = "all";
    equipe.role = papel.value;
    desenharEquipe();
  });
  desenharEquipe();
  const equipeParaEnviar = () => {
    const novoT = equipe.role ? { ...equipe, phone: equipe.phone.replace(/\D/g, "") } : null;
    const antes = t0 ? { role: t0.role, scope: t0.scope, phone: t0.phone, salary: t0.salary, monthlyHours: t0.monthlyHours, countsHours: t0.countsHours } : null;
    return JSON.stringify(novoT) === JSON.stringify(antes) ? undefined : novoT;
  };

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
      h("label", { class: "field" }, h("span", {}, "Perfil de acesso"), perfil),
      h("div", { class: "field" }, h("span", {}, "Módulos liberados"), avisoAdmin, avisoPerfil, sel.el),
      h("div", { class: "field" }, h("span", {}, "Equipe"), h("span", { class: "hint" }, "Quem atende as empresas: pode ser vinculado a elas e, nas próximas fases, recebe tarefas e marca tempo."), papel, camposEquipe),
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
    const modulesSel = admin.checked ? [] : sel.valores();
    const team = equipeParaEnviar();
    if (team && (!Number.isFinite(team.monthlyHours) || team.monthlyHours < 1 || team.monthlyHours > 400)) return falha("Carga horária: informe entre 1 e 400 horas por mês.");
    const extra = { ...(team === undefined ? {} : { team }), profileId: perfil.value || null };
    salvar.disabled = true;
    try {
      const r = novo
        ? await api("/api/users", { action: "create", name: nome.value, email: email.value, password: senha.value, isAdmin: admin.checked, modules: modulesSel, ...extra })
        : await api("/api/users", { action: "save", id: usuario.id, revision: usuario.revision, name: nome.value, email: email.value, isAdmin: admin.checked, active: ativo.checked, modules: modulesSel, ...extra });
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
