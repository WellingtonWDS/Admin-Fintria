// /api/notion — busca na Base de Conhecimento da Fintria no Notion (só leitura).
// GET ?q=texto   → { configured, results: [{ title, url, editedAt }] }  (sem q: só diz se está configurada)
// A integração do Notion (NOTION_TOKEN) só enxerga as páginas compartilhadas com ela: compartilhe
// apenas a Base de Conhecimento. Ficam só as páginas de conteúdo (dentro de outra página); linhas de
// bancos de dados (como os antigos Tarefas, Clientes e Reuniões) não entram.
import { createDb } from "./db.js";
import { HttpError, allow, errorResponse, json } from "./http.js";
import { readSession } from "./session.js";

const SEARCH_URL = "https://api.notion.com/v1/search";

export function tituloDaPagina(p) {
  const prop = Object.values(p?.properties || {}).find((x) => x?.type === "title");
  return (prop?.title || []).map((t) => t?.plain_text || "").join("").trim();
}

// Só endereços do Notion viram link na tela.
export function linkDoNotion(u) {
  try {
    const url = new URL(u);
    return url.protocol === "https:" && /(^|\.)notion\.(so|site|com)$/.test(url.hostname) ? url.href : null;
  } catch {
    return null;
  }
}

export function resultadosDaBusca(corpo) {
  return (Array.isArray(corpo?.results) ? corpo.results : [])
    .filter((p) => p?.object === "page" && !p.archived && !p.in_trash && p.parent?.type === "page_id")
    .map((p) => ({ title: tituloDaPagina(p), url: linkDoNotion(p.url), editedAt: p.last_edited_time || null }))
    .filter((p) => p.title && p.url);
}

export function createNotionHandler({ env, fetchImpl = fetch, now = Date.now }) {
  return async (request) => {
    try {
      allow(request, ["GET"]);
      const session = await readSession(request.headers.get("cookie"), env, now());
      if (!session) throw new HttpError("Sessão expirada. Entre novamente.", 401);
      await createDb(env, { fetchImpl, now }).actor(session)("get_identity"); // usuário ativo
      const q = (new URL(request.url).searchParams.get("q") || "").trim();
      if (!env.NOTION_TOKEN || !q) return json({ configured: !!env.NOTION_TOKEN, results: [] });
      if (q.length < 2 || q.length > 100) throw new HttpError("Digite de 2 a 100 letras para buscar.", 400);
      let r;
      try {
        r = await fetchImpl(SEARCH_URL, {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(8000),
          headers: { Authorization: `Bearer ${env.NOTION_TOKEN}`, "Notion-Version": "2022-06-28", "Content-Type": "application/json" },
          body: JSON.stringify({ query: q, filter: { property: "object", value: "page" }, page_size: 30 }),
        });
      } catch {
        throw new HttpError("O Notion não respondeu. Tente de novo.", 502);
      }
      if (r.status === 401) throw new HttpError("O Notion recusou a chave da integração (NOTION_TOKEN).", 502);
      if (!r.ok) throw new HttpError("O Notion não conseguiu fazer a busca agora. Tente de novo.", 502);
      return json({ configured: true, results: resultadosDaBusca(await r.json()).slice(0, 20) });
    } catch (e) {
      return errorResponse(e);
    }
  };
}
