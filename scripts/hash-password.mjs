// Gera o hash bcrypt de uma senha para o bootstrap do primeiro administrador.
// Uso: node scripts/hash-password.mjs   (a senha é digitada sem aparecer na tela)
// Ou:  echo -n 'senha' | node scripts/hash-password.mjs
import bcrypt from "bcryptjs";
import { validarSenha } from "../server/password-policy.js";

async function lerSenha() {
  if (!process.stdin.isTTY) {
    let dados = "";
    for await (const parte of process.stdin) dados += parte;
    return dados.replace(/\r?\n$/, "");
  }
  process.stdout.write("Senha: ");
  process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.setEncoding("utf8");
  return new Promise((resolve) => {
    let senha = "";
    process.stdin.on("data", (ch) => {
      if (ch === "\r" || ch === "\n" || ch === "\u0004") {
        process.stdin.setRawMode(false);
        process.stdin.pause();
        process.stdout.write("\n");
        resolve(senha);
      } else if (ch === "\u0003") process.exit(130);
      else if (ch === "\u007f") senha = senha.slice(0, -1);
      else senha += ch;
    });
  });
}

const senha = await lerSenha();
const erro = validarSenha(senha);
if (erro) {
  console.error(erro);
  process.exit(1);
}
console.log(await bcrypt.hash(senha, 12));
