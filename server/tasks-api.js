// /api/tasks — módulo Tarefas. O banco guarda rotinas, registros e checklist; as datas de
// cada rotina são calculadas aqui com o mesmo motor da interface (shared/tarefas.js).
// GET  ?view=day&date=AAAA-MM-DD[&company=<id>][&user=mine|all|none|<id>]  lista do dia + atrasadas
//      ?view=calendar&month=AAAA-MM[&company=<id>][&user=...]           ocorrências do mês
//      ?view=summary[&date=]                                             painel: contagens e tempo por empresa
//      ?view=routines&company=<id>                                       rotinas para edição (+ catálogo de serviços)
//      ?view=config[&year=AAAA]                                          configuração, feriados e catálogo de serviços
//      ?view=report&from=&to=[&company=<id>][&user=all|none|<id>]          relatórios (prazos, reaberturas, checklists)
//      ?view=onboarding&company=<id>                                     implantação da empresa (Fase 13)
//      ?view=onboardings                                                 implantações pendentes (aviso em Hoje)
//      ?view=docContext&company=<id>                                     contato e caixa da empresa (pedido de documento)
//      ?view=clientReports&month=AAAA-MM                                 relatórios ao cliente do mês (Fase 16)
//      ?view=clientReport&company=<id>&month=AAAA-MM                     relatório da empresa + números atualizados
//      ?view=handoff&company=<id>                                        ficha de handoff (Fase 19)
// POST {action:"task", company, routine, key, op, value} | {action:"completeMany", items} |
//      {action:"saveRoutines", company, revision, doc} | {action:"addTask", company, task} |
//      {action:"saveConfig", revision, doc} | {action:"checklistSave", company, id?, item} |
//      {action:"checklistToggle", company, id, done} | {action:"checklistDelete", company, id} |
//      {action:"checklistApply", company} |
//      {action:"onboardingPrepare", company} | {action:"onboardingFinish", id, routines, checklist, leaving} |
//      {action:"docRequest", company, routine, key, item, message, recipient} | {action:"docClose", id, received} |
//      {action:"reportSave"|"reportSend", company, month, revision, highlights, recipient} |
//      {action:"handoffSave", company, revision, doc, submit} | {action:"handoffWelcome", company}
import { createDb } from "./db.js";
import { listarReaberturas, relatorioChecklists, relatorioTarefas } from "../assets/js/shared/relatorios.js";
import { HttpError, allow, errorResponse, json, readWrite } from "./http.js";
import { enderecoRecebimento, mensagemN8n, webhookConfigurado } from "./n8n.js";
import { novoToken, origemDe } from "./proposals-api.js";
import { marcarPedidos, proximoLembrete, resumoMensal } from "../assets/js/shared/relatorio-cliente.js";
import { emailValido, texto } from "../assets/js/shared/propostas.js";
import { listaDocumentos, validarHandoff } from "../assets/js/shared/handoff.js";
import { requestSession } from "./session.js";
import {
  criarCalendario,
  diasEntre,
  feriadosDoAno,
  hojeBrasil,
  isoValida,
  montarTarefas,
  novoIdTarefa,
  ocorrencias,
  somarDias,
  validarConfig,
  validarItemChecklist,
  validarRotinas,
} from "../assets/js/shared/tarefas.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROTINA = /^[a-z0-9-]{1,40}$/;
export const TASKS_BODY_LIMIT = 1100000;

const uuid = (v, rotulo = "Empresa") => {
  if (typeof v !== "string" || !UUID.test(v)) throw new HttpError(`${rotulo} inválida.`, 400);
  return v.toLowerCase();
};
const data = (v, rotulo = "Data") => {
  if (!isoValida(v)) throw new HttpError(`${rotulo} inválida.`, 400);
  return v;
};
const MES = /^\d{4}-(0[1-9]|1[0-2])$/;
const mesDe = (v, hoje) => {
  if (typeof v !== "string" || !MES.test(v) || v > hoje.slice(0, 7)) throw new HttpError("Mês inválido.", 400);
  return v;
};
const fimDoMes = (mes) => somarDias(`${somarDias(`${mes}-01`, 40).slice(0, 7)}-01`, -1);
const revisao = (v, nula = false) => {
  if (nula && (v === null || v === undefined || v === 0)) return null;
  if (!Number.isSafeInteger(v) || v < 1) throw new HttpError("Revisão inválida.", 400);
  return v;
};
function validar(fn, v) {
  try {
    return fn(v);
  } catch (e) {
    throw new HttpError(e.message || "Dados inválidos.", 400);
  }
}

function registrosMap(records) {
  return new Map(
    records.map((x) => [`${x.c}|${x.r}|${x.k}`, { movedTo: x.m, doneAt: x.d, doneByName: x.b, checks: x.x, reopenCount: x.n }]),
  );
}

function filtrarPorPessoa(itens, user, me) {
  if (!user || user === "mine") return itens.filter((i) => i.responsavel === me);
  if (user === "all") return itens;
  if (user === "none") return itens.filter((i) => !i.responsavel);
  return itens.filter((i) => i.responsavel === user);
}

function pessoa(v) {
  if (!v || v === "mine" || v === "all" || v === "none") return v || "mine";
  return uuid(v, "Pessoa");
}

// E-mail de pedido de documento (lembrete 0 = o pedido) ao cliente; usado também pelo n8n-api.
export function mensagemDocumento(env, p, lembrete) {
  return {
    type: "cliente.documento",
    recipient: { name: p.company, email: p.recipient },
    data: {
      company: p.company,
      item: p.item,
      message: p.message,
      task: p.task,
      reminder: lembrete,
      requestedAt: p.requestedAt,
      inbox: enderecoRecebimento(env, p.inboxKey),
      from: p.fromName,
    },
    link: null,
  };
}

// E-mail de boas-vindas ao cliente (ficha de handoff enviada): documentos pedidos, check-in D+7 e
// resposta para a caixa da empresa (docs+chave@…).
export function mensagemBoasVindas(env, g) {
  const d = g.handoff.doc;
  return {
    type: "cliente.boasvindas",
    recipient: { name: d.decisorNome || g.company.name, email: d.decisorEmail },
    data: {
      company: g.company.name,
      documents: listaDocumentos(d.docsBoasVindas),
      checkin: g.handoff.checkin?.startsAt || null,
      inbox: enderecoRecebimento(env, g.company.inboxKey),
      from: g.team.find((p) => p.id === d.vendedorId)?.name || null,
    },
    link: null,
  };
}

export function createTasksHandler({ env, fetchImpl = fetch, now = Date.now }) {
  return async (request) => {
    try {
      allow(request, ["GET", "POST"]);
      const body = request.method === "POST" ? await readWrite(request, TASKS_BODY_LIMIT, { bearer: true }) : null;
      const session = await requestSession(request, env, now());
      if (!session) throw new HttpError("Sessão expirada. Entre novamente.", 401);
      const rpc = createDb(env, { fetchImpl, now }).actor(session);
      const hoje = hojeBrasil(new Date(now()));

      // Carrega o necessário para calcular as tarefas entre "de" e "ate".
      async function carregar(company, de, ate, checklist = true) {
        const cfg = await rpc("tasks_config_get");
        const atraso = cfg.doc.diasAtraso ?? 60;
        const inicio = [de, somarDias(hoje, -atraso)].sort()[0];
        const [d, pedidos] = await Promise.all([
          rpc("tasks_load", { p_company: company, p_from: inicio, p_to: ate, p_checklist: checklist }),
          rpc("doc_requests_list", { p_company: company, p_from: inicio }),
        ]);
        const cal = criarCalendario(d.config);
        const rotinasPorEmpresa = new Map(d.companies.map((c) => [c.id, c.routines]));
        // Item do checklist herda o procedimento do item do checklist padrão de onde veio.
        const procs = new Map((d.config?.checklist || []).filter((c) => c.procedimento).map((c) => [c.id, c.procedimento]));
        if (Array.isArray(d.checklist)) d.checklist = d.checklist.map((i) => (procs.has(i.templateId) ? { ...i, procedimento: procs.get(i.templateId) } : i));
        return { ...d, pedidos, cal, rotinasPorEmpresa, registros: registrosMap(d.records) };
      }
      // Ocorrências do intervalo, já ligadas aos pedidos de documento.
      const tarefas = (d, de, ate, comAtrasadas = false) =>
        marcarPedidos(montarTarefas({ empresas: d.companies, rotinasPorEmpresa: d.rotinasPorEmpresa, registros: d.registros, cal: d.cal, de, ate, hoje, config: d.config, comAtrasadas }), d.pedidos);

      // Números do mês para o relatório ao cliente (sempre calculados aqui, nunca vindos da tela).
      async function resumoDoMes(company, mes) {
        const d = await carregar(company, `${mes}-01`, fimDoMes(mes), false);
        return resumoMensal(tarefas(d, `${mes}-01`, fimDoMes(mes)), d.pedidos, mes);
      }
      const contexto = (d) => ({
        today: hoje,
        me: d.me,
        canEdit: d.canEdit,
        canManage: d.canManage,
        seesAll: d.seesAll,
        seesAllSectors: d.seesAllSectors,
        mySector: d.mySector,
        sectors: d.sectors,
        team: d.team,
        companies: d.companies.map((c) => ({ id: c.id, name: c.name, status: c.status, members: c.members })),
      });

      // Confere que cada (empresa, rotina, data) é uma ocorrência real.
      async function conferirOcorrencias(lista) {
        const porEmpresa = new Map();
        for (const x of lista) {
          if (!porEmpresa.has(x.company)) porEmpresa.set(x.company, []);
          porEmpresa.get(x.company).push(x);
        }
        for (const [company, itens] of porEmpresa) {
          const chaves = itens.map((i) => i.key).sort();
          const d = await rpc("tasks_load", { p_company: company, p_from: chaves[0], p_to: chaves.at(-1), p_checklist: false });
          const cal = criarCalendario(d.config);
          const rotinas = new Map((d.companies[0]?.routines || []).map((r) => [r.id, r]));
          for (const i of itens) {
            const r = rotinas.get(i.routine);
            if (!r) throw new HttpError("Tarefa não encontrada. Recarregue a página.", 404);
            const existe = ocorrencias({ ...r, repeticao: r.repeticao }, somarDias(i.key, -15), somarDias(i.key, 15), cal).some((o) => o.chave === i.key);
            if (!existe) throw new HttpError("Esta data não corresponde à tarefa. Recarregue a página.", 400);
          }
        }
      }

      if (request.method === "GET") {
        const p = new URL(request.url).searchParams;
        const view = p.get("view") || "day";
        const company = p.get("company") ? uuid(p.get("company")) : null;

        if (view === "onboarding") {
          if (!company) throw new HttpError("Empresa inválida.", 400);
          return json(await rpc("onboarding_get", { p_company: company }));
        }
        if (view === "onboardings") return json({ items: await rpc("onboarding_list") });
        if (view === "handoff") {
          if (!company) throw new HttpError("Empresa inválida.", 400);
          const g = await rpc("handoff_get", { p_company: company });
          return json({ ...g, inbox: enderecoRecebimento(env, g.company.inboxKey), emailReady: webhookConfigurado(env) });
        }
        if (view === "docContext") {
          if (!company) throw new HttpError("Empresa inválida.", 400);
          const c = await rpc("doc_request_context", { p_company: company });
          return json({ ...c, inbox: enderecoRecebimento(env, c.inboxKey), emailReady: webhookConfigurado(env) });
        }
        if (view === "clientReports") {
          const mes = mesDe(p.get("month") || hoje.slice(0, 7), hoje);
          return json({ today: hoje, month: mes, companies: await rpc("client_reports_month", { p_month: `${mes}-01` }) });
        }
        if (view === "clientReport") {
          if (!company) throw new HttpError("Empresa inválida.", 400);
          const mes = mesDe(p.get("month"), hoje);
          const [r, summary] = await Promise.all([rpc("client_report_get", { p_company: company, p_month: `${mes}-01` }), resumoDoMes(company, mes)]);
          return json({ ...r, month: mes, summary, link: r.report?.token ? `${origemDe(env, request)}/cliente.html#relatorio/${r.report.token}` : null });
        }

        if (view === "day") {
          const dia = p.get("date") ? data(p.get("date")) : hoje;
          // to: até qual dia (lista do mês, no máximo 31 dias); sem to, só o dia.
          const ate = p.get("to") ? data(p.get("to")) : dia;
          if (ate < dia || ate > somarDias(dia, 30)) throw new HttpError("Período inválido.", 400);
          const d = await carregar(company, dia, ate);
          const todas = tarefas(d, dia, ate, true);
          const user = pessoa(p.get("user"));
          let checklist = d.checklist;
          if (!company) checklist = checklist.filter((c) => !c.feitoEm && c.prazo && c.prazo <= ate && (user === "all" || c.responsavel === (user === "mine" ? d.me : user)));
          return json({
            ...contexto(d),
            date: dia,
            to: ate,
            holiday: d.cal.feriado(dia),
            businessDay: d.cal.util(dia),
            items: filtrarPorPessoa(todas, user, d.me),
            checklist,
          });
        }
        if (view === "calendar") {
          const mes = p.get("month") || hoje.slice(0, 7);
          if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) throw new HttpError("Mês inválido.", 400);
          const primeiro = `${mes}-01`;
          const de = somarDias(primeiro, -((new Date(`${primeiro}T00:00:00Z`).getUTCDay() + 6) % 7));
          const ate = somarDias(de, 41);
          const d = await carregar(company, de, ate, false);
          const itens = tarefas(d, de, ate);
          const feriados = {};
          for (let x = de; x <= ate; x = somarDias(x, 1)) if (d.cal.feriado(x)) feriados[x] = d.cal.feriado(x);
          return json({ ...contexto(d), month: mes, from: de, to: ate, holidays: feriados, items: filtrarPorPessoa(itens, pessoa(p.get("user")), d.me) });
        }
        if (view === "summary") {
          const dia = p.get("date") ? data(p.get("date")) : hoje;
          const [d, tempo] = await Promise.all([carregar(null, dia, dia), rpc("time_company_stats")]);
          const itens = montarTarefas({ empresas: d.companies, rotinasPorEmpresa: d.rotinasPorEmpresa, registros: d.registros, cal: d.cal, de: dia, ate: dia, hoje, config: d.config, comAtrasadas: true });
          const resumo = d.companies.map((c) => {
            const meus = itens.filter((i) => i.empresaId === c.id);
            const ck = d.checklist.filter((i) => i.companyId === c.id);
            return {
              id: c.id,
              name: c.name,
              status: c.status,
              priority: c.priority,
              members: c.members,
              routines: c.routines.filter((r) => r.ativa).length,
              today: meus.filter((i) => i.data === dia && i.situacao !== "feita").length,
              doneToday: meus.filter((i) => i.data === dia && i.situacao === "feita").length,
              overdue: meus.filter((i) => i.situacao === "atrasada").length,
              checklistOpen: ck.filter((i) => !i.feitoEm).length,
              checklistLate: ck.filter((i) => !i.feitoEm && i.prazo && i.prazo < hoje).length,
              checklistTotal: ck.length,
              timeToday: tempo[c.id]?.today || 0,
              timeMonth: tempo[c.id]?.month || 0,
              timeAvgMonth: Math.round((tempo[c.id]?.s90 || 0) / 3),
              working: tempo[c.id]?.active || [],
            };
          });
          return json({ ...contexto(d), date: dia, companies: resumo });
        }
        if (view === "routines") {
          if (!company) throw new HttpError("Informe a empresa.", 400);
          const [d, services] = await Promise.all([rpc("tasks_load", { p_company: company, p_from: hoje, p_to: hoje, p_checklist: false }), rpc("pricing_services")]);
          const c = d.companies[0];
          return json({
            ...contexto(d),
            company: { id: c.id, name: c.name, members: c.members },
            doc: { versao: 1, rotinas: c.routines },
            revision: c.routinesRevision || 0,
            templates: d.config.modelos || [],
            services,
            config: { carnaval: d.config.carnaval, corpusChristi: d.config.corpusChristi, quartaCinzas: d.config.quartaCinzas, feriados: d.config.feriados },
          });
        }
        if (view === "report") {
          const de = data(p.get("from"), "Data inicial");
          const ate = data(p.get("to"), "Data final");
          if (ate < de) throw new HttpError("A data final é anterior à inicial.", 400);
          // Até ~13 meses: cabe o atalho "Próximo ano" (início do mês atual + 365 dias).
          if (diasEntre(de, ate) > 400) throw new HttpError("Escolha um período de até um ano.", 400);
          const [d, reab] = await Promise.all([carregar(company, de, ate), rpc("tasks_reopens", { p_from: de, p_to: ate })]);
          const escolhido = p.get("user") && p.get("user") !== "all" ? pessoa(p.get("user")) : "all";
          const user = escolhido === "mine" ? d.me : escolhido;
          const pessoas = new Map([...d.team.map((t) => [t.id, t.name]), ...d.companies.flatMap((c) => c.members.map((m) => [m.userId, m.name]))]);
          const itens = filtrarPorPessoa(tarefas(d, de, ate), user, d.me);
          const ids = new Set(d.companies.map((c) => c.id));
          let reaberturas = reab.filter((r) => ids.has(r.c));
          if (user !== "all") {
            const resp = new Map(d.companies.flatMap((c) => c.routines.map((r) => [`${c.id}|${r.id}`, r.responsavel || c.members.find((m) => m.lead)?.userId || null])));
            reaberturas = reaberturas.filter((r) => (resp.get(`${r.c}|${r.r}`) ?? null) === (user === "none" ? null : user));
          }
          let checklist = d.checklist;
          if (user !== "all") checklist = checklist.filter((i) => (i.responsavel ?? null) === (user === "none" ? null : user));
          return json({
            ...contexto(d),
            from: de,
            to: ate,
            tasks: relatorioTarefas(itens, reaberturas, pessoas),
            reopens: listarReaberturas(reaberturas, d.companies),
            checklists: relatorioChecklists(checklist, d.companies, pessoas, hoje),
          });
        }
        if (view === "config") {
          const ano = Number(p.get("year") || hoje.slice(0, 4));
          if (!Number.isInteger(ano) || ano < 2000 || ano > 2100) throw new HttpError("Ano inválido.", 400);
          const [cfg, services] = await Promise.all([rpc("tasks_config_get"), rpc("pricing_services")]);
          return json({ ...cfg, services, today: hoje, year: ano, holidays: feriadosDoAno(ano, cfg.doc) });
        }
        throw new HttpError("Consulta inválida.", 400);
      }

      // ---------------------------------------------------------------- gravações ---
      if (body.action === "task") {
        const company = uuid(body.company);
        if (typeof body.routine !== "string" || !ROTINA.test(body.routine)) throw new HttpError("Tarefa inválida.", 400);
        const key = data(body.key);
        const op = body.op;
        let value = {};
        if (op === "complete") value = Array.isArray(body.value?.checks) ? { checks: body.value.checks } : {};
        else if (op === "reopen") value = { reason: typeof body.value?.reason === "string" ? body.value.reason.trim().slice(0, 500) : "" };
        else if (op === "move") {
          const to = body.value?.to ? data(body.value.to, "Nova data") : null;
          if (to && Math.abs(diasEntre(key, to)) > 366) throw new HttpError("Mova a tarefa para no máximo um ano de distância.", 400);
          value = { to };
        } else if (op === "checks") {
          const c = body.value?.checks;
          if (!Array.isArray(c) || c.length > 30 || !c.every((n) => Number.isInteger(n) && n >= 0 && n < 30)) throw new HttpError("Subitens inválidos.", 400);
          value = { checks: [...new Set(c)].sort((a, b) => a - b) };
        } else throw new HttpError("Ação inválida.", 400);
        if (value.checks) value.checks = [...new Set(value.checks.filter((n) => Number.isInteger(n) && n >= 0 && n < 30))];
        await conferirOcorrencias([{ company, routine: body.routine, key }]);
        return json({ record: await rpc("task_action", { p_company: company, p_routine: body.routine, p_key: key, p_action: op, p_value: value }) });
      }
      if (body.action === "completeMany") {
        if (!Array.isArray(body.items) || !body.items.length || body.items.length > 500) throw new HttpError("Lista inválida.", 400);
        const itens = body.items.map((i) => {
          if (typeof i?.routine !== "string" || !ROTINA.test(i.routine)) throw new HttpError("Tarefa inválida.", 400);
          return { company: uuid(i.company), routine: i.routine, key: data(i.key) };
        });
        await conferirOcorrencias(itens);
        return json({ completed: await rpc("tasks_complete_many", { p_items: itens }) });
      }
      if (body.action === "saveRoutines") {
        const doc = validar(validarRotinas, body.doc);
        return json(await rpc("routines_save", { p_company: uuid(body.company), p_revision: revisao(body.revision, true), p_doc: doc }));
      }
      if (body.action === "addTask") {
        const task = { ...(body.task || {}), id: novoIdTarefa(), ativa: true };
        const [r] = validar(validarRotinas, { rotinas: [task] }).rotinas;
        return json({ ...(await rpc("routine_add", { p_company: uuid(body.company), p_routine: r })), routine: r }, 201);
      }
      if (body.action === "saveConfig") {
        const doc = validar(validarConfig, body.doc);
        return json(await rpc("tasks_config_save", { p_revision: revisao(body.revision), p_doc: doc }));
      }
      if (body.action === "checklistSave") {
        const item = validar(validarItemChecklist, body.item);
        const id = body.id === null || body.id === undefined ? null : uuid(body.id, "Item");
        return json({ item: await rpc("checklist_save", { p_company: uuid(body.company), p_id: id, p_doc: item }) }, id ? 200 : 201);
      }
      if (body.action === "checklistToggle")
        return json({ item: await rpc("checklist_toggle", { p_company: uuid(body.company), p_id: uuid(body.id, "Item"), p_done: body.done === true }) });
      if (body.action === "checklistDelete") {
        await rpc("checklist_delete", { p_company: uuid(body.company), p_id: uuid(body.id, "Item") });
        return json({ ok: true });
      }
      if (body.action === "docRequest") {
        const company = uuid(body.company);
        if (typeof body.routine !== "string" || !ROTINA.test(body.routine)) throw new HttpError("Tarefa inválida.", 400);
        const key = data(body.key);
        const item = validar(() => texto(body.item, 300, "Documento", { obrigatorio: true }), null);
        const mensagem = validar(() => texto(body.message, 2000, "Mensagem", { linhas: true }), null);
        const para = validar(() => emailValido(body.recipient, "E-mail do cliente", true), null);
        if (!webhookConfigurado(env)) throw new HttpError("Envio de e-mail indisponível: a integração com o n8n não está configurada. Use o texto para WhatsApp.", 503);
        await conferirOcorrencias([{ company, routine: body.routine, key }]);
        const cfg = await rpc("tasks_config_get");
        const proximo = proximoLembrete(criarCalendario(cfg.doc), hoje);
        const pedido = await rpc("doc_request_create", { p_company: company, p_routine: body.routine, p_key: key, p_item: item, p_message: mensagem, p_recipient: para, p_next: proximo });
        const ok = await mensagemN8n({ env, fetchImpl, now }, mensagemDocumento(env, pedido, 0));
        if (!ok) {
          await rpc("doc_request_discard", { p_id: pedido.id }).catch(() => {});
          throw new HttpError("O n8n não confirmou o envio do e-mail. Tente de novo ou use o texto para WhatsApp.", 503);
        }
        return json({ request: pedido, inbox: enderecoRecebimento(env, pedido.inboxKey) }, 201);
      }
      if (body.action === "handoffSave" || body.action === "handoffWelcome") {
        const company = uuid(body.company);
        // Boas-vindas: só depois de o n8n confirmar o e-mail fica registrado; falha não desfaz a ficha.
        const boasVindas = async () => {
          const g = await rpc("handoff_get", { p_company: company });
          if (g.handoff?.status !== "enviada" || !g.handoff.doc.decisorEmail) throw new HttpError("Envie a ficha (com o e-mail do decisor) antes das boas-vindas.", 409);
          if (!(await mensagemN8n({ env, fetchImpl, now }, mensagemBoasVindas(env, g)))) return null;
          return rpc("handoff_welcome_sent", { p_company: company });
        };
        if (body.action === "handoffWelcome") {
          if (!webhookConfigurado(env)) throw new HttpError("Envio de e-mail indisponível: a integração com o n8n não está configurada.", 503);
          const h = await boasVindas();
          if (!h) throw new HttpError("O n8n não confirmou o envio. Tente de novo em instantes.", 503);
          return json({ handoff: h });
        }
        const submit = body.submit === true;
        const doc = validar((x) => validarHandoff(x, { enviar: submit }), body.doc);
        const r = await rpc("handoff_save", { p_company: company, p_revision: revisao(body.revision, true), p_doc: doc, p_submit: submit });
        let welcome = null;
        if (r.first && doc.decisorEmail && webhookConfigurado(env)) {
          const h = await boasVindas().catch(() => null);
          welcome = !!h;
          if (h) r.handoff = h;
        }
        return json({ handoff: r.handoff, first: r.first, welcome });
      }
      if (body.action === "docClose") return json({ request: await rpc("doc_request_close", { p_id: uuid(body.id, "Pedido"), p_received: body.received === true }) });
      if (body.action === "reportSave" || body.action === "reportSend") {
        const company = uuid(body.company);
        const mes = mesDe(body.month, hoje);
        const destaques = validar(() => texto(body.highlights, 4000, "Destaques", { linhas: true }), null);
        const enviar = body.action === "reportSend";
        const para = validar(() => emailValido(body.recipient, "E-mail do cliente", enviar), null);
        const rev = revisao(body.revision, true);
        const summary = await resumoDoMes(company, mes);
        // Envio: grava o link antes do e-mail (o cliente nunca recebe um link que não abre) e só
        // depois marca como enviado. Reenviar mantém o mesmo link.
        if (enviar && !webhookConfigurado(env)) throw new HttpError("Envio de e-mail indisponível: a integração com o n8n não está configurada.", 503);
        let report = await rpc("client_report_save", { p_company: company, p_month: `${mes}-01`, p_revision: rev, p_summary: summary, p_highlights: destaques, p_recipient: para, p_token: enviar ? novoToken() : null });
        if (enviar) {
          const atual = await rpc("client_report_get", { p_company: company, p_month: `${mes}-01` });
          const ok = await mensagemN8n(
            { env, fetchImpl, now },
            {
              type: "cliente.relatorio",
              recipient: { name: atual.company, email: para },
              data: { company: atual.company, month: mes, from: atual.lead || null, done: summary.feitas, total: summary.total, pending: summary.pendencias.filter((x) => !x.recebidoEm).length },
              link: `${origemDe(env, request)}/cliente.html#relatorio/${report.token}`,
            },
          );
          if (!ok) throw new HttpError("O n8n não confirmou o envio. O texto foi salvo; recarregue a página e tente enviar de novo.", 503);
          report = await rpc("client_report_mark_sent", { p_company: company, p_month: `${mes}-01` });
        }
        return json({ report, summary, link: report.token ? `${origemDe(env, request)}/cliente.html#relatorio/${report.token}` : null });
      }
      if (body.action === "checklistApply") return json({ added: await rpc("checklist_apply", { p_company: uuid(body.company) }) });
      if (body.action === "onboardingPrepare") return json({ onboarding: await rpc("onboarding_prepare", { p_company: uuid(body.company) }) });
      if (body.action === "onboardingFinish") {
        // Mapas { id: pessoa|null } e { id: "manter"|"encerrar" } (até 300 itens cada).
        const mapa = (v, rotulo, chave, valor) => {
          const o = v === undefined || v === null ? {} : v;
          if (typeof o !== "object" || Array.isArray(o) || Object.keys(o).length > 300) throw new HttpError(`${rotulo}: dados inválidos.`, 400);
          for (const [k, x] of Object.entries(o)) if (!chave.test(k) || !valor(x)) throw new HttpError(`${rotulo}: dados inválidos.`, 400);
          return o;
        };
        const pessoaOuNada = (x) => x === null || (typeof x === "string" && UUID.test(x));
        return json({
          onboarding: await rpc("onboarding_finish", {
            p_id: uuid(body.id, "Implantação"),
            p_routines: mapa(body.routines, "Rotinas", ROTINA, pessoaOuNada),
            p_checklist: mapa(body.checklist, "Checklist", UUID, pessoaOuNada),
            p_leaving: mapa(body.leaving, "Rotinas que saem", ROTINA, (x) => x === "manter" || x === "encerrar"),
          }),
        });
      }
      throw new HttpError("Ação inválida.", 400);
    } catch (error) {
      return errorResponse(error);
    }
  };
}
