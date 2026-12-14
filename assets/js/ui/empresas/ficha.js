// Ficha da empresa: dados cadastrais, atendimento, equipe, mensalidade, contatos, contador,
// endereço, faturamento e links. Uma barra de salvar para tudo (com controle de revisão).
import { api } from "../../api.js";
import { anexar, colocar, formatDate, formatDateTime, h, icon, openDialog, registrarPendencias, toast } from "../../dom.js";
import { campoData } from "../datas.js";
import {
  PAPEIS,
  PRIORIDADES,
  REGIMES,
  SITUACOES,
  TIPOS,
  UFS,
  empresaVazia,
  formatarCep,
  formatarDocumento,
  formatarTelefone,
  mensalidadeNoMes,
  nomeEmpresa,
  progressoImplantacao,
  rotuloDe,
  urlSegura,
  validarEmpresa,
} from "../../shared/empresas.js";
import { formatarMoeda } from "../../shared/precificacao.js";
import { campoNumero, campoSelect, campoTexto, rotulo } from "../campos.js";
import { barraSalvar, clonar, erroBox, infoAtualizacao } from "../comum.js";
import { CORES_SITUACAO } from "./lista.js";

const ROTULOS_CAMPOS = {
  kind: "Tipo",
  document: "CNPJ/CPF",
  legalName: "Razão social",
  tradeName: "Nome fantasia",
  status: "Situação",
  priority: "Prioridade",
  clientSince: "Cliente desde",
  contractEnd: "Fim do contrato",
  taxRegime: "Regime tributário",
  segment: "Segmento",
  address: "Endereço",
  contacts: "Contatos",
  accountant: "Contador",
  links: "Links rápidos",
  billingRules: "Regras de faturamento",
  notes: "Observações",
  driveUrl: "Pasta no Drive",
  pricingTableId: "Plano contratado",
  pricingPlanId: "Plano contratado",
  fees: "Mensalidade",
  members: "Equipe",
  deletedAt: "Exclusão",
};
const largo = (el) => (el.classList.add("span-2"), el);
const ACOES = { "company.create": "Cadastro", "company.update": "Alteração", "company.delete": "Exclusão", "company.restore": "Restauração" };

const ABAS_FICHA = [
  ["cadastro", "Cadastro"],
  ["equipe", "Equipe e mensalidade"],
  ["contatos", "Contatos"],
  ["endereco", "Endereço"],
  ["faturamento", "Faturamento e links"],
];
const ABA_DO_ITEM = { mensalidade: "equipe", regime: "cadastro", faturamento: "faturamento", equipe: "equipe", contato: "contatos", drive: "faturamento" };

// Empresa vinda da API → formato editável (o mesmo que validarEmpresa recebe).
function paraEdicao(c) {
  const v = empresaVazia();
  return {
    ...v,
    kind: c.kind,
    document: formatarDocumento(c.kind, c.document) || c.document || "",
    legalName: c.legalName,
    tradeName: c.tradeName,
    status: c.status,
    priority: c.priority,
    clientSince: c.clientSince,
    contractEnd: c.contractEnd,
    taxRegime: c.taxRegime,
    segment: c.segment,
    address: { ...v.address, ...c.address, cep: formatarCep(c.address?.cep) },
    contacts: (c.contacts || []).map((x) => ({ ...x, phone: formatarTelefone(x.phone) })),
    accountant: { ...v.accountant, ...c.accountant, phone: formatarTelefone(c.accountant?.phone) },
    billingRules: c.billingRules,
    notes: c.notes,
    driveUrl: c.driveUrl,
    links: c.links || [],
    pricingTableId: c.pricingTableId,
    pricingPlanId: c.pricingPlanId,
    fees: c.fees || [],
    members: c.members.map((m) => ({ userId: m.userId, lead: m.lead })),
    // Quem não vê valores não recebe as mensalidades: o progresso usa o indicador do banco.
    ...(c.fees ? {} : { hasFee: c.hasFee }),
  };
}

function mesAtual() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export async function renderFicha(ctx, id) {
  const { area, dados } = ctx;
  const nova = id === "nova";
  if (nova && !dados.canEdit) {
    location.hash = "#/m/empresas";
    return;
  }
  let salvo = nova ? null : (await api(`/api/companies?id=${encodeURIComponent(id)}`)).company;
  const pode = dados.canEdit && !salvo?.deletedAt;
  let e = nova ? empresaVazia() : paraEdicao(salvo);
  const erro = erroBox();
  const corpo = h("div", { class: "stack" });
  const progresso = h("div");
  const titulo = h("h2", {}, nova ? "Nova empresa" : nomeEmpresa(salvo));

  const { barra, marcar, sujo } = barraSalvar({
    podeEditar: pode,
    info: nova ? "Empresa ainda não cadastrada" : infoAtualizacao(salvo.updatedBy, salvo.updatedAt),
    aoSalvar: salvar,
    aoDescartar: () => {
      e = nova ? empresaVazia() : paraEdicao(salvo);
      desenhar();
      marcar(false);
    },
  });
  registrarPendencias(sujo);
  const mudou = () => {
    marcar(true);
    desenharProgresso();
  };
  const refazer = () => (mudou(), desenhar());
  const dis = !pode;
  let aba = "cadastro";

  // Atalhos de campo ligados ao estado.
  const txt = (obj, k, attrs = {}) => campoTexto({ valor: obj[k], desabilitado: dis, aoMudar: (v) => ((obj[k] = v), mudou()), ...attrs });
  const sel = (obj, k, opcoes, vazio) =>
    campoSelect({ valor: obj[k] ?? "", desabilitado: dis, opcoes: vazio ? [["", vazio], ...opcoes] : opcoes, aoMudar: (v) => ((obj[k] = v || null), mudou()) });
  const dataCampo = (obj, k) => {
    const i = h("input", { class: "input", type: "date", value: obj[k] || "", disabled: dis });
    i.addEventListener("change", () => ((obj[k] = i.value || null), mudou()));
    return i;
  };
  const area_ = (obj, k, attrs = {}) => {
    const t = h("textarea", { class: "input", rows: 4, disabled: dis, ...attrs });
    t.value = obj[k] || "";
    t.addEventListener("input", () => ((obj[k] = t.value), mudou()));
    return t;
  };
  const abrirLink = (url) => {
    const seguro = urlSegura(url);
    return seguro ? h("a", { class: "btn btn-sm", href: seguro, target: "_blank", rel: "noopener noreferrer", title: "Abrir em nova aba" }, icon("external")) : null;
  };
  const cartao = (tituloCartao, dica, ...conteudo) =>
    h("section", { class: "card" }, h("div", { class: "card-head" }, h("div", {}, h("h2", {}, tituloCartao), dica ? h("p", { class: "muted small" }, dica) : null)), h("div", { class: "card-body" }, ...conteudo));

  const acoes = h(
    "div",
    { class: "row" },
    !nova && !salvo?.deletedAt && ctx.user.modules.some((m) => m.key === "tarefas" && m.available) ? h("a", { class: "btn btn-sm", href: `#/m/tarefas/empresa/${salvo.id}` }, icon("check"), "Tarefas") : null,
    nova ? null : h("button", { class: "btn btn-sm", type: "button", onclick: historico }, "Histórico"),
    salvo?.deletedAt && dados.canEdit ? h("button", { class: "btn btn-sm", type: "button", onclick: restaurar }, "Restaurar") : null,
    pode && !nova ? h("button", { class: "btn btn-sm btn-ghost text-danger", type: "button", onclick: excluir }, icon("trash"), "Excluir") : null,
  );

  anexar(
    area,
    h("a", { class: "muted small back", href: "#/m/empresas" }, "‹ Empresas"),
    h(
      "div",
      { class: "section-head" },
      h("div", { class: "stack-sm" }, titulo, salvo ? h("div", { class: "row" }, salvo.deletedAt ? h("span", { class: "badge badge-off" }, "Excluída") : h("span", { class: `badge ${CORES_SITUACAO[salvo.status]}` }, rotuloDe(SITUACOES, salvo.status)), salvo.document ? h("span", { class: "muted small" }, formatarDocumento(salvo.kind, salvo.document)) : null) : null),
      acoes,
    ),
    salvo?.deletedAt ? h("div", { class: "alert alert-warn" }, `Empresa excluída em ${formatDateTime(salvo.deletedAt)}. Restaure para voltar a editar.`) : null,
    progresso,
    corpo,
    erro.el,
    barra,
  );

  // ------------------------------------------------------------------- seções ---
  function desenharProgresso() {
    const p = progressoImplantacao(e);
    colocar(
      progresso,
      h(
        "div",
        { class: "card progress-card" },
        h("div", { class: "row between" }, h("strong", {}, "Implantação"), h("span", { class: "muted small" }, `${p.feitos} de ${p.total}`)),
        h("div", { class: "progress" }, h("span", { style: `width:${Math.round((p.feitos / p.total) * 100)}%` })),
        // Cada item leva para a aba onde ele se resolve.
        h(
          "div",
          { class: "chips" },
          p.itens.map((i) =>
            h("button", { type: "button", class: `badge badge-link ${i.feito ? "badge-ok" : ""}`, title: "Ir para a aba", onclick: () => irPara(ABA_DO_ITEM[i.chave] || "cadastro") }, i.feito ? "✓ " : "", i.rotulo),
          ),
        ),
      ),
    );
  }

  function secaoDados() {
    const doc = h("input", { class: "input", value: e.document || "", disabled: dis, autocomplete: "off", placeholder: e.kind === "pj" ? "00.000.000/0000-00" : e.kind === "pf" ? "000.000.000-00" : "Opcional" });
    doc.addEventListener("input", () => ((e.document = doc.value), mudou()));
    doc.addEventListener("blur", () => {
      const limpo = e.kind === "pj" ? doc.value.toUpperCase().replace(/[^0-9A-Z]/g, "") : e.kind === "pf" ? doc.value.replace(/\D/g, "") : doc.value;
      const f = formatarDocumento(e.kind, limpo);
      if (f !== doc.value && (limpo.length === 14 || limpo.length === 11)) doc.value = e.document = f;
    });
    const buscar =
      e.kind === "pj" && pode
        ? h(
            "button",
            {
              class: "btn",
              type: "button",
              title: "Preencher com os dados públicos da Receita Federal",
              onclick: async (ev) => {
                const b = ev.currentTarget;
                b.disabled = true;
                try {
                  const r = (await api(`/api/companies?cnpj=${encodeURIComponent(doc.value)}`)).data;
                  if (!e.legalName) e.legalName = r.legalName;
                  if (!e.tradeName) e.tradeName = r.tradeName;
                  if (!e.segment) e.segment = r.segment;
                  if (!e.taxRegime && r.taxRegime) e.taxRegime = r.taxRegime;
                  for (const [k, v] of Object.entries(r.address)) if (!e.address[k] && v) e.address[k] = k === "cep" ? formatarCep(v) : v;
                  refazer();
                  toast(r.situation && r.situation.toUpperCase() !== "ATIVA" ? `Situação na Receita: ${r.situation}. Confira os dados.` : "Dados preenchidos pela Receita. Confira antes de salvar.", r.situation && r.situation.toUpperCase() !== "ATIVA" ? "error" : "info");
                } catch (ex) {
                  toast(ex.message, "error");
                } finally {
                  b.disabled = false;
                }
              },
            },
            icon("search"),
            "Buscar",
          )
        : null;
    return cartao(
      "Dados cadastrais",
      null,
      h(
        "div",
        { class: "form-grid" },
        rotulo("Tipo", campoSelect({ valor: e.kind, opcoes: TIPOS, desabilitado: dis, aoMudar: (v) => ((e.kind = v), refazer()) })),
        largo(rotulo(e.kind === "pf" ? "CPF" : e.kind === "pj" ? "CNPJ" : "Identificação (opcional)", h("div", { class: "input-row" }, doc, buscar), e.kind === "pj" ? "Aceita o CNPJ novo com letras." : null)),
        rotulo(e.kind === "pf" ? "Nome completo" : "Razão social", txt(e, "legalName", { maxLength: 200 })),
        rotulo("Nome fantasia", txt(e, "tradeName", { maxLength: 200, placeholder: "Como a empresa é chamada no dia a dia" })),
        rotulo("Regime tributário", sel(e, "taxRegime", REGIMES, "Não informado")),
        rotulo("Segmento", txt(e, "segment", { maxLength: 120 })),
      ),
    );
  }

  function secaoAtendimento() {
    const tabelas = dados.pricing || [];
    const tabela = tabelas.find((t) => t.id === e.pricingTableId);
    const planoSel = campoSelect({
      valor: e.pricingPlanId ?? "",
      desabilitado: dis || !tabela,
      opcoes: [["", tabela ? "Escolha o plano" : "—"], ...(tabela?.plans || []).map((p) => [p.id, p.name])],
      aoMudar: (v) => ((e.pricingPlanId = v || null), mudou()),
    });
    const tabelaSel = campoSelect({
      valor: e.pricingTableId ?? "",
      desabilitado: dis,
      opcoes: [["", "Não vinculado"], ...tabelas.map((t) => [t.id, t.name]), ...(e.pricingTableId && !tabela ? [[e.pricingTableId, "Tabela inativa ou removida"]] : [])],
      aoMudar: (v) => ((e.pricingTableId = v || null), (e.pricingPlanId = null), refazer()),
    });
    return cartao(
      "Atendimento",
      null,
      h(
        "div",
        { class: "form-grid" },
        rotulo("Situação", campoSelect({ valor: e.status, opcoes: SITUACOES, desabilitado: dis, aoMudar: (v) => ((e.status = v), mudou()) })),
        rotulo("Prioridade", campoSelect({ valor: e.priority, opcoes: PRIORIDADES, desabilitado: dis, aoMudar: (v) => ((e.priority = v), mudou()) })),
        rotulo("Cliente desde", campoData(dataCampo(e, "clientSince"), { sentido: "passado" })),
        rotulo("Fim do contrato", campoData(dataCampo(e, "contractEnd"), { sentido: "futuro", ponta: "fim" }), "Vazio = prazo indeterminado."),
        dados.canEdit ? rotulo("Tabela de preço", tabelaSel, "Usada para comparar o tempo previsto com o real.") : null,
        dados.canEdit ? rotulo("Plano contratado", planoSel) : null,
      ),
    );
  }

  function secaoEquipe() {
    const conhecidos = new Map(dados.team.map((t) => [t.id, t]));
    // Pessoas já vinculadas que saíram da equipe continuam aparecendo.
    for (const m of salvo?.members || []) if (!conhecidos.has(m.userId)) conhecidos.set(m.userId, { id: m.userId, name: m.name, role: null });
    const pessoas = [...conhecidos.values()];
    if (!pessoas.length)
      return cartao("Equipe responsável", null, h("p", { class: "muted" }, ctx.user.isAdmin ? "Ninguém cadastrado na equipe ainda. Em Usuários, edite a pessoa e marque o papel (Operador ou Gestor)." : "Ninguém cadastrado na equipe ainda."));
    return cartao(
      "Equipe responsável",
      "Quem atende esta empresa. Operadores com visão “só vinculadas” enxergam apenas as empresas em que estão aqui.",
      h(
        "div",
        { class: "table-wrap" },
        h(
          "table",
          { class: "mini-table" },
          h("thead", {}, h("tr", {}, h("th", {}, "Pessoa"), h("th", {}, "Papel"), h("th", {}, "Responsável principal"))),
          h(
            "tbody",
            {},
            pessoas.map((p) => {
              const m = e.members.find((x) => x.userId === p.id);
              const cb = h("input", { type: "checkbox", checked: !!m, disabled: dis, "aria-label": `Vincular ${p.name}` });
              cb.addEventListener("change", () => {
                if (cb.checked) e.members.push({ userId: p.id, lead: e.members.length === 0 });
                else e.members = e.members.filter((x) => x.userId !== p.id);
                refazer();
              });
              const lead = h("input", { type: "radio", name: "lead", checked: !!m?.lead, disabled: dis || !m, "aria-label": `${p.name} é o responsável principal` });
              lead.addEventListener("change", () => {
                e.members.forEach((x) => (x.lead = x.userId === p.id));
                mudou();
              });
              return h("tr", {}, h("td", {}, h("label", { class: "switch" }, cb, p.name)), h("td", { class: "muted small" }, rotuloDe(PAPEIS, p.role) || "Fora da equipe"), h("td", {}, lead));
            }),
          ),
        ),
      ),
    );
  }

  function secaoMensalidade() {
    if (!dados.canSeeFees) return null;
    const vigente = mensalidadeNoMes(e.fees, mesAtual());
    const linhas = e.fees.map((f, i) => {
      const mes = h("input", { class: "input", type: "month", value: f.startsOn || "", disabled: dis });
      mes.addEventListener("change", () => ((f.startsOn = mes.value), mudou()));
      return h(
        "tr",
        {},
        h("td", {}, mes),
        h("td", {}, campoNumero({ valor: f.amount, desabilitado: dis, aoMudar: (v) => ((f.amount = v), mudou()) })),
        h("td", {}, campoTexto({ valor: f.note, desabilitado: dis, maxLength: 200, placeholder: "Ex.: reajuste anual", aoMudar: (v) => ((f.note = v), mudou()) })),
        h("td", { class: "actions" }, pode ? h("button", { class: "btn btn-sm btn-ghost", type: "button", "aria-label": "Remover", onclick: () => (e.fees.splice(i, 1), refazer()) }, "×") : null),
      );
    });
    return cartao(
      "Mensalidade",
      "Cada valor vale a partir do mês informado até o próximo. O histórico é usado na rentabilidade.",
      h("div", { class: "kpi kpi-strong" }, h("span", {}, "Vigente neste mês"), h("strong", {}, vigente ? formatarMoeda(vigente.amount) : "—"), vigente ? h("small", {}, `Desde ${vigente.startsOn.split("-").reverse().join("/")}`) : h("small", {}, "Nenhuma mensalidade vigente")),
      e.fees.length
        ? h("div", { class: "table-wrap" }, h("table", { class: "edit-table" }, h("thead", {}, h("tr", {}, h("th", {}, "A partir de"), h("th", {}, "Valor (R$)"), h("th", {}, "Observação"), h("th"))), h("tbody", {}, linhas)))
        : null,
      pode
        ? h(
            "div",
            {},
            h(
              "button",
              {
                class: "btn btn-sm",
                type: "button",
                onclick: () => {
                  const ult = e.fees.at(-1);
                  e.fees.push({ startsOn: ult ? "" : (e.clientSince || "").slice(0, 7) || mesAtual(), amount: ult ? ult.amount : 0, note: ult ? "Reajuste" : "" });
                  refazer();
                },
              },
              icon("plus"),
              e.fees.length ? "Novo valor (reajuste)" : "Informar mensalidade",
            ),
          )
        : null,
    );
  }

  function secaoContatos() {
    return cartao(
      "Contatos do cliente",
      "Pessoas da empresa com quem a equipe fala.",
      e.contacts.length
        ? e.contacts.map((c, i) => {
            const principal = h("input", { type: "radio", name: "contato-principal", checked: c.main, disabled: dis });
            principal.addEventListener("change", () => {
              e.contacts.forEach((x, j) => (x.main = j === i));
              mudou();
            });
            return h(
              "div",
              { class: "subcard" },
              h(
                "div",
                { class: "form-grid" },
                rotulo("Nome", txt(c, "name", { maxLength: 160 })),
                rotulo("Cargo", txt(c, "role", { maxLength: 80 })),
                rotulo("E-mail", txt(c, "email", { type: "email", maxLength: 254 })),
                rotulo("Telefone", txt(c, "phone", { inputmode: "tel", placeholder: "(00) 00000-0000" })),
              ),
              rotulo("Observação", txt(c, "notes", { maxLength: 300 })),
              h("div", { class: "row between" }, h("label", { class: "switch small" }, principal, "Contato principal"), pode ? h("button", { class: "btn btn-sm btn-ghost", type: "button", onclick: () => (e.contacts.splice(i, 1), refazer()) }, "Remover contato") : null),
            );
          })
        : h("p", { class: "muted" }, "Nenhum contato cadastrado."),
      pode ? h("div", {}, h("button", { class: "btn btn-sm", type: "button", onclick: () => (e.contacts.push({ name: "", role: "", email: "", phone: "", main: e.contacts.length === 0, notes: "" }), refazer()) }, icon("plus"), "Adicionar contato")) : null,
    );
  }

  function secaoContador() {
    const a = e.accountant;
    return cartao(
      "Contador responsável",
      null,
      h(
        "div",
        { class: "form-grid" },
        rotulo("Nome", txt(a, "name", { maxLength: 160 })),
        rotulo("Escritório", txt(a, "firm", { maxLength: 160 })),
        rotulo("E-mail", txt(a, "email", { type: "email", maxLength: 254 })),
        rotulo("Telefone", txt(a, "phone", { inputmode: "tel", placeholder: "(00) 00000-0000" })),
      ),
    );
  }

  function secaoEndereco() {
    const a = e.address;
    const cep = txt(a, "cep", { inputmode: "numeric", placeholder: "00000-000", maxLength: 9 });
    const buscar = pode
      ? h(
          "button",
          {
            class: "btn",
            type: "button",
            onclick: async (ev) => {
              const b = ev.currentTarget;
              b.disabled = true;
              try {
                const r = (await api(`/api/companies?cep=${encodeURIComponent(cep.value)}`)).data;
                Object.assign(a, { cep: formatarCep(r.cep), street: r.street || a.street, district: r.district || a.district, city: r.city, state: r.state });
                refazer();
              } catch (ex) {
                toast(ex.message, "error");
              } finally {
                b.disabled = false;
              }
            },
          },
          icon("search"),
          "Buscar",
        )
      : null;
    return cartao(
      "Endereço",
      null,
      h(
        "div",
        { class: "form-grid" },
        largo(rotulo("CEP", h("div", { class: "input-row" }, cep, buscar))),
        rotulo("Logradouro", txt(a, "street", { maxLength: 200 })),
        rotulo("Número", txt(a, "number", { maxLength: 20 })),
        rotulo("Complemento", txt(a, "complement", { maxLength: 100 })),
        rotulo("Bairro", txt(a, "district", { maxLength: 100 })),
        rotulo("Cidade", txt(a, "city", { maxLength: 100 })),
        rotulo("UF", campoSelect({ valor: a.state || "", opcoes: [["", "—"], ...UFS.map((u) => [u, u])], desabilitado: dis, aoMudar: (v) => ((a.state = v), mudou()) })),
      ),
    );
  }

  function secaoFaturamento() {
    const drive = txt(e, "driveUrl", { type: "url", placeholder: "https://drive.google.com/…", maxLength: 1000 });
    return cartao(
      "Faturamento, documentos e links",
      null,
      rotulo("Regras de faturamento", area_(e, "billingRules", { maxLength: 4000, placeholder: "Ex.: emitir NF até o dia 5; boleto com vencimento dia 10; reajuste pelo IPCA em março." })),
      rotulo("Pasta no Google Drive", h("div", { class: "input-row" }, drive, abrirLink(e.driveUrl)), "Onde ficam contrato social, cartão CNPJ, procurações e demais documentos do cliente."),
      h(
        "div",
        { class: "field" },
        h("span", {}, "Links rápidos"),
        e.links.length
          ? h(
              "div",
              { class: "stack-sm" },
              e.links.map((l, i) =>
                h(
                  "div",
                  { class: "link-row" },
                  txt(l, "title", { placeholder: "Título (ex.: Banco, ERP, Prefeitura)", maxLength: 80, "aria-label": "Título do link" }),
                  txt(l, "url", { type: "url", placeholder: "https://…", maxLength: 1000, "aria-label": "Endereço do link" }),
                  abrirLink(l.url),
                  pode ? h("button", { class: "btn btn-sm btn-ghost", type: "button", "aria-label": "Remover link", onclick: () => (e.links.splice(i, 1), refazer()) }, "×") : null,
                ),
              ),
            )
          : h("span", { class: "muted small" }, "Nenhum link."),
        pode ? h("div", {}, h("button", { class: "btn btn-sm", type: "button", onclick: () => (e.links.push({ title: "", url: "" }), refazer()) }, icon("plus"), "Adicionar link")) : null,
      ),
      rotulo("Observações", area_(e, "notes", { maxLength: 4000 })),
    );
  }

  // Abas da ficha (os dados ficam todos na memória: trocar de aba não perde nada).
  function irPara(k) {
    aba = k;
    desenhar();
    // Só rola quando as abas saíram da tela (abaixo da barra de tempo do topo).
    const topo = corpo.getBoundingClientRect().top;
    if (topo < 60 || topo > innerHeight) window.scrollBy({ top: topo - 72, behavior: "smooth" });
  }
  function desenhar() {
    const secoes = {
      cadastro: () => [secaoDados(), secaoAtendimento()],
      equipe: () => [secaoEquipe(), secaoMensalidade()],
      contatos: () => [secaoContatos(), secaoContador()],
      endereco: () => [secaoEndereco()],
      faturamento: () => [secaoFaturamento()],
    };
    colocar(
      corpo,
      h("nav", { class: "tabs", role: "tablist", "aria-label": "Partes da ficha" }, ABAS_FICHA.map(([k, t]) => h("button", { type: "button", role: "tab", "aria-selected": String(k === aba), "aria-current": k === aba ? "page" : null, onclick: () => irPara(k) }, t))),
      ...secoes[aba](),
    );
    desenharProgresso();
  }

  // ------------------------------------------------------------------- ações ---
  async function salvar() {
    erro.limpar();
    let doc;
    try {
      doc = validarEmpresa(e);
    } catch (ex) {
      erro.mostrar(ex.message);
      return;
    }
    try {
      const r = await api("/api/companies", { action: "save", id: nova ? null : salvo.id, revision: nova ? null : salvo.revision, company: doc });
      marcar(false);
      toast(nova ? "Empresa cadastrada." : "Alterações salvas.");
      if (nova) {
        location.hash = `#/m/empresas/${r.company.id}`;
        return;
      }
      salvo = r.company;
      e = paraEdicao(salvo);
      colocar(titulo, nomeEmpresa(salvo));
      desenhar();
    } catch (ex) {
      erro.mostrar(ex.message);
    }
  }

  async function excluir() {
    if (sujo()) return toast("Salve ou descarte as alterações antes de excluir.", "error");
    if (!confirm(`Excluir ${nomeEmpresa(salvo)}? Ela sai das listas, mas o histórico fica guardado e dá para restaurar depois.`)) return;
    try {
      await api("/api/companies", { action: "delete", id: salvo.id, revision: salvo.revision });
      toast("Empresa excluída.");
      location.hash = "#/m/empresas";
    } catch (ex) {
      toast(ex.message, "error");
    }
  }

  async function restaurar() {
    try {
      await api("/api/companies", { action: "restore", id: salvo.id });
      toast("Empresa restaurada.");
      await ctx.refreshUser();
    } catch (ex) {
      toast(ex.message, "error");
    }
  }

  async function historico() {
    let itens = [];
    try {
      itens = (await api(`/api/companies?history=${salvo.id}`)).history;
    } catch (ex) {
      return toast(ex.message, "error");
    }
    await openDialog((close) =>
      h(
        "div",
        { class: "dialog" },
        h("div", { class: "dialog-head" }, h("h2", {}, "Histórico"), h("p", { class: "muted small" }, nomeEmpresa(salvo))),
        h(
          "div",
          { class: "dialog-body" },
          itens.length
            ? h(
                "ul",
                { class: "timeline" },
                itens.map((i) =>
                  h(
                    "li",
                    {},
                    h("strong", {}, i.imported ? "Cadastro por importação" : ACOES[i.action] || i.action),
                    h("span", { class: "muted small" }, ` ${formatDateTime(i.at)}${i.by ? " · " + i.by : ""}`),
                    i.changes.length ? h("div", { class: "small" }, [...new Set(i.changes.map((k) => ROTULOS_CAMPOS[k] || k))].join(", ")) : null,
                  ),
                ),
              )
            : h("p", { class: "muted" }, "Sem registros."),
        ),
        h("div", { class: "dialog-foot" }, h("button", { class: "btn btn-primary", type: "button", onclick: () => close() }, "Fechar")),
      ),
    );
  }

  desenhar();
  if (salvo?.clientSince) titulo.title = `Cliente desde ${formatDate(salvo.clientSince)}`;
}
