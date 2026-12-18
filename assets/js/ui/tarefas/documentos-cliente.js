// Tarefa "aguardando cliente" (Fase 16): pedir um documento por e-mail, com o mesmo texto pronto
// para WhatsApp (copiar e colar), e acompanhar os pedidos da tarefa.
import { api } from "../../api.js";
import { formatDateTime, h, icon, toast } from "../../dom.js";
import { textoWhatsapp } from "../../shared/relatorio-cliente.js";
import { rotulo } from "../campos.js";
import { copiar } from "../vendas.js";

const contextos = new Map();
const contexto = (empresaId) => {
  if (!contextos.has(empresaId)) contextos.set(empresaId, api(`/api/tasks?view=docContext&company=${encodeURIComponent(empresaId)}`).catch((e) => (contextos.delete(empresaId), Promise.reject(e))));
  return contextos.get(empresaId);
};
const textoDe = (c, p, lembrete) =>
  textoWhatsapp({ contato: c.contact.name, empresa: c.company, item: p.item, mensagem: p.message, endereco: c.inbox, lembrete, pedidoEm: p.requestedAt, remetente: c.me });

function situacao(p) {
  if (!p.closedAt && p.attachmentAt) return h("span", { class: "badge badge-warn" }, "Chegou anexo: conferir");
  if (!p.closedAt) return h("span", { class: "badge badge-warn" }, "Aguardando cliente");
  if (p.closedHow === "email") return h("span", { class: "badge badge-ok" }, `Recebido por e-mail em ${formatDateTime(p.attachmentAt || p.closedAt)}`);
  if (p.closedHow === "manual") return h("span", { class: "badge badge-ok" }, `Recebido (marcado por ${p.closedBy || "—"})`);
  return h("span", { class: "badge badge-off" }, "Cancelado");
}

// Seção do diálogo da tarefa. pronto(): algo mudou (fecha o diálogo e recarrega a lista).
export function secaoDocumentos(item, { podeEditar, pronto, falhar }) {
  const pedidos = item.pedidos || [];
  const fechar = async (p, recebido) => {
    if (!recebido && !confirm(`Cancelar o pedido "${p.item}"? Os lembretes param.`)) return;
    try {
      await api("/api/tasks", { action: "docClose", id: p.id, received: recebido });
      toast(recebido ? "Marcado como recebido." : "Pedido cancelado.");
      pronto();
    } catch (e) {
      falhar(e);
    }
  };
  const lista = pedidos.length
    ? h(
        "ul",
        { class: "doc-requests" },
        pedidos.map((p) =>
          h(
            "li",
            {},
            h("div", { class: "row between" }, h("strong", {}, p.item), situacao(p)),
            p.email
              ? h(
                  "span",
                  { class: "small" },
                  `${p.closedAt ? "E-mail" : "Chegou e-mail"} de ${p.email.from}: "${p.email.subject || "(sem assunto)"}" com ${p.email.attachments} anexo${p.email.attachments === 1 ? "" : "s"}`,
                  p.closedAt ? "" : ". Confira em E-mails; se for o documento, clique em \"Já recebi\" (os lembretes param).",
                )
              : null,
            h(
              "span",
              { class: "muted small" },
              `Pedido em ${formatDateTime(p.requestedAt)}${p.by ? ` por ${p.by}` : ""} · e-mail para ${p.recipient}`,
              p.closedAt ? "" : ` · ${p.reminders ? `${p.reminders} lembrete${p.reminders === 1 ? "" : "s"} enviado${p.reminders === 1 ? "" : "s"}` : "nenhum lembrete ainda"}`,
            ),
            !p.closedAt && podeEditar
              ? h(
                  "div",
                  { class: "row" },
                  h(
                    "button",
                    {
                      class: "btn btn-sm",
                      type: "button",
                      onclick: async () => {
                        try {
                          copiar(textoDe(await contexto(item.empresaId), p, p.reminders + 1), "Lembrete copiado. Cole no WhatsApp do cliente.");
                        } catch (e) {
                          falhar(e);
                        }
                      },
                    },
                    icon("copy"),
                    "Copiar lembrete para WhatsApp",
                  ),
                  h("button", { class: "btn btn-sm", type: "button", onclick: () => fechar(p, true) }, "Já recebi"),
                  h("button", { class: "btn btn-sm btn-ghost", type: "button", onclick: () => fechar(p, false) }, "Cancelar pedido"),
                )
              : null,
          ),
        ),
      )
    : null;

  const area = h("div", { class: "stack-sm", hidden: true });
  const abrir = h("button", { class: "btn btn-sm", type: "button", onclick: () => mostrarForm() }, "Pedir documento ao cliente");
  async function mostrarForm() {
    abrir.hidden = true;
    area.hidden = false;
    area.replaceChildren(h("p", { class: "muted small" }, "Carregando…"));
    let c;
    try {
      c = await contexto(item.empresaId);
    } catch (e) {
      area.replaceChildren();
      abrir.hidden = false;
      return falhar(e);
    }
    const para = h("input", { class: "input", type: "email", value: c.contact.email || "", maxlength: 254, required: true });
    const doc = h("input", { class: "input", value: "", maxlength: 300, placeholder: "Ex.: Extrato do Banco do Brasil de novembro", required: true });
    const msg = h("textarea", { class: "input", rows: 3, maxlength: 2000, placeholder: "Opcional: detalhes para o cliente." });
    const whats = h("textarea", { class: "input whats-preview", rows: 9, readonly: true, "aria-label": "Texto para WhatsApp" });
    const atualizar = () => (whats.value = textoDe(c, { item: doc.value.trim() || "…", message: msg.value.trim() }, 0));
    doc.addEventListener("input", atualizar);
    msg.addEventListener("input", atualizar);
    atualizar();
    const enviar = h(
      "button",
      {
        class: "btn btn-primary btn-sm",
        type: "button",
        disabled: !c.emailReady,
        title: c.emailReady ? "" : "Envio de e-mail indisponível (n8n não configurado). Use o texto para WhatsApp.",
        onclick: async () => {
          if (!doc.value.trim()) return doc.focus();
          enviar.disabled = true;
          try {
            await api("/api/tasks", { action: "docRequest", company: item.empresaId, routine: item.rotinaId, key: item.chave, item: doc.value, message: msg.value, recipient: para.value });
            toast("Pedido enviado por e-mail. Os lembretes saem sozinhos até o documento chegar.");
            pronto();
          } catch (e) {
            enviar.disabled = false;
            falhar(e);
          }
        },
      },
      "Enviar pedido por e-mail",
    );
    area.replaceChildren(
      rotulo("Documento", doc),
      rotulo("Mensagem", msg),
      rotulo("E-mail do cliente", para, c.inbox ? `O cliente responde para ${c.inbox}; quando chegar e-mail com anexo, você é avisado para conferir.` : null),
      rotulo("Prévia para WhatsApp", whats, c.contact.phone ? `Telefone do contato: ${c.contact.phone}` : "Para mandar também pelo WhatsApp, copie e cole na conversa com o cliente."),
      h(
        "div",
        { class: "row" },
        enviar,
        h("button", { class: "btn btn-sm", type: "button", onclick: () => copiar(whats.value, "Texto copiado. Cole no WhatsApp do cliente.") }, icon("copy"), "Copiar texto para WhatsApp"),
        h("button", { class: "btn btn-sm btn-ghost", type: "button", onclick: () => ((area.hidden = true), (abrir.hidden = false)) }, "Cancelar"),
      ),
    );
    doc.focus();
  }
  if (!lista && !podeEditar) return null;
  return h("div", { class: "subcard" }, h("strong", {}, "Documentos do cliente"), lista, podeEditar ? [abrir, area] : null);
}
