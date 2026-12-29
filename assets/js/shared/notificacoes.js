// Notificações: título curto, frase e link (rota do sistema) de cada aviso. Usado pelo sino e pelos
// e-mails da equipe (o servidor monta o link completo a partir daqui).

const dataBr = (iso) => (iso ? String(iso).slice(0, 10).split("-").reverse().join("/") : "");
const moeda = (v) => (Number.isFinite(Number(v)) ? Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) : "");
const de = (d) => (d.company ? ` (${d.company})` : "");

// Rota (#/…) de cada aviso.
export function rotaDoAviso(type, d = {}) {
  if (type.startsWith("proposta.")) return `#/m/propostas/${d.proposalId}`;
  if (type.startsWith("contrato.")) return `#/m/contratos/${d.contractId}`;
  if (type.startsWith("crm.")) return `#/m/crm/${d.leadId}`;
  if (type === "relatorio.mensal") return "#/m/tarefas/relatorio-cliente";
  if (type.startsWith("sistema.")) return "#/saude";
  const aba = { "comunicacao.recebida": "/comunicacoes", "implantacao.pendente": "/implantacao", "checklist.atribuido": "/checklist", "handoff.enviada": "/implantacao" }[type] || "";
  return d.companyId ? `#/m/tarefas/empresa/${d.companyId}${aba}` : "#/m/tarefas/comunicacoes";
}

// { titulo, texto } em texto simples (vai para o DOM como texto).
export function textoDoAviso(type, d = {}) {
  const por = d.by ? ` por ${d.by}` : "";
  switch (type) {
    case "sistema.alerta":
      return { titulo: d.title || "Alerta do sistema", texto: "Confira em Saúde do sistema. Quando voltar ao normal, chega outro aviso." };
    case "sistema.normalizado":
      return { titulo: `Normalizado: ${d.title || ""}`, texto: "O problema não aparece mais na Saúde do sistema." };
    case "tarefa.atribuida":
      return { titulo: `Nova tarefa: ${d.task || ""}${de(d)}`, texto: `Passada para você${por}. Data: ${dataBr(d.date)}.` };
    case "tarefa.reaberta":
      return { titulo: `Tarefa reaberta: ${d.task || ""}${de(d)}`, texto: `Tarefa de ${dataBr(d.date)} reaberta${por}.${d.reason ? ` Motivo: ${d.reason}` : ""}` };
    case "comunicacao.recebida":
      return { titulo: `E-mail recebido${d.company ? ` de ${d.company}` : " (empresa não identificada)"}`, texto: `${d.subject || "(sem assunto)"} — de ${d.fromName || d.from || ""}` };
    case "proposta.aceita":
      return { titulo: `Proposta nº ${d.number} aceita: ${d.client || ""}`, texto: `${d.name || ""} escolheu o plano ${d.plan || ""}${d.price ? `, ${moeda(d.price)} ao mês` : ""}.` };
    case "proposta.recusada":
      return { titulo: `Proposta nº ${d.number} recusada: ${d.client || ""}`, texto: d.reason ? `Motivo: ${d.reason}` : `Recusada por ${d.name || "o cliente"}.` };
    case "contrato.assinado":
      return { titulo: `Contrato nº ${d.number} assinado: ${d.company || ""}`, texto: `Assinado por ${d.name || "o cliente"}.` };
    case "implantacao.pendente":
      return { titulo: `${d.change ? "Troca de plano" : "Implantação"}: ${d.company || ""}`, texto: "Escolha os responsáveis das rotinas e do checklist." };
    case "checklist.atribuido":
      return { titulo: `Implantação de ${d.company || ""}: ${d.item || ""}`, texto: `Item do checklist passado para você${por}.${d.due ? ` Prazo: ${dataBr(d.due)}.` : ""}` };
    case "crm.atividade":
      return { titulo: `CRM: atividade com ${d.lead || ""}`, texto: `Passada para você${por}.${d.due ? ` Em ${dataBr(d.due)} às ${String(d.due).slice(11, 16)}.` : ""}` };
    case "crm.lead":
      return { titulo: `Novo lead pelo formulário: ${d.lead || ""}`, texto: [d.contactName, d.email, d.phone].filter(Boolean).join(" · ") };
    case "documento.recebido":
      return { titulo: `Chegou anexo: confira ${d.item || ""}${de(d)}`, texto: `De ${d.from || ""}: ${d.attachments || ""}` };
    case "documento.sem_resposta":
      return { titulo: `Cliente sem resposta: ${d.item || ""}${de(d)}`, texto: `Pedido em ${dataBr(d.requestedAt)} e ${d.reminders ?? 0} lembretes, sem retorno.` };
    case "relatorio.mensal":
      return { titulo: `Relatórios ao cliente: ${d.count ?? 0} a revisar`, texto: (d.companies || []).join(", ") };
    case "handoff.enviada":
      return { titulo: `Novo cliente: ${d.company || ""}`, texto: `Ficha de handoff enviada${por}.${d.checkin ? ` Check-in em ${dataBr(d.checkin)}.` : ""}` };
    default:
      return { titulo: "Aviso do sistema", texto: "" };
  }
}
