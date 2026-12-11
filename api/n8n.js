// Chamadas do n8n: precisam do corpo exato (a assinatura é sobre ele), por isso esta rota usa a
// assinatura Web (Request → Response) em vez do adaptador req/res, que recebe o corpo já convertido.
import { createRoutes } from "../server/routes.js";

export async function POST(request) {
  try {
    const target = new URL(request.url);
    if (process.env.APP_ORIGIN) {
      const o = new URL(process.env.APP_ORIGIN);
      target.protocol = o.protocol;
      target.host = o.host;
    }
    const r = new Request(target, { method: "POST", headers: request.headers, body: await request.text() });
    return (await createRoutes({ env: process.env })(r)) || new Response("Not found", { status: 404 });
  } catch {
    console.error("ADMIN_API_FAILURE", { route: "/api/n8n" });
    return new Response("Serviço indisponível.", { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
