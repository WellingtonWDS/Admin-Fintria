// /api/agenda — módulo Agenda: compromissos, tarefas no calendário e eventos do Google Agenda.
// GET  ?view=range&from=AAAA-MM-DD&to=AAAA-MM-DD   compromissos, tarefas (com o módulo Tarefas),
//                                                    feriados e os eventos do Google da própria pessoa
// POST {action:"save", id?, revision?, company?, event} | {action:"delete", id, revision} |
//      {action:"sync", id}   tenta de novo o envio ao Google
// Depois de salvar ou apagar, o compromisso é enviado ao Google de cada pessoa envolvida que
// conectou a conta. O que não der para enviar fica pendente e é tentado de novo quando a
// pessoa abrir a agenda.
import { createDb } from "./db.js";
import { GoogleError, createGoogle } from "./google.js";
import { HttpError, allow, errorResponse, json, readWrite } from "./http.js";
import { readSession } from "./session.js";
import { createVault } from "./vault.js";
import { eventoParaGoogle, googleParaItem, validarEvento } from "../assets/js/shared/agenda.js";
import { criarCalendario, diasEntre, hojeBrasil, isoValida, montarTarefas, somarDias } from "../assets/js/shared/tarefas.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = (v, rotulo) => {
  if (typeof v !== "string" || !UUID.test(v)) throw new HttpError(`${rotulo} inválida.`, 400);
  return v.toLowerCase();
};
const revisao = (v) => {
  if (!Number.isSafeInteger(v) || v < 1) throw new HttpError("Revisão inválida.", 400);
  return v;
};
const data = (v, rotulo) => {
  if (!isoValida(v)) throw new HttpError(`${rotulo} inválida.`, 400);
  return v;
};
export const tokenAad = (userId) => `google:${userId}`;

// Executa as tarefas com no máximo n ao mesmo tempo.
async function emParalelo(itens, n, fn) {
  const fila = [...itens];
  await Promise.all(Array.from({ length: Math.min(n, fila.length) }, async () => {
    while (fila.length) await fn(fila.shift());
  }));
}

export function createAgendaHandler({ env, fetchImpl = fetch, now = Date.now }) {
  const vault = createVault(env);
  const google = createGoogle({ env, fetchImpl, now });
  const googlePronto = () => google.configurado && vault.configurado;

  return async (request) => {
    try {
      allow(request, ["GET", "POST"]);
      const body = request.method === "POST" ? await readWrite(request, 32768) : null;
      const session = await readSession(request.headers.get("cookie"), env, now());
      if (!session) throw new HttpError("Sessão expirada. Entre novamente.", 401);
      const rpc = createDb(env, { fetchImpl, now }).actor(session);
      const hoje = hojeBrasil(new Date(now()));

      // Envia ao Google (ou apaga de lá) as cópias pendentes. Nunca derruba a requisição.
      async function sincronizar(eventId, limite = 10) {
        if (!googlePronto()) return;
        let jobs;
        try {
          jobs = await rpc("agenda_sync_jobs", { p_event: eventId });
        } catch {
          return;
        }
        await emParalelo(jobs.slice(0, limite), 5, async (j) => {
          const fim = (ok, extra = {}) =>
            rpc("agenda_sync_done", {
              p_event: j.eventId,
              p_user: j.userId,
              p_google_id: extra.googleId || null,
              p_revision: j.event?.revision ?? null,
              p_ok: ok,
              p_error: extra.erro || "",
              p_account_error: !!extra.conexao,
            }).catch(() => {});
          try {
            const acesso = await google.acesso(j.userId, vault.decifrar(j.cipher, tokenAad(j.userId)));
            if (j.state === "remover" || !j.event) {
              if (j.googleEventId) await google.apagar(acesso, j.calendarId, j.googleEventId);
              return fim(true);
            }
            const googleId = await google.gravar(acesso, j.calendarId, j.googleEventId, eventoParaGoogle(j.event));
            return fim(true, { googleId });
          } catch (e) {
            if (e instanceof GoogleError && e.conexao) google.esquecer(j.userId);
            return fim(false, { erro: e instanceof GoogleError || e instanceof HttpError ? e.message : "Falha ao enviar ao Google.", conexao: e instanceof GoogleError && e.conexao });
          }
        });
      }

      // Eventos do Google Agenda da própria pessoa no período.
      async function eventosGoogle(de, ate) {
        const t = await rpc("google_account_token");
        if (!t || t.status !== "ativa") return { itens: [] };
        try {
          const acesso = await google.acesso(t.userId, vault.decifrar(t.cipher, tokenAad(t.userId)));
          const itens = (await google.listar(acesso, t.calendarId, de, ate)).map(googleParaItem).filter(Boolean);
          await rpc("google_account_status", { p_ok: true, p_error: "" }).catch(() => {});
          return { itens };
        } catch (e) {
          const msg = e instanceof GoogleError || e instanceof HttpError ? e.message : "Não foi possível ler o Google Agenda agora.";
          if (e instanceof GoogleError && e.conexao) {
            google.esquecer(t.userId);
            await rpc("google_account_status", { p_ok: false, p_error: msg }).catch(() => {});
          }
          return { itens: [], erro: msg, conexao: e instanceof GoogleError && e.conexao };
        }
      }

      async function tarefas(de, ate) {
        const cfg = await rpc("tasks_config_get");
        const atraso = cfg.doc.diasAtraso ?? 60;
        const inicio = [de, somarDias(hoje, -atraso)].sort()[0];
        const d = await rpc("tasks_load", { p_company: null, p_from: inicio, p_to: ate, p_checklist: false });
        const cal = criarCalendario(d.config);
        const registros = new Map(d.records.map((x) => [`${x.c}|${x.r}|${x.k}`, { movedTo: x.m, doneAt: x.d, doneByName: x.b, checks: x.x, reopenCount: x.n }]));
        const itens = montarTarefas({ empresas: d.companies, rotinasPorEmpresa: new Map(d.companies.map((c) => [c.id, c.routines])), registros, cal, de, ate, hoje, config: d.config });
        const feriados = {};
        for (let x = de; x <= ate; x = somarDias(x, 1)) if (cal.feriado(x)) feriados[x] = cal.feriado(x);
        // Mesmo formato da tela de Tarefas (para abrir, concluir e mudar a data dali).
        return { feriados, itens, equipe: d.team };
      }

      if (request.method === "GET") {
        const p = new URL(request.url).searchParams;
        if ((p.get("view") || "range") !== "range") throw new HttpError("Consulta inválida.", 400);
        const de = data(p.get("from"), "Data inicial");
        const ate = data(p.get("to"), "Data final");
        if (ate < de || diasEntre(de, ate) > 62) throw new HttpError("Período inválido.", 400);
        const d = await rpc("agenda_load", { p_from: de, p_to: ate });
        const comGoogle = googlePronto() && d.google?.status === "ativa";
        const [t, g] = await Promise.all([
          d.hasTasks ? tarefas(de, ate) : { itens: [], feriados: {}, equipe: [] },
          comGoogle ? eventosGoogle(de, ate) : { itens: [] },
          comGoogle ? sincronizar(null) : null,
        ]);
        // Depois de uma falha de conexão, devolve o estado atualizado.
        const googleConta = g.conexao ? { ...d.google, status: "erro", error: g.erro } : d.google;
        return json({
          ...d,
          google: googleConta,
          googleReady: googlePronto(),
          today: hoje,
          from: de,
          to: ate,
          tasks: t.itens,
          taskTeam: t.equipe,
          holidays: t.feriados,
          googleEvents: g.itens,
          googleError: g.erro || null,
        });
      }

      if (body.action === "save") {
        const ev = (() => {
          try {
            return validarEvento(body.event);
          } catch (e) {
            throw new HttpError(e.message || "Dados inválidos.", 400);
          }
        })();
        const id = body.id ? uuid(body.id, "Compromisso") : null;
        const salvo = await rpc("agenda_event_save", {
          p_id: id,
          p_revision: id ? revisao(body.revision) : null,
          p_company: body.company ? uuid(body.company, "Empresa") : null,
          p_title: ev.title,
          p_description: ev.description,
          p_location: ev.location,
          p_all_day: ev.allDay,
          p_start: `${ev.start}:00`,
          p_end: `${ev.end}:00`,
          p_participants: ev.participants,
          p_private: ev.private,
        });
        await sincronizar(salvo.id);
        const event = await rpc("agenda_event_get", { p_id: salvo.id }).catch(() => salvo);
        return json({ event }, id ? 200 : 201);
      }
      if (body.action === "delete") {
        const id = uuid(body.id, "Compromisso");
        await rpc("agenda_event_delete", { p_id: id, p_revision: revisao(body.revision) });
        await sincronizar(id);
        return json({ ok: true });
      }
      if (body.action === "sync") {
        const id = uuid(body.id, "Compromisso");
        await rpc("agenda_event_get", { p_id: id });
        await sincronizar(id);
        return json({ event: await rpc("agenda_event_get", { p_id: id }) });
      }
      throw new HttpError("Ação inválida.", 400);
    } catch (error) {
      return errorResponse(error);
    }
  };
}
