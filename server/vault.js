// Cofre de senhas: AES-256-GCM no servidor. O banco guarda só o texto cifrado.
// VAULT_KEY: 32 bytes em base64 (gerar com `openssl rand -base64 32`), só na Vercel.
// VAULT_KEY_PREVIOUS (opcional): a chave anterior, para ler senhas gravadas antes de uma troca;
// cada senha é cifrada de novo com a chave atual quando for alterada.
//
// Formato: "<id da chave>:<iv>.<tag>.<texto>" (base64url). O id da chave são os 8 primeiros
// caracteres do SHA-256 da chave: identifica qual chave usar sem revelá-la. O id do registro
// entra como dado associado (AAD): um texto cifrado copiado para outro registro não abre.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { HttpError } from "./http.js";

export const SECRET_MAX = 500;

function lerChave(valor) {
  if (typeof valor !== "string" || !valor.trim()) return null;
  const k = Buffer.from(valor.trim(), "base64");
  if (k.length !== 32) return { invalida: true };
  return { id: createHash("sha256").update(k).digest("base64url").slice(0, 8), k };
}

export function createVault(env) {
  const atual = lerChave(env.VAULT_KEY);
  const anterior = lerChave(env.VAULT_KEY_PREVIOUS);
  const chaves = [atual, anterior].filter((c) => c && !c.invalida);
  const pronto = () => {
    if (!atual) throw new HttpError("O cofre de senhas não está configurado (variável VAULT_KEY na Vercel).", 503);
    if (atual.invalida) throw new HttpError("A chave do cofre de senhas (VAULT_KEY) é inválida: use 32 bytes em base64.", 503);
  };
  return {
    configurado: !!atual && !atual.invalida,
    cifrar(texto, id) {
      pronto();
      const iv = randomBytes(12);
      const c = createCipheriv("aes-256-gcm", atual.k, iv);
      c.setAAD(Buffer.from(id));
      const corpo = Buffer.concat([c.update(texto, "utf8"), c.final()]);
      return `${atual.id}:${[iv, c.getAuthTag(), corpo].map((b) => b.toString("base64url")).join(".")}`;
    },
    decifrar(cifra, id) {
      pronto();
      const [kid, resto = ""] = String(cifra).split(":");
      const chave = chaves.find((c) => c.id === kid);
      if (!chave) throw new HttpError("Esta senha foi gravada com outra chave do cofre. Peça a um administrador para conferir VAULT_KEY_PREVIOUS.", 503);
      const [iv, tag, corpo] = resto.split(".").map((p) => Buffer.from(p || "", "base64url"));
      try {
        const d = createDecipheriv("aes-256-gcm", chave.k, iv);
        d.setAAD(Buffer.from(id));
        d.setAuthTag(tag);
        return Buffer.concat([d.update(corpo), d.final()]).toString("utf8");
      } catch {
        throw new HttpError("Não foi possível abrir esta senha: o conteúdo cifrado não confere.", 500);
      }
    },
  };
}
