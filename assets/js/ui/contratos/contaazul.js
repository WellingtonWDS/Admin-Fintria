// Mensalidades da Fintria no Conta Azul (Fase 24), só administrador.
// #/m/contratos/contaazul[/<situação da conexão>]  conexão, configuração e situação das mensalidades
// blocoContaAzul(id): no contrato mensal assinado, "Lançar no Conta Azul" (com prévia) ou o vínculo já feito.
import { api } from "../../api.js";
import { anexar, colocar, formatDateTime, h, icon, openDialog, toast } from "../../dom.js";
import { FORMAS_PAGAMENTO } from "../../shared/contaazul.js";
import { formatarMoeda } from "../../shared/precificacao.js";
import { campoSelect, rotulo } from "../campos.js";
import { dataBr } from "../documentos.js";

const SITUACOES = {
  conectado: ["ok", "Conta Azul conectado."],
  negado: ["warn", "A autorização foi cancelada no Conta Azul."],
  expirado: ["warn", "A autorização demorou demais. Tente conectar de novo."],
  falha: ["error", "Não foi possível conectar ao Conta Azul. Tente de novo."],
  config: ["error", "Falta configurar CONTAAZUL_CLIENT_ID e CONTAAZUL_CLIENT_SECRET na Vercel."],
  cofre: ["error", "Falta configurar o cofre (VAULT_KEY) na Vercel."],
  "sem-acesso": ["error", "Só o administrador conecta o Conta Azul."],
};
const forma = (k) => FORMAS_PAGAMENTO.find(([v]) => v === k)?.[1] || "—";

function painel(titulo, situacao, ...corpo) {
  return h(
    "section",
    { class: "card dash-panel" },
    h("div", { class: "dash-panel-head" }, h("h2", {}, titulo), situacao),
    h("div", { class: "dash-body dash-msg stack" }, ...corpo),
  );
}

export async function renderContaAzul({ area }, situacao) {
  const aviso = SITUACOES[situacao];
  const corpo = h("div", { class: "stack" }, h("p", { class: "muted" }, "Carregando…"));
  anexar(area, aviso ? h("p", { class: `alert alert-${aviso[0]}` }, aviso[1]) : null, corpo);
  if (aviso) history.replaceState(null, "", "#/m/contratos/contaazul");

  async function carregar() {
    try {
      desenhar(await api("/api/contaazul?view=overview"));
    } catch (e) {
      colocar(corpo, h("p", { class: "alert alert-error" }, e.message));
    }
  }

  function desenhar(d) {
    const conectar = h("a", { class: "btn btn-primary", href: "/api/contaazul?action=connect" }, d.connected ? "Conectar de novo" : "Conectar ao Conta Azul");
    const conexao = painel(
      "Conexão",
      h("span", { class: `badge ${d.connected ? "badge-ok" : "badge-off"}` }, d.connected ? "Conectado" : "Não conectado"),
      !d.configured ? h("p", { class: "alert alert-warn" }, "Falta configurar CONTAAZUL_CLIENT_ID e CONTAAZUL_CLIENT_SECRET na Vercel (veja docs/implantacao.md).") : null,
      d.connected
        ? [
            h("p", {}, `Conectado em ${formatDateTime(d.connectedAt)}${d.connectedBy ? ` por ${d.connectedBy}` : ""}.`),
            h("p", { class: "muted small" }, d.lastSyncAt ? `Última atualização das mensalidades: ${formatDateTime(d.lastSyncAt)}. Atualiza sozinho a cada 3 horas, em dia útil.` : "As mensalidades ainda não foram atualizadas."),
            d.lastError ? h("p", { class: "alert alert-error" }, d.lastError) : null,
          ]
        : h("p", {}, "Conecte a conta do Conta Azul da Fintria para lançar as mensalidades dos contratos assinados e acompanhar os pagamentos."),
      h(
        "div",
        { class: "row" },
        d.configured ? conectar : null,
        d.connected ? h("button", { class: "btn", type: "button", onclick: sincronizar }, "Atualizar agora") : null,
        d.connected ? h("button", { class: "btn btn-ghost", type: "button", onclick: desconectar }, "Desconectar") : null,
      ),
    );
    colocar(corpo, conexao, d.connected ? configuracao(d.settings) : null, d.connected ? mensalidades(d) : null);
  }

  function configuracao(atual) {
    const cfg = { ...atual };
    const area = h("div", { class: "stack" }, h("p", { class: "muted small" }, "Carregando as opções do Conta Azul…"));
    const bloco = painel(
      "Configuração do lançamento",
      h("span", { class: `badge ${cfg.serviceId ? "badge-ok" : "badge-warn"}` }, cfg.serviceId ? "Pronta" : "Falta configurar"),
      h("p", { class: "muted small" }, "Vale para todos os contratos lançados. As opções vêm do seu Conta Azul: cadastre lá o serviço da mensalidade (ex.: BPO Financeiro) se ainda não existir."),
      area,
    );
    api("/api/contaazul?view=options")
      .then((o) => {
        const sel = (lista, chave, nomeChave, vazio) =>
          campoSelect({
            valor: cfg[chave] || "",
            opcoes: [["", vazio], ...lista.map((x) => [x.id, x.name])],
            aoMudar: (v) => {
              cfg[chave] = v;
              cfg[nomeChave] = lista.find((x) => x.id === v)?.name || "";
            },
          });
        const salvar = h("button", { class: "btn btn-primary", type: "button" }, "Salvar configuração");
        salvar.addEventListener("click", async () => {
          salvar.disabled = true;
          try {
            await api("/api/contaazul", { action: "settings", settings: cfg });
            toast("Configuração salva.");
            await carregar();
          } catch (e) {
            toast(e.message, "error");
          } finally {
            salvar.disabled = false;
          }
        });
        colocar(
          area,
          h(
            "div",
            { class: "form-grid" },
            rotulo("Serviço da mensalidade", sel(o.services, "serviceId", "serviceName", "Escolha…")),
            rotulo("Forma de pagamento", campoSelect({ valor: cfg.paymentType || "", opcoes: [["", "Escolha…"], ...FORMAS_PAGAMENTO], aoMudar: (v) => (cfg.paymentType = v) })),
            rotulo("Conta bancária (opcional)", sel(o.accounts, "accountId", "accountName", "Padrão do Conta Azul")),
            rotulo("Categoria de receita (opcional)", sel(o.categories, "categoryId", "categoryName", "Padrão do Conta Azul")),
          ),
          h("div", { class: "row" }, salvar),
        );
      })
      .catch((e) => colocar(area, h("p", { class: "alert alert-error" }, e.message)));
    return bloco;
  }

  function mensalidades(d) {
    const atrasados = d.contracts.filter((c) => c.overdue > 0);
    return h(
      "section",
      { class: "card dash-panel" },
      h(
        "div",
        { class: "dash-panel-head" },
        h("h2", {}, "Mensalidades lançadas"),
        h("span", { class: `badge ${atrasados.length ? "badge-warn" : "badge-ok"}` }, atrasados.length ? `${atrasados.length} com atraso` : "Sem atrasos"),
      ),
      d.contracts.length
        ? h(
            "div",
            { class: "table-wrap" },
            h(
              "table",
              { class: "table" },
              h("thead", {}, h("tr", {}, ["Cliente", "Mensalidade", "Situação", "Próximo vencimento", "Último pago"].map((t) => h("th", {}, t)))),
              h(
                "tbody",
                {},
                d.contracts.map((c) =>
                  h(
                    "tr",
                    {},
                    h("td", {}, h("div", {}, h("a", { href: `#/m/contratos/${c.contractId}` }, c.client || `Contrato nº ${c.number}`)), h("span", { class: "hint" }, `Contrato nº ${c.number}`)),
                    h(
                      "td",
                      {},
                      formatarMoeda(c.amount),
                      Math.abs(c.currentAmount - c.amount) >= 0.01 ? h("span", { class: "hint" }, `Reajustada para ${formatarMoeda(c.currentAmount)}: atualize no Conta Azul.`) : null,
                    ),
                    h(
                      "td",
                      {},
                      c.pending
                        ? h("span", { class: "badge badge-warn" }, "Lançamento interrompido: confira")
                        : c.overdue > 0
                        ? h("span", { class: "badge badge-warn" }, `${c.overdueCount} atrasada${c.overdueCount > 1 ? "s" : ""} · ${formatarMoeda(c.overdue)}`)
                        : h("span", { class: "badge badge-ok" }, "Em dia"),
                    ),
                    h("td", {}, c.nextDue ? `${dataBr(c.nextDue)} · ${formatarMoeda(c.nextAmount)}` : "—"),
                    h("td", {}, c.lastPaid ? dataBr(c.lastPaid) : "—"),
                  ),
                ),
              ),
            ),
          )
        : h("div", { class: "dash-msg" }, h("p", { class: "muted" }, "Nenhum contrato lançado ainda. Abra um contrato mensal assinado e use \"Lançar no Conta Azul\".")),
    );
  }

  async function sincronizar(ev) {
    ev.currentTarget.disabled = true;
    try {
      const r = await api("/api/contaazul", { action: "sync" });
      toast(`Mensalidades atualizadas (${r.items} parcela${r.items === 1 ? "" : "s"} lida${r.items === 1 ? "" : "s"}).`);
    } catch (e) {
      toast(e.message, "error");
    }
    await carregar();
  }

  async function desconectar() {
    if (!confirm("Desconectar o Conta Azul? Os contratos já lançados continuam lá; o sistema só para de lançar e de atualizar as mensalidades.")) return;
    try {
      await api("/api/contaazul", { action: "disconnect" });
      toast("Conta Azul desconectado.");
    } catch (e) {
      toast(e.message, "error");
    }
    await carregar();
  }

  await carregar();
}

// Bloco do contrato (mensal e assinado), só para o administrador.
export async function blocoContaAzul(id) {
  const bloco = h("section", { class: "card" }, h("div", { class: "card-body stack" }, h("h3", {}, "Conta Azul"), h("p", { class: "muted small" }, "Carregando…")));
  const corpo = bloco.firstChild;
  async function desenhar() {
    let r;
    try {
      r = await api(`/api/contaazul?preview=${id}`);
    } catch (e) {
      return colocar(corpo, h("h3", {}, "Conta Azul"), h("p", { class: "muted small" }, e.message));
    }
    if (r.link?.pending) {
      const liberar = h("button", { class: "btn btn-sm", type: "button" }, "Não foi criado: liberar para lançar");
      liberar.addEventListener("click", async () => {
        if (!confirm("Confirma que o contrato deste cliente NÃO existe no Conta Azul? Se existir, lançar de novo cria uma cobrança em dobro.")) return;
        liberar.disabled = true;
        try {
          await api("/api/contaazul", { action: "release", id });
          await desenhar();
        } catch (e) {
          toast(e.message, "error");
          liberar.disabled = false;
        }
      });
      return colocar(
        corpo,
        h("h3", {}, "Conta Azul"),
        h(
          "p",
          { class: "alert alert-warn" },
          `Um lançamento começou em ${formatDateTime(r.link.createdAt)}${r.link.createdBy ? ` (${r.link.createdBy})` : ""} e não terminou. Confira no Conta Azul se o contrato recorrente deste cliente foi criado. Se foi, não lance de novo.`,
        ),
        h("div", { class: "row" }, liberar),
      );
    }
    if (r.link)
      return colocar(
        corpo,
        h("h3", {}, "Conta Azul"),
        h("p", {}, h("span", { class: "badge badge-ok" }, "Lançado"), ` Mensalidade de ${formatarMoeda(r.link.amount)}, lançada em ${formatDateTime(r.link.createdAt)}${r.link.createdBy ? ` por ${r.link.createdBy}` : ""}.`),
        h("div", { class: "row" }, h("a", { class: "btn btn-sm", href: "#/m/contratos/contaazul" }, "Ver mensalidades")),
      );
    if (!r.connected)
      return colocar(corpo, h("h3", {}, "Conta Azul"), h("p", { class: "muted small" }, "Conecte o Conta Azul para lançar a mensalidade deste contrato."), h("div", { class: "row" }, h("a", { class: "btn btn-sm", href: "#/m/contratos/contaazul" }, "Conectar")));
    colocar(
      corpo,
      h("h3", {}, "Conta Azul"),
      h("p", { class: "muted small" }, "Cria no Conta Azul o cliente (se ainda não existir) e o contrato recorrente da mensalidade."),
      h("div", { class: "row" }, h("button", { class: "btn btn-primary btn-sm", type: "button", onclick: () => lancar(r.preview) }, icon("upload"), "Lançar no Conta Azul")),
    );
  }

  async function lancar(p) {
    const ok = await openDialog((close) => {
      const confirmar = h("button", { class: "btn btn-primary", type: "button", disabled: p.problemas.length > 0 }, "Lançar no Conta Azul");
      confirmar.addEventListener("click", async () => {
        confirmar.disabled = true;
        try {
          await api("/api/contaazul", { action: "launch", id });
          close(true);
        } catch (e) {
          toast(e.message, "error");
          confirmar.disabled = false;
        }
      });
      const linha = (t, v) => [h("dt", {}, t), h("dd", {}, v)];
      return h(
        "div",
        { class: "dialog" },
        h("div", { class: "dialog-head" }, h("h2", {}, "Conferir antes de lançar")),
        h(
          "div",
          { class: "dialog-body stack" },
          p.avisos?.length ? h("p", { class: "alert alert-warn" }, p.avisos.join(" ")) : null,
          p.problemas.length ? h("div", { class: "alert alert-error" }, h("strong", {}, "Antes de lançar, resolva:"), h("ul", {}, p.problemas.map((x) => h("li", {}, x)))) : null,
          h(
            "dl",
            { class: "kv" },
            linha("Cliente", `${p.cliente || "—"}${p.documento ? ` (${p.pessoaFisica ? "CPF" : "CNPJ"} ${p.documento})` : ""}`),
            linha("Mensalidade", formatarMoeda(p.valor)),
            linha("Vencimento", p.dia ? `Todo dia ${p.dia}; o primeiro em ${p.primeiro ? dataBr(p.primeiro) : "—"}` : "—"),
            linha("Vigência", p.inicio ? `${dataBr(p.inicio)} a ${dataBr(p.fim)}` : "—"),
            linha("Serviço", p.config?.serviceName || "—"),
            linha("Forma de pagamento", forma(p.config?.paymentType)),
            p.config?.accountName ? linha("Conta bancária", p.config.accountName) : null,
            p.config?.categoryName ? linha("Categoria", p.config.categoryName) : null,
          ),
          h("p", { class: "muted small" }, "O lançamento cria dados no seu Conta Azul. Para corrigir ou cancelar depois, use o próprio Conta Azul."),
        ),
        h("div", { class: "dialog-foot" }, h("button", { class: "btn", type: "button", onclick: () => close(false) }, "Cancelar"), confirmar),
      );
    });
    if (ok) {
      toast("Mensalidade lançada no Conta Azul.");
      await desenhar();
    }
  }

  desenhar();
  return bloco;
}
