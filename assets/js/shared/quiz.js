// Quiz da Central de Soluções: antes do certificado, a pessoa responde uma pergunta sorteada de cada
// tema da trilha dela (um tema = um passo da trilha). Passa com 80% de acerto.
// Cada pergunta: tema (id do passo), p (pergunta), certa e erradas (3 alternativas).
import { trilhaDe } from "./ajuda.js";
import { passoDoItem } from "./onboarding.js";

export const NOTA_MINIMA = 0.8;

export const PERGUNTAS = [
  // Conta e segurança
  { tema: "senha", p: "Você esqueceu a sua senha. O que faz?", certa: "Peço ao administrador uma senha provisória nova.", erradas: ["Crio outro usuário com o meu e-mail.", "Uso a senha de um colega até lembrar.", "Espero 24 horas: a senha volta a ser a provisória."] },
  { tema: "senha", p: "O que acontece quando você troca a sua senha em Minha conta?", certa: "As sessões abertas em outros aparelhos são encerradas.", erradas: ["Nada: os outros aparelhos continuam conectados.", "A conta fica bloqueada até o administrador liberar.", "A verificação em duas etapas é desligada."] },
  { tema: "duas-etapas", p: "Você trocou de celular e perdeu o aplicativo autenticador. Como entra?", certa: "Com um dos códigos de recuperação, ou pedindo ao administrador para redefinir.", erradas: ["Não há como entrar: a conta precisa ser recriada.", "Digitando 000000 no lugar do código.", "Pedindo o código por e-mail na tela de login."] },
  { tema: "duas-etapas", p: "Quantas vezes vale cada código de recuperação da verificação em duas etapas?", certa: "Uma vez só.", erradas: ["Vale para sempre.", "Até o fim do mês.", "Cinco vezes."] },
  // Início e avisos
  { tema: "inicio", p: "Por que o seu Início pode ser diferente do de um colega?", certa: "Cada pessoa vê só os quadros dos módulos que tem liberados.", erradas: ["Porque o Início muda sozinho a cada dia.", "Porque só o administrador vê números no Início.", "Porque o Início depende do navegador usado."] },
  { tema: "inicio", p: "Apareceu no Início um aviso para fechar o dia. O que ele quer dizer?", certa: "Faltou tempo registrado no último dia útil.", erradas: ["Que o expediente acabou e o sistema vai sair.", "Que há uma tarefa nova para você.", "Que o cronômetro foi desligado pelo gestor."] },
  { tema: "sino", p: "É possível apagar uma notificação do sino?", certa: "Não: ela fica como histórico; você marca como lida.", erradas: ["Sim, arrastando para o lado.", "Sim, mas só o administrador.", "Sim: ao abrir, ela é apagada."] },
  { tema: "sino", p: "Você concluiu uma tarefa e não recebeu aviso disso. Está certo?", certa: "Sim: quem fez a ação não é avisado.", erradas: ["Não: é um erro, avise o administrador.", "Não: os avisos só chegam no dia seguinte.", "Sim, porque tarefas nunca geram avisos."] },
  { tema: "avisos", p: "Você desligou os avisos por e-mail. O que acontece com eles?", certa: "Continuam chegando no sino de notificações.", erradas: ["Somem de vez.", "Vão para o gestor.", "Ficam guardados só no celular."] },
  { tema: "avisos", p: "Onde você escolhe o modo claro ou escuro?", certa: "Em Minha conta, na parte Aparência.", erradas: ["Em Usuários.", "Em Tarefas › Configurações.", "Só no navegador."] },
  // Tarefas e tempo
  { tema: "tarefas-hoje", p: "Por que você não vê uma tarefa que um colega vê?", certa: "Cada pessoa vê as tarefas do seu setor, as de \"Todos os setores\" e as que tem como responsável.", erradas: ["Porque a tarefa foi apagada.", "Porque só o primeiro que abre a tarefa vê.", "Porque tarefas de outras empresas nunca aparecem."] },
  { tema: "tarefas-hoje", p: "Como você sabe o passo a passo de uma tarefa?", certa: "Abrindo a tarefa e clicando em \"Ver procedimento\", que abre a página no Notion.", erradas: ["Perguntando no sino de notificações.", "Na aba Calendário da empresa.", "Não há passo a passo no sistema."] },
  { tema: "tarefas-hoje", p: "A aba Hoje abre com o mês inteiro. Como ver a lista de um dia só?", certa: "No seletor \"Este mês | Dia\".", erradas: ["Não dá: só existe a visão do mês.", "Em Tarefas › Configurações.", "Pelo sino de notificações."] },
  { tema: "tarefas-hoje", p: "Uma rotina está sem responsável. Com quem ela fica?", certa: "Com o responsável principal da empresa.", erradas: ["Com o administrador.", "Com ninguém: ela não aparece.", "Com quem abrir primeiro."] },
  { tema: "tempo", p: "Você fechou a aba do navegador sem parar o cronômetro. O tempo se perdeu?", certa: "Não: o cronômetro continua no servidor e aparece quando você volta.", erradas: ["Sim, todo o tempo daquela sessão.", "Sim, a não ser que o gestor recupere.", "Só se passou de uma hora."] },
  { tema: "tempo", p: "Qual tecla liga o cronômetro de qualquer tela?", certa: "T", erradas: ["C", "Espaço", "F5"] },
  { tema: "tempo", p: "Você concluiu uma tarefa sem ligar o cronômetro. O que o sistema faz?", certa: "Pergunta \"Quanto levou?\" para você lançar o tempo.", erradas: ["Lança 1 hora automaticamente.", "Não deixa concluir.", "Avisa o gestor que faltou tempo."] },
  { tema: "fechar-dia", p: "No Fechar o dia, por que as lacunas vêm desmarcadas?", certa: "Porque podem ter sido pausas: marque só o que foi trabalho.", erradas: ["Porque já foram lançadas.", "Porque só o gestor pode lançá-las.", "Porque são de outro dia."] },
  { tema: "fechar-dia", p: "Até quantos dias para trás dá para fechar o dia?", certa: "Até 62 dias.", erradas: ["Só o dia de hoje.", "Até 7 dias.", "Sem limite."] },
  { tema: "empresa-tarefas", p: "Como você cria uma rotina mensal no 5º dia útil?", certa: "Na repetição, escolho mensal e \"n-ésimo dia útil\"; os feriados já são considerados.", erradas: ["Crio 12 tarefas avulsas, uma por mês.", "Escolho semanal e conto os dias.", "Não dá: só existe dia fixo do mês."] },
  { tema: "empresa-tarefas", p: "Ao editar uma rotina da empresa, o que grava a alteração?", certa: "\"Aplicar\" na janela e depois \"Salvar\" na barra de baixo.", erradas: ["Só fechar a janela.", "Apertar Enter.", "A alteração grava sozinha a cada letra."] },
  { tema: "empresa-tarefas", p: "Para que serve o setor de uma tarefa?", certa: "Define quem vê a tarefa.", erradas: ["Define o preço do serviço.", "Define a cor da tarefa.", "Não tem efeito, é só uma etiqueta."] },
  { tema: "documentos", p: "Depois de pedir um documento ao cliente pelo sistema, o que acontece com a tarefa?", certa: "Fica \"Aguardando cliente\" e o sistema manda lembretes a cada 2 dias úteis.", erradas: ["É concluída na hora.", "É apagada até o cliente responder.", "Passa para o gestor."] },
  { tema: "documentos", p: "Onde ficam os anexos que o cliente manda pelo e-mail de envio dele?", certa: "Na pasta do cliente no Drive, em \"10 - Recebidos por e-mail\".", erradas: ["Só no e-mail de quem pediu.", "No Apoio, na aba Senhas.", "Em lugar nenhum: é preciso baixar na hora."] },
  { tema: "documentos", p: "O atraso causado por falta de documento do cliente conta contra a equipe?", certa: "Não: nos relatórios de prazo ele aparece separado.", erradas: ["Sim, como qualquer atraso.", "Sim, e gera advertência.", "Só se passar de 30 dias."] },
  { tema: "implantacao", p: "O contrato foi assinado. O que falta fazer na implantação em Tarefas?", certa: "Escolher os responsáveis das rotinas e do checklist e concluir a implantação.", erradas: ["Cadastrar a empresa do zero.", "Criar todas as rotinas à mão.", "Nada: tudo já está com responsável."] },
  { tema: "implantacao", p: "Onde a Operação consulta a ficha de handoff do Comercial?", certa: "Em Tarefas › Empresas › (empresa) › Implantação.", erradas: ["No CRM.", "No sino de notificações.", "Só por e-mail."] },
  { tema: "relatorio-cliente", p: "Quando o relatório mensal do cliente fica pronto para revisar?", certa: "No início de cada mês, com um aviso para revisar e enviar.", erradas: ["Só quando o cliente pede.", "No fim do ano.", "Ele é enviado sem revisão."] },
  { tema: "relatorio-cliente", p: "Onde você revisa e envia o relatório mensal ao cliente?", certa: "Em Tarefas › Relatórios › Relatório ao cliente.", erradas: ["Em Rentabilidade › Visão do mês.", "Em Contratos.", "Em Minha conta."] },
  // Empresas e Agenda
  { tema: "empresas", p: "Você não encontra uma empresa na lista. O que pode ser?", certa: "Você vê só as empresas em que está vinculado: peça ao gestor para vincular você.", erradas: ["A empresa foi excluída para sempre.", "A lista só mostra 10 empresas.", "O CNPJ está errado."] },
  { tema: "empresas", p: "Uma empresa foi excluída por engano. Como recuperar?", certa: "Marcar \"Mostrar excluídas\" na lista e usar \"Restaurar\".", erradas: ["Não há como: é preciso cadastrar de novo.", "Pedir ao cliente para assinar de novo.", "Pelo sino de notificações."] },
  { tema: "empresas", p: "O cliente veio de um contrato assinado. Precisa cadastrar a empresa?", certa: "Não: o contrato assinado já cria ou atualiza a empresa.", erradas: ["Sim, sempre à mão.", "Sim, pela importação de planilha.", "Só se for pessoa física."] },
  { tema: "agenda", p: "Um compromisso com uma empresa na Agenda conta tempo?", certa: "Vira sugestão no Fechar o dia, para lançar com um clique.", erradas: ["Não tem relação com o tempo.", "Lança o tempo sozinho, sem confirmação.", "Só se o cliente confirmar."] },
  { tema: "agenda", p: "A ligação com o Google Agenda parou. O que fazer?", certa: "Usar \"Conectar de novo\" na Agenda.", erradas: ["Criar outra conta Google.", "Apagar os compromissos.", "Esperar: volta sozinha em uma semana."] },
  // Comercial
  { tema: "crm", p: "Como marcar um lead como perdido?", certa: "Com \"Marcar como perdido\" na ficha; o motivo é obrigatório.", erradas: ["Apagando o lead.", "Arrastando para Novo.", "Não dá: o lead fica no funil para sempre."] },
  { tema: "crm", p: "Os leads podem chegar sozinhos ao CRM?", certa: "Sim, quando alguém preenche o formulário de contato do site.", erradas: ["Não, sempre à mão.", "Só pelo WhatsApp.", "Só pela importação de planilha."] },
  { tema: "propostas", p: "O preço mudou na tabela depois que a proposta foi enviada. O que acontece?", certa: "A proposta enviada fica com os preços do dia do envio.", erradas: ["O preço da proposta muda sozinho.", "A proposta é cancelada.", "O cliente recebe um aviso de aumento."] },
  { tema: "propostas", p: "O que significa deixar 0 em \"Implantação oferecida (R$)\"?", certa: "A implantação fica isenta.", erradas: ["Usa o valor calculado.", "A proposta não pode ser enviada.", "A implantação é cobrada depois."] },
  { tema: "contratos", p: "O cliente não recebeu o código para assinar o contrato. O que orientar?", certa: "Olhar o spam; o código vale 30 minutos e pode ser reenviado.", erradas: ["Assinar sem o código.", "Mandar o contrato impresso.", "Criar outro contrato."] },
  { tema: "contratos", p: "Qual o prazo para enviar a ficha de handoff depois da assinatura?", certa: "2 dias úteis.", erradas: ["No mesmo dia.", "30 dias.", "Não há prazo."] },
  { tema: "precificacao", p: "Precisa cobrar honorário extra no fim do ano por causa do 13º?", certa: "Não: 13º e férias já entram no custo da hora e em todos os preços.", erradas: ["Sim, sempre em dezembro.", "Sim, só dos clientes mensais.", "Depende do cliente."] },
  { tema: "precificacao", p: "Qual a diferença entre tabela mensal e de projeto?", certa: "Na mensal o preço é por mês; na de projeto é um valor único, sem implantação.", erradas: ["Nenhuma: é só o nome.", "A de projeto é sempre mais barata.", "A mensal não tem planos."] },
  { tema: "rentabilidade", p: "Uma empresa aparece \"sem trabalho apontado\" na Rentabilidade. O que é?", certa: "Ninguém registrou tempo nela no mês.", erradas: ["Ela não paga mensalidade.", "O contrato venceu.", "Ela foi excluída."] },
  { tema: "rentabilidade", p: "De onde vem o gasto da operação em cada empresa na Rentabilidade?", certa: "Do tempo registrado pela equipe em cada empresa.", erradas: ["Do valor do contrato.", "De um sorteio entre as empresas.", "Do número de tarefas abertas."] },
  { tema: "apoio", p: "Como usar uma senha do Apoio sem mostrá-la na tela?", certa: "Com \"Copiar senha\" e colando onde precisa.", erradas: ["Tirando um print.", "Pedindo por e-mail ao gestor.", "Não dá: ela sempre aparece."] },
  { tema: "apoio", p: "Alguém sabe que você abriu uma senha do Apoio?", certa: "Sim: cada visualização fica registrada.", erradas: ["Não, ninguém sabe.", "Só se a senha estiver errada.", "Só o cliente é avisado."] },
  // Central e administração
  { tema: "base-conhecimento", p: "Dá para editar uma página da Base de Conhecimento pelo sistema?", certa: "Não: o sistema só lê; a edição é feita direto no Notion.", erradas: ["Sim, pela Central de Soluções.", "Sim, mas só o título.", "Sim, pelo sino."] },
  { tema: "base-conhecimento", p: "A busca da Base de Conhecimento procura em quê?", certa: "No título das páginas.", erradas: ["Nos e-mails dos clientes.", "Nas senhas do Apoio.", "Nas tarefas do dia."] },
  { tema: "saude", p: "Na Saúde do sistema, há avisos parados há mais de 30 minutos. Onde olhar?", certa: "No n8n, o fluxo 4 (Reenviar avisos).", erradas: ["Em Minha conta.", "No CRM.", "Reinstalar o sistema."] },
  { tema: "usuarios", p: "Uma pessoa perdeu o celular da verificação em duas etapas. O que o administrador faz?", certa: "Edita o usuário e redefine a verificação.", erradas: ["Apaga e recria o usuário.", "Desliga a verificação de todos.", "Nada: ela precisa esperar."] },
  { tema: "usuarios", p: "Você ajustou os módulos de um perfil de acesso. Quem é atualizado?", certa: "Todos os usuários com aquele perfil.", erradas: ["Só os usuários novos.", "Ninguém até cada um sair e entrar.", "Só o administrador."] },
];

const sortear = (lista, rand) => lista[Math.floor(rand() * lista.length)];
function embaralhar(lista, rand) {
  const a = [...lista];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Uma pergunta sorteada por tema da trilha da pessoa, com as alternativas embaralhadas.
// itensFintria: itens da trilha da Fintria da pessoa; os que têm pergunta entram com uma sorteada.
export function montarQuiz(user, rand = Math.random, itensFintria = []) {
  const daFintria = itensFintria
    .filter((it) => it.perguntas?.length)
    .map((it) => {
      const q = sortear(it.perguntas, rand);
      const certa = q.alternativas[q.correta];
      return { tema: passoDoItem(it), titulo: it.titulo, artigo: null, link: it.link || null, pergunta: q.pergunta, certa, alternativas: embaralhar(q.alternativas, rand) };
    });
  return trilhaDe(user)
    .map((passo) => {
      const opcoes = PERGUNTAS.filter((q) => q.tema === passo.id);
      if (!opcoes.length) return null;
      const q = sortear(opcoes, rand);
      return { tema: passo.id, titulo: passo.titulo, artigo: passo.artigo, pergunta: q.p, certa: q.certa, alternativas: embaralhar([q.certa, ...q.erradas], rand) };
    })
    .filter(Boolean)
    .concat(daFintria);
}

// respostas: alternativa escolhida em cada pergunta, na mesma ordem.
export function corrigir(quiz, respostas) {
  const acertos = quiz.filter((q, i) => respostas[i] === q.certa).length;
  return { acertos, total: quiz.length, aprovado: quiz.length > 0 && acertos / quiz.length >= NOTA_MINIMA };
}
