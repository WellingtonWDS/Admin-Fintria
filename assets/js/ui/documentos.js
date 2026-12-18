// Documentos que o cliente vê (proposta e contrato). Usados na página do cliente e nas telas
// da equipe (prévia e impressão/PDF), para que os dois vejam exatamente o mesmo conteúdo.
import { h } from "../dom.js";
import { blocosDoContrato } from "../shared/contratos.js";
import { formatarDocumento } from "../shared/empresas.js";
import { formatarMoeda, sufixoPreco } from "../shared/precificacao.js";
import { nomeMes } from "../shared/relatorio-cliente.js";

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
    { class: "doc doc-proposta" },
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
      { class: `offer-grid${oferta.planos.some((p) => p.recomendado) ? " tem-destaque" : ""}` },
      ordemDeVitrine(oferta.planos).map(({ p, anterior }) => {
        // "Tudo do plano anterior, mais:" quando este plano contém todos os serviços dele.
        const nomesAnt = new Set((anterior?.servicos || []).map((x) => x.nome));
        const nomes = new Set(p.servicos.map((x) => x.nome));
        const herda = anterior && nomesAnt.size && [...nomesAnt].every((n) => nomes.has(n)) && p.servicos.length > nomesAnt.size;
        const lista = herda ? p.servicos.filter((x) => !nomesAnt.has(x.nome)) : p.servicos;
        return h(
          "section",
          { class: `offer-card${p.recomendado ? " recommended" : ""}${destaque === p.id ? " chosen" : ""}` },
          p.recomendado ? h("div", { class: "offer-ribbon" }, destaque === p.id ? "Escolhido" : "Recomendado para você") : null,
          h("div", { class: "offer-top" }, h("h3", {}, p.nome), destaque === p.id && !p.recomendado ? h("span", { class: "badge badge-ok" }, "Escolhido") : null),
          p.precoCheio ? h("p", { class: "offer-from" }, "De ", h("s", {}, formatarMoeda(p.precoCheio)), ` · ${formatarPercentual(oferta.descontoPct)} de desconto`) : null,
          h("div", { class: "price" }, formatarMoeda(p.preco), h("small", {}, sufixoPreco(oferta.modalidade))),
          p.parcelas?.length > 1 ? h("p", { class: "offer-setup" }, textoParcelas(p.parcelas)) : null,
          p.implantacao > 0
            ? h("p", { class: "offer-setup" }, `+ implantação de ${formatarMoeda(p.implantacao)} (cobrança única)`)
            : p.implantacaoIsenta
              ? h("p", { class: "offer-setup" }, "Implantação isenta")
              : null,
          herda ? h("p", { class: "offer-inherit" }, `Tudo do ${anterior.nome}, mais:`) : null,
          h(
            "ul",
            { class: "offer-list" },
            lista.map((x) => h("li", {}, h("span", {}, x.nome), x.descricao ? h("small", {}, x.descricao) : null)),
            p.extras?.map((e) => h("li", {}, h("span", {}, e))),
          ),
          acao ? acao(p) : null,
        );
      }),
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

const formatarPercentual = (n) => `${Number(n).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%`;

// "em 3x de R$ 1.000,00" ou, quando a última parcela leva a diferença dos centavos, os dois valores.
export function textoParcelas(ps) {
  const [a] = ps;
  const b = ps[ps.length - 1];
  return a === b ? `em ${ps.length}x de ${formatarMoeda(a)}` : `em ${ps.length} parcelas: ${ps.length - 1}x de ${formatarMoeda(a)} e 1x de ${formatarMoeda(b)}`;
}

// Imprimir / salvar em PDF. O título da página vira o nome sugerido do arquivo; o cabeçalho e o
// rodapé do navegador não saem (folha sem margem, ver app.css). Use sempre esta função (ou
// baixarPdf, na proposta) para imprimir.
export function imprimir(nome) {
  const titulo = document.title;
  if (nome) document.title = nome.replace(/[\\/:*?"<>|]+/g, " ").trim();
  addEventListener("afterprint", () => (document.title = titulo), { once: true });
  window.print();
}

// "Baixar PDF": a impressão do navegador (destino "Salvar como PDF"), igual à prévia da tela e numa
// folha A4. O título da página vira o nome sugerido do arquivo.
const A4 = { largura: 794, altura: 1122 }; // px a 96 dpi
const LARGURA_DOC = 920;
export function baixarPdf(doc, nome) {
  const titulo = document.title;
  doc.style.width = `${LARGURA_DOC}px`;
  const altura = doc.offsetHeight;
  doc.style.width = "";
  // Folga de 2% para diferenças de arredondamento entre a tela e a impressão.
  doc.style.setProperty("--zoom-pdf", String(Math.min(A4.largura / LARGURA_DOC, (A4.altura / altura) * 0.98)));
  document.title = nome.replace(/[\\/:*?"<>|]+/g, " ").trim();
  addEventListener("afterprint", () => (document.title = titulo), { once: true });
  window.print();
}

// Ordem de vitrine: o recomendado primeiro (ocupa a linha de cima); os demais na ordem da tabela,
// lado a lado. "anterior" é o plano que vem antes na tabela (para o "Tudo do X, mais:").
function ordemDeVitrine(planos) {
  const itens = planos.map((p, i) => ({ p, anterior: planos[i - 1] || null }));
  const rec = itens.findIndex((x) => x.p.recomendado);
  if (rec > 0) itens.unshift(...itens.splice(rec, 1));
  return itens;
}

// Texto do contrato em blocos, com o código de verificação e, se houver, o registro do aceite.
// Contrato (e aditivo) em papel timbrado: logotipo no topo e a marca da Fintria, bem clara, ao
// fundo (na impressão, em todas as páginas). O timbre é só visual: não entra no texto nem no hash.
export function documentoContrato({ number, body, hash, signature, evidenceHash = null, events = null, rascunho = false, titulo = null }) {
  return h(
    "article",
    { class: "doc doc-contract" },
    h("div", { class: "doc-watermark", "aria-hidden": "true" }),
    marca(titulo || `Contrato nº ${number ?? "—"}`, "Documento eletrônico"),
    rascunho ? h("p", { class: "alert alert-warn no-print" }, "Prévia: o texto final é gerado ao enviar, com a data do envio.") : null,
    blocosDoContrato(body).map((b) =>
      b.tipo === "titulo" ? h("h2", { class: "doc-h2" }, b.texto) : b.tipo === "lista" ? h("ul", { class: "doc-list" }, b.itens.map((i) => h("li", {}, i))) : h("p", { class: "doc-text" }, b.texto),
    ),
    hash ? h("p", { class: "doc-hash" }, `Contrato nº ${number} · código de verificação (SHA-256 do texto): `, h("code", {}, hash)) : null,
    signature ? registroDoAceite(signature) : null,
    signature && (evidenceHash || events?.length) ? trilhaDoAceite(evidenceHash, events) : null,
  );
}

export const EVENTOS_CONTRATO = {
  enviado: "Contrato enviado para assinatura",
  visualizado: "Link aberto",
  codigo_enviado: "Código de confirmação enviado por e-mail",
  codigo_incorreto: "Código digitado errado",
  assinado: "Contrato aceito",
  copia_enviada: "Cópia enviada por e-mail a quem assinou",
  copia_falhou: "Falha ao enviar a cópia por e-mail",
  rascunho: "Envio desfeito (voltou para rascunho)",
  cancelado: "Contrato cancelado",
};

// Registro de assinatura: eventos em ordem e o código que cobre o registro congelado no aceite.
export function trilhaDoAceite(evidenceHash, events) {
  return h(
    "section",
    { class: "doc-block doc-evidence" },
    h("h2", { class: "doc-h2" }, "Registro de assinatura"),
    events?.length
      ? h(
          "ol",
          { class: "doc-list small" },
          events.map((e) =>
            h("li", {}, `${dataHoraBr(e.at)} — ${EVENTOS_CONTRATO[e.kind] || e.kind}`, e.ip ? ` · IP ${e.ip}` : "", e.details?.para ? ` · para ${e.details.para}` : "", e.by ? ` · por ${e.by}` : ""),
          ),
        )
      : null,
    evidenceHash
      ? h("p", { class: "doc-hash" }, "Código de verificação do registro (SHA-256 das evidências congeladas no aceite): ", h("code", {}, evidenceHash))
      : null,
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

// Relatório mensal ao cliente (Fase 16). r: { month, company, summary, highlights, from? }.
export function documentoRelatorio(r) {
  const s = r.summary;
  const pct = s.feitas ? Math.round((s.noPrazo / s.feitas) * 100) : null;
  const abertas = s.pendencias.filter((p) => !p.recebidoEm).length;
  const numero = (rotulo, valor, sub) => h("div", { class: "kpi" }, h("span", {}, rotulo), h("strong", {}, valor), sub ? h("small", {}, sub) : null);
  return h(
    "article",
    { class: "doc doc-relatorio" },
    marca(`Relatório de ${nomeMes(r.month)}`, r.company),
    h(
      "div",
      { class: "kpis doc-kpis" },
      numero("Atividades previstas", String(s.total)),
      numero("Concluídas", String(s.feitas), s.abertas ? `${s.abertas} em andamento` : "todas concluídas"),
      numero("No prazo", pct === null ? "—" : `${pct}%`, `${s.noPrazo} de ${s.feitas} concluídas`),
      numero("Documentos pendentes", String(abertas), abertas ? "aguardando envio" : "nenhum"),
    ),
    r.highlights ? h("section", { class: "doc-block" }, h("h2", { class: "doc-h2" }, "Destaques do mês"), paragrafos(r.highlights)) : null,
    h(
      "section",
      { class: "doc-block" },
      h("h2", { class: "doc-h2" }, "Atividades realizadas"),
      s.tarefas.length
        ? h(
            "table",
            { class: "mini-table" },
            h("thead", {}, h("tr", {}, h("th", {}, "Atividade"), h("th", { class: "num-col" }, "Previstas"), h("th", { class: "num-col" }, "Concluídas"), h("th", { class: "num-col" }, "No prazo"))),
            h("tbody", {}, s.tarefas.map((t) => h("tr", {}, h("td", {}, t.nome), h("td", { class: "num-col" }, String(t.total)), h("td", { class: "num-col" }, String(t.feitas)), h("td", { class: "num-col" }, String(t.noPrazo))))),
          )
        : h("p", { class: "doc-text" }, "Nenhuma atividade prevista no mês."),
      s.atrasoCliente ? h("p", { class: "doc-text muted small" }, `${s.atrasoCliente} ${s.atrasoCliente === 1 ? "atividade ficou" : "atividades ficaram"} para depois do prazo aguardando documentos.`) : null,
    ),
    s.pendencias.length
      ? h(
          "section",
          { class: "doc-block" },
          h("h2", { class: "doc-h2" }, "Documentos solicitados"),
          h(
            "table",
            { class: "mini-table" },
            h("thead", {}, h("tr", {}, h("th", {}, "Documento"), h("th", {}, "Pedido em"), h("th", {}, "Situação"))),
            h("tbody", {}, s.pendencias.map((p) => h("tr", {}, h("td", {}, p.item), h("td", {}, dataBr(p.pedidoEm)), h("td", {}, p.recebidoEm ? `Recebido em ${dataBr(p.recebidoEm)}` : "Aguardando envio")))),
          ),
        )
      : null,
    r.from?.name ? h("p", { class: "doc-text muted small" }, `Responsável na Fintria: ${r.from.name}${r.from.email ? ` · ${r.from.email}` : ""}`) : null,
  );
}
