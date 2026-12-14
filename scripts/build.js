// Gera dist/ para a Vercel: páginas, estilos, fontes e o JavaScript da aplicação empacotado
// (nome com hash para cache longo). O código de servidor (server/, api/) não vai para dist/.
import { build } from "esbuild";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const dist = join(root, "dist");
await rm(dist, { recursive: true, force: true });
await mkdir(join(dist, "assets/fonts"), { recursive: true });
for (const f of ["index.html", "login.html", "cliente.html", "favicon.svg", "sw.js", "manifest.webmanifest"]) await cp(join(root, f), join(dist, f));
await cp(join(root, "assets/css"), join(dist, "assets/css"), { recursive: true });
await cp(join(root, "assets/img"), join(dist, "assets/img"), { recursive: true });
await cp(join(root, "assets/boot"), join(dist, "assets/boot"), { recursive: true });
for (const sub of ["latin", "latin-ext"])
  await cp(
    join(root, `node_modules/@fontsource-variable/inter/files/inter-${sub}-wght-normal.woff2`),
    join(dist, `assets/fonts/inter-${sub}-wght-normal.woff2`),
  );
await cp(join(root, "node_modules/@fontsource-variable/inter/LICENSE"), join(dist, "assets/fonts/LICENSE-inter.txt"));

const result = await build({
  entryPoints: [join(root, "assets/js/main.js"), join(root, "assets/js/login.js"), join(root, "assets/js/cliente.js")],
  outdir: join(dist, "assets/js/app"),
  bundle: true,
  splitting: true,
  format: "esm",
  minify: true,
  target: "es2022",
  entryNames: "[name]-[hash]",
  chunkNames: "chunk-[hash]",
  metafile: true,
  legalComments: "none",
});
const saida = (entrada) => {
  const nome = Object.entries(result.metafile.outputs).find(([, o]) => o.entryPoint === entrada)?.[0];
  if (!nome) throw new Error(`Pacote não gerado: ${entrada}`);
  return "/" + nome.slice(nome.indexOf("assets/"));
};
for (const [pagina, entrada, original] of [
  ["index.html", "assets/js/main.js", "/assets/js/main.js"],
  ["login.html", "assets/js/login.js", "/assets/js/login.js"],
  ["cliente.html", "assets/js/cliente.js", "/assets/js/cliente.js"],
]) {
  let html = await readFile(join(dist, pagina), "utf8");
  const tag = `<script type="module" src="${original}"></script>`;
  if (!html.includes(tag)) throw new Error(`Entrada ${original} não encontrada em ${pagina}.`);
  html = html.replace(tag, `<script type="module" src="${saida(entrada)}"></script>`);
  await writeFile(join(dist, pagina), html);
}
console.log("Publicação preparada em dist/.");
