// Sobe PostgreSQL 17 + PostgREST 14.15 descartáveis em Docker (rede e nomes aleatórios),
// aplica as migrações e cria um admin de teste. Só o PostgREST publica porta, em 127.0.0.1.
// Não toca em nenhum container ou serviço existente.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import bcrypt from "bcryptjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
export const PG_IMAGE = "postgres:17-alpine";
export const PGRST_IMAGE = "postgrest/postgrest:v14.15";

function docker(args, input) {
  const r = spawnSync("docker", args, { input, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`docker ${args[0]} falhou: ${r.stderr || r.stdout}`);
  return r.stdout.trim();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// senhaProvisoria: false (padrão) desliga a troca obrigatória da senha provisória, para os testes
// usarem os usuários que criam sem trocar a senha; só os testes dessa regra ligam.
export async function startDb({ adminEmail = "admin@teste.local", adminPassword = "SenhaAdmin123", senhaProvisoria = false } = {}) {
  const id = randomBytes(4).toString("hex");
  const network = `fa-test-${id}`;
  const pg = `fa-pg-${id}`;
  const api = `fa-pgrst-${id}`;
  const jwtSecret = randomBytes(32).toString("hex");
  const authPassword = randomBytes(16).toString("hex");
  const containers = [];
  const stop = () => {
    for (const c of containers) spawnSync("docker", ["rm", "-fv", c], { stdio: "ignore" });
    spawnSync("docker", ["network", "rm", network], { stdio: "ignore" });
  };
  try {
    docker(["network", "create", network]);
    docker(["run", "-d", "--name", pg, "--network", network, "-e", "POSTGRES_PASSWORD=local-test-only", "-e", "POSTGRES_DB=fintria_admin", PG_IMAGE]);
    containers.push(pg);
    for (let i = 0; ; i++) {
      // pg_isready responde antes do fim da inicialização; confirmar com uma consulta real.
      const r = spawnSync("docker", ["exec", pg, "psql", "-U", "postgres", "-d", "fintria_admin", "-tAc", "select 1"], { encoding: "utf8" });
      if (r.status === 0 && r.stdout.trim() === "1") break;
      if (i > 120) throw new Error("PostgreSQL não iniciou.");
      await sleep(500);
    }
    const psql = (sql, vars = {}) =>
      docker(
        ["exec", "-i", pg, "psql", "-U", "postgres", "-d", "fintria_admin", "-v", "ON_ERROR_STOP=1", "-qtA", ...Object.entries(vars).flatMap(([k, v]) => ["-v", `${k}=${v}`])],
        sql,
      );
    const migrations = (await readdir(join(root, "database/migrations"))).filter((f) => f.endsWith(".sql")).sort();
    for (const f of migrations) psql(await readFile(join(root, "database/migrations", f), "utf8"));
    psql(`ALTER ROLE adm_authenticator PASSWORD '${authPassword}';`);
    if (!senhaProvisoria)
      psql(`CREATE FUNCTION adm_private.teste_sem_senha_provisoria() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.must_change_password := false; RETURN NEW; END $$;
        CREATE TRIGGER teste_sem_senha_provisoria BEFORE INSERT OR UPDATE ON adm_private.users FOR EACH ROW EXECUTE FUNCTION adm_private.teste_sem_senha_provisoria();`);
    psql(await readFile(join(root, "database/bootstrap-admin.sql"), "utf8"), {
      email: adminEmail,
      name: "Admin Teste",
      hash: await bcrypt.hash(adminPassword, 4),
    });
    docker([
      "run", "-d", "--name", api, "--network", network, "-p", "127.0.0.1::3000",
      "-e", `PGRST_DB_URI=postgres://adm_authenticator:${authPassword}@${pg}:5432/fintria_admin`,
      "-e", "PGRST_DB_SCHEMAS=adm_api",
      "-e", "PGRST_DB_ANON_ROLE=adm_anonymous",
      "-e", "PGRST_DB_PRE_REQUEST=adm_api.check_session",
      "-e", `PGRST_JWT_SECRET=${jwtSecret}`,
      "-e", "PGRST_JWT_AUD=fintria-admin-postgrest",
      PGRST_IMAGE,
    ]);
    containers.push(api);
    const port = docker(["port", api, "3000/tcp"]).split(":").at(-1);
    const apiUrl = `http://127.0.0.1:${port}`;
    for (let i = 0; ; i++) {
      try {
        const r = await fetch(`${apiUrl}/rpc/check_session`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
        if (r.status === 401) break;
      } catch {}
      if (i > 120) throw new Error("PostgREST não iniciou: " + spawnSync("docker", ["logs", api], { encoding: "utf8" }).stdout);
      await sleep(500);
    }
    return { apiUrl, jwtSecret, psql, stop, adminEmail, adminPassword };
  } catch (error) {
    stop();
    throw error;
  }
}

// Cliente HTTP simples com cookie, para conversar com o servidor da aplicação.
export function client(base) {
  let cookie = "";
  let device = ""; // cookie do aparelho guardado (verificação em duas etapas)
  const origin = new URL(base).origin;
  async function request(path, body, { method } = {}) {
    const r = await fetch(base + path, {
      method: method || (body ? "POST" : "GET"),
      redirect: "manual",
      headers: { ...(cookie || device ? { cookie: [cookie, device].filter(Boolean).join("; ") } : {}), ...(body ? { "Content-Type": "application/json", Origin: origin } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    for (const set of r.headers.getSetCookie()) {
      const valor = /Max-Age=0/.test(set) ? "" : set.split(";")[0];
      if (set.startsWith("fa_mfa_device=")) device = valor;
      else cookie = valor;
    }
    const text = await r.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {}
    return { status: r.status, data, headers: r.headers, text };
  }
  return {
    request,
    get cookie() {
      return cookie;
    },
    set cookie(v) {
      cookie = v;
    },
    get device() {
      return device;
    },
    set device(v) {
      device = v;
    },
    login: (email, password) => request("/api/auth", { action: "login", email, password }),
  };
}
