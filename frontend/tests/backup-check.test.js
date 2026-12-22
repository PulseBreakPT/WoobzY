import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectBackupText,inspectBackup,backupReport} from '../src/app/pages/backup-check.js';

const sample=()=>({format:'cais-logical-backup-v1',created_at:'2026-12-21T22:00:00Z',company:'Privada',truncated:[],
  collections:{orders:[{id:'one',title:'Dado reservado'}],quotes:[],customers:[],suppliers:[],products:[],
    order_events:[{id:'e',order_id:'one'}],teams:[],recurrences:[],documents:[],order_templates:[],security_events:[]}});

test('validates a complete v1 schema, optional inventory and BOM without displaying data',()=>{
  const data=sample();data.collections.inventory=[{key:'one'}];
  const result=inspectBackupText('\ufeff'+JSON.stringify(data));
  assert.equal(result.readable,true);
  assert.deepEqual(result.warnings,[]);
  assert.deepEqual(result.counts.find(([name])=>name==='Stock de demonstração'),['Stock de demonstração',1]);
  const html=backupReport(result);
  assert.match(html,/Estrutura legível/);
  assert.doesNotMatch(html,/Dado reservado|Privada/);
});

test('rejects invalid JSON, foreign files, missing collections and duplicate IDs',()=>{
  assert.equal(inspectBackupText('{').readable,false);
  assert.equal(inspectBackup({format:'other'}).readable,false);
  const data=sample();delete data.collections.customers;data.collections.orders.push({id:'one'});
  const result=inspectBackup(data);
  assert.equal(result.readable,false);
  assert.deepEqual(result.invalid,['Encomendas (identificadores repetidos)','Clientes']);
});

test('reports truncated exports and detached references without claiming recovery',()=>{
  const data=sample();data.truncated=['orders'];data.collections.documents=[{id:'file',order_id:'other'}];
  const result=inspectBackup(data);
  assert.equal(result.readable,true);
  assert.equal(result.warnings.length,2);
  assert.match(backupReport(result),/não testa o restauro/);
});


test('identifica quantidades incompatíveis sem divulgar nomes, IDs ou dados da cópia',()=>{
  const data=sample();
  const valid={qty:10,received_qty:7,delivered_qty:4,reserved_qty:3,returned_qty:2};
  data.collections.orders[0].items=[valid,{...valid,received_qty:11},{...valid,delivered_qty:8},
    {...valid,reserved_qty:4},{...valid,returned_qty:5},{...valid,qty:'10'},{...valid,reserved_qty:null}];
  data.collections.orders.push({id:'privada-2',items:[{...valid,returned_qty:-1}]});
  const result=inspectBackup(data);
  assert.equal(result.readable,true);
  assert.match(result.warnings[0],/7 linhas em 2 encomendas/);
  assert.doesNotMatch(backupReport(result),/privada-2|Dado reservado/);
});

test('aceita quantidades fracionárias válidas e linhas antigas sem campos de progresso',()=>{
  const data=sample();
  data.collections.orders[0].items=[{qty:10},{qty:2.5,received_qty:2,delivered_qty:1.75,reserved_qty:0.25,returned_qty:0}];
  data.collections.orders.push({id:'legacy',delivery_completed:true,items:[{qty:2}]});
  assert.deepEqual(inspectBackup(data).warnings,[]);
});

test('detects malformed new scheduling fields and impossible calendar dates without rejecting legacy missing dates',()=>{
  const data=sample();
  data.collections.orders[0].due_date='2026-12-22';
  data.collections.orders[0].delivery_from='14:00';
  data.collections.orders[0].delivery_to='11:00';
  data.collections.orders.push({id:'sem-data'});
  data.collections.orders.push({id:'janela-valida',due_date:'2026-12-22',delivery_from:'08:30',delivery_to:'09:45'});
  data.collections.quotes.push({id:'vencimento',valid_until:'2026-02-30'});
  data.collections.quotes.push({id:'expirado-legitimo',valid_until:'2000-02-29'});
  const result=inspectBackup(data);
  assert.equal(result.readable,true);
  assert.equal(result.warnings.length,1);
  assert.match(result.warnings[0],/Datas ou horários incompatíveis em 1 encomenda e 1 orçamento/);
});

test('flags duplicate movements and invalid cents, without assuming all historical money has an entry',()=>{
  const data=sample();
  const payment={id:'mov-1',kind:'payment',amount_cents:1};
  data.collections.orders[0].payment_movements=[payment,{...payment,kind:'refund'}];
  data.collections.orders.push({id:'paid-legacy',paid_cents:1500});
  data.collections.orders.push({id:'fractional',payment_movements:[{...payment,amount_cents:0.5}]});
  data.collections.orders.push({id:'refund-valid',paid_cents:1000,payment_movements:[{...payment,kind:'refund'}]});
  const result=inspectBackup(data);
  assert.equal(result.readable,true);
  assert.equal(result.warnings.length,1);
  assert.match(result.warnings[0],/Saldos ou movimentos inválidos em 2 encomendas/);
  assert.doesNotMatch(backupReport(result),/mov-1|paid-legacy|fractional/);
});

test('distinguishes references missing from the copy from optional or present links and keeps IDs private',()=>{
  const data=sample(), c=data.collections;
  c.orders[0].customer_id='cliente-ausente';
  c.orders[0].supplier_id='fornecedor-válido';
  c.orders[0].items=[{qty:1,product_id:'produto-ausente'},{qty:2,product_id:'produto-válido',supplier_id:null}];
  c.products.push({id:'produto-válido',supplier_id:'fornecedor-ausente'});
  c.suppliers.push({id:'fornecedor-válido'});
  c.quotes.push({id:'datado',order_id:'encomenda-ausente',customer_id:null});
  c.quotes.push({id:'convertido',order_id:'one',items:[{qty:1,product_id:'produto-ausente'}]});
  const result=inspectBackup(data);
  assert.equal(result.readable,true);
  assert.equal(result.warnings.length,1);
  assert.match(result.warnings[0],/1 cliente; 1 fornecedor; 2 produtos; 1 encomenda convertida/);
  assert.doesNotMatch(backupReport(result),/cliente-ausente|produto-ausente|Dado reservado/);
});

test('warns when explicit article lists cannot be read, without exposing their contents',()=>{
  const data=sample(), c=data.collections;
  c.orders.push({id:'sem-lista-legado'},{id:'vazia',items:[]},
    {id:'corrompida',items:'dados-reservados'},{id:'lista-nula',items:null});
  c.quotes.push({id:'quote-legado'},{id:'quote-invalido',items:[{qty:2},false,null]});
  const result=inspectBackup(data);
  assert.equal(result.readable,true);
  assert.equal(result.warnings.length,1);
  assert.match(result.warnings[0],/Listas de artigos incompatíveis em 2 encomendas e 1 orçamento/);
  assert.doesNotMatch(backupReport(result),/corrompida|dados-reservados|lista-nula|quote-invalido/);
});

test('checks reciprocal quote conversion references without disclosing records or treating legacy absent fields as mismatches',()=>{
  const data=sample(), c=data.collections;
  c.orders.push({id:'sem-orcamento',quote_id:'nao-exportado'},
    {id:'ligacao-correta',quote_id:'quote-ok'},
    {id:'ligacao-errada',quote_id:'quote-outra'},
    {id:'legacy'});
  c.quotes.push({id:'quote-ok',order_id:'ligacao-correta',state:'converted'},
    {id:'quote-outra',order_id:'legacy',state:'converted'});
  const result=inspectBackup(data);
  assert.equal(result.readable,true);
  assert.equal(result.warnings.length,2);
  assert.match(result.warnings[0],/1 orçamento de origem/);
  assert.match(result.warnings[1],/1 referência de conversão não coincide/);
  assert.doesNotMatch(backupReport(result),/quote-outra|nao-exportado|ligacao-errada/);
  c.orders=c.orders.filter(o=>!['sem-orcamento','ligacao-errada'].includes(o.id));
  assert.deepEqual(inspectBackup(data).warnings,[]);
});
