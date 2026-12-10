const form = document.getElementById("login");
const erro = document.getElementById("erro");

function destino() {
  const next = new URLSearchParams(location.search).get("next");
  return next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/api/") && !next.startsWith("/login.html")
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
    if (r.ok) return location.replace(destino());
    const body = await r.json().catch(() => ({}));
    erro.textContent = body.error || "Não foi possível entrar.";
  } catch {
    erro.textContent = "Sem conexão. Tente novamente.";
  }
  erro.hidden = false;
  botao.disabled = false;
  botao.textContent = "Entrar";
});
