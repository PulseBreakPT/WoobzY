# Cais — gestão de encomendas

## Pedido original
Transformar o site existente numa plataforma SaaS profissional de gestão de encomendas para PME de diferentes setores, preservando o design premium, navegação, componentes e animações. Remover referências pessoais e a empresas específicas. Suportar empresas com dados separados, utilizadores/equipas/permissões, encomendas, clientes, fornecedores, produtos, responsáveis, prazos, notas, documentos e histórico; pesquisa, filtros, personalização, notificações, exportações, indicadores, configuração inicial e definições.

## Decisões e pedidos recentes do utilizador
- Colaborador: vê todas as encomendas da empresa e edita **apenas as atualmente atribuídas a si**, mesmo que tenha criado outras.
- Notificações apenas na aplicação; sem pagamentos.
- Nome inventado: Cais. Preservar/adaptar o design, não redesenhar o projeto do zero.
- Corrigir os imports Vite em falta. Depois autorizou continuar e melhorar substancialmente o design ("SSS tier"), acrescentar informação e lógica e simplificar o uso para pessoas dos 18 aos 65 anos.
- Escolha expressa: **criação guiada e inteligente** de encomendas.
- Cada artigo: quantidade, EAN13 e/ou SKU, designação e fornecedor. Escolha expressa: **um fornecedor por artigo**.
- Selecionou ambas as interpretações de entrega: modalidade entrega ao cliente/levantamento **e** confirmação de já entregue/levantada. Foram implementados como campos independentes.
- Colaborador selecionado, preços/totais, prazos e observações integram o fluxo.
- Último pedido: "Adiciona lógica e QI infinito a todo o site SSS tier" e "Give me a quick working version". Clarificação ignorada: seguimos recomendação de sugestões com confirmação, sem alterações autónomas. "QI" tratado como regras práticas baseadas em dados reais, não como promessa literal ou integração de IA.

## Arquitetura
- Frontend React/Vite em `/app/frontend`, entrada `src/main.jsx`. `Workspace.jsx` carrega de forma diferida e monta o controlador de eventos/rotas `src/app/core.js`.
- Estilos originais preservados em `styles.css`, `orders.css`, `ui.css`; camadas complementares `app.css`, `refinements.css`, `accessibility.css`, `order-wizard.css`.
- Páginas em `src/app/pages`: painel/gráficos/orientação, encomendas/ficha/assistente de quatro passos, catálogo, equipa, definições e onboarding. Formulários ligados a APIs reais, não simulados.
- Backend FastAPI/MongoDB em `/app/backend`; acesso Mongo pelo repositório limitado à empresa (`authz.Scoped`), exclusão de `_id`, eliminação lógica. Configuração existente por variáveis de ambiente, sem alterações a URLs/DB_NAME.
- Clerk gerido: `/api/clerk/config`, `clerk_auth.py`, componentes em `src/auth`. Login real via tickets testado com contas dedicadas. Ver `/app/auth_testing.md` e `/app/memory/test_credentials.md`; nunca guardar tokens/tickets em documentação.
- Módulos principais: `routes_workspace.py`, `routes_catalog.py`, `routes_orders.py`, `routes_insights.py`, `routes_order_assistance.py`, `catalog_codes.py`.
- EAN13 validado com `python-stdnum` 2.2; valores monetários recalculados no servidor com Decimal e arredondamento a cêntimos.

## Implementado — 2026-12-20/21
### Arranque e apresentação
- Repostos os seis módulos de páginas em falta e criado o verdadeiro `app.css`; eliminados os bloqueios de imports sem esconder o overlay de erros.
- Painel com indicadores reais, valor em aberto, distribuição por estados, calendário de sete dias, próximos prazos, atividade e carga por colaborador.
- Orientações acionáveis para atrasos, entregas de hoje, pedidos sem responsável e sem prazo. Sugestões abrem filtros reais; nenhum número inventado.
- Listas de encomendas e catálogo mais legíveis, filtros avançados organizados, controlos identificados e ajuda rápida.
- Opção de texto maior persistente, controlos maiores, foco de teclado e layouts responsivos. Login com fotografia contextual pública obtida por pesquisa, preservando marca/tipografia/cores.
- Código do espaço de trabalho separado do pacote inicial; compilação final sem aviso de pacote acima de 500 kB.

### Assistente de encomendas
- Quatro passos: Pedido → Artigos e valor → Entrega → Revisão. Validação por passo, navegação sem perder dados, resumo atualizado, proteção de alterações não guardadas e de duplo envio.
- Criação de cliente dentro do assistente; seleção de produtos ou linhas livres; quantidades, preços e totais automáticos; observações.
- EAN13/SKU por linha, códigos com zeros iniciais preservados, validação de EAN13 antes de avançar e no servidor, pesquisa exata no catálogo, designação e fornecedor por artigo.
- Sugestões explícitas de título pelos artigos, datas, prioridade por proximidade do prazo, morada do cliente e colaborador com menor número de pedidos em aberto. Carga não é apresentada como disponibilidade real.
- Aviso de encomendas semelhantes por título/referência e cliente; confirmação expressa antes de criar outra. Aviso de artigos repetidos.
- Modalidade independente: entrega ao cliente ou levantamento. Morada obrigatória para entrega. Confirmação independente de entrega/levantamento com data/hora registada no servidor; não fecha automaticamente o estado geral.
- Revisão, ficha, histórico, pesquisa global e CSV apresentam os novos dados. Fornecedores/produtos utilizados em encomendas não são eliminados inadvertidamente pelo catálogo.
- Entregas concluídas excluídas de alertas de prazo e métricas de entregas pendentes, sem deixar de contar nas encomendas administrativamente abertas.

### Consistência e permissões
- Corrigido erro 500 na mudança rápida de estado; campos de entrega, morada e data de conclusão são preservados, incluindo compatibilidade com registos antigos.
- Corrigida edição indevida pelo criador após reatribuição: autorização depende do colaborador atual. Escritas de encomenda/estado incluem predicado de atribuição no momento da atualização.
- Gráfico por dia e lista de destino usam a mesma condição de entregas pendentes (`period=pending`), preservada ao pesquisar ou aplicar filtros.
- Validação de intervalos de datas; códigos, produtos, fornecedores e sugestões limitados à empresa.

## Testes e evidências — 2026-12-21
- `yarn build`: **PASS**. Pacotes principais ~404.6 kB e espaço de trabalho ~101.6 kB, antes de compressão.
- Smoke público: aplicação e Clerk carregam, controlos de login presentes, fotografia carregada, sem overlay Vite.
- `/app/test_reports/iteration_1.json`: backend inicial 13/15 e navegador 72/73; três defeitos encontrados e corrigidos.
- Reexecução integral `/app/backend/tests/test_order_workflows.py`: **15/15 PASS**. XML `/app/test_reports/pytest/order_workflows_after_fixes.xml`.
- `/app/test_reports/iteration_2.json`: **3/3 testes focados + 13/13 verificações autenticadas PASS**, sem defeitos bloqueantes reportados.
- Testados com contas reais de preview e APIs reais: criação/edição de encomendas, totais/fracionários, EAN13, lookup, fornecedores por linha, revisão e duplicados, duplo envio, entrega/levantamento, pesquisa/CSV, catálogo, ajuda, login/logout e permissões entre empresas e colaboradores.
- Leitura responsiva: 320/768/1024/1440; texto normal e maior; lista/painel e passos do assistente. Sem overflow horizontal nem IDs de teste visíveis duplicados nos percursos testados.
- Evidência: `/app/test_reports/evidence/authenticated_dashboard.jpg`, `authenticated_wizard_review.jpg`.
- Dados de teste criados com nomes TEST_ e removidos por IDs exatos. Contas/espaços dedicados mantidos e documentados. Nenhuma API simulada. Dados de demonstração continuam opcionais e identificados no onboarding.

## Pendências e prioridades
### P0
- Nenhum bloqueio conhecido nos percursos verificados. Não apresentar o produto completo como certificado ou toda a visão SaaS original como concluída.

### P1
- Testar alterações de equipa/definições e função gestor com cobertura completa; leitura dessas páginas foi testada, mas nem todas as alterações.
- Completar/verificar upload e download de documentos e respetiva experiência. Backend de armazenamento existe; upload bem-sucedido/download não foram validados neste ciclo, e a ficha atual apenas lista/descarrega documentos existentes.
- Investigar/testar concorrência durante reatribuição com notas/documentos. Observação estática não reproduzida: estas operações autorizam antes de efeitos assíncronos; a guarda atómica adicionada protege a atualização de encomenda/estado, não todos os efeitos de notas/ficheiros.
- Completar a interface da personalização avançada já prevista no backend: estados, prioridades, campos, logótipo e configuração detalhada. Interface atual de definições cobre perfil, notificações, empresa, contactos e cores.

### P2 / melhorias possíveis
- Modelos de encomenda por cliente para reduzir preenchimento repetido.
- Filtros guardados e mais regressões automatizadas em CI.
- Rever limites/paginação dos catálogos em seletores para empresas com mais de 500 registos.

## Próximo passo
Entregar a versão funcional verificada e recolher feedback; não iniciar novas integrações ou funcionalidades de fundo sem novo pedido.