# Roadmap — Fintria Admin

Referência funcional: levantamento do PlayBPO (nov/2026). Nome, textos e visual são da Fintria.
Cada fase é publicada direto na `main`, com migração própria (3 comandos na VPS, ver
`docs/implantacao.md`) e testes (`npm run check`).

Situação: ✅ feito · 🔜 próxima · ⏳ planejada · 💤 fora do escopo por enquanto

## Visão

Um fluxo só, do preço à rentabilidade:

**Precificação → (Proposta → Contrato) → Empresa ativa → Tarefas e tempo → Rentabilidade**

A rentabilidade usa o custo da hora da Precificação e compara o **tempo previsto** no plano
vendido com o **tempo real** apontado no cronômetro.

## Fases

### ✅ Fase 0 — Base e Precificação
Login, usuários, módulos por usuário, auditoria (001). Custo da hora, tabelas de preço e
simulador (002).

### ✅ Fase 1 — Empresas e equipe (migração 003)
- **Equipe**: dados de colaborador no usuário — papel (gestor/operador), celular, salário
  (só admin vê), carga horária (padrão 220 h/mês), "contabilizar horas" e escopo de visão
  (todas as empresas ou só as vinculadas).
- **Cadastro de empresas** (módulo `empresas`): PJ/PF/estrangeira, CNPJ/CPF validado, razão
  social, nome fantasia, situação (Implantação, Ativa, Suspensa, Encerrada), prioridade,
  cliente desde, fim do contrato, regime tributário, segmento, endereço, observações.
- **Mensalidade com vigência** (histórico mês a mês, base da rentabilidade) e, opcionalmente,
  a tabela/plano da Precificação contratado (tempo previsto).
- Ficha em abas: dados, contatos, contador, regras de faturamento, links rápidos,
  pasta no Google Drive, operadores vinculados.
- **Vínculo empresa ↔ operador/gestor** e barra de progresso da implantação.
- Lista com busca, filtros, colunas e exportação CSV; importação por planilha (CSV).
- Busca de dados pelo CNPJ (BrasilAPI/Receita) e pelo CEP (ViaCEP), feitas pelo servidor.

### ✅ Fase 2 — Tarefas e checklists (migração 004)
- **Feriados**: nacionais calculados automaticamente (inclusive Carnaval, Sexta-feira Santa
  e Corpus Christi) + feriados próprios (estaduais, municipais, recesso).
- **Tarefas padrão**: biblioteca com prioridade, subitens, observações e ordem.
- **Rotinas por empresa**: a partir do padrão ou própria; responsável, prioridade, início e
  fim (vazio = sem fim). Repetição diária, semanal (dias escolhidos), quinzenal, mensal (dia
  fixo, n-ésimo dia útil, último dia, último dia útil), trimestral, semestral e anual.
- Ocorrências calculadas pela regra (sem rotina agendada); grava-se só o que acontece:
  concluir, reabrir (com motivo), antecipar, postergar.
- **Tarefa avulsa**; opção "diárias não ficam atrasadas".
- **Checklist padrão** (implantação) copiado para cada empresa nova; checklist da empresa
  com responsável, prazo e status.
- **Ambiente da empresa**: tarefas do dia e atrasadas, "Finalizar todas", checklist, calendário do mês.
- **Minhas tarefas**: visão do operador com todas as empresas dele.

### ✅ Fase 3 — Tempo e painel (migração 005)
- **Cronômetro** por empresa: iniciar ao entrar, pausar, finalizar; uma sessão aberta por
  pessoa, retomada se a aba fechar; horários gravados pelo servidor. Opção de tempo por tarefa.
- Sessões esquecidas abertas são encerradas e sinalizadas para revisão.
- **Ajuste de tempo**: lançamento manual, edição e exclusão com auditoria.
- **Painel de empresas**: cards (tarefas pendentes, checklists a fazer), tabela com tempo
  médio (90 dias), tarefas hoje/atrasadas, filtros, colunas ocultáveis, atualização a cada 5 min.
- Relatórios: tempo por empresa, por colaborador e pausas (aba Tempo, com exportação CSV).

### ✅ Fase 4 — Rentabilidade (migração 006)
- **Visão do mês**: receita (mensalidades + avulsas) × gasto da operação (puxado do Custo da
  hora ou informado) → valor do minuto → gasto e resultado por empresa.
- Capacidade produtiva: carga da equipe, horas trabalhadas, % de ocupação.
- Interruptores: horas do admin, empresas desativadas.
- **Previsto × real**: tempo do plano vendido × tempo apontado, por empresa.
- **Simulador** (novos clientes, equipe, custo) e **KPIs**: tendência 12 meses + projeção de
  3, mais/menos rentáveis, "sem trabalho apontado", utilização por colaborador.

### ✅ Fase 5 — Apoio e relatórios (migração 007)
- **Senhas salvas** criptografadas (AES-256-GCM no servidor, chave na Vercel — variável nova),
  copiar sem exibir, cada visualização auditada.
- Anotações, atas de reunião (data, participantes, assunto, texto, link do arquivo), links.
- Relatórios de tarefas, reaberturas e checklists; exportação CSV, XLSX e PDF (impressão).
- Modo escuro.

### ✅ Fase 6 — Agenda e Google Agenda (migração 008)
- Agenda geral e por empresa (semana/mês), compromissos e tarefas no mesmo calendário.
- Conexão de cada usuário com o Google Agenda: compromissos do sistema vão para o Google e
  eventos do Google aparecem na agenda. Exige projeto no Google Cloud (OAuth) e variáveis
  novas na Vercel; tokens guardados criptografados.

### ✅ Fase 7 — n8n: notificações e e-mail de recebimento (migração 009)
- **Saída**: o sistema chama um webhook do n8n (assinado) em eventos (tarefa atribuída,
  reaberta, checklist vencido); resumo diário de atrasadas disparado pelo n8n.
- **Entrada**: o n8n lê a caixa de recebimento, identifica a empresa pelo endereço
  (ex.: `docs+empresa@…`), salva anexos no Google Drive e registra uma **comunicação
  pendente** no ambiente da empresa. Lista de remetentes bloqueados por empresa.
- Feito: avisos na hora (tarefa atribuída, reaberta, comunicação recebida) com fila e novas
  tentativas; checklist vencido entra no resumo diário; aba Comunicações (geral e por empresa),
  bloqueio também para todas as empresas; preferências de aviso em Minha conta. Passo a passo
  do n8n em `docs/n8n.md`.

### ✅ Fase 8 — Propostas e Contratos (migração 010)
- Proposta a partir da tabela de preço e do diagnóstico do Simulador; PDF; link para o cliente.
- Contrato com modelo, dados da empresa e aceite eletrônico (identificação por e-mail com
  código via n8n, IP, data/hora e hash do documento). Aceite vira empresa ativa com mensalidade.
- Feito: módulos Propostas e Contratos; margens visíveis só para a equipe; preços congelados no
  envio; página do cliente (`cliente.html`) para escolher o plano, recusar e assinar; código de
  6 números por e-mail (10 minutos, 5 tentativas, 5 envios por hora); modelos editáveis com
  campos; impressão/PDF pelo navegador. O modelo que acompanha o sistema deve ser revisado por
  advogado antes do uso.
- Migração 016: novo modelo "BPO Financeiro — Condições Gerais e Anexo de Serviço" (Condições Gerais
  comuns a todos os serviços + anexo do BPO), com as decisões e pontos para o advogado em
  `docs/contrato-modelo.md`.
- Migração 017: modelo de contrato de projeto (valor único, etapas, aceitação de entregas, sem
  renovação), com anexo de Precificação; campos `{{projeto.valor}}` e `{{projeto.prazo}}`.

### ✅ Fase 9 — Tempo mais fácil de registrar (adesão ao cronômetro, migrações 011 a 013)
Objetivo: o registro de tempo sair do próprio trabalho, com o menor esforço possível.
- ✅ 9a (migração 011): barra de tempo fixa no topo de todas as telas (no celular, botão na
  barra superior) com iniciar/pausar/trocar/parar e o tempo do dia; seletor rápido com as
  tarefas de hoje, empresas recentes e busca; atalho tecla T; "Quanto levou?" ao concluir uma
  tarefa sem cronômetro (5/15/30/60 min ou outro valor, lançado terminando agora e ligado à
  tarefa); bloco "Meu tempo" no painel inicial (hoje e semana × jornada de referência =
  carga mensal ÷ 25) e "Equipe agora" para gestores.
- ✅ 9b (migração 012): "Fechar o dia" (aba em Tarefas, link na barra de tempo e no painel):
  horas registradas × jornada, linha do tempo do dia e sugestões prontas para confirmar e
  lançar de uma vez — compromissos da Agenda com empresa (só o horário ainda sem registro),
  tarefas concluídas sem tempo (15 min terminando na conclusão) e lacunas de 15 min ou mais
  (desmarcadas: podem ser pausa); período avulso. Até 62 dias para trás. No painel inicial,
  aviso pela manhã quando o último dia útil ficou com tempo faltando ou sugestões pendentes.
- ✅ 9c (migração 013): sistema instalável (PWA: manifesto, ícones, service worker só para
  avisos, sem cache) e lembretes de tempo no navegador (Web Push com VAPID, sem biblioteca
  externa): sem cronômetro no expediente (até 2/dia), cronômetro ligado há N horas (1 por
  cronômetro) e fechar o dia (1/dia, também por e-mail). O n8n chama a cada 15 min (fluxo 5);
  cada pessoa ativa por aparelho e ajusta expediente e limites em Minha conta.

### ✅ Tempo real por serviço (migração 015)
Objetivo: tirar do "achismo" o tempo de cada serviço nos planos da Precificação.
- Tarefas padrão (Tarefas › Configuração) e rotinas de cada empresa ligadas a um **serviço da
  precificação**; a rotina herda o serviço da tarefa padrão, ou escolhe outro.
- Precificação › **Tempo real**: tempo registrado nas tarefas somado por serviço, com média por
  empresa/mês (só os meses em que a empresa teve tempo no serviço), menor e maior média,
  detalhe por empresa, tarefas sem serviço, tempo fora de tarefas e cobertura (% do tempo
  ligado a um serviço).
- Editor da tabela de preço: botão "medido h:mm" em cada serviço de cada plano (média dos
  últimos 6 meses das empresas daquele plano; com *, de empresas de outros planos) que
  preenche o tempo com um clique.

### ✅ Valor de implantação (sem migração)
Objetivo: a implantação (cobrança única) sair da tabela de preço, como a mensalidade.
- Editor da tabela, em cada plano: tempo da implantação, valor fixo e % da mensalidade.
- Critérios com "Cobrança: na implantação" somam só na implantação (ex.: meses em atraso).
- Simulador mostra a implantação de cada plano com a composição e o custo estimado.
- Proposta: implantação calculada por plano (a parte em % acompanha o preço oferecido), com
  ajuste manual (0 = isenta); o cliente vê "+ implantação de R$ X" ou "Implantação isenta".
- Contrato gerado da proposta: Valor de implantação = implantação do plano + avulsos.

### ✅ 13º e férias rateados no honorário (sem migração)
Objetivo: cobrir o 13º e o 1/3 de férias da equipe sem honorário extra no fim do ano.
- Custo da hora: coluna "13º e férias" para marcar os salários CLT e parâmetros da provisão
  (13º 8,33%, 1/3 de férias 2,78% e encargos, padrão FGTS 8%).
- A provisão entra no custo mensal (e na reserva), logo no custo da hora e em todos os preços;
  a tela mostra quanto ela acumula em 12 meses.

### ✅ Tabelas de projeto (sem migração)
- Tabela de preço com "Modalidade de cobrança": mensal (padrão) ou projeto (valor único).
- Em projeto, o preço aparece "pelo projeto" (não "/mês") no simulador, na proposta, na página
  do cliente e no aceite; a implantação fica oculta.

### ✅ Preço mínimo e preço digitado no simulador (sem migração)
- Card de cada plano (simulador e editor de propostas, só para a equipe): "Mínimo R$ X ·
  margem Y%", com o preço pela hora mínima.
- Simulador: campo "Simular outro preço" por plano, que atualiza hora efetiva, margem, lucro
  e o alerta de hora mínima; na proposta, a margem acompanha o preço oferecido.

### ✅ Tarefas reorganizadas (sem migração)
Objetivo: telas de Tarefas mais intuitivas, separando o trabalho do dia, a empresa, o tempo e a
configuração.
- Cinco abas: **Hoje** · **Empresas** · **Tempo** · **Relatórios** · **Configurações**.
- Hoje: tarefas separadas por empresa (com "Abrir empresa"); atrasadas da mesma rotina numa
  linha só ("14 atrasadas · desde 24/11"), com os dias ao clicar e concluir todas de uma vez;
  concluídas recolhidas.
- Empresas: painel das empresas e os e-mails recebidos de todas. Cada empresa tem as abas
  Tarefas, **Rotinas** (antes escondida atrás de um botão), Checklist, E-mails e Calendário.
- Tempo: Fechar o dia e Registros e relatórios juntos.
- Configurações em seções: tarefas padrão, checklist padrão, feriados, regras e cronômetro.

Todas as fases planejadas (0 a 9) estão concluídas. Próximos passos saem do uso no dia a dia.

### 💤 Fora do escopo por enquanto
Integração com ERP, portal/app do cliente, vendas e lançamentos (dependem dos dois),
IA, WhatsApp. Itens do PlayBPO como produto (planos, checkout, indicação, benefícios,
tour, chat de suporte, NPS) não se aplicam.

## Arquivos (documentos, anexos, atas)

Sem armazenamento próprio por enquanto: cada empresa tem um link para a **pasta no Google
Drive**, atas e itens de checklist aceitam links, e o n8n salva no Drive os anexos que chegam
por e-mail. Contratos assinados (Fase 8) são gerados pelo sistema e guardam o hash e as
evidências do aceite no banco.

## Regras gerais de toda fase
- Permissões por módulo (Ver/Editar) e escopo "só minhas empresas"; admin vê tudo.
- Toda alteração com auditoria e controle de conflito (revisão).
- Funciona no celular. Dados reais fora do repositório.
