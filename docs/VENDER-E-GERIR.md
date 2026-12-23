# Vender, cuidar e gerir

O Cais trata de encomendas e pedidos de clientes. As funcionalidades acrescentadas em dezembro de 2026: o que fazem, onde estão e as regras que seguem.

## Onde está cada uma

| Área | Funcionalidade | Sítio |
| --- | --- | --- |
| Vender | Balcão rápido, leitura contínua pela câmara, artigos relacionados | `#balcao` |
| Vender | Preços por quantidade e promoções com datas | Ficha do produto |
| Vender | Orçamento aceite online | Orçamento → Mais → O que o cliente vê |
| Clientes | Área do cliente (encomendas, repetir, documentos) | Ficha do cliente → Área do cliente |
| Clientes | Reclamações e garantias, avaliações, clientes a arrefecer, pontos | `#posvenda` |
| Comprar | O que falta nas encomendas em aberto, compras em curso, reclamações e fornecedores | `#compras` |
| Produtos | Etiquetas de preço com código de barras | `#produtos/etiquetas` |
| Entregas | Rota otimizada, «A caminho», modo sem rede | `#entregas/minhas` |
| Dinheiro | Contas correntes, referências MB Way e Multibanco, faturação | `#contas` |
| Gestão | Perguntar ao Cais, comparar períodos, automatizações | `#analise` |

## Regras

- **Preço:** o cliente paga o mais baixo entre o PVP, o escalão da quantidade e a promoção em vigor. O servidor volta a calcular e recusa um total diferente do que a pessoa viu.
- **Balcão:** cria a encomenda, recebe, dá saída de stock e conclui num passo. Se faltar stock avisa, e a pessoa decide se vende na mesma.
- **Câmara:** cada código conta uma vez até sair da imagem. Usa o leitor do navegador quando existe e o do Cais nos restantes.
- **Aceitar um orçamento:** guarda o nome de quem aceitou e a hora. A ligação é pessoal, expira e pode ser anulada.
- **Encomendar para clientes:** mostra só o que falta nas encomendas em aberto. O stock mínimo assinala o artigo em Stock, mas não gera compras.
- **Sem rede:** as paragens do dia e as entregas concluídas ficam no telemóvel e seguem quando houver ligação, uma só vez. O que o servidor recusar fica à vista para decidir. Com início de sessão real, a aplicação tem de estar já aberta quando a rede falha.
- **Perguntar ao Cais:** interpreta a pergunta com regras próprias, sobre os dados da empresa. Não envia nada para fora.

## Ligações externas (opcionais)

Sem elas tudo funciona à mão: a referência escreve-se, o número da fatura regista-se e as paragens ordenam-se por código postal.
Cada ligação pertence a uma só empresa, a indicada em `*_TENANT_ID`.

| Serviço | Variáveis do servidor |
| --- | --- |
| Pagamentos (ifthenpay) | `IFTHENPAY_TENANT_ID`, `IFTHENPAY_MB_KEY`, `IFTHENPAY_MBWAY_KEY`, `IFTHENPAY_CALLBACK_KEY` (16 caracteres ou mais) |
| Faturação (InvoiceXpress) | `INVOICEXPRESS_TENANT_ID`, `INVOICEXPRESS_ACCOUNT`, `INVOICEXPRESS_API_KEY` |
| Rota no mapa (Google Routes) | `GOOGLE_ROUTES_KEY` |
| Endereço público das ligações | `CAIS_PUBLIC_URL` |

Endereço de confirmação a indicar à ifthenpay:

```
https://<endereço>/api/public/payments/ifthenpay?key=[ANTI_PHISHING_KEY]&orderId=[ORDER_ID]&amount=[AMOUNT]
```

O Cais prepara a fatura como rascunho no programa certificado. Quem a emite é a pessoa, nesse programa.
As ligações foram escritas a partir da documentação dos serviços e ainda não foram experimentadas com contas reais. Teste cada uma com um valor pequeno antes de a usar.
