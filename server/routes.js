import { createAccountHandler } from "./account-api.js";
import { createAgendaHandler } from "./agenda-api.js";
import { createAuthHandler } from "./auth-api.js";
import { createCompaniesHandler } from "./companies-api.js";
import { createGoogleHandler } from "./google-api.js";
import { createPricingHandler } from "./pricing-api.js";
import { createProfitHandler } from "./profit-api.js";
import { createSupportHandler } from "./support-api.js";
import { createTasksHandler } from "./tasks-api.js";
import { createTimeHandler } from "./time-api.js";
import { createUsersHandler } from "./users-api.js";

// Novas rotas de módulos entram aqui (e ganham um arquivo em api/ para a Vercel).
export function createRoutes({ env, fetchImpl = fetch, now = Date.now }) {
  const deps = { env, fetchImpl, now };
  const routes = {
    "/api/auth": createAuthHandler(deps),
    "/api/account": createAccountHandler(deps),
    "/api/users": createUsersHandler(deps),
    "/api/pricing": createPricingHandler(deps),
    "/api/companies": createCompaniesHandler(deps),
    "/api/tasks": createTasksHandler(deps),
    "/api/time": createTimeHandler(deps),
    "/api/profit": createProfitHandler(deps),
    "/api/support": createSupportHandler(deps),
    "/api/agenda": createAgendaHandler(deps),
    "/api/google": createGoogleHandler(deps),
  };
  return async (request) => {
    const handler = routes[new URL(request.url).pathname];
    return handler ? handler(request) : null;
  };
}

export const API_PATHS = ["/api/auth", "/api/account", "/api/users", "/api/pricing", "/api/companies", "/api/tasks", "/api/time", "/api/profit", "/api/support", "/api/agenda", "/api/google"];
