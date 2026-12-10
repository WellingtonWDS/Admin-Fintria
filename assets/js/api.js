// Chamadas à API da própria aplicação (/api/*). Sessão vencida leva ao login.
export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

export function irParaLogin() {
  location.replace("/login.html?next=" + encodeURIComponent(location.pathname + location.hash));
}

export async function api(path, body) {
  let response;
  try {
    response = await fetch(path, {
      method: body ? "POST" : "GET",
      credentials: "same-origin",
      headers: body ? { "Content-Type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError("Sem conexão com o servidor. Tente novamente.", 0);
  }
  const data = await response.json().catch(() => null);
  if (response.status === 401) {
    irParaLogin();
    throw new ApiError(data?.error || "Sessão expirada.", 401);
  }
  if (!response.ok) throw new ApiError(data?.error || "Não foi possível concluir. Tente novamente.", response.status);
  return data;
}
