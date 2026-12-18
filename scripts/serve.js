// Servidor local: mesmas rotas /api/* e a mesma proteção de páginas da Vercel.
// Uso: npm run dev (lê .env.local, se existir). Sem AUTH_SESSION_SECRET, gera uma temporária.
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { guard } from "../server/guard.js";
import { API_PATHS, createRoutes } from "../server/routes.js";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
};

export function createDevServer({ root = projectRoot, env = process.env, now = Date.now, fetchImpl = fetch } = {}) {
  const routes = createRoutes({ env, now, fetchImpl });
  return createServer(async (req, res) => {
    try {
      const incoming = new URL(req.url, "http://local");
      const url = new URL(env.APP_ORIGIN || `http://${req.headers.host}`);
      url.pathname = incoming.pathname;
      url.search = incoming.search;
      const body =
        req.method === "POST"
          ? await new Promise((ok, fail) => {
              const chunks = [];
              let size = 0;
              req.on("data", (c) => {
                size += c.length;
                if (size > 1048576) fail(Object.assign(new Error("too large"), { status: 413 }));
                else chunks.push(c);
              });
              req.on("end", () => ok(Buffer.concat(chunks)));
              req.on("error", fail);
            })
          : undefined;
      const request = new Request(url, { method: req.method, headers: req.headers, body });
      const pathname = decodeURIComponent(url.pathname);
      let response = API_PATHS.includes(pathname) ? await routes(request) : await guard(request, env, now());
      if (!response && pathname.startsWith("/api/")) response = new Response("Not found", { status: 404 });
      if (response) {
        const headers = Object.fromEntries(response.headers);
        const cookies = response.headers.getSetCookie();
        if (cookies.length) headers["set-cookie"] = cookies;
        res.writeHead(response.status, headers);
        return res.end(Buffer.from(await response.arrayBuffer()));
      }
      let file = resolve(root, "." + (pathname === "/" ? "/index.html" : pathname));
      // Fontes vêm do pacote npm, como no build.
      if (pathname.startsWith("/assets/fonts/"))
        file = resolve(root, "node_modules/@fontsource-variable/inter/files", pathname.split("/").pop());
      const permitido =
        ["/", "/index.html", "/login.html", "/cliente.html", "/favicon.svg", "/sw.js", "/manifest.webmanifest"].includes(pathname) || pathname.startsWith("/assets/");
      if (!permitido || pathname.split("/").some((p) => p.startsWith(".")) || !file.startsWith(resolve(root) + sep))
        return res.writeHead(404).end("Not found");
      if (!(await stat(file).catch(() => null))?.isFile()) return res.writeHead(404).end("Not found");
      res.writeHead(200, { "Content-Type": TYPES[extname(file)] || "application/octet-stream", "Cache-Control": "no-store" });
      res.end(await readFile(file));
    } catch (error) {
      res.writeHead(error.status || 500).end(error.status ? "Requisição muito grande." : "Erro interno.");
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const env = { ...process.env };
  if (!env.AUTH_SESSION_SECRET) env.AUTH_SESSION_SECRET = randomBytes(32).toString("hex");
  const port = Number(env.PORT) || 4173;
  createDevServer({ env }).listen(port, "127.0.0.1", () => console.log(`Admin Fintria em http://127.0.0.1:${port}`));
}
