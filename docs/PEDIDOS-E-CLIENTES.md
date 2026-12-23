# Pedidos e relação com o cliente

O Cais é usado só pela equipa da empresa. Quando é preciso uma resposta do cliente, a equipa pergunta por telefone, email ou em pessoa e regista o que ele disse.

## Pedidos
- **Caixa de pedidos** (`Pedidos`): o que chegou por telefone, email, WhatsApp ou ao balcão, com responsável e prazo de resposta. «Criar encomenda» lê o texto e propõe artigos e quantidades; a pessoa confirma sempre.
- **Lista de espera** (`Pedidos → Lista de espera`): artigos esgotados. O stock disponível é atribuído pela ordem de chegada.
- **Por medida**: na ficha do produto ou serviço, defina as perguntas e os dias para fazer. As obrigatórias têm de ser respondidas para a encomenda avançar.
- **Data sugerida**: junta stock, prazo real dos fornecedores, dias de fabrico e o máximo de encomendas por dia (`Definições → Regras`).

## Na encomenda, em «Mais»
- **Propor alteração**, **artigo substituto** e **prova**: a encomenda só muda quando se regista que o cliente aceitou. Com uma resposta em falta, não segue para entrega.
- **Fotografias**, **mensagens prontas**, **prestações** e **vale**.
- **Conferir pelo código**: nas entregas. Pode ser obrigatório (`Definições → Regras`).
- **Empresas com várias pessoas**: em cada contacto da ficha indica-se quem pode pedir, o limite e quem autoriza. Acima do limite, a encomenda espera pela autorização.

## Seguimento
- **Hoje**: contactos marcados, datas importantes, orçamentos a acabar, prestações e respostas em falta.
- **Grupos**: calculados a partir das compras. **Tabelas de preços**: desconto geral ou preços fechados. O cliente paga sempre o mais baixo a que tem direito.
- **Campanhas**: só entram clientes com a autorização «Campanhas e novidades». As mensagens são enviadas uma a uma, pelo telefone ou email da pessoa; o Cais não as envia sozinho.
- **Vales**: vendidos, oferecidos ou criados por recomendação. **Rentabilidade**: margem depois de custos, devoluções e reclamações. Sem custo registado não há margem.

## Privacidade
Na ficha do cliente: cronologia, consentimentos, exportação e «Apagar dados pessoais» (só quem gere as definições, e sem encomendas abertas). As encomendas ficam apenas com os valores.

## Resposta do Cais Carga

O Cais Carga pode atualizar a encomenda quando o camião sai e quando a entrega é feita ou falha.

1. No WoobzY: **Definições → Módulos → Gerir integrações**, criar uma chave com «Pode atualizar encomendas (Cais Carga)». Vale no máximo 90 dias.
2. No Cais Carga: **Definições → Resposta ao WoobzY**, colar o endereço e a chave.

As regras são as das Entregas: aprovação, sinal, artigos recebidos, conferência por EAN. Fica a prova (nome, assinatura e fotografia) e o que não foi entregue continua por entregar. Quando alguma regra impede, nada é alterado: o motivo fica no histórico da encomenda e quem a tem recebe um aviso. O mesmo aviso repetido conta uma vez.

Técnico: `GET` e `POST /api/integration/cargo` (`backend/cargo.py`), com `Authorization: Bearer <chave>`. Uma chave sem a opção continua a servir só para ler acontecimentos.

### Voltas

Com a mesma chave, o Cais Carga também conta que voltas tem (`POST /api/integration/cargo/runs`, `backend/cargo_runs.py`). Serve para duas coisas:

- **Data da encomenda.** Ao criar uma entrega, aparecem os dias em que um veículo com espaço já para na mesma zona (os quatro primeiros algarismos do código postal) ou ali perto (os três primeiros). Nunca se propõe um dia antes de a mercadoria estar pronta.
- **Resposta ao telefone.** A ficha da encomenda diz a que horas chega, quanto atraso leva e quantas paragens faltam. Se passarem 90 minutos sem notícias, a ficha avisa.

Nos últimos 14 dias da chave, o painel avisa quem gere as definições. **Renovar** cria outra com as mesmas permissões; a antiga serve mais uma semana, para haver tempo de a trocar no Cais Carga.
