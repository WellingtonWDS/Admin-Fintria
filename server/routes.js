import { createAccountHandler } from "./account-api.js";
import { createAgendaHandler } from "./agenda-api.js";
import { createAuthHandler } from "./auth-api.js";
import { createCommsHandler } from "./comms-api.js";
import { createCompaniesHandler } from "./companies-api.js";
import { createContractsHandler } from "./contracts-api.js";
import { createCrmHandler } from "./crm-api.js";
import { createDeviceHandler } from "./device-api.js";
import { createGoogleHandler } from "./google-api.js";
import { enviarAvisos } from "./n8n.js";
import { createNotionHandler } from "./notion-api.js";
import { createHealthHandler } from "./health-api.js";
import { createContaAzulHandler } from "./contaazul-api.js";
import { createN8nHandler } from "./n8n-api.js";
import { createPricingHandler } from "./pricing-api.js";
import { createProfitHandler } from "./profit-api.js";
import { createProposalsHandler } from "./proposals-api.js";
import { createPublicHandler } from "./public-api.js";
import { createSupportHandler } from "./support-api.js";
import { createTasksHandler } from "./tasks-api.js";
import { createTimeHandler } from "./time-api.js";
import { createUsersHandler } from "./users-api.js";

// Novas rotas de módulos entram aqui e em API_PATHS (na Vercel, api/index.js atende todas).
export function createRoutes({ env, fetchImpl = fetch, now = Date.now }) {
  const deps = { env, fetchImpl, now };
  // Depois de uma gravação que pode gerar avisos (tarefa atribuída, reaberta, comunicação
  // levada a uma empresa), envia ao n8n o que estiver na fila.
  const comAvisos = (handler) => async (request) => {
    const r = await handler(request);
    if (request.method === "POST" && r.ok) await enviarAvisos(deps, 10);
    return r;
  };
  const routes = {
    "/api/auth": createAuthHandler(deps),
    "/api/account": createAccountHandler(deps),
    "/api/users": createUsersHandler(deps),
    "/api/pricing": createPricingHandler(deps),
    "/api/companies": createCompaniesHandler(deps),
    "/api/tasks": comAvisos(createTasksHandler(deps)),
    "/api/comms": comAvisos(createCommsHandler(deps)),
    "/api/n8n": createN8nHandler(deps),
    "/api/time": createTimeHandler(deps),
    "/api/profit": createProfitHandler(deps),
    "/api/support": createSupportHandler(deps),
    "/api/agenda": createAgendaHandler(deps),
    "/api/google": createGoogleHandler(deps),
    "/api/proposals": createProposalsHandler(deps),
    "/api/contracts": createContractsHandler(deps),
    "/api/public": createPublicHandler(deps),
    "/api/device": createDeviceHandler(deps),
    "/api/crm": comAvisos(createCrmHandler(deps)),
    "/api/notion": createNotionHandler(deps),
    "/api/health": createHealthHandler(deps),
    "/api/contaazul": createContaAzulHandler(deps),
  };
  return async (request) => {
    const handler = routes[new URL(request.url).pathname];
    return handler ? handler(request) : null;
  };
}

export const API_PATHS = ["/api/auth", "/api/account", "/api/users", "/api/pricing", "/api/companies", "/api/tasks", "/api/time", "/api/profit", "/api/support", "/api/agenda", "/api/google", "/api/comms", "/api/n8n", "/api/proposals", "/api/contracts", "/api/public", "/api/device", "/api/crm", "/api/notion", "/api/health", "/api/contaazul"];
