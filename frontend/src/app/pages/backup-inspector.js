import {validDate} from '../model.js';
import {deliveryWindowError} from './order-delivery-window.js';

export const MAX_BACKUP_SIZE=20*1024*1024;
const groups={
  orders:'Encomendas',quotes:'Orçamentos',customers:'Clientes',suppliers:'Fornecedores',products:'Produtos',
  order_events:'Histórico de encomendas',teams:'Equipas',recurrences:'Rotinas',documents:'Referências de documentos',
  order_templates:'Modelos de encomenda',security_events:'Eventos de segurança',inventory:'Stock de demonstração'
};
const required=Object.keys(groups).filter(key=>key!=='inventory');
const identified=new Set(['orders','quotes','customers','suppliers','products','order_events','teams','recurrences','documents','order_templates','security_events']);
const isObject=value=>!!value && typeof value==='object' && !Array.isArray(value);
const usableId=value=>typeof value==='string' && value.trim().length>0;

function orderQuantityIssues(orders) {
  let invalidLines=0, affectedOrders=0;
  for (const order of orders) {
    // Older exports may omit progression fields. Mirror the defaults for legacy
    // order lines without treating explicitly invalid values as omitted.
    if (!Array.isArray(order.items)) continue;
    let invalid=0;
    for (const item of order.items) {
      if (!isObject(item)) continue; // Reported as an incompatible list below.
      const {qty}=item;
      const fulfilled=order.delivery_completed===true ? qty : 0;
      const read=(key,fallback)=>Object.hasOwn(item,key) ? item[key] : fallback;
      const received=read('received_qty',fulfilled), delivered=read('delivered_qty',fulfilled);
      const reserved=read('reserved_qty',0), returned=read('returned_qty',0);
      if (![qty,received,delivered,reserved,returned].every(value=>Number.isFinite(value) && value>=0) ||
          qty<=0 || delivered>received || received>qty || returned>delivered || reserved>received-delivered) invalid++;
    }
    if (invalid) {invalidLines+=invalid; affectedOrders++;}
  }
  return {invalidLines,affectedOrders};
}

function hasInvalidArticleList(row) {
  return Object.hasOwn(row,'items') && (!Array.isArray(row.items) || row.items.some(item=>!isObject(item)));
}

function affectedRecords(orderCount,quoteCount) {
  return [orderCount?orderCount+(orderCount===1?' encomenda':' encomendas'):'',
    quoteCount?quoteCount+(quoteCount===1?' orçamento':' orçamentos'):''].filter(Boolean).join(' e ');
}

function present(value) { return value!==null && value!==undefined && value!==''; }

function backupDates(orders,quotes) {
  const hasInvalidDue=row=>present(row.due_date) && !validDate(row.due_date);
  const orderCount=orders.filter(order=>hasInvalidDue(order) ||
    ((present(order.delivery_from)||present(order.delivery_to)) &&
      (!validDate(order.due_date)||!!deliveryWindowError(order)))).length;
  const quoteCount=quotes.filter(quote=>hasInvalidDue(quote) ||
    (present(quote.valid_until)&&!validDate(quote.valid_until))).length;
  return {orderCount,quoteCount};
}

function hasLedgerIssue(order) {
  if (present(order.paid_cents) && (!Number.isSafeInteger(order.paid_cents)||order.paid_cents<0)) return true;
  const movements=order.payment_movements;
  if (movements===undefined || movements===null) return false;
  if (!Array.isArray(movements) || movements.length>500) return true;
  const identifiers=new Set();
  for (const move of movements) {
    if (!isObject(move) || !usableId(move.id) || identifiers.has(move.id) ||
        !['payment','refund'].includes(move.kind) || !Number.isSafeInteger(move.amount_cents) ||
        move.amount_cents<=0 || move.amount_cents>1_000_000_000_000) return true;
    identifiers.add(move.id);
  }
  return false;
}

function missingLinks(collections,ids) {
  const links={customers:0,suppliers:0,products:0,orders:0,quotes:0};
  const check=(id,key)=>{ if (usableId(id) && !ids[key].has(id)) links[key]++; };
  for (const [type,rows] of [['orders',collections.orders],['quotes',collections.quotes]]) {
    for (const row of rows) {
      check(row.customer_id,'customers');
      check(row.supplier_id,'suppliers');
      if (type==='quotes') check(row.order_id,'orders');
      else check(row.quote_id,'quotes');
      if (Array.isArray(row.items)) for (const line of row.items) {
        if (!isObject(line)) continue;
        check(line.product_id,'products');
        check(line.supplier_id,'suppliers');
      }
    }
  }
  for (const product of collections.products) check(product.supplier_id,'suppliers');
  const labels={customers:['cliente','clientes'],suppliers:['fornecedor','fornecedores'],
    products:['produto','produtos'],orders:['encomenda convertida','encomendas convertidas'],quotes:['orçamento de origem','orçamentos de origem']};
  return Object.entries(links).flatMap(([key,count])=>count?[count+' '+labels[key][count===1?0:1]]:[]);
}

function inconsistentConversions(collections) {
  const orders=new Map(collections.orders.map(row=>[row.id,row]));
  const quotes=new Map(collections.quotes.map(row=>[row.id,row]));
  let count=0;
  // A missing reverse field alone may be legacy data. Only flag explicit
  // contradictory IDs; missing targets are reported by missingLinks.
  for (const order of collections.orders) {
    const quote=quotes.get(order.quote_id);
    if (quote && usableId(quote.order_id) && quote.order_id!==order.id) count++;
  }
  for (const quote of collections.quotes) {
    const order=orders.get(quote.order_id);
    if (order && usableId(order.quote_id) && order.quote_id!==quote.id) count++;
  }
  return count;
}

export function inspectBackup(data) {
  if (!isObject(data) || data.format!=='cais-logical-backup-v1' || !isObject(data.collections) ||
      !Array.isArray(data.truncated) || typeof data.created_at!=='string' || !Number.isFinite(Date.parse(data.created_at))) {
    return {readable:false,reason:'O ficheiro não tem o formato de cópia lógica reconhecido pelo Cais.'};
  }
  const invalid=[], ids={}, counts=[], warnings=[];
  for (const [key,label] of Object.entries(groups)) {
    if (!Object.hasOwn(data.collections,key) && !required.includes(key)) continue;
    const rows=data.collections[key];
    if (!Object.hasOwn(data.collections,key) || !Array.isArray(rows) || rows.length>5000 ||
        rows.some(row=>!isObject(row) || (identified.has(key) && !usableId(row.id)))) {
      invalid.push(label); continue;
    }
    counts.push([label,rows.length]);
    if (identified.has(key)) {
      ids[key]=new Set(rows.map(row=>row.id));
      if (ids[key].size!==rows.length) invalid.push(label+' (identificadores repetidos)');
    }
  }
  if (invalid.length) return {readable:false,reason:'Há coleções em falta ou incompatíveis com o formato.',invalid};
  if (data.truncated.length) warnings.push('A exportação atingiu o limite em uma ou mais coleções. O ficheiro não contém todos os registos.');
  if (Object.keys(data.collections).some(key=>!Object.hasOwn(groups,key))) warnings.push('Há coleções que esta versão do verificador não reconhece.');
  const orphaned=[...data.collections.order_events,...data.collections.documents]
    .filter(row=>usableId(row.order_id) && !ids.orders.has(row.order_id)).length;
  if (orphaned) warnings.push(`${orphaned} referências do histórico ou dos documentos apontam para encomendas ausentes deste ficheiro.`);
  const links=missingLinks(data.collections,ids);
  if (links.length) warnings.push('Referências a registos que não constam desta cópia: '+links.join('; ')+'. Os totais contam referências, não registos únicos. Um registo pode ter sido eliminado ou não estar incluído na exportação.');
  const conflicting=inconsistentConversions(data.collections);
  if (conflicting) warnings.push(conflicting+(conflicting===1?' referência de conversão não coincide':' referências de conversão não coincidem')+' com a ligação registada no outro documento. Reveja a origem das encomendas.');
  const invalidOrderLists=data.collections.orders.filter(hasInvalidArticleList).length;
  const invalidQuoteLists=data.collections.quotes.filter(hasInvalidArticleList).length;
  if (invalidOrderLists || invalidQuoteLists) {
    warnings.push('Listas de artigos incompatíveis em '+affectedRecords(invalidOrderLists,invalidQuoteLists)+'. Algumas linhas não puderam ser verificadas.');
  }
  const {invalidLines,affectedOrders}=orderQuantityIssues(data.collections.orders);
  if (invalidLines) warnings.push(`Quantidades incompatíveis: ${invalidLines} ${invalidLines===1?'linha':'linhas'} em ${affectedOrders} ${affectedOrders===1?'encomenda':'encomendas'}. Reveja as receções, entregas, reservas e devoluções antes de usar a cópia.`);
  const {orderCount,quoteCount}=backupDates(data.collections.orders,data.collections.quotes);
  if (orderCount || quoteCount) {
    warnings.push('Datas ou horários incompatíveis em '+affectedRecords(orderCount,quoteCount)+'. Reveja prazos, janelas horárias e validade das propostas.');
  }
  const ledgerCount=data.collections.orders.filter(hasLedgerIssue).length;
  if (ledgerCount) warnings.push('Saldos ou movimentos inválidos em '+ledgerCount+(ledgerCount===1?' encomenda.':' encomendas.')+' Reveja os valores e os identificadores repetidos.');
  return {readable:true,counts,warnings};
}

export function inspectBackupText(text) {
  try {return inspectBackup(JSON.parse(text.replace(/^\uFEFF/,'')));}
  catch {return {readable:false,reason:'Não foi possível ler o JSON. Confirme se selecionaste a cópia correta.'};}
}

