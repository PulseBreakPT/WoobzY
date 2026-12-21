# Cais · Operação avançada

## Funcionalidades implementadas
- Encomendas sem atividade, SLA por estado, escalonamento, dependências e estimativa de entrega por mediana de pelo menos cinco entregas reais (até 150 comparáveis; não constitui promessa de prazo). Preço fora do catálogo e quantidade muito superior à mediana são alertas, não bloqueios.
- Passagem de turno consultável, relatórios CSV configuráveis (até 5 000), atualização em massa de estados até 50 por pedido; validações e conflitos por encomenda.
- Portal cliente apenas de acompanhamento; portal fornecedor apenas dos seus artigos e confirmação de disponibilidade/ETA. Token aleatório de 256 bits, hash no servidor, validade até 30 dias, revogação. Não envia links automaticamente. Partilhar apenas com destinatário autorizado.
- Devoluções registadas por linha, sem reembolso automático; ação para criar proposta de substituição. Reservas de quantidades efetivamente recebidas nessa encomenda, não stock central ou ERP.
- Modelos pessoais sem contacto ou morada do cliente. Recorrências ativas criam pedidos através do servidor, só enquanto ativo; a criação é idempotente por rotina/data. Não recupera todas as ocorrências perdidas, cria uma e agenda a seguinte. Pausar não cancela uma execução já em curso.
- Importação CSV UTF-8 ou XLSX (2 MB, até 100 linhas, primeira folha), uma encomenda por linha. Colunas: titulo, valor, referencia, prazo (AAAA-MM-DD), estabelecimento (nome existente). Pré-visualiza e confirma. Não importa artigos complexos nem executa fórmulas.
- Código EAN13 a partir de fotografia apenas quando o navegador suporta BarcodeDetector; introdução manual permanece.
- Restrições de encomendas e orçamentos por estabelecimento para colaboradores. Sem restrições adicionais nos catálogos partilhados. Gestores e administradores da empresa permanecem globais dentro da empresa. Nenhuma seleção de lojas = todos os estabelecimentos.
- Campos personalizados, logótipo, módulos ativáveis, exportação lógica administrativa, auditoria dos eventos e ações sensíveis adicionadas. Backup limitado a 5 000 registos por coleção, sem ficheiros binários, segredos ou restauro automático. Não é recuperação integral de desastre.
- Planos manuais e período experimental configurados exclusivamente pelo Super-Admin autorizado. Limite de criação mensal, sem faturação ou cobrança automática; as empresas existentes mantêm acesso sem limite por defeito. Falhas de rede ambíguas podem consumir uma reserva de quota de forma conservadora.
- O onboarding por setor, a demonstração, a ajuda rápida e o suporte existentes são preservados.
- Rascunho local opcional protegido por frase-passe, PBKDF2/AES-GCM, associado à conta e empresa. Pode concluir o assistente já aberto quando a rede falha e retomar após autenticação online, sem sincronização automática. A cópia expira logicamente após 7 dias e é removida ao tentar recuperá-la; pode ser eliminada manualmente.

## Integrações
- Criar uma chave de leitura de eventos em Definições. Guardar o token mostrado uma vez. GET /api/integration/events com Authorization: Bearer TOKEN. Paginar com next_after e next_after_id. Não disponibiliza dados pessoais, conteúdo de encomendas ou permissões de escrita.
- Webhooks opcionais. O operador configura CAIS_WEBHOOK_ALLOWED_HOSTS como lista de domínios públicos e confiáveis. Só HTTPS, sem redirecionamentos, sem credenciais na URL; DNS público verificado antes de cada envio. A empresa autoriza o destino nas Definições. Apenas id, order_id, kind, at. Segredo HMAC SHA-256 mostrado na configuração; validar X-Cais-Signature sobre bytes do corpo. Deduplicar Idempotency-Key. O cursor é persistente e falhas são novamente tentadas enquanto o servidor correr. Não foi configurado qualquer destino externo neste PR.
- GET /api/ready verifica conectividade MongoDB; não substitui monitorização externa com alertas e métricas.

## Pendências explícitas
Cobrança real de subscrições, integração contabilística específica, modo offline completo com sincronização, cópia/restauro de documentos binários, inventário externo e monitorização de disponibilidade contínua requerem infraestrutura/fornecedor e validação adicional. Não se anuncia suporte fiscal, backups integrais ou previsão estatística calibrada.

## Verificação
Executar testes unitários de advanced, commercial e operational. A integração completa precisa de ambiente com MongoDB e Clerk, configuração de webhook e testes de navegador. Validar o isolamento por estabelecimento, tokens expirados/revogados, quotas e recorrências simultâneas antes de publicar.
