# Cais · Piloto de stock partilhado

Disponível apenas na demonstração isolada. Não introduzir dados reais.

- Em **Produtos → Stock partilhado**, selecionar um estabelecimento. A gestão
  pode registar uma entrada ou uma saída de stock não reservado.
- Na ficha de uma encomenda com estabelecimento e artigo ligado a um produto,
  reservar ou libertar quantidades. O stock disponível é o físico menos o
  reservado. A mesma unidade não pode ser atribuída a duas linhas.
- No cancelamento com o estado **Cancelada**, as reservas dessa encomenda são
  libertadas. Antes de concluir, mudar de estabelecimento, eliminar a encomenda
  ou substituir uma linha reservada, é preciso libertar a reserva correspondente.
  Uma reserva não conta como receção, venda ou entrega.
- Cópias novas têm exemplos no «Armazém principal». Uma cópia antiga mantém
  intactos os seus dados: pode criar um estabelecimento em Definições e
  associá-lo às encomendas, sem repor os exemplos. Quantidades com até três
  casas decimais. Movimentos recentes disponíveis no ecrã; histórico integral
  do piloto incluído na exportação de dados.

## Integridade e limites

A unidade de concorrência é o documento empresa/produto/estabelecimento,
com índice único e comparação de versão antes de confirmar. Uma segunda
reserva tem de voltar a ler e respeitar o saldo atualizado. Identificadores
de pedido permitem confirmar um movimento repetido sem o aplicar duas vezes.
As reservas, o saldo e o histórico são atualizados juntos no mesmo documento.
A cópia do navegador tem um limite global e este piloto não é um ERP.

O teste de corrida usa um repositório simulado que força duas leituras do
mesmo saldo, e a demonstração testa o fluxo HTTP completo. **Não foi testado
MongoDB de produção.** A demo guarda uma cópia por navegador; navegadores
diferentes não representam colegas da mesma empresa. As rotas não são
montadas em produção até validar autenticação, MongoDB com transações entre
encomendas e stock, auditoria persistente e ficheiros/restauro em staging.
Não estão incluídos stock em trânsito/danificado, ordens de transferência,
integração externa ou baixa automática por entrega.
