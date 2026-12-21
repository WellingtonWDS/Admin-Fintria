-- Modelo "Projeto — Pessoa física (consumidor)": o anexo passa a ser o de Precificação (o mesmo do
-- modelo de projeto para empresa). A migração 028 tinha posto um anexo de organização financeira
-- pessoal, que é outro serviço e não deve entrar no contrato de precificação. Ajusta também os
-- trechos da Parte I que falavam de finanças pessoais. Só se o modelo nunca foi editado na tela.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

DO $do$
BEGIN
 UPDATE adm_private.contract_templates SET body = $tpl$# CONTRATO DE PRESTAÇÃO DE SERVIÇOS POR PROJETO — PESSOA FÍSICA Nº {{contrato.numero}}

CONTRATADA: {{contratada.nome}}, inscrita no CNPJ sob o nº {{contratada.documento}}, com sede em {{contratada.endereco}}, neste ato representada por {{contratada.representante}}, doravante FINTRIA.

CONTRATANTE: {{cliente.nome}}, inscrito(a) no CPF sob o nº {{cliente.documento}}, residente em {{cliente.endereco}}, e-mail {{cliente.email}}, doravante CLIENTE.

As partes acima identificadas celebram este contrato, que se rege pelas cláusulas abaixo.

Este contrato segue o Código de Defesa do Consumidor (Lei nº 8.078/1990), e nenhuma cláusula limita os direitos que ele garante ao CLIENTE.

Resumo das condições:

- Projeto: {{plano.nome}}
- Valor total do projeto: {{projeto.valor}} ({{projeto.valor_extenso}})
- Pagamento: conforme a cláusula 8.2
- Início: {{contrato.inicio}}
- Prazo de execução: {{projeto.prazo}}
- Desistência: em até 7 (sete) dias da assinatura, sem multa e com devolução integral (cláusula 9.1)
- Encerramento: com a aceitação da entrega final, sem renovação

# PARTE I — CONDIÇÕES GERAIS DE PROJETOS

As Condições Gerais valem para todos os projetos da FINTRIA, isto é, serviços com escopo, entregas e prazo definidos, que terminam com a entrega final. O que é próprio de cada projeto está no Anexo de Projeto (Parte II).

# CLÁUSULA PRIMEIRA — ESTRUTURA DO CONTRATO

1.1. Este contrato é formado por: (a) estas Condições Gerais; (b) o Anexo de Projeto (Parte II), que descreve etapas, entregas e cronograma; e (c) a proposta comercial aceita pelo CLIENTE.

1.2. Em caso de conflito, prevalece primeiro o Anexo de Projeto, depois estas Condições Gerais e, por último, a proposta comercial.

# CLÁUSULA SEGUNDA — OBJETO

2.1. A FINTRIA executará para o CLIENTE o projeto {{plano.nome}}, que compreende:

{{plano.servicos}}

2.2. O detalhamento das etapas, das entregas e do que não está incluído está no Anexo de Projeto. Atividades não previstas dependem de aditivo ou de orçamento aprovado pelo CLIENTE por escrito (o e-mail é suficiente).

# CLÁUSULA TERCEIRA — NATUREZA E LIMITES DOS SERVIÇOS

3.1. O projeto é um trabalho técnico de análise e de apoio à decisão. As decisões sobre a atividade do CLIENTE, como os preços que serão praticados, são sempre dele.

3.2. A FINTRIA não presta serviços privativos de contador (como a declaração de imposto de renda e o cálculo de tributos), de advogado ou de consultor de investimentos. Quando o projeto depender desses profissionais, a informação será fornecida pelo CLIENTE ou pelos profissionais que ele contrata.

3.3. A FINTRIA se obriga a executar o projeto com diligência e boa técnica, mas não garante resultados financeiros do CLIENTE, como aumento de vendas, de margem ou de lucro, que dependem também do mercado e das escolhas do CLIENTE.

# CLÁUSULA QUARTA — PRAZO, CRONOGRAMA E ENCERRAMENTO

4.1. O projeto começa em {{contrato.inicio}} e deve ser concluído em {{projeto.prazo}}, conforme o cronograma do Anexo de Projeto.

4.2. Os prazos da FINTRIA contam a partir do recebimento das informações e documentos necessários a cada etapa. Atrasos do CLIENTE no envio de informações, nas validações ou nas reuniões prorrogam os prazos pelo mesmo período.

4.3. Se o projeto ficar parado por mais de 30 (trinta) dias por falta de retorno do CLIENTE, a FINTRIA poderá, após aviso por escrito: (a) dar a etapa em andamento como concluída com as informações disponíveis; ou (b) encerrar o contrato nos termos da cláusula 9.3, sendo devidos os valores das etapas já concluídas e da etapa em andamento.

4.4. O contrato termina com a aceitação da entrega final e o pagamento integral, sem renovação automática. Acompanhamento posterior ou novos projetos dependem de nova contratação.

# CLÁUSULA QUINTA — ENTREGAS E ACEITAÇÃO

5.1. Ao concluir cada entrega prevista no Anexo de Projeto, a FINTRIA a enviará ao CLIENTE, que terá 5 (cinco) dias úteis para aprová-la ou apontar, por escrito e de forma específica, os ajustes necessários para que ela atenda ao que foi contratado.

5.2. Os ajustes apontados no prazo serão feitos pela FINTRIA sem custo adicional, desde que estejam dentro do escopo contratado. Cada entrega inclui até 2 (duas) rodadas de ajustes.

5.3. Se o CLIENTE não se manifestar no prazo da cláusula 5.1, a FINTRIA o lembrará por e-mail. Sem resposta em mais 5 (cinco) dias úteis depois desse lembrete, a entrega será considerada aceita.

5.4. Pedidos que mudem o que foi contratado (novos produtos ou serviços, novos cenários, outra metodologia) são mudança de escopo, tratada na cláusula 7.

# CLÁUSULA SEXTA — OBRIGAÇÕES DAS PARTES

6.1. O CLIENTE se obriga a: (a) acompanhar o projeto e validar as entregas; (b) fornecer, nos prazos do cronograma, as informações e documentos solicitados, respondendo pela veracidade e integridade deles; (c) participar das reuniões combinadas; (d) pagar o valor do projeto nos vencimentos.

6.2. A FINTRIA se obriga a: (a) executar o projeto com profissionais capacitados e sob sua responsabilidade, respondendo pelos atos deles; (b) cumprir o cronograma, observada a cláusula 4.2; (c) informar o CLIENTE sobre o andamento e sobre qualquer risco ao prazo ou ao resultado; (d) apontar as limitações das informações recebidas que afetem as conclusões.

# CLÁUSULA SÉTIMA — MUDANÇA DE ESCOPO

7.1. Qualquer das partes pode propor mudança de escopo. A FINTRIA informará o impacto no valor e no prazo, e a mudança só valerá depois de aprovada pelo CLIENTE por escrito (o e-mail é suficiente).

7.2. Sem aprovação, o projeto continua com o escopo original.

# CLÁUSULA OITAVA — PREÇO E PAGAMENTO

8.1. Pelo projeto, o CLIENTE pagará o valor total de {{projeto.valor}} ({{projeto.valor_extenso}}), por boleto, PIX ou outro meio indicado pela FINTRIA.

8.2. O pagamento será feito nas parcelas abaixo. A parcela ligada a uma etapa vence depois da aceitação da entrega dessa etapa, na forma da Cláusula Quinta, e a FINTRIA enviará a cobrança quando isso acontecer:

{{projeto.parcelas}}

8.3. O valor é fixo para o escopo contratado e não será reajustado durante o prazo do projeto. Se o projeto passar de 12 (doze) meses por motivo que não seja atraso da FINTRIA, as parcelas ainda não pagas serão corrigidas pela variação do IPCA/IBGE desde a assinatura.

8.4. Despesas de terceiros feitas a pedido do CLIENTE (como viagens, taxas ou softwares exclusivos do CLIENTE) serão reembolsadas mediante comprovante, desde que previamente autorizadas.

8.5. O atraso no pagamento sujeitará o CLIENTE a multa de 2% (dois por cento) sobre o valor em atraso, juros de 1% (um por cento) ao mês, calculados por dia de atraso, e atualização monetária pelo IPCA/IBGE. Com atraso superior a 15 (quinze) dias, a FINTRIA poderá suspender o projeto após aviso por escrito, e os prazos ficarão suspensos até a regularização. Persistindo o atraso, a FINTRIA poderá encerrar o contrato por justa causa, cobrar os valores devidos pelos meios legais e, após aviso prévio ao CLIENTE, levar o débito a protesto ou a cadastros de proteção ao crédito.

# CLÁUSULA NONA — ENCERRAMENTO ANTECIPADO

9.1. Desistência: o CLIENTE pode desistir deste contrato em até 7 (sete) dias contados da assinatura, por qualquer dos canais da cláusula 15, sem multa e sem precisar justificar. Nesse caso, a FINTRIA devolverá integralmente, em até 10 (dez) dias, os valores que tiver recebido, com atualização monetária.

9.2. Depois desse prazo, o CLIENTE poderá desistir do projeto a qualquer tempo, por aviso escrito. Nesse caso, serão devidos os valores das etapas concluídas e da etapa em andamento, calculados pela proporção das etapas do Anexo de Projeto. Os valores já pagos que correspondam a etapas não iniciadas serão devolvidos em até 15 (quinze) dias.

9.3. Qualquer das partes poderá encerrar o contrato imediatamente, por aviso escrito, se a outra descumprir obrigação relevante e não corrigir a falha em até 10 (dez) dias após ser avisada, ou se a FINTRIA encerrar suas atividades. Se a FINTRIA der causa ao encerramento, ela devolverá o que tiver recebido por etapas não entregues.

9.4. No encerramento antecipado, a FINTRIA entregará ao CLIENTE o trabalho já feito, no estado em que estiver, e os documentos dele em seu poder, em até 15 (quinze) dias.

# CLÁUSULA DÉCIMA — RESPONSABILIDADES

10.1. Cada parte responde pelos danos que causar à outra por descumprimento deste contrato, na forma da lei.

10.2. A FINTRIA não responde por consequências de: (a) informações enviadas incompletas, incorretas ou com atraso; (b) decisões tomadas pelo CLIENTE com base nas entregas, inclusive os preços efetivamente praticados; (c) mudanças posteriores de custos, tributos, mercado ou legislação; (d) caso fortuito ou força maior.

10.3. As situações da cláusula 10.2 descrevem fatos que não dependem da FINTRIA e não limitam a responsabilidade dela prevista no Código de Defesa do Consumidor.

# CLÁUSULA DÉCIMA PRIMEIRA — PROPRIEDADE DAS ENTREGAS

11.1. Depois do pagamento integral, o CLIENTE poderá usar livremente as entregas do projeto (relatórios, tabelas de preço, planilhas preenchidas e apresentações) em sua própria atividade, por prazo indeterminado.

11.2. Métodos, modelos de planilha, ferramentas, materiais de treinamento e conhecimentos próprios da FINTRIA continuam sendo dela. O CLIENTE recebe licença de uso, não exclusiva e intransferível, das ferramentas entregues, para uso interno, e não poderá revendê-las nem distribuí-las a terceiros.

11.3. A FINTRIA poderá reutilizar seus métodos e conhecimentos em outros trabalhos, sem usar informações confidenciais do CLIENTE.

# CLÁUSULA DÉCIMA SEGUNDA — CONFIDENCIALIDADE

12.1. As partes manterão sigilo sobre todas as informações financeiras, comerciais, técnicas e pessoais a que tiverem acesso por causa deste contrato, como custos, preços, renda e dados de clientes, usando-as apenas para os fins dele.

12.2. Não há quebra de sigilo quando a informação já for pública, quando sua divulgação for exigida por lei ou ordem de autoridade competente (com aviso à outra parte, quando permitido) ou quando autorizada por escrito.

12.3. O dever de sigilo continua por 5 (cinco) anos após o fim deste contrato e, para dados pessoais e senhas, por tempo indeterminado.

# CLÁUSULA DÉCIMA TERCEIRA — PROTEÇÃO DE DADOS PESSOAIS (LGPD)

13.1. As partes cumprirão a Lei nº 13.709/2018 (Lei Geral de Proteção de Dados Pessoais — LGPD).

13.2. A FINTRIA trata os dados pessoais do CLIENTE (como nome, CPF, contatos, custos, receitas e dados de clientes) para executar este contrato, cumprir obrigações legais e exercer seus direitos, inclusive a prova da contratação. Dados de terceiros presentes nos documentos do CLIENTE são usados apenas para este projeto.

13.3. A FINTRIA se obriga a: (a) adotar medidas de segurança técnicas e administrativas adequadas; (b) limitar o acesso aos dados aos profissionais que precisam deles, sob dever de sigilo; (c) não usar nem compartilhar os dados para outra finalidade, como publicidade de terceiros; (d) comunicar ao CLIENTE e à Autoridade Nacional de Proteção de Dados (ANPD), nos casos exigidos por lei, incidente de segurança que possa causar risco ou dano relevante.

13.4. O CLIENTE pode, a qualquer tempo, pedir à FINTRIA a confirmação e o acesso aos seus dados, a correção, a portabilidade e as demais providências garantidas pela LGPD, pelos canais da cláusula 15. A FINTRIA pode usar fornecedores de tecnologia (como armazenamento em nuvem e e-mail) com garantias de segurança compatíveis, alguns com dados fora do Brasil, com as garantias exigidas pela LGPD.

13.5. Ao fim do contrato, a FINTRIA devolverá ao CLIENTE os documentos dele e eliminará os dados pessoais que não precisar guardar para cumprir obrigação legal ou para exercer seus direitos, pelo prazo legal.

# CLÁUSULA DÉCIMA QUARTA — INTEGRIDADE

14.1. As partes se comprometem a cumprir a Lei nº 12.846/2013 (Lei Anticorrupção) e a não oferecer, prometer ou receber vantagem indevida de qualquer pessoa, pública ou privada, em relação a este contrato.

# CLÁUSULA DÉCIMA QUINTA — COMUNICAÇÕES

15.1. As comunicações entre as partes serão feitas por escrito, para os e-mails indicados neste contrato ou outros que as partes informarem depois, ou pelos canais oficiais da FINTRIA. Aprovações de entregas, mudanças de escopo e avisos de suspensão ou encerramento serão feitos por e-mail.

15.2. Cada parte deve manter seus contatos atualizados. A comunicação enviada ao último e-mail informado é considerada recebida.

15.3. Atendimento: de segunda a sexta-feira, das 8h às 11h e das 13h às 18h (horário de Brasília), exceto feriados nacionais e do município da sede da FINTRIA. As solicitações recebidas nesse horário serão respondidas em até 1 (um) dia útil.

# CLÁUSULA DÉCIMA SEXTA — CONTRATAÇÃO ELETRÔNICA

16.1. As partes concordam em celebrar este contrato, seus anexos e aditivos por meio eletrônico e reconhecem como válida a assinatura feita por aceite no sistema da FINTRIA, com identificação de quem assina por código de confirmação enviado ao e-mail informado, nos termos do art. 10, § 2º, da Medida Provisória nº 2.200-2/2001.

16.2. A FINTRIA guardará as evidências do aceite: nome, CPF e e-mail de quem assinou, data e hora, endereço IP, navegador utilizado e o código de verificação (hash SHA-256) do texto aceito, que permite conferir que o texto não foi alterado.

16.3. O CLIENTE declara ser o titular do CPF informado e assinar pessoalmente.

# CLÁUSULA DÉCIMA SÉTIMA — DISPOSIÇÕES GERAIS

17.1. Não há vínculo de emprego ou de subordinação entre a FINTRIA, seus profissionais e o CLIENTE.

17.2. Nenhuma das partes poderá transferir este contrato a terceiros sem concordância da outra.

17.3. A tolerância de uma parte com o descumprimento da outra não altera o contrato nem impede a cobrança posterior.

17.4. Se alguma cláusula for considerada inválida, as demais continuam válidas.

17.5. A FINTRIA só usará o nome ou a marca do CLIENTE em sua lista de clientes, portfólio ou depoimentos com autorização expressa dada em documento separado, que pode ser revogada a qualquer tempo. Estudos de caso só serão divulgados sem dados que identifiquem o CLIENTE, salvo essa autorização.

17.6. Alterações deste contrato devem ser feitas por escrito, inclusive por aditivo aceito eletronicamente.

17.7. As questões deste contrato serão resolvidas no foro do domicílio do CLIENTE.

# PARTE II — ANEXO DE PROJETO: PRECIFICAÇÃO

# CLÁUSULA DÉCIMA OITAVA — OBJETIVO

18.1. Calcular, com base nos custos e despesas reais do CLIENTE, o preço mínimo e o preço sugerido dos produtos ou serviços indicados, e entregar ao CLIENTE uma forma de manter esses preços atualizados.

# CLÁUSULA DÉCIMA NONA — ETAPAS E ENTREGAS

19.1. O projeto é executado nas etapas abaixo. Para o cálculo do valor devido em caso de desistência depois do prazo da cláusula 9.1 (cláusula 9.2), cada etapa corresponde ao percentual indicado do valor total.

- Etapa 1 — Diagnóstico (30%): reunião de início, lista de informações necessárias, levantamento dos custos diretos, das despesas fixas e variáveis, dos tributos sobre a venda (informados pelo CLIENTE ou pelo seu contador) e do volume de vendas. Entrega: resumo do diagnóstico, com as premissas adotadas.
- Etapa 2 — Cálculo dos preços (40%): custo por produto ou serviço, rateio das despesas fixas, margem de contribuição, ponto de equilíbrio, preço mínimo e preço sugerido para a margem desejada pelo CLIENTE. Entrega: tabela de preços e relatório de análise.
- Etapa 3 — Apresentação e treinamento (30%): reunião de apresentação dos resultados e treinamento da pessoa indicada pelo CLIENTE para atualizar os preços. Entrega: ferramenta (planilha) de precificação preenchida e material de apoio.

19.2. Quantidade de produtos ou serviços analisados, número de reuniões e outros limites do projeto são os da proposta comercial aceita e dos serviços listados na cláusula 2.1.

# CLÁUSULA VIGÉSIMA — O QUE NÃO ESTÁ INCLUÍDO

20.1. Salvo contratação específica, não fazem parte do projeto: (a) planejamento tributário ou definição do regime de tributação; (b) contabilidade de custos para fins fiscais; (c) pesquisa de mercado ou de preços de concorrentes; (d) cadastro dos novos preços em sistemas, lojas virtuais ou tabelas do CLIENTE; (e) acompanhamento mensal dos resultados depois da entrega final, que pode ser contratado à parte.

# CLÁUSULA VIGÉSIMA PRIMEIRA — INFORMAÇÕES DO CLIENTE

21.1. Para o projeto, o CLIENTE fornecerá, no mínimo: relatório de vendas por produto ou serviço, notas de compra ou fichas técnicas dos produtos, relação de despesas fixas dos últimos meses, folha de pagamento resumida (sem necessidade de dados pessoais dos empregados) e as alíquotas de tributos sobre a venda.

21.2. A qualidade dos preços calculados depende da qualidade dessas informações. Premissas e estimativas usadas por falta de dados serão indicadas nas entregas.

# CLÁUSULA VIGÉSIMA SEGUNDA — CRONOGRAMA

22.1. O projeto será concluído em {{projeto.prazo}} a partir do início, distribuídos entre as etapas conforme combinado na reunião de início, observada a cláusula 4.2.

# Observações

{{contrato.observacoes}}

{{contratada.cidade}}, {{data.hoje}}.$tpl$, revision = revision + 1, updated_at = now()
  WHERE name = 'Projeto — Pessoa física (consumidor)' AND updated_by IS NULL;
 IF NOT FOUND THEN
  RAISE NOTICE 'Modelo "Projeto — Pessoa física (consumidor)" não atualizado (editado na tela ou inexistente). Troque o anexo pelo de Precificação à mão.';
 END IF;
END $do$;

INSERT INTO adm_private.schema_migrations (version) VALUES ('046_anexo_projeto_pessoa_fisica');
NOTIFY pgrst, 'reload schema';
COMMIT;
