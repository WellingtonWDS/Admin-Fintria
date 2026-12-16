// /api/companies — módulo Empresas.
// GET: lista (?deleted=1 inclui excluídas); ?id=<uuid>: ficha; ?history=<uuid>: histórico;
//      ?cnpj=<cnpj> e ?cep=<cep>: consulta pública para preencher o cadastro.
// POST {action:"save", id?, revision?, company} | {action:"delete", id, revision} |
//      {action:"restore", id} | {action:"import", items:[{line, company}]}.
// Os dados são validados aqui (assets/js/shared/empresas.js); o banco confere permissão,
// escopo (empresas vinculadas), revisão e CNPJ/CPF repetido.
import { createDb } from "./db.js";
import { HttpError, allow, errorResponse, json, readWrite } from "./http.js";
import { readSession } from "./session.js";
import { cnpjValido, normalizarCnpj, validarEmpresa } from "../assets/js/shared/empresas.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const COMPANIES_BODY_LIMIT = 1000000;

function validar(dados) {
  try {
    return validarEmpresa(dados);
  } catch (error) {
    throw new HttpError(error.message || "Dados inválidos.", 400);
  }
}
function id(v) {
  if (typeof v !== "string" || !UUID.test(v)) throw new HttpError("Empresa inválida.", 400);
  return v;
}
function revisao(v) {
  if (!Number.isSafeInteger(v) || v < 1) throw new HttpError("Revisão inválida.", 400);
  return v;
}
const str = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");

async function buscarJson(fetchImpl, url) {
  let r;
  try {
    r = await fetchImpl(url, { headers: { Accept: "application/json", "User-Agent": "FintriaAdmin/1.0" }, redirect: "error", signal: AbortSignal.timeout(6000) });
  } catch {
    throw new HttpError("Consulta indisponível no momento. Preencha manualmente.", 503);
  }
  if (r.status === 404 || r.status === 400) return null;
  if (!r.ok) throw new HttpError("Consulta indisponível no momento. Preencha manualmente.", 503);
  try {
    return await r.json();
  } catch {
    throw new HttpError("Consulta indisponível no momento. Preencha manualmente.", 503);
  }
}

// Dados públicos do CNPJ (base da Receita Federal): BrasilAPI e, se ela falhar ou recusar
// (bloqueia às vezes os servidores da Vercel), a CNPJ.ws.
export async function consultarCnpj(fetchImpl, valor) {
  const c = normalizarCnpj(valor);
  if (!cnpjValido(c)) throw new HttpError("CNPJ inválido.", 400);
  if (/[A-Z]/.test(c)) throw new HttpError("A consulta automática ainda não atende CNPJ com letras. Preencha manualmente.", 400);
  let erro = null;
  for (const [url, ler] of [[`https://brasilapi.com.br/api/cnpj/v1/${c}`, daBrasilApi], [`https://publica.cnpj.ws/cnpj/${c}`, daCnpjWs]]) {
    try {
      const d = await buscarJson(fetchImpl, url);
      if (d && typeof d === "object" && d.razao_social) return ler(d);
    } catch (e) {
      erro = e;
    }
  }
  throw erro || new HttpError("CNPJ não encontrado na Receita Federal.", 404);
}

function montar({ legalName, tradeName, segment, mei, simples, situation, phone, email, cep, tipo, rua, number, complement, district, city, state }) {
  tipo = str(tipo, 40);
  rua = str(rua, 160);
  return {
    legalName: str(legalName, 200),
    tradeName: str(tradeName, 200),
    segment: str(segment, 120),
    taxRegime: mei ? "mei" : simples ? "simples" : null,
    situation: str(situation, 40),
    phone: str(phone, 20).replace(/\D/g, ""),
    email: str(email, 254).toLowerCase(),
    address: {
      cep: String(cep ?? "").replace(/\D/g, "").slice(0, 8),
      street: rua && tipo && !rua.toUpperCase().startsWith(tipo.toUpperCase()) ? `${tipo} ${rua}` : rua,
      number: str(number, 20),
      complement: str(complement, 100),
      district: str(district, 100),
      city: str(city, 100),
      state: str(state, 2).toUpperCase(),
    },
  };
}

const daBrasilApi = (d) =>
  montar({
    legalName: d.razao_social, tradeName: d.nome_fantasia, segment: d.cnae_fiscal_descricao,
    mei: d.opcao_pelo_mei === true, simples: d.opcao_pelo_simples === true, situation: d.descricao_situacao_cadastral,
    phone: d.ddd_telefone_1, email: d.email, cep: d.cep, tipo: d.descricao_tipo_de_logradouro, rua: d.logradouro,
    number: d.numero, complement: d.complemento, district: d.bairro, city: d.municipio, state: d.uf,
  });

const daCnpjWs = (d) => {
  const e = d.estabelecimento || {};
  return montar({
    legalName: d.razao_social, tradeName: e.nome_fantasia, segment: e.atividade_principal?.descricao,
    mei: d.simples?.mei === "Sim", simples: d.simples?.simples === "Sim", situation: e.situacao_cadastral,
    phone: `${e.ddd1 ?? ""}${e.telefone1 ?? ""}`, email: e.email, cep: e.cep, tipo: e.tipo_logradouro, rua: e.logradouro,
    number: e.numero, complement: e.complemento, district: e.bairro, city: e.cidade?.nome, state: e.estado?.sigla,
  });
};

export async function consultarCep(fetchImpl, valor) {
  const c = String(valor ?? "").replace(/\D/g, "");
  if (c.length !== 8) throw new HttpError("CEP inválido.", 400);
  const d = await buscarJson(fetchImpl, `https://viacep.com.br/ws/${c}/json/`);
  if (!d || d.erro) throw new HttpError("CEP não encontrado.", 404);
  return { cep: c, street: str(d.logradouro, 200), district: str(d.bairro, 100), city: str(d.localidade, 100), state: str(d.uf, 2).toUpperCase() };
}

export function createCompaniesHandler({ env, fetchImpl = fetch, now = Date.now }) {
  return async (request) => {
    try {
      allow(request, ["GET", "POST"]);
      const body = request.method === "POST" ? await readWrite(request, COMPANIES_BODY_LIMIT) : null;
      const session = await readSession(request.headers.get("cookie"), env, now());
      if (!session) throw new HttpError("Sessão expirada. Entre novamente.", 401);
      const rpc = createDb(env, { fetchImpl, now }).actor(session);

      if (request.method === "GET") {
        const p = new URL(request.url).searchParams;
        if (p.has("id")) return json({ company: await rpc("company_get", { p_id: id(p.get("id")) }) });
        if (p.has("history")) return json({ history: await rpc("company_history", { p_id: id(p.get("history")) }) });
        if (p.has("cnpj")) {
          await rpc("companies_check_edit");
          return json({ data: await consultarCnpj(fetchImpl, p.get("cnpj")) });
        }
        if (p.has("cep")) {
          await rpc("companies_check_edit");
          return json({ data: await consultarCep(fetchImpl, p.get("cep")) });
        }
        return json(await rpc("companies_overview", { p_include_deleted: p.get("deleted") === "1" }));
      }

      if (body.action === "save") {
        const novo = body.id === null || body.id === undefined;
        const company = await rpc("company_save", {
          p_id: novo ? null : id(body.id),
          p_revision: novo ? null : revisao(body.revision),
          p_doc: validar(body.company),
        });
        return json({ company }, novo ? 201 : 200);
      }
      if (body.action === "delete")
        return json({ company: await rpc("company_delete", { p_id: id(body.id), p_revision: revisao(body.revision) }) });
      if (body.action === "restore") return json({ company: await rpc("company_restore", { p_id: id(body.id) }) });
      if (body.action === "import") {
        if (!Array.isArray(body.items) || !body.items.length || body.items.length > 500)
          throw new HttpError("Envie de 1 a 500 empresas por importação.", 400);
        const items = body.items.map((it, i) => {
          const line = Number.isSafeInteger(it?.line) ? it.line : i + 2;
          try {
            return { line, doc: validarEmpresa(it?.company) };
          } catch (error) {
            throw new HttpError(`Linha ${line}: ${error.message}`, 400);
          }
        });
        return json(await rpc("companies_import", { p_items: items }));
      }
      throw new HttpError("Ação inválida.", 400);
    } catch (error) {
      return errorResponse(error);
    }
  };
}
