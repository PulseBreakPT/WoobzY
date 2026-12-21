import {badge, button, html, icon, moreActions} from '../ui.js';
import {dateTime, duePeriod, dueText, fileSize, localDate, money, quantity, validDate} from '../model.js';
import {form, recordList, textarea} from './shared.js';
import {orderSections,statusControl} from './order-workflow.js';
import {paymentSection} from './commercial.js';
import {advancedDetail,lineControls} from './advanced.js';
import {orderDecision} from './order-decision.js';

function quantityMeter(label, value, total) {
  const count = quantity(value || 0) + ' / ' + quantity(total);
  return `<span>${label}<b>${count}</b>${total > 0 ? `<progress aria-label="${label}" aria-valuetext="${count}" value="${Number(value || 0)}" max="${Number(total)}"></progress>` : ''}</span>`;
}

function itemDetails(app, item, i, stats) {
  const {order} = app.orderDetail, supplier = stats[item.supplier_id];
  const received = Number(item.received_qty || 0), done = Number(item.delivered_qty || 0);
  const counts = [['Disponível',received-done,'green'],['Por receber',Number(item.qty)-received,'amber'],
    [order.delivery_required===false?'Por levantar':'Por entregar',Number(item.qty)-done,'amber']];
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
      ${item.qty>0 ? `<dl class="item-balances" aria-label="Saldo deste artigo">${counts.map(([label,count,tone])=>
        `<div data-ink="${count>0 ? tone : 'neutral'}"><dt>${label}</dt><dd>${quantity(Math.max(0,count))}</dd></div>`).join('')}</dl>` : ''}
      <details class="supplier-info"><summary>Fornecedor e opções do artigo ${icon('ChevronDown',16)}</summary>
        <div class="order-item-context">${info.map(label=>`<small>${html(label)}</small>`).join('')}
          ${lineControls(app,item,i)}</div>
      </details>
    </div>
    <div class="item-move-actions">
      ${order.can_edit && !order.is_closed ? button('order-progress','Atualizar quantidades','Check','secondary',i) : ''}
      ${app.session.tenant.shared_inventory===true && order.location_id && item.line_id && item.product_id ?
        button('stock-line','Stock e reserva','Package','secondary','',item.line_id) : ''}
    </div>
  </div>`;
}

function neighbours(app,order) {
  const ids = app.orderOrigin?.ids || [];
  const cursor = ids.indexOf(order.id);
  if (cursor<0 || ids.length<2) return '';
  const move = (offset, title, symbol) => {
    const id = ids[cursor+offset];
    return button('order-move','',symbol,'icon-btn',id || '',offset<0?'prev':'next',
      `aria-label="${title}" title="${title}" ${id?'':'disabled'}`);
  };
  return `<nav class="order-neighbours" aria-label="Encomendas desta página">
    ${move(-1,'Encomenda anterior','ChevronLeft')}
    <span>${cursor+1} / ${ids.length}</span>
    ${move(1,'Encomenda seguinte','ChevronRight')}
  </nav>`;
}

function commitment(order, today) {
  const phase = duePeriod(order,today);
  const title = order.delivery_required ? 'Entrega ao cliente' : order.delivery_required === false ? 'Levantamento' : 'Prazo previsto';
  const date = validDate(order.due_date) ? order.due_date : null;
  const [main,secondary] = dueText({...order,due_date:date},today).split(' · ');
  const completed = phase==='delivered' && order.delivered_at;
  return `<div class="dossier-commitment" data-phase="${phase}" data-testid="order-commitment">
    <span class="dossier-commitment-label">${icon(order.delivery_required?'Truck':'CalendarDays',19)}${title}</span>
    <strong>${date && !secondary && phase!=='delivered' ? `<time datetime="${date}">${html(main)}</time>` : html(main)}</strong>
    ${secondary ? `<time datetime="${date}">${html(secondary)}</time>` :
      completed ? `<small>Confirmado em ${html(dateTime(order.delivered_at))}</small>` : ''}
  </div>`;
}

function orderFacts(order) {
  const payment = order.payment?.outstanding_cents;
  const moneyKnown = Number.isFinite(payment);
  const financial = moneyKnown ?
    [payment<0?'Crédito':payment>0?'Saldo por receber':'Saldo liquidado',money(Math.abs(payment)/100),payment>0?'amber':payment===0?'green':'blue','Wallet'] :
    ['Artigos na encomenda',quantity(order.items?.length || 0),'neutral','Package'];
  const facts = [
    ['Responsável',order.assignee_name || 'Por atribuir',order.assignee_name?'neutral':'amber','UserRound'],
    ['Total da encomenda',money(order.total),'neutral','FileText'],
    financial
  ];
  return `<dl class="dossier-facts" data-testid="order-details">${facts.map(([label,value,tone,symbol])=>
    `<div data-ink="${tone}"><dt>${icon(symbol,16)}${label}</dt><dd>${html(value)}</dd></div>`).join('')}</dl>`;
}

export function orderDetail(app) {
  const {order, events, documents} = app.orderDetail;
  const status = app.status(order.status_id), priority = app.priority(order.priority_id);
  const op = order.operational;
  const stats = order.supplier_performance || {};
  const overdue = duePeriod(order, app.clock.date)==='late';
  const canAct = order.can_edit && !order.is_closed;
  const shortcut = !canAct ? '' : order.blocked ? button('order-block','Resolver bloqueio','','text-btn') :
    overdue || !order.due_date ? button('order-schedule',overdue?'Rever prazo':'Definir prazo','','text-btn') : '';
  const decision = orderDecision(order,shortcut);
  const next = decision || (op?.level && op.level !== 'none' ? `<aside class="order-notice ${op.level==='high'?'red':'amber'}">
    ${icon(order.blocked?'Lock':'TriangleAlert',20)}<div><strong>${html(op.reason)}</strong><p>${html(op.action)}</p></div>${shortcut}</aside>` : '');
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
    canAct && !(order.blocked && next) ? button('order-block',order.blocked?'Resolver bloqueio':'Bloquear','TriangleAlert') : '',
    order.can_edit && app.session.tenant.module_flags?.portals!==false ? button('portal-links','Acesso externo','Users') : '',
    app.can('order:create') ? button('order-template','Reutilizar encomenda','Copy') + button('template-save-open','Guardar modelo','FileText') : '',
    app.can('order:assign') && order.can_edit && app.session.tenant.module_flags?.recurrences!==false ? button('order-recurrence','Tornar recorrente','CalendarDays') : '',
    app.can('order:delete') ? button('order-delete','Eliminar encomenda','Trash2','text-btn','',order.id) : ''
  ].join('');
  const back = app.orderOrigin?.page==='inicio'?'Painel':'Voltar';
  const articles = order.items?.length ? `<section class="page-section dossier-section" tabindex="-1" id="items">
    <div class="section-heading"><h2>Artigos</h2><span class="dossier-section-count">${order.items.length} ${order.items.length===1?'linha':'linhas'}</span></div>
    <div class="record-list">${order.items.map((item,i)=>itemDetails(app,item,i,stats)).join('')}</div>
  </section>` : '';
  const attachments = app.demo ? '' : `<section class="page-section dossier-section" tabindex="-1" id="attachments">
    <div class="section-heading"><h2>Documentos</h2><span class="dossier-section-count">${documents.length} ${documents.length===1?'ficheiro':'ficheiros'}</span></div>
    ${order.can_edit && app.can('document:write') ? form('document-upload', '<label>Ficheiro (até 15 MB)<input type="file" name="file" required></label>', 'Carregar documento') : ''}
    ${recordList(documents, doc => `<div class="record-row" data-testid="document-${html(doc.id)}"><span><strong>${html(doc.filename)}</strong><small>${fileSize(doc.size)}</small></span>${button('document-download', 'Descarregar', 'Download', 'secondary', doc.filename, doc.id)}${order.can_edit && app.can('document:write') ? button('document-remove','Remover','Trash2','text-btn','',doc.id) : ''}</div>`, 'documentos')}
  </section>`;
  return `<div class="order-dossier" data-testid="order-dossier">
    <div class="record-actions order-toolbar">
      ${button('order-return',back,'ArrowLeft','text-btn','','',`aria-label="Voltar a ${back==='Painel'?'Painel':'Encomendas'}"`)}
      ${neighbours(app,order)}
      ${button('order-pdf','PDF','Download','secondary',order.id,'','aria-label="Descarregar PDF" title="Descarregar PDF"')}
      ${order.can_edit ? button('order-edit','Editar','Pencil','primary','','','aria-label="Editar encomenda"') : ''}${moreActions(tools,'Ações da encomenda')}
    </div>
    <section class="order-summary dossier-cover" aria-labelledby="dossier-title">
      <div class="dossier-masthead">
        <header class="order-identity">
          <div class="dossier-id-line"><span>${icon('Package',16)}Encomenda</span><strong>${html(order.number)}</strong></div>
          <h1 id="dossier-title" data-testid="page-title">${html(order.title)}</h1>
          <p class="dossier-client">${icon('Contact',17)}<span><small>Cliente</small> <strong>${html(order.customer_name || 'Sem cliente')}</strong></span></p>
          <div class="tags order-tags" data-testid="order-status">
            ${statusControl(app,order,status)}
            ${order.blocked ? badge('Bloqueada','red') : ''}
            ${priority ? badge(priority.name,priority.tone) : ''}
          </div>
        </header>
        ${commitment(order,app.clock.date)}
      </div>
      ${orderFacts(order)}
    </section>
    ${next ? `<div class="dossier-next">${next}</div>` : ''}
    ${orderSections(app)}
    <div class="dossier-body">
      <div class="dossier-work">${articles}${paymentSection(app)}${attachments}</div>
      <aside class="dossier-side" aria-label="Contexto e histórico">
        ${advancedDetail(app)}
        ${order.notes ? `<section class="page-section dossier-section dossier-note"><h2>Observações</h2><p class="preserve-lines" data-testid="order-notes">${html(order.notes)}</p></section>` : ''}
        <details class="other-details dossier-data"><summary>Dados da encomenda ${icon('ChevronDown',17)}</summary>
          <dl class="detail-grid">${info.map(([name,value])=>`<div><dt>${html(name)}</dt><dd>${html(value ?? '—') || '—'}</dd></div>`).join('')}</dl>
        </details>
        <section class="page-section dossier-section" tabindex="-1" id="history">
          <div class="section-heading"><h2>Histórico</h2><span class="dossier-section-count">${events.length} ${events.length===1?'registo':'registos'}</span></div>
          ${order.can_edit && app.can('order:note') ? form('order-note', textarea('text', 'Nova nota', '', 600), 'Adicionar nota') : ''}
          ${recordList(events, event => `<div class="record-row" data-testid="order-event-${html(event.id)}"><span><strong class="preserve-lines">${html(event.text)}</strong><small>${html(event.user_name)} · ${dateTime(event.at)}</small></span></div>`, 'alterações')}
        </section>
      </aside>
    </div>
  </div>`;
}
