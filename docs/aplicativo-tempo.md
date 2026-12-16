# Fintria Tempo — aplicativo de tempo para Windows (Fase 14)

Cronômetro do Fintria Admin fora do navegador. Fica no canto de baixo à direita da tela, logo
acima da barra de tarefas, com a empresa, a tarefa e o tempo correndo, e tem um ícone na
bandeja do sistema (perto do relógio).

## Para quem usa

1. Em **Minha conta › Aplicativo de tempo**, clique em **Baixar o aplicativo** e execute o
   arquivo `.exe`. A instalação é só para o seu usuário do Windows e não pede administrador.
2. Entre com o seu e-mail e a sua senha do Fintria Admin, mais o código do autenticador se
   você usa a verificação em duas etapas. Só é preciso entrar uma vez: o computador fica
   conectado.
3. O aplicativo abre junto com o Windows. Isso pode ser desligado em Configurações.

| O que fazer | Como |
|---|---|
| Iniciar ou trocar de empresa ou tarefa | Clique em **⌃** na barra (ou **Ctrl+Alt+T**), busque e clique |
| Pausar ou retomar | Botão na barra ou **Ctrl+Alt+P** |
| Recolher a barra | Botão **–**: fica só o tempo; clique nele para voltar |
| Fechar o dia | Painel › **Fechar o dia** (abre no navegador) |
| Esconder a barra | Menu do ícone na bandeja |

- **Sem internet:** o tempo continua sendo contado no computador. Quando a conexão volta, o
  aplicativo envia tudo sozinho. Se parte desse tempo coincidir com tempo já registrado (pelo
  navegador, por exemplo), só a parte livre entra, e o aplicativo avisa.
- **Tempo sem uso:** com o cronômetro correndo, se o teclado e o mouse ficarem parados (padrão:
  10 min) ou o computador for suspenso, o aplicativo pergunta, na volta, se esse tempo conta.
  As respostas possíveis são "Conta", "Descartar" ou "Descartar e parar".
- **Lembretes:** os mesmos de Minha conta (sem cronômetro, cronômetro longo, fechar o dia)
  aparecem como aviso do Windows, mesmo sem avisos ativados no navegador.
- **Sugestão pela janela (opcional, desligada por padrão):** se o título da janela em uso tiver
  o nome de uma empresa da sua equipe (no ERP ou numa planilha, por exemplo), a barra oferece
  trocar para ela. O título é analisado só no seu computador e nada é enviado.
- **Desconectar:** pelo painel (Configurações › Desconectar este computador) ou em Minha conta ›
  Computadores conectados. Trocar a senha desconecta todos os computadores.

## Como funciona

- **Pasta:** `desktop/` ([Tauri 2](https://tauri.app)). A parte nativa está em
  `src-tauri/src/lib.rs` (bandeja, atalhos, chave no Gerenciador de Credenciais do Windows,
  tempo sem uso, título da janela). A tela está em `src/`, em HTML e JavaScript sem
  dependências. As regras de tempo sem internet e da sugestão ficam em `src/logica.js`, com
  testes em `tests/unit/desktop-logica.test.mjs`.
- **Servidor (migração 024):**
  - `/api/device` faz o login do aparelho, renova o token e entrega os lembretes.
  - `/api/time` e `/api/tasks` aceitam `Authorization: Bearer`.
  - O banco guarda só o SHA-256 da chave de cada computador.
- **Endereço do servidor:** `https://admin.fintria.com.br`. Em Configurações › Avançado, dá para
  apontar para um servidor local de testes.

## Gerar uma versão

1. Atualize a versão em `desktop/src-tauri/tauri.conf.json`, `desktop/src-tauri/Cargo.toml`,
   `desktop/package.json` e na constante `VERSAO` de `desktop/src/app.js`.
2. Crie e envie a tag:

```bash
git tag tempo-v0.1.0
```

```bash
git push origin tempo-v0.1.0
```

3. O GitHub Actions (fluxo "Aplicativo de tempo (Windows)") gera o instalador e publica em
   **Releases**. O link de Minha conta sempre aponta para a versão mais recente. O fluxo também
   pode ser rodado pelo botão "Run workflow" na aba Actions.

### Assinatura do instalador (recomendado)

Sem assinatura, o Windows mostra o aviso "O Windows protegeu o computador" na primeira
instalação. A pessoa passa por ele em "Mais informações › Executar assim mesmo". Para tirar o
aviso, é preciso um **certificado de assinatura de código**, comprado de uma autoridade
certificadora (o certificado OV é o mais barato), em arquivo `.pfx`. Depois:

- Em GitHub › Settings › Secrets and variables › Actions › **Secrets**, crie:
  - `WINDOWS_CERTIFICATE`: o conteúdo do `.pfx` em base64. No PowerShell:
    `[Convert]::ToBase64String([IO.File]::ReadAllBytes("certificado.pfx"))`.
  - `WINDOWS_CERTIFICATE_PASSWORD`: a senha do `.pfx`.
- Gere uma versão nova. O fluxo assina sozinho quando esses segredos existem.

Os certificados emitidos hoje costumam vir num token físico ou na nuvem, não em `.pfx`. Nesse
caso, o passo de assinatura do fluxo precisa ser trocado pela ferramenta do emissor (por
exemplo, Azure Trusted Signing). Peça o ajuste quando tiver o certificado.

### Atualização automática (opcional)

O aplicativo procura uma versão nova ao abrir e a cada 6 horas. Quando encontra, o painel mostra
"Atualizar agora". Para ligar isso:

1. No seu computador, gere o par de chaves de atualização:

```bash
cd desktop && npx tauri signer generate -w fintria-tempo.key
```

2. No GitHub (Settings › Secrets and variables › Actions):
   - **Secrets**: `TAURI_SIGNING_PRIVATE_KEY` com o conteúdo do arquivo `fintria-tempo.key`, e
     `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` com a senha escolhida.
   - **Variables**: `TAURI_UPDATER_PUBKEY` com o conteúdo do arquivo `fintria-tempo.key.pub`.
3. Guarde o arquivo `.key` fora do repositório. Sem ele, as versões já instaladas não aceitam
   atualizações novas.
4. As versões geradas a partir daí publicam o `latest.json`, que o aplicativo consulta. Quem
   instalou uma versão anterior à configuração precisa instalar a próxima manualmente uma vez.

## Desenvolvimento

Pré-requisitos: [Rust](https://rustup.rs) e, no Windows, o WebView2 (já vem no Windows 10/11).

```bash
cd desktop && npm install && npm run dev
```

Para usar um servidor local, rode `npm run dev` na raiz (porta 4173). No painel do aplicativo,
em Configurações › Avançado, informe `http://127.0.0.1:4173`.

Pendente para depois: versão para macOS. O código já é multiplataforma; falta o ícone de barra
de menus, a assinatura da Apple e o fluxo de compilação.
