import {test} from 'node:test';
import assert from 'node:assert/strict';
import {internalEan} from '../src/app/pages/order-ean-reader.js';
import {matchingRow, newRow, numberText, parseDecimal, parsePasted, productByCode, productsByCode, rowHint, rowIssue, searchProducts, wizardRows} from '../src/app/pages/order-item-table.js';
import {capture, customerIssue, effectiveTitle, isFilled, totals} from '../src/app/pages/order-wizard-model.js';
import {wizardView} from '../src/app/pages/order-wizard-views.js';

const EAN='5601234567892', OTHER='4006381333931';
const products=[
  {id:'a',name:'Caixa de cartão',sku:'EMB-1',ean13:EAN,price:0.85,supplier_id:'s'},
  {id:'b',name:'Fita adesiva para caixa',sku:'EMB-2',ean13:'',price:1.2,supplier_id:'s'}
];
const tenant={fields:{items:true,total:true,reference:true},statuses:[{id:'open',name:'Nova'}],priorities:[{id:'p',name:'Normal'}]};
const makeApp=(draft={},extra={})=>({session:{tenant,user:{name:'Gestor'}},clock:{date:'2026-12-21'},can:()=>true,members:[],member:()=>null,markDirty(){},
  status:()=>tenant.statuses[0],priority:()=>tenant.priorities[0],
  orderWizard:{quote:false,draft:{title:'',items:[],custom:{},status_id:'open',priority_id:'p',...draft},rows:wizardRows(draft.items),products,customers:[],suppliers:[],assistance:{can_assign:true,members:[],duplicates:[]},...extra}});

test('quantidades e PVP aceitam a escrita portuguesa',()=>{
  for (const [text,value] of [['1,5','1.5'],['1.234,50','1234.50'],['1,234.50','1234.50'],['12,50 €','12.50'],['1.250.000','1250000'],['3','3'],['','']]) assert.equal(parseDecimal(text),value);
  assert.equal(parseDecimal('1.250',{price:true}),'1250');
  assert.equal(parseDecimal('0.125'),'0.125');
  assert.equal(numberText('4.5',true),'4,50');
  assert.equal(numberText('0.125'),'0,125');
  assert.equal(numberText('abc'),'abc');
});
test('há sempre uma linha em branco e ela não conta como artigo',()=>{
  const rows=wizardRows([{name:'Caixa',qty:2,unit_price:3}]);
  assert.equal(rows.length,2);
  assert.equal(isFilled(rows[1]),false);
  assert.equal(isFilled(rows[0]),true);
  assert.notEqual(rows[0].key,rows[1].key);
});
test('cada linha explica o que falta',()=>{
  assert.equal(rowIssue(newRow({name:'Caixa',ean13:EAN,unit_price:'1.5'})),null);
  assert.equal(rowIssue(newRow({name:'Caixa',unit_price:'1.5'})).field,'ean13');
  assert.equal(rowIssue(newRow({name:'Portes',shipping:true,unit_price:'5'})),null);
  assert.equal(rowIssue(newRow({name:'Antigo',line_id:'l1',unit_price:'5'})),null);
  assert.equal(rowIssue(newRow({ean13:EAN})).field,'name');
  assert.equal(rowIssue(newRow({name:'Caixa',ean13:'5601234567890'})).field,'ean13');
  assert.equal(rowIssue(newRow({name:'Caixa',ean13:'560'})).field,'ean13');
  assert.equal(rowIssue(newRow({name:'Caixa',ean13:EAN,qty:'0'})).field,'qty');
  assert.equal(rowIssue(newRow({name:'Caixa',ean13:EAN,qty:'abc'})).field,'qty');
  assert.equal(rowIssue(newRow({name:'Caixa',ean13:EAN,qty:'2',received_qty:3})).field,'qty');
  assert.equal(rowIssue(newRow({name:'Caixa',ean13:EAN,unit_price:'-1'})).field,'unit_price');
  assert.equal(rowIssue(newRow({name:'Caixa',ean13:EAN,unit_price:'1.234'})).field,'unit_price');
});
test('um EAN interno é sempre válido e o catálogo encontra-se por parte do código',()=>{
  for (let i=0;i<50;i++) { const code=internalEan(); assert.equal(rowIssue(newRow({name:'Serviço',ean13:code})),null); assert.ok(code.startsWith('29')); }
  assert.deepEqual(searchProducts(products,'5601 23').map(p=>p.id),['a']);
});
test('a criação segue etapas e exige cliente com contacto',()=>{
  assert.equal(customerIssue({draft:{}}).field,'customer_id');
  assert.equal(customerIssue({draft:{customer_id:'c'}}).field,'order_contact_phone');
  assert.equal(customerIssue({draft:{customer_id:'c',customer_contact:{email:'a@b.pt'}}}),null);
  const text=wizardView(makeApp());
  assert.equal(text.match(/data-act="order-step"/g).length,4);
  assert.match(text,/data-step="1"[^>]+hidden/);
  assert.match(text,/Continuar/);
  assert.doesNotMatch(wizardView(makeApp({id:'o',number:'E1'})),/data-act="order-step"/);
});
test('o catálogo encontra por EAN, referência ou palavras sem acentos',()=>{
  assert.equal(productByCode(products,EAN).id,'a');
  assert.equal(productByCode(products,'emb-2').id,'b');
  assert.equal(productByCode(products,OTHER),null);
  assert.deepEqual(searchProducts(products,'caixa').map(p=>p.id),['a','b']);
  assert.deepEqual(searchProducts(products,'cartao caixa').map(p=>p.id),['a']);
  assert.deepEqual(searchProducts(products,' '),[]);
});
test('o mesmo artigo junta-se à linha existente, salvo outro fornecedor',()=>{
  const row=newRow({product_id:'a',name:'Caixa de cartão',ean13:EAN,supplier_id:'s'}), blank=newRow();
  assert.equal(matchingRow([row,blank],blank,products[0]),row);
  assert.equal(matchingRow([row,blank],blank,products[1]),null);
  assert.equal(matchingRow([{...row,supplier_id:'outro'},blank],blank,products[0]),null);
});
test('PVP diferente do catálogo e PVP em falta são assinalados',()=>{
  assert.equal(rowHint(newRow({product_id:'a',name:'Caixa',unit_price:'0.85'}),products),null);
  assert.equal(rowHint(newRow({product_id:'a',name:'Caixa',unit_price:'1'}),products).restore,true);
  assert.equal(rowHint(newRow({name:'Caixa'}),products),null);
  assert.equal(rowHint(newRow({name:'Caixa',touched:true}),products).text,'Sem PVP');
});
test('linhas do Excel entram com ou sem cabeçalho',()=>{
  assert.deepEqual(parsePasted(`${EAN}\tCaixa\t10\t0,85\r\n\tFita\t2\t1,20\r\n`),[{ean13:EAN,name:'Caixa',qty:'10',unit_price:'0.85'},{name:'Fita',qty:'2',unit_price:'1.20'}]);
  assert.deepEqual(parsePasted(`PVP\tDesignação\tQuantidade\tEAN\n1.250,00 €\tMáquina\t1\t${EAN}`),[{unit_price:'1250.00',name:'Máquina',qty:'1',ean13:EAN}]);
  assert.deepEqual(parsePasted(`${EAN}\t3\n${OTHER}\t5`),[{ean13:EAN,qty:'3'},{ean13:OTHER,qty:'5'}]);
});
test('o total é a soma dos artigos e não existe campo para o escrever',()=>{
  const app=makeApp({items:[{name:'Caixa',qty:3,unit_price:0.85},{name:'Fita',qty:2,unit_price:1.2}]});
  const text=wizardView(app);
  assert.doesNotMatch(text,/name="total"/);
  assert.match(text,/data-testid="wizard-summary-total">4,95/);
  assert.match(text,/2 artigos · 5 unidades/);
});
test('sem título, os artigos identificam o pedido',()=>{
  assert.equal(effectiveTitle({title:' ',items:[{name:'Caixa'},{name:'Fita'}]}),'Caixa + 1 artigo');
  assert.equal(effectiveTitle({title:'Urgente',items:[{name:'Caixa'}]}),'Urgente');
});
test('guardar ignora a linha em branco e mantém a ligação às linhas existentes',()=>{
  const app=makeApp({items:[{line_id:'l1',name:' Caixa ',qty:3,unit_price:0.85,received_qty:1}]});
  const original=globalThis.FormData;
  globalThis.FormData=class { *[Symbol.iterator]() { yield ['title','']; } };
  try { capture(app,{elements:{}}); } finally { globalThis.FormData=original; }
  const {items}=app.orderWizard.draft;
  assert.equal(items.length,1);
  assert.equal(items[0].line_id,'l1');
  assert.equal(items[0].name,'Caixa');
  assert.equal(totals(app.orderWizard.draft).value,2.55);
});
test('um artigo responde a todos os seus EAN e um EAN partilhado pede escolha',()=>{
  const first={id:'a',name:'Broca',ean13:'4006381333931',codes:['3571211524373']}, second={id:'b',name:'Broca nova',ean13:'3571211524373'};
  assert.equal(productByCode([first],'3571211524373').id,'a');
  assert.deepEqual(productsByCode([first,second],'3571211524373').map(p=>p.id),['a','b']);
  assert.equal(productByCode([first,second],'3571211524373'),null);
  assert.deepEqual(searchProducts([first],'35712115').map(p=>p.id),['a']);
  const row={...newRow(),product_id:'a',name:'Broca',ean13:'3571211524373',qty:'1'}, blank=newRow();
  assert.equal(matchingRow([row,blank],blank,second),null,'o mesmo EAN não junta artigos diferentes');
  assert.equal(matchingRow([row,blank],blank,first),row);
});
