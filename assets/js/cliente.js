// Página do cliente (sem login): proposta (#proposta/<código>), contrato (#contrato/<código>) ou
// relatório mensal (#relatorio/<código>).
// O código do link é o que dá acesso; os dados vêm da /api/public.
import { colocar, h, openDialog, toast } from "./dom.js";
import { formatarDocumento } from "./shared/empresas.js";
import { porPeriodo } from "./shared/precificacao.js";
import { nomeMes } from "./shared/relatorio-cliente.js";
import { baixarPdf, dataBr, dataHoraBr, documentoContrato, documentoProposta, documentoRelatorio, imprimir } from "./ui/documentos.js";

const app = document.getElementById("app");
const [tipo, token] = location.hash.replace(/^#/, "").split("/");

async function pub(body) {
  let r;
  try {
    r = await fetch("/api/public", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, ...body }) });
  } catch {
    throw new Error("Sem conexão. Confira a internet e tente de novo.");
  }
  const d = await r.json().catch(() => null);
  if (!r.ok) throw Object.assign(new Error(d?.error || "Não foi possível concluir. Tente novamente."), { status: r.status });
  return d;
}

const botaoImprimir = (nome) => h("button", { class: "btn btn-sm no-print", type: "button", onclick: () => imprimir(nome) }, "Imprimir ou salvar em PDF");
const aviso = (classe, ...t) => h("div", { class: `alert ${classe} no-print` }, ...t);

function falhou(e) {
  colocar(app, h("div", { class: "card" }, h("div", { class: "empty" }, h("h2", {}, e.status === 404 ? "Link não encontrado" : "Não foi possível abrir"), h("p", {}, e.message))));
}

// ------------------------------------------------------------------------- proposta ---
async function proposta() {
  const { proposal: p } = await pub({ action: "proposal" });
  document.title = `Proposta nº ${p.number} — Fintria`;
  const aberta = p.status === "enviada" && !p.expired;
  const situacao =
    p.status === "aceita"
      ? aviso("alert-ok", `Proposta aceita em ${dataHoraBr(p.decidedAt)}: plano ${p.decision.planName}. Obrigado! A Fintria vai entrar em contato com o contrato.`)
      : p.status === "recusada"
        ? aviso("alert-warn", `Proposta recusada em ${dataHoraBr(p.decidedAt)}. Obrigado pelo retorno.`)
        : p.status === "cancelada"
          ? aviso("alert-warn", "Esta proposta foi cancelada pela Fintria.")
          : p.expired
            ? aviso("alert-warn", `Esta proposta venceu em ${dataBr(p.validUntil)}. ${p.from?.name ? `Fale com ${p.from.name}` : "Fale com a Fintria"} para receber uma nova.`)
            : null;
  const doc = documentoProposta(p, {
    destaque: p.status === "aceita" ? p.decision.planId : null,
    // Botão cheio só no plano recomendado; nos outros, contorno (o destaque conduz a escolha).
    acao: aberta ? (plano) => h("button", { class: `btn ${plano.recomendado ? "btn-primary" : ""} btn-block no-print`, type: "button", onclick: () => aceitar(p, plano) }, plano.recomendado ? "Quero este plano" : "Escolher este plano") : null,
  });
  colocar(
    app,
    h("div", { class: "row between no-print client-bar" }, h("span", { class: "muted small" }, "Proposta enviada pela Fintria"), h("button", { class: "btn btn-sm no-print", type: "button", onclick: () => baixarPdf(doc, `Proposta ${p.number} - Fintria`) }, "Baixar PDF")),
    situacao,
    doc,
    aberta
      ? h(
          "div",
          { class: "row no-print client-foot" },
          h("span", { class: "muted small grow" }, "Ao escolher um plano, a Fintria recebe o aviso e prepara o contrato."),
          h("button", { class: "btn btn-ghost btn-sm", type: "button", onclick: () => recusar(p) }, "Não tenho interesse"),
        )
      : null,
  );
}

function aceitar(p, plano) {
  return openDialog((close) => {
    const erro = h("div", { class: "alert alert-error", hidden: true });
    const nome = h("input", { class: "input", required: true, maxlength: 160, autocomplete: "name", value: p.client.contactName || "" });
    const email = h("input", { class: "input", type: "email", required: true, maxlength: 254, autocomplete: "email", value: p.client.email || "" });
    const form = h(
      "form",
      { class: "dialog" },
      h("div", { class: "dialog-head" }, h("h2", {}, `Plano ${plano.nome}`)),
      h(
        "div",
        { class: "dialog-body" },
        erro,
        h("p", {}, `Confirmar o interesse no plano ${plano.nome}, por ${new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(plano.preco)} ${porPeriodo(p.offer?.modalidade)}?`),
        h("label", { class: "field" }, h("span", {}, "Seu nome"), nome),
        h("label", { class: "field" }, h("span", {}, "Seu e-mail"), email),
        h("p", { class: "hint" }, "Isto não é o contrato: ele vem depois, para leitura e aceite."),
      ),
      h("div", { class: "dialog-foot" }, h("button", { class: "btn", type: "button", onclick: () => close() }, "Voltar"), h("button", { class: "btn btn-primary", type: "submit" }, "Confirmar")),
    );
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      form.querySelector("[type=submit]").disabled = true;
      try {
        await pub({ action: "decide", accept: true, planId: plano.id, name: nome.value, email: email.value });
        close(true);
        toast("Obrigado! Recebemos a sua escolha.");
        await proposta();
      } catch (ex) {
        erro.textContent = ex.message;
        erro.hidden = false;
        form.querySelector("[type=submit]").disabled = false;
      }
    });
    return form;
  });
}

function recusar(p) {
  return openDialog((close) => {
    const erro = h("div", { class: "alert alert-error", hidden: true });
    const nome = h("input", { class: "input", required: true, maxlength: 160, autocomplete: "name", value: p.client.contactName || "" });
    const motivo = h("textarea", { class: "input", rows: 3, maxlength: 1000, placeholder: "Opcional: conte o motivo, para melhorarmos." });
    const form = h(
      "form",
      { class: "dialog" },
      h("div", { class: "dialog-head" }, h("h2", {}, "Recusar a proposta")),
      h("div", { class: "dialog-body" }, erro, h("label", { class: "field" }, h("span", {}, "Seu nome"), nome), h("label", { class: "field" }, h("span", {}, "Motivo"), motivo)),
      h("div", { class: "dialog-foot" }, h("button", { class: "btn", type: "button", onclick: () => close() }, "Voltar"), h("button", { class: "btn btn-danger", type: "submit" }, "Recusar")),
    );
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        await pub({ action: "decide", accept: false, name: nome.value, reason: motivo.value });
        close(true);
        await proposta();
      } catch (ex) {
        erro.textContent = ex.message;
        erro.hidden = false;
      }
    });
    return form;
  });
}

// ------------------------------------------------------------------------- contrato ---
async function contrato() {
  const { contract: c, codeReady } = await pub({ action: "contract" });
  document.title = `Contrato nº ${c.number} — Fintria`;
  const situacao =
    c.status === "assinado"
      ? aviso("alert-ok", `Contrato aceito em ${dataHoraBr(c.signedAt)}. O registro do aceite está no fim do documento, e uma cópia é enviada ao e-mail de quem assinou. Você também pode imprimir ou salvar em PDF.`)
      : c.status === "cancelado"
        ? aviso("alert-warn", "Este contrato foi cancelado pela Fintria.")
        : null;
  colocar(
    app,
    h("div", { class: "row between no-print client-bar" }, h("span", { class: "muted small" }, `Contrato enviado por ${c.contractor || "Fintria"}`), botaoImprimir(`Contrato ${c.number}`)),
    situacao,
    documentoContrato(c),
    c.status === "enviado" ? painelAceite(c, codeReady) : null,
  );
}

function painelAceite(c, codeReady) {
  const erro = h("div", { class: "alert alert-error", role: "alert", hidden: true });
  const mostrarErro = (m) => {
    erro.textContent = m;
    erro.hidden = !m;
  };
  const nome = h("input", { class: "input", required: true, maxlength: 160, autocomplete: "name", value: c.signer.name || "" });
  const cpf = h("input", { class: "input", required: true, inputmode: "numeric", maxlength: 14, placeholder: "000.000.000-00", autocomplete: "off" });
  cpf.addEventListener("blur", () => {
    const d = cpf.value.replace(/\D/g, "");
    if (d.length === 11) cpf.value = formatarDocumento("pf", d);
  });
  const concordo = h("input", { type: "checkbox" });
  const codigo = h("input", { class: "input code-input", inputmode: "numeric", maxlength: 6, placeholder: "000000", autocomplete: "one-time-code", "aria-label": "Código de 6 números" });
  const etapaCodigo = h("div", { class: "stack-sm", hidden: !c.codeSentAt });
  const pedir = h("button", { class: "btn", type: "button", disabled: !codeReady }, c.codeSentAt ? "Reenviar código" : `Enviar código para ${c.signer.email}`);
  const assinar = h("button", { class: "btn btn-primary", type: "submit" }, "Aceitar e assinar o contrato");
  const enviado = h("p", { class: "muted small" }, c.codeSentAt ? `Código enviado para ${c.signer.email}. Ele vale por 30 minutos.` : "");
  pedir.addEventListener("click", async () => {
    mostrarErro("");
    pedir.disabled = true;
    try {
      const r = await pub({ action: "code" });
      enviado.textContent = `Código enviado para ${r.sentTo}. Ele vale por 30 minutos. Confira também a caixa de spam.`;
      etapaCodigo.hidden = false;
      pedir.textContent = "Reenviar código";
      codigo.focus();
    } catch (e) {
      mostrarErro(e.message);
    } finally {
      setTimeout(() => (pedir.disabled = false), 30000);
    }
  });
  const form = h(
    "form",
    { class: "card sign-card no-print", novalidate: true },
    h(
      "div",
      { class: "card-body stack" },
      h("h2", {}, "Aceite eletrônico"),
      h("p", { class: "muted small" }, `Leia o contrato acima. Para aceitar, informe seus dados e confirme com o código que enviaremos para ${c.signer.email}.`),
      erro,
      h("div", { class: "two" }, h("label", { class: "field" }, h("span", {}, "Nome completo"), nome), h("label", { class: "field" }, h("span", {}, "CPF"), cpf)),
      h("label", { class: "switch" }, concordo, h("span", {}, `Li e concordo com o contrato nº ${c.number}, em nome de ${c.client.legalName}.`)),
      codeReady ? null : h("div", { class: "alert alert-warn" }, "O envio do código está indisponível no momento. Fale com a Fintria."),
      h("div", { class: "row" }, pedir),
      enviado,
      etapaCodigo,
    ),
  );
  etapaCodigo.append(h("label", { class: "field" }, h("span", {}, "Código recebido por e-mail"), codigo), h("div", {}, assinar));
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    mostrarErro("");
    if (!nome.value.trim()) return mostrarErro("Informe seu nome completo.");
    if (cpf.value.replace(/\D/g, "").length !== 11) return mostrarErro("Informe seu CPF.");
    if (!concordo.checked) return mostrarErro("Marque que leu e concorda com o contrato.");
    assinar.disabled = true;
    assinar.textContent = "Registrando…";
    try {
      await pub({ action: "sign", code: codigo.value, name: nome.value, cpf: cpf.value, hash: c.hash, agree: true });
      toast("Contrato aceito. Obrigado!");
      await contrato();
      window.scrollTo(0, 0);
    } catch (ex) {
      mostrarErro(ex.message);
      assinar.disabled = false;
      assinar.textContent = "Aceitar e assinar o contrato";
    }
  });
  return form;
}

// ----------------------------------------------------------------------- relatório ---
async function relatorio() {
  const { report: r } = await pub({ action: "report" });
  document.title = `Relatório de ${nomeMes(r.month)} — Fintria`;
  colocar(
    app,
    h("div", { class: "row between no-print client-bar" }, h("span", { class: "muted small" }, "Relatório enviado pela Fintria"), botaoImprimir(`Relatório ${r.month} - ${r.company} - Fintria`)),
    documentoRelatorio(r),
  );
}

const TOKEN = /^[A-Za-z0-9_-]{40,64}$/;
const PAGINAS = { proposta, contrato, relatorio };
if (!TOKEN.test(token || "") || !PAGINAS[tipo]) falhou({ status: 404, message: "Confira se o link foi copiado inteiro, do jeito que você recebeu." });
else PAGINAS[tipo]().catch(falhou);

// Outro link colado na mesma aba: recarrega para abrir o documento certo.
window.addEventListener("hashchange", () => location.reload());
