# Cais · cobertura funcional e critérios de produção

Este documento distingue **implementado**, **parcial** e **pendente**. As
descrições de capacidades não substituem validação autenticada num ambiente
com Clerk e MongoDB próprios. A demonstração no Render usa dados fictícios,
não permite validar dependências reais e não serve para guardar dados de clientes.

| # | Área | O que existe e o que falta |
|---|---|---|
| 1 | Encomendas | Estados operacionais configuráveis e vista separada de logística, finanças, risco e bloqueio. Matriz de transições, cancelamento e fecho financeiro ainda não partilham uma máquina de estados completa. |
| 2 | Artigos | Receções e entregas controladas por linha, com saldos por artigo e confirmação obrigatória das quantidades antes de concluir. Unidades, devoluções e substituições não constituem um catálogo de conversões completo. |
| 3 | Operações | Risco, pendências, bloqueios, inatividade, dependências, sinal de duplicados e recomendações. Escalamento existente requer servidor ativo e validação em produção. |
| 4 | Prioridade | Cálculo explicável de 0–100; pesos por empresa, configuráveis em Definições e pela API. A prioridade manual e a ordenação habitual não são substituídas. |
| 5 | Próxima ação | Calculada no servidor e associada à encomenda, com causa, consequência e dependências. Não envia mensagens nem faz transições por conta própria. |
| 6 | Clientes | Catálogo, contactos e encomendas associadas. Histórico comercial e de contactos ainda não cobre todos os canais, reclamações e preferências. |
| 7 | Fornecedores | Média, mediana, pontualidade, dimensão da amostra e cobertura dos prazos por linha totalmente recebida; amostras limitadas às encomendas visíveis. Indicadores de danos, comunicações e receções parciais históricas ainda não são completos. |
| 8 | Previsão | Mediana e alertas de histórico disponíveis; não são probabilidades calibradas. Não inferir ruturas ou prever operacionalmente sem dados de stock e qualidade suficientes. |
| 9 | Finanças | Pagamentos/reembolsos manuais e idempotentes, saldos em cêntimos. Motor de impostos, margens, aprovações, reconciliação externa e faturação fiscal por integrar. |
| 10 | Stock | Reservas por encomenda existentes. [Piloto de stock partilhado](STOCK-PARTILHADO.md) com reserva atómica e libertação no cancelamento em demonstração; sem operação real ou integração externa. |
| 11 | Entregas | Agenda, modalidades e quantidades parciais. Capacidade, motor de reagendamentos, tentativas, delegação e prova de entrega por validar/estender. |
| 12 | Orçamentos | Criação, edição, cancelamento, PDF e conversão idempotente. Conversões parciais e aprovações de desconto não foram verificadas. |
| 13 | SAV | Devoluções e substituições registadas sem apagar o original. Fluxo integral de troca/reparação e compensações de cancelamento por completar. |
| 14 | Automações | Alertas, recorrências e webhooks condicionados ao ambiente. A demonstração não executa tarefas de produção; é preciso validar concorrência e retomada. |
| 15 | Notificações | Alertas internos e preferências. Agrupamento multicanal, horários silenciosos e níveis de gravidade ainda não demonstrados. |
| 16 | Equipas | Atribuição, visibilidade e estimativa de carga. Substituições, aprovações e passagem de turno ainda parciais. |
| 17 | Permissões | Validação no servidor por função e abrangência da encomenda. Sem atestado de segurança; matriz granular e testes cruzados necessários. |
| 18 | Empresas | Escopo por empresa e suporte a estabelecimentos. Validar isolamento de anexos/cache/exportações com duas empresas reais de teste e transferências entre lojas. |
| 19 | Pesquisa | Pesquisa textual e filtros; telefone e NIF reconhecem separadores usuais na lista, pesquisa global e exportação filtrada. Sinal aproximado de possíveis duplicados; sem pesquisa de linguagem natural verificada. |
| 20 | Auditoria | Histórico legível mais origem, motivo quando fornecido e antes/depois de alterações operacionais selecionadas. O histórico e a atualização são gravações separadas; ainda não há trilho atómico completo. |
| 21 | Prevenção | Idempotência em operações selecionadas, revisão, limites de quantidades e concorrência otimista. Não implica sincronização offline de operações críticas. |
| 22 | Segurança e privacidade | Autenticação Clerk disponível para configuração e funções no servidor. 2FA, política de retenção e restauro integral precisam de configuração e validação próprias; sem alegação de conformidade. |
| 23 | Documentos | PDFs operacionais e anexos condicionados ao alojamento; preservação/versionamento legal e faturação por integrar. |
| 24 | Indicadores | Painel, agenda, saldos e relatórios operacionais. Nem todos os indicadores têm abertura da população de origem, séries ou margens. |
| 25 | Experiência | Fluxo responsivo, modos claro/escuro e menus do produto. Usabilidade e acessibilidade devem ser verificadas em dispositivos reais. |
| 26 | Desempenho | Paginação e índices; triagem do painel avalia até 100 candidatos por cada um de três grupos, sem prometer triagem exaustiva. Sem teste de carga com 100 mil encomendas. |
| 27 | Offline | Rascunhos protegidos localmente. Não existe confirmação offline de pagamentos, reservas ou outras alterações transacionais. |
| 28 | Integrações | API, webhooks e importações em escopos definidos. Sem integrações de pagamento, faturação ou transporte reais ativadas por esta alteração. |
| 29 | SaaS | Onboarding, limites, planos manuais, suporte e administração com acesso condicionado. Subscrições, cobrança, renovações e provisionamento completos pendentes. |
| 30 | IA | Regras explicáveis e estimativas simples; sem IA documental/voz, assistente operacional e avaliação de modelos implantada. |

## Contrato de decisão

Os pesos `overdue, near_due, blocked, supplier_risk, inactivity,
commercial_commitment, missing_items, manual_priority` aceitam inteiros de
0 a 100 em `PATCH /api/workspace` sob `operational_rules.priority_weights`.
Pesos omitidos usam os valores iniciais; o objeto vazio repõe os padrões.
A omissão do objeto preserva a configuração. O máximo de normalização usa
apenas o maior dos dois pesos de prazo (atraso e proximidade são exclusivos).
A pontuação é uma heurística operacional, não uma probabilidade.

O histórico de atraso do fornecedor só influencia a ficha com pelo menos
cinco linhas com prazo e receção completa e taxa de atraso de pelo menos 40%.
O painel mantém a explicação dos casos que encontrou, sem extrapolar a amostra.
O sinal de compromisso comercial vem de uma marca explícita, não de inferências
sobre o cliente. As cinco dimensões da resposta não se substituem.

## Antes de permitir dados reais

Validar autenticação e isolamento cruzado em staging, fluxos concorrentes em
MongoDB, restauro (incluindo binários), testes de carga e monitorização. Ligar
cada fornecedor externo apenas com conta, regras e destino aprovados. Nunca
testar integrações com transações de clientes reais.

### Ficha orientada à próxima ação

A atenção principal depende de dados observados, não apenas da pontuação.
Bloqueios reais e quantidades incoerentes vêm antes de ações de rotina.
Se a entrega estiver registada, um saldo pendente vem antes da atribuição
de responsável e do fecho. Atrasos de fornecedor e do prazo ao cliente
têm tratamentos distintos. Entrega parcial só é sugerida quando existe
pelo menos uma linha com unidades fisicamente recebidas e por entregar.
Encomendas fechadas mostram contexto e histórico sem ação operacional.
A API devolve a ação, a evidência legível e a ordem recomendada das
secções; o frontend mantém o mesmo percurso visual e por teclado.

### Verificação da cópia lógica

Em **Definições → Dados**, «Verificar cópia lógica» analisa um JSON v1 no navegador sem envio ou importação. Verifica coleções, IDs repetidos, limites declarados e referências de histórico, documentos, catálogos e conversões de orçamentos ausentes do ficheiro. Não garante a autenticidade da cópia, não recupera anexos ou credenciais e não substitui um teste de restauro.

A edição dos diretórios de clientes e fornecedores compara a versão aberta com a versão guardada. Em conflito, preserva a versão mais recente e não reaplica o formulário automaticamente.

A deteção de encomendas semelhantes continua ativa na criação e nas alterações de título, referência ou cliente. Alterações apenas de prazo, janela horária ou outras informações operacionais não exigem confirmação de duplicado.

O verificador local das cópias sinaliza quantidades, prazos, janelas horárias e movimentos financeiros estruturalmente incompatíveis. Não reconcilia saldos históricos nem valida restauro.


### Gestão de pessoas e cargos

Os cargos de sistema (Administrador, Gestor, Colaborador) são protegidos. Os administradores podem criar, editar e eliminar cargos personalizados, escolher as permissões e atribuí-los a pessoas. Cargos personalizados mantêm o âmbito de estabelecimentos e propriedade das encomendas de um colaborador; administração da empresa, atribuição em massa e automatizações permanecem reservadas aos cargos de sistema. As permissões são resolvidas no servidor em cada pedido; um cargo removido ou inválido não concede acesso. A interface esconde páginas não permitidas. O nome de um cargo não concede privilégios.

A alteração de cargos usa uma revisão da configuração; as alterações de pessoas usam a revisão da associação. O administrador fundador permanece protegido. A remoção retira o acesso à empresa, não apaga a conta de autenticação nem o histórico. Exige reatribuir encomendas abertas e parar rotinas em curso; o histórico permanece ligado ao responsável original. Cargos em utilização e convites pendentes bloqueiam a eliminação. Alterações são registadas na auditoria. As pessoas da demonstração são fictícias; numa empresa real, o administrador cria convites que exigem autenticação com o email verificado, sem envio automático de mensagens.

Validação autenticada com duas empresas, aceitação de convites concorrentes, revogação de sessões, recuperação após falhas entre documentos, proteção de dados e ensaios de carga são pré-requisitos para lançamento com clientes reais. Não confundir a demonstração com uma instalação de produção pronta.

### Gestão interna por predefinição

O acesso externo de cliente e fornecedor permanece desativado quando não existe configuração explícita. A criação e utilização de ligações externas exigem que o módulo esteja explicitamente ativo; as ligações antigas sem esta autorização deixam de funcionar. Nenhuma ligação externa é criada automaticamente. A demonstração continua isolada, sem acesso a dados reais.
