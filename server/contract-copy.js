// Cópia do contrato assinado para o cliente (texto + registro do aceite), pelo n8n.
// Usada logo após o aceite (página do cliente) e no "Reenviar cópia" da equipe.
// Cada envio entra na trilha do contrato (copia_enviada ou copia_falhou).
import { mensagemN8n, webhookConfigurado } from "./n8n.js";

const cpfMascarado = (cpf) => (cpf && cpf.length === 11 ? `***.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-**` : "");

// c: contrato como pub_contract devolve (sem máscara). int: chamadas da integração.
export async function enviarCopiaAssinada(deps, int, c, token, link) {
  if (!webhookConfigurado(deps.env) || c.status !== "assinado" || !c.signer?.email) return false;
  const s = c.signature || {};
  const ok = await mensagemN8n(deps, {
    type: "cliente.contrato_assinado",
    recipient: { name: c.signer.name, email: c.signer.email },
    data: {
      number: c.number,
      client: c.client?.legalName || "",
      contractor: c.contractor || "",
      signedAt: c.signedAt,
      name: s.name,
      cpf: cpfMascarado(s.cpf),
      email: s.email,
      ip: s.ip,
      hash: c.hash,
      evidenceHash: c.evidenceHash,
      text: c.body,
    },
    link,
  });
  try {
    await int("pub_contract_log", { p_token: token, p_kind: ok ? "copia_enviada" : "copia_falhou", p_ip: null, p_user_agent: null, p_details: { para: c.signer.email } });
  } catch {
    // A trilha não pode impedir a resposta ao cliente.
  }
  return ok;
}
