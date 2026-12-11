// Fluxos do n8n (pasta n8n/): em dia com o gerador, ligações válidas, código JavaScript que compila
// e nenhuma chave dentro dos arquivos.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { gerarFluxos } from "../../scripts/n8n-fluxos.js";

const PASTA = new URL("../../n8n/", import.meta.url);
const gerados = gerarFluxos();
const AsyncFunction = (async () => {}).constructor;

test("os arquivos de n8n/ estão em dia com scripts/n8n-fluxos.js", () => {
  assert.deepEqual(readdirSync(PASTA).filter((f) => f.endsWith(".json")).sort(), Object.keys(gerados).sort());
  for (const [nome, texto] of Object.entries(gerados))
    assert.equal(readFileSync(new URL(nome, PASTA), "utf8"), texto, `${nome} desatualizado: rode node scripts/n8n-fluxos.js`);
});

for (const [nome, texto] of Object.entries(gerados)) {
  test(`fluxo ${nome}`, () => {
    const w = JSON.parse(texto);
    const nomes = new Set(w.nodes.map((n) => n.name));
    assert.equal(nomes.size, w.nodes.length, "nomes de nós repetidos");
    assert.equal(new Set(w.nodes.map((n) => n.id)).size, w.nodes.length, "ids repetidos");
    for (const [de, c] of Object.entries(w.connections)) {
      assert.ok(nomes.has(de), `ligação sai de nó inexistente: ${de}`);
      for (const saida of c.main) for (const alvo of saida) assert.ok(nomes.has(alvo.node), `ligação para nó inexistente: ${alvo.node}`);
    }
    // Todo nó, menos o gatilho, recebe alguma ligação.
    const recebem = new Set(Object.values(w.connections).flatMap((c) => c.main.flat().map((a) => a.node)));
    for (const n of w.nodes) if (!/trigger|webhook/i.test(n.type)) assert.ok(recebem.has(n.name), `nó solto: ${n.name}`);
    for (const n of w.nodes.filter((x) => x.type === "n8n-nodes-base.code")) assert.doesNotThrow(() => new AsyncFunction("$json", "$input", "$", n.parameters.jsCode), n.name);
    assert.ok(!w.nodes.some((n) => n.credentials), "credenciais não vão no arquivo");
    assert.ok(!/[0-9a-f]{64}/.test(texto), "parece haver uma chave no arquivo");
  });
}
