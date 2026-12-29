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
  6 números por e-mail (30 minutos desde a migração 027, 5 tentativas, 5 envios por hora); modelos editáveis com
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

As fases 0 a 9 estão concluídas. As próximas (10 a 17) estão na ordem sugerida: primeiro o que
protege os dados, depois o que usa os dados que já existem. A ordem pode mudar conforme o uso.

### ✅ Fase 10 — Contratos: projeto e reajuste anual (migração 018)
Objetivo: o contrato gerar os dados certos e não perder a data do reajuste.
- Contrato de projeto: ao assinar, o valor vira **receita avulsa** (pagamento único, ou parcelas
  com vencimento), e não mensalidade; a tela do contrato mostra "Valor do projeto" em vez de
  "Mensalidade". Corrige a função de assinatura da migração 010.
- Reajuste anual pelo IPCA (cláusula do modelo): lista de contratos com reajuste nos próximos
  30 dias, cálculo do novo valor pelo índice informado, aditivo gerado do modelo e aviso ao
  cliente por e-mail (n8n). O novo valor entra na mensalidade com vigência a partir da data.
- Aviso no painel inicial: reajustes a fazer e contratos de projeto perto do fim do prazo.
- Feito: cobrança "Mensal" ou "Projeto" no contrato (vem da modalidade da tabela da proposta);
  projeto com valor, parcelas e campo `{{projeto.parcelas}}`; na assinatura, parcelas e implantação viram
  receitas avulsas da Rentabilidade (implantação também nos mensais). Aba Contratos › Reajustes e
  projetos: índice informado pela equipe, aditivo do modelo "Reajuste anual (aditivo)" com hash, nova
  mensalidade a partir do mês da data-base, e-mail `cliente.reajuste` pelo n8n, opção "tratado fora do
  sistema" e histórico no contrato. Painel inicial: indicador e lista de reajustes e fim de projetos.

### ✅ Fase 11 — Verificação em duas etapas (migração 020)
Objetivo: proteger o acesso.
- Verificação em duas etapas no login (aplicativo autenticador, código TOTP), obrigatória
  (quando ligada em Usuários) para administradores e para quem acessa o cofre de senhas do
  Apoio; 10 códigos de recuperação; o administrador pode redefinir a de quem perdeu o celular.
- Cópia de segurança: já coberta pelo backup completo da VPS (decisão do responsável); o
  sistema não faz cópia própria.

### ✅ Fase 12 — Cliente acima do plano (migração 021)
Objetivo: usar o tempo real para renegociar antes de o cliente dar prejuízo.
- Rentabilidade › **Revisar planos**: tempo real × previsto nos últimos 6 meses fechados, mês a
  mês, e por serviço (tarefas ligadas a um serviço; o que não tem serviço aparece à parte).
- Lista "Clientes para revisar": acima do limite (padrão 120%) por N meses seguidos (padrão 3),
  com a margem real, o preço pelo tempo real e o plano sugerido (o menor plano da tabela que
  cobre o tempo real). Limites ajustáveis na tela.
- "Muito abaixo do plano" (padrão: abaixo de 60%) e "Em observação" (começaram a sair do plano).
- Botão "Propor novo plano" (quem tem Propostas com edição): abre a proposta já preenchida com a
  empresa, a tabela, as respostas do diagnóstico da última proposta dela e só o plano sugerido,
  sem implantação.

### ✅ Fase 13 — Implantação automática ao assinar (migração 022)
Objetivo: a empresa nascer pronta para o trabalho quando o contrato é assinado.
- Ao assinar, a empresa recebe como rotinas as tarefas padrão ligadas aos serviços do plano
  contratado (sem responsável) e o checklist de implantação ganha prazo contado do início do
  contrato. Fica uma implantação pendente (aviso em Tarefas › Hoje e por e-mail).
- Tarefas › empresa › **Implantação**: o gestor escolhe os responsáveis das rotinas e do
  checklist e conclui; cada pessoa recebe o aviso (n8n), o do checklist com o prazo.
- Troca de plano (contrato novo de quem já é cliente): entram as rotinas dos serviços novos e a
  implantação pergunta o que fazer com as rotinas de serviços que saíram (manter ou encerrar).
- Empresa cadastrada à mão: botão "Preparar pelo plano atual".
- Contrato de projeto não mexe na implantação (correção na migração 023).

### ✅ Fase 14 — App de tempo na área de trabalho
Objetivo: registrar o tempo sem abrir o navegador, para o tempo real ficar completo.
- Aplicativo instalável (Windows primeiro; macOS depois) que roda em segundo plano: ícone na
  bandeja do sistema e uma **barra pequena logo acima da barra de tarefas**, sempre visível,
  com a empresa e a tarefa em andamento e o tempo correndo. A barra pode ser recolhida.
- Iniciar, pausar e trocar de empresa ou tarefa em um clique ou por atalho de teclado global;
  lista com as tarefas de hoje e as empresas recentes (as mesmas do seletor da barra de tempo).
- Inatividade: sem uso do teclado e do mouse por N minutos, pergunta ao voltar se o tempo
  parado conta ou é descartado.
- Lembretes nativos do sistema (os mesmos da Fase 9c) e "Fechar o dia" abrindo no navegador.
- Sem internet, guarda os registros e envia quando a conexão volta, sem sobrepor períodos.
- Acesso por aparelho: login uma vez, com chave própria do aparelho que pode ser revogada em
  Minha conta (a API hoje usa cookie de mesma origem; precisa de rota com token por aparelho).
- Distribuição: instalador assinado (certificado de assinatura de código) e atualização
  automática. Tecnologia sugerida: Tauri (leve, usa o navegador do sistema).
- Opcional, só se a pessoa ativar: sugerir a empresa pelo título da janela ativa (ex.: nome do
  cliente no ERP), analisado no próprio computador, sem enviar nada.
- ✅ 14a (migração 024): acesso por aparelho no servidor — `/api/device` (login com senha e
  código, chave do aparelho, token curto renovado pela chave), `/api/time` e `/api/tasks` com
  `Authorization: Bearer`, envio dos períodos feitos sem internet sem sobrepor, lembretes de
  tempo entregues ao aplicativo e computadores conectados em Minha conta.
- ✅ 14b: aplicativo **Fintria Tempo** (Tauri 2, pasta `desktop/`) para Windows — barra acima
  da barra de tarefas (recolhível), painel com tarefas de hoje e empresas recentes, bandeja,
  atalhos Ctrl+Alt+T e Ctrl+Alt+P, chave no Gerenciador de Credenciais, tempo sem internet,
  pergunta sobre tempo sem uso (inclusive computador suspenso), lembretes como aviso do
  Windows, "Fechar o dia" no navegador, abrir com o Windows e sugestão opcional pela janela
  ativa. Instalador gerado pelo GitHub Actions ao criar a tag `tempo-v*` (ver
  `docs/aplicativo-tempo.md`); assinatura de código e atualização automática ligam quando os
  segredos forem configurados no GitHub. macOS fica para depois.

### ✅ Fase 15 — CRM
Objetivo: acompanhar o comercial do primeiro contato até o contrato.
- Módulo CRM: **leads** (empresa, contato, origem, nicho, faturamento estimado, responsável)
  e **funil** em colunas (novo, qualificado, reunião, proposta enviada, negociação, ganho,
  perdido), com arrastar entre as etapas.
- Atividades e próximos passos (ligação, reunião, e-mail, retorno) com data, que entram na
  Agenda e avisam o responsável; histórico do lead em linha do tempo.
- O lead vira proposta com os dados preenchidos (diagnóstico da Precificação), e a proposta
  aceita fecha o lead como ganho; contrato assinado cria a empresa (fluxo da Fase 8).
- Motivo de perda obrigatório; indicadores: conversão por etapa e por origem, tempo médio até
  fechar, valor em negociação, propostas vistas e não respondidas.
- Formulário de contato (página pública ou webhook do n8n) que cria o lead.
- Feito: módulo CRM (funil com arrastar, ficha do lead, indicadores), migração 031, fluxo
  `n8n/6-formulario-de-contato.json` (webhook do n8n) e "Criar proposta" a partir do lead.

### ✅ Fase 16 — Relatório mensal e cobrança de documentos
Objetivo: mostrar ao cliente o trabalho feito e diminuir atrasos causados por falta de
documentos.
- Relatório mensal ao cliente em PDF, enviado pelo n8n no início do mês: tarefas concluídas,
  prazos cumpridos, pendências do cliente e destaques. O responsável revisa antes de enviar.
- Tarefa "aguardando cliente": pede o documento por e-mail com lembretes automáticos até ele
  chegar pela caixa de recebimento (que já identifica a empresa) e retoma a tarefa.
- Relatórios de prazo separam atraso da Fintria de atraso por falta de documento do cliente.
- Feito: migração 035; na tarefa, "Pedir documento ao cliente" (e-mail com resposta para a
  caixa da empresa, texto pronto para WhatsApp, lembretes a cada 2 dias úteis, até 4, e
  aviso para conferir quando chega e-mail com anexo, fechado com "Já recebi"); selo "Aguardando
  cliente"; Relatórios › "Relatório ao cliente" (rascunho com destaques, envio pelo n8n, página
  do cliente com PDF, aviso no início do mês); coluna "Atraso do cliente" e "% Fintria" nos prazos.

### ✅ Fase 17 — Capacidade da equipe
Objetivo: saber quem está sobrecarregado e quanto cabe de cliente novo.
- Horas disponíveis de cada pessoa por mês (carga mensal menos férias, ausências e feriados),
  com cadastro de férias e ausências.
- Carga prevista (tempo dos planos das empresas de cada responsável) × disponível, e a carga
  real (tempo registrado).
- Simulação: "se entrar um cliente do plano X, quem pode atender?" e quando contratar.
- Feito: migração 037; Rentabilidade › "Capacidade" (horas disponíveis por pessoa com feriados
  do calendário de Tarefas e férias/ausências, carga prevista pelo responsável principal × real,
  alerta de contratar a partir de 85% da capacidade prevista, simulação por plano da tabela ou
  por horas, cadastro de férias e ausências para quem edita a Rentabilidade).

### ✅ Fase 18 — Base de Conhecimento no Notion (sem migração)
A Base de Conhecimento continua no Notion (o sistema só lê, não copia nem edita).
- **Busca na Central de Soluções** (aba Base de Conhecimento): procura pelo título nas páginas da Base (página oficial
  "🏛️ Fintria – Base de Conhecimento", com o conteúdo nas Categorias Principais) e abre no Notion.
  A integração tem só leitura e acesso apenas a essa página (`NOTION_TOKEN` na Vercel).
- **Procedimento** (link da página no Notion) na tarefa padrão, na rotina (vazio = o da tarefa
  padrão) e no item do checklist padrão: aparece como "Ver procedimento" ao abrir a tarefa e no
  checklist de implantação da empresa.
- Fora: os antigos bancos Tarefas, Clientes e Reuniões do Notion (o sistema substitui) e mostrar o
  conteúdo da página dentro do sistema.

### ✅ Fase 19 — Ficha de handoff e pasta do cliente (migração 038)
Objetivo: trazer para o sistema a ficha de handoff Comercial → Operações (antes no Google
Formulários) e o fluxo de onboarding do n8n (antes com Notion).
- Ficha no topo de Tarefas › empresa › Implantação, com sugestões do contrato assinado, do
  contato principal e do plano; rascunho e envio; prazo de 2 dias úteis depois da assinatura.
- Ao enviar: decisor e financeiro entram nos contatos da empresa, regime e segmento vazios são
  preenchidos, check-in D+7 na Agenda do responsável principal, aviso à equipe e e-mail de
  boas-vindas ao cliente (de `docs@`, com os documentos pedidos e resposta para `docs+chave@`).
- Fluxo 7 do n8n cria a pasta do cliente no Drive com as subpastas 00 a 10, grava o link na
  empresa e os anexos que chegam por e-mail vão para "10 - Recebidos por e-mail".
- Fora por enquanto: análise por IA (score e risco) e as tarefas de onboarding no Notion (o
  checklist de implantação faz esse papel; cadastre os itens em Tarefas › Configurações).

### ✅ Fase 20 — Notificações no sistema (migração 040)
- Sino ao lado do nome do usuário na barra lateral (e no topo, no celular), com contador vermelho
  das não lidas, conferido a cada minuto.
- Tela Notificações: todas ou só as não lidas, abrir o item (marca como lida), marcar uma ou
  todas como lidas. Não há exclusão.
- Recebe todo aviso que o sistema gera para a pessoa (os mesmos dos e-mails da equipe), mesmo com
  os avisos por e-mail desligados em Minha conta; quem fez a ação não é avisado.

### ✅ Fase 21 — Perfis de acesso (migração 041)
- Perfis = conjuntos de módulos (ver ou editar), cadastrados em Usuários › Perfis de acesso.
  Padrões: Comercial, Operação, Gerência e Sucesso do Cliente; o administrador cria outros.
- No cadastro do usuário, o perfil define os módulos; "Personalizado" escolhe um a um.
- Alterar um perfil atualiza todos os usuários com ele; excluir deixa-os como Personalizado,
  com os mesmos módulos. Administrador continua acessando tudo.
- Ajustes da migração 042 (telas nos módulos certos):
  - Ficha de handoff no contrato assinado (Contratos); a Implantação só consulta, sem o valor.
  - Capacidade da equipe em Tarefas › Tempo (gestores de Tarefas e quem tem a Rentabilidade).
  - Valores de fechamento só para quem edita Propostas, Contratos e CRM.
  - Precificação em modo ver: só o resultado do Custo da hora (sem itens, salários e margens).
  - Dados da contratada e modelos de contrato: só o administrador.
  - Todos têm Tarefas. A seguir: "Setor" na tarefa, para cada pessoa ver só as do seu setor.

### ✅ Fase 22 — Setor das tarefas (migração 043)
- Rotinas, tarefas padrão e tarefas avulsas têm um setor = perfil de acesso (ou "Todos os
  setores"); a rotina sem setor próprio segue o da tarefa padrão de origem.
- Administradores e gestores veem todos os setores; os demais, o próprio setor, "Todos os
  setores" e as tarefas em que são responsáveis. O banco filtra e recusa gravar em outro setor;
  salvar as rotinas não apaga as de outros setores.
- Tarefas internas: a própria Fintria cadastrada como empresa.
- Migração 051: setor no checklist de implantação (o padrão define, o item herda) e nos pedidos de
  documento (seguem a tarefa). Tarefas › Hoje abre em "Este mês" e "Toda a equipe" (o dia continua
  em "Dia").

### ✅ Central de Soluções (migração 045)
- Botão "Central de Soluções" na barra lateral, acima do nome do usuário (`#/ajuda`).
- Artigos por módulo, com busca por palavra, caminho na tela, passo a passo, dúvidas comuns e
  link "Abrir a tela"; os módulos liberados para a pessoa aparecem primeiro, em destaque.
- Trilha para iniciantes adaptada ao acesso (módulos, edição, administrador), com marca de feito
  e progresso guardado na conta da pessoa (migração 045).
- Certificado de conclusão do onboarding (`#/ajuda/certificado`): liberado com todos os passos feitos,
  com o nome da pessoa, os tópicos da trilha dela e a data; imprime em A4 deitado ou salva em PDF.
- Trilha com os passos da operação: pedir documentos, implantação de cliente novo, relatório mensal e Base de
  Conhecimento (os de gestores e administração ficam fora).
- Quiz da trilha (`#/ajuda/quiz`): uma pergunta sorteada de cada tema da trilha da pessoa (banco em
  `assets/js/shared/quiz.js`), alternativas embaralhadas; com 80% de acerto, libera o certificado.
- Trilha da Fintria (migração 048): o administrador cadastra o que fica fora do sistema (manual, PLR,
  políticas) por perfil, com perguntas opcionais; entra na trilha, no quiz e no certificado.
- Conteúdo em `assets/js/shared/ajuda.js`; o teste confere rotas e que todo módulo tem artigo.
  Atualizar os artigos a cada entrega nova.

### ✅ Fase 23 — Saúde do sistema (migração 047)
- Administração › Saúde do sistema (`#/saude`, só administrador), em três quadros:
  - Migrações: compara as aplicadas na VPS com a lista do sistema (`server/migracoes.js`, que o
    teste confere com `database/migrations`) e mostra os comandos de cada uma que falta.
  - Fila de avisos: aguardando, parados há mais de 30 minutos, não enviados em 7 dias e o último erro.
  - Fluxos do n8n: cada chamada do n8n grava a hora da última execução; a tela avisa "Parado"
    quando o fluxo não rodou no horário esperado (reenviar avisos, lembretes, resumo diário,
    pasta do cliente). Caixa de recebimento e formulário só mostram a última vez (sob demanda).
- Migração 051: fluxo parado (só os que já rodaram alguma vez) ou fila travada viram aviso no sino
  dos administradores, uma vez por problema, e outro quando volta ao normal.
- Fora por enquanto: aviso por e-mail quando algo parar; checagem das chaves da Vercel.

### ✅ Fase 24 — Mensalidades no Conta Azul (migração 049)
- Contratos › Conta Azul (só administrador): conexão OAuth com a conta da Fintria (acesso cifrado,
  renovado sozinho), configuração única (serviço, forma de pagamento, conta e categoria opcionais).
- "Lançar no Conta Azul" no contrato mensal assinado: conferência antes; cliente pelo CNPJ/CPF
  (ou cadastrado) e contrato recorrente com a mensalidade em vigor, o vencimento e a vigência.
- Contas a receber copiadas a cada 3 horas (fluxo de lembretes) e na hora: por contrato, atrasadas,
  próximo vencimento e último pago; aviso quando a mensalidade foi reajustada no sistema.
- Fora por enquanto: atualizar valor no reajuste, cancelar e dar baixa pelo sistema; taxa de
  implantação e parcelas de projeto; contas dos clientes do BPO.
- Migração 050 (revisão do Auditor): o lançamento é reservado antes de chamar o Conta Azul (sem
  contrato em dobro por dois cliques); lançamento interrompido fica para conferir e liberar; a
  atualização que falha espera 3 horas.

### ⏳ Para conferir depois
- **Conta Azul (Fase 24), ainda não testado com o Conta Azul real.** Falta: aplicar as migrações 049 e 050
  na VPS; criar o aplicativo de produção no Portal do Desenvolvedor (redirecionamento
  `https://admin.fintria.com.br/api/contaazul`); pôr `CONTAAZUL_CLIENT_ID`/`SECRET` na Vercel;
  conectar, configurar e fazer o primeiro lançamento junto, conferindo o contrato criado lá.

### 💤 Fora do escopo por enquanto
Integração com ERP, portal/app do cliente, vendas e lançamentos (dependem dos dois),
IA, WhatsApp. Ideias para depois: leitura de extratos (Open Finance) e IA para classificar os e-mails
recebidos. Itens do PlayBPO como produto (planos, checkout, indicação, benefícios,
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
