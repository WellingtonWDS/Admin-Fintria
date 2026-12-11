// Comunicações recebidas por e-mail (o n8n lê a caixa de recebimento e registra aqui).
// Usado na aba "Comunicações" de Tarefas (todas as empresas) e no ambiente de cada empresa.
import { api } from "../../api.js";
import { colocar, h, icon, openDialog, toast } from "../../dom.js";
import { vazio } from "./comum.js";

const SITUACOES = [
  ["pendente", "Pendentes"],
  ["tratada", "Tratadas"],
  ["todas", "Todas"],
];

const quando = (iso) =>
  new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

const tamanho = (n) => (n == null ? "" : n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`);

// Monta o painel em `alvo`. company = id da empresa, ou null para todas.
export async function painelComunicacoes(alvo, company) {
  let status = "pendente";
  let dados;
  const erroCarga = (e) => toast(e.message, "error");

  async function carregar() {
    const q = new URLSearchParams({ status });
    if (company) q.set("company", company);
    dados = await api(`/api/comms?${q}`);
    desenhar();
  }

  const acao = async (corpo, msg) => {
    try {
      await api("/api/comms", corpo);
      if (msg) toast(msg);
      await carregar();
      return true;
    } catch (e) {
      toast(e.message, "error");
      return false;
    }
  };

  function desenhar() {
    const seg = h(
      "div",
      { class: "seg", role: "radiogroup", "aria-label": "Situação" },
      SITUACOES.map(([k, t]) => {
        const r = h("input", { type: "radio", name: `comm-status-${company || "todas"}`, value: k, checked: k === status });
        r.addEventListener("change", () => {
          status = k;
          carregar().catch(erroCarga);
        });
        return h("label", {}, r, h("span", {}, t));
      }),
    );
    colocar(
      alvo,
      !dados.inboxReady
        ? h("div", { class: "alert alert-warn" }, "A caixa de recebimento ainda não foi configurada (endereço e integração com o n8n). As comunicações aparecem aqui assim que a integração estiver ativa.")
        : null,
      company ? cartaoEndereco() : null,
      h(
        "div",
        { class: "row between" },
        seg,
        h("span", { class: "muted small" }, dados.pending === 1 ? "1 pendente" : `${dados.pending} pendentes`),
      ),
      dados.items.length
        ? h("div", { class: "stack" }, dados.items.map(cartao))
        : h("div", { class: "card" }, vazio(status === "pendente" ? "Nenhuma comunicação pendente" : "Nenhuma comunicação", "Os e-mails recebidos no endereço da empresa aparecem aqui, com os anexos salvos no Google Drive.", "file")),
      company ? cartaoBloqueados(dados.inbox.blocked, company, "Remetentes bloqueados desta empresa", "E-mails destes remetentes não são registrados para esta empresa.") : null,
      !company && dados.canManage ? cartaoBloqueados(dados.globalBlocked, null, "Remetentes bloqueados para todas as empresas", "E-mails destes remetentes são ignorados em qualquer endereço (propagandas, avisos automáticos…).") : null,
    );
  }

  function cartaoEndereco() {
    const endereco = dados.inbox.address;
    return h(
      "div",
      { class: "card" },
      h(
        "div",
        { class: "card-body stack-sm" },
        h("h2", {}, "Endereço de recebimento"),
        h("p", { class: "muted small" }, "O cliente envia documentos para este endereço. Os anexos vão para o Google Drive e o e-mail aparece aqui como comunicação pendente."),
        h(
          "div",
          { class: "row" },
          h("code", { class: "inbox-address" }, endereco || `chave: ${dados.inbox.key}`),
          endereco
            ? h(
                "button",
                {
                  class: "btn btn-sm",
                  type: "button",
                  onclick: async () => {
                    try {
                      await navigator.clipboard.writeText(endereco);
                      toast("Endereço copiado.");
                    } catch {
                      toast("Não foi possível copiar.", "error");
                    }
                  },
                },
                icon("copy"),
                "Copiar",
              )
            : null,
          dados.canManage
            ? h(
                "button",
                {
                  class: "btn btn-sm btn-ghost",
                  type: "button",
                  onclick: async () => {
                    if (await mudarChave(company, dados.inbox.key)) await carregar();
                  },
                },
                icon("edit"),
                "Mudar",
              )
            : null,
        ),
      ),
    );
  }

  function cartaoBloqueados(lista, empresa, titulo, texto) {
    const entrada = h("input", { class: "input grow", maxlength: 254, placeholder: "nome@dominio.com ou @dominio.com", "aria-label": "Remetente a bloquear" });
    const form = h("form", { class: "row nowrap" }, entrada, h("button", { class: "btn btn-sm", type: "submit" }, "Bloquear"));
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (await acao({ action: "block", company: empresa, sender: entrada.value, block: true }, "Remetente bloqueado.")) entrada.value = "";
    });
    return h(
      "div",
      { class: "card" },
      h(
        "div",
        { class: "card-body stack-sm" },
        h("h2", {}, titulo),
        h("p", { class: "muted small" }, texto),
        lista.length
          ? h(
              "ul",
              { class: "block-list" },
              lista.map((b) =>
                h(
                  "li",
                  {},
                  h("span", { class: "grow" }, h("strong", {}, b.sender), b.by ? h("span", { class: "muted small" }, ` · por ${b.by}`) : null),
                  dados.canEdit
                    ? h(
                        "button",
                        { class: "btn btn-sm btn-ghost", type: "button", onclick: () => acao({ action: "block", company: empresa, sender: b.sender, block: false }, "Remetente desbloqueado.") },
                        "Desbloquear",
                      )
                    : null,
                ),
              ),
            )
          : h("p", { class: "muted small" }, "Nenhum remetente bloqueado."),
        dados.canEdit ? form : null,
      ),
    );
  }

  function cartao(c) {
    const tratada = c.status === "tratada";
    const corpo = (c.body || "").trim();
    return h(
      "article",
      { class: `card comm-card${tratada ? " comm-done" : ""}` },
      h(
        "div",
        { class: "card-body stack-sm" },
        h(
          "div",
          { class: "row between nowrap comm-head" },
          h(
            "div",
            { class: "stack-sm comm-title" },
            h("strong", {}, c.subject || "(sem assunto)"),
            h(
              "span",
              { class: "task-meta" },
              h("span", {}, c.fromName ? `${c.fromName} <${c.from}>` : c.from),
              h("span", {}, quando(c.receivedAt)),
              !company ? h("span", {}, c.companyId ? h("a", { href: `#/m/tarefas/empresa/${c.companyId}/comunicacoes` }, c.company) : h("span", { class: "badge badge-warn" }, "Sem empresa")) : null,
            ),
          ),
          h(
            "span",
            { class: "chips" },
            c.blocked ? h("span", { class: "badge badge-danger" }, "Remetente bloqueado") : null,
            h("span", { class: `badge ${tratada ? "badge-ok" : "badge-warn"}` }, tratada ? "Tratada" : "Pendente"),
          ),
        ),
        corpo
          ? corpo.length > 280
            ? h("details", { class: "comm-body" }, h("summary", {}, `${corpo.slice(0, 280)}…`), h("p", {}, corpo))
            : h("p", { class: "comm-body" }, corpo)
          : null,
        c.attachments.length
          ? h(
              "ul",
              { class: "comm-files" },
              c.attachments.map((a) =>
                h("li", {}, h("a", { href: a.url, target: "_blank", rel: "noopener noreferrer" }, icon("file"), a.name), a.size != null ? h("span", { class: "muted small" }, tamanho(a.size)) : null),
              ),
            )
          : null,
        tratada ? h("p", { class: "muted small" }, `Tratada${c.handledBy ? ` por ${c.handledBy}` : ""} em ${quando(c.handledAt)}${c.note ? ` — ${c.note}` : ""}`) : null,
      ),
      dados.canEdit
        ? h(
            "div",
            { class: "card-foot" },
            tratada
              ? h("button", { class: "btn btn-sm", type: "button", onclick: () => acao({ action: "handle", id: c.id, status: "pendente" }, "Comunicação voltou para pendente.") }, "Voltar para pendente")
              : h(
                  "button",
                  {
                    class: "btn btn-primary btn-sm",
                    type: "button",
                    onclick: async () => {
                      if (await tratar(c)) await carregar();
                    },
                  },
                  icon("check"),
                  "Marcar como tratada",
                ),
            dados.canManage && !company
              ? h(
                  "button",
                  {
                    class: "btn btn-sm",
                    type: "button",
                    onclick: async () => {
                      if (await mudarEmpresa(c, dados.companies)) await carregar();
                    },
                  },
                  icon("building"),
                  c.companyId ? "Mudar empresa" : "Definir empresa",
                )
              : null,
            !c.blocked && (c.companyId || dados.canManage)
              ? h(
                  "button",
                  {
                    class: "btn btn-sm btn-ghost",
                    type: "button",
                    onclick: () =>
                      confirm(`Bloquear ${c.from}${c.companyId ? ` para ${c.company}` : " para todas as empresas"}? Os próximos e-mails deste remetente não serão registrados.`) &&
                      acao({ action: "block", company: c.companyId, sender: c.from, block: true }, "Remetente bloqueado."),
                  },
                  "Bloquear remetente",
                )
              : null,
          )
        : null,
    );
  }

  await carregar();
}

function tratar(c) {
  return openDialog((close) => {
    const erro = h("div", { class: "alert alert-error", hidden: true });
    const nota = h("textarea", { class: "input", rows: 3, maxlength: 1000, placeholder: "Ex.: notas lançadas no sistema; extrato salvo na pasta do mês." });
    const form = h(
      "form",
      { class: "dialog" },
      h("div", { class: "dialog-head" }, h("h2", {}, "Marcar como tratada")),
      h("div", { class: "dialog-body" }, erro, h("p", { class: "muted small" }, c.subject || "(sem assunto)"), h("label", { class: "field" }, h("span", {}, "Observação (opcional)"), nota)),
      h("div", { class: "dialog-foot" }, h("button", { class: "btn", type: "button", onclick: () => close() }, "Cancelar"), h("button", { class: "btn btn-primary", type: "submit" }, "Salvar")),
    );
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        await api("/api/comms", { action: "handle", id: c.id, status: "tratada", note: nota.value });
        toast("Comunicação tratada.");
        close(true);
      } catch (ex) {
        erro.textContent = ex.message;
        erro.hidden = false;
      }
    });
    return form;
  });
}

function mudarEmpresa(c, empresas) {
  return openDialog((close) => {
    const erro = h("div", { class: "alert alert-error", hidden: true });
    const sel = h(
      "select",
      { class: "input", required: true },
      h("option", { value: "" }, "Escolha a empresa"),
      empresas.map((e) => h("option", { value: e.id, selected: e.id === c.companyId }, e.name)),
    );
    const form = h(
      "form",
      { class: "dialog" },
      h("div", { class: "dialog-head" }, h("h2", {}, c.companyId ? "Mudar empresa" : "Definir empresa")),
      h(
        "div",
        { class: "dialog-body" },
        erro,
        h("p", { class: "muted small" }, `De ${c.from}${c.to ? `, enviado para ${c.to}` : ""}.`),
        h("label", { class: "field" }, h("span", {}, "Empresa"), sel),
        h("p", { class: "hint" }, "Os responsáveis da empresa recebem o aviso da comunicação."),
      ),
      h("div", { class: "dialog-foot" }, h("button", { class: "btn", type: "button", onclick: () => close() }, "Cancelar"), h("button", { class: "btn btn-primary", type: "submit" }, "Salvar")),
    );
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        await api("/api/comms", { action: "assign", id: c.id, company: sel.value });
        toast("Empresa definida.");
        close(true);
      } catch (ex) {
        erro.textContent = ex.message;
        erro.hidden = false;
      }
    });
    return form;
  });
}

function mudarChave(company, atual) {
  return openDialog((close) => {
    const erro = h("div", { class: "alert alert-error", hidden: true });
    const chave = h("input", { class: "input", required: true, maxlength: 40, pattern: "[a-z0-9][a-z0-9-]*", value: atual });
    const form = h(
      "form",
      { class: "dialog" },
      h("div", { class: "dialog-head" }, h("h2", {}, "Mudar endereço de recebimento")),
      h(
        "div",
        { class: "dialog-body" },
        erro,
        h("label", { class: "field" }, h("span", {}, "Chave (vai depois do + no endereço)"), chave),
        h("p", { class: "hint" }, "Só letras minúsculas sem acento, números e hífen. O endereço antigo deixa de funcionar: avise o cliente."),
      ),
      h("div", { class: "dialog-foot" }, h("button", { class: "btn", type: "button", onclick: () => close() }, "Cancelar"), h("button", { class: "btn btn-primary", type: "submit" }, "Salvar")),
    );
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        await api("/api/comms", { action: "key", company, key: chave.value });
        toast("Endereço alterado.");
        close(true);
      } catch (ex) {
        erro.textContent = ex.message;
        erro.hidden = false;
      }
    });
    return form;
  });
}

// Aba "Comunicações" de Tarefas: todas as empresas que a pessoa vê.
export async function renderComunicacoes(ctx) {
  const alvo = h("div", { class: "stack" });
  colocar(
    ctx.area,
    h("div", { class: "section-head" }, h("div", {}, h("h2", {}, "Comunicações recebidas"), h("p", { class: "muted" }, "E-mails dos clientes recebidos nos endereços das empresas."))),
    alvo,
  );
  await painelComunicacoes(alvo, null);
}
