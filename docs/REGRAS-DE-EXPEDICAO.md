# Regras de preparação e receção no Cais

A gestão de uma encomenda separa estado, entrega, pagamento, devoluções e
bloqueios, como descreve a [documentação de estados da Shopify](https://help.shopify.com/en/manual/fulfillment/managing-orders/order-status).
O Cais já apresenta as suas cinco dimensões de acompanhamento: não foi criado
um segundo conjunto de estados nem foi copiado o processamento de pagamentos.

A [entrega parcial por linha do Business Central](https://learn.microsoft.com/en-gb/dynamics365/business-central/sales-how-send-partial-shipments)
distingue o que foi expedido do remanescente. Na lista de preparação do Cais,
uma linha parcialmente recebida pode ter unidades disponíveis **e** em falta.
O remanescente mantém o fornecedor e a data de receção registada. A fila destaca
primeiro receções vencidas, depois as previstas após o compromisso do cliente.
O painel identifica encomendas bloqueadas sem mudar as permissões nem decisões
de quem as acompanha.

A [documentação de compromissos de entrega do Business Central](https://learn.microsoft.com/en-gb/dynamics365/business-central/sales-how-to-calculate-order-promising-dates)
distingue datas calculadas e disponibilidade. No Cais, a lista mostra só as
datas registadas, não inventa uma data para o cliente e não promete entregar
quando falta material. A média e a mediana de receção usam datas locais no
fuso da empresa e excluem receções parciais e datas inválidas.

A lista é de consulta e preparação. Não lança movimentos, não cria
faturação, não liga fornecedores externos nem ativa stock real. Disponibilidade
prometida a partir de stock global, compras e transporte exige um ambiente
de validação próprio; ver [cobertura operacional](ARQUITETURA-OPERACIONAL.md).
