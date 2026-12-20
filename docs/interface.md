# Revisão de interface · Faro

## Decisões de produto

O painel abre com a informação necessária para escolher a primeira ação. Uma agenda por hora deixava um atraso importante atrás do próximo compromisso. A planta como página inicial facilitava encontrar artigos, mas obrigava a sair do mapa para perceber o estado da ronda. A solução escolhida combina um resumo de turno com um destaque acionável, o próximo horário e acesso direto à planta.

A composição inspira-se no boletim da loja. Os títulos condensados distinguem o assunto do detalhe a vermelho. Os indicadores usam antracite, amarelo e vermelho. As listas longas de referências e da passagem de turno alternam branco e creme. A cor acompanha sempre um rótulo, ícone ou valor. Os indicadores resultam dos registos do painel. A documentação visual de referência não foi incorporada na aplicação.

| Área | Problema observado | Alteração |
| --- | --- | --- |
| Início | A próxima hora ocultava tarefas vencidas. | Destaque por prioridade e antiguidade, conclusão direta, próxima hora e ligação às ocorrências. |
| Tarefas e ronda | O destaque podia repetir-se logo no início da lista. O resumo tinha uma superfície azul. | A lista inicial sem filtros omite a tarefa já destacada. A lista completa preserva todos os registos. Progresso em fundo claro, com modo guiado distinto. |
| Agenda | O cabeçalho cortava o ano nos ecrãs estreitos. | Mês legível, seletor com espaço para o teclado, grelha semanal ou mensal. |
| Notas e ocorrências | Modelos e ações competiam visualmente com o conteúdo. | Modelos expansíveis, ações consistentes e estados vazios com instruções. |
| Planta | A pesquisa de artigos exigia abrir primeiro a planta. | A lupa encontra referências e abre o marcador. O diretório mantém a pesquisa e a ficha dá a posição na secção. |
| Pedidos e contactos | Os indicadores repetiam componentes e os avisos do cofre dominavam o ecrã. | Filtros com estado visível, destaque para a próxima ação, telefone e email no cofre, ações da ficha sempre acessíveis. |
| Oportunidades | A gestão do ficheiro ocupava espaço de consulta. Faltava confirmação ao remover. | Gestão recolhida após a importação, filtros reversíveis e confirmação. Na sessão privada, o carregamento pode ser repetido após uma falha. |
| Relatórios | Resumo e linhas tinham pouco contraste hierárquico. | Indicadores acionáveis, separadores de grupo com contagem e linhas alternadas. A saída de impressão continua separada. |
| Definições e acesso | As duas versões do formulário de acesso eram independentes. | Tema e preferências integrados com o menu. Um único formulário de PIN para Node e Worker, sem pedidos de recursos antes da sessão. |

## Orientações de implementação

As medidas base são múltiplos de 4 e 8 px. As famílias de cor dos indicadores partilham as mesmas variáveis nos temas claro e escuro. O corpo usa texto normal, reservando as maiúsculas para títulos e rótulos breves. Os elementos de ação principais têm pelo menos 44 px de altura. A grelha do calendário adapta as colunas ao espaço disponível.

O código mantém HTML, módulos ES e os controlos de formulário originais. A apresentação adapta os padrões de seleção e diálogo do shadcn/ui. A pesquisa monta 30 registos de cada vez e permite consultar os restantes. A ilustração da fachada tem prioridade na página inicial. As outras rotas dispensam o seu pré-carregamento. A cache pública continua a preparar a utilização sem rede.

O modo privado mantém o PIN no servidor. A pesquisa geral sugere o acesso aos pedidos, mas não abre o cofre nem indexa nomes, telefones ou emails. O PR não altera o esquema de dados ou os ficheiros das ilustrações.

## Validação local

Em Chromium, a revisão cobriu as 11 rotas nos temas claro e escuro, a 360 × 800, 390 × 844, 412 × 915, 768 × 1024 e 1440 × 900. Foram verificadas a rota ativa, a largura do documento e regras automatizáveis do axe-core 4.11.1 para WCAG A e AA até 2.2. As capturas revelaram cortes no ano da agenda, no indicador anual e nos campos de seleção. Foram corrigidos e os ecrãs voltaram a ser verificados.

Foram usados dados fictícios em sessões isoladas. A revisão incluiu concluir e desfazer, mudar de zona, navegar na ronda, abrir alertas e a planta, escolher datas e horas, guardar um pedido, bloquear e reabrir o cofre, importar e remover um plano e consultar um histórico paginado. A versão pública voltou a abrir sem rede. Node e Worker foram testados localmente com o PIN de teste, incluindo o bloqueio de tentativas.

Para repetir as verificações do repositório, executar `npm test` e `npm run build:worker`. Os testes no navegador e o ESLint foram executados com ferramentas temporárias externas ao projeto. A simulação não substitui uma revisão com TalkBack no equipamento físico nem certifica conformidade integral com WCAG. Não foi feito um ensaio em produção.

## Referências de desenho

A revisão considerou os [atalhos do Shopify POS](https://help.shopify.com/en/manual/sell-in-person/getting-started/smart-grid), a [triagem no Linear](https://linear.app/docs/triage), a [organização de tabelas do Carbon](https://www.carbondesignsystem.com/building-blocks/core/components/data-table/guidelines), o [Drawer do shadcn/ui](https://ui.shadcn.com/docs/components/base/drawer) e o critério [Focus Not Obscured da W3C](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum).
