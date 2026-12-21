import {badge, button, html, icon, moreActions, pageHeading} from '../ui.js';
import {dateTime, duePeriod, dueText, fileSize, localDate, money, quantity} from '../model.js';
import {form, recordList, textarea} from './shared.js';
import {paymentSection} from './commercial.js';
import {advancedDetail,lineControls} from './advanced.js';

function quantityMeter(label, value, total) {
  const count = quantity(value || 0) + ' / ' + quantity(total);
  return `<span>${label}<b>${count}</b>${total > 0 ? `<progress aria-label="${label}" aria-valuetext="${count}" value="${Number(value || 0)}" max="${Number(total)}"></progress>` : ''}</span>`;
}

function itemDetails(app, item, i, stats) {
  const {order} = app.orderDetail, supplier = stats[item.supplier_id];
  const codes = [item.ean13 ? 'EAN13 ' + item.ean13 : '',item.sku ? 'SKU ' + item.sku : ''].filter(Boolean).join(' · ');
  const info = [
    codes,
    item.supplier_name || 'Fornecedor por definir',
    item.supplier_due ? 'Receção prevista a ' + localDate(item.supplier_due) : '',
    supplier?.sample ? `${supplier.late} em atraso num total de ${supplier.sample} ${supplier.sample===1?'receção':'receções'}` : '',
    supplier?.lead_sample ? `Prazo médio de ${quantity(supplier.lead_days_total/supplier.lead_sample)} dias em ${supplier.lead_sample} ${supplier.lead_sample===1?'receção':'receções'}` : ''
  ].filter(Boolean);
  return `<div class="record-row item-row" data-testid="order-item-${i}">
    <div class="item-info">
      <strong>${html(item.name)}</strong>
      <small>${quantity(item.qty)} × ${money(item.unit_price)}</small>
    </div>
    <strong class="item-price">${money(item.qty*item.unit_price)}</strong>
    <div class="item-progress">
      <div class="item-counts">
        ${quantityMeter('Recebidas',item.received_qty,item.qty)}
        ${quantityMeter('Entregues',item.delivered_qty,item.qty)}
      </div>
      ${lineControls(app,item,i)}
      <details class="supplier-info"><summary>Referências e fornecedor ${icon('ChevronDown',16)}</summary>
        ${info.map(label=>`<small>${html(label)}</small>`).join('')}
      </details>
    </div>
    ${order.can_edit && !order.is_closed ? button('order-progress','Atualizar quantidades','Check','secondary',i) : ''}
  </div>`;
}

export function orderDetail(app) {
  const {order, events, documents} = app.orderDetail;
  const status = app.status(order.status_id), priority = app.priority(order.priority_id);
  const op = order.operational;
  const stats = order.supplier_performance || {};
  const next = op?.level && op.level !== 'none' ? `<aside class="order-notice ${op.level==='high'?'red':'amber'}">
    ${icon('TriangleAlert',20)}<div><strong>${html(op.reason)}</strong><p>${html(op.action)}</p></div></aside>` : '';
  const info = [
    ['Fornecedores',order.supplier_names?.join(', ') || order.supplier_name],
    ['Referência',order.reference], ['Estabelecimento', order.location_name],
    ['Modalidade', order.delivery_required ? 'Entrega ao cliente' : order.delivery_required === false ? 'Levantamento' : 'Não definida'],
    ['Entregue ou levantada', order.delivery_completed ? 'Sim' : 'Não'],
    ...(order.delivery_required ? [['Morada de entrega',order.delivery_address]] : []),
    ...(order.delivered_at ? [['Confirmação',dateTime(order.delivered_at)]] : []),
    ...(app.session.tenant.custom_fields || []).map(f=>[f.label,order.custom?.[f.id]])
  ];
  const tools = [
    order.can_edit && !order.is_closed ? button('order-block',order.blocked?'Resolver bloqueio':'Bloquear','TriangleAlert') : '',
    order.can_edit && app.session.tenant.module_flags?.portals!==false ? button('portal-links','Acesso externo','Users') : '',
    app.can('order:create') ? button('order-template','Reutilizar encomenda','Copy') + button('template-save-open','Guardar modelo','FileText') : '',
    app.can('order:assign') && order.can_edit && app.session.tenant.module_flags?.recurrences!==false ? button('order-recurrence','Tornar recorrente','CalendarDays') : '',
    app.can('order:delete') ? button('order-delete','Eliminar encomenda','Trash2','text-btn','',order.id) : ''
  ].join('');
  const jumps = [
    ...(order.items?.length ? [['items','Artigos']] : []),
    ...(order.payment ? [['payments','Pagamentos']] : []),
    ...(!app.demo ? [['attachments','Documentos']] : []),
    ['history','Histórico']
  ];
  return `<div class="record-actions">
      ${button('go','Voltar','ArrowLeft','text-btn','encomendas')}
      ${button('order-pdf','PDF','Download','secondary',order.id)}
      ${order.can_edit ? button('order-edit','Editar','Pencil','primary') : ''}${moreActions(tools,'Ações da encomenda')}
    </div><div class="order-identity">` + pageHeading(html(order.number),html(order.title)) +
    `<div class="tags order-tags" data-testid="order-status">${badge(status?.name,status?.tone)}${badge(priority?.name,priority?.tone)}${order.blocked ? badge('Bloqueada','red') : ''}</div>
    </div>
    <div class="order-summary">
      <dl class="detail-grid" data-testid="order-details">
        <div><dt>Cliente</dt><dd>${html(order.customer_name || 'Sem cliente')}</dd></div>
        <div><dt>Responsável</dt><dd>${html(order.assignee_name || 'Por atribuir')}</dd></div>
        <div><dt>${order.delivery_required?'Entrega':order.delivery_required===false?'Levantamento':'Prazo'}</dt><dd class="${duePeriod(order,app.clock.date)==='late'?'due-late':''}">${html(dueText(order,app.clock.date))}</dd></div>
        <div class="order-amount-due"><dt>Total</dt><dd>${money(order.total)}</dd></div>
      </dl>
      ${next}
      <details class="other-details"><summary>Dados da encomenda ${icon('ChevronDown',17)}</summary>
        <dl class="detail-grid">${info.map(([name,value])=>`<div><dt>${html(name)}</dt><dd>${html(value ?? '—') || '—'}</dd></div>`).join('')}</dl>
      </details>
    </div>
    ${jumps.length>1 ? `<nav class="order-jumps" aria-label="Ir para a secção">${jumps.map(([id,text])=>button('section-jump',text,'','text-btn',id)).join('')}</nav>` : ''}
    ${advancedDetail(app)}
    ${order.notes ? `<section class="page-section"><h2>Observações</h2><p class="preserve-lines" data-testid="order-notes">${html(order.notes)}</p></section>` : ''}
    ${order.items?.length ? `<section class="page-section" tabindex="-1" id="items"><h2>Artigos (${order.items.length})</h2><div class="record-list">${order.items.map((item,i)=>itemDetails(app,item,i,stats)).join('')}</div></section>` : ''}
    ${paymentSection(app)}${app.demo ? '' : `<section class="page-section" tabindex="-1" id="attachments"><h2>Documentos</h2>${order.can_edit && app.can('document:write') ? form('document-upload', '<label>Ficheiro (até 15 MB)<input type="file" name="file" required></label>', 'Carregar documento') : ''}${recordList(documents, doc => `<div class="record-row" data-testid="document-${html(doc.id)}"><span><strong>${html(doc.filename)}</strong><small>${fileSize(doc.size)}</small></span>${button('document-download', 'Descarregar', 'Download', 'secondary', doc.filename, doc.id)}${order.can_edit && app.can('document:write') ? button('document-remove','Remover','Trash2','text-btn','',doc.id) : ''}</div>`, 'documentos')}</section>`}
    <section class="page-section" tabindex="-1" id="history"><h2>Histórico</h2>${order.can_edit && app.can('order:note') ? form('order-note', textarea('text', 'Nova nota', '', 600), 'Adicionar nota') : ''}${recordList(events, event => `<div class="record-row" data-testid="order-event-${html(event.id)}"><span><strong class="preserve-lines">${html(event.text)}</strong><small>${html(event.user_name)} · ${dateTime(event.at)}</small></span></div>`, 'alterações')}</section>`;
}