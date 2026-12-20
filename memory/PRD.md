# Cais — gestão de encomendas

## Pedido original e decisões
Transformar o site existente numa plataforma SaaS de gestão de encomendas para PME, preservando o design premium, navegação, componentes e animações. Remover referências pessoais e a empresas específicas. Suportar empresas com dados separados, utilizadores, equipas e permissões; encomendas, clientes, fornecedores, produtos, responsáveis, prazos, notas, documentos e histórico; pesquisa, filtros, personalização, notificações, exportações, indicadores, configuração inicial e definições.

- Colaborador: vê todas as encomendas da empresa e edita apenas as atribuídas a si.
- Notificações apenas na aplicação; sem pagamentos.
- Nome inventado: Cais, conforme os ficheiros atuais.
- Preservar e adaptar o design existente, não redesenhar.

## Arquitetura existente
- Frontend React/Vite em `/app/frontend`, entrada `src/main.jsx`, estilos existentes em `src/styles/{styles,orders,ui}.css`.
- `src/Workspace.jsx` monta o controlador `src/app/core.js`.
- Autenticação Clerk iniciada, sem validação integral confirmada.
- Backend FastAPI em `/app/backend`; MongoDB configurado por `MONGO_URL` e `DB_NAME`.
- Módulos de autorização, empresas, catálogo, encomendas e indicadores já iniciados; integração completa e isolamento ainda por verificar.

## Última intervenção — 2026-12-21
Pedido atual: **«Resolve este erro e pára de trabalhar»**. Captura mostra o Vite a falhar ao importar `./styles/app.css` em `src/main.jsx`.

- Confirmado que `app.css` não existe. Removido apenas esse import; os três ficheiros de estilos existentes continuam importados.
- Executado `yarn build` em `/app/frontend`. O erro relativo a `app.css` deixou de surgir; a compilação falhou devido a seis módulos inexistentes importados em `src/app/core.js`: `pages/home.js`, `pages/orders.js`, `pages/catalog.js`, `pages/team.js`, `pages/settings.js` e `pages/onboarding.js`.
- Pesquisa confirmou que esses módulos não existem no projeto. Não foram criadas páginas fictícias nem ocultados erros do Vite.
- Não houve alterações a autenticação, credenciais, base de dados ou restantes funcionalidades. Não foi validada a aplicação no navegador; não se considera a aplicação funcional nem a compilação aprovada.
- Trabalho interrompido após a correção pontual e validação, conforme pedido. **Não retomar o desenvolvimento sem novo pedido.**

## Pendências priorizadas — suspensas
### P0
- Completar os seis módulos de páginas em falta, respeitando os contratos do controlador e os estilos existentes, antes de voltar a validar a compilação.
- Validar autenticação, isolamento entre empresas e permissões do colaborador.
- Verificar as pendências de serialização MongoDB referidas no resumo anterior em `routes_orders.py` e `routes_insights.py`; não foram investigadas nesta correção.

### P1
- Concluir e integrar os fluxos originalmente pedidos; verificar armazenamento de documentos, formulários, rotas, notificações e exportações.
- Executar testes integrados e responsivos; documentar resultados e eventuais contas de teste.

### P2
- Após conclusão e autorização do utilizador, melhorar a prevenção de regressões com verificação automática da compilação.

## Próxima ação
Nenhuma execução adicional autorizada. Aguardar novo pedido do utilizador.