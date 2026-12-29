// Central de Soluções: conteúdo da ajuda (artigos por módulo) e trilha para iniciantes.
// Só dados: a tela (assets/js/ui/ajuda.js) monta tudo como texto. Escreva para quem usa o
// sistema, sem nomes técnicos. Rotas citadas e módulos cobertos são conferidos em
// tests/unit/ajuda.test.mjs.

// Grupos na ordem da Central. `modulo`: chave do módulo (destaque quando liberado);
// `admin`: só o administrador usa (mas todos podem ler).
export const GRUPOS = [
  { chave: "central", nome: "Central de Soluções" },
  { chave: "inicio", nome: "Início" },
  { chave: "empresas", nome: "Empresas", modulo: "empresas" },
  { chave: "precificacao", nome: "Precificação", modulo: "precificacao" },
  { chave: "crm", nome: "CRM", modulo: "crm" },
  { chave: "propostas", nome: "Propostas", modulo: "propostas" },
  { chave: "contratos", nome: "Contratos", modulo: "contratos" },
  { chave: "tarefas", nome: "Tarefas", modulo: "tarefas" },
  { chave: "agenda", nome: "Agenda", modulo: "agenda" },
  { chave: "rentabilidade", nome: "Rentabilidade", modulo: "rentabilidade" },
  { chave: "apoio", nome: "Apoio", modulo: "apoio" },
  { chave: "usuarios", nome: "Usuários", admin: true },
  { chave: "saude", nome: "Saúde do sistema", admin: true },
  { chave: "conta", nome: "Minha conta" },
  { chave: "notificacoes", nome: "Notificações" },
];

// Cada artigo: grupo, título, caminho na tela, rota (link "Abrir a tela"), resumo,
// passos (lista numerada) e dúvidas comuns ([pergunta, resposta]).
export const ARTIGOS = [
  // ------------------------------------------------------------------------- Início ---
  {
    id: "inicio-painel",
    grupo: "inicio",
    titulo: "Entender o painel inicial",
    caminho: "Início",
    rota: "#/inicio",
    resumo: "O Início reúne o que importa hoje para você, conforme os módulos que você tem liberados.",
    passos: [
      "Clique em Início na barra lateral (ou no logotipo da Fintria).",
      "Nos números do topo, veja o seu tempo de hoje, as tarefas para hoje e as atrasadas.",
      "Nos quadros abaixo, clique no link de cada quadro (ex.: \"Abrir tarefas\") para ir direto à tela.",
      "Use o Acesso rápido, no fim da página, para abrir os módulos.",
    ],
    duvidas: [
      ["Por que meu Início é diferente do de um colega?", "Cada pessoa vê só os quadros dos módulos que tem liberados. Quem é gestor vê também \"Equipe agora\"."],
      ["Apareceu um aviso para fechar o dia. O que faço?", "Faltou tempo registrado no último dia útil. Clique no aviso e confira as sugestões em Fechar o dia."],
      ["Não aparece nenhum módulo.", "Ainda não liberaram módulos para você. Peça ao administrador."],
    ],
  },
  {
    id: "inicio-barra-tempo",
    grupo: "inicio",
    titulo: "Usar a barra de tempo (cronômetro)",
    caminho: "Barra de tempo, no topo de todas as telas",
    rota: "#/m/tarefas",
    resumo: "A barra fixa no topo liga, pausa e troca o cronômetro de qualquer tela. No celular, ela fica no botão da barra superior.",
    passos: [
      "Clique em \"Iniciar o cronômetro\" (ou aperte a tecla T).",
      "Escolha uma das suas tarefas de hoje, uma empresa recente ou busque a empresa.",
      "Para mudar de trabalho, use \"Trocar o cronômetro\"; para um intervalo, \"Pausar\".",
      "Ao terminar, clique em \"Parar e registrar o tempo\".",
    ],
    duvidas: [
      ["Fechei a aba sem parar. Perdi o tempo?", "Não. O cronômetro continua no servidor e aparece de novo quando você volta."],
      ["Esqueci o cronômetro ligado a noite toda.", "O sistema encerra sessões esquecidas e marca para revisão. Corrija o horário em Tarefas › Tempo › Registros e relatórios."],
      ["Não acho a tarefa ao ligar o cronômetro.", "O cronômetro, o \"Quanto levou?\", o Fechar o dia e o aplicativo de tempo só mostram tarefas do seu setor, de \"Todos os setores\" ou em que você é o responsável. Escolha só a empresa ou peça ao gestor para ajustar o setor. No aplicativo sem internet, o tempo lançado numa tarefa de outro setor fica registrado só na empresa."],
      ["Concluí uma tarefa sem cronômetro.", "O sistema pergunta \"Quanto levou?\". Escolha 5, 15, 30 ou 60 minutos ou digite outro valor."],
    ],
  },

  {
    id: "central-trilha-fintria",
    grupo: "central",
    titulo: "Trilha da Fintria (o que fica fora do sistema)",
    caminho: "Central de Soluções › Trilha da Fintria",
    rota: "#/ajuda/fintria",
    resumo: "Só o administrador. Cadastra o que todo funcionário deve fazer fora do sistema (manual, PLR, políticas). Os itens entram na trilha das pessoas, no quiz e no certificado.",
    passos: [
      "Na Central de Soluções, abra a aba Trilha da Fintria.",
      "Clique em \"Adicionar item\" e preencha o título, uma descrição curta e, se houver, o link do documento (começando com https://).",
      "Em \"Para quem\", deixe Todos ou desmarque e escolha os perfis de acesso que devem fazer o item.",
      "Se quiser que o item caia no quiz, clique em \"Adicionar pergunta\" (até 5): escreva o enunciado, 3 ou 4 alternativas e marque a bolinha da correta.",
      "Clique em Salvar. A partir daí, o item aparece na trilha das pessoas na seção \"Fintria (fora do sistema)\".",
    ],
    duvidas: [
      ["O item precisa ter pergunta?", "Não. Sem pergunta, ele conta só na trilha. Com perguntas, o quiz sorteia uma delas a cada tentativa."],
      ["Quem já tinha o certificado precisa fazer o item novo?", "Sim. O certificado só volta a abrir quando a pessoa marcar os itens novos como feitos."],
      ["Apareceu um aviso de que a trilha foi alterada por outra pessoa.", "Outro administrador salvou antes. Recarregue a página e refaça a alteração."],
    ],
  },
  {
    id: "central-base-conhecimento",
    grupo: "central",
    titulo: "Buscar na Base de Conhecimento (Notion)",
    caminho: "Central de Soluções › Base de Conhecimento",
    rota: "#/ajuda/base-conhecimento",
    resumo: "Encontre as páginas da Base de Conhecimento da Fintria no Notion sem sair do sistema.",
    passos: [
      "Na barra lateral, abra a Central de Soluções e clique na aba Base de Conhecimento.",
      "Digite uma palavra e clique em Buscar. A busca procura pelo título das páginas.",
      "Clique na página para abri-la no Notion.",
    ],
    duvidas: [
      ["A busca aparece desativada.", "A ligação com o Notion ainda não está configurada. Fale com o administrador."],
      ["Posso editar a página pelo sistema?", "Não. O sistema só lê o Notion; edite direto no Notion."],
      ["Onde vejo o procedimento de uma tarefa?", "Ao abrir a tarefa, use o botão \"Ver procedimento\" (quando a tarefa tem um)."],
    ],
  },

  // ----------------------------------------------------------------------- Empresas ---
  {
    id: "empresas-cadastro",
    grupo: "empresas",
    titulo: "Cadastrar uma empresa",
    caminho: "Empresas › Nova empresa",
    rota: "#/m/empresas/nova",
    resumo: "O cadastro guarda os dados do cliente, os contatos, a mensalidade e quem atende a empresa.",
    passos: [
      "Abra Empresas e clique em \"Nova empresa\".",
      "Escolha o tipo (PJ, PF ou estrangeira) e digite o CNPJ ou CPF: os dados públicos e o endereço pelo CEP são preenchidos sozinhos.",
      "Confira razão social, nome fantasia, situação, prioridade e regime tributário.",
      "Clique em Salvar. Depois, complete as abas da ficha: contatos, contador, faturamento, links e equipe.",
    ],
    duvidas: [
      ["A empresa veio de um contrato assinado. Preciso cadastrar?", "Não. O contrato assinado já cria (ou atualiza) a empresa com a mensalidade."],
      ["Tenho muitas empresas numa planilha.", "Use \"Importar\" na lista de empresas. Baixe o modelo, preencha e envie o arquivo CSV."],
    ],
  },
  {
    id: "empresas-ficha",
    grupo: "empresas",
    titulo: "Ficha da empresa: mensalidade, equipe e pasta no Drive",
    caminho: "Empresas › (empresa)",
    rota: "#/m/empresas",
    resumo: "Na ficha ficam a mensalidade com vigência (base da rentabilidade), o plano contratado, os operadores vinculados e o link da pasta no Google Drive.",
    passos: [
      "Em Empresas, busque pelo nome ou CNPJ e clique na empresa.",
      "Para mudar a mensalidade, informe o novo valor e o mês em que começa: o histórico anterior fica guardado.",
      "Na aba da equipe, vincule o operador e o gestor responsáveis.",
      "O link da pasta no Drive é criado automaticamente quando o cliente assina; pode ser trocado na ficha.",
    ],
    duvidas: [
      ["Não encontro uma empresa.", "Você pode estar vendo só as empresas em que está vinculado. Peça ao gestor para vincular você."],
      ["Posso exportar a lista?", "Sim, pelo botão \"Exportar\" na lista. Escolha as colunas em \"Colunas\"."],
      ["Excluí uma empresa por engano.", "Marque \"Mostrar excluídas\" na lista e use \"Restaurar\"."],
    ],
  },

  // ------------------------------------------------------------------- Precificação ---
  {
    id: "precificacao-custo",
    grupo: "precificacao",
    titulo: "Custo da hora",
    caminho: "Precificação › Custo da hora",
    rota: "#/m/precificacao/custos",
    resumo: "O custo da hora é a base de todos os preços: soma os gastos da operação, salários, 13º e férias, e divide pelas horas produtivas.",
    passos: [
      "Abra Precificação › Custo da hora.",
      "Lance os custos fixos e a equipe. Na coluna \"13º e férias\", marque os salários CLT (pró-labore fica desmarcado).",
      "No bloco \"13º e férias da equipe\", confira os percentuais: 13º (8,33%), 1/3 de férias (2,78%) e encargos (8% de FGTS).",
      "Confira o custo da hora e a margem. Ele é usado nas tabelas, no simulador e na rentabilidade.",
    ],
    duvidas: [
      ["Só vejo o resultado, sem os itens.", "Seu acesso à Precificação é de leitura: você vê só o cartão Resultado (custo mensal, horas faturáveis, custo da hora, hora mínima, hora de venda e faturamentos). Custos, salários, 13º e férias e margens ficam com quem edita."],
      ["Preciso cobrar honorário extra no fim do ano por causa do 13º?", "Não. O 13º e as férias já entram no custo da hora e, com ele, em todos os preços. A tela mostra quanto se acumula em 12 meses."],
    ],
  },
  {
    id: "precificacao-tabelas",
    grupo: "precificacao",
    titulo: "Tabelas de preço e simulador",
    caminho: "Precificação › Tabelas de preço / Simulador",
    rota: "#/m/precificacao/simulador",
    resumo: "As tabelas definem os planos (serviços e tempo de cada um). O simulador calcula o preço de cada plano para o cliente a partir do diagnóstico.",
    passos: [
      "Em Tabelas de preço, crie a tabela. Em \"Dados da tabela\", escolha a \"Modalidade de cobrança\": Mensal (honorário recorrente) ou Projeto (valor único).",
      "Em \"Planos e serviços\", monte os planos com os serviços e o tempo previsto.",
      "Use o botão \"medido\" de cada serviço para preencher com o tempo real registrado.",
      "No Simulador, responda o diagnóstico do cliente e veja o preço e a implantação de cada plano.",
      "Embaixo do preço aparece \"Mínimo R$ X · margem Y%\". Em \"Simular outro preço (R$)\", teste um valor e veja hora efetiva, margem e lucro mudarem. Nada é salvo nem aparece ao cliente.",
    ],
    duvidas: [
      ["Qual a diferença entre tabela mensal e de projeto?", "Na mensal o preço é por mês; na de projeto é um valor único, sem implantação."],
      ["Um critério deve ser cobrado só uma vez (ex.: meses em atraso para pôr em dia).", "No critério, escolha \"Cobrança: Na implantação (uma vez)\". Assim ele soma só na implantação."],
      ["De onde vem o tempo real?", "Do tempo registrado nas tarefas ligadas a cada serviço. Veja em Precificação › Tempo real."],
    ],
  },

  {
    id: "precificacao-implantacao",
    grupo: "precificacao",
    titulo: "Valor de implantação (cobrança única)",
    caminho: "Precificação › Tabelas de preço › (tabela) › Planos e serviços › Implantação",
    rota: "#/m/precificacao/tabelas",
    resumo: "A implantação é cobrada uma vez, no início. Ela sai da tabela de preço, como a mensalidade.",
    passos: [
      "Abra Precificação › Tabelas de preço e a tabela desejada.",
      "Em \"Planos e serviços\", na parte Implantação de cada plano, preencha um ou mais campos (eles se somam): tempo da implantação (h:mm), valor fixo (R$) e % da mensalidade (100 = uma mensalidade).",
      "No Simulador, cada plano mostra \"Implantação: R$ X (uma vez)\" com o detalhe de cada parte.",
      "Na proposta, o campo \"Implantação oferecida (R$)\" vazio usa o valor calculado; 0 deixa a implantação isenta.",
    ],
    duvidas: [
      ["O que o cliente vê?", "\"+ implantação de R$ X (cobrança única)\" ou \"Implantação isenta\"."],
      ["E no contrato?", "O contrato gerado da proposta já vem com o valor de implantação (implantação do plano + serviços avulsos)."],
      ["Tabela de projeto tem implantação?", "Não. Em projeto o preço é único e a implantação fica escondida."],
    ],
  },

  // ---------------------------------------------------------------------------- CRM ---
  {
    id: "crm-funil",
    grupo: "crm",
    titulo: "Acompanhar leads no funil",
    caminho: "CRM › Funil",
    rota: "#/m/crm",
    resumo: "O funil mostra cada lead numa coluna (novo, qualificado, reunião, proposta enviada, negociação, ganho e perdido).",
    passos: [
      "Abra CRM e clique em \"Novo lead\" para cadastrar empresa, contato, origem e responsável.",
      "Arraste o cartão do lead para a próxima etapa conforme a conversa avança.",
      "Na ficha do lead, registre os próximos passos (ligação, reunião, e-mail) com data: eles entram na Agenda.",
      "Quando for a hora, clique em \"Criar proposta\": os dados do lead vêm preenchidos.",
    ],
    duvidas: [
      ["Como marco um lead como perdido?", "Use \"Marcar como perdido\" na ficha. O motivo é obrigatório."],
      ["Não vejo o valor do lead.", "Seu acesso ao CRM é de leitura: valores ficam com quem edita. Em Indicadores, \"Em negociação agora\" mostra o número de leads."],
      ["Leads chegam sozinhos?", "Sim, quando alguém preenche o formulário de contato do site."],
      ["Onde vejo a conversão?", "Em CRM › Indicadores: conversão por etapa e origem, tempo até fechar e valor em negociação."],
    ],
  },

  // ---------------------------------------------------------------------- Propostas ---
  {
    id: "propostas-criar",
    grupo: "propostas",
    titulo: "Criar e enviar uma proposta",
    caminho: "Propostas › Nova proposta",
    rota: "#/m/propostas/nova",
    resumo: "A proposta usa a tabela de preço e o diagnóstico do cliente. O cliente recebe um link para escolher o plano.",
    passos: [
      "Clique em \"Nova proposta\" (ou em \"Criar proposta\" no lead do CRM).",
      "Escolha a tabela, responda o diagnóstico e revise os planos. Cada plano mostra \"Mínimo · margem\" e, embaixo de \"Preço oferecido\", a \"Margem neste preço\" (só a equipe vê).",
      "Ajuste a \"Implantação oferecida (R$)\" se precisar: vazio usa o valor calculado; 0 deixa isenta.",
      "Envie ao cliente e use \"Copiar link\" se quiser mandar por outro canal.",
      "Use \"Ver como o cliente\" para conferir a página que ele vai ver.",
    ],
    duvidas: [
      ["O preço mudou na tabela depois do envio.", "A proposta enviada fica com os preços do dia do envio."],
      ["Não vejo os preços nem o documento da proposta.", "Seu acesso a Propostas é de leitura: preços, documento, PDF e impressão ficam com quem edita."],
      ["O cliente aceitou. E agora?", "Crie o contrato a partir da proposta aceita, em Contratos."],
    ],
  },

  // ---------------------------------------------------------------------- Contratos ---
  {
    id: "contratos-assinatura",
    grupo: "contratos",
    titulo: "Gerar contrato e acompanhar a assinatura",
    caminho: "Contratos › Novo contrato",
    rota: "#/m/contratos/novo",
    resumo: "O contrato sai do modelo com os dados da empresa e da proposta. O cliente assina pelo link, confirmando com um código enviado por e-mail.",
    passos: [
      "Em Contratos, clique em \"Novo contrato\" (ou crie a partir da proposta aceita).",
      "Escolha o modelo. Se o cliente tem CPF, o sistema troca sozinho para o modelo de pessoa física.",
      "Na etapa \"Plano e condições\", escolha a cobrança: Mensal ou Projeto (valor do projeto e parcelas, cada uma vencendo na assinatura, após a aceitação de uma etapa ou numa data).",
      "Clique em \"Enviar para assinatura\". O cliente recebe o link, pede um código de 6 números, informa nome e CPF e aceita; depois recebe por e-mail a cópia com o registro do aceite.",
      "Assinado: o contrato mensal vira a mensalidade da empresa; projeto e implantação viram receitas avulsas na Rentabilidade, e a implantação começa em Tarefas.",
    ],
    duvidas: [
      ["O cliente não recebeu o código.", "Peça para olhar o spam. O código vale 30 minutos e pode ser reenviado algumas vezes por hora."],
      ["Quem edita os modelos?", "Só o administrador altera Contratos › Modelos e Dados da contratada (os demais veem em modo leitura) (onde fica também o prazo de pagamento, padrão 15 dias)."],
      ["Como provo a assinatura?", "No fim do contrato fica o registro de assinatura: envio, link aberto, código, aceite e cópia, com os códigos de verificação. Use \"Reenviar cópia ao cliente\" se ele pedir."],
      ["Uma parcela do projeto depende de etapa.", "Quando a etapa for entregue, clique em \"Etapa N entregue e aceita\" no contrato assinado: só então a parcela entra na Rentabilidade."],
      ["Como imprimo ou salvo em PDF?", "Use \"Imprimir / PDF\" no contrato. Sai com o logotipo e a marca d'água da Fintria, sem cabeçalho do navegador."],
      ["Não vejo os valores do contrato.", "Seu acesso a Contratos é de leitura: mensalidade, valor do projeto, parcelas, reajustes e o texto ficam ocultos, e não aparecem PDF nem impressão."],
    ],
  },
  {
    id: "contratos-handoff",
    grupo: "contratos",
    titulo: "Ficha de handoff (Comercial → Operações)",
    caminho: "Contratos › (contrato assinado) › Ficha de handoff",
    rota: "#/m/contratos",
    resumo: "Depois da assinatura, quem edita Contratos (Comercial, Gerência ou administrador) preenche a ficha de handoff para a Operação começar bem. O prazo é de 2 dias úteis.",
    passos: [
      "Abra o contrato assinado: o cartão Ficha de handoff fica logo abaixo dos dados do contrato.",
      "Revise as sugestões que vêm do contrato e do plano, complete decisor, financeiro e observações.",
      "Use \"Salvar rascunho\" se precisar terminar depois, e \"Enviar ficha\" quando estiver pronta.",
      "Ao enviar: os contatos entram na empresa, o check-in de 7 dias vai para a Agenda e o cliente recebe o e-mail de boas-vindas.",
    ],
    duvidas: [
      ["A Operação pode ver a ficha?", "Sim, em Tarefas › Empresas › (empresa) › Implantação, só para consulta e sem o valor mensal. Antes do envio, aparece o aviso com o prazo."],
      ["E a pasta do cliente no Drive?", "É criada automaticamente com as subpastas padrão, e o link fica na ficha da empresa."],
    ],
  },
  {
    id: "contratos-conta-azul",
    grupo: "contratos",
    titulo: "Mensalidades no Conta Azul",
    caminho: "Contratos › Conta Azul",
    rota: "#/m/contratos/contaazul",
    resumo: "Só o administrador. Liga o sistema ao Conta Azul da Fintria para lançar a mensalidade do contrato assinado e acompanhar se o cliente está em dia.",
    passos: [
      "Abra Contratos › Conta Azul e clique em \"Conectar ao Conta Azul\", entrando com o usuário do ERP da Fintria.",
      "Em Configuração do lançamento, escolha o serviço da mensalidade (precisa existir no Conta Azul) e a forma de pagamento. Conta bancária e categoria são opcionais.",
      "No contrato mensal assinado, clique em \"Lançar no Conta Azul\" no bloco Conta Azul.",
      "Na janela \"Conferir antes de lançar\", confira cliente, CNPJ, valor, vencimento, vigência, serviço e forma, e confirme. O bloco passa a mostrar \"Lançado\".",
      "Em Mensalidades lançadas, acompanhe cada cliente: mensalidade, situação (em dia ou atrasadas), próximo vencimento e último pago.",
    ],
    duvidas: [
      ["Reajustei o contrato. O Conta Azul muda sozinho?", "Não. Reajuste, cancelamento e baixa são feitos no próprio Conta Azul. A aba avisa \"Reajustada para R$ X: atualize no Conta Azul\"."],
      ["De quanto em quanto tempo a situação se atualiza?", "Sozinha a cada 3 horas, em dia útil. Para ver na hora, use \"Atualizar agora\"."],
      ["Contrato de projeto também é lançado?", "Não. Só contrato mensal."],
      ["Apareceu aviso de que o primeiro vencimento já passou.", "A data do primeiro vencimento ficou no passado. Confira antes de lançar."],
      ["A conexão caiu.", "A aba mostra o erro. Clique em \"Conectar ao Conta Azul\" de novo."],
      ["Apareceu \"Um lançamento começou em … e não terminou\".", "O Conta Azul não respondeu bem na hora de criar o contrato. Confira no Conta Azul se o contrato recorrente do cliente foi criado. Na aba Conta Azul, ele aparece como \"Lançamento interrompido: confira\"."],
      ["O contrato não foi criado no Conta Azul. Como lanço de novo?", "No bloco do contrato, clique em \"Não foi criado: liberar para lançar\" e confirme. Só use se tiver conferido: lançar de novo um contrato que já existe cria cobrança em dobro."],
      ["Cliquei duas vezes em \"Lançar\". Duplicou?", "Não. Clicar duas vezes, ou lançar em duas abas, não cria um segundo contrato."],
    ],
  },
  {
    id: "contratos-reajustes",
    grupo: "contratos",
    titulo: "Reajuste anual e fim de projetos",
    caminho: "Contratos › Reajustes e projetos",
    rota: "#/m/contratos/reajustes",
    resumo: "Lista os contratos com reajuste nos próximos 30 dias e os projetos perto do fim do prazo.",
    passos: [
      "Abra Contratos › Reajustes e projetos.",
      "Informe o índice do período (IPCA) e confira o novo valor.",
      "Clique em \"Gerar aditivo e registrar\" (com a opção de mandar o aditivo por e-mail ao cliente): a nova mensalidade vale a partir do mês do aniversário.",
      "Se o reajuste foi combinado de outro jeito, use \"Tratado fora do sistema\".",
    ],
    duvidas: [
      ["Onde vejo os reajustes pendentes?", "Também aparecem no Início, em \"Reajustes a fazer\", para quem edita Contratos."],
      ["O que mais aparece nessa aba?", "Projetos que terminam em 30 dias e parcelas aguardando a entrega de uma etapa."],
    ],
  },

  // ------------------------------------------------------------------------ Tarefas ---
  {
    id: "tarefas-hoje",
    grupo: "tarefas",
    titulo: "Tarefas do dia",
    caminho: "Tarefas › Hoje",
    rota: "#/m/tarefas",
    resumo: "A aba Hoje abre com o mês inteiro da equipe: as atrasadas e todas as tarefas do mês, com a data de cada uma, separadas por empresa.",
    passos: [
      "Abra Tarefas: a aba Hoje é a primeira, com um cartão por empresa. Ela abre em \"Este mês\" e \"Toda a equipe\".",
      "Use < > para trocar de mês, ou o seletor \"Este mês | Dia\" para ver a lista de um dia só.",
      "No filtro do topo, escolha Minhas tarefas, Toda a equipe, Sem responsável ou uma pessoa.",
      "Quem vê todos os setores (administrador e quem não tem setor fixo) também pode filtrar por setor, na caixa ao lado: a lista e os números do topo mostram o que aquele setor vê.",
      "Marque cada tarefa ao concluir. Atrasadas da mesma tarefa aparecem numa linha só (ex.: \"14 atrasadas · desde 24/11\"): clique em \"ver os dias\" para ver cada dia, ou marque a caixa da linha para concluir todas de uma vez.",
      "As concluídas ficam recolhidas; clique em \"mostrar\" para vê-las.",
      "Clique em \"Abrir empresa\" para ver tudo daquela empresa.",
      "Para algo fora da rotina, crie uma tarefa avulsa.",
    ],
    duvidas: [
      ["Não vejo uma tarefa que um colega vê.", "Cada pessoa vê as tarefas do seu setor, as de \"Todos os setores\" e as que tem como responsável. Gestores veem todas."],
      ["Reabri uma tarefa por engano.", "Basta concluir de novo. A reabertura pede um motivo, que fica no histórico."],
      ["Como sei fazer a tarefa?", "Ao abrir a tarefa, clique em \"Ver procedimento\": abre a página do passo a passo no Notion. No checklist de implantação, o item também mostra \"Ver procedimento\" quando tem um."],
      ["Uma rotina está sem responsável. Com quem ela fica?", "Com o responsável principal da empresa."],
      ["Posso adiar uma tarefa?", "Sim: antecipe ou postergue a data na própria tarefa."],
    ],
  },
  {
    id: "tarefas-empresa",
    grupo: "tarefas",
    titulo: "Rotinas e checklist de uma empresa",
    caminho: "Tarefas › Empresas › (empresa) › Rotinas",
    rota: "#/m/tarefas/empresas",
    resumo: "Cada empresa tem abas Tarefas, Rotinas, Checklist, Implantação, E-mails e Calendário.",
    passos: [
      "Em Tarefas › Empresas, clique na empresa no painel.",
      "Na aba Rotinas, use \"Adicionar do padrão\" para trazer as tarefas padrão ou \"Nova rotina\" para criar uma só desta empresa.",
      "Em cada rotina, defina responsável, prioridade, setor, repetição, início e fim e o serviço. Clique em \"Aplicar\" na janela e depois em \"Salvar\" na barra de baixo.",
      "Para algo de uma vez só, use \"Tarefa avulsa\".",
      "Na aba Checklist, acompanhe os itens da implantação com responsável, prazo e setor (em \"Novo item\" ou \"Editar\", campo Setor). Quem não é administrador nem gestor vê só os itens do seu setor, os de \"Todos os setores\" e os que estão com ele. Quem é responsável por um item de outro setor pode editá-lo mantendo o setor dele.",
      "Na aba Calendário, veja o mês inteiro das tarefas da empresa.",
    ],
    duvidas: [
      ["Como faço uma rotina mensal no 5º dia útil?", "Na repetição, escolha mensal e \"n-ésimo dia útil\". Feriados já são considerados."],
      ["Para que serve o setor?", "Ele define quem vê a tarefa: o setor é um perfil de acesso (ex.: Operação) ou \"Todos os setores\"."],
    ],
  },
  {
    id: "tarefas-implantacao",
    grupo: "tarefas",
    titulo: "Implantação de um cliente novo",
    caminho: "Tarefas › Empresas › (empresa) › Implantação",
    rota: "#/m/tarefas/empresas",
    resumo: "Quando o contrato é assinado, a empresa recebe as rotinas do plano e o checklist com prazos. Falta só escolher os responsáveis.",
    passos: [
      "Veja o aviso de implantação pendente em Tarefas › Hoje e abra a empresa.",
      "Na aba Implantação, consulte a ficha de handoff enviada pelo Comercial.",
      "Escolha os responsáveis das rotinas e do checklist.",
      "Clique em \"Concluir implantação\": cada pessoa recebe o aviso.",
    ],
    duvidas: [
      ["A empresa foi cadastrada à mão. Como gero as rotinas?", "Use \"Preparar pelo plano atual\" na aba Implantação."],
      ["O cliente trocou de plano.", "As rotinas dos serviços novos entram, e a implantação pergunta se mantém ou encerra as dos serviços que saíram."],
    ],
  },
  {
    id: "tarefas-documentos",
    grupo: "tarefas",
    titulo: "Pedir documento ao cliente e e-mails recebidos",
    caminho: "Tarefas › Empresas › E-mails recebidos",
    rota: "#/m/tarefas/comunicacoes",
    resumo: "Cada cliente tem um endereço próprio de envio (docs+chave@). O que chega aparece em E-mails e os anexos vão para a pasta do Drive.",
    passos: [
      "Na tarefa que depende do cliente, clique em \"Pedir documento ao cliente\" e envie o pedido por e-mail (ou copie o texto para WhatsApp).",
      "A tarefa fica \"Aguardando cliente\" e o sistema manda lembretes a cada 2 dias úteis, até 4.",
      "Quando chega e-mail com anexo, você recebe o aviso para conferir. Confirme com \"Já recebi\".",
      "Em E-mails recebidos, marque cada e-mail como tratado. Remetentes indesejados podem ser bloqueados.",
      "O pedido de documento segue o setor da tarefa a que pertence: quem vê a tarefa vê o pedido.",
    ],
    duvidas: [
      ["O atraso por falta de documento conta contra a equipe?", "Não. Nos relatórios de prazo, o atraso do cliente aparece separado."],
      ["Onde ficam os anexos?", "Na pasta do cliente no Drive, em \"10 - Recebidos por e-mail\"."],
    ],
  },
  {
    id: "tarefas-fechar-dia",
    grupo: "tarefas",
    titulo: "Fechar o dia e registros de tempo",
    caminho: "Tarefas › Tempo › Fechar o dia",
    rota: "#/m/tarefas/fechar",
    resumo: "Fechar o dia compara o tempo registrado com a jornada e sugere o que faltou lançar.",
    passos: [
      "Abra Tarefas › Tempo › Fechar o dia (ou o link na barra de tempo).",
      "Confira as sugestões: compromissos da Agenda, tarefas concluídas sem tempo e lacunas.",
      "Desmarque o que foi pausa e clique em \"Lançar selecionados\".",
      "Para corrigir um registro, use Tempo › Registros e relatórios.",
    ],
    duvidas: [
      ["Posso fechar dias anteriores?", "Sim, até 62 dias para trás."],
      ["Por que as lacunas vêm desmarcadas?", "Porque podem ter sido pausas. Marque só o que foi trabalho."],
    ],
  },
  {
    id: "tarefas-capacidade",
    grupo: "tarefas",
    titulo: "Capacidade da equipe",
    caminho: "Tarefas › Tempo › Capacidade da equipe",
    rota: "#/m/tarefas/capacidade",
    resumo: "Mostra as horas disponíveis de cada pessoa no mês e a carga prevista e real, para saber quem está sobrecarregado e quando contratar.",
    passos: [
      "Abra Tarefas › Tempo › Capacidade da equipe (gestores de Tarefas e quem tem a Rentabilidade).",
      "Use as setas para trocar o mês e a caixa \"Incluir horas do admin\", se quiser.",
      "Cadastre férias e ausências (gestores de Tarefas e quem edita a Rentabilidade): elas descontam as horas disponíveis.",
      "Compare carga prevista (planos das empresas) e real (tempo registrado) de cada pessoa.",
      "Use a simulação para ver quem pode atender um cliente novo de um plano.",
    ],
    duvidas: [
      ["O que significa o alerta de contratar?", "A equipe passou de 85% da capacidade prevista."],
      ["A Capacidade ficava na Rentabilidade.", "Mudou para Tarefas › Tempo. O endereço antigo leva para a tela nova."],
    ],
  },
  {
    id: "tarefas-relatorios",
    grupo: "tarefas",
    titulo: "Relatórios e relatório mensal ao cliente",
    caminho: "Tarefas › Relatórios",
    rota: "#/m/tarefas/relatorio-cliente",
    resumo: "Relatórios de prazos, reaberturas e checklists, e o relatório mensal que vai para o cliente.",
    passos: [
      "Em Relatórios › Prazos e checklists, filtre o período e exporte se precisar.",
      "Em Relatórios › Relatório ao cliente, abra o rascunho do mês da empresa.",
      "Revise os destaques e clique em \"Enviar ao cliente\".",
    ],
    duvidas: [["Quando o relatório fica pronto?", "No início de cada mês aparece o aviso para revisar e enviar."]],
  },
  {
    id: "tarefas-configuracoes",
    grupo: "tarefas",
    titulo: "Tarefas padrão, checklist padrão e feriados",
    caminho: "Tarefas › Configurações",
    rota: "#/m/tarefas/config",
    resumo: "A biblioteca de tarefas padrão, o checklist de implantação, os feriados e as regras do cronômetro.",
    passos: [
      "Abra Tarefas › Configurações.",
      "Em tarefas padrão, cadastre a tarefa com prioridade, subitens, setor e o serviço da precificação.",
      "No checklist padrão, cadastre os itens que toda empresa nova recebe, com o setor de cada um: os itens copiados para a empresa herdam esse setor.",
      "Em tarefas padrão e no checklist padrão, cole em \"Procedimento (link da página no Notion)\" o endereço do passo a passo. Na rotina da empresa, deixar vazio usa o da tarefa padrão.",
      "Em feriados, inclua os estaduais, municipais e o recesso (os nacionais já vêm prontos).",
      "Clique em \"Salvar\", no rodapé: um botão só grava todas as seções.",
    ],
    duvidas: [
      ["Não consigo alterar as configurações.", "Só administradores e gestores alteram as Configurações de Tarefas."],
      ["Por que ligar a tarefa a um serviço?", "Para o tempo real de cada serviço aparecer na Precificação e ajustar os planos."],
    ],
  },

  // ------------------------------------------------------------------------- Agenda ---
  {
    id: "agenda-uso",
    grupo: "agenda",
    titulo: "Usar a Agenda e conectar o Google Agenda",
    caminho: "Agenda",
    rota: "#/m/agenda",
    resumo: "Compromissos, tarefas e eventos do Google no mesmo calendário, por semana ou mês.",
    passos: [
      "Abra Agenda e escolha semana ou mês.",
      "Clique em \"Novo compromisso\" e, se for de um cliente, escolha a empresa.",
      "Clique em \"Conectar Google Agenda\" e autorize: seus compromissos vão para o Google e os do Google aparecem aqui.",
    ],
    duvidas: [
      ["A conexão parou.", "Use \"Conectar de novo\" na Agenda."],
      ["Compromisso com empresa conta tempo?", "Ele vira sugestão em Fechar o dia, para lançar com um clique."],
    ],
  },

  // ------------------------------------------------------------------ Rentabilidade ---
  {
    id: "rentabilidade-mes",
    grupo: "rentabilidade",
    titulo: "Visão do mês e tendência",
    caminho: "Rentabilidade › Visão do mês",
    rota: "#/m/rentabilidade/mes",
    resumo: "Receita de cada empresa × gasto da operação, pelo tempo registrado. Mostra quem dá lucro e quem dá prejuízo.",
    passos: [
      "Abra Rentabilidade › Visão do mês e escolha o mês.",
      "Confira o gasto da operação (vem do Custo da hora ou pode ser informado) e clique em \"Salvar gasto do mês\" se mudar.",
      "Veja o resultado por empresa e o previsto × real.",
      "Em Tendência e indicadores, veja os últimos 12 meses e a projeção.",
    ],
    duvidas: [["Uma empresa aparece \"sem trabalho apontado\".", "Ninguém registrou tempo nela no mês. Confira os registros da equipe."]],
  },
  {
    id: "rentabilidade-revisar",
    grupo: "rentabilidade",
    titulo: "Revisar planos de clientes acima do previsto",
    caminho: "Rentabilidade › Revisar planos",
    rota: "#/m/rentabilidade/revisar",
    resumo: "Lista clientes que usam mais tempo do que o plano vendido, com o plano sugerido.",
    passos: [
      "Abra Rentabilidade › Revisar planos.",
      "Ajuste o limite e o número de meses, se quiser.",
      "Clique no cliente para ver o tempo mês a mês e por serviço.",
      "Use \"Propor novo plano\" para abrir a proposta já preenchida.",
    ],
    duvidas: [["E quem usa muito menos que o plano?", "Aparece em \"Muito abaixo do plano\"."]],
  },

  // -------------------------------------------------------------------------- Apoio ---
  {
    id: "apoio-uso",
    grupo: "apoio",
    titulo: "Senhas, anotações, atas e links",
    caminho: "Apoio › (empresa) › Senhas",
    rota: "#/m/apoio",
    resumo: "Guarda os acessos e materiais de cada cliente (e os gerais da Fintria) num só lugar, com as senhas criptografadas.",
    passos: [
      "Abra Apoio e escolha a empresa (ou \"Geral da Fintria\").",
      "Na aba Senhas, use \"Copiar senha\" para colar sem exibir na tela.",
      "Registre anotações e atas de reunião (data, participantes, assunto e link do arquivo).",
      "Na aba Links, guarde os endereços usados no dia a dia.",
    ],
    duvidas: [
      ["Pediram a verificação em duas etapas para ver as senhas.", "Quem acessa o cofre de senhas precisa ativá-la em Minha conta."],
      ["Alguém vê que eu abri uma senha?", "Sim, cada visualização fica registrada."],
    ],
  },

  // ----------------------------------------------------------------------- Usuários ---
  {
    id: "usuarios-cadastro",
    grupo: "usuarios",
    titulo: "Cadastrar usuários e perfis de acesso",
    caminho: "Usuários",
    rota: "#/usuarios",
    resumo: "Só o administrador. O perfil de acesso define os módulos de cada pessoa (ver ou editar) e o setor das tarefas.",
    passos: [
      "Abra Usuários e clique em \"Novo usuário\".",
      "Escolha o perfil (Comercial, Operação, Gerência, Sucesso do Cliente ou outro) ou \"Personalizado\".",
      "Salve e envie a senha provisória por um canal seguro. A pessoa cria a própria senha no primeiro acesso.",
      "Em Perfis de acesso, ajuste os módulos de um perfil: todos os usuários com ele são atualizados.",
    ],
    duvidas: [
      ["A pessoa perdeu o celular da verificação em duas etapas.", "Edite o usuário e redefina a verificação; ela ativa de novo no próximo acesso."],
      ["Esqueceram a senha.", "Edite o usuário e use \"Definir senha provisória\"."],
    ],
  },

  // --------------------------------------------------------------- Saúde do sistema ---
  {
    id: "saude-sistema",
    grupo: "saude",
    titulo: "Conferir a saúde do sistema",
    caminho: "Administração › Saúde do sistema",
    rota: "#/saude",
    resumo: "Só o administrador. Mostra num lugar só se falta aplicar alguma atualização do banco, se os avisos estão saindo e se os fluxos automáticos do n8n estão rodando.",
    passos: [
      "Na barra lateral, em Administração, clique em Saúde do sistema.",
      "Em Migrações do banco, veja se falta aplicar alguma atualização na VPS. Cada uma traz os 3 comandos prontos para copiar.",
      "Em Fila de avisos, confira quantos avisos estão aguardando, os parados há mais de 30 minutos, os não enviados em 7 dias e o último erro.",
      "Em Fluxos do n8n, veja quando cada fluxo rodou pela última vez: \"Em dia\" ou \"Parado\" para Reenviar avisos, Lembretes, Resumo diário e Pasta do cliente. Caixa de recebimento e Formulário aparecem como \"Sob demanda\".",
      "Se um fluxo parar ou a fila de avisos travar, chega no sino a notificação \"Fluxo do n8n parado: …\", que abre esta tela. Quando se resolve, chega \"Normalizado: …\" (só quando dá para conferir: fora do horário do fluxo, como à noite ou no fim de semana, o alerta segue aberto até ele rodar de novo no horário certo). O aviso sai uma vez por problema, e fluxo que nunca foi ligado não gera aviso.",
    ],
    duvidas: [
      ["Há avisos parados há mais de 30 minutos.", "Confira no n8n o fluxo 4 (Reenviar avisos): ele é quem manda os avisos que ficaram na fila."],
      ["Os fluxos aparecem como \"Ainda sem registro\".", "É normal logo depois da atualização: o registro aparece quando cada fluxo rodar. Não precisa reimportar nada no n8n."],
      ["Um fluxo está \"Parado\".", "Abra o n8n e veja se o fluxo está ativo e se a última execução deu erro."],
    ],
  },

  // -------------------------------------------------------------------- Minha conta ---
  {
    id: "conta-senha",
    grupo: "conta",
    titulo: "Primeiro acesso e troca de senha",
    caminho: "Minha conta › Trocar senha",
    rota: "#/conta",
    resumo: "No primeiro acesso, você entra com a senha provisória e cria a sua. Depois, pode trocar quando quiser.",
    passos: [
      "Entre com o e-mail e a senha provisória que o administrador enviou.",
      "O sistema abre Minha conta: digite a senha atual e a nova duas vezes.",
      "Clique em \"Trocar senha\". As sessões abertas em outros aparelhos são encerradas.",
    ],
    duvidas: [["Esqueci a senha.", "Peça ao administrador uma senha provisória nova."]],
  },
  {
    id: "conta-duas-etapas",
    grupo: "conta",
    titulo: "Verificação em duas etapas",
    caminho: "Minha conta › Verificação em duas etapas",
    rota: "#/conta",
    resumo: "Além da senha, o login pede um código de 6 números do aplicativo autenticador do celular.",
    passos: [
      "Instale no celular um aplicativo autenticador (Google Authenticator, Microsoft Authenticator ou outro).",
      "Em Minha conta, clique para ativar e leia o código QR com o aplicativo.",
      "Digite o código mostrado no aplicativo e clique em \"Confirmar e ativar\".",
      "Guarde os 10 códigos de recuperação em lugar seguro: cada um vale uma vez.",
    ],
    duvidas: [
      ["É obrigatória?", "Para administradores e para quem acessa o cofre de senhas do Apoio, quando exigida em Usuários."],
      ["Troquei de celular.", "Entre com um código de recuperação e ative de novo, ou peça ao administrador para redefinir."],
    ],
  },
  {
    id: "conta-avisos",
    grupo: "conta",
    titulo: "Avisos por e-mail, lembretes de tempo e aparência",
    caminho: "Minha conta",
    rota: "#/conta",
    resumo: "Escolha quais avisos recebe por e-mail, ative lembretes no computador ou celular e o modo claro ou escuro.",
    passos: [
      "Em Avisos por e-mail, marque os avisos que quer receber.",
      "Em Lembretes de tempo, clique em \"Ativar lembretes\" neste aparelho e ajuste o expediente.",
      "Em Aplicativo de tempo, baixe o aplicativo para Windows, se quiser registrar o tempo fora do navegador.",
      "Em Aparência, escolha claro, escuro ou automático.",
    ],
    duvidas: [["Desliguei os e-mails. Perco os avisos?", "Não. Eles continuam no sino de notificações."]],
  },

  // ------------------------------------------------------------------- Notificações ---
  {
    id: "notificacoes-sino",
    grupo: "notificacoes",
    titulo: "Sino de notificações",
    caminho: "Sino, ao lado do seu nome (no celular, no topo)",
    rota: "#/notificacoes",
    resumo: "O sino mostra em vermelho quantos avisos você ainda não leu: tarefa atribuída, reaberta, e-mail de cliente e outros.",
    passos: [
      "Clique no sino para ver as notificações.",
      "Escolha Todas ou Não lidas.",
      "Clique em \"Abrir\" para ir à tela do aviso (ele fica como lido).",
      "Use \"Marcar todas como lidas\" para limpar o contador.",
    ],
    duvidas: [
      ["Posso apagar uma notificação?", "Não, elas ficam como histórico. Marque como lida."],
      ["Não recebo aviso do que eu mesmo fiz.", "É de propósito: quem fez a ação não é avisado."],
    ],
  },
];

// Trilha para iniciantes. `modulo`: só para quem tem o módulo; `escrita`: só com edição;
// `admin`: só administrador. `artigo`: artigo para saber mais.
export const TRILHA = [
  { id: "senha", titulo: "Crie a sua senha", texto: "No primeiro acesso, troque a senha provisória por uma só sua.", rota: "#/conta", artigo: "conta-senha" },
  { id: "duas-etapas", titulo: "Ative a verificação em duas etapas", texto: "Proteja o seu acesso com o código do celular.", rota: "#/conta", artigo: "conta-duas-etapas" },
  { id: "inicio", titulo: "Conheça o Início", texto: "Veja os números e quadros do seu dia.", rota: "#/inicio", artigo: "inicio-painel" },
  { id: "sino", titulo: "Confira o sino de notificações", texto: "Todos os avisos para você chegam aqui.", rota: "#/notificacoes", artigo: "notificacoes-sino" },
  { id: "avisos", titulo: "Escolha seus avisos e lembretes", texto: "Avisos por e-mail, lembretes de tempo e aparência.", rota: "#/conta", artigo: "conta-avisos" },
  { id: "tarefas-hoje", titulo: "Veja as tarefas do dia", texto: "Veja o mês da equipe e conclua as de hoje e as atrasadas.", rota: "#/m/tarefas", artigo: "tarefas-hoje", modulo: "tarefas" },
  { id: "tempo", titulo: "Registre o seu tempo", texto: "Ligue o cronômetro na barra do topo ao começar um trabalho (tecla T).", rota: "#/m/tarefas", artigo: "inicio-barra-tempo", modulo: "tarefas" },
  { id: "fechar-dia", titulo: "Feche o dia", texto: "No fim do expediente, lance o tempo que faltou.", rota: "#/m/tarefas/fechar", artigo: "tarefas-fechar-dia", modulo: "tarefas" },
  { id: "empresa-tarefas", titulo: "Abra uma empresa em Tarefas", texto: "Conheça as abas Rotinas, Checklist, E-mails e Calendário.", rota: "#/m/tarefas/empresas", artigo: "tarefas-empresa", modulo: "tarefas" },
  { id: "documentos", titulo: "Peça documentos ao cliente", texto: "Use o endereço de envio da empresa e veja os e-mails recebidos.", rota: "#/m/tarefas/comunicacoes", artigo: "tarefas-documentos", modulo: "tarefas" },
  { id: "implantacao", titulo: "Acompanhe a implantação de um cliente novo", texto: "Rotinas do plano e checklist com prazos depois da assinatura.", rota: "#/m/tarefas/empresas", artigo: "tarefas-implantacao", modulo: "tarefas" },
  { id: "relatorio-cliente", titulo: "Gere o relatório mensal do cliente", texto: "O resumo do mês que vai para o cliente.", rota: "#/m/tarefas/relatorio-cliente", artigo: "tarefas-relatorios", modulo: "tarefas" },
  { id: "empresas", titulo: "Conheça a ficha da empresa", texto: "Contatos, mensalidade, equipe e pasta no Drive.", rota: "#/m/empresas", artigo: "empresas-ficha", modulo: "empresas" },
  { id: "agenda", titulo: "Conecte o Google Agenda", texto: "Seus compromissos nos dois lugares.", rota: "#/m/agenda", artigo: "agenda-uso", modulo: "agenda" },
  { id: "crm", titulo: "Cadastre um lead no CRM", texto: "Acompanhe a venda pelo funil.", rota: "#/m/crm", artigo: "crm-funil", modulo: "crm", escrita: true },
  { id: "propostas", titulo: "Monte uma proposta", texto: "Do diagnóstico ao link para o cliente.", rota: "#/m/propostas", artigo: "propostas-criar", modulo: "propostas", escrita: true },
  { id: "contratos", titulo: "Acompanhe contratos e a ficha de handoff", texto: "Da assinatura à passagem para a Operação.", rota: "#/m/contratos", artigo: "contratos-handoff", modulo: "contratos" },
  { id: "precificacao", titulo: "Teste o simulador de preços", texto: "Veja quanto custa cada plano para um cliente.", rota: "#/m/precificacao/simulador", artigo: "precificacao-tabelas", modulo: "precificacao" },
  { id: "rentabilidade", titulo: "Veja a rentabilidade do mês", texto: "Quem dá lucro e quem precisa de revisão.", rota: "#/m/rentabilidade/mes", artigo: "rentabilidade-mes", modulo: "rentabilidade" },
  { id: "apoio", titulo: "Encontre senhas e atas no Apoio", texto: "Tudo do cliente num só lugar.", rota: "#/m/apoio", artigo: "apoio-uso", modulo: "apoio" },
  { id: "base-conhecimento", titulo: "Consulte a Base de Conhecimento", texto: "Procedimentos e padrões da Fintria, com busca.", rota: "#/ajuda/base-conhecimento", artigo: "central-base-conhecimento" },
  { id: "saude", titulo: "Confira a saúde do sistema", texto: "Atualizações do banco, fila de avisos e fluxos do n8n.", rota: "#/saude", artigo: "saude-sistema", admin: true },
  { id: "usuarios", titulo: "Cadastre usuários e perfis", texto: "Libere os módulos de cada pessoa.", rota: "#/usuarios", artigo: "usuarios-cadastro", admin: true },
];

// Módulos do usuário: chave → "read" | "write". O administrador já recebe todos.
const acessos = (user) => new Map((user?.modules || []).map((m) => [m.key, m.access]));

export function grupoLiberado(grupo, user) {
  if (grupo.admin) return !!user?.isAdmin;
  return !grupo.modulo || acessos(user).has(grupo.modulo);
}

export function trilhaDe(user) {
  const a = acessos(user);
  return TRILHA.filter((p) => (!p.admin || user?.isAdmin) && (!p.modulo || a.has(p.modulo)) && (!p.escrita || user?.isAdmin || a.get(p.modulo) === "write"));
}

// Minúsculas e sem acento, para a busca achar "notificacao" em "Notificações".
export const normalizar = (t) =>
  String(t)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

const textoDe = (a) => normalizar([a.titulo, a.caminho, a.resumo, ...a.passos, ...a.duvidas.flat(), GRUPOS.find((g) => g.chave === a.grupo)?.nome].join(" "));

// Artigos com todas as palavras do termo (vazio = todos).
export function buscar(termo, artigos = ARTIGOS) {
  const palavras = normalizar(termo).split(/\s+/).filter(Boolean);
  return artigos.filter((a) => {
    const t = textoDe(a);
    return palavras.every((p) => t.includes(p));
  });
}

// Certificado de conclusão do onboarding: só com todos os passos da trilha da pessoa feitos.
// Os tópicos saem da própria trilha (o que ela viu no sistema), então acompanham passos novos.
// extras: passos da trilha da Fintria (fora do sistema), no formato { id, titulo }.
export function certificadoDe(user, feitos, extras = []) {
  const passos = [...trilhaDe(user), ...extras];
  // "quiz" é gravado como um passo a mais quando a pessoa passa no quiz (shared/quiz.js).
  return { completo: passos.length > 0 && passos.every((p) => feitos.has(p.id)), quiz: feitos.has("quiz"), topicos: passos.map((p) => p.titulo) };
}
