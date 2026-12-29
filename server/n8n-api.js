// /api/n8n — chamadas do n8n, sempre assinadas (cabeçalho X-Fintria-Signature, ver server/n8n.js).
// POST {action:"ping"}                         confere a configuração
//      {action:"lookup", to, from}             empresa pelo endereço (docs+chave@…) ou pelo remetente (contato ou
//                                              contador cadastrado, ou domínio de um contato) e se está bloqueado;
//                                              e-mail que não é de cliente nem foi para a caixa volta como bloqueado
//      {action:"communication", to, from, fromName, subject, text, receivedAt, messageId, attachments}
//                                              registra o e-mail como comunicação pendente
//      {action:"digest", date?, includeEmpty?} resumo diário por pessoa (atrasadas, do dia, checklist vencido)
//      {action:"lead", lead:{name, contactName, email, phone, segment, revenue, notes, source?}, armadilha?}
//                                              formulário de contato: cria o lead no CRM (e-mail repetido em 1 h = o mesmo lead;
//                                              limites contra robôs na migração 032; armadilha preenchida = ignorado)
//      {action:"flush"}                        envia os avisos que ficaram na fila
//      {action:"driveJobs"}                    empresas com ficha de handoff enviada e sem pasta no Drive (fluxo 7)
//      {action:"driveDone", company, root, inbox}  pasta criada: grava o link na empresa e a subpasta dos anexos
//      {action:"reminders"}                    lembretes de tempo devidos agora: envia os avisos no navegador
//                                              e devolve os e-mails de "fechar o dia" para o n8n enviar; em dia útil,
//                                              a partir das 9h, manda os lembretes de documento ao cliente e, na
//                                              primeira semana do mês, avisa os responsáveis dos relatórios ao cliente;
//                                              a cada 3 horas, atualiza as contas a receber do Conta Azul (se conectado)
// Toda chamada assinada grava a hora da última execução da ação (tela Saúde do sistema).
import { createDb } from "./db.js";
import { HttpError, allow, errorResponse, json } from "./http.js";
import { CABECALHO, destinoNaCaixa, enderecoRecebimento, enviarAvisos, mensagemN8n, motivoRecusa, n8nConfigurado } from "./n8n.js";
import { montarResumo, validarEmailRecebido } from "../assets/js/shared/comunicacoes.js";
import { validarLead } from "../assets/js/shared/crm.js";
import { criarCalendario, hojeBrasil, isoValida } from "../assets/js/shared/tarefas.js";
import { enviarParaAparelhos, mensagemLembrete } from "./lembretes.js";
import { vapidConfigurado } from "./webpush.js";
import { mensagemDocumento } from "./tasks-api.js";
import { LEMBRETES_MAX, proximoLembrete } from "../assets/js/shared/relatorio-cliente.js";
import { partesBrasil } from "../assets/js/shared/tempo.js";
import { createContaAzul, sincronizar } from "./contaazul.js";

const LIMITE = 524288;

// Chave explícita (chamada manual) vale como caixa; senão, confere os destinatários.
function destinoDoCorpo(env, body) {
  if (typeof body.key === "string" && body.key) return { naCaixa: true, chave: body.key.toLowerCase() };
  return destinoNaCaixa(env, body.to);
}

// relogio: hora usada para decidir os lembretes de documento (nos testes, outro dia e hora).
export function createN8nHandler({ env, fetchImpl = fetch, now = Date.now, relogio = now }) {
  return async (request) => {
    try {
      allow(request, ["POST"]);
      if (!n8nConfigurado(env)) throw new HttpError("Integração com o n8n não configurada (N8N_SECRET na Vercel).", 503);
      if (!request.headers.get("content-type")?.startsWith("application/json")) throw new HttpError("Formato inválido.", 415);
      const bruto = await request.text();
      if (bruto.length > LIMITE) throw new HttpError("Requisição muito grande.", 413);
      let body;
      try {
        body = JSON.parse(bruto);
      } catch {
        throw new HttpError("Requisição inválida.", 400);
      }
      // A assinatura vale sobre o corpo exato; aceita também o mesmo JSON sem espaços
      // (caso algum intermediário reformate o corpo).
      const assinatura = request.headers.get(CABECALHO);
      const recusa = motivoRecusa(env.N8N_SECRET, assinatura, [bruto, JSON.stringify(body)], now());
      if (recusa?.motivo === "ausente") throw new HttpError("Assinatura ausente ou fora do formato: confira o nó de assinatura (Crypto) do fluxo.", 401);
      if (recusa?.motivo === "vencida")
        throw new HttpError(`Assinatura vencida: o relógio do servidor do n8n está ${Math.abs(recusa.diferenca)} segundos ${recusa.diferenca > 0 ? "atrasado" : "adiantado"} em relação ao sistema (limite: 300).`, 401);
      if (recusa) throw new HttpError("Assinatura não confere: a chave da credencial Crypto escolhida no nó de assinatura deste fluxo é diferente do N8N_SECRET da Vercel.", 401);
      if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError("Requisição inválida.", 400);
      const int = createDb(env, { fetchImpl, now }).integration;
      const deps = { env, fetchImpl, now };
      // Hora da última execução de cada ação, para a tela Saúde do sistema. Falha aqui (ex.: migração 047
      // ainda não aplicada) não pode parar o fluxo.
      await int("int_heartbeat", { p_action: String(body.action ?? "") }).catch(() => {});

      if (body.action === "ping") return json({ ok: true, inboxAddress: env.INBOX_ADDRESS || null, webhook: !!env.N8N_WEBHOOK_URL });

      // Formulário de contato (site): cria o lead no CRM. Origem padrão: "formulario".
      if (body.action === "lead") {
        // Campo escondido do formulário: só robô preenche. Responde OK para o robô não tentar de outro jeito.
        if (typeof body.armadilha === "string" && body.armadilha.trim()) return json({ ignored: true });
        let lead;
        try {
          lead = validarLead(body.lead, { origemPadrao: "formulario" });
        } catch (e) {
          throw new HttpError(e.message || "Dados do lead inválidos.", 400);
        }
        const r = await int("int_lead_create", { p_doc: { ...lead, ownerId: null, value: null, document: "" } });
        await enviarAvisos(deps, 10);
        return json(r, r.duplicate ? 200 : 201);
      }

      if (body.action === "lookup") {
        const destino = destinoDoCorpo(env, body);
        const chave = destino.chave;
        const r = await int("int_inbox_lookup", { p_key: chave || "", p_in_inbox: destino.naCaixa, p_from: String(body.from ?? "").toLowerCase().match(/<([^<>\s]+)>$/)?.[1] || String(body.from ?? "").trim().toLowerCase() });
        return json({ ...r, key: chave });
      }

      if (body.action === "communication") {
        let e;
        try {
          e = validarEmailRecebido(body);
        } catch (err) {
          throw new HttpError(err.message, 400);
        }
        const destino = destinoDoCorpo(env, body);
        const r = await int("int_inbox_save", {
          p_key: destino.chave || "",
          p_in_inbox: destino.naCaixa,
          p_message_id: e.messageId,
          p_to: e.to,
          p_from: e.from,
          p_from_name: e.fromName,
          p_subject: e.subject,
          p_body: e.body,
          p_received_at: e.receivedAt,
          p_attachments: e.attachments,
        });
        await enviarAvisos(deps, 10);
        return json(r, r.status === "registrada" ? 201 : 200);
      }

      if (body.action === "digest") {
        const hoje = body.date === undefined || body.date === null ? hojeBrasil(new Date(now())) : body.date;
        if (!isoValida(hoje)) throw new HttpError("Data inválida.", 400);
        const d = await int("int_digest_data", { p_today: hoje });
        const pessoas = montarResumo(d, hoje).filter((p) => body.includeEmpty === true || Object.values(p.totals).some(Boolean));
        await enviarAvisos(deps, 20);
        return json({ date: hoje, link: `${(env.APP_ORIGIN || "").replace(/\/$/, "")}/#/m/tarefas`, people: pessoas });
      }

      if (body.action === "flush") return json(await enviarAvisos(deps, 50));
      if (body.action === "driveJobs") return json({ jobs: await int("int_drive_jobs", {}) });
      if (body.action === "driveDone") {
        const id = (v) => (typeof v === "string" && /^[A-Za-z0-9_-]{10,200}$/.test(v) ? v : null);
        const company = typeof body.company === "string" && /^[0-9a-f-]{36}$/i.test(body.company) ? body.company : null;
        if (!company || !id(body.root) || (body.inbox && !id(body.inbox))) throw new HttpError("Dados da pasta inválidos.", 400);
        return json(await int("int_drive_done", { p_company: company, p_root: body.root, p_inbox: body.inbox || null }));
      }

      if (body.action === "reminders") {
        const cfg = await int("int_reminders_config");
        const cal = criarCalendario(cfg.config || {});
        const util = cal.util(cfg.today);
        const r = await int("int_reminders_take", { p_business_day: util });
        const push = vapidConfigurado(env);
        const resultados = [];
        let enviados = 0;
        await Promise.all(
          r.items.map(async (item) => {
            if (!push || !item.push.length) return;
            const res = await enviarParaAparelhos(item.push, mensagemLembrete(item), env, { fetchImpl, now });
            resultados.push(...res);
            if (res.some((x) => x.ok)) enviados++;
          }),
        );
        if (resultados.length) await int("int_push_results", { p_results: resultados.map(({ id, ok, gone }) => ({ id, ok, gone })) });
        const origem = (env.APP_ORIGIN || "").replace(/\/$/, "");
        const emails = r.items
          .filter((i) => i.email && i.emailTo)
          .map((i) => ({ to: i.emailTo, name: i.name, kind: i.kind, date: i.data.date, registered: i.data.registered, daily: i.data.daily, link: `${origem}/#/m/tarefas/fechar` }));
        // Fase 16: lembretes de documento (um por pedido a cada 2 dias úteis) e aviso do relatório mensal.
        let documentos = 0;
        let contaAzul = null;
        const agora = partesBrasil(new Date(relogio()));
        if (cal.util(agora.data) && agora.hora >= "09:00") {
          const pedidos = await int("int_doc_reminders", { p_today: agora.data, p_max: LEMBRETES_MAX });
          // shortcut: até 20 por chamada (a cada 15 min), o resto vai na próxima; basta para dezenas de pedidos por dia.
          for (const p of pedidos.slice(0, 20)) {
            const n = p.reminders + 1;
            if (!(await mensagemN8n(deps, mensagemDocumento(env, p, n)))) continue;
            await int("int_doc_reminder_sent", { p_id: p.id, p_next: n >= LEMBRETES_MAX ? null : proximoLembrete(cal, agora.data) });
            documentos++;
          }
          if (Number(agora.data.slice(8, 10)) <= 7) await int("int_client_reports_round", { p_month: `${agora.data.slice(0, 7)}-01` });
          await enviarAvisos(deps, 20);
          // Fase 24: contas a receber do Conta Azul, no máximo a cada 3 horas (falha não para os lembretes).
          const ca = createContaAzul({ env, fetchImpl, now });
          const k = ca.configurado ? await int("ca_token").catch(() => null) : null;
          if (k?.cipher && !(now() - Date.parse(k.lastAttemptAt || k.lastSyncAt || 0) < 3 * 3600 * 1000)) contaAzul = (await sincronizar(ca, int, agora.data)).ok;
        }
        return json({ date: r.today, businessDay: util, pushReady: push, reminders: r.items.length, pushed: enviados, failed: resultados.filter((x) => !x.ok).length, emails, documents: documentos, contaAzul });
      }
      throw new HttpError("Ação inválida.", 400);
    } catch (error) {
      return errorResponse(error);
    }
  };
}

export { enderecoRecebimento };
