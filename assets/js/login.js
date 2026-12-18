import { h } from "./dom.js";

const form = document.getElementById("login");
const erro = document.getElementById("erro");

function destino() {
  const next = new URLSearchParams(location.search).get("next");
  // Barra invertida e caracteres de controle: "/\site.com" e "/<tab>/site.com" viram "//site.com" (outro site).
  // Mesma regra de safeNext (server/guard.js).
  return next && next.startsWith("/") && !next.startsWith("//") && !/[\\\u0000-\u001f\u007f]/.test(next) && !next.startsWith("/api/") && !next.startsWith("/login.html")
    ? next
    : "/";
}

// Já logado: segue direto.
fetch("/api/auth", { credentials: "same-origin" }).then((r) => {
  if (r.ok) location.replace(destino());
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  erro.hidden = true;
  const dados = new FormData(form);
  const email = String(dados.get("email") || "").trim();
  const password = String(dados.get("password") || "");
  if (!email || !password) {
    erro.textContent = "Informe e-mail e senha.";
    erro.hidden = false;
    return;
  }
  const botao = form.querySelector("button");
  botao.disabled = true;
  botao.textContent = "Entrando…";
  try {
    const r = await fetch("/api/auth", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "login", email, password }),
    });
    const body = await r.json().catch(() => ({}));
    if (r.ok && body.mfa) return segundaEtapa(body.ticket);
    if (r.ok) return location.replace(destino());
    erro.textContent = body.error || "Não foi possível entrar.";
  } catch {
    erro.textContent = "Sem conexão. Tente novamente.";
  }
  erro.hidden = false;
  botao.disabled = false;
  botao.textContent = "Entrar";
});

// Segunda etapa: código do aplicativo autenticador (ou um código de recuperação).
function segundaEtapa(ticket) {
  let recuperacao = false;
  const codigo = h("input", { class: "input input-codigo", name: "code", required: true });
  const rotulo = h("span");
  const dica = h("p", { class: "small muted" });
  const alternar = h("button", { class: "btn-link", type: "button" });
  const botao = h("button", { class: "btn btn-primary btn-block", type: "submit" }, "Confirmar");
  const lembrar = h("input", { type: "checkbox", name: "remember", checked: true });
  const ajustar = () => {
    rotulo.textContent = recuperacao ? "Código de recuperação" : "Código do aplicativo (6 dígitos)";
    dica.textContent = recuperacao
      ? "Use um dos códigos que você guardou ao ativar a verificação. Cada código vale uma vez."
      : "Abra o aplicativo autenticador no celular (Google Authenticator, Microsoft Authenticator…) e digite o código da conta Fintria Admin.";
    alternar.textContent = recuperacao ? "Usar o código do aplicativo" : "Perdeu o celular? Usar um código de recuperação";
    Object.assign(codigo, recuperacao ? { inputMode: "text", autocomplete: "off", maxLength: 11, placeholder: "XXXXX-XXXXX" } : { inputMode: "numeric", autocomplete: "one-time-code", maxLength: 7, placeholder: "000000" });
    codigo.value = "";
    codigo.focus();
  };
  alternar.addEventListener("click", () => {
    recuperacao = !recuperacao;
    erro.hidden = true;
    ajustar();
  });
  const etapa = h(
    "form",
    { class: "form-narrow", novalidate: true },
    h("label", { class: "field" }, rotulo, codigo),
    dica,
    h("label", { class: "switch" }, lembrar, h("span", { class: "stack-sm" }, h("span", {}, "Não pedir o código neste aparelho por 7 dias"), h("span", { class: "muted small" }, "Desmarque em computador compartilhado ou de outra pessoa."))),
    erro,
    botao,
    alternar,
    h("a", { class: "small", href: "/login.html" }, "Voltar e entrar com outro e-mail"),
  );
  etapa.addEventListener("submit", async (e) => {
    e.preventDefault();
    erro.hidden = true;
    const code = codigo.value.trim();
    if (!code) {
      erro.textContent = "Informe o código.";
      erro.hidden = false;
      return;
    }
    botao.disabled = true;
    botao.textContent = "Conferindo…";
    try {
      const r = await fetch("/api/auth", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "mfa", ticket, code, remember: lembrar.checked }),
      });
      const body = await r.json().catch(() => ({}));
      if (r.ok) {
        return location.replace(destino());
      }
      erro.textContent = body.error || "Não foi possível confirmar.";
    } catch {
      erro.textContent = "Sem conexão. Tente novamente.";
    }
    erro.hidden = false;
    botao.disabled = false;
    botao.textContent = "Confirmar";
    codigo.select();
  });
  document.querySelector(".login-card h1").textContent = "Verificação em duas etapas";
  document.querySelector(".login-card h1 + p").textContent = "Senha conferida. Falta o código de verificação.";
  form.replaceWith(etapa);
  ajustar();
}
