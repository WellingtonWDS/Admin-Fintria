// Apoio de uma empresa (ou geral): senhas, anotações, atas e links.
// Senhas: a lista nunca traz o conteúdo; "Copiar" e "Mostrar" pedem a senha ao servidor,
// que registra o acesso. "Mostrar" esconde de novo depois de 20 segundos.
import { api } from "../../api.js";
import { colocar, formatDateTime, h, icon, openDialog, toast } from "../../dom.js";
import { campoData } from "../datas.js";
import { gerarSenha, lerParticipantes, validarItemApoio, validarSenha } from "../../shared/apoio.js";
import { formatarDataCurta, hojeBrasil } from "../../shared/tarefas.js";
import { vazio } from "../tarefas/comum.js";

const ABAS = [
  ["senhas", "Senhas", "secrets"],
  ["anotacoes", "Anotações", "nota"],
  ["atas", "Atas", "ata"],
  ["links", "Links", "link"],
];
const TIPO_DA_ABA = { anotacoes: "nota", atas: "ata", links: "link" };
const MOSTRAR_POR = 20000;

export async function renderEmpresaApoio(ctx, alvo, abaInicial) {
  const { area } = ctx;
  const company = alvo === "geral" ? null : alvo;
  const base = `#/m/apoio/${alvo}`;
  let aba = ABAS.some(([k]) => k === abaInicial) ? abaInicial : "senhas";
  let dados;
  let termo = "";
  const cabeca = h("div", { class: "section-head" });
  const abas = h("nav", { class: "tabs", "aria-label": "Seções do apoio" });
  const barra = h("div", { class: "toolbar" });
  const lista = h("div", { class: "stack" });
  colocar(area, h("a", { class: "muted small back", href: "#/m/apoio" }, "‹ Apoio"), cabeca, abas, h("div", { class: "card" }, barra), lista);

  async function carregar() {
    try {
      dados = await api(`/api/support?view=company&company=${company || "general"}`);
    } catch (e) {
      return colocar(lista, h("div", { class: "card" }, vazio("Não foi possível abrir", e.message, "key")));
    }
    desenhar();
  }

  function desenhar() {
    const c = dados.company;
    colocar(
      cabeca,
      h("div", {}, h("h2", {}, c ? c.name : "Geral da Fintria"), h("p", { class: "muted" }, c ? "Acessos, anotações, atas de reunião e links da empresa." : "Itens internos, que não são de uma empresa.")),
      c
        ? h(
            "div",
            { class: "row" },
            c.driveUrl ? h("a", { class: "btn btn-sm", href: c.driveUrl, target: "_blank", rel: "noopener noreferrer" }, icon("external"), "Pasta no Drive") : null,
            h("a", { class: "btn btn-sm", href: `#/m/tarefas/empresa/${c.id}` }, icon("check"), "Tarefas"),
          )
        : null,
    );
    const contagem = {
      senhas: dados.secrets.length,
      anotacoes: dados.items.filter((i) => i.kind === "nota").length,
      atas: dados.items.filter((i) => i.kind === "ata").length,
      links: dados.items.filter((i) => i.kind === "link").length + (c ? c.links.length + (c.driveUrl ? 1 : 0) : 0),
    };
    colocar(
      abas,
      ABAS.map(([k, t]) =>
        h(
          "a",
          {
            href: `${base}/${k}`,
            "aria-current": k === aba ? "page" : null,
            onclick: (e) => {
              e.preventDefault();
              aba = k;
              history.replaceState(null, "", `${base}/${k}`);
              desenhar();
            },
          },
          t,
          contagem[k] ? h("span", { class: "tab-count" }, String(contagem[k])) : null,
        ),
      ),
    );
    const busca = h("input", { class: "input", type: "search", placeholder: "Buscar", value: termo, "aria-label": "Buscar" });
    busca.addEventListener("input", () => {
      termo = busca.value;
      desenharLista();
    });
    const rotuloNovo = { senhas: "Nova senha", anotacoes: "Nova anotação", atas: "Nova ata", links: "Novo link" }[aba];
    colocar(
      barra,
      busca,
      h("span", { class: "grow" }),
      dados.canEdit && (aba !== "senhas" || dados.vault)
        ? h("button", { class: "btn btn-primary btn-sm", type: "button", onclick: () => (aba === "senhas" ? editarSenha(null) : editarItem(null, TIPO_DA_ABA[aba])) }, icon("plus"), rotuloNovo)
        : null,
    );
    desenharLista();
  }

  const confere = (...textos) => {
    const t = termo.trim().toLocaleLowerCase("pt-BR");
    return !t || textos.some((x) => String(x || "").toLocaleLowerCase("pt-BR").includes(t));
  };

  function desenharLista() {
    if (aba === "senhas") return colocar(lista, senhas());
    const tipo = TIPO_DA_ABA[aba];
    const itens = dados.items.filter((i) => i.kind === tipo && confere(i.title, i.body, i.url, ...(i.participants || [])));
    const cadastro =
      aba === "links" && dados.company
        ? [...(dados.company.driveUrl ? [{ title: "Pasta no Google Drive", url: dados.company.driveUrl }] : []), ...dados.company.links].filter((l) => confere(l.title, l.url))
        : [];
    colocar(
      lista,
      cadastro.length
        ? h(
            "div",
            { class: "card" },
            h("div", { class: "card-head" }, h("div", {}, h("h2", {}, "Do cadastro da empresa"), h("p", { class: "muted small" }, "Altere estes links na ficha da empresa (módulo Empresas)."))),
            h("ul", { class: "support-links" }, cadastro.map((l) => h("li", {}, linkExterno(l.title, l.url)))),
          )
        : null,
      itens.length ? itens.map((i) => (tipo === "ata" ? cartaoAta(i) : tipo === "link" ? cartaoLink(i) : cartaoNota(i))) : !cadastro.length ? h("div", { class: "card" }, vazioDe(tipo)) : null,
    );
  }

  const vazioDe = (tipo) =>
    termo
      ? vazio("Nada encontrado", "Confira o termo buscado.", "search")
      : {
          nota: vazio("Nenhuma anotação", "Registre combinados, particularidades e orientações da empresa.", "file"),
          ata: vazio("Nenhuma ata", "Registre as reuniões: data, participantes, assunto e o que foi combinado.", "file"),
          link: vazio("Nenhum link", "Guarde os endereços que a equipe usa no dia a dia.", "external"),
        }[tipo];

  const linkExterno = (titulo, url) => h("a", { href: url, target: "_blank", rel: "noopener noreferrer", class: "link-strong" }, icon("external"), titulo);
  const rodape = (i) => h("p", { class: "muted small" }, `Atualizado em ${formatDateTime(i.updatedAt)}${i.updatedBy ? ` por ${i.updatedBy}` : ""}`);
  const acoes = (i) =>
    dados.canEdit
      ? h(
          "div",
          { class: "row nowrap" },
          h("button", { class: "btn btn-sm btn-ghost", type: "button", onclick: () => editarItem(i, i.kind) }, icon("edit"), "Editar"),
          h("button", { class: "btn btn-sm btn-ghost btn-danger", type: "button", "aria-label": `Excluir ${i.title}`, onclick: () => excluirItem(i) }, icon("trash")),
        )
      : null;

  function cartaoNota(i) {
    return h(
      "article",
      { class: `card support-card${i.pinned ? " pinned" : ""}` },
      h("div", { class: "card-head" }, h("div", {}, h("h3", {}, i.pinned ? h("span", { class: "pin", title: "Fixada no topo" }, icon("pin")) : null, i.title)), acoes(i)),
      h("div", { class: "card-body" }, i.body ? h("div", { class: "support-text" }, i.body) : h("p", { class: "muted" }, "Sem texto."), i.url ? linkExterno("Abrir link", i.url) : null, rodape(i)),
    );
  }
  function cartaoAta(i) {
    const texto = h("div", { class: "support-text clamp" }, i.body || "Sem texto.");
    const longo = (i.body || "").length > 400 || (i.body || "").split("\n").length > 6;
    return h(
      "article",
      { class: "card support-card" },
      h(
        "div",
        { class: "card-head" },
        h("div", {}, h("span", { class: "badge badge-brand" }, formatarDataCurta(i.date)), h("h3", {}, i.title)),
        acoes(i),
      ),
      h(
        "div",
        { class: "card-body" },
        i.participants.length ? h("p", { class: "small" }, h("strong", {}, "Participantes: "), i.participants.join(", ")) : null,
        texto,
        longo
          ? h(
              "button",
              {
                class: "btn btn-sm btn-ghost",
                type: "button",
                onclick: (e) => {
                  texto.classList.toggle("clamp");
                  e.currentTarget.textContent = texto.classList.contains("clamp") ? "Ler a ata completa" : "Recolher";
                },
              },
              "Ler a ata completa",
            )
          : null,
        i.url ? linkExterno("Arquivo da reunião", i.url) : null,
        rodape(i),
      ),
    );
  }
  function cartaoLink(i) {
    return h(
      "article",
      { class: "card support-card" },
      h("div", { class: "card-head" }, h("div", {}, h("h3", {}, linkExterno(i.title, i.url)), h("p", { class: "muted small break" }, i.url)), acoes(i)),
      i.body ? h("div", { class: "card-body" }, h("div", { class: "support-text" }, i.body)) : null,
    );
  }

  // ---------------------------------------------------------------------- senhas ---
  function senhas() {
    if (!dados.vault)
      return h(
        "div",
        { class: "alert alert-warn" },
        dados.isAdmin ? "O cofre de senhas não está configurado: crie a variável VAULT_KEY na Vercel (veja docs/implantacao.md)." : "O cofre de senhas ainda não está configurado. Peça a um administrador.",
      );
    const itens = dados.secrets.filter((s) => confere(s.title, s.login, s.url, s.notes));
    if (!itens.length)
      return h("div", { class: "card" }, termo ? vazio("Nada encontrado", "Confira o termo buscado.", "search") : vazio("Nenhuma senha salva", "Guarde aqui os acessos da empresa: bancos, sistema financeiro, prefeitura, e-mail…", "lock"));
    return h(
      "div",
      { class: "card" },
      h("ul", { class: "secret-list" }, itens.map(linhaSenha)),
      h("p", { class: "hint card-foot" }, "As senhas ficam criptografadas. Cada cópia ou exibição fica registrada com nome, data e hora."),
    );
  }

  function linhaSenha(s) {
    const valor = h("code", { class: "secret-value" }, "••••••••••");
    let timer;
    const esconder = () => {
      clearTimeout(timer);
      valor.textContent = "••••••••••";
      valor.classList.remove("shown");
      mostrar.textContent = "";
      mostrar.append(icon("eye"), "Mostrar");
    };
    const pedir = async (purpose) => (await api("/api/support", { action: "reveal", id: s.id, purpose })).secret;
    const copiar = async (btn) => {
      btn.disabled = true;
      try {
        await navigator.clipboard.writeText(await pedir("copiar"));
        toast("Senha copiada. Cole onde precisar.");
      } catch (e) {
        toast(e instanceof Error && e.message ? e.message : "Não foi possível copiar.", "error");
      } finally {
        btn.disabled = false;
      }
    };
    const mostrar = h("button", { class: "btn btn-sm btn-ghost", type: "button" }, icon("eye"), "Mostrar");
    mostrar.addEventListener("click", async () => {
      if (valor.classList.contains("shown")) return esconder();
      try {
        valor.textContent = await pedir("exibir");
        valor.classList.add("shown");
        mostrar.textContent = "Esconder";
        timer = setTimeout(esconder, MOSTRAR_POR);
      } catch (e) {
        toast(e.message, "error");
      }
    });
    const copiarLogin = async () => {
      try {
        await navigator.clipboard.writeText(s.login);
        toast("Usuário copiado.");
      } catch {
        toast("Não foi possível copiar.", "error");
      }
    };
    return h(
      "li",
      { class: "secret-row" },
      h(
        "div",
        { class: "secret-main" },
        h("strong", {}, s.title, s.restricted ? h("span", { class: "badge badge-warn", title: "Só administradores veem esta senha" }, "Restrita") : null),
        s.url ? h("a", { class: "muted small break", href: s.url, target: "_blank", rel: "noopener noreferrer" }, s.url) : null,
        s.notes ? h("span", { class: "muted small" }, s.notes) : null,
        h(
          "span",
          { class: "muted small" },
          s.lastAccess ? `Último acesso: ${s.lastAccess.by || "—"} em ${formatDateTime(s.lastAccess.at)}` : "Ainda não acessada",
          ` · senha alterada em ${formatDateTime(s.secretChangedAt)}`,
        ),
      ),
      h(
        "div",
        { class: "secret-fields" },
        s.login
          ? h("button", { class: "secret-login", type: "button", title: "Copiar usuário", onclick: copiarLogin }, h("span", { class: "muted small" }, "Usuário"), h("span", {}, s.login), icon("copy"))
          : null,
        h("div", { class: "secret-pass" }, h("span", { class: "muted small" }, "Senha"), valor),
      ),
      h(
        "div",
        { class: "secret-actions" },
        h("button", { class: "btn btn-sm btn-primary", type: "button", onclick: (e) => copiar(e.currentTarget) }, icon("copy"), "Copiar senha"),
        mostrar,
        dados.isAdmin ? h("button", { class: "btn btn-sm btn-ghost", type: "button", onclick: () => historico(s) }, "Histórico") : null,
        dados.canEdit
          ? [
              h("button", { class: "btn btn-sm btn-ghost", type: "button", onclick: () => editarSenha(s) }, icon("edit"), "Editar"),
              h("button", { class: "btn btn-sm btn-ghost btn-danger", type: "button", "aria-label": `Excluir ${s.title}`, onclick: () => excluirSenha(s) }, icon("trash")),
            ]
          : null,
      ),
    );
  }

  // --------------------------------------------------------------------- diálogos ---
  const cabecalho = (titulo, close) =>
    h("div", { class: "dialog-head" }, h("h2", {}, titulo), h("button", { class: "btn btn-ghost btn-sm", type: "button", "aria-label": "Fechar", onclick: () => close() }, "✕"));
  const campo = (rotulo, el, dica) => h("label", { class: "field" }, h("span", {}, rotulo), el, dica ? h("span", { class: "hint" }, dica) : null);

  async function editarItem(i, tipo) {
    const v = i ? { ...i, participants: i.participants.join(", ") } : { kind: tipo, title: "", body: "", url: "", pinned: false, date: hojeBrasil(), participants: "" };
    const salvo = await openDialog((close) => {
      const erro = h("div", { class: "alert alert-error", hidden: true });
      const titulo = h("input", { class: "input", type: "text", maxlength: 160, value: v.title, required: true });
      const corpo = h("textarea", { class: "input", rows: tipo === "link" ? 3 : 10, maxlength: 20000 }, v.body);
      const url = h("input", { class: "input", type: "url", maxlength: 1000, value: v.url, placeholder: "https://" });
      const data = h("input", { class: "input", type: "date", value: v.date || "" });
      const part = h("input", { class: "input", type: "text", value: v.participants, placeholder: "Ana, Bruno, cliente…" });
      const fixar = h("input", { type: "checkbox", checked: v.pinned });
      const salvar = async (e) => {
        e.preventDefault();
        const item = { kind: tipo, title: titulo.value, body: corpo.value, url: url.value, pinned: fixar.checked, date: data.value, participants: lerParticipantes(part.value) };
        try {
          validarItemApoio(item);
          const r = await api("/api/support", { action: "itemSave", id: i?.id, revision: i?.revision, company, item });
          close(r.item);
        } catch (ex) {
          erro.textContent = ex.message;
          erro.hidden = false;
        }
      };
      const nomes = { nota: ["Anotação", "Título"], ata: ["Ata de reunião", "Assunto"], link: ["Link", "Título"] }[tipo];
      return h(
        "form",
        { class: "dialog dialog-wide", onsubmit: salvar },
        cabecalho(i ? `Editar ${nomes[0].toLowerCase()}` : { nota: "Nova anotação", ata: "Nova ata de reunião", link: "Novo link" }[tipo], close),
        h(
          "div",
          { class: "dialog-body" },
          erro,
          tipo === "ata" ? h("div", { class: "two" }, campo("Data da reunião", campoData(data, { sentido: "passado" })), campo("Participantes", part, "Separe os nomes por vírgula.")) : null,
          campo(nomes[1], titulo),
          tipo === "link" ? campo("Endereço", url) : null,
          campo(tipo === "ata" ? "O que foi tratado e combinado" : tipo === "link" ? "Descrição (opcional)" : "Texto", corpo),
          tipo === "ata" ? campo("Link do arquivo (opcional)", url, "Gravação, apresentação ou documento no Google Drive.") : null,
          tipo === "nota" ? campo("Link (opcional)", url) : null,
          tipo === "nota" ? h("label", { class: "switch" }, fixar, "Fixar no topo") : null,
        ),
        h("div", { class: "dialog-foot" }, h("button", { class: "btn", type: "button", onclick: () => close() }, "Cancelar"), h("button", { class: "btn btn-primary", type: "submit" }, "Salvar")),
      );
    });
    if (salvo) {
      toast("Salvo.");
      await carregar();
    }
  }

  async function excluirItem(i) {
    if (!confirm(`Excluir "${i.title}"?`)) return;
    try {
      await api("/api/support", { action: "itemDelete", id: i.id, revision: i.revision });
      toast("Excluído.");
      await carregar();
    } catch (e) {
      toast(e.message, "error");
    }
  }

  async function editarSenha(s) {
    const salvo = await openDialog((close) => {
      const erro = h("div", { class: "alert alert-error", hidden: true });
      const titulo = h("input", { class: "input", type: "text", maxlength: 160, value: s?.title || "", placeholder: "Ex.: Internet banking Itaú", required: true });
      const url = h("input", { class: "input", type: "url", maxlength: 1000, value: s?.url || "", placeholder: "https://" });
      const login = h("input", { class: "input", type: "text", maxlength: 200, value: s?.login || "", autocomplete: "off" });
      const senha = h("input", { class: "input", type: "password", maxlength: 500, autocomplete: "new-password", placeholder: s ? "Deixe em branco para manter a atual" : "" });
      const notas = h("textarea", { class: "input", rows: 3, maxlength: 1000 }, s?.notes || "");
      const restrita = h("input", { type: "checkbox", checked: !!s?.restricted });
      const ver = h("button", { class: "btn btn-sm btn-ghost", type: "button", "aria-label": "Mostrar a senha digitada", onclick: () => (senha.type = senha.type === "password" ? "text" : "password") }, icon("eye"));
      const gerar = h(
        "button",
        {
          class: "btn btn-sm",
          type: "button",
          onclick: () => {
            senha.value = gerarSenha(16, (n) => crypto.getRandomValues(new Uint8Array(n)));
            senha.type = "text";
          },
        },
        "Gerar senha forte",
      );
      const salvar = async (e) => {
        e.preventDefault();
        const secret = { title: titulo.value, url: url.value, login: login.value, notes: notas.value, restricted: restrita.checked, secret: senha.value };
        try {
          validarSenha(secret, !s);
          const r = await api("/api/support", { action: "secretSave", id: s?.id, revision: s?.revision, company, secret });
          close(r.secret);
        } catch (ex) {
          erro.textContent = ex.message;
          erro.hidden = false;
        }
      };
      return h(
        "form",
        { class: "dialog", onsubmit: salvar, autocomplete: "off" },
        cabecalho(s ? "Editar senha" : "Nova senha", close),
        h(
          "div",
          { class: "dialog-body" },
          erro,
          campo("Nome do acesso", titulo),
          campo("Endereço (opcional)", url),
          campo("Usuário", login),
          h("label", { class: "field" }, h("span", {}, "Senha"), h("div", { class: "input-row" }, senha, ver, gerar)),
          campo("Observação", notas, "Não escreva senhas aqui: este campo não é criptografado."),
          dados.isAdmin ? h("label", { class: "switch" }, restrita, "Restrita: só administradores veem") : null,
        ),
        h("div", { class: "dialog-foot" }, h("button", { class: "btn", type: "button", onclick: () => close() }, "Cancelar"), h("button", { class: "btn btn-primary", type: "submit" }, "Salvar")),
      );
    });
    if (salvo) {
      toast("Senha salva.");
      await carregar();
    }
  }

  async function excluirSenha(s) {
    if (!confirm(`Excluir a senha "${s.title}"? Ela não poderá ser recuperada.`)) return;
    try {
      await api("/api/support", { action: "secretDelete", id: s.id, revision: s.revision });
      toast("Senha excluída.");
      await carregar();
    } catch (e) {
      toast(e.message, "error");
    }
  }

  async function historico(s) {
    let lista;
    try {
      lista = (await api(`/api/support?view=history&id=${s.id}`)).history;
    } catch (e) {
      return toast(e.message, "error");
    }
    const acao = (x) =>
      x.action === "support.secret.reveal"
        ? x.purpose === "copiar"
          ? "Copiou a senha"
          : "Viu a senha"
        : x.action === "support.secret.create"
          ? "Cadastrou"
          : x.action === "support.secret.delete"
            ? "Excluiu"
            : x.secretChanged
              ? "Alterou a senha"
              : "Alterou os dados";
    await openDialog((close) =>
      h(
        "div",
        { class: "dialog" },
        cabecalho(`Histórico: ${s.title}`, close),
        h(
          "div",
          { class: "dialog-body" },
          lista.length
            ? h(
                "table",
                { class: "mini-table" },
                h("tbody", {}, lista.map((x) => h("tr", {}, h("td", { class: "nowrap" }, formatDateTime(x.at)), h("td", {}, x.by || "—"), h("td", {}, acao(x))))),
              )
            : h("p", { class: "muted" }, "Sem registros."),
        ),
        h("div", { class: "dialog-foot" }, h("button", { class: "btn", type: "button", onclick: () => close() }, "Fechar")),
      ),
    );
  }

  await carregar();
}
