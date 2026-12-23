import test from 'node:test';
import assert from 'node:assert/strict';
import {catalogContactCopy,captureOrderContact,contactDisplayRows,orderContactFields} from '../src/app/pages/order-customer-contact.js';

test('company fields are conditional and stored only on this draft',()=>{
  const draft={};
  captureOrderContact(draft,{order_contact_first_name:'  Ana  ',order_contact_last_name:'Gomes',
    order_contact_company:'yes',order_contact_company_name:'Faro Demo',order_contact_phone:'912345678'});
  assert.equal(draft.customer_contact.first_name,'Ana');
  assert.match(orderContactFields(draft.customer_contact),/Nome da empresa/);
  assert.deepEqual(contactDisplayRows(draft.customer_contact,'Faro Demo'),[['Contacto do pedido','Ana Gomes'],['Telemóvel','912345678']]);
  captureOrderContact(draft,{order_contact_company:'no'});
  assert.equal(draft.customer_contact.company_name,'');
  assert.doesNotMatch(orderContactFields(draft.customer_contact),/Nome da empresa/);
});

test('named directory contact can be copied without modifying the directory',()=>{
  const customer={name:'Oficina',is_company:true,company_name:'Oficina',phone:'111',contacts:[{name:'Contacto do armazém',phone:'222'}]};
  const copy=catalogContactCopy(customer,0);
  assert.equal(copy.company_name,'Oficina');
  assert.equal(copy.first_name,'Contacto do armazém');
  assert.equal(copy.phone,'222');
  copy.phone='333';
  assert.equal(customer.contacts[0].phone,'222');
  assert.equal(catalogContactCopy(customer,1),null);
});

test('directory payload retains the contact order and rejects incomplete rows',async ()=>{
  const {catalogueContactPayload}=await import('../src/app/pages/catalog.js');
  const form={querySelectorAll:()=>[{dataset:{namedContact:'3'}}]};
  const data={company_type:'yes',company_name:'Oficina',extra_3_name:' Marta ',extra_3_phone:'931234987'};
  assert.deepEqual(catalogueContactPayload(form,data,'customers').contacts,[{name:'Marta',email:'',phone:'931234987',role:'',limit_cents:null,orders:false,approves:false}]);
  assert.throws(()=>catalogueContactPayload(form,{...data,extra_3_phone:''},'customers'),/nome e um contacto/);
});

test('contact details open the dialler or email composer without injecting parameters',async()=>{
  const {contactFactValue}=await import('../src/app/pages/order-customer-contact.js');
  assert.match(contactFactValue('Telemóvel','+351 912-345-678'),/href="tel:\+351912345678"/);
  assert.match(contactFactValue('Email','ana+pedidos@example.com'),/href="mailto:ana%2Bpedidos@example.com"/);
  assert.doesNotMatch(contactFactValue('Telemóvel','911222333;ext=4'),/href=/);
  assert.doesNotMatch(contactFactValue('Email','ana@example.com\nbcc:outra@example.com'),/href=/);
  assert.doesNotMatch(contactFactValue('Morada','javascript:evitar'),/href=/);
});
