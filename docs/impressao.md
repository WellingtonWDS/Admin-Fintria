# Impressão e PDF

Toda impressão do sistema (contrato, proposta, relatórios do botão "Exportar") sai **sem o cabeçalho e o
rodapé do navegador**: data, título da página, link e número da página.

## Como funciona

- **Folha sem margem.** Em `assets/css/app.css`, o bloco "Toda impressão sai sem o cabeçalho…" define
  `@page { size: A4; margin: 0; }`. O navegador só imprime o cabeçalho e o rodapé dentro da margem da
  folha; sem margem, eles não aparecem.
- **Margem recriada por dentro.** A área impressa (`.page` nas telas da equipe e `.client-main` na página do
  cliente) recebe um preenchimento interno com `box-decoration-break: clone`, que se repete no topo e no pé
  de **todas** as páginas, não só da primeira.
- **Proposta.** Ela usa a página própria `@page proposta` (A4 sem margem), com o zoom calculado por
  `baixarPdf()` para caber numa folha.
- **Nome do arquivo.** Os botões chamam `imprimir(nome)` ou `baixarPdf(doc, nome)`, de
  `assets/js/ui/documentos.js`. O nome vira o título da página durante a impressão, e o navegador o sugere
  como nome do PDF.

## Ao criar um novo modo de impressão

1. Não chame `window.print()` direto: use `imprimir(nome)`, ou `baixarPdf()` para documentos de uma folha.
2. Garanta que o conteúdo impresso fique dentro de `.page` ou `.client-main`, que já têm a margem interna.
   Se usar uma página com nome própria (`@page x`), ela também deve ter `margin: 0`, com a margem recriada
   por dentro do documento.
3. Esconda da impressão o que não é documento (botões, filtros, links) com a classe `no-print`.
4. Confira o PDF gerado: nenhuma página pode ter data, link ou título do navegador, e todas devem ter margem.
