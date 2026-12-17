-- Modelos de contrato para cliente pessoa física (consumidor, Código de Defesa do Consumidor):
--  • "BPO Financeiro — Pessoa física (consumidor)": serviço mensal, a partir do modelo da 016;
--  • "Projeto — Pessoa física (consumidor)": projeto com começo, meio e fim, a partir do modelo da
--    017 (com as parcelas da 018), com anexo de organização financeira pessoal.
-- Os dois: sem teto de responsabilidade, foro no domicílio do cliente, desistência em 7 dias e
-- proteção de dados adaptada. O sistema escolhe sozinho o modelo de pessoa física quando o cliente
-- do contrato tem CPF (pelo nome: "Pessoa física"; projeto pelo nome "Projeto").
-- Ponto de partida: revisar com advogado antes do uso (ver docs/contrato-modelo.md).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

INSERT INTO adm_private.contract_templates (name, body)
SELECT 'BPO Financeiro — Pessoa física (consumidor)', $tpl$# CONTRATO DE PRESTAÇÃO DE SERVIÇOS — PESSOA FÍSICA Nº {{contrato.numero}}

CONTRATADA: {{contratada.nome}}, inscrita no CNPJ sob o nº {{contratada.documento}}, com sede em {{contratada.endereco}}, neste ato representada por {{contratada.representante}}, doravante FINTRIA.

CONTRATANTE: {{cliente.nome}}, inscrito(a) no CPF sob o nº {{cliente.documento}}, residente em {{cliente.endereco}}, e-mail {{cliente.email}}, doravante CLIENTE.

As partes acima identificadas celebram este contrato, que se rege pelas cláusulas abaixo.

Este contrato segue o Código de Defesa do Consumidor (Lei nº 8.078/1990), e nenhuma cláusula limita os direitos que ele garante ao CLIENTE.

Resumo das condições:

- Serviço: BPO Financeiro pessoal (organização e execução da rotina financeira do CLIENTE)
- Plano: {{plano.nome}}
- Mensalidade: {{valor.mensal}} ({{valor.mensal_extenso}}), com vencimento no dia {{contrato.vencimento}} de cada mês
- Implantação (cobrança única): {{valor.implantacao}}
- Início: {{contrato.inicio}}
- Prazo: {{contrato.prazo}}
- Reajuste: anual, pelo IPCA/IBGE
- Desistência: em até 7 (sete) dias da assinatura, sem multa e com devolução integral (cláusula 13.2)
- Aviso prévio para encerrar depois disso: 30 (trinta) dias, sem multa

# PARTE I — CONDIÇÕES GERAIS

As Condições Gerais valem para todos os serviços da FINTRIA. O que é próprio de cada serviço está no Anexo de Serviço correspondente (Parte II).

# 1. Estrutura do contrato

1.1. Este contrato é formado por: (a) estas Condições Gerais; (b) o Anexo de Serviço contratado (Parte II); e (c) a proposta comercial aceita pelo CLIENTE, que define plano, volumes de referência e preços.

1.2. Em caso de conflito, prevalece primeiro o Anexo de Serviço, depois estas Condições Gerais e, por último, a proposta comercial.

1.3. Outros serviços da FINTRIA (por exemplo, precificação, consultoria ou implantação de rotinas) poderão ser incluídos a qualquer tempo, por meio de novo Anexo de Serviço ou aditivo aceito pelas partes, inclusive por meio eletrônico. Os novos serviços seguirão estas Condições Gerais.

# 2. Objeto

2.1. A FINTRIA prestará ao CLIENTE os serviços descritos no Anexo de Serviço, no plano {{plano.nome}}, que compreende:

{{plano.servicos}}

2.2. Serviços não listados neste contrato só serão prestados mediante orçamento prévio aprovado pelo CLIENTE por escrito (o e-mail é suficiente), e serão cobrados à parte.

# 3. Natureza e limites dos serviços

3.1. Os serviços são de apoio operacional e administrativo. As decisões sobre as finanças do CLIENTE, inclusive sobre quais pagamentos fazer, quando e com quais recursos, são sempre dele.

3.2. A FINTRIA não presta serviços privativos de contador (como a declaração de imposto de renda, o cálculo de tributos e a folha de pagamento de empregados domésticos), de advogado ou de consultor de investimentos. Quando o serviço depender desses profissionais, a FINTRIA trabalhará em conjunto com os profissionais indicados e contratados pelo CLIENTE.

3.3. A FINTRIA se obriga a executar os serviços com diligência e boa técnica, mas não garante resultados financeiros do CLIENTE, como economia, quitação de dívidas ou sobra de dinheiro no mês.

# 4. Obrigações do CLIENTE

4.1. Enviar à FINTRIA, nos prazos e pelos canais combinados, os documentos e informações necessários aos serviços, respondendo pela veracidade, integridade e legalidade deles.

4.2. Fornecer os acessos necessários (bancos, aplicativos financeiros e outros), preferencialmente com usuários próprios para a equipe da FINTRIA e com o menor nível de permissão suficiente para o serviço.

4.3. Aprovar, nos prazos combinados, os pagamentos e demais operações que dependam da sua autorização.

4.4. Manter saldo suficiente para os pagamentos programados.

4.5. Informar à FINTRIA, em até 5 (cinco) dias úteis, mudanças relevantes, como troca de contas bancárias, de endereço, de e-mail ou de telefone.

4.6. Responder às solicitações da FINTRIA dentro de prazo razoável.

4.7. Pagar a mensalidade e os demais valores deste contrato nos vencimentos.

# 5. Obrigações da FINTRIA

5.1. Executar os serviços com zelo, ética e dentro dos prazos combinados, por profissionais capacitados e sob sua responsabilidade.

5.2. Usar os acessos e informações do CLIENTE apenas para executar este contrato.

5.3. Apontar ao CLIENTE, assim que identificar, falhas de documentos, divergências ou riscos percebidos na rotina financeira.

5.4. Manter registro das solicitações, entregas e aprovações, permitindo ao CLIENTE conferir o que foi feito.

5.5. Cumprir a cláusula de proteção de dados (cláusula 10) e de confidencialidade (cláusula 9).

# 6. Preço, pagamento e reajuste

6.1. Pelos serviços, o CLIENTE pagará a mensalidade de {{valor.mensal}} ({{valor.mensal_extenso}}), com vencimento no dia {{contrato.vencimento}} de cada mês, por boleto, PIX ou outro meio indicado pela FINTRIA.

6.2. Valor de implantação (cobrança única), quando houver: {{valor.implantacao}}.

6.3. A primeira mensalidade será proporcional aos dias entre o início dos serviços e o primeiro vencimento.

6.4. Os valores serão reajustados a cada 12 (doze) meses, contados do início deste contrato, pela variação acumulada do IPCA/IBGE no período ou, se ele for extinto, pelo índice oficial que o substituir. Variação negativa não reduz o valor.

6.5. A mensalidade foi calculada com base nos volumes de referência da proposta comercial (por exemplo, quantidade de contas bancárias, lançamentos ou documentos). Se o volume real ficar acima do previsto por 3 (três) meses seguidos, ou se o CLIENTE pedir mudança de escopo, a FINTRIA poderá propor novo valor, com a memória de cálculo. O novo valor só valerá com a concordância expressa do CLIENTE. Sem acordo, qualquer das partes poderá encerrar o contrato nos termos da cláusula 13, sem multa.

6.6. Despesas de terceiros feitas a pedido do CLIENTE (taxas, emolumentos, tarifas, certificados digitais, softwares exclusivos do CLIENTE) serão pagas pelo CLIENTE ou reembolsadas mediante comprovante, desde que previamente autorizadas.

# 7. Atraso no pagamento

7.1. O atraso no pagamento sujeitará o CLIENTE a multa de 2% (dois por cento) sobre o valor em atraso, juros de 1% (um por cento) ao mês, calculados por dia de atraso, e atualização monetária pelo IPCA/IBGE.

7.2. Com atraso superior a 30 (trinta) dias, a FINTRIA poderá suspender os serviços após aviso por escrito com 5 (cinco) dias úteis de antecedência, até a regularização. Durante a suspensão, a FINTRIA não responde por obrigações e prazos do CLIENTE que dependiam dos serviços suspensos.

7.3. Persistindo o atraso, a FINTRIA poderá encerrar o contrato por justa causa, cobrar os valores devidos pelos meios legais e, após aviso prévio ao CLIENTE, levar o débito a protesto ou a cadastros de proteção ao crédito.

# 8. Responsabilidades

8.1. Cada parte responde pelos danos que causar à outra por descumprimento deste contrato, na forma da lei.

8.2. A FINTRIA responde pelas multas, juros e encargos que o CLIENTE vier a pagar por falha comprovada da FINTRIA na execução dos serviços, como pagamento agendado com erro ou fora do prazo, tendo recebido em tempo as informações, a aprovação e o saldo necessários.

8.3. A FINTRIA não responde por consequências de: (a) documentos ou informações enviados com atraso, incompletos ou incorretos; (b) falta de saldo ou de aprovação do CLIENTE; (c) falhas de bancos, sistemas ou serviços de terceiros, inclusive indisponibilidade; (d) decisões tomadas pelo CLIENTE; (e) fatos anteriores ao início dos serviços ou praticados por prestadores anteriores; (f) caso fortuito ou força maior.

8.4. As situações da cláusula 8.3 descrevem fatos que não dependem da FINTRIA e não limitam a responsabilidade dela prevista no Código de Defesa do Consumidor.

8.5. Para que a FINTRIA possa se manifestar e, se for o caso, recorrer da cobrança, o CLIENTE deverá informá-la por escrito assim que tomar conhecimento de qualquer multa, autuação ou cobrança atribuída aos serviços.

# 9. Confidencialidade

9.1. As partes manterão sigilo sobre todas as informações financeiras, comerciais, técnicas e pessoais a que tiverem acesso por causa deste contrato, usando-as apenas para os fins dele.

9.2. Não há quebra de sigilo quando a informação já for pública, quando sua divulgação for exigida por lei ou ordem de autoridade competente (com aviso à outra parte, quando permitido) ou quando autorizada por escrito.

9.3. O dever de sigilo continua por 5 (cinco) anos após o fim deste contrato e, para dados pessoais e senhas, por tempo indeterminado.

# 10. Proteção de dados pessoais (LGPD)

10.1. As partes cumprirão a Lei nº 13.709/2018 (Lei Geral de Proteção de Dados Pessoais — LGPD).

10.2. A FINTRIA trata os dados pessoais do CLIENTE (como nome, CPF, contatos, contas e movimentações financeiras) para executar este contrato, cumprir obrigações legais e exercer seus direitos, inclusive a prova da contratação. Os dados de terceiros presentes nos documentos do CLIENTE (por exemplo, de quem ele paga ou de quem recebe) são usados apenas para os pagamentos, registros e relatórios deste contrato.

10.3. A FINTRIA se obriga a: (a) adotar medidas de segurança técnicas e administrativas adequadas, como controle de acesso, senhas individuais e registro das operações; (b) limitar o acesso aos dados aos profissionais que precisam deles, sob dever de sigilo; (c) não usar nem compartilhar os dados para outra finalidade, como publicidade de terceiros; (d) comunicar ao CLIENTE e à Autoridade Nacional de Proteção de Dados (ANPD), nos casos exigidos por lei, incidente de segurança que possa causar risco ou dano relevante.

10.4. O CLIENTE pode, a qualquer tempo, pedir à FINTRIA a confirmação e o acesso aos seus dados, a correção, a portabilidade e as demais providências garantidas pela LGPD, pelos canais da cláusula 14.

10.5. A FINTRIA pode usar fornecedores de tecnologia (por exemplo, armazenamento em nuvem, e-mail e automação) que ofereçam garantias de segurança compatíveis. Alguns desses fornecedores podem armazenar dados fora do Brasil, com as garantias exigidas pela LGPD.

10.6. Ao fim do contrato, a FINTRIA devolverá ao CLIENTE os documentos dele e eliminará os dados pessoais que não precisar guardar para cumprir obrigação legal ou para exercer seus direitos, pelo prazo legal.

# 11. Acessos, senhas e procurações

11.1. Os acessos fornecidos pelo CLIENTE serão usados exclusivamente para os serviços contratados, pelos profissionais da FINTRIA designados para isso.

11.2. Sempre que o sistema permitir, o CLIENTE criará usuários próprios para a FINTRIA, com permissão para consultar, lançar e agendar, ficando com o CLIENTE a aprovação final de pagamentos e transferências, salvo autorização diferente, dada por escrito.

11.3. O CLIENTE poderá alterar ou cancelar os acessos a qualquer tempo, devendo avisar a FINTRIA. Ao fim do contrato, o CLIENTE deverá cancelar os acessos e trocar as senhas compartilhadas; a FINTRIA deixará de usá-los na data do término.

11.4. Quando algum serviço exigir representação do CLIENTE perante bancos, órgãos públicos ou terceiros, o CLIENTE outorgará procuração específica, em documento separado, com os poderes necessários e pelo prazo deste contrato.

# 12. Integridade e prevenção à lavagem de dinheiro

12.1. As partes se comprometem a cumprir a Lei nº 12.846/2013 (Lei Anticorrupção) e a não oferecer, prometer ou receber vantagem indevida de qualquer pessoa, pública ou privada, em relação a este contrato.

12.2. O CLIENTE declara que seus recursos têm origem lícita e reconhece que a FINTRIA pode estar sujeita a deveres da Lei nº 9.613/1998 (prevenção à lavagem de dinheiro), inclusive de identificação de clientes, guarda de registros e comunicação de operações às autoridades competentes, nos casos previstos em lei, sem que isso represente quebra de sigilo ou descumprimento deste contrato.

12.3. A FINTRIA poderá recusar-se a executar operação que considere atípica ou sem justificativa aparente, informando o CLIENTE, quando a lei permitir.

# 13. Prazo e encerramento

13.1. Este contrato começa em {{contrato.inicio}} e vigora pelo prazo de {{contrato.prazo}}.

13.2. Desistência: o CLIENTE pode desistir deste contrato em até 7 (sete) dias contados da assinatura, por qualquer dos canais da cláusula 14, sem multa e sem precisar justificar. Nesse caso, a FINTRIA devolverá integralmente, em até 10 (dez) dias, os valores que tiver recebido, com atualização monetária.

13.3. Depois desse prazo, qualquer das partes poderá encerrar o contrato, sem multa, mediante aviso por escrito com 30 (trinta) dias de antecedência. Durante o aviso, os serviços continuam a ser prestados e pagos normalmente.

13.4. O contrato poderá ser encerrado imediatamente, por aviso escrito, se a outra parte descumprir obrigação relevante e não corrigir a falha em até 10 (dez) dias após ser avisada, ou se a FINTRIA encerrar suas atividades.

13.5. No encerramento, a FINTRIA entregará ao CLIENTE, em até 15 (quinze) dias, os documentos dele que estiverem em seu poder e os relatórios dos serviços já prestados, no formato em que são produzidos. Ferramentas, planilhas-modelo e métodos próprios da FINTRIA não fazem parte da entrega.

13.6. Fora da desistência da cláusula 13.2, o encerramento não dispensa o pagamento dos serviços prestados até a data do término nem as obrigações de sigilo e proteção de dados.

# 14. Comunicações

14.1. As comunicações entre as partes serão feitas por escrito, para os e-mails indicados neste contrato ou outros que as partes informarem depois, ou pelos canais oficiais da FINTRIA. Mensagens de aplicativos servem para o dia a dia, mas avisos de encerramento, suspensão e cobrança serão feitos por e-mail.

14.2. Cada parte deve manter seus contatos atualizados. A comunicação enviada ao último e-mail informado é considerada recebida.

# 15. Contratação eletrônica

15.1. As partes concordam em celebrar este contrato, seus anexos e aditivos por meio eletrônico e reconhecem como válida a assinatura feita por aceite no sistema da FINTRIA, com identificação de quem assina por código de confirmação enviado ao e-mail informado, nos termos do art. 10, § 2º, da Medida Provisória nº 2.200-2/2001.

15.2. A FINTRIA guardará as evidências do aceite: nome, CPF e e-mail de quem assinou, data e hora, endereço IP, navegador utilizado e o código de verificação (hash SHA-256) do texto aceito, que permite conferir que o texto não foi alterado.

15.3. O CLIENTE declara ser o titular do CPF informado e assinar pessoalmente.

# 16. Disposições gerais

16.1. Não há vínculo de emprego ou de subordinação entre a FINTRIA, seus profissionais e o CLIENTE.

16.2. Nenhuma das partes poderá transferir este contrato a terceiros sem concordância da outra, salvo em caso de reorganização societária da FINTRIA, mantidas as condições contratadas.

16.3. A tolerância de uma parte com o descumprimento da outra não altera o contrato nem impede a cobrança posterior.

16.4. Se alguma cláusula for considerada inválida, as demais continuam válidas.

16.5. A FINTRIA só usará o nome ou a marca do CLIENTE em sua lista de clientes, portfólio ou depoimentos com autorização expressa dada em documento separado, que pode ser revogada a qualquer tempo.

16.6. Alterações deste contrato devem ser feitas por escrito, inclusive por aditivo aceito eletronicamente.

16.7. As questões deste contrato serão resolvidas no foro do domicílio do CLIENTE.

# PARTE II — ANEXO DE SERVIÇO: BPO FINANCEIRO PESSOAL

# A1. Descrição do serviço

A1.1. O BPO Financeiro pessoal é a organização e a execução, pela FINTRIA, da rotina financeira do CLIENTE, com base nos documentos, acessos e aprovações fornecidos por ele. Conforme o plano contratado (cláusula 2.1), pode incluir:

- contas a pagar: cadastro, conferência de documentos, lançamento e agendamento de pagamentos para aprovação do CLIENTE;
- registro dos recebimentos (por exemplo, salário, aluguéis e outras rendas);
- conciliação bancária das contas indicadas pelo CLIENTE;
- orçamento mensal e fluxo de caixa realizado e projetado;
- relatórios de acompanhamento (por exemplo, gastos por categoria e contas a vencer);
- organização dos documentos para a declaração de imposto de renda, feita pelo contador do CLIENTE.

A1.2. Só fazem parte do serviço os itens do plano contratado e os extras indicados na proposta comercial aceita.

# A2. O que não está incluído

A2.1. Salvo contratação específica, não fazem parte do BPO Financeiro pessoal: (a) declaração de imposto de renda, cálculo de tributos e folha de pagamento de empregados domésticos; (b) organização ou conciliação de períodos anteriores ao início do contrato; (c) cobrança judicial ou extrajudicial por advogado; (d) consultoria jurídica ou tributária; (e) negociação com bancos e credores em nome do CLIENTE; (f) atendimento presencial fora da rotina combinada; (g) recomendação de investimentos ou de produtos financeiros.

# A3. Rotina e prazos

A3.1. O CLIENTE enviará os documentos de pagamento (boletos, notas, guias e similares) com pelo menos 2 (dois) dias úteis de antecedência do vencimento. Documentos enviados depois disso serão tratados assim que possível, sem garantia de pagamento no prazo.

A3.2. A FINTRIA disponibilizará ao CLIENTE os pagamentos para aprovação com pelo menos 1 (um) dia útil de antecedência do vencimento, quando os documentos tiverem sido recebidos no prazo da cláusula A3.1.

A3.3. A conciliação bancária e os relatórios do mês serão entregues até o 10º (décimo) dia útil do mês seguinte, desde que o CLIENTE tenha enviado os extratos, documentos e respostas necessários até o 5º (quinto) dia útil.

A3.4. O canal de envio de documentos e de aprovação será o indicado pela FINTRIA na implantação (por exemplo, e-mail dedicado, pasta compartilhada ou sistema de gestão).

A3.5. Pendências de documentos ou informações serão comunicadas ao CLIENTE. Enquanto não resolvidas, os prazos que dependerem delas ficam suspensos.

# A4. Pagamentos e movimentação de recursos

A4.1. A FINTRIA não movimenta recursos do CLIENTE em nome próprio, não recebe valores do CLIENTE para pagar terceiros e não adianta recursos.

A4.2. A aprovação final de pagamentos e transferências é do CLIENTE, na forma da cláusula 11.2. Se o CLIENTE autorizar por escrito que a FINTRIA execute pagamentos, isso valerá apenas dentro dos limites e das contas indicados nessa autorização.

A4.3. A FINTRIA não responde por pagamentos não feitos por falta de saldo, de limite, de aprovação do CLIENTE ou por bloqueio do banco.

# A5. Implantação

A5.1. A implantação compreende o levantamento da rotina, a organização dos acessos, o cadastro inicial de contas, categorias e favorecidos, e a definição dos canais e prazos, e deve ocorrer nos primeiros 30 (trinta) dias do contrato, dependendo das informações do CLIENTE.

A5.2. Valor de implantação, quando houver: {{valor.implantacao}}.

# Observações

{{contrato.observacoes}}

{{contratada.cidade}}, {{data.hoje}}.$tpl$
WHERE NOT EXISTS (SELECT 1 FROM adm_private.contract_templates WHERE lower(name) = lower('BPO Financeiro — Pessoa física (consumidor)'));

INSERT INTO adm_private.contract_templates (name, body)
SELECT 'Projeto — Pessoa física (consumidor)', $tpl$# CONTRATO DE PRESTAÇÃO DE SERVIÇOS POR PROJETO — PESSOA FÍSICA Nº {{contrato.numero}}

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

# 1. Estrutura do contrato

1.1. Este contrato é formado por: (a) estas Condições Gerais; (b) o Anexo de Projeto (Parte II), que descreve etapas, entregas e cronograma; e (c) a proposta comercial aceita pelo CLIENTE.

1.2. Em caso de conflito, prevalece primeiro o Anexo de Projeto, depois estas Condições Gerais e, por último, a proposta comercial.

# 2. Objeto

2.1. A FINTRIA executará para o CLIENTE o projeto {{plano.nome}}, que compreende:

{{plano.servicos}}

2.2. O detalhamento das etapas, das entregas e do que não está incluído está no Anexo de Projeto. Atividades não previstas dependem de aditivo ou de orçamento aprovado pelo CLIENTE por escrito (o e-mail é suficiente).

# 3. Natureza e limites dos serviços

3.1. O projeto é um trabalho técnico de análise e de apoio à decisão. As decisões sobre as finanças do CLIENTE são sempre dele.

3.2. A FINTRIA não presta serviços privativos de contador (como a declaração de imposto de renda e o cálculo de tributos), de advogado ou de consultor de investimentos. Quando o projeto depender desses profissionais, a informação será fornecida pelo CLIENTE ou pelos profissionais que ele contrata.

3.3. A FINTRIA se obriga a executar o projeto com diligência e boa técnica, mas não garante resultados financeiros do CLIENTE, como economia, quitação de dívidas ou aumento de patrimônio, que dependem também das escolhas do CLIENTE.

# 4. Prazo, cronograma e encerramento

4.1. O projeto começa em {{contrato.inicio}} e deve ser concluído em {{projeto.prazo}}, conforme o cronograma do Anexo de Projeto.

4.2. Os prazos da FINTRIA contam a partir do recebimento das informações e documentos necessários a cada etapa. Atrasos do CLIENTE no envio de informações, nas validações ou nas reuniões prorrogam os prazos pelo mesmo período.

4.3. Se o projeto ficar parado por mais de 30 (trinta) dias por falta de retorno do CLIENTE, a FINTRIA poderá, após aviso por escrito: (a) dar a etapa em andamento como concluída com as informações disponíveis; ou (b) encerrar o contrato nos termos da cláusula 9.3, sendo devidos os valores das etapas já concluídas e da etapa em andamento.

4.4. O contrato termina com a aceitação da entrega final e o pagamento integral, sem renovação automática. Acompanhamento posterior ou novos projetos dependem de nova contratação.

# 5. Entregas e aceitação

5.1. Ao concluir cada entrega prevista no Anexo de Projeto, a FINTRIA a enviará ao CLIENTE, que terá 5 (cinco) dias úteis para aprová-la ou apontar, por escrito e de forma específica, os ajustes necessários para que ela atenda ao que foi contratado.

5.2. Os ajustes apontados no prazo serão feitos pela FINTRIA sem custo adicional, desde que estejam dentro do escopo contratado. Cada entrega inclui até 2 (duas) rodadas de ajustes.

5.3. Se o CLIENTE não se manifestar no prazo da cláusula 5.1, a FINTRIA o lembrará por e-mail. Sem resposta em mais 5 (cinco) dias úteis depois desse lembrete, a entrega será considerada aceita.

5.4. Pedidos que mudem o que foi contratado (novos objetivos, novas contas, novos cenários, outra metodologia) são mudança de escopo, tratada na cláusula 7.

# 6. Obrigações das partes

6.1. O CLIENTE se obriga a: (a) acompanhar o projeto e validar as entregas; (b) fornecer, nos prazos do cronograma, as informações e documentos solicitados, respondendo pela veracidade e integridade deles; (c) participar das reuniões combinadas; (d) pagar o valor do projeto nos vencimentos.

6.2. A FINTRIA se obriga a: (a) executar o projeto com profissionais capacitados e sob sua responsabilidade; (b) cumprir o cronograma, observada a cláusula 4.2; (c) informar o CLIENTE sobre o andamento e sobre qualquer risco ao prazo ou ao resultado; (d) apontar as limitações das informações recebidas que afetem as conclusões.

# 7. Mudança de escopo

7.1. Qualquer das partes pode propor mudança de escopo. A FINTRIA informará o impacto no valor e no prazo, e a mudança só valerá depois de aprovada pelo CLIENTE por escrito (o e-mail é suficiente).

7.2. Sem aprovação, o projeto continua com o escopo original.

# 8. Preço e pagamento

8.1. Pelo projeto, o CLIENTE pagará o valor total de {{projeto.valor}} ({{projeto.valor_extenso}}), por boleto, PIX ou outro meio indicado pela FINTRIA.

8.2. O pagamento será feito nas parcelas e datas abaixo:

{{projeto.parcelas}}

8.3. O valor é fixo para o escopo contratado e não será reajustado durante o prazo do projeto. Se o projeto passar de 12 (doze) meses por motivo que não seja atraso da FINTRIA, as parcelas ainda não pagas serão corrigidas pela variação do IPCA/IBGE desde a assinatura.

8.4. Despesas de terceiros feitas a pedido do CLIENTE (como viagens, taxas ou softwares exclusivos do CLIENTE) serão reembolsadas mediante comprovante, desde que previamente autorizadas.

8.5. O atraso no pagamento sujeitará o CLIENTE a multa de 2% (dois por cento) sobre o valor em atraso, juros de 1% (um por cento) ao mês, calculados por dia de atraso, e atualização monetária pelo IPCA/IBGE. Com atraso superior a 15 (quinze) dias, a FINTRIA poderá suspender o projeto após aviso por escrito, e os prazos ficarão suspensos até a regularização. Persistindo o atraso, a FINTRIA poderá encerrar o contrato por justa causa, cobrar os valores devidos pelos meios legais e, após aviso prévio ao CLIENTE, levar o débito a protesto ou a cadastros de proteção ao crédito.

# 9. Encerramento antecipado

9.1. Desistência: o CLIENTE pode desistir deste contrato em até 7 (sete) dias contados da assinatura, por qualquer dos canais da cláusula 15, sem multa e sem precisar justificar. Nesse caso, a FINTRIA devolverá integralmente, em até 10 (dez) dias, os valores que tiver recebido, com atualização monetária.

9.2. Depois desse prazo, o CLIENTE poderá desistir do projeto a qualquer tempo, por aviso escrito. Nesse caso, serão devidos os valores das etapas concluídas e da etapa em andamento, calculados pela proporção das etapas do Anexo de Projeto. Os valores já pagos que correspondam a etapas não iniciadas serão devolvidos em até 15 (quinze) dias.

9.3. Qualquer das partes poderá encerrar o contrato imediatamente, por aviso escrito, se a outra descumprir obrigação relevante e não corrigir a falha em até 10 (dez) dias após ser avisada, ou se a FINTRIA encerrar suas atividades. Se a FINTRIA der causa ao encerramento, ela devolverá o que tiver recebido por etapas não entregues.

9.4. No encerramento antecipado, a FINTRIA entregará ao CLIENTE o trabalho já feito, no estado em que estiver, e os documentos dele em seu poder, em até 15 (quinze) dias.

# 10. Responsabilidades

10.1. Cada parte responde pelos danos que causar à outra por descumprimento deste contrato, na forma da lei.

10.2. A FINTRIA não responde por consequências de: (a) informações enviadas incompletas, incorretas ou com atraso; (b) decisões tomadas pelo CLIENTE com base nas entregas, inclusive os preços efetivamente praticados; (c) mudanças posteriores de custos, tributos, mercado ou legislação; (d) caso fortuito ou força maior.

10.3. As situações da cláusula 10.2 descrevem fatos que não dependem da FINTRIA e não limitam a responsabilidade dela prevista no Código de Defesa do Consumidor.

# 11. Propriedade das entregas

11.1. Depois do pagamento integral, o CLIENTE poderá usar livremente as entregas do projeto (relatórios, planilhas preenchidas e apresentações) para uso pessoal, por prazo indeterminado.

11.2. Métodos, modelos de planilha, ferramentas, materiais de treinamento e conhecimentos próprios da FINTRIA continuam sendo dela. O CLIENTE recebe licença de uso, não exclusiva e intransferível, das ferramentas entregues, para uso interno, e não poderá revendê-las nem distribuí-las a terceiros.

11.3. A FINTRIA poderá reutilizar seus métodos e conhecimentos em outros trabalhos, sem usar informações confidenciais do CLIENTE.

# 12. Confidencialidade

12.1. As partes manterão sigilo sobre todas as informações financeiras, comerciais, técnicas e pessoais a que tiverem acesso por causa deste contrato, como renda, gastos, dívidas e patrimônio, usando-as apenas para os fins dele.

12.2. Não há quebra de sigilo quando a informação já for pública, quando sua divulgação for exigida por lei ou ordem de autoridade competente (com aviso à outra parte, quando permitido) ou quando autorizada por escrito.

12.3. O dever de sigilo continua por 5 (cinco) anos após o fim deste contrato e, para dados pessoais e senhas, por tempo indeterminado.

# 13. Proteção de dados pessoais (LGPD)

13.1. As partes cumprirão a Lei nº 13.709/2018 (Lei Geral de Proteção de Dados Pessoais — LGPD).

13.2. A FINTRIA trata os dados pessoais do CLIENTE (como nome, CPF, contatos, renda, contas e gastos) para executar este contrato, cumprir obrigações legais e exercer seus direitos, inclusive a prova da contratação. Dados de terceiros presentes nos documentos do CLIENTE são usados apenas para este projeto.

13.3. A FINTRIA se obriga a: (a) adotar medidas de segurança técnicas e administrativas adequadas; (b) limitar o acesso aos dados aos profissionais que precisam deles, sob dever de sigilo; (c) não usar nem compartilhar os dados para outra finalidade, como publicidade de terceiros; (d) comunicar ao CLIENTE e à Autoridade Nacional de Proteção de Dados (ANPD), nos casos exigidos por lei, incidente de segurança que possa causar risco ou dano relevante.

13.4. O CLIENTE pode, a qualquer tempo, pedir à FINTRIA a confirmação e o acesso aos seus dados, a correção, a portabilidade e as demais providências garantidas pela LGPD, pelos canais da cláusula 15. A FINTRIA pode usar fornecedores de tecnologia (como armazenamento em nuvem e e-mail) com garantias de segurança compatíveis, alguns com dados fora do Brasil, com as garantias exigidas pela LGPD.

13.5. Ao fim do contrato, a FINTRIA devolverá ao CLIENTE os documentos dele e eliminará os dados pessoais que não precisar guardar para cumprir obrigação legal ou para exercer seus direitos, pelo prazo legal.

# 14. Integridade

14.1. As partes se comprometem a cumprir a Lei nº 12.846/2013 (Lei Anticorrupção) e a não oferecer, prometer ou receber vantagem indevida de qualquer pessoa, pública ou privada, em relação a este contrato.

# 15. Comunicações

15.1. As comunicações entre as partes serão feitas por escrito, para os e-mails indicados neste contrato ou outros que as partes informarem depois, ou pelos canais oficiais da FINTRIA. Aprovações de entregas, mudanças de escopo e avisos de suspensão ou encerramento serão feitos por e-mail.

15.2. Cada parte deve manter seus contatos atualizados. A comunicação enviada ao último e-mail informado é considerada recebida.

# 16. Contratação eletrônica

16.1. As partes concordam em celebrar este contrato, seus anexos e aditivos por meio eletrônico e reconhecem como válida a assinatura feita por aceite no sistema da FINTRIA, com identificação de quem assina por código de confirmação enviado ao e-mail informado, nos termos do art. 10, § 2º, da Medida Provisória nº 2.200-2/2001.

16.2. A FINTRIA guardará as evidências do aceite: nome, CPF e e-mail de quem assinou, data e hora, endereço IP, navegador utilizado e o código de verificação (hash SHA-256) do texto aceito, que permite conferir que o texto não foi alterado.

16.3. O CLIENTE declara ser o titular do CPF informado e assinar pessoalmente.

# 17. Disposições gerais

17.1. Não há vínculo de emprego ou de subordinação entre a FINTRIA, seus profissionais e o CLIENTE.

17.2. Nenhuma das partes poderá transferir este contrato a terceiros sem concordância da outra.

17.3. A tolerância de uma parte com o descumprimento da outra não altera o contrato nem impede a cobrança posterior.

17.4. Se alguma cláusula for considerada inválida, as demais continuam válidas.

17.5. A FINTRIA só usará o nome ou a marca do CLIENTE em sua lista de clientes, portfólio ou depoimentos com autorização expressa dada em documento separado, que pode ser revogada a qualquer tempo. Estudos de caso só serão divulgados sem dados que identifiquem o CLIENTE, salvo essa autorização.

17.6. Alterações deste contrato devem ser feitas por escrito, inclusive por aditivo aceito eletronicamente.

17.7. As questões deste contrato serão resolvidas no foro do domicílio do CLIENTE.

# PARTE II — ANEXO DE PROJETO: ORGANIZAÇÃO FINANCEIRA PESSOAL

# P1. Objetivo

P1.1. Organizar as finanças do CLIENTE: mostrar para onde vai o dinheiro, montar um orçamento mensal possível de cumprir e um plano para as dívidas e as metas, e ensinar o CLIENTE a manter esse controle sozinho.

# P2. Etapas e entregas

P2.1. O projeto é executado nas etapas abaixo. Para o cálculo do valor devido em caso de desistência depois do prazo da cláusula 9.1 (cláusula 9.2), cada etapa corresponde ao percentual indicado do valor total.

- Etapa 1 — Diagnóstico (30%): reunião de início, levantamento da renda, dos gastos dos últimos meses, das dívidas (valores, juros e prazos) e do patrimônio. Entrega: resumo do diagnóstico, com os gastos por categoria.
- Etapa 2 — Plano (40%): orçamento mensal, plano de pagamento ou renegociação das dívidas (sugestões para o CLIENTE decidir e negociar) e metas de reserva. Entrega: plano financeiro e planilha de orçamento preenchida.
- Etapa 3 — Apresentação e treinamento (30%): reunião de apresentação do plano e treinamento do CLIENTE para atualizar o orçamento. Entrega: planilha de controle e material de apoio.

P2.2. Número de reuniões e outros limites do projeto são os da proposta comercial aceita e dos serviços listados na cláusula 2.1.

# P3. O que não está incluído

P3.1. Salvo contratação específica, não fazem parte do projeto: (a) declaração de imposto de renda; (b) recomendação de investimentos ou de produtos financeiros; (c) negociação com bancos e credores em nome do CLIENTE; (d) consultoria jurídica; (e) acompanhamento mensal depois da entrega final, que pode ser contratado à parte (BPO Financeiro pessoal).

# P4. Informações do CLIENTE

P4.1. Para o projeto, o CLIENTE fornecerá, no mínimo: comprovantes de renda, extratos bancários e de cartão de crédito dos últimos meses e a lista das dívidas, com valores, juros e prazos.

P4.2. A qualidade do plano depende da qualidade dessas informações. Premissas e estimativas usadas por falta de dados serão indicadas nas entregas.

# P5. Cronograma

P5.1. O projeto será concluído em {{projeto.prazo}} a partir do início, distribuídos entre as etapas conforme combinado na reunião de início, observada a cláusula 4.2.

# Observações

{{contrato.observacoes}}

{{contratada.cidade}}, {{data.hoje}}.$tpl$
WHERE NOT EXISTS (SELECT 1 FROM adm_private.contract_templates WHERE lower(name) = lower('Projeto — Pessoa física (consumidor)'));

INSERT INTO adm_private.schema_migrations (version) VALUES ('028_modelo_pessoa_fisica');
NOTIFY pgrst, 'reload schema';
COMMIT;
