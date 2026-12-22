# Operação comercial Cais

- **Pagamentos**: registo manual de valores em EUR, por gestores/administradores. Reembolsos são movimentos contabilísticos internos, não transações bancárias; não há cobrança, faturação certificada ou recibo fiscal. A ficha guarda movimentos idempotentes e impede apagar encomendas com histórico.
- **Orçamentos**: lista dentro de Encomendas, mesmo formulário de um só ecrã, com tabela de artigos e total somado, PDF e conversão confirmada em encomenda. Uma restrição única por orçamento evita duplicações mesmo se dois utilizadores tentarem converter.
- **Estabelecimentos**: criar nas Definições e atribuir na criação/edição. Filtros e CSV por estabelecimento; acesso continua limitado à empresa e à função do colaborador, sem permissões específicas por loja nesta versão.
- **Bloqueios**: motivo obrigatório na ficha; resolução explícita, filtro e indicador na dashboard.
- **PDF**: documentos informativos de encomendas/orçamentos, sem observações internas; não são faturas.
- **Fornecedores**: média de dias entre criação da encomenda e receção completa registada; só usa receções reais. Amostra de até 1 000 encomendas recentes por fornecedor. Não representa o tempo desde a emissão de uma ordem de compra.
- **Privacidade**: gestores registam finalidade, decisão e prova/origem de consentimento, com histórico. Exportação de dados do cliente e referências das encomendas/orçamentos (até 5 000 de cada, com sinalização de truncagem) para revisão humana. Não certifica conformidade nem apaga automaticamente dados; pedidos adicionais podem ser registados no suporte.
- **Suporte**: cada utilizador vê os seus pedidos; administrador da empresa vê os da empresa. Operação de plataforma opt-in por `CAIS_PLATFORM_ADMIN_IDS` (lista de IDs Clerk configurada exclusivamente no servidor). Sem IDs configurados, ninguém tem esse acesso. Operador autenticado vê contagens agregadas e pedidos de suporte do ambiente e pode responder, sem acesso aos catálogos ou encomendas de outras empresas.
- O servidor mantém índices únicos por empresa, pedidos de criação e conversão. Aplicar e testar índices em staging antes de publicar; a versão anterior da app continua a usar os endpoints existentes.

## Verificação

`PYTHONPATH=backend python -m unittest discover -s backend/tests -p 'test_commercial.py' -v`

Os testes de integração autenticados existentes devem correr contra ambiente de testes autorizado, não contra registos reais. Estes testes unitários não substituem a verificação de permissões e concorrência em MongoDB real.
