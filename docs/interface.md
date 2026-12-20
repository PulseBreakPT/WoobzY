# Revisão de interface · Faro

## Decisões de produto

O painel abre com a informação necessária para escolher a primeira ação. Uma agenda por hora deixava um atraso importante atrás do próximo compromisso. A planta como página inicial facilitava encontrar artigos, mas obrigava a sair do mapa para perceber o estado da ronda. A solução escolhida combina um resumo de turno com um destaque acionável, o próximo horário e acesso direto à planta.

A composição inspira-se no boletim da loja. Os títulos condensados distinguem o assunto do detalhe a vermelho. Os indicadores usam antracite, amarelo e vermelho. As listas longas de referências e da passagem de turno alternam branco e creme. A cor acompanha sempre um rótulo, ícone ou valor. Os indicadores resultam dos registos do painel. A documentação visual de referência não foi incorporada na aplicação.

| Área | Problema observado | Alteração |
| --- | --- | --- |
| Início | O telemóvel escondia a percentagem e cortava o letreiro da fachada. | Vista panorâmica e botão de ronda à direita. Uma faixa reúne o progresso, os atrasos e as prioridades. |
| Navegação | A planta e a pesquisa ficavam longe do polegar. | O quarto atalho pode abrir uma de oito opções, incluindo a planta, a pesquisa e os alertas. A agenda é a opção inicial. |
| Tarefas e ronda | A primeira tarefa da lista podia ser diferente do destaque. Mudar de zona interrompia a ronda. | O identificador do destaque determina o primeiro passo. O seletor de zonas partilha os valores da lista. A ficha de ocorrência parte da zona da tarefa visível. |
| Agenda | As listas longas dificultavam saltar para o período seguinte. | Os cabeçalhos por período e zona permitem recolher grupos. A ação Agora abre o período atual. |
| Notas e ocorrências | Modelos e ações competiam visualmente com o conteúdo. | Modelos expansíveis, ações consistentes e estados vazios com instruções. |
| Planta | Os artigos apareciam misturados com tarefas e notas. | A pesquisa distingue locais e registos. Uma referência única mostra a posição aproximada antes de abrir o mapa. A pré-visualização e o mapa usam a mesma projeção. |
| Pedidos e contactos | Os indicadores repetiam componentes e os avisos do cofre dominavam o ecrã. | Filtros com estado visível, destaque para a próxima ação, telefone e email no cofre, ações da ficha sempre acessíveis. |
| Oportunidades | A gestão do ficheiro ocupava espaço de consulta. Faltava confirmação ao remover. | Gestão recolhida após a importação, filtros reversíveis e confirmação. Na sessão privada, o carregamento pode ser repetido após uma falha. |
| Relatórios | Resumo e linhas tinham pouco contraste hierárquico. | Indicadores acionáveis, separadores de grupo com contagem e linhas alternadas. A saída de impressão continua separada. |
| Definições e acesso | As duas versões do formulário de acesso eram independentes. | Tema e preferências integrados com o menu. Um único formulário de PIN para Node e Worker, sem pedidos de recursos antes da sessão. |

## Orientações de implementação

As medidas base são múltiplos de 4 e 8 px. As famílias de cor dos indicadores partilham as mesmas variáveis nos temas claro e escuro. O corpo usa texto normal, reservando as maiúsculas para títulos e rótulos breves. Os elementos de ação principais têm pelo menos 44 px de altura. A grelha do calendário adapta as colunas ao espaço disponível.

O código mantém HTML, módulos ES e os controlos de formulário originais. A apresentação adapta os padrões de seleção e diálogo do shadcn/ui. A pesquisa monta 30 registos de cada vez e permite consultar os restantes. A ilustração da fachada tem prioridade na página inicial. As outras rotas dispensam o seu pré-carregamento. A cache pública continua a preparar a utilização sem rede.

O modo privado mantém o PIN no servidor. A pesquisa geral sugere o acesso aos pedidos, mas não abre o cofre nem indexa nomes, telefones ou emails. O PR não altera o esquema de dados ou os ficheiros das ilustrações.

A barra inferior guarda apenas uma opção de uma lista fechada em `woobzy.faro.shortcut`. Uma preferência ausente ou inválida repõe Agenda. Os grupos de hora e de zona usam `details` e recuperam o estado por data e grupo durante a atualização da lista. A ronda e a passagem de turno partilham a representação do progresso, calculado a partir das tarefas existentes.

## Validação local da versão 1.9

Os ensaios em Chromium cobriram 11 rotas em tema claro e escuro, a 360 × 800, 390 × 844, 412 × 915, 768 × 1024 e 1440 × 900. Foram verificados o destino de navegação, o título, a largura do documento e regras automatizáveis do axe-core 4.11.1 para WCAG A e AA até 2.2. Nenhuma das 110 combinações apresentou largura excessiva ou violações detetadas. Também se verificaram 104 estados de interação com o axe, em três larguras.

Com registos fictícios, os percursos incluíram iniciar, saltar e concluir verificações, desfazer, mudar de zona, guardar uma ocorrência, trocar o atalho e recarregar a página. Incluíram ainda os filtros, a agenda, pesquisa por referência, planta ampliada, notas, relatório, bloqueio e reabertura do cofre e importação de um plano de teste. A versão pública voltou a abrir sem rede com a cache 1.9.0. O foco do teclado foi testado na passagem do minuto, ao recolher grupos e ao fechar alertas.

As inspeções adicionais incluíram nomes longos, um ecrã de 320 px, orientação horizontal, texto ampliado até 200% e uma janela de 360 × 420 para simular a redução de altura ao escrever.

Para repetir as verificações do repositório, executar `npm test` e `npm run build:worker`. Os testes no navegador e o ESLint foram executados com ferramentas temporárias externas ao projeto. A simulação não substitui uma revisão com TalkBack no equipamento físico nem certifica conformidade integral com WCAG. Não foi feito um ensaio em produção.

## Referências de desenho

A revisão considerou os [atalhos do Shopify POS](https://help.shopify.com/en/manual/sell-in-person/getting-started/smart-grid), a [triagem no Linear](https://linear.app/docs/triage), a [organização de tabelas do Carbon](https://www.carbondesignsystem.com/building-blocks/core/components/data-table/guidelines), o [Drawer do shadcn/ui](https://ui.shadcn.com/docs/components/base/drawer) e os critérios [Reflow](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html) e [Focus Not Obscured da W3C](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum).
