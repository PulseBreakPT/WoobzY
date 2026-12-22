# Cais · 20 módulos e critérios de aceitação

Inventário do Cais comercial, não do WoobzY privado. Verificado no código da base
`7bfa37db2806bcc9354254c06f6a8395d8593834` e nas alterações desta entrega.
«Disponível» não significa ativado ou validado em produção. A demonstração usa
dados fictícios e não está pronta para guardar dados reais.

| # · Módulo | Disponível no código ou na demonstração | Falta implementar ou validar |
|---|---|---|
| 1 · Dashboard | Atrasos, bloqueios, atividade, agenda, equipa e valores. **Novo:** «Por receber em aberto» abre a lista exata que origina o saldo. | Indicador separado de cancelamentos; cobertura das recomendações para além do conjunto analisado. |
| 2 · Encomendas | Criação, edição, referência, cópias, estados, responsáveis, pesquisa e lote. **Novo:** cancelamento com motivo no histórico e filtro de arquivo. | Etiquetas próprias; tratamento integrado de cancelamentos com mercadoria ou pagamentos pendentes. |
| 3 · Ficha | Cliente, artigos, fornecedores, prazos, pagamentos, observações, histórico, risco e próxima ação; anexos quando configurados. | Descontos, IVA e tarefas ligadas; testar anexos num ambiente autorizado. |
| 4 · Clientes | Contactos, moradas, encomendas e consentimentos. **Novo:** abrir encomendas com saldo pela ficha do cliente; consultar as últimas tentativas de contacto no diretório. | Segmentação, preferências por canal, documentos e deduplicação de clientes. |
| 5 · Fornecedores | Contactos, encomendas, média, mediana e pontualidade com amostra. | Ordem de compra externa por fornecedor; histórico de danos e ocorrências. |
| 6 · Artigos | EAN/SKU, quantidades, parciais, devolução e substituição. | Categorias, danos por lote e ligação integral entre linha original e substituição. |
| 7 · Finanças | Orçamentos pesquisáveis por estado, com validade opcional separada do prazo de entrega, pagamentos/reembolsos manuais, sinal identificado e preenchimento do saldo para confirmação. **Novo:** fila por saldo em aberto, filtro por cliente, CSV da seleção e CSV de movimentos de uma encomenda. | Vencimento financeiro, reconciliação entre encomendas e faturação certificada. Não há transações externas. |
| 8 · Logística | Prazo e posição interna por linha, controlo e preparação, fila de receções; stock em demonstração. | Danos e catálogo partilhado de posições de armazenagem; validar concorrência e reconciliação de stock em staging. |
| 9 · Entregas | Modalidades, entregas parciais e janelas horárias de entrega ou levantamento na ficha e na agenda. | Capacidade, tentativas estruturadas, assinatura e comprovativo ligado à entrega. |
| 10 · Tarefas | Responsáveis da encomenda, alertas, encomendas recorrentes e atalho para encomendas abertas por pessoa ou equipa. | Entidade de tarefa, subtarefas, dependências e recorrência própria. |
| 11 · Comunicações | Alertas internos. **Novo:** modelos manuais de seguimento, previsão, atraso e confirmação, para rever/copiar. Tentativa sem resposta fica no histórico com o canal indicado. | Histórico estruturado por resultado e pesquisa, preferências de canal e envio externo autorizado. Copiar não envia nem regista contacto. |
| 12 · Calendário | Agenda de expedição/levantamento com sete dias, dia selecionável e fila de receções por artigo. | Vista mensal e agenda única com receções, tarefas e vencimentos. |
| 13 · Documentos | Anexos por encomenda, PDF operacional, CSV filtrável e importação XLSX/CSV. | Exportação Excel, modelos de documentos e guias/faturas validadas fiscalmente. |
| 14 · Ocorrências | Bloqueios, devoluções e substituições com histórico. | Entidade para danos, perdas, reclamações, causas e escalamento. |
| 15 · Inteligência | Pontuação explicável, próxima ação, risco, mediana histórica, anomalias, encomendas semelhantes e resumo interno gerado a partir da ficha. | Assistente, linguagem natural e validação de previsões. Regras não equivalem a modelos de IA validados. |
| 16 · Automatizações | Alertas, recorrências e webhooks em ambiente apropriado. | Regras gerais configuráveis e automatização de transições/tarefas com controlo de reexecução. |
| 17 · Relatórios | Carga semanal, estados, saldos, fornecedores e CSV configurável. | Comparação entre períodos, tempo de conclusão, cancelamentos, reclamações e acesso à população de cada indicador. |
| 18 · Portal | Ligação revogável/caducável para consultar estado, prazo e artigos. | Documentos, pagamentos, assistência e confirmação pelo cliente; confirmação atual refere-se à disponibilidade pelo fornecedor. |
| 19 · Administração | Clerk configurável, permissões e escopo no servidor, auditoria, consentimento, exportação lógica e verificação local da estrutura da cópia. | Validar sessões e 2FA, anexos privados, isolamento em staging, restauro integral e obrigações RGPD. Exportação não prova recuperação. |
| 20 · SaaS | Âmbito de empresa, lojas, marca, estados, campos, planos manuais, importação, API e webhooks. | Gestão real de subscrições/renovações, cobrança, ensaios multiloja/multiempresa e ativação autorizada de integrações. |

## Ordem e critérios

- **P0:** testar o fecho e o cancelamento com histórico e reservas em staging; quantidades e
  pagamentos sujeitos a validação do servidor; isolamento de duas empresas,
  teste de concorrência e restauro antes de alojar dados reais.
- **P1:** tarefas e ocorrências como registos próprios, relacionados com
  encomendas; calendário sem duplicação com o painel existente.
- **P2–P4:** portal, comunicações, automatizações, previsões e
  comercialização dependem de validação de permissões e dados; serviços externos,
  custos e faturação não são ativados por este trabalho.

Referências: [arquitetura](ARQUITETURA-OPERACIONAL.md), [comercial](COMMERCIAL.md),
[automatizações e operações](ADVANCED.md) e [stock](STOCK-PARTILHADO.md).
