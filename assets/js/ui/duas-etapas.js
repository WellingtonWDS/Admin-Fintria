// Verificação em duas etapas: cartão em Minha conta (ativar, novos códigos, desativar) e cartão
// de segurança da equipe em Usuários (exigir, situação de cada pessoa, redefinir).
import { api } from "../api.js";
import { baixarArquivo, colocar, formatDate, h, icon, openDialog, toast } from "../dom.js";

const SVG = "http://www.w3.org/2000/svg";

// QR code (matriz de "0"/"1" vinda do servidor) desenhado em SVG, um retângulo por trecho escuro.
export function qrSvg(linhas, tamanho = 200) {
  const n = linhas.length;
  const borda = 4;
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", `0 0 ${n + borda * 2} ${n + borda * 2}`);
  svg.setAttribute("width", String(tamanho));
  svg.setAttribute("height", String(tamanho));
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "QR code para o aplicativo autenticador");
  svg.setAttribute("shape-rendering", "crispEdges");
  const fundo = document.createElementNS(SVG, "rect");
  fundo.setAttribute("width", "100%");
  fundo.setAttribute("height", "100%");
  fundo.setAttribute("fill", "#ffffff");
  svg.append(fundo);
  let d = "";
  linhas.forEach((l, y) => {
    for (const m of l.matchAll(/1+/g)) d += `M${m.index + borda} ${y + borda}h${m[0].length}v1h-${m[0].length}z`;
  });
  const p = document.createElementNS(SVG, "path");
  p.setAttribute("d", d);
  p.setAttribute("fill", "#000000");
  svg.append(p);
  return svg;
}

const campoCodigo = (extra = {}) =>
  h("input", {
    class: "input input-codigo",
    name: "code",
    inputmode: "numeric",
    autocomplete: "one-time-code",
    maxlength: "7",
    placeholder: "000000",
    required: true,
    ...extra,
  });

// Mostra os códigos de recuperação uma vez, com copiar e baixar.
function mostrarRecuperacao(codigos, titulo) {
  const texto = `Fintria Admin — códigos de recuperação da verificação em duas etapas\nCada código vale uma vez.\n\n${codigos.join("\n")}\n`;
  return openDialog((close) =>
    h(
      "div",
      { class: "dialog" },
      h("div", { class: "dialog-head" }, h("h2", {}, titulo)),
      h(
        "div",
        { class: "dialog-body" },
      h("p", {}, "Guarde estes códigos num lugar seguro (por exemplo, no seu gerenciador de senhas). Se perder o celular, entre com um deles no lugar do código do aplicativo. Cada um vale uma vez."),
      h("ol", { class: "codigos-recuperacao" }, codigos.map((c) => h("li", {}, h("code", {}, c)))),
      h("p", { class: "alert alert-warn" }, "Eles não aparecem de novo. Se perder, gere novos em Minha conta."),
      ),
      h(
        "div",
        { class: "dialog-foot" },
        h("button", { class: "btn", type: "button", onclick: () => navigator.clipboard?.writeText(texto).then(() => toast("Códigos copiados.")) }, icon("copy"), "Copiar"),
        h("button", { class: "btn", type: "button", onclick: () => baixarArquivo("fintria-codigos-de-recuperacao.txt", texto) }, icon("download"), "Baixar"),
        h("button", { class: "btn btn-primary", type: "button", onclick: () => close(true) }, "Já guardei"),
      ),
    ),
  );
}

// Pede o código atual do aplicativo e executa a ação; devolve a resposta ou null se cancelar.
function pedirCodigo(titulo, texto, rotuloBotao, acao, perigo = false) {
  return openDialog((close) => {
    const codigo = campoCodigo({ autofocus: true });
    const erro = h("div", { class: "alert alert-error", role: "alert", hidden: true });
    const botao = h("button", { class: `btn ${perigo ? "btn-danger" : "btn-primary"}`, type: "submit" }, rotuloBotao);
    const form = h(
      "form",
      { class: "dialog", novalidate: true },
      h("div", { class: "dialog-head" }, h("h2", {}, titulo), h("p", { class: "muted small" }, texto)),
      h("div", { class: "dialog-body" }, h("label", { class: "field" }, h("span", {}, "Código do aplicativo (6 dígitos)"), codigo), erro),
      h("div", { class: "dialog-foot" }, h("button", { class: "btn", type: "button", onclick: () => close(null) }, "Cancelar"), botao),
    );
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      erro.hidden = true;
      botao.disabled = true;
      try {
        close(await acao(codigo.value.trim()));
      } catch (ex) {
        erro.textContent = ex.message;
        erro.hidden = false;
        botao.disabled = false;
        codigo.select();
      }
    });
    return form;
  });
}

export function cartaoDuasEtapas(user, refreshUser) {
  const corpo = h("div", { class: "card-body stack" });
  const cartao = h("div", { class: "card", id: "duas-etapas" }, corpo);
  let mfa = user.mfa || { enabled: false };

  async function atualizar(novo) {
    const antes = mfa.setupRequired;
    mfa = novo;
    if (antes && !novo.setupRequired) {
      await refreshUser();
      return;
    }
    desenhar();
  }

  async function ativar() {
    let dados;
    try {
      dados = await api("/api/account", { action: "mfaStart" });
    } catch (e) {
      toast(e.message, "error");
      return;
    }
    const codigo = campoCodigo();
    const erro = h("div", { class: "alert alert-error", role: "alert", hidden: true });
    const botao = h("button", { class: "btn btn-primary", type: "submit" }, "Confirmar e ativar");
    const form = h(
      "form",
      { class: "stack", novalidate: true },
      h("h2", {}, "Ativar a verificação em duas etapas"),
      h(
        "ol",
        { class: "passos" },
        h("li", {}, "Instale no celular um aplicativo autenticador: Google Authenticator, Microsoft Authenticator, Authy ou o do seu gerenciador de senhas."),
        h(
          "li",
          {},
          "No aplicativo, toque em adicionar conta e leia o QR code:",
          h("div", { class: "qr" }, qrSvg(dados.qr)),
          h("span", { class: "small muted" }, "Sem câmera? Digite a chave: "),
          h("code", { class: "chave-totp" }, dados.secret),
        ),
        h("li", {}, h("label", { class: "field" }, h("span", {}, "Digite o código de 6 dígitos que aparece no aplicativo"), codigo)),
      ),
      erro,
      h("div", { class: "acoes-linha" }, h("button", { class: "btn", type: "button", onclick: desenhar }, "Cancelar"), botao),
    );
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      erro.hidden = true;
      botao.disabled = true;
      try {
        const r = await api("/api/account", { action: "mfaEnable", code: codigo.value.trim() });
        await mostrarRecuperacao(r.recoveryCodes, "Verificação ativada");
        toast("Verificação em duas etapas ativada.");
        await atualizar(r.mfa);
      } catch (ex) {
        erro.textContent = ex.message;
        erro.hidden = false;
        botao.disabled = false;
        codigo.select();
      }
    });
    colocar(corpo, form);
    codigo.focus();
  }

  async function novosCodigos() {
    const r = await pedirCodigo("Novos códigos de recuperação", "Os códigos antigos deixam de valer.", "Gerar códigos", (code) =>
      api("/api/account", { action: "mfaRecovery", code }),
    );
    if (!r) return;
    await mostrarRecuperacao(r.recoveryCodes, "Novos códigos de recuperação");
    await atualizar(r.mfa);
  }

  async function desativar() {
    const r = await pedirCodigo(
      "Desativar a verificação em duas etapas",
      "O acesso volta a pedir só e-mail e senha. Os códigos de recuperação deixam de valer.",
      "Desativar",
      (code) => api("/api/account", { action: "mfaDisable", code }),
      true,
    );
    if (!r) return;
    toast("Verificação em duas etapas desativada.");
    await atualizar(r.mfa);
  }

  async function esquecer() {
    if (!confirm("Esquecer os aparelhos lembrados? O próximo acesso em cada um (este também) volta a pedir o código.")) return;
    try {
      await atualizar((await api("/api/account", { action: "mfaForgetDevices" })).mfa);
      toast("Aparelhos esquecidos.");
    } catch (e) {
      toast(e.message, "error");
    }
  }

  function desenhar() {
    const obrigatoria = mfa.required && mfa.enforced;
    colocar(corpo, 
      h("h2", {}, "Verificação em duas etapas"),
      mfa.enabled
        ? [
            h(
              "p",
              {},
              h("span", { class: "badge badge-ok" }, "Ativa"),
              ` desde ${formatDate(mfa.enabledAt)}. Ao entrar, depois da senha, o sistema pede o código do aplicativo autenticador.`,
            ),
            h(
              "p",
              { class: mfa.recoveryLeft <= 3 ? "alert alert-warn" : "muted small" },
              mfa.recoveryLeft === 1 ? "Resta 1 código de recuperação." : `Restam ${mfa.recoveryLeft} códigos de recuperação.`,
              mfa.recoveryLeft <= 3 ? " Gere novos códigos." : "",
            ),
            h(
              "div",
              { class: "acoes-linha" },
              h("button", { class: "btn", type: "button", onclick: novosCodigos }, "Gerar novos códigos de recuperação"),
              obrigatoria ? null : h("button", { class: "btn btn-ghost", type: "button", onclick: desativar }, "Desativar"),
            ),
            mfa.trustedDevices
              ? h(
                  "p",
                  { class: "muted small" },
                  mfa.trustedDevices === 1 ? "1 aparelho não pede o código por até 7 dias. " : `${mfa.trustedDevices} aparelhos não pedem o código por até 7 dias. `,
                  h("button", { class: "btn-link", type: "button", onclick: esquecer }, "Esquecer aparelhos"),
                )
              : null,
            obrigatoria ? h("p", { class: "muted small" }, "Obrigatória para o seu acesso (administrador ou cofre de senhas).") : null,
          ]
        : [
            h(
              "p",
              {},
              "Além da senha, o sistema pede um código de 6 dígitos que muda a cada 30 segundos no seu celular. Se alguém descobrir a sua senha, ainda assim não consegue entrar.",
            ),
            mfa.required
              ? h("p", { class: "muted small" }, mfa.enforced ? "Obrigatória para o seu acesso (administrador ou cofre de senhas)." : "Recomendada para o seu acesso (administrador ou cofre de senhas).")
              : null,
            h("div", {}, h("button", { class: "btn btn-primary", type: "button", onclick: ativar }, icon("lock"), "Ativar")),
          ],
    );
  }

  desenhar();
  return cartao;
}

// Usuários › Segurança: exigir a verificação, situação de cada pessoa e redefinição.
export function cartaoSegurancaEquipe(ctx) {
  const corpo = h("div", { class: "card-body stack" }, h("p", { class: "muted" }, "Carregando…"));
  const cartao = h("div", { class: "card" }, corpo);

  function desenhar(s) {
    const precisa = s.users.filter((u) => u.active && u.required);
    const faltam = precisa.filter((u) => !u.enabled);
    const chave = h("input", { type: "checkbox", checked: s.enforced });
    chave.addEventListener("change", async () => {
      if (chave.checked && faltam.length && !confirm(`${faltam.length === 1 ? "1 pessoa ainda não ativou" : `${faltam.length} pessoas ainda não ativaram`} a verificação. Ao entrar, elas só vão conseguir usar o sistema depois de ativar. Exigir agora?`)) {
        chave.checked = false;
        return;
      }
      chave.disabled = true;
      try {
        desenhar((await api("/api/users", { action: "mfaEnforce", enforced: chave.checked })).security);
        toast(chave.checked ? "Verificação em duas etapas exigida." : "Exigência desligada.");
      } catch (e) {
        toast(e.message, "error");
        chave.checked = !chave.checked;
        chave.disabled = false;
      }
    });
    const redefinir = async (u) => {
      if (!confirm(`Redefinir a verificação em duas etapas de ${u.name}? Use quando a pessoa perdeu o celular e os códigos de recuperação. As sessões dela são encerradas e, no próximo acesso, ela ativa de novo.`)) return;
      try {
        desenhar((await api("/api/users", { action: "mfaReset", id: u.id })).security);
        toast("Verificação redefinida.");
      } catch (e) {
        toast(e.message, "error");
      }
    };
    colocar(corpo, 
      h("h2", {}, "Verificação em duas etapas"),
      h("p", { class: "muted small" }, "Obrigatória, quando exigida, para administradores e para quem tem o módulo Apoio (cofre de senhas). Cada pessoa ativa em Minha conta."),
      s.mineEnabled || s.enforced
        ? h("label", { class: "switch" }, chave, h("span", {}, "Exigir de administradores e de quem acessa o cofre de senhas"))
        : h("p", { class: "alert" }, "Para exigir da equipe, ative primeiro a sua verificação em ", h("a", { href: "#/conta" }, "Minha conta"), "."),
      s.enforced && s.updatedBy ? h("p", { class: "muted small" }, `Exigida desde ${formatDate(s.updatedAt)}, por ${s.updatedBy}.`) : null,
      h(
        "div",
        { class: "table-wrap" },
        h(
          "table",
          {},
          h("thead", {}, h("tr", {}, h("th", {}, "Pessoa"), h("th", {}, "Precisa?"), h("th", {}, "Situação"), h("th", {}, h("span", { class: "sr-only" }, "Ações")))),
          h(
            "tbody",
            {},
            s.users
              .filter((u) => u.active)
              .map((u) =>
                h(
                  "tr",
                  {},
                  h("td", {}, u.name),
                  h("td", {}, u.required ? "Sim" : "Não"),
                  h(
                    "td",
                    {},
                    u.enabled
                      ? h("span", { class: "badge badge-ok" }, `Ativa desde ${formatDate(u.enabledAt)}`)
                      : h("span", { class: u.required ? "badge badge-warn" : "badge" }, "Não ativada"),
                    u.enabled && u.recoveryLeft <= 3 ? h("span", { class: "muted small" }, ` · ${u.recoveryLeft} código(s) de recuperação`) : null,
                  ),
                  h(
                    "td",
                    { class: "actions" },
                    u.enabled && u.id !== ctx.user.id ? h("button", { class: "btn btn-sm btn-ghost", type: "button", onclick: () => redefinir(u) }, "Redefinir") : null,
                  ),
                ),
              ),
          ),
        ),
      ),
    );
  }

  api("/api/users?view=security")
    .then((r) => desenhar(r.security))
    .catch((e) => colocar(corpo, h("div", { class: "alert alert-error" }, e.message)));
  return cartao;
}
