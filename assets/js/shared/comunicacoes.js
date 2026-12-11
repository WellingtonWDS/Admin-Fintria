// Comunicações recebidas por e-mail (vindas do n8n) e resumo diário dos avisos.
// Comum ao navegador e ao servidor.
import { criarCalendario, montarTarefas } from "./tarefas.js";

export const EMAIL = /^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$/;
const corte = (v, max) => {
  const t = typeof v === "string" ? v.trim() : "";
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

class ErroComunicacao extends Error {}
const falha = (m) => {
  throw new ErroComunicacao(m);
};

// Remetente bloqueado: e-mail completo ou "@dominio".
export function lerRemetente(v) {
  const s = String(v ?? "").trim().toLowerCase();
  if (!/^([^@\s]+)?@[^@\s]+\.[^@\s]+$/.test(s) || s.length > 254) falha("Informe um e-mail (nome@dominio.com) ou um domínio (@dominio.com).");
  return s;
}

// E-mail recebido pelo n8n → dados para gravar. Textos longos são cortados (não recusados):
// o e-mail já chegou e não deve se perder por ser grande.
export function validarEmailRecebido(v) {
  if (!v || typeof v !== "object") falha("Dados inválidos.");
  const de = String(v.from ?? "").trim().toLowerCase();
  const m = de.match(/<([^<>\s]+)>$/);
  const from = m ? m[1] : de;
  if (!EMAIL.test(from) || from.length > 254) falha("Remetente inválido.");
  const recebido = v.receivedAt ? new Date(v.receivedAt) : new Date();
  if (Number.isNaN(recebido.getTime())) falha("Data de recebimento inválida.");
  const messageId = corte(String(v.messageId ?? ""), 500);
  if (!messageId) falha("Informe o identificador da mensagem (messageId).");
  const anexos = v.attachments === undefined || v.attachments === null ? [] : v.attachments;
  if (!Array.isArray(anexos) || anexos.length > 50) falha("Anexos inválidos (até 50).");
  const attachments = anexos.map((a, i) => {
    const url = String(a?.url ?? "").trim();
    if (!/^https:\/\/\S+$/.test(url) || url.length > 1000) falha(`Anexo ${i + 1}: informe o link (https) do arquivo no Drive.`);
    const size = Number(a.size);
    return {
      name: corte(String(a.name ?? "arquivo"), 255) || "arquivo",
      url,
      size: Number.isFinite(size) && size >= 0 ? Math.round(size) : null,
      mimeType: corte(String(a.mimeType ?? ""), 100),
    };
  });
  const to = Array.isArray(v.to) ? v.to.join(", ") : String(v.to ?? "");
  return {
    from,
    fromName: corte(String(v.fromName ?? ""), 200),
    to: corte(to, 500),
    subject: corte(String(v.subject ?? ""), 500),
    body: corte(String(v.text ?? ""), 20000),
    receivedAt: recebido.toISOString(),
    messageId,
    attachments,
  };
}

// Resumo diário por pessoa: tarefas atrasadas e do dia sob a responsabilidade dela, itens de
// checklist vencidos e comunicações pendentes das empresas em que é responsável principal.
// d = resultado de int_digest_data.
export function montarResumo(d, hoje) {
  const cal = criarCalendario(d.config);
  const registros = new Map(d.records.map((x) => [`${x.c}|${x.r}|${x.k}`, { movedTo: x.m, doneAt: x.d }]));
  const itens = montarTarefas({
    empresas: d.companies,
    rotinasPorEmpresa: new Map(d.companies.map((c) => [c.id, c.routines])),
    registros,
    cal,
    de: hoje,
    ate: hoje,
    hoje,
    config: d.config,
    comAtrasadas: true,
  });
  const tarefa = (i) => ({ companyId: i.empresaId, company: i.empresa, task: i.nome, date: i.data, priority: i.prioridade });
  return d.people.map((p) => {
    const meus = itens.filter((i) => i.responsavel === p.id);
    const lider = d.companies.filter((c) => c.members.some((m) => m.userId === p.id && m.lead));
    const overdue = meus.filter((i) => i.situacao === "atrasada").map(tarefa);
    const today = meus.filter((i) => i.situacao === "hoje").map(tarefa);
    const checklist = d.checklist.filter((c) => c.userId === p.id).map((c) => ({ companyId: c.companyId, company: c.company, item: c.name, due: c.due }));
    const communications = lider.filter((c) => d.communications[c.id]).map((c) => ({ companyId: c.id, company: c.name, count: d.communications[c.id] }));
    return {
      ...p,
      overdue,
      today,
      checklist,
      communications,
      totals: { overdue: overdue.length, today: today.length, checklist: checklist.length, communications: communications.reduce((s, c) => s + c.count, 0) },
    };
  });
}

export { ErroComunicacao };
