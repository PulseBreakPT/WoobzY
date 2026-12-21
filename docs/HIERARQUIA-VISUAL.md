# Hierarquia visual do Cais

- Nas rotas principais, a identificação da área, o título, a explicação e a ação aparecem sempre na mesma ordem visual e de leitura. O título da encomenda ou da proposta tem precedência sobre a sua referência.
- Destacar uma ação principal por tarefa; navegação, exportação e outras ações complementares mantêm menor intensidade. Não usar cor isolada para comunicar estado. Preservar os cinco estados da ficha e não reintroduzir os cinco atalhos retirados.
- No Painel, os prazos e bloqueios vêm primeiro; gráficos e indicadores continuam disponíveis na área expansível. Nas Definições, a categoria atual tem texto e realce.
- A 320 px, título e ações passam para linhas separadas sem mudar a ordem do teclado. Nomes longos, moradas e valores quebram antes de causar deslocamento horizontal.

Referências aplicadas: [botões no GOV.UK Design System](https://design-system.service.gov.uk/components/button/), [títulos e rótulos no W3C WAI](https://www.w3.org/WAI/WCAG22/Understanding/headings-and-labels.html) e [reflow no W3C WAI](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html). Estas verificações não equivalem a uma auditoria de conformidade WCAG completa.

## Verificação do layout em ecrãs estreitos

A verificação do painel, listas, detalhe, definições e acesso cobre ampliação
de tamanho do texto e diferentes alturas, incluindo um ecrã em paisagem.
Mantém-se o zoom nativo do navegador; o conteúdo não é recortado para esconder
deslocamento horizontal. Os formulários adaptam o número de colunas ao espaço
e os controlos continuam acessíveis quando a altura disponível diminui.

Referências adicionais: [ampliação de texto](https://www.w3.org/WAI/WCAG22/Understanding/resize-text.html)
e [tamanho mínimo dos alvos](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html), W3C WAI.
