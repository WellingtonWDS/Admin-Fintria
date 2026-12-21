import { test } from "node:test";
import assert from "node:assert/strict";
import { CAMPOS, listaDocumentos, validarHandoff } from "../../assets/js/shared/handoff.js";

test("ficha de handoff: rascunho, envio e opções", () => {
  const r = validarHandoff({ clienteNome: "  Ana  ", valorMensal: "1.200,50", motivos: ["visao", "visao", "fiscal"] });
  assert.equal(r.clienteNome, "Ana");
  assert.equal(r.valorMensal, 1200.5);
  assert.deepEqual(r.motivos, ["visao", "fiscal"]);
  assert.equal(Object.keys(r).length >= CAMPOS.length, true);
  assert.throws(() => validarHandoff({}, { enviar: true }), /Preencha/);
  assert.throws(() => validarHandoff({ porte: "gigante" }), /opção inválida/);
  assert.throws(() => validarHandoff({ motivos: ["visao", "fiscal", "contador"], motivosOutro: "Indicação" }), /até 3/);
  assert.throws(() => validarHandoff({ nfEmitidas: 2.5 }), /número inválido/);
  assert.throws(() => validarHandoff({ decisorEmail: "nao-e-email" }), /e-mail inválido/);
  assert.deepEqual(listaDocumentos("• Cartão CNPJ\n\n- Extratos \n"), ["Cartão CNPJ", "Extratos"]);
});
