// Peças comuns às telas de Propostas e Contratos.
import { api } from "../api.js";
import { h, toast } from "../dom.js";
import { REGIMES, TIPOS, UFS, formatarCep, formatarDocumento } from "../shared/empresas.js";
import { campoSelect, campoTexto, rotulo } from "./campos.js";

export const linkCliente = (tipo, token) => `${location.origin}/cliente.html#${tipo}/${token}`;

export async function copiar(texto, msg = "Link copiado.") {
  try {
    await navigator.clipboard.writeText(texto);
    toast(msg);
  } catch {
    prompt("Copie o link:", texto);
  }
}

const CORES = {
  rascunho: "",
  enviada: "badge-warn",
  enviado: "badge-warn",
  aceita: "badge-ok",
  assinado: "badge-ok",
  recusada: "badge-danger",
  cancelada: "badge-off",
  cancelado: "badge-off",
};
export const badgeSituacao = (lista, s, extra) => h("span", { class: `badge ${CORES[s] ?? ""}` }, lista.find(([k]) => k === s)?.[1] || s, extra ? ` · ${extra}` : "");

// Empresas que a pessoa vê (só para quem tem o módulo Empresas). Sem acesso, lista vazia.
export async function empresasVisiveis() {
  try {
    return (await api("/api/companies")).companies;
  } catch {
    return null;
  }
}

// Campos do cliente. `cliente` é alterado no lugar; `mudou()` é chamado a cada alteração.
// comEndereco: o contrato precisa do endereço completo.
export function camposCliente(cliente, mudou, { comEndereco = false } = {}) {
  const set = (k) => (v) => {
    cliente[k] = v;
    mudou();
  };
  const doc = campoTexto({ valor: formatarDocumento(cliente.kind, cliente.document), aoMudar: set("document"), maxlength: 40 });
  doc.addEventListener("blur", () => (doc.value = formatarDocumento(cliente.kind, doc.value.replace(cliente.kind === "pj" ? /[^0-9A-Za-z]/g : /\D/g, "").toUpperCase()) || doc.value));
  const campos = [
    h(
      "div",
      { class: "two" },
      rotulo("Tipo", campoSelect({ valor: cliente.kind, opcoes: TIPOS, aoMudar: set("kind") })),
      rotulo("CNPJ ou CPF", doc),
    ),
    rotulo("Razão social (ou nome)", campoTexto({ valor: cliente.legalName, aoMudar: set("legalName"), maxlength: 200, required: true })),
    h(
      "div",
      { class: "two" },
      rotulo("Nome fantasia", campoTexto({ valor: cliente.tradeName, aoMudar: set("tradeName"), maxlength: 200 })),
      rotulo("Segmento", campoTexto({ valor: cliente.segment, aoMudar: set("segment"), maxlength: 120 })),
    ),
    h(
      "div",
      { class: "two" },
      rotulo("Regime tributário", campoSelect({ valor: cliente.taxRegime ?? "", opcoes: [["", "—"], ...REGIMES], aoMudar: (v) => set("taxRegime")(v || null) })),
      rotulo("Telefone", campoTexto({ valor: cliente.phone, aoMudar: set("phone"), maxlength: 20, inputmode: "tel" })),
    ),
  ];
  if (!comEndereco)
    campos.push(
      h(
        "div",
        { class: "two" },
        rotulo("Nome do contato", campoTexto({ valor: cliente.contactName, aoMudar: set("contactName"), maxlength: 160 })),
        rotulo("E-mail do contato", campoTexto({ valor: cliente.email, aoMudar: set("email"), type: "email", maxlength: 254 })),
      ),
    );
  else {
    const a = cliente.address;
    const setA = (k) => (v) => {
      a[k] = v;
      mudou();
    };
    campos.push(
      h(
        "div",
        { class: "two" },
        rotulo("CEP", campoTexto({ valor: formatarCep(a.cep), aoMudar: setA("cep"), maxlength: 9, inputmode: "numeric" })),
        rotulo("Número", campoTexto({ valor: a.number, aoMudar: setA("number"), maxlength: 20 })),
      ),
      rotulo("Logradouro", campoTexto({ valor: a.street, aoMudar: setA("street"), maxlength: 200 })),
      h(
        "div",
        { class: "two" },
        rotulo("Complemento", campoTexto({ valor: a.complement, aoMudar: setA("complement"), maxlength: 100 })),
        rotulo("Bairro", campoTexto({ valor: a.district, aoMudar: setA("district"), maxlength: 100 })),
      ),
      h(
        "div",
        { class: "two" },
        rotulo("Cidade", campoTexto({ valor: a.city, aoMudar: setA("city"), maxlength: 100 })),
        rotulo("UF", campoSelect({ valor: a.state, opcoes: [["", "—"], ...UFS.map((u) => [u, u])], aoMudar: setA("state") })),
      ),
    );
  }
  return campos;
}
