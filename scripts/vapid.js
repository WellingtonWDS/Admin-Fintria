// Gera o par de chaves VAPID dos avisos no navegador (Web Push).
// Uso: npm run vapid — copie as duas linhas para as variáveis da Vercel (Production).
import { generateKeyPairSync } from "node:crypto";

const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const pub = publicKey.export({ format: "jwk" });
const priv = privateKey.export({ format: "jwk" });
const bruta = Buffer.concat([Buffer.from([4]), Buffer.from(pub.x, "base64url"), Buffer.from(pub.y, "base64url")]).toString("base64url");
console.log(`VAPID_PUBLIC_KEY=${bruta}`);
console.log(`VAPID_PRIVATE_KEY=${priv.d}`);
console.log("VAPID_SUBJECT=mailto:seu-email@fintria.com.br   (troque pelo e-mail de contato)");
