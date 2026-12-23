// Campos comerciais das fichas: condições do cliente, regras do fornecedor, custos e stock do produto.
import {html, select, button} from '../ui.js';
import {dateTime, money, quantity} from '../model.js';
import {checkbox, form, recordList, textField} from './shared.js';
import {cents, decimal, euro, facts, moneyField, note, numberField, readRepeat, repeat} from './kit.js';

const section = (title, body, open = false) => `<details class="other-details sheet-more" ${open ? 'open' : ''}><summary>${title}</summary><div class="sheet-body">${body}</div></details>`;
const VAT = [['','Taxa da empresa'],['23','23%'],['13','13%'],['6','6%'],['0','Isento']];
const names = (rows, text, skip) => [['',text],...rows.filter(r => r.id !== skip).map(r => [r.id,r.name])];

export function margin(price, cost, vat = 23) {
  const net = Number(price) / (1 + Number(vat) / 100);
  return cost > 0 && net > 0 ? Math.round((net - Number(cost)) / net * 1000) / 10 : null;
}
function customerFields(app, row) {
  const addresses = row.addresses?.length ? row.addresses : row.address ? [{label:'Principal',address:row.address,primary:true}] : [], p = row.preferences || {};
  return section('Moradas de entrega',repeat('x_addresses','Moradas',[{key:'label',label:'Nome',max:40,placeholder:'Loja, armazém…'},{key:'address',label:'Morada',max:300},{key:'instructions',label:'Instruções',max:300},{key:'primary',label:'Principal',type:'check',single:true}],addresses,{add:'Adicionar morada',limit:20}),addresses.length > 1) +
    section('Condições de pagamento e desconto',`<div class="form-grid">${select('x_terms','Prazo de pagamento',[['','Não definido'],['0','Pronto pagamento'],['8','8 dias'],['15','15 dias'],['30','30 dias'],['60','60 dias'],['90','90 dias'],...([undefined,null,0,8,15,30,60,90].includes(row.payment_terms_days) ? [] : [[row.payment_terms_days,`${row.payment_terms_days} dias`]])],row.payment_terms_days ?? '')}
      ${numberField('x_deposit','Sinal exigido (%)',row.deposit_pct)}${moneyField('x_limit','Limite de crédito (€)',row.credit_limit_cents)}${numberField('x_discount','Desconto habitual (%)',row.discount_pct)}</div>`) +
    section('Preferências',`<div class="form-grid">${select('x_channel','Avisar por',[['','Sem preferência'],['email','Email'],['sms','SMS'],['phone','Telefone'],['none','Não enviar avisos']],p.channel || '')}${select('x_modality','Costuma querer',[['','Sem preferência'],['pickup','Levantar'],['delivery','Receber em casa']],p.modality || '')}${textField('x_hours','Horário preferido',p.hours,80)}</div>`);
}
const supplierFields = (app, row) => section('Condições de compra',`<div class="form-grid">${numberField('x_lead','Prazo habitual (dias)',row.lead_days)}${moneyField('x_minimum','Encomenda mínima (€)',row.min_order_cents)}${moneyField('x_shipping','Portes abaixo do mínimo (€)',row.shipping_cents)}</div>` +
  repeat('x_closures','Férias e dias de fecho',[{key:'from',label:'De',type:'date'},{key:'to',label:'Até',type:'date'}],row.closures || [],{add:'Adicionar período',help:'Estes dias não contam para a data prevista de chegada.'}),Boolean(row.lead_days));
function productFields(app, row, {suppliers = [],products = [],categories = []}) {
  const vat = row.vat_rate ?? app.session.tenant.business_rules?.default_vat ?? 23, gain = margin(row.price,row.cost,vat);
  const category = `<label>Categoria<input name="x_category" value="${html(row.category || '')}" list="product-categories" maxlength="60" autocomplete="off"></label><datalist id="product-categories">${categories.map(c => `<option value="${html(c)}">`).join('')}</datalist>`;
  const guarantee = app.session.tenant.business_rules?.warranty_months;
  const selling = section('Preços por quantidade e promoções',repeat('x_tiers','Preço por quantidade',[{key:'min_qty',label:'A partir de',type:'number'},{key:'price',label:'PVP (€)',type:'number'}],row.price_tiers || [],{add:'Adicionar escalão',help:'Aplica-se sozinho quando a quantidade chega ao escalão.',limit:10}) +
    repeat('x_promotions','Promoções',[{key:'name',label:'Nome',max:60,placeholder:'Semana do cimento'},{key:'price',label:'PVP (€)',type:'number'},{key:'from',label:'De',type:'date'},{key:'to',label:'Até',type:'date'}],row.promotions || [],{add:'Adicionar promoção',help:'Começa e acaba nas datas. O cliente paga sempre o preço mais baixo que se aplica.',limit:10}),Boolean(row.price_tiers?.length || row.promotions?.length)) +
    section('Garantia e artigos relacionados',`<div class="form-grid">${numberField('x_warranty','Garantia (meses)',row.warranty_months,guarantee ? `placeholder="${guarantee}"` : '')}</div>` +
      repeat('x_related','Sugerir em conjunto com este',[{key:'product_id',label:'Artigo',type:'select',options:() => names(products,'Selecionar',row.id)}],(row.related || []).map(product_id => ({product_id})),{add:'Adicionar artigo',help:'Aparece como sugestão ao vender. O Cais também aprende com o que costuma ser comprado em conjunto.',limit:10}));
  if (row.type === 'service') return section('Condições do serviço',`<div class="form-grid">${numberField('x_duration','Duração (minutos)',row.duration_min)}${select('x_performer','Quem realiza',[['','Por definir'],...(app.members || []).map(m => [m.user_id,m.name])],row.performer_id || '')}${select('x_vat','IVA',VAT,row.vat_rate ?? '')}${category}</div>`,true) + selling;
  return section('Custo, IVA e categoria',`<div class="form-grid">${numberField('x_cost','Custo sem IVA (€)',row.cost)}${select('x_vat','IVA',VAT,row.vat_rate ?? '')}${category}</div>${gain !== null ? `<p class="field-help">Margem de ${quantity(gain)}% sobre o PVP sem IVA (${money(Number(row.price) / (1 + vat / 100))}).</p>` : ''}`,true) +
    selling + section('Stock e embalagem',`<div class="form-grid">${numberField('x_min','Stock mínimo',row.min_stock)}${numberField('x_target','Repor até',row.target_stock)}${numberField('x_pack','Unidades por embalagem de compra',row.pack_size)}${textField('x_purchase_unit','Nome da embalagem',row.purchase_unit,20)}</div>${checkbox('x_lots','Controlar lote e validade',row.track_lots)}`) +
    section('Fornecedores deste artigo',repeat('x_sources','Preços por fornecedor',[{key:'supplier_id',label:'Fornecedor',type:'select',options:() => names(suppliers,'Selecionar')},{key:'cost',label:'Custo (€)',type:'number'},{key:'ref',label:'Referência',max:60},{key:'min_qty',label:'Mínimo',type:'number'},{key:'lead_days',label:'Prazo (dias)',type:'number'}],row.sources || [],{add:'Adicionar fornecedor',help:'Serve para comprar pela referência certa e sugerir uma alternativa mais rápida.',limit:20})) +
    section('Variantes, conjuntos e substituto',`<div class="form-grid">${select('x_variant_of','Variante de',names(products,'Não é variante',row.id),row.variant_of || '')}${textField('x_variant','Tamanho, cor…',row.variant,60)}${select('x_replacement','Substituído por',names(products,'Sem substituto',row.id),row.replacement_id || '')}</div>` +
      repeat('x_components','Conjunto formado por',[{key:'product_id',label:'Artigo',type:'select',options:() => names(products,'Selecionar',row.id)},{key:'qty',label:'Quantidade',type:'number'}],row.components || [],{add:'Adicionar artigo',help:'Um conjunto não tem stock próprio: vende e desconta os artigos que o formam.',limit:30}),Boolean(row.variant_of || row.components?.length));
}
export const extraFields = (app, page, row, lists = {}) => page === 'clientes' ? customerFields(app,row) : page === 'fornecedores' ? supplierFields(app,row) : productFields(app,{...row,type:page === 'servicos' ? 'service' : 'product'},lists);

export function extraPayload(form, data, page) {
  if (page === 'clientes') {
    const addresses = readRepeat(form,'x_addresses',data).filter(a => a.address);
    return {addresses,...(addresses.length ? {address:(addresses.find(a => a.primary) || addresses[0]).address.slice(0,200)} : 'address' in data ? {} : {address:''}),payment_terms_days:data.x_terms === '' ? null : Number(data.x_terms),deposit_pct:decimal(data.x_deposit,'Sinal'),credit_limit_cents:cents(data.x_limit,'Limite de crédito'),discount_pct:decimal(data.x_discount,'Desconto'),
      preferences:{channel:data.x_channel,modality:data.x_modality,hours:data.x_hours}};
  }
  if (page === 'fornecedores') return {lead_days:decimal(data.x_lead,'Prazo habitual'),min_order_cents:cents(data.x_minimum,'Encomenda mínima'),shipping_cents:cents(data.x_shipping,'Portes'),closures:readRepeat(form,'x_closures',data).filter(c => c.from || c.to)};
  const vat = data.x_vat === '' ? null : Number(data.x_vat);
  const selling = {price_tiers:readRepeat(form,'x_tiers',data).filter(t => t.min_qty !== null || t.price !== null),promotions:readRepeat(form,'x_promotions',data).filter(t => t.name || t.price !== null).map(t => ({...t,name:t.name || 'Promoção'})),
    warranty_months:decimal(data.x_warranty,'Garantia'),related:readRepeat(form,'x_related',data).map(r => r.product_id).filter(Boolean)};
  if (page === 'servicos') return {...selling,duration_min:decimal(data.x_duration,'Duração'),performer_id:data.x_performer || null,vat_rate:vat,category:data.x_category};
  return {...selling,cost:decimal(data.x_cost,'Custo'),vat_rate:vat,category:data.x_category,min_stock:decimal(data.x_min,'Stock mínimo'),target_stock:decimal(data.x_target,'Repor até'),pack_size:decimal(data.x_pack,'Unidades por embalagem'),purchase_unit:data.x_purchase_unit,track_lots:data.x_lots === 'on',
    sources:readRepeat(form,'x_sources',data).filter(s => s.supplier_id),variant_of:data.x_variant_of || null,variant:data.x_variant,replacement_id:data.x_replacement || null,components:readRepeat(form,'x_components',data).filter(c => c.product_id && c.qty > 0)};
}
export function customerSummary(app, row, s) {
  const f = s.finance || {};
  return `<section class="customer-summary" data-testid="customer-summary">${facts([
    s.orders !== undefined && ['Encomendas',String(s.orders)],s.total !== undefined && ['Total comprado',money(s.total)],f.outstanding_cents !== undefined && ['Por pagar',euro(f.outstanding_cents),f.outstanding_cents ? 'amber' : ''],
    f.overdue_cents > 0 && ['Vencido',euro(f.overdue_cents),'red'],f.credit_limit_cents !== undefined && f.credit_limit_cents !== null && ['Limite de crédito',euro(f.credit_limit_cents)],f.credit_cents > 0 && ['Crédito a favor',euro(f.credit_cents),'green'],s.returned_qty > 0 && ['Artigos devolvidos',quantity(s.returned_qty)]])}
    ${s.quiet ? note('amber','Cliente habitual parado','Não encomenda há mais tempo do que é costume. Pode valer a pena um contacto.') : ''}
    ${s.habits?.length ? `<p class="field-help">Compra mais: ${s.habits.map(h => `${html(h.name)} (${quantity(h.qty)})`).join(', ')}</p>` : ''}
    <div class="heading-actions">${s.last ? button('go',`Última: ${s.last.number}`,'ArrowUpRight','secondary','encomendas/' + s.last.id) : ''}${app.can('order:create') ? button('catalog-new-order','Nova encomenda','Plus','secondary',row.id) : ''}</div>
    ${s.credit?.length ? `<details class="other-details"><summary>Movimentos de crédito</summary>${recordList(s.credit,m => `<div class="record-row"><span class="record-main"><strong>${m.amount_cents > 0 ? '+' : ''}${euro(m.amount_cents)}</strong><small>${html([m.reason,m.by,dateTime(m.at)].filter(Boolean).join(' · '))}</small></span></div>`,'movimentos')}</details>` : ''}</section>`;
}
export const priceHistory = (row, items) => `<p class="state-caption"><b>${html(row.name)}</b></p>` + recordList(items,h => `<div class="record-row"><span class="record-main"><strong>${h.field === 'cost' ? 'Custo' : 'PVP'}: ${h.before === null || h.before === undefined ? '—' : money(h.before)} → ${money(h.after)}</strong><small>${html(h.by)} · ${dateTime(h.at)}</small></span></div>`,'alterações de preço',{symbol:'Tag',text:'As próximas alterações de PVP e de custo ficam registadas aqui.'});
export const mergeForm = (row, others) => form('catalog-merge-save',`<p>O registo escolhido junta-se a <strong>${html(row.name)}</strong>. Encomendas, orçamentos, contactos e crédito passam para aqui.</p>` + select('source_id','Cliente repetido',[['','Selecionar'],...others.map(c => [c.id,[c.name,c.phone || c.email].filter(Boolean).join(' · ')])],'') + '<p class="field-help">O registo repetido fica arquivado. Não é possível desfazer.</p>','Juntar clientes');
