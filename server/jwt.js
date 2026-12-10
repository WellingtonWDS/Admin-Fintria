// JWT HS256 assinado com Web Crypto (funciona na Vercel e no Node 22 sem dependências).
const encoder = new TextEncoder();
const base64url = (bytes) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");

export async function hmacKey(secret, uses) {
  if (typeof secret !== "string" || secret.length < 32) throw new Error("Chave não configurada");
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, uses);
}

export async function signJwt(payload, secret) {
  const value = `${base64url(encoder.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })))}.${base64url(encoder.encode(JSON.stringify(payload)))}`;
  const signature = await crypto.subtle.sign("HMAC", await hmacKey(secret, ["sign"]), encoder.encode(value));
  return `${value}.${base64url(signature)}`;
}

export { base64url };
