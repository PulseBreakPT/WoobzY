# Hierarquia visual do Cais

- Nas rotas principais, o título, a explicação e a ação aparecem sempre na mesma ordem visual e de leitura. Na encomenda, o cliente é o título e o número a referência; não há título escrito à mão. Na proposta, o título mantém-se.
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

## Sistema visual

Os estilos vivem em catorze ficheiros de `frontend/src/styles`, importados por
`main.jsx` nesta ordem: `tokens` (cores, tipos, medidas), `base`, `controls`,
`action-colors`, `shell`, `masthead`, `dashboard`, `orders`, `dossier`, `records`,
`dialogs`, `wizard`, `operations` e `public`. Cada componente tem uma única definição: altere-a
no ficheiro respetivo em vez de acrescentar uma folha que a substitua.

- **Moldura.** Calha, barra superior e capa da página são uma só peça de grafite
  (`--deck`), em tema claro e escuro; o trabalho assenta numa folha encostada a ela.
  `pageHeading` recebe os separadores ou os números da página em `rail`, e a
  ilustração do módulo vem de `styles/scenes` através de `data-scene`.
- **Marca.** O símbolo é um «C» isométrico, o cais, com uma encomenda amarela atracada;
  o ponto do «i» repete o cubo. `icone.svg` é o símbolo, `nome-claro.svg` e
  `nome-escuro.svg` o nome sobre fundo escuro e claro. Não se recolorem nem se deformam.
- **Tabelas.** Listas com colunas comparáveis usam `.list-head` com a mesma grelha das
  linhas; abaixo de 62rem o cabeçalho sai e cada linha passa a cartão.
- **Separadores e consulta.** Há um só tipo de separador (`.flow-tabs`) e uma só barra
  de consulta: pesquisa, filtros e contagem na mesma linha.
- **Tratamento.** Os textos dirigem-se à pessoa por «você» implícito: «Escolha», «Indique».
- **Cor.** Grafite dá estrutura (navegação, «Próxima ação», totais). O vermelho
  fica para a ação principal e para o atraso real; o amarelo assinala o que está
  ativo ou a seguir, sobre grafite. Os tons dos estados vêm de `--mark`, `--tint` e `--dot`.
- **Tipografia.** Manrope nos títulos, em caixa de frase; DM Sans no texto; Barlow
  Condensed apenas em algarismos, datas e valores.
- **Superfícies.** Um painel por assunto. Dentro dele, linhas finas, nunca outra caixa
  nem barras coloridas de lado.
- **Uma ação principal.** Vermelho cheio só na ação da página ou do diálogo. A ação de cada
  linha ou cartão é vermelha clara e só enche ao passar o rato.
- **Listas de trabalho.** Pedidos, seguimento e contas usam `.work-list`: quem, o quê e ação
  em colunas alinhadas; em ecrã estreito cada linha empilha.
- **Números.** Os tamanhos de Barlow Condensed vêm de `--n-sm` a `--n-2xl`.
- **Foco e toque.** O foco é grafite no claro e amarelo no escuro; o vermelho num campo quer
  dizer erro. Em ecrã tátil os alvos de ação têm 44 px.
- **Espaço.** O conteúdo responde à largura do painel (`@container workspace`), não à
  do ecrã. Até 640 px os diálogos abrem a partir de baixo e o formulário de encomenda ocupa o ecrã todo.
- **Ficha.** A ordem no DOM é a sequência recebida do servidor; as duas colunas são só CSS.
  Consulta-se tudo sem editar; **Editar encomenda** abre a edição numa só folha.
- **Criação.** Quatro etapas: Cliente, Artigos, Entrega e Rever. Só se avança com cliente,
  telemóvel ou email do contacto, e um EAN válido em cada artigo. Produtos e serviços sem
  EAN recebem um código interno com o prefixo 29.
- **EAN lido pela câmara**: ao criar, cada código novo abre uma linha; se já existir, o leitor
  diz de que artigo é e deixa criar outro com o mesmo EAN ou associá-lo a um artigo. Um artigo
  pode ter até 20 EAN além do principal. Com vários artigos no mesmo EAN, a pessoa escolhe.
