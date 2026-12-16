// Gera tauri.ci.json no GitHub Actions com o que estiver configurado no repositório:
//  • WINDOWS_CERT_THUMBPRINT (do certificado importado no passo anterior): assina o instalador;
//  • TAURI_UPDATER_PUBKEY (variável do repositório, chave pública) com o segredo
//    TAURI_SIGNING_PRIVATE_KEY: gera os arquivos da atualização automática (latest.json).
// Sem eles, o instalador sai sem assinatura e o aplicativo não se atualiza sozinho.
import { writeFileSync } from "node:fs";

const cfg = { bundle: { windows: {} }, plugins: {} };
const digital = process.env.WINDOWS_CERT_THUMBPRINT?.trim();
if (digital) {
  Object.assign(cfg.bundle.windows, { certificateThumbprint: digital, digestAlgorithm: "sha256", timestampUrl: "http://timestamp.digicert.com" });
}
const pub = process.env.TAURI_UPDATER_PUBKEY?.trim();
if (pub && process.env.TAURI_SIGNING_PRIVATE_KEY) {
  cfg.bundle.createUpdaterArtifacts = true;
  cfg.plugins.updater = { pubkey: pub };
}
writeFileSync(new URL("../tauri.ci.json", import.meta.url), JSON.stringify(cfg, null, 2));
console.log(`Assinatura de código: ${digital ? "sim" : "não"}; atualização automática: ${cfg.bundle.createUpdaterArtifacts ? "sim" : "não"}.`);
