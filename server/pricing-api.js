// /api/pricing — módulo Precificação.
// GET: visão geral (custos + lista de tabelas); ?table=<id>: uma tabela; ?history=costs|<id>: versões;
//      ?time=1[&from=AAAA-MM&to=AAAA-MM|&months=6]: tempo real por serviço.
// POST {action:"saveCosts", revision, doc} | {action:"saveTable", id?, revision?, name, active, doc}.
// Os documentos são validados aqui com o mesmo motor usado na interface; o banco confere a
// permissão (ver/editar) e a revisão.
import { createDb } from "./db.js";
import { HttpError, allow, errorResponse, json, readWrite } from "./http.js";
import { readSession } from "./session.js";
import { resumirCustos, validarCustos, validarTabela } from "../assets/js/shared/precificacao.js";
import { hojeBrasil } from "../assets/js/shared/tarefas.js";
import { lerMes, periodoPadrao, tempoPorServico } from "../assets/js/shared/tempo-servico.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const PRICING_BODY_LIMIT = 600000;

function validar(fn, doc) {
  try {
    return fn(doc);
  } catch (error) {
    throw new HttpError(error.message || "Dados inválidos.", 400);
  }
}
const revisao = (v, obrigatoria = true) => {
  if (!obrigatoria && (v === null || v === undefined)) return null;
  if (!Number.isSafeInteger(v) || v < 1) throw new HttpError("Revisão inválida.", 400);
  return v;
};

export function createPricingHandler({ env, fetchImpl = fetch, now = Date.now }) {
  return async (request) => {
    try {
      allow(request, ["GET", "POST"]);
      const body = request.method === "POST" ? await readWrite(request, PRICING_BODY_LIMIT) : null;
      const session = await readSession(request.headers.get("cookie"), env, now());
      if (!session) throw new HttpError("Sessão expirada. Entre novamente.", 401);
      const rpc = createDb(env, { fetchImpl, now }).actor(session);

      if (request.method === "GET") {
        const params = new URL(request.url).searchParams;
        const table = params.get("table");
        const history = params.get("history");
        // Tempo real por serviço: ?time=1[&from=AAAA-MM&to=AAAA-MM] (padrão: últimos 3 meses completos).
        if (params.get("time")) {
          const padrao = periodoPadrao(hojeBrasil(new Date(now())), Number(params.get("months")) === 6 ? 6 : 3);
          let de, ate;
          try {
            de = lerMes(params.get("from") || padrao.de, "Mês inicial");
            ate = lerMes(params.get("to") || padrao.ate, "Mês final");
          } catch (e) {
            throw new HttpError(e.message, 400);
          }
          if (ate < de) throw new HttpError("O mês final é anterior ao inicial.", 400);
          const d = await rpc("pricing_time_data", { p_from: de, p_to: ate });
          return json({ from: de.slice(0, 7), to: ate.slice(0, 7), result: tempoPorServico(d, d.services || []) });
        }
        if (table) {
          if (!UUID.test(table)) throw new HttpError("Tabela inválida.", 400);
          return json({ table: await rpc("pricing_get_table", { p_id: table }) });
        }
        if (history) {
          if (history !== "costs" && !UUID.test(history)) throw new HttpError("Histórico inválido.", 400);
          const entity = history === "costs" ? "costs" : "table";
          return json({ history: await rpc("pricing_history", { p_entity: entity, p_entity_id: history }) });
        }
        const geral = await rpc("pricing_overview");
        // Quem só vê a Precificação não recebe os itens de custo (salários), só o resultado.
        if (!geral.canEdit && geral.costs?.doc) {
          try {
            geral.costs.doc = resumirCustos(geral.costs.doc);
          } catch {
            geral.costs.doc = null;
          }
        }
        return json(geral);
      }

      if (body.action === "saveCosts") {
        const doc = validar(validarCustos, body.doc);
        if (doc.resumo) throw new HttpError("Estes são os custos resumidos: só quem edita a Precificação altera os custos.", 400);
        const r = await rpc("pricing_save_costs", { p_revision: revisao(body.revision), p_doc: doc });
        return json(r);
      }
      if (body.action === "saveTable") {
        const novo = body.id === null || body.id === undefined;
        if (!novo && (typeof body.id !== "string" || !UUID.test(body.id))) throw new HttpError("Tabela inválida.", 400);
        const name = typeof body.name === "string" ? body.name.trim() : "";
        if (!name || name.length > 120) throw new HttpError("Informe o nome da tabela (até 120 caracteres).", 400);
        const table = await rpc("pricing_save_table", {
          p_id: novo ? null : body.id,
          p_revision: novo ? null : revisao(body.revision),
          p_name: name,
          p_active: body.active !== false,
          p_doc: validar(validarTabela, body.doc),
        });
        return json({ table }, novo ? 201 : 200);
      }
      throw new HttpError("Ação inválida.", 400);
    } catch (error) {
      return errorResponse(error);
    }
  };
}
