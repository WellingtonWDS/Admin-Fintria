// /api/profit — módulo Rentabilidade.
// GET  ?month=AAAA-MM[&admin=1][&inactive=1]   visão do mês + 12 meses de tendência e projeção
//      ?view=review&month=…[&above=120&below=60&months=3]   revisão de planos (real × previsto)
//      ?view=capacity&month=…[&admin=1]           capacidade da equipe (Fase 17)
// POST {action:"month", month, source:"custos"|"informado", amount?, notes?}
//      {action:"extraAdd", company, month, description, amount} | {action:"extraDelete", id}
//      {action:"planned", company, minutes|null}
//      {action:"absenceSave", id?, user, kind:"ferias"|"ausencia", from, to, note} | {action:"absenceDelete", id}
// Os números são calculados aqui (assets/js/shared/rentabilidade.js) a partir do que o banco devolve.
import { createDb } from "./db.js";
import { HttpError, allow, errorResponse, json, readWrite } from "./http.js";
import { readSession } from "./session.js";
import { calcularHora } from "../assets/js/shared/precificacao.js";
import { hojeBrasil } from "../assets/js/shared/tarefas.js";
import { calcularMes, mesIso, somarMeses, tendencia, validarAvulsa, validarGasto } from "../assets/js/shared/rentabilidade.js";
import { janelaRevisao, revisarPlanos } from "../assets/js/shared/revisao-planos.js";
import { calcularCapacidade, validarAusencia } from "../assets/js/shared/capacidade.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MES = /^(20\d\d)-(0[1-9]|1[0-2])$/;
const uuid = (v, rotulo) => {
  if (typeof v !== "string" || !UUID.test(v)) throw new HttpError(`${rotulo} inválida.`, 400);
  return v.toLowerCase();
};
const mes = (v) => {
  if (typeof v !== "string" || !MES.test(v.slice(0, 7)) || (v.length !== 7 && !/^\d{4}-\d{2}-01$/.test(v))) throw new HttpError("Mês inválido.", 400);
  return `${v.slice(0, 7)}-01`;
};
const validar = (fn, v) => {
  try {
    return fn(v);
  } catch (e) {
    throw new HttpError(e.message, 400);
  }
};

export function createProfitHandler({ env, fetchImpl = fetch, now = Date.now }) {
  return async (request) => {
    try {
      allow(request, ["GET", "POST"]);
      const body = request.method === "POST" ? await readWrite(request, 8192) : null;
      const session = await readSession(request.headers.get("cookie"), env, now());
      if (!session) throw new HttpError("Sessão expirada. Entre novamente.", 401);
      const rpc = createDb(env, { fetchImpl, now }).actor(session);
      const hoje = hojeBrasil(new Date(now()));

      if (request.method === "GET") {
        const p = new URL(request.url).searchParams;
        const alvo = p.get("month") ? mes(p.get("month")) : mesIso(hoje);
        const opcoes = { horasAdmin: p.get("admin") === "1", desativadas: p.get("inactive") === "1" };
        if (p.get("view") === "capacity") {
          const d = await rpc("capacity_data", { p_month: alvo });
          return json({
            today: hoje,
            month: alvo,
            canEdit: d.canEdit,
            capacity: calcularCapacidade(d, alvo, hoje, opcoes),
            people: d.people.filter((x) => x.active).map((x) => ({ id: x.id, name: x.name })),
            absences: d.absences,
            tables: d.tables,
          });
        }
        if (p.get("view") === "review") {
          const janela = janelaRevisao(alvo, hoje);
          const periodo = { p_from: janela[0], p_to: janela.at(-1) };
          const [d, review] = await Promise.all([rpc("profit_data", periodo), rpc("profit_review_data", periodo)]);
          const limites = { acimaPct: p.get("above"), abaixoPct: p.get("below"), meses: p.get("months") };
          return json({
            today: hoje,
            month: alvo,
            options: opcoes,
            hasCosts: !!d.costs,
            canPropose: !!review.canPropose,
            review: revisarPlanos(d, review, { alvo, hoje, opcoes, limites }),
          });
        }
        const meses = Array.from({ length: 12 }, (_, i) => somarMeses(alvo, i - 11));
        const d = await rpc("profit_data", { p_from: meses[0], p_to: alvo });
        const r = calcularMes(d, alvo, opcoes, hoje);
        return json({
          today: hoje,
          month: alvo,
          canEdit: d.canEdit,
          options: opcoes,
          hasCosts: !!d.costs,
          costMonthly: d.costs ? calcularHora(d.costs).custoMensal : null,
          result: r,
          trend: tendencia(d, meses, opcoes, hoje),
          companies: d.companies.filter((c) => c.status !== "encerrada").map((c) => ({ id: c.id, name: c.name })),
        });
      }

      if (body.action === "month") {
        const g = validar(validarGasto, body);
        await rpc("profit_month_save", { p_month: mes(body.month), p_source: g.source, p_amount: g.amount, p_notes: g.notes });
        return json({ ok: true });
      }
      if (body.action === "extraAdd") {
        const a = validar(validarAvulsa, body);
        return json({ extra: await rpc("profit_extra_save", { p_company: uuid(body.company, "Empresa"), p_month: mes(body.month), p_description: a.description, p_amount: a.amount }) }, 201);
      }
      if (body.action === "extraDelete") {
        await rpc("profit_extra_delete", { p_id: uuid(body.id, "Receita") });
        return json({ ok: true });
      }
      if (body.action === "planned") {
        const m = body.minutes === null || body.minutes === undefined || body.minutes === "" ? null : Number(body.minutes);
        if (m !== null && (!Number.isInteger(m) || m < 0 || m > 100000)) throw new HttpError("Tempo contratado inválido.", 400);
        await rpc("profit_planned_save", { p_company: uuid(body.company, "Empresa"), p_minutes: m });
        return json({ ok: true });
      }
      if (body.action === "absenceSave") {
        const a = validar(validarAusencia, body);
        const id = body.id ? uuid(body.id, "Ausência") : null;
        return json({ id: await rpc("absence_save", { p_id: id, p_user: uuid(body.user, "Pessoa"), p_kind: a.kind, p_from: a.from, p_to: a.to, p_note: a.note }) }, id ? 200 : 201);
      }
      if (body.action === "absenceDelete") {
        await rpc("absence_delete", { p_id: uuid(body.id, "Ausência") });
        return json({ ok: true });
      }
      throw new HttpError("Ação inválida.", 400);
    } catch (error) {
      return errorResponse(error);
    }
  };
}
