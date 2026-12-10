// Regras de senha: usadas na interface e no servidor (server/password-policy.js).
export const SENHA_MIN = 10;
export function validarSenha(senha) {
  if (typeof senha !== "string" || !senha) return "Informe a senha.";
  if (senha.length < SENHA_MIN) return `A senha precisa ter pelo menos ${SENHA_MIN} caracteres.`;
  // bcrypt considera só os primeiros 72 bytes.
  if (new TextEncoder().encode(senha).length > 72) return "A senha pode ter no máximo 72 bytes.";
  if (!/[A-Za-zÀ-ÿ]/.test(senha) || !/[0-9]/.test(senha)) return "Use letras e números na senha.";
  return null;
}
