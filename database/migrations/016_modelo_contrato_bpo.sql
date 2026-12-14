-- Novo modelo de contrato da Fintria: Condições Gerais (valem para todos os serviços) + Anexo de
-- Serviço do BPO Financeiro. Feito a partir do contrato de exemplo da CJS, adaptado ao BPO
-- (a Fintria não presta serviços contábeis) e à legislação (ver docs/contrato-modelo.md).
-- Outros serviços (precificação e outros) entram como novos modelos com as mesmas Condições
-- Gerais e o próprio Anexo de Serviço.
-- O modelo da migração 010 é desativado apenas se nunca foi editado (revisão 1); quem já o
-- usou continua com ele. Ponto de partida: revisar com advogado antes do uso.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

INSERT INTO adm_private.contract_templates (name, body)
SELECT 'BPO Financeiro — Condições Gerais e Anexo de Serviço', $tpl$# CONTRATO DE PRESTAÇÃO DE SERVIÇOS Nº {{contrato.numero}}

CONTRATADA: {{contratada.nome}}, inscrita no CNPJ sob o nº {{contratada.documento}}, com sede em {{contratada.endereco}}, neste ato representada por {{contratada.representante}}, doravante FINTRIA.

CONTRATANTE: {{cliente.nome}} ({{cliente.fantasia}}), inscrita no {{cliente.tipo_documento}} sob o nº {{cliente.documento}}, com endereço em {{cliente.endereco}}, neste ato representada por {{cliente.representante}}, e-mail {{cliente.email}}, doravante CLIENTE.

As partes acima identificadas celebram este contrato, que se rege pelas cláusulas abaixo.

Resumo das condições:

- Serviço: BPO Financeiro (terceirização da rotina financeira)
- Plano: {{plano.nome}}
- Mensalidade: {{valor.mensal}} ({{valor.mensal_extenso}}), com vencimento no dia {{contrato.vencimento}} de cada mês
- Implantação (cobrança única): {{valor.implantacao}}
- Início: {{contrato.inicio}}
- Prazo: {{contrato.prazo}}
- Reajuste: anual, pelo IPCA/IBGE
- Aviso prévio para encerrar: 30 (trinta) dias, sem multa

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

3.1. Os serviços são de apoio operacional e administrativo. As decisões de gestão do negócio, inclusive sobre quais pagamentos fazer, quando e com quais recursos, são sempre do CLIENTE.

3.2. A FINTRIA não presta serviços privativos de contador (escrituração contábil, apuração de tributos, obrigações acessórias, folha de pagamento), de advogado ou de auditor. Quando o serviço depender desses profissionais, a FINTRIA trabalhará em conjunto com os profissionais indicados e contratados pelo CLIENTE.

3.3. A FINTRIA se obriga a executar os serviços com diligência e boa técnica, mas não garante resultados financeiros do CLIENTE, como lucro, recebimento de clientes inadimplentes ou disponibilidade de caixa.

# 4. Obrigações do CLIENTE

4.1. Enviar à FINTRIA, nos prazos e pelos canais combinados, os documentos e informações necessários aos serviços, respondendo pela veracidade, integridade e legalidade deles.

4.2. Fornecer os acessos necessários (bancos, sistemas de gestão, plataformas de cobrança e outros), preferencialmente com usuários próprios para a equipe da FINTRIA e com o menor nível de permissão suficiente para o serviço.

4.3. Aprovar, nos prazos combinados, os pagamentos e demais operações que dependam da sua autorização.

4.4. Manter saldo suficiente para os pagamentos programados.

4.5. Informar à FINTRIA, em até 5 (cinco) dias úteis, mudanças relevantes, como troca de contas bancárias, de sistemas, de responsáveis, de sócios ou de endereço.

4.6. Indicar uma pessoa responsável pelo contato com a FINTRIA e responder às solicitações dentro de prazo razoável.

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

6.5. A mensalidade foi calculada com base nos volumes de referência da proposta comercial (por exemplo, quantidade de contas bancárias, lançamentos, documentos ou empresas). Se o volume real ficar acima do previsto por 3 (três) meses seguidos, ou se o CLIENTE pedir mudança de escopo, a FINTRIA poderá propor novo valor, com a memória de cálculo. O novo valor só valerá com a concordância expressa do CLIENTE. Sem acordo, qualquer das partes poderá encerrar o contrato nos termos da cláusula 13, sem multa.

6.6. Despesas de terceiros feitas a pedido do CLIENTE (taxas, emolumentos, tarifas, certificados digitais, softwares exclusivos do CLIENTE) serão pagas pelo CLIENTE ou reembolsadas mediante comprovante, desde que previamente autorizadas.

# 7. Atraso no pagamento

7.1. O atraso no pagamento sujeitará o CLIENTE a multa de 2% (dois por cento) sobre o valor em atraso, juros de 1% (um por cento) ao mês, calculados por dia de atraso, e atualização monetária pelo IPCA/IBGE.

7.2. Com atraso superior a 30 (trinta) dias, a FINTRIA poderá suspender os serviços após aviso por escrito com 5 (cinco) dias úteis de antecedência, até a regularização. Durante a suspensão, a FINTRIA não responde por obrigações e prazos do CLIENTE que dependiam dos serviços suspensos.

7.3. Persistindo o atraso, a FINTRIA poderá encerrar o contrato por justa causa, cobrar os valores devidos pelos meios legais e, após aviso prévio ao CLIENTE, levar o débito a protesto ou a cadastros de proteção ao crédito.

# 8. Responsabilidades

8.1. Cada parte responde pelos danos que causar à outra por descumprimento deste contrato, na forma da lei.

8.2. A FINTRIA responde pelas multas, juros e encargos que o CLIENTE vier a pagar por falha comprovada da FINTRIA na execução dos serviços, como pagamento agendado com erro ou fora do prazo, tendo recebido em tempo as informações, a aprovação e o saldo necessários.

8.3. A FINTRIA não responde por consequências de: (a) documentos ou informações enviados com atraso, incompletos ou incorretos; (b) falta de saldo ou de aprovação do CLIENTE; (c) falhas de bancos, sistemas ou serviços de terceiros, inclusive indisponibilidade; (d) decisões de gestão tomadas pelo CLIENTE; (e) fatos anteriores ao início dos serviços ou praticados por prestadores anteriores; (f) caso fortuito ou força maior.

8.4. Salvo em caso de dolo ou culpa grave, a responsabilidade total da FINTRIA por este contrato fica limitada ao valor total das mensalidades pagas pelo CLIENTE nos 12 (doze) meses anteriores ao fato que causou o dano. Também não se incluem lucros cessantes nem danos indiretos.

8.5. Para que a FINTRIA possa se manifestar e, se for o caso, recorrer da cobrança, o CLIENTE deverá informá-la por escrito assim que tomar conhecimento de qualquer multa, autuação ou cobrança atribuída aos serviços.

# 9. Confidencialidade

9.1. As partes manterão sigilo sobre todas as informações financeiras, comerciais, técnicas e pessoais a que tiverem acesso por causa deste contrato, usando-as apenas para os fins dele.

9.2. Não há quebra de sigilo quando a informação já for pública, quando sua divulgação for exigida por lei ou ordem de autoridade competente (com aviso à outra parte, quando permitido) ou quando autorizada por escrito.

9.3. O dever de sigilo continua por 5 (cinco) anos após o fim deste contrato e, para dados pessoais e senhas, por tempo indeterminado.

# 10. Proteção de dados pessoais (LGPD)

10.1. As partes cumprirão a Lei nº 13.709/2018 (Lei Geral de Proteção de Dados Pessoais — LGPD).

10.2. Quanto aos dados pessoais presentes na rotina financeira do CLIENTE (por exemplo, de seus clientes, fornecedores, empregados e sócios), o CLIENTE é o controlador e a FINTRIA é a operadora: a FINTRIA tratará esses dados somente para executar este contrato e segundo as instruções do CLIENTE, que declara ter base legal para o tratamento e para o compartilhamento com a FINTRIA.

10.3. Quanto aos dados dos representantes e contatos do CLIENTE usados para cadastro, comunicação, cobrança e prova da contratação, a FINTRIA é controladora e os tratará para a execução do contrato, o cumprimento de obrigações legais e o exercício de seus direitos.

10.4. Como operadora, a FINTRIA se obriga a: (a) adotar medidas de segurança técnicas e administrativas adequadas, como controle de acesso, senhas individuais e registro das operações; (b) limitar o acesso aos dados aos profissionais que precisam deles, sob dever de sigilo; (c) comunicar ao CLIENTE, em até 48 (quarenta e oito) horas da ciência, qualquer incidente de segurança que possa afetar esses dados, com as informações disponíveis, para que o CLIENTE avalie as comunicações exigidas por lei; (d) ajudar o CLIENTE a responder aos pedidos dos titulares e da Autoridade Nacional de Proteção de Dados (ANPD), no que estiver ao seu alcance; (e) não usar os dados para finalidade própria.

10.5. O CLIENTE autoriza a FINTRIA a usar fornecedores de tecnologia (por exemplo, armazenamento em nuvem, e-mail, automação e sistemas de gestão) como suboperadores, desde que eles ofereçam garantias de segurança compatíveis. Alguns desses fornecedores podem armazenar dados fora do Brasil, com as garantias exigidas pela LGPD.

10.6. Ao fim do contrato, a FINTRIA devolverá ao CLIENTE ou eliminará os dados pessoais tratados como operadora, conforme pedido do CLIENTE, podendo guardar o necessário para cumprir obrigação legal ou para exercer seus direitos, pelo prazo legal.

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

13.2. Qualquer das partes poderá encerrar o contrato, sem multa, mediante aviso por escrito com 30 (trinta) dias de antecedência. Durante o aviso, os serviços continuam a ser prestados e pagos normalmente.

13.3. O contrato poderá ser encerrado imediatamente, por aviso escrito, se a outra parte descumprir obrigação relevante e não corrigir a falha em até 10 (dez) dias após ser avisada, ou em caso de falência, recuperação judicial que inviabilize o contrato ou encerramento das atividades da outra parte.

13.4. No encerramento, a FINTRIA entregará ao CLIENTE, em até 15 (quinze) dias, os documentos dele que estiverem em seu poder e os relatórios dos serviços já prestados, no formato em que são produzidos. Serviços de transição para outro prestador (treinamento, reuniões ou relatórios especiais) serão orçados à parte. Ferramentas, planilhas-modelo e métodos próprios da FINTRIA não fazem parte da entrega.

13.5. O encerramento não dispensa o pagamento dos serviços prestados até a data do término nem as obrigações de sigilo e proteção de dados.

# 14. Comunicações

14.1. As comunicações entre as partes serão feitas por escrito, para os e-mails indicados neste contrato ou outros que as partes informarem depois, ou pelos canais oficiais da FINTRIA. Mensagens de aplicativos servem para o dia a dia, mas avisos de encerramento, suspensão e cobrança serão feitos por e-mail.

14.2. Cada parte deve manter seus contatos atualizados. A comunicação enviada ao último e-mail informado é considerada recebida.

# 15. Contratação eletrônica

15.1. As partes concordam em celebrar este contrato, seus anexos e aditivos por meio eletrônico e reconhecem como válida a assinatura feita por aceite no sistema da FINTRIA, com identificação de quem assina por código de confirmação enviado ao e-mail informado, nos termos do art. 10, § 2º, da Medida Provisória nº 2.200-2/2001.

15.2. A FINTRIA guardará as evidências do aceite: nome, CPF e e-mail de quem assinou, data e hora, endereço IP, navegador utilizado e o código de verificação (hash SHA-256) do texto aceito, que permite conferir que o texto não foi alterado.

15.3. Quem assina pelo CLIENTE declara ter poderes para representá-lo neste ato.

# 16. Disposições gerais

16.1. Não há vínculo de emprego ou de subordinação entre a FINTRIA, seus profissionais e o CLIENTE. Cada parte responde pelas obrigações trabalhistas, previdenciárias e tributárias de seus próprios empregados e prestadores.

16.2. Nenhuma das partes poderá transferir este contrato a terceiros sem concordância da outra, salvo em caso de reorganização societária da FINTRIA, mantidas as condições contratadas.

16.3. A tolerância de uma parte com o descumprimento da outra não altera o contrato nem impede a cobrança posterior.

16.4. Se alguma cláusula for considerada inválida, as demais continuam válidas.

16.5. A FINTRIA só usará o nome ou a marca do CLIENTE em sua lista de clientes, portfólio ou depoimentos com autorização expressa dada em documento separado, que pode ser revogada a qualquer tempo.

16.6. Alterações deste contrato devem ser feitas por escrito, inclusive por aditivo aceito eletronicamente.

16.7. Fica eleito o foro da comarca de {{contratada.foro}} para resolver questões deste contrato, com renúncia a qualquer outro.

# PARTE II — ANEXO DE SERVIÇO: BPO FINANCEIRO

# A1. Descrição do serviço

A1.1. O BPO Financeiro é a execução, pela FINTRIA, da rotina financeira do CLIENTE, com base nos documentos, acessos e aprovações fornecidos por ele. Conforme o plano contratado (cláusula 2.1), pode incluir:

- contas a pagar: cadastro, conferência de documentos, lançamento e agendamento de pagamentos para aprovação do CLIENTE;
- contas a receber: emissão de boletos ou cobranças, registro de recebimentos e acompanhamento de atrasos, com lembretes aos devedores do CLIENTE;
- conciliação bancária das contas indicadas pelo CLIENTE;
- fluxo de caixa realizado e projetado;
- relatórios gerenciais (por exemplo, contas a pagar e a receber, resultado por categoria e indicadores);
- organização e envio de documentos ao contador do CLIENTE;
- emissão de notas fiscais de serviço, quando contratada, com as informações aprovadas pelo CLIENTE.

A1.2. Só fazem parte do serviço os itens do plano contratado e os extras indicados na proposta comercial aceita.

# A2. O que não está incluído

A2.1. Salvo contratação específica, não fazem parte do BPO Financeiro: (a) contabilidade, apuração e cálculo de tributos, obrigações acessórias e folha de pagamento; (b) organização ou conciliação de períodos anteriores ao início do contrato; (c) cobrança judicial ou extrajudicial por advogado; (d) auditoria, perícia e consultoria jurídica ou tributária; (e) negociação com bancos e credores em nome do CLIENTE; (f) atendimento presencial fora da rotina combinada.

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

A5.1. A implantação compreende o levantamento da rotina, a organização dos acessos, o cadastro inicial de contas, categorias, fornecedores e clientes, e a definição dos canais e prazos, e deve ocorrer nos primeiros 30 (trinta) dias do contrato, dependendo das informações do CLIENTE.

A5.2. Valor de implantação, quando houver: {{valor.implantacao}}.

# Observações

{{contrato.observacoes}}

{{contratada.cidade}}, {{data.hoje}}.$tpl$
WHERE NOT EXISTS (SELECT 1 FROM adm_private.contract_templates WHERE lower(name) = lower('BPO Financeiro — Condições Gerais e Anexo de Serviço'));

UPDATE adm_private.contract_templates SET active = false, updated_at = now()
 WHERE name = 'Prestação de serviços de BPO financeiro' AND revision = 1 AND active;

INSERT INTO adm_private.schema_migrations (version) VALUES ('016_modelo_contrato_bpo');
NOTIFY pgrst, 'reload schema';
COMMIT;
