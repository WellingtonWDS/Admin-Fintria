// Página inicial: painel (dashboard) com o resumo do dia e acesso rápido.
// Cada bloco só aparece para quem tem o módulo liberado e carrega sozinho: se um falhar,
// os outros continuam funcionando.
import { api } from "../api.js";
import { MODULE_ICONS, colocar, h, icon, toast } from "../dom.js";
import { formatarDataCurta, formatarDataLonga, hojeBrasil, somarDias } from "../shared/tarefas.js";
import { formatarDuracao, sugerirFechamento } from "../shared/tempo.js";
import { ativarAvisos, situacaoAvisos } from "./avisos.js";
import { atualizarResumo } from "./barra-tempo.js";
import { buscaBase } from "./base-conhecimento.js";
import { atualizarCronometro, cronometro } from "./cronometro.js";

const LIMITE = 6;

export function renderInicio({ user, page }) {
  const primeiro = user.name.split(/\s+/)[0];
  const hoje = hojeBrasil();
  const tem = (key) => user.modules.some((m) => m.key === key && m.available);
  const escreve = (key) => user.modules.some((m) => m.key === key && m.available && m.access === "write");

  const atalhos = [
    escreve("propostas") ? h("a", { class: "btn btn-primary", href: "#/m/propostas/nova" }, icon("plus"), "Nova proposta") : null,
    escreve("contratos") ? h("a", { class: "btn", href: "#/m/contratos/novo" }, icon("plus"), "Novo contrato") : null,
    escreve("empresas") ? h("a", { class: "btn", href: "#/m/empresas/nova" }, icon("plus"), "Nova empresa") : null,
  ].filter(Boolean);

  page.append(
    h(
      "div",
      { class: "page-head" },
      h("div", {}, h("h1", {}, `Olá, ${primeiro}`), h("p", {}, `${formatarDataLonga(hoje)}. Aqui está o resumo do seu dia.`)),
      atalhos.length ? h("div", { class: "row" }, atalhos) : null,
    ),
  );

  if (!user.modules.length) {
    page.append(
      h(
        "div",
        { class: "card" },
        h("div", { class: "empty" }, h("div", { class: "icon" }, icon("lock")), h("h2", {}, "Nenhum módulo liberado ainda"), h("p", {}, "Peça a um administrador para liberar os módulos que você vai usar.")),
      ),
    );
    return;
  }

  const kpis = h("div", { class: "dash-kpis" });
  const paineis = h("div", { class: "dash-grid" });
  page.append(kpis, paineis, buscaBase(), acessoRapido(user));

  if (tem("tarefas")) blocoTempo(kpis, paineis);
  if (tem("tarefas")) blocoTarefas(kpis, paineis);
  if (tem("agenda")) blocoAgenda(kpis, paineis, hoje);
  if (tem("propostas") || tem("contratos")) blocoVendas(kpis, paineis, tem("propostas"), tem("contratos"));
  if (escreve("contratos")) blocoContratos(kpis, paineis); // reajustes e parcelas trazem valores
  if (tem("tarefas")) blocoComunicacoes(kpis, paineis);
  if (tem("empresas")) blocoEmpresas(kpis);
  if (!kpis.children.length) kpis.remove();
  if (!paineis.children.length) paineis.remove();
}

// --------------------------------------------------------------------- peças comuns ---
function kpi(pai, { rotulo, iconName, href }) {
  const valor = h("strong", {}, "…");
  const detalhe = h("small", {});
  const el = h("a", { class: "dash-kpi card", href }, h("span", { class: "dash-kpi-icon" }, icon(iconName)), h("div", {}, h("span", {}, rotulo), valor, detalhe));
  pai.append(el);
  return {
    definir(v, texto = "", tom = "") {
      valor.textContent = String(v);
      detalhe.textContent = texto;
      el.classList.toggle("dash-kpi-danger", tom === "perigo");
      el.classList.toggle("dash-kpi-warn", tom === "alerta");
    },
    falhou() {
      valor.textContent = "—";
      detalhe.textContent = "Não foi possível carregar";
    },
  };
}

function painel(pai, { titulo, iconName, href, linkTexto = "Ver tudo" }) {
  const corpo = h("div", { class: "dash-body" }, h("p", { class: "muted small dash-msg" }, "Carregando…"));
  pai.append(
    h(
      "section",
      { class: "card dash-panel" },
      h("div", { class: "dash-panel-head" }, h("h2", {}, icon(iconName), titulo), h("a", { class: "dash-link", href }, linkTexto, icon("seta"))),
      corpo,
    ),
  );
  return {
    lista(itens, vazio) {
      corpo.replaceChildren(itens.length ? h("ul", { class: "dash-list" }, itens) : h("p", { class: "muted small dash-msg" }, vazio));
    },
    erro(e) {
      corpo.replaceChildren(h("p", { class: "muted small dash-msg" }, `Não foi possível carregar: ${e.message}`));
    },
  };
}

function linha({ href, titulo, sub, badge }) {
  return h("li", {}, h("a", { href }, h("div", { class: "dash-item" }, h("strong", {}, titulo), sub ? h("span", {}, sub) : null), badge || null));
}

const mais = (total, mostrados, texto) => (total > mostrados ? h("li", { class: "dash-more" }, `e mais ${total - mostrados} ${texto}`) : null);

// ------------------------------------------------------------------------- blocos ---
const pct = (seg, meta) => (meta ? Math.min(100, Math.round((seg / meta) * 100)) : 0);
function barra(seg, meta) {
  return h("span", { class: "dash-bar" }, h("span", { style: `width:${pct(seg, meta)}%` }));
}

// Meu tempo (hoje e semana, comparados com a jornada de referência) e, para gestores,
// a equipe agora: quem está com cronômetro e quanto já registrou hoje.
async function blocoTempo(kpis, paineis) {
  const k = kpi(kpis, { rotulo: "Meu tempo hoje", iconName: "clock", href: "#/m/tarefas/tempo" });
  const p = painel(paineis, { titulo: "Meu tempo", iconName: "clock", href: "#/m/tarefas/tempo", linkTexto: "Ver registros" });
  const d = await atualizarResumo();
  if (!d) {
    k.falhou();
    return p.erro(new Error("tente recarregar a página"));
  }
  const eu = d.people.find((x) => x.me);
  const metaDia = eu.dailyHours ? eu.dailyHours * 3600 : 0;
  const metaSemana = metaDia * d.workdaysSoFar;
  k.definir(formatarDuracao(eu.today), metaDia ? `${pct(eu.today, metaDia)}% da jornada de ${formatarDuracao(metaDia)}` : "Registrado hoje");
  const linhaMeta = (rotulo, seg, meta) =>
    h(
      "li",
      { class: "dash-meter" },
      h("div", { class: "row between" }, h("strong", {}, rotulo), h("span", { class: "num" }, meta ? `${formatarDuracao(seg)} de ${formatarDuracao(meta)}` : formatarDuracao(seg))),
      meta ? barra(seg, meta) : null,
    );
  p.lista(
    [
      linhaMeta("Hoje", eu.today, metaDia),
      linhaMeta(d.workdaysSoFar < 5 ? "Semana até hoje" : "Semana", eu.week, metaSemana),
      h(
        "li",
        { class: "dash-more" },
        eu.running
          ? `Cronômetro ${eu.running.paused ? "pausado" : "ligado"} em ${eu.running.companyName}.`
          : metaDia
            ? `Jornada de referência: ${formatarDuracao(metaDia)} por dia útil (carga mensal ÷ 25). Use o botão Iniciar no topo ou a tecla T.`
            : "Use o botão Iniciar no topo da tela ou a tecla T para ligar o cronômetro.",
      ),
      h("li", { class: "dash-cta" }, h("div", {}, h("a", { class: "dash-link", href: "#/m/tarefas/fechar" }, "Fechar o dia de hoje", icon("seta")))),
      conviteAvisos(),
    ],
    "",
  );
  avisoDiaAnterior(kpis, d.today);
  if (!d.canManage) return;
  const outros = d.people.filter((x) => !x.me);
  const q = painel(paineis, { titulo: "Equipe agora", iconName: "users", href: "#/m/tarefas/tempo", linkTexto: "Relatório de tempo" });
  q.lista(
    outros.map((x) => {
      const meta = x.dailyHours ? x.dailyHours * 3600 : 0;
      return h(
        "li",
        { class: "dash-meter" },
        h(
          "div",
          { class: "row between nowrap" },
          h(
            "div",
            { class: "dash-item" },
            h("strong", {}, x.name),
            h("span", {}, x.running ? `${x.running.paused ? "Pausado" : "Trabalhando"} em ${x.running.companyName}` : "Sem cronômetro ligado"),
          ),
          h("span", { class: "num small" }, meta ? `${formatarDuracao(x.today)} / ${formatarDuracao(meta)}` : formatarDuracao(x.today)),
        ),
        meta ? barra(x.today, meta) : null,
      );
    }),
    "Ninguém mais da equipe registra horas.",
  );
}

async function blocoTarefas(kpis, paineis) {
  const kHoje = kpi(kpis, { rotulo: "Tarefas para hoje", iconName: "check", href: "#/m/tarefas" });
  const kAtraso = kpi(kpis, { rotulo: "Tarefas atrasadas", iconName: "alerta", href: "#/m/tarefas" });
  const p = painel(paineis, { titulo: "Minhas tarefas", iconName: "check", href: "#/m/tarefas", linkTexto: "Abrir tarefas" });
  try {
    const d = await api("/api/tasks?view=day&user=mine");
    const atrasadas = d.items.filter((i) => i.situacao === "atrasada");
    const doDia = d.items.filter((i) => i.data === d.date && i.situacao !== "feita" && i.situacao !== "atrasada");
    const feitas = d.items.filter((i) => i.situacao === "feita").length;
    kHoje.definir(doDia.length, feitas ? `${feitas} concluída${feitas > 1 ? "s" : ""} hoje` : "Nenhuma concluída ainda");
    kAtraso.definir(atrasadas.length, atrasadas.length ? "Precisam de atenção" : "Tudo em dia", atrasadas.length ? "perigo" : "");
    if (!d.companies.length) return p.lista([], "Você ainda não está na equipe de nenhuma empresa.");
    const pendentes = [...atrasadas, ...doDia];
    const ver = pendentes.slice(0, LIMITE);
    p.lista(
      [
        ...ver.map((i) =>
          linha({
            href: `#/m/tarefas/empresa/${i.empresaId}`,
            titulo: i.nome,
            sub: i.empresa,
            badge:
              i.situacao === "atrasada"
                ? h("span", { class: "badge badge-danger" }, `Atrasada · ${formatarDataCurta(i.data).slice(0, 5)}`)
                : i.prioridade === "alta"
                  ? h("span", { class: "badge badge-warn" }, "Alta")
                  : h("span", { class: "badge" }, "Hoje"),
          }),
        ),
        mais(pendentes.length, ver.length, "tarefas pendentes"),
      ].filter(Boolean),
      "Nenhuma tarefa pendente para hoje.",
    );
  } catch (e) {
    kHoje.falhou();
    kAtraso.falhou();
    p.erro(e);
  }
}

async function blocoAgenda(kpis, paineis, hoje) {
  const k = kpi(kpis, { rotulo: "Compromissos hoje", iconName: "calendar", href: "#/m/agenda" });
  const p = painel(paineis, { titulo: "Próximos compromissos", iconName: "calendar", href: "#/m/agenda", linkTexto: "Abrir agenda" });
  try {
    const d = await api(`/api/agenda?view=range&from=${hoje}&to=${somarDias(hoje, 6)}`);
    const meus = d.events
      .filter((ev) => ev.ownerId === d.me || ev.participants.includes(d.me))
      .filter((ev) => (ev.end || ev.start).slice(0, 10) >= hoje)
      .sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
    const deHoje = meus.filter((ev) => ev.start.slice(0, 10) <= hoje);
    k.definir(deHoje.length, meus.length > deHoje.length ? `${meus.length - deHoje.length} nos próximos 7 dias` : "Próximos 7 dias livres");
    const quando = (ev) => {
      const dia = ev.start.slice(0, 10);
      const rotulo = dia <= hoje ? "Hoje" : dia === somarDias(hoje, 1) ? "Amanhã" : formatarDataLonga(dia).split(",")[0];
      return ev.allDay ? `${rotulo} · dia inteiro` : `${rotulo} · ${ev.start.slice(11, 16)}`;
    };
    const ver = meus.slice(0, LIMITE);
    p.lista(
      [
        ...ver.map((ev) =>
          linha({
            href: "#/m/agenda",
            titulo: ev.title,
            sub: [quando(ev), ev.company].filter(Boolean).join(" · "),
            badge: ev.start.slice(0, 10) <= hoje ? h("span", { class: "badge badge-brand" }, "Hoje") : null,
          }),
        ),
        mais(meus.length, ver.length, "compromissos na semana"),
      ].filter(Boolean),
      "Nenhum compromisso nos próximos 7 dias.",
    );
  } catch (e) {
    k.falhou();
    p.erro(e);
  }
}

async function blocoVendas(kpis, paineis, propostas, contratos) {
  const kP = propostas ? kpi(kpis, { rotulo: "Propostas aguardando", iconName: "file", href: "#/m/propostas" }) : null;
  const kC = contratos ? kpi(kpis, { rotulo: "Contratos para assinar", iconName: "signature", href: "#/m/contratos" }) : null;
  const p = painel(paineis, { titulo: "Propostas e contratos em andamento", iconName: "file", href: propostas ? "#/m/propostas" : "#/m/contratos", linkTexto: "Abrir" });
  const [rp, rc] = await Promise.allSettled([propostas ? api("/api/proposals?status=enviada") : null, contratos ? api("/api/contracts?status=enviado") : null]);
  const itens = [];
  if (kP) {
    if (rp.status === "fulfilled") {
      const lista = rp.value.items;
      const vistas = lista.filter((x) => x.viewedAt && !x.expired).length;
      const vencidas = lista.filter((x) => x.expired).length;
      kP.definir(lista.length, vencidas ? `${vencidas} vencida${vencidas > 1 ? "s" : ""}` : vistas ? `${vistas} já vista${vistas > 1 ? "s" : ""} pelo cliente` : "Enviadas ao cliente", vencidas ? "alerta" : "");
      for (const x of lista)
        itens.push({
          quando: x.sentAt || "",
          el: linha({
            href: `#/m/propostas/${x.id}`,
            titulo: x.client?.tradeName || x.client?.legalName || "—",
            sub: `Proposta nº ${x.number} · válida até ${formatarDataCurta(String(x.validUntil || "").slice(0, 10))}`,
            badge: x.expired ? h("span", { class: "badge badge-warn" }, "Vencida") : x.viewedAt ? h("span", { class: "badge badge-brand" }, "Vista") : h("span", { class: "badge" }, "Enviada"),
          }),
        });
    } else kP.falhou();
  }
  if (kC) {
    if (rc.status === "fulfilled") {
      const lista = rc.value.items;
      kC.definir(lista.length, lista.length ? "Aguardando o aceite do cliente" : "Nenhum pendente");
      for (const x of lista)
        itens.push({
          quando: x.sentAt || "",
          el: linha({
            href: `#/m/contratos/${x.id}`,
            titulo: x.client?.tradeName || x.client?.legalName || "—",
            sub: `Contrato nº ${x.number}`,
            badge: x.viewedAt ? h("span", { class: "badge badge-brand" }, "Visto") : h("span", { class: "badge" }, "Enviado"),
          }),
        });
    } else kC.falhou();
  }
  const erro = [rp, rc].find((r) => r.status === "rejected");
  if (erro && !itens.length) return p.erro(erro.reason);
  itens.sort((a, b) => (a.quando > b.quando ? -1 : a.quando < b.quando ? 1 : 0));
  const ver = itens.slice(0, LIMITE);
  p.lista([...ver.map((x) => x.el), mais(itens.length, ver.length, "em andamento")].filter(Boolean), "Nada aguardando o cliente no momento.");
}

// Reajustes anuais a fazer (próximos 30 dias e atrasados) e projetos que terminam em 30 dias.
async function blocoContratos(kpis, paineis) {
  const k = kpi(kpis, { rotulo: "Reajustes a fazer", iconName: "signature", href: "#/m/contratos/reajustes" });
  let d;
  try {
    d = await api("/api/contracts?due=30");
  } catch {
    return k.falhou();
  }
  const atrasados = d.adjustments.filter((x) => x.overdue).length;
  k.definir(
    d.adjustments.length,
    atrasados ? `${atrasados} com a data-base vencida` : d.projects.length ? `${d.projects.length} projeto${d.projects.length > 1 ? "s" : ""} terminando` : "Próximos 30 dias",
    atrasados ? "alerta" : "",
  );
  const etapas = d.stages || [];
  if (!d.adjustments.length && !d.projects.length && !etapas.length) return;
  const p = painel(paineis, { titulo: "Reajustes, etapas e fim de projetos", iconName: "signature", href: "#/m/contratos/reajustes", linkTexto: "Abrir" });
  const itens = [
    ...d.adjustments.map((x) => ({
      quando: x.dueOn,
      el: linha({
        href: "#/m/contratos/reajustes",
        titulo: x.tradeName || x.client || x.company || "—",
        sub: `Reajuste do contrato nº ${x.number} · data-base ${formatarDataCurta(x.dueOn)}`,
        badge: x.overdue ? h("span", { class: "badge badge-warn" }, "Atrasado") : h("span", { class: "badge" }, "Reajuste"),
      }),
    })),
    ...d.projects.map((x) => ({
      quando: x.endsOn,
      el: linha({
        href: `#/m/contratos/${x.contractId}`,
        titulo: x.tradeName || x.client || x.company || "—",
        sub: `Projeto (contrato nº ${x.number}) termina em ${formatarDataCurta(x.endsOn)}`,
        badge: h("span", { class: "badge badge-brand" }, "Projeto"),
      }),
    })),
    ...etapas.map((x) => ({
      quando: "",
      el: linha({
        href: `#/m/contratos/${x.contractId}`,
        titulo: x.tradeName || x.client || x.company || "—",
        sub: `Contrato nº ${x.number}: ${x.index}ª parcela aguarda a Etapa ${x.stage ?? "?"}`,
        badge: h("span", { class: "badge" }, "Etapa"),
      }),
    })),
  ].sort((a, b) => (a.quando < b.quando ? -1 : a.quando > b.quando ? 1 : 0));
  const ver = itens.slice(0, LIMITE);
  p.lista([...ver.map((x) => x.el), mais(itens.length, ver.length, "itens")].filter(Boolean), "");
}

async function blocoComunicacoes(kpis, paineis) {
  const k = kpi(kpis, { rotulo: "E-mails a tratar", iconName: "mail", href: "#/m/tarefas/comunicacoes" });
  const p = painel(paineis, { titulo: "E-mails dos clientes", iconName: "mail", href: "#/m/tarefas/comunicacoes", linkTexto: "Abrir caixa" });
  try {
    const d = await api("/api/comms?status=pendente");
    k.definir(d.pending, d.pending ? "Recebidos e ainda não tratados" : "Caixa em dia", d.pending ? "alerta" : "");
    const ver = d.items.slice(0, 4);
    p.lista(
      [
        ...ver.map((c) =>
          linha({
            href: c.companyId ? `#/m/tarefas/empresa/${c.companyId}/comunicacoes` : "#/m/tarefas/comunicacoes",
            titulo: c.subject || "(sem assunto)",
            sub: [c.fromName || c.from, c.company].filter(Boolean).join(" · "),
            badge: c.companyId ? null : h("span", { class: "badge badge-warn" }, "Sem empresa"),
          }),
        ),
        mais(d.items.length, ver.length, "e-mails pendentes"),
      ].filter(Boolean),
      "Nenhum e-mail pendente.",
    );
  } catch (e) {
    k.falhou();
    p.erro(e);
  }
}

async function blocoEmpresas(kpis) {
  const k = kpi(kpis, { rotulo: "Empresas ativas", iconName: "building", href: "#/m/empresas" });
  try {
    const d = await api("/api/companies");
    const vivas = d.companies.filter((c) => !c.deletedAt);
    const ativas = vivas.filter((c) => c.status === "ativa").length;
    const impl = vivas.filter((c) => c.status === "implantacao").length;
    k.definir(ativas, impl ? `${impl} em implantação` : `${vivas.length} cadastradas`);
  } catch {
    k.falhou();
  }
}

// Convite para ativar os lembretes neste aparelho, enquanto a pessoa não decidiu.
const CHAVE_CONVITE = "fintria.convite-avisos";
function conviteAvisos() {
  try {
    if (localStorage.getItem(CHAVE_CONVITE)) return null;
  } catch {}
  const li = h("li", { class: "dash-invite", hidden: true });
  const fechar = () => {
    li.remove();
    try {
      localStorage.setItem(CHAVE_CONVITE, "1");
    } catch {}
  };
  situacaoAvisos().then(async (s) => {
    if (s !== "inativo" || Notification.permission !== "default") return;
    li.hidden = false;
    const ativar = h("button", { class: "btn btn-sm btn-primary", type: "button" }, icon("clock"), "Ativar lembretes");
    ativar.addEventListener("click", async () => {
      ativar.disabled = true;
      try {
        const { publicKey } = await api("/api/account?view=reminders");
        await ativarAvisos(publicKey);
        toast("Lembretes ativados neste aparelho. Ajuste os horários em Minha conta.");
        fechar();
      } catch (e) {
        toast(e.message, "error");
        ativar.disabled = false;
      }
    });
    colocar(
      li,
      h("div", {}, h("strong", {}, "Receba lembretes neste aparelho"), h("span", { class: "muted small" }, "Quando o cronômetro ficar desligado no expediente, ligado por muito tempo ou na hora de fechar o dia.")),
      h("div", { class: "row nowrap" }, ativar, h("button", { class: "btn btn-sm btn-ghost", type: "button", onclick: fechar }, "Agora não")),
    );
  });
  return li;
}

// Pela manhã: se o último dia útil ficou com tempo faltando ou com sugestões para lançar,
// mostra um aviso com o atalho para fechá-lo.
async function avisoDiaAnterior(kpis, hoje) {
  if (!(cronometro() || (await atualizarCronometro()))?.canEdit) return;
  const sem = new Date(`${hoje}T12:00:00Z`).getUTCDay();
  const dia = somarDias(hoje, sem === 1 ? -3 : sem === 0 ? -2 : -1);
  let d;
  try {
    d = await api(`/api/time?view=day&date=${dia}`);
  } catch {
    return;
  }
  const { registrado, sugestoes } = sugerirFechamento(d);
  const jornada = d.dailyHours ? Math.round(d.dailyHours * 60) : 0;
  const prontas = sugestoes.filter((s) => s.tipo !== "lacuna").length;
  const falta = jornada && registrado < jornada * 0.9;
  if (!prontas && !falta) return;
  const ontem = dia === somarDias(hoje, -1);
  const nome = ontem ? "ontem" : formatarDataLonga(dia).split(",")[0].toLowerCase();
  const fmt = (m) => formatarDuracao(m * 60);
  kpis.before(
    h(
      "div",
      { class: "alert alert-warn dash-alert" },
      icon("clock"),
      h(
        "span",
        {},
        `${ontem ? "Ontem" : `Na ${nome}`} você registrou ${fmt(registrado)}${jornada ? ` de ${fmt(jornada)}` : ""}`,
        prontas ? ` e há ${prontas} sugest${prontas > 1 ? "ões" : "ão"} pronta${prontas > 1 ? "s" : ""} para lançar.` : ".",
      ),
      h("a", { class: "btn btn-sm", href: `#/m/tarefas/fechar/${dia}` }, `Fechar o dia de ${nome}`),
    ),
  );
}

// ----------------------------------------------------------------------- atalhos ---
function acessoRapido(user) {
  const itens = user.modules.map((m) =>
    h(
      "a",
      { class: `card dash-tile${m.available ? "" : " off"}`, href: `#/m/${m.key}`, title: m.description },
      h("span", { class: "icon" }, icon(MODULE_ICONS[m.key] || "box")),
      h("div", {}, h("strong", {}, m.name), h("span", {}, !m.available ? "Em breve" : m.access === "write" ? "Edição" : "Somente leitura")),
    ),
  );
  if (user.isAdmin)
    itens.push(h("a", { class: "card dash-tile", href: "#/usuarios" }, h("span", { class: "icon" }, icon("users")), h("div", {}, h("strong", {}, "Usuários"), h("span", {}, "Administração"))));
  return h("section", { class: "stack-sm" }, h("h2", { class: "dash-title" }, "Acesso rápido"), h("div", { class: "dash-tiles" }, itens));
}
