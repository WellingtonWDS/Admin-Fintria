// /api/time — cronômetro e registros de tempo (módulo Tarefas).
// GET  ?view=current[&ping=1]                                situação do cronômetro (ping = sinal de atividade)
//      ?view=overview                                         horas de hoje e da semana (gestor: da equipe)
//      ?view=day&date=AAAA-MM-DD                              "Fechar o dia": registros, compromissos e tarefas concluídas
//      ?view=report&from=AAAA-MM-DD&to=AAAA-MM-DD[&user=][&company=]   registros e totais
// POST {action:"timer", op:"start"|"switch"|"pause"|"resume"|"stop", company?, routine?, key?}
//      {action:"save", id?, user?, company, entry:{data, inicio, fim, pausas, observacao}}
//      {action:"quick", company, minutes, routine?, key?}     "Quanto levou?": tempo que termina agora
//      {action:"fill", items:[{company, date, start, end, routine?, key?, note?}]}  vários períodos (Fechar o dia)
//      {action:"delete", id} | {action:"reviewOk", id}
//      {action:"settings", maxHours, startOnEnter, perTask}
//      {action:"sync", items:[{id, company, routine?, key?, start, end, note?}], close?:{id, at}}
//        períodos do aplicativo da área de trabalho registrados sem internet (só a parte livre entra)
// Também atende o aplicativo da área de trabalho (Authorization: Bearer, ver /api/device).
import { createDb } from "./db.js";
import { HttpError, allow, errorResponse, json, readWrite } from "./http.js";
import { requestSession } from "./session.js";
import { isoValida } from "../assets/js/shared/tarefas.js";
import { resumirTempo, validarLancamento, validarPeriodo } from "../assets/js/shared/tempo.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROTINA = /^[a-z0-9-]{1,40}$/;
const uuid = (v, rotulo = "Registro") => {
  if (typeof v !== "string" || !UUID.test(v)) throw new HttpError(`${rotulo} inválido.`, 400);
  return v.toLowerCase();
};
const opcional = (v, rotulo) => (v === null || v === undefined || v === "" ? null : uuid(v, rotulo));

export function createTimeHandler({ env, fetchImpl = fetch, now = Date.now }) {
  return async (request) => {
    try {
      allow(request, ["GET", "POST"]);
      const body = request.method === "POST" ? await readWrite(request, 16384, { bearer: true }) : null;
      const session = await requestSession(request, env, now());
      if (!session) throw new HttpError("Sessão expirada. Entre novamente.", 401);
      const rpc = createDb(env, { fetchImpl, now }).actor(session);

      if (request.method === "GET") {
        const p = new URL(request.url).searchParams;
        const view = p.get("view") || "current";
        if (view === "current") return json(await rpc("time_current", { p_ping: p.get("ping") === "1" }));
        if (view === "overview") return json(await rpc("time_overview"));
        if (view === "day") {
          if (!isoValida(p.get("date"))) throw new HttpError("Data inválida.", 400);
          return json(await rpc("time_day", { p_date: p.get("date") }));
        }
        if (view === "report") {
          let de, ate;
          try {
            ({ de, ate } = validarPeriodo(p.get("from"), p.get("to")));
          } catch (e) {
            throw new HttpError(e.message, 400);
          }
          const d = await rpc("time_entries", { p_from: de, p_to: ate, p_user: opcional(p.get("user"), "Pessoa"), p_company: opcional(p.get("company"), "Empresa") });
          const resumo = resumirTempo(d.entries, d.pauses);
          return json({ from: de, to: ate, canManage: d.canManage, me: d.me, people: d.people, entries: d.entries, summary: resumo });
        }
        throw new HttpError("Consulta inválida.", 400);
      }

      if (body.action === "timer") {
        const op = body.op;
        if (!["start", "switch", "pause", "resume", "stop"].includes(op)) throw new HttpError("Ação inválida.", 400);
        const args = { p_action: op, p_company: null, p_routine: null, p_key: null };
        if (op === "start" || op === "switch") {
          args.p_company = uuid(body.company, "Empresa");
          if (body.routine !== undefined && body.routine !== null) {
            if (typeof body.routine !== "string" || !ROTINA.test(body.routine) || !isoValida(body.key)) throw new HttpError("Tarefa inválida.", 400);
            args.p_routine = body.routine;
            args.p_key = body.key;
          }
        }
        return json(await rpc("time_timer", args));
      }
      if (body.action === "fill") {
        const itens = body.items;
        if (!Array.isArray(itens) || !itens.length || itens.length > 30) throw new HttpError("Envie de 1 a 30 períodos.", 400);
        const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
        const p_items = itens.map((it, i) => {
          const rot = `Período ${i + 1}: `;
          if (!it || typeof it !== "object" || !isoValida(it.date) || !HORA.test(it.start || "") || !HORA.test(it.end || "")) throw new HttpError(`${rot}informe a data e os horários (hh:mm).`, 400);
          if (it.end <= it.start) throw new HttpError(`${rot}o fim deve ser depois do início.`, 400);
          const out = { company: uuid(it.company, `${rot}empresa`), start: `${it.date}T${it.start}:00`, end: `${it.date}T${it.end}:00` };
          if (it.routine !== undefined && it.routine !== null) {
            if (typeof it.routine !== "string" || !ROTINA.test(it.routine) || !isoValida(it.key)) throw new HttpError(`${rot}tarefa inválida.`, 400);
            Object.assign(out, { routine: it.routine, key: it.key });
          }
          if (typeof it.note === "string" && it.note.trim()) out.note = it.note.trim().slice(0, 500);
          return out;
        });
        return json(await rpc("time_fill", { p_items }), 201);
      }
      if (body.action === "sync") {
        const itens = body.items;
        if (!Array.isArray(itens) || itens.length > 100) throw new HttpError("Envie até 100 períodos.", 400);
        const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;
        const p_items = itens.map((it, i) => {
          const rot = `Período ${i + 1}: `;
          if (!it || typeof it !== "object" || !ISO.test(it.start || "") || !ISO.test(it.end || "")) throw new HttpError(`${rot}horários inválidos.`, 400);
          const out = { id: uuid(it.id, `${rot}identificador`), company: uuid(it.company, `${rot}empresa`), start: it.start, end: it.end };
          if (it.routine !== undefined && it.routine !== null) {
            if (typeof it.routine !== "string" || !ROTINA.test(it.routine) || !isoValida(it.key)) throw new HttpError(`${rot}tarefa inválida.`, 400);
            Object.assign(out, { routine: it.routine, key: it.key });
          }
          if (typeof it.note === "string" && it.note.trim()) out.note = it.note.trim().slice(0, 500);
          return out;
        });
        let p_close = null;
        if (body.close !== undefined && body.close !== null) {
          if (typeof body.close !== "object" || !ISO.test(body.close.at || "")) throw new HttpError("Encerramento inválido.", 400);
          p_close = { id: uuid(body.close.id, "Cronômetro"), at: body.close.at };
        }
        return json(await rpc("time_sync", { p_items, p_close }));
      }
      if (body.action === "quick") {
        const minutos = Number(body.minutes);
        if (!Number.isInteger(minutos) || minutos < 1 || minutos > 480) throw new HttpError("Informe de 1 a 480 minutos.", 400);
        const args = { p_company: uuid(body.company, "Empresa"), p_minutes: minutos, p_routine: null, p_key: null };
        if (body.routine !== undefined && body.routine !== null) {
          if (typeof body.routine !== "string" || !ROTINA.test(body.routine) || !isoValida(body.key)) throw new HttpError("Tarefa inválida.", 400);
          args.p_routine = body.routine;
          args.p_key = body.key;
        }
        return json({ entry: await rpc("time_quick", args) }, 201);
      }
      if (body.action === "save") {
        let l;
        try {
          l = validarLancamento(body.entry);
        } catch (e) {
          throw new HttpError(e.message, 400);
        }
        const id = opcional(body.id, "Registro");
        const r = await rpc("time_save", {
          p_id: id,
          p_user: opcional(body.user, "Pessoa"),
          p_company: uuid(body.company, "Empresa"),
          p_start: l.inicio,
          p_end: l.fim,
          p_paused_minutes: l.pausas,
          p_note: l.observacao,
        });
        return json({ entry: r }, id ? 200 : 201);
      }
      if (body.action === "delete") {
        await rpc("time_delete", { p_id: uuid(body.id) });
        return json({ ok: true });
      }
      if (body.action === "reviewOk") return json({ entry: await rpc("time_review_ok", { p_id: uuid(body.id) }) });
      if (body.action === "settings") {
        const h = Number(body.maxHours);
        if (!Number.isInteger(h) || h < 1 || h > 24) throw new HttpError("Limite de horas: de 1 a 24.", 400);
        return json({ settings: await rpc("time_settings_save", { p_max_hours: h, p_start_on_enter: body.startOnEnter !== false, p_per_task: body.perTask === true }) });
      }
      throw new HttpError("Ação inválida.", 400);
    } catch (error) {
      return errorResponse(error);
    }
  };
}
