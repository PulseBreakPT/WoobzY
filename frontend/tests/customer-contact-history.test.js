import test from 'node:test';
import assert from 'node:assert/strict';
import {customerContactHistory} from '../src/app/pages/customer-contact-history.js';

test('shows only attempt metadata, safe text and link to the order',()=>{
  const text=customerContactHistory('Cliente <nome>',{limited:true,items:[{channel:'Email',number:'ENC-1',
    order_id:'ord-1',at:'2026-12-21T14:00:00Z',user_name:'<Alex>',text:'Nota que não deve aparecer'}]});
  assert.match(text,/Cliente &lt;nome&gt;/);
  assert.match(text,/Email · Sem resposta/);
  assert.match(text,/&lt;Alex&gt;/);
  assert.match(text,/encomendas\/ord-1/);
  assert.match(text,/até 100 encomendas/);
  assert.doesNotMatch(text,/Nota que não deve aparecer/);
});
test('shows an honest empty state rather than a disabled or broken action',()=>{
  const text=customerContactHistory('Cliente',{items:[]});
  assert.match(text,/Não há contactos registados nas encomendas visíveis/);
  assert.doesNotMatch(text,/Abrir encomenda/);
});

test('shows reached and pending outcomes without surfacing an internal observation',()=>{
  const text=customerContactHistory('Cliente',{items:[{channel:'Telefone',result:'Contacto efetuado',order_id:'a'},
    {channel:'Email',result:'A aguardar resposta',order_id:'b',text:'Oculto'}]});
  assert.match(text,/Telefone · Contacto efetuado/);
  assert.match(text,/Email · A aguardar resposta/);
  assert.doesNotMatch(text,/Oculto/);
});

test('marks only earlier contacts on the same order and leaves the full list available',()=>{
  const text=customerContactHistory('Cliente',{items:[
    {channel:'Email',result:'Contacto efetuado',order_id:'a'},
    {channel:'Telefone',result:'A aguardar resposta',order_id:'b'},
    {channel:'WhatsApp',result:'Sem resposta',order_id:'a'}
  ]});
  assert.equal((text.match(/data-contact-earlier/g)||[]).length,1);
  assert.match(text,/data-contact-earlier>\s*<span><strong>WhatsApp/);
  assert.match(text,/Último por encomenda/);
  assert.doesNotMatch(customerContactHistory('Cliente',{items:[{order_id:'a'},{order_id:'b'}]}),/Último por encomenda/);
});
