// Documentos que o cliente vê (proposta e contrato). Usados na página do cliente e nas telas
// da equipe (prévia e impressão/PDF), para que os dois vejam exatamente o mesmo conteúdo.
import { h } from "../dom.js";
import { blocosDoContrato } from "../shared/contratos.js";
import { formatarDocumento } from "../shared/empresas.js";
import { formatarMoeda } from "../shared/precificacao.js";

export const dataBr = (iso) => (iso ? String(iso).slice(0, 10).split("-").reverse().join("/") : "—");
export const dataHoraBr = (v) =>
  v ? new Date(v).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "—";

const marca = (titulo, sub) =>
  h("header", { class: "doc-head" }, h(
      "div",
      { class: "doc-brand" },
      h("img", { class: "logo-claro", src: "/assets/img/fintria-logo.svg", alt: "Fintria" }),
      h("img", { class: "logo-escuro", src: "/assets/img/fintria-logo-branco.svg", alt: "Fintria" }),
      h("small", {}, "BPO Financeiro · Além dos números"),
    ), h("div", { class: "doc-title" }, h("h1", {}, titulo), sub ? h("p", {}, sub) : null));

const paragrafos = (t) => (t ? String(t).split(/\n{2,}/).map((p) => h("p", { class: "doc-text" }, p)) : null);

// d: { number, client: { name|legalName, tradeName, contactName }, validUntil, intro, conditions, offer, from }
// acao(plano) → elemento opcional em cada plano (botão "Escolher este plano").
export function documentoProposta(d, { acao, destaque } = {}) {
  const nome = d.client.name || d.client.legalName;
  const oferta = d.offer || { planos: [], avulsos: [] };
  return h(
    "article",
    { class: "doc" },
    marca(`Proposta comercial nº ${d.number ?? "—"}`, `Válida até ${dataBr(d.validUntil)}`),
    h(
      "dl",
      { class: "kv doc-kv" },
      h("dt", {}, "Para"),
      h("dd", {}, nome, d.client.tradeName && d.client.tradeName !== nome ? ` (${d.client.tradeName})` : ""),
      d.client.contactName ? [h("dt", {}, "Aos cuidados de"), h("dd", {}, d.client.contactName)] : null,
      d.from?.name ? [h("dt", {}, "Responsável na Fintria"), h("dd", {}, d.from.name, d.from.email ? ` · ${d.from.email}` : "")] : null,
      oferta.regime ? [h("dt", {}, "Regime tributário"), h("dd", {}, oferta.regime)] : null,
    ),
    paragrafos(d.intro),
    h("h2", { class: "doc-h2" }, oferta.planos.length > 1 ? "Planos" : "Plano"),
    h(
      "div",
      { class: "offer-grid" },
      oferta.planos.map((p) =>
        h(
          "section",
          { class: `offer-card${p.recomendado ? " recommended" : ""}${destaque === p.id ? " chosen" : ""}` },
          h("div", { class: "row between" }, h("h3", {}, p.nome), destaque === p.id ? h("span", { class: "badge badge-ok" }, "Escolhido") : p.recomendado ? h("span", { class: "badge badge-brand" }, "Recomendado") : null),
          h("div", { class: "price" }, formatarMoeda(p.preco), h("small", {}, "/mês")),
          h(
            "ul",
            { class: "offer-list" },
            p.servicos.map((s) => h("li", {}, h("span", {}, s.nome), s.descricao ? h("small", {}, s.descricao) : null)),
            p.extras?.map((e) => h("li", {}, h("span", {}, e))),
          ),
          acao ? acao(p) : null,
        ),
      ),
    ),
    oferta.avulsos?.length
      ? h(
          "section",
          { class: "doc-block" },
          h("h2", { class: "doc-h2" }, "Serviços avulsos (cobrança única)"),
          h(
            "table",
            { class: "mini-table" },
            h("tbody", {}, oferta.avulsos.map((a) => h("tr", {}, h("td", {}, a.descricao), h("td", { class: "num-col" }, formatarMoeda(a.preco))))),
            h("tfoot", {}, h("tr", { class: "total" }, h("td", {}, "Total"), h("td", { class: "num-col" }, formatarMoeda(oferta.totalAvulsos)))),
          ),
        )
      : null,
    d.conditions ? h("section", { class: "doc-block" }, h("h2", { class: "doc-h2" }, "Condições"), paragrafos(d.conditions)) : null,
  );
}

// Texto do contrato em blocos, com o código de verificação e, se houver, o registro do aceite.
export function documentoContrato({ number, body, hash, signature, rascunho = false }) {
  return h(
    "article",
    { class: "doc doc-contract" },
    rascunho ? h("p", { class: "alert alert-warn no-print" }, "Prévia: o texto final é gerado ao enviar, com a data do envio.") : null,
    blocosDoContrato(body).map((b) =>
      b.tipo === "titulo" ? h("h2", { class: "doc-h2" }, b.texto) : b.tipo === "lista" ? h("ul", { class: "doc-list" }, b.itens.map((i) => h("li", {}, i))) : h("p", { class: "doc-text" }, b.texto),
    ),
    hash ? h("p", { class: "doc-hash" }, `Contrato nº ${number} · código de verificação (SHA-256 do texto): `, h("code", {}, hash)) : null,
    signature ? registroDoAceite(signature) : null,
  );
}

export function registroDoAceite(s) {
  return h(
    "section",
    { class: "doc-block doc-evidence" },
    h("h2", { class: "doc-h2" }, "Registro do aceite eletrônico"),
    h(
      "dl",
      { class: "kv" },
      h("dt", {}, "Aceito por"),
      h("dd", {}, s.name),
      h("dt", {}, "CPF"),
      h("dd", {}, s.cpf?.includes("*") ? s.cpf : formatarDocumento("pf", s.cpf)),
      h("dt", {}, "E-mail confirmado"),
      h("dd", {}, s.email),
      h("dt", {}, "Data e hora (Brasília)"),
      h("dd", {}, dataHoraBr(s.at)),
      h("dt", {}, "Código enviado em"),
      h("dd", {}, dataHoraBr(s.codeSentAt)),
      h("dt", {}, "Endereço IP"),
      h("dd", {}, s.ip),
      h("dt", {}, "Navegador"),
      h("dd", { class: "small" }, s.userAgent || "—"),
      h("dt", {}, "Hash do texto aceito"),
      h("dd", {}, h("code", {}, s.hash)),
    ),
  );
}
