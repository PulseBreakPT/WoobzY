import {test} from 'node:test';
import assert from 'node:assert/strict';
import {TABLES, duplicateOf, entriesView, entryIssue, entryPayload, isCompany, isEntry, newEntry, parseEntries, validNif} from '../src/app/pages/catalog-table.js';

const EAN='5601234567892', view=page=>entriesView({page,existing:[],suppliers:[],supplier:'',rows:[newEntry()],duplicates:[]});

test('as quatro criações usam a mesma tabela, com as suas colunas',()=>{
  assert.deepEqual(TABLES.produtos.columns.map(c=>c.label),['EAN','Designação','Referência','Unidade','PVP']);
  for (const page of ['produtos','servicos','clientes','fornecedores']) {
    const text=view(page);
    for (const column of TABLES[page].columns) assert.match(text,new RegExp(`>${column.label}</th>`));
    assert.match(text,/data-testid="entries-count">0/);
  }
  assert.equal(TABLES.servicos.columns[0].label,'EAN');
});
test('NIF válido e empresa reconhecida pelo nome ou pelo NIF',()=>{
  assert.equal(validNif('PT 123 456 789'),true);
  assert.equal(validNif('123456780'),false);
  assert.equal(isCompany({name:'Obras Silva, Lda.'}),true);
  assert.equal(isCompany({name:'Banco X, S.A.'}),true);
  assert.equal(isCompany({name:'Maria de Sá'}),false);
  assert.equal(isCompany({name:'Café Central',tax_id:'500000000'}),true);
  assert.equal(isCompany({name:'Café Central',tax_id:'500000000',company:'no'}),false);
});
test('só o nome é obrigatório; a unidade herdada não conta como preenchimento',()=>{
  assert.equal(isEntry('produtos',newEntry({unit:'cx'})),false);
  assert.equal(entryIssue('clientes',{name:'Ana'}),null);
  assert.equal(entryIssue('clientes',{phone:'912345678'}).field,'name');
  assert.equal(entryIssue('clientes',{name:'Ana',email:'ana@'}).field,'email');
  assert.equal(entryIssue('produtos',{name:'Caixa',ean13:'560'}).field,'ean13');
  assert.equal(entryIssue('produtos',{name:'Caixa',price:'1.234'}).field,'price');
});
test('repetidos reconhecem-se apesar da escrita, na lista e nas linhas acima',()=>{
  const row={name:'A. Sousa',tax_id:'PT123456789'}, other={name:'Outra',phone:'+351 912 345 678'};
  assert.deepEqual(duplicateOf('clientes',row,[row],[{name:'Ana Sousa',tax_id:'123 456 789'}]),{field:'NIF',name:'Ana Sousa'});
  const below={name:'Novo',phone:'912345678'};
  assert.deepEqual(duplicateOf('clientes',below,[other,below],[]),{field:'telefone',line:1});
  assert.equal(duplicateOf('servicos',{name:'Montagem'},[],[{name:'Montagem',type:'product'}]),null);
});
test('o registo enviado separa pessoa e empresa e aplica o fornecedor comum',()=>{
  const person=entryPayload('clientes',{name:'Ana  Maria Sousa'}), company=entryPayload('clientes',{name:'Silva, Lda'});
  assert.deepEqual([person.first_name,person.last_name,person.is_company],['Ana','Maria Sousa',false]);
  assert.deepEqual([company.company_name,company.is_company],['Silva, Lda',true]);
  assert.equal(entryPayload('produtos',{name:'Caixa',price:'1.5'},'s').supplier_id,'s');
  assert.equal(entryPayload('servicos',{name:'Montagem'}).type,'service');
});
test('linhas do Excel entram com ou sem cabeçalho',()=>{
  assert.deepEqual(parseEntries('produtos',`${EAN}\tCaixa\tC1\tun\t1,50`),[{ean13:EAN,name:'Caixa',sku:'C1',unit:'un',price:'1.50'}]);
  assert.deepEqual(parseEntries('produtos','Preço\tNome\n2,5\tFita'),[{price:'2.5',name:'Fita'}]);
  assert.deepEqual(parseEntries('clientes','Ana Sousa\tana@x.pt\t912345678'),[{email:'ana@x.pt',name:'Ana Sousa',phone:'912345678'}]);
  assert.deepEqual(parseEntries('clientes','Ana\nRui'),[{name:'Ana'},{name:'Rui'}]);
});
test('o mesmo EAN noutro artigo avisa, e deixa de avisar quando é de propósito',()=>{
  const row={name:'Novo',ean13:EAN}, existing=[{name:'Antigo',ean13:'4006381333931',codes:[EAN]}];
  assert.deepEqual(duplicateOf('produtos',row,[row],existing),{field:'EAN',name:'Antigo'});
  row.share_ean=true;
  assert.equal(duplicateOf('produtos',row,[row],existing),null);
  assert.equal(entryPayload('produtos',row).share_ean,true);
  row.name='Antigo';
  assert.equal(duplicateOf('produtos',row,[row],existing).field,'designação');
});
