# Fintria Admin

Sistema interno da Fintria: precificação de BPO Financeiro, propostas, contratos e, mais adiante,
gestão de tarefas. Esta é a **estrutura base**: login, usuários, liberação de módulos por usuário,
banco de dados e implantação. Os módulos entram um a um sobre ela.

Endereços: **admin.fintria.com.br** (sistema) e **api.fintria.com.br/admin** (banco, via PostgREST).

## O que já funciona

- **Login individual** por e-mail e senha (bcrypt), cookie HttpOnly de até 12 h, sessão
  conferida no banco a cada chamada (sair, trocar senha ou ser desativado derruba a sessão na hora)
  e limite de tentativas (10 por e-mail a cada 15 min).
- **Senha provisória**: o admin cadastra a pessoa com uma senha gerada; no primeiro acesso ela cria a própria.
- **Usuários** (somente administradores): cadastrar, editar, desativar, definir senha provisória
  e liberar cada módulo com **Ver** ou **Editar**. Administradores acessam tudo.
- **Empresas** (migração 003): cadastro das empresas atendidas (CNPJ com letras incluso, busca de
  dados pelo CNPJ e pelo CEP), situação, prioridade, contrato, regime, contatos, contador, endereço,
  regras de faturamento, pasta no Google Drive e links; mensalidade com histórico de reajustes;
  equipe vinculada com responsável principal; progresso da implantação; importação e exportação CSV;
  exclusão com restauração e histórico de alterações.
- **Equipe** (em Usuários): papel (operador/gestor), visão das empresas (todas ou só as vinculadas),
  celular, salário (só admin vê), carga horária e se as horas contam na capacidade.
- **Tarefas** (migração 004): rotinas por empresa (diária, semanal, quinzenal, mensal por dia fixo,
  n-ésimo dia útil, último dia ou último dia útil, trimestral, semestral, anual) e tarefas avulsas;
  feriados nacionais calculados + cadastrados; concluir, reabrir com motivo, antecipar/adiar;
  abas Hoje · Empresas · Tempo · Relatórios · Configurações; "Hoje" separa as tarefas por empresa e
  junta as atrasadas da mesma rotina numa linha; empresa com abas Tarefas, Rotinas, Checklist,
  E-mails e Calendário;
  checklist de implantação copiado do padrão para cada empresa nova. Configurações (regras,
  feriados, tarefas padrão, checklist padrão) só para administradores e gestores.
- **Tempo e painel** (migração 005): cronômetro por empresa (iniciar ao entrar, pausar, trocar de
  empresa ou tarefa, finalizar), visível no menu; horários do servidor e uma sessão aberta por
  pessoa; cronômetro esquecido é encerrado e marcado para revisão; lançamento manual e ajustes com
  histórico; painel de empresas (tarefas, checklist, tempo do mês, média de 90 dias, quem está
  trabalhando) com filtros, colunas e atualização a cada 5 minutos; relatórios por empresa, por
  colaborador e de pausas, com exportação CSV.
- **Rentabilidade** (migração 006): receita do mês (mensalidades + avulsas) × gasto da operação
  (do Custo da hora ou informado no mês) → valor do minuto → gasto, resultado e margem por empresa;
  previsto (tempo do plano vendido) × real; capacidade e ocupação da equipe; interruptores para
  horas do admin e empresas suspensas/encerradas; tendência de 12 meses com projeção de 3,
  mais/menos rentáveis, empresas sem trabalho apontado e utilização por colaborador; simulador
  de novos clientes, equipe e custos; exportação CSV.
- **Apoio** (migração 007): por empresa (ou geral da Fintria), senhas salvas criptografadas no
  servidor (AES-256-GCM, chave `VAULT_KEY` só na Vercel), copiar sem exibir, exibir por 20 segundos,
  cada acesso registrado e histórico para administradores, senhas restritas a administradores e
  gerador de senha forte; anotações (com fixar no topo), atas de reunião (data, participantes,
  assunto, texto e link do arquivo) e links (inclusive os do cadastro e a pasta no Drive).
- **Relatórios** (Tarefas › Relatórios): cumprimento de prazos por empresa e por responsável,
  reaberturas com motivo e andamento dos checklists; exportação em Excel (.xlsx), CSV e
  impressão/PDF — o mesmo menu de exportação vale para Tempo e Rentabilidade.
- **Agenda** (migração 008): agenda geral e por empresa, em semana (com horários) ou mês;
  compromissos (dia inteiro ou com horário, vários dias, participantes, particular), tarefas e
  feriados no mesmo calendário; filtros por pessoa e empresa. Cada pessoa conecta o próprio
  Google Agenda: os compromissos em que participa vão para lá (e são atualizados ou apagados
  junto), e os eventos do Google aparecem na agenda dela. Acesso ao Google guardado cifrado.
- **Comunicações e avisos** (migração 009, com o n8n): cada empresa tem um endereço de
  recebimento (`docs+empresa@…`); os e-mails dos clientes viram comunicações pendentes no
  ambiente da empresa, com os anexos salvos no Google Drive, e podem ser marcadas como tratadas;
  remetentes bloqueados por empresa ou para todas. Avisos por e-mail de tarefa atribuída,
  reaberta e comunicação recebida, e resumo diário das atrasadas; cada pessoa escolhe em Minha
  conta. Fluxos do n8n prontos para importar em `n8n/`; configuração em `docs/n8n.md`.
- **Propostas e Contratos** (migração 010): proposta a partir da tabela de preço e do
  diagnóstico, com margens só para a equipe e link para o cliente escolher o plano; contrato a
  partir de modelos editáveis, assinado pelo cliente no link com código enviado por e-mail (n8n),
  com registro de nome, CPF, IP, data/hora e hash do texto. A assinatura cria ou ativa a empresa
  com a mensalidade. Proposta e contrato saem em PDF pela impressão do navegador.
- **Modo escuro**: automático (segue o aparelho), claro ou escuro, no menu e em Minha conta.
- **Precificação** (migração 002):
  - **Custo da hora**: custos mensais, reserva, capacidade (horas faturáveis) e margens →
    custo da hora, hora mínima, hora de venda e faturamento de equilíbrio.
  - **Tabelas de preço** por nicho: serviços × planos com tempo mensal, faixas de faturamento por
    regime tributário, critérios de complexidade (quantidade, sim/não, múltipla escolha) e extras.
    Cada item soma tempo (vira preço pela hora de venda) e/ou um valor fixo. Exportar/importar em JSON.
  - **Simulador**: responde o diagnóstico do cliente e vê o preço de cada plano, a margem e se ficou
    abaixo da hora mínima. Toda gravação tem controle de versão (conflito avisa) e histórico.
  - Quem tem só **Propostas** pode consultar (não editar) as tabelas.
- **Próximos módulos**: Propostas, Contratos e Tarefas aparecem como "em breve".
- **Auditoria** de login, saída, cadastro, edição e troca de senha (`adm_private.audit`).

## Arquitetura

Banco e chaves próprios:

| Camada | Onde | Arquivos |
|---|---|---|
| Interface | HTML + módulos JavaScript nativos, sem framework; esbuild só empacota para produção | `index.html`, `login.html`, `assets/` |
| API da aplicação | Funções da Vercel (`/api/*`) e middleware que protege as páginas | `api/`, `middleware.js`, `server/` |
| Banco | PostgreSQL (`fintria_admin`) exposto só por funções do schema `adm_api` via PostgREST | `database/` |

- O navegador só fala com `/api/*`. O backend assina um JWT de 60 s para o PostgREST, com o
  papel (`adm_identity_gateway` no login, `adm_authenticated` depois) e o id da sessão.
- As tabelas ficam em `adm_private`, sem acesso direto pela API. Cada função confere a sessão
  (`adm_private.actor()`), o perfil (`require_admin()`) e o módulo (`require_module('chave', escrita)`).
- Os servidores de desenvolvimento e da Vercel usam os mesmos handlers (`server/routes.js`).

## Desenvolvimento

Requisitos: Node.js 22+ e, para os testes de banco, Docker.

```bash
npm install
npm test          # testes unitários
npm run test:db   # sobe PostgreSQL 17 + PostgREST 14.15 descartáveis em Docker e testa tudo de ponta a ponta
npm run build     # gera dist/
npm run check     # os três acima
```

Para rodar a interface localmente contra um banco, crie `.env.local` a partir de `.env.example`
(com `DB_ALLOW_LOCAL_HTTP=true` se o PostgREST estiver em `http://127.0.0.1`) e use `npm run dev`.

## Implantação

Passo a passo completo (banco, PostgREST, Caddy, primeiro admin, Vercel e DNS):
[docs/implantacao.md](docs/implantacao.md). O plano das próximas fases está em [docs/roadmap.md](docs/roadmap.md).

## Como entra um módulo novo

1. Migração `database/migrations/NNN_<modulo>.sql`: tabelas em `adm_private`, funções em `adm_api`
   que começam com `adm_private.require_module('<chave>', <escrita?>)`, e
   `UPDATE adm_private.modules SET available = true WHERE key = '<chave>'`.
2. Rota em `server/` registrada em `server/routes.js` e um arquivo em `api/` para a Vercel.
3. Tela em `assets/js/ui/<modulo>.js`, registrada em `MODULOS` (`assets/js/ui/modulo.js`).
4. Testes em `tests/integration/` cobrindo quem pode ver e quem pode editar.
