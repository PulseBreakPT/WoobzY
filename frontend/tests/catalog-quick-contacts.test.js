import test from 'node:test';
import assert from 'node:assert/strict';
import catalog,{contactDirectory,matchingNamedContacts} from '../src/app/pages/catalog.js';

const row={id:'a',name:'Empresa <Faro>',phone:'911222333',first_name:'Rui',contacts:[
  {name:'Receção',phone:'+351 933 000 111'},{name:'Compras',email:'compras@example.com'}]};
const appFor=can=>({can:key=>can.includes(key),ui:{page:'clientes'},session:{tenant:{}},
  catalog:{clientes:{q:'',offset:0,items:[row,{id:'b',name:'Sem contactos'}],total:2}},pop(title,body){this.dialog=body;}});

test('diretório oferece atalho apenas onde há contactos adicionais autorizados',()=>{
  const read=appFor(['catalog:read']);
  assert.match(catalog.clientes.view(read),/aria-label="Contactos de Empresa &lt;Faro&gt;"/);
  assert.doesNotMatch(catalog.clientes.view(read),/aria-label="Contactos de Sem contactos"/);
  assert.doesNotMatch(catalog.clientes.view(appFor([])),/data-act="catalog-directory-contacts"/);
  catalog.shared.actions['catalog-directory-contacts'](read,{dataset:{value:'clientes',id:'a'}});
  assert.match(read.dialog,/Contacto principal/);
  assert.match(read.dialog,/href="tel:\+351933000111"/);
  assert.match(read.dialog,/href="mailto:compras@example.com"/);
  assert.doesNotMatch(read.dialog,/<input|type="submit"/);
});

test('valores inválidos são texto seguro e não criam falsos atalhos',()=>{
  const view=contactDirectory({...row,contacts:[{name:'<notas>',phone:'ext 4'},{name:'Não listado'}]},'fornecedores');
  assert.match(view,/Contacto geral|href="tel:911222333"/);
  assert.match(view,/&lt;notas&gt;/);
  assert.doesNotMatch(view,/tel:ext|Não listado/);
});

test('destaca o contacto encontrado por telefone, nome ou email sem duplicar linhas',()=>{
  assert.equal(matchingNamedContacts(row,'933000111')[0].name,'Receção');
  assert.equal(matchingNamedContacts(row,'Rececao')[0].name,'Receção');
  assert.equal(matchingNamedContacts(row,'compras@example.com')[0].name,'Compras');
  assert.deepEqual(matchingNamedContacts(row,'rececao compras'),[]);
  assert.deepEqual(matchingNamedContacts(row,'PT 933000111'),[]);
  const app=appFor(['catalog:read']);
  app.catalog.clientes.q='933000111';
  assert.match(catalog.clientes.view(app),/1 contacto encontrado/);
  catalog.shared.actions['catalog-directory-contacts'](app,{dataset:{value:'clientes',id:'a'}});
  assert.match(app.dialog,/Contactos encontrados na pesquisa[\s\S]*Receção[\s\S]*Outros contactos adicionais[\s\S]*Compras/);
  assert.equal((app.dialog.match(/>Receção</g)||[]).length,1);
});
