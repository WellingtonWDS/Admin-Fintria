-- Novo modelo de contrato para projetos: serviço com escopo, entregas e prazo definidos, que
-- termina com a entrega final (ex.: projeto de precificação). Condições Gerais de Projetos (valem
-- para todos os projetos) + Anexo de Projeto de Precificação. Usa os campos {{projeto.valor}} e
-- {{projeto.prazo}}. Detalhes e pontos para o advogado em docs/contrato-modelo.md.
-- Ponto de partida: revisar com advogado antes do uso.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL ROLE adm_owner;

INSERT INTO adm_private.contract_templates (name, body)
SELECT 'Projeto (ex.: Precificação) — Condições Gerais e Anexo de Projeto', $tpl$# CONTRATO DE PRESTAÇÃO DE SERVIÇOS POR PROJETO Nº {{contrato.numero}}

CONTRATADA: {{contratada.nome}}, inscrita no CNPJ sob o nº {{contratada.documento}}, com sede em {{contratada.endereco}}, neste ato representada por {{contratada.representante}}, doravante FINTRIA.

CONTRATANTE: {{cliente.nome}} ({{cliente.fantasia}}), inscrita no {{cliente.tipo_documento}} sob o nº {{cliente.documento}}, com endereço em {{cliente.endereco}}, neste ato representada por {{cliente.representante}}, e-mail {{cliente.email}}, doravante CLIENTE.

As partes acima identificadas celebram este contrato, que se rege pelas cláusulas abaixo.

Resumo das condições:

- Projeto: {{plano.nome}}
- Valor total do projeto: {{projeto.valor}} ({{projeto.valor_extenso}})
- Pagamento: 50% na assinatura e 50% na entrega final, salvo condição diferente nas Observações
- Início: {{contrato.inicio}}
- Prazo de execução: {{projeto.prazo}}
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

3.1. O projeto é um trabalho técnico de análise e de apoio à decisão. As decisões de gestão do negócio, como os preços que serão praticados, são sempre do CLIENTE.

3.2. A FINTRIA não presta serviços privativos de contador (escrituração contábil, apuração de tributos, obrigações acessórias, folha de pagamento), de advogado ou de auditor. Quando o projeto depender de informação desses profissionais, como as alíquotas de tributos do CLIENTE, ela será fornecida pelo CLIENTE ou pelos profissionais que ele contrata.

3.3. A FINTRIA se obriga a executar o projeto com diligência e boa técnica, mas não garante resultados financeiros do CLIENTE, como aumento de vendas, de margem ou de lucro, que dependem também do mercado e da execução pelo CLIENTE.

# 4. Prazo, cronograma e encerramento

4.1. O projeto começa em {{contrato.inicio}} e deve ser concluído em {{projeto.prazo}}, conforme o cronograma do Anexo de Projeto.

4.2. Os prazos da FINTRIA contam a partir do recebimento das informações e documentos necessários a cada etapa. Atrasos do CLIENTE no envio de informações, nas validações ou nas reuniões prorrogam os prazos pelo mesmo período.

4.3. Se o projeto ficar parado por mais de 30 (trinta) dias por falta de retorno do CLIENTE, a FINTRIA poderá, após aviso por escrito: (a) dar a etapa em andamento como concluída com as informações disponíveis; ou (b) encerrar o contrato nos termos da cláusula 9.2, sendo devidos os valores das etapas já concluídas e da etapa em andamento.

4.4. O contrato termina com a aceitação da entrega final e o pagamento integral, sem renovação automática. Acompanhamento posterior ou novos projetos dependem de nova contratação.

# 5. Entregas e aceitação

5.1. Ao concluir cada entrega prevista no Anexo de Projeto, a FINTRIA a enviará ao CLIENTE, que terá 5 (cinco) dias úteis para aprová-la ou apontar, por escrito e de forma específica, os ajustes necessários para que ela atenda ao que foi contratado.

5.2. Os ajustes apontados no prazo serão feitos pela FINTRIA sem custo adicional, desde que estejam dentro do escopo contratado. Cada entrega inclui até 2 (duas) rodadas de ajustes.

5.3. As partes concordam expressamente que, se o CLIENTE não se manifestar no prazo da cláusula 5.1, ou se passar a usar a entrega, ela será considerada aceita.

5.4. Pedidos que mudem o que foi contratado (novos produtos ou serviços, novas unidades, novos cenários, outra metodologia) são mudança de escopo, tratada na cláusula 7.

# 6. Obrigações das partes

6.1. O CLIENTE se obriga a: (a) indicar uma pessoa responsável pelo projeto, com autonomia para validar as entregas; (b) fornecer, nos prazos do cronograma, as informações e documentos solicitados, respondendo pela veracidade e integridade deles; (c) participar das reuniões combinadas; (d) pagar o valor do projeto nos vencimentos.

6.2. A FINTRIA se obriga a: (a) executar o projeto com profissionais capacitados e sob sua responsabilidade; (b) cumprir o cronograma, observada a cláusula 4.2; (c) informar o CLIENTE sobre o andamento e sobre qualquer risco ao prazo ou ao resultado; (d) apontar as limitações das informações recebidas que afetem as conclusões.

# 7. Mudança de escopo

7.1. Qualquer das partes pode propor mudança de escopo. A FINTRIA informará o impacto no valor e no prazo, e a mudança só valerá depois de aprovada pelo CLIENTE por escrito (o e-mail é suficiente).

7.2. Sem aprovação, o projeto continua com o escopo original.

# 8. Preço e pagamento

8.1. Pelo projeto, o CLIENTE pagará o valor total de {{projeto.valor}} ({{projeto.valor_extenso}}), por boleto, PIX ou outro meio indicado pela FINTRIA.

8.2. Salvo condição diferente nas Observações deste contrato, o pagamento será feito em 2 (duas) parcelas: 50% (cinquenta por cento) em até 5 (cinco) dias úteis após a assinatura, e 50% (cinquenta por cento) em até 5 (cinco) dias úteis após a aceitação da entrega final (cláusula 5).

8.3. O valor é fixo para o escopo contratado e não será reajustado durante o prazo do projeto. Se o projeto passar de 12 (doze) meses por motivo que não seja atraso da FINTRIA, as parcelas ainda não pagas serão corrigidas pela variação do IPCA/IBGE desde a assinatura.

8.4. Despesas de terceiros feitas a pedido do CLIENTE (como viagens, taxas ou softwares exclusivos do CLIENTE) serão reembolsadas mediante comprovante, desde que previamente autorizadas.

8.5. O atraso no pagamento sujeitará o CLIENTE a multa de 2% (dois por cento) sobre o valor em atraso, juros de 1% (um por cento) ao mês, calculados por dia de atraso, e atualização monetária pelo IPCA/IBGE. Com atraso superior a 15 (quinze) dias, a FINTRIA poderá suspender o projeto após aviso por escrito, e os prazos ficarão suspensos até a regularização. Persistindo o atraso, a FINTRIA poderá encerrar o contrato por justa causa, cobrar os valores devidos pelos meios legais e, após aviso prévio ao CLIENTE, levar o débito a protesto ou a cadastros de proteção ao crédito.

# 9. Encerramento antecipado

9.1. O CLIENTE poderá desistir do projeto a qualquer tempo, por aviso escrito. Nesse caso, serão devidos os valores das etapas concluídas e da etapa em andamento, calculados pela proporção das etapas do Anexo de Projeto. Os valores já pagos que correspondam a etapas não iniciadas serão devolvidos em até 15 (quinze) dias.

9.2. Qualquer das partes poderá encerrar o contrato imediatamente, por aviso escrito, se a outra descumprir obrigação relevante e não corrigir a falha em até 10 (dez) dias após ser avisada, ou em caso de falência, recuperação judicial que inviabilize o contrato ou encerramento das atividades da outra parte. Se a FINTRIA der causa ao encerramento, ela devolverá o que tiver recebido por etapas não entregues.

9.3. No encerramento antecipado, a FINTRIA entregará ao CLIENTE o trabalho já feito, no estado em que estiver, e os documentos dele em seu poder, em até 15 (quinze) dias.

# 10. Responsabilidades

10.1. Cada parte responde pelos danos que causar à outra por descumprimento deste contrato, na forma da lei.

10.2. A FINTRIA não responde por consequências de: (a) informações enviadas incompletas, incorretas ou com atraso; (b) decisões tomadas pelo CLIENTE com base nas entregas, inclusive os preços efetivamente praticados; (c) mudanças posteriores de custos, tributos, mercado ou legislação; (d) caso fortuito ou força maior.

10.3. Salvo em caso de dolo ou culpa grave, a responsabilidade total da FINTRIA por este contrato fica limitada ao valor total do projeto. Também não se incluem lucros cessantes nem danos indiretos.

# 11. Propriedade das entregas

11.1. Depois do pagamento integral, o CLIENTE poderá usar livremente as entregas do projeto (relatórios, tabelas de preço, planilhas preenchidas e apresentações) em seu próprio negócio, por prazo indeterminado.

11.2. Métodos, modelos de planilha, ferramentas, materiais de treinamento e conhecimentos próprios da FINTRIA continuam sendo dela. O CLIENTE recebe licença de uso, não exclusiva e intransferível, das ferramentas entregues, para uso interno, e não poderá revendê-las nem distribuí-las a terceiros.

11.3. A FINTRIA poderá reutilizar seus métodos e conhecimentos em outros trabalhos, sem usar informações confidenciais do CLIENTE.

# 12. Confidencialidade

12.1. As partes manterão sigilo sobre todas as informações financeiras, comerciais, técnicas e pessoais a que tiverem acesso por causa deste contrato, como custos, margens, preços e dados de clientes, usando-as apenas para os fins dele.

12.2. Não há quebra de sigilo quando a informação já for pública, quando sua divulgação for exigida por lei ou ordem de autoridade competente (com aviso à outra parte, quando permitido) ou quando autorizada por escrito.

12.3. O dever de sigilo continua por 5 (cinco) anos após o fim deste contrato e, para dados pessoais e senhas, por tempo indeterminado.

# 13. Proteção de dados pessoais (LGPD)

13.1. As partes cumprirão a Lei nº 13.709/2018 (Lei Geral de Proteção de Dados Pessoais — LGPD). O projeto deve usar, sempre que possível, dados agregados ou sem identificação de pessoas.

13.2. Quanto aos dados pessoais que o CLIENTE compartilhar para o projeto (por exemplo, de clientes, fornecedores ou empregados), o CLIENTE é o controlador e a FINTRIA é a operadora: a FINTRIA tratará esses dados somente para executar este contrato, segundo as instruções do CLIENTE, com medidas de segurança adequadas e acesso restrito a quem precisar deles.

13.3. Quanto aos dados dos representantes e contatos do CLIENTE usados para cadastro, comunicação, cobrança e prova da contratação, a FINTRIA é controladora e os tratará para a execução do contrato, o cumprimento de obrigações legais e o exercício de seus direitos.

13.4. A FINTRIA comunicará ao CLIENTE, em até 48 (quarenta e oito) horas da ciência, qualquer incidente de segurança que possa afetar os dados tratados como operadora. Poderá usar fornecedores de tecnologia (como armazenamento em nuvem e e-mail) com garantias de segurança compatíveis, alguns com dados fora do Brasil, com as garantias exigidas pela LGPD.

13.5. Ao fim do contrato, a FINTRIA devolverá ou eliminará os dados pessoais tratados como operadora, conforme pedido do CLIENTE, podendo guardar o necessário para cumprir obrigação legal ou exercer seus direitos, pelo prazo legal.

# 14. Integridade

14.1. As partes se comprometem a cumprir a Lei nº 12.846/2013 (Lei Anticorrupção) e a não oferecer, prometer ou receber vantagem indevida de qualquer pessoa, pública ou privada, em relação a este contrato.

# 15. Comunicações

15.1. As comunicações entre as partes serão feitas por escrito, para os e-mails indicados neste contrato ou outros que as partes informarem depois, ou pelos canais oficiais da FINTRIA. Aprovações de entregas, mudanças de escopo e avisos de suspensão ou encerramento serão feitos por e-mail.

15.2. Cada parte deve manter seus contatos atualizados. A comunicação enviada ao último e-mail informado é considerada recebida.

# 16. Contratação eletrônica

16.1. As partes concordam em celebrar este contrato, seus anexos e aditivos por meio eletrônico e reconhecem como válida a assinatura feita por aceite no sistema da FINTRIA, com identificação de quem assina por código de confirmação enviado ao e-mail informado, nos termos do art. 10, § 2º, da Medida Provisória nº 2.200-2/2001.

16.2. A FINTRIA guardará as evidências do aceite: nome, CPF e e-mail de quem assinou, data e hora, endereço IP, navegador utilizado e o código de verificação (hash SHA-256) do texto aceito, que permite conferir que o texto não foi alterado.

16.3. Quem assina pelo CLIENTE declara ter poderes para representá-lo neste ato.

# 17. Disposições gerais

17.1. Não há vínculo de emprego ou de subordinação entre a FINTRIA, seus profissionais e o CLIENTE.

17.2. Nenhuma das partes poderá transferir este contrato a terceiros sem concordância da outra.

17.3. A tolerância de uma parte com o descumprimento da outra não altera o contrato nem impede a cobrança posterior.

17.4. Se alguma cláusula for considerada inválida, as demais continuam válidas.

17.5. A FINTRIA só usará o nome ou a marca do CLIENTE em sua lista de clientes, portfólio ou depoimentos com autorização expressa dada em documento separado, que pode ser revogada a qualquer tempo. Estudos de caso só serão divulgados sem dados que identifiquem o CLIENTE, salvo essa autorização.

17.6. Alterações deste contrato devem ser feitas por escrito, inclusive por aditivo aceito eletronicamente.

17.7. Fica eleito o foro da comarca de {{contratada.foro}} para resolver questões deste contrato, com renúncia a qualquer outro.

# PARTE II — ANEXO DE PROJETO: PRECIFICAÇÃO

# P1. Objetivo

P1.1. Calcular, com base nos custos e despesas reais do CLIENTE, o preço mínimo e o preço sugerido dos produtos ou serviços indicados, e entregar ao CLIENTE uma forma de manter esses preços atualizados.

# P2. Etapas e entregas

P2.1. O projeto é executado nas etapas abaixo. Para o cálculo do valor devido em caso de encerramento antecipado (cláusula 9.1), cada etapa corresponde ao percentual indicado do valor total.

- Etapa 1 — Diagnóstico (30%): reunião de início, lista de informações necessárias, levantamento dos custos diretos, das despesas fixas e variáveis, dos tributos sobre a venda (informados pelo CLIENTE ou pelo seu contador) e do volume de vendas. Entrega: resumo do diagnóstico, com as premissas adotadas.
- Etapa 2 — Cálculo dos preços (40%): custo por produto ou serviço, rateio das despesas fixas, margem de contribuição, ponto de equilíbrio, preço mínimo e preço sugerido para a margem desejada pelo CLIENTE. Entrega: tabela de preços e relatório de análise.
- Etapa 3 — Apresentação e treinamento (30%): reunião de apresentação dos resultados e treinamento da pessoa indicada pelo CLIENTE para atualizar os preços. Entrega: ferramenta (planilha) de precificação preenchida e material de apoio.

P2.2. Quantidade de produtos ou serviços analisados, número de reuniões e outros limites do projeto são os da proposta comercial aceita e dos serviços listados na cláusula 2.1.

# P3. O que não está incluído

P3.1. Salvo contratação específica, não fazem parte do projeto: (a) planejamento tributário ou definição do regime de tributação; (b) contabilidade de custos para fins fiscais; (c) pesquisa de mercado ou de preços de concorrentes; (d) cadastro dos novos preços em sistemas, lojas virtuais ou tabelas do CLIENTE; (e) acompanhamento mensal dos resultados depois da entrega final, que pode ser contratado à parte.

# P4. Informações do CLIENTE

P4.1. Para o projeto, o CLIENTE fornecerá, no mínimo: relatório de vendas por produto ou serviço, notas de compra ou fichas técnicas dos produtos, relação de despesas fixas dos últimos meses, folha de pagamento resumida (sem necessidade de dados pessoais dos empregados) e as alíquotas de tributos sobre a venda.

P4.2. A qualidade dos preços calculados depende da qualidade dessas informações. Premissas e estimativas usadas por falta de dados serão indicadas nas entregas.

# P5. Cronograma

P5.1. O projeto será concluído em {{projeto.prazo}} a partir do início, distribuídos entre as etapas conforme combinado na reunião de início, observada a cláusula 4.2.

# Observações

{{contrato.observacoes}}

{{contratada.cidade}}, {{data.hoje}}.$tpl$
WHERE NOT EXISTS (SELECT 1 FROM adm_private.contract_templates WHERE lower(name) = lower('Projeto (ex.: Precificação) — Condições Gerais e Anexo de Projeto'));

INSERT INTO adm_private.schema_migrations (version) VALUES ('017_modelo_contrato_projeto');
NOTIFY pgrst, 'reload schema';
COMMIT;
