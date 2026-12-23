import {cargoButton} from './order-cargo.js';
import {extraFacts, extraTools} from './order-extras.js';
import {lineSubtotal,lineRoundingNote} from './order-wizard-model.js';
import {deliveryWindowLabel} from './order-delivery-window.js';
import {canReportDamage} from './order-damage.js';
import {contactDisplayRows,contactFactValue} from './order-customer-contact.js';
import {canCompleteOrder} from './order-completion.js';
import {contactAttemptButton} from './order-contact-attempt.js';
import {canCancelOrder} from './order-cancellation.js';
import {badge, button, html, icon, moreActions, select} from '../ui.js';
import {dateTime, duePeriod, dueText, fileSize, localDate, money, quantity, validDate, orderClient} from '../model.js';
import {form, recordList, textarea} from './shared.js';
import {documentShortcut,statusControl} from './order-workflow.js';
import {paymentSection} from './commercial.js';
import {advancedDetail,lineControls} from './advanced.js';
import {orderDecision} from './order-decision.js';
import {detailSections, orderFocus} from './order-focus.js';
import {hasPreparation, preparationLines} from './order-preparation.js';
import {filterOrderLines,lineFilterBar} from './order-line-filter.js';
import {flowNotices,flowTools,moneySection,movesSection,taskSection} from './order-flow.js';
import {shipmentSection} from './shipments.js';
import {approvalSection,clientTools,detailList,planSection} from './order-client.js';

function quantityMeter(label, value, total) {
  const count = quantity(value || 0) + ' / ' + quantity(total);
  return `<span>${label}<b>${quantity(value || 0)}</b>${total > 0 ? `<progress aria-label="${label}" aria-valuetext="${count}" value="${Number(value || 0)}" max="${Number(total)}"></progress>` : ''}</span>`;
}

function itemDetails(app, item, i, stats) {
  const {order} = app.orderDetail, supplier = stats[item.supplier_id];
  const received = Number(item.received_qty || 0), done = Number(item.delivered_qty || 0);
  const counts = item.service ? [['Por realizar',Number(item.qty)-done,'amber']] : [['Disponível',received-done,'green'],['Por receber',Number(item.qty)-received,'amber'],
    [order.delivery_required===false?'Por levantar':'Por entregar',Number(item.qty)-done,'amber']];
  const codes = [item.ean13 ? 'EAN13 ' + item.ean13 : '',item.sku ? 'SKU ' + item.sku : ''].filter(Boolean).join(' · ');
  const info = [
    codes,
    item.supplier_name || (item.service ? 'Serviço' : 'Fornecedor por definir'),
    item.supplier_due ? 'Receção prevista a ' + localDate(item.supplier_due) : '',
    supplier?.sample ? `${supplier.late} em atraso num total de ${supplier.sample} ${supplier.sample===1?'receção':'receções'}` : '',
    supplier?.lead_sample ? `Prazo médio de ${quantity(supplier.lead_days_total/supplier.lead_sample)} dias em ${supplier.lead_sample} ${supplier.lead_sample===1?'receção':'receções'}` : ''
  ].filter(Boolean);
  const qty = Number(item.qty), out = order.delivery_required===false ? 'Levantado' : 'Entregue';
  const [state,tone] = item.service ? done>=qty ? ['Realizado','green'] : ['Por realizar','amber'] :
    done>=qty ? [out,'green'] : received>=qty ? ['Disponível','green'] : received>done ? ['Disponível em parte','amber'] : ['Por receber','amber'];
  return `<details class="record-row item-row" data-testid="order-item-${i}"><summary class="item-grid">
    <span class="item-info"><strong>${html(item.name)}</strong>
      <small>${html([item.ean13 || item.sku,item.supplier_name || (item.service ? 'Serviço' : '')].filter(Boolean).join(' · '))}${item.from_stock_qty>0 ? ` · ${quantity(item.from_stock_qty)} do stock` : ''}${item.details?.length ? ` · ${html(item.details.map(d => d.value).join(', '))}` : ''}</small></span>
    <span class="item-qty"><b>${quantity(item.qty)}</b><i> × ${money(item.unit_price)}</i></span>
    <span class="item-unit">${money(item.unit_price)}${item.discount_pct>0 ? `<small>−${quantity(item.discount_pct)}%</small>` : ''}</span>
    <strong class="item-price">${lineSubtotal(item)}</strong>
    <span class="item-state">${badge(state,tone)}${!item.service && received<qty && received>0 ? `<small>${quantity(received)} de ${quantity(qty)} recebidas</small>` : done>0 && done<qty ? `<small>${quantity(done)} de ${quantity(qty)} ${out.toLowerCase()}s</small>` : ''}</span>
    ${icon('ChevronDown',17)}</summary>
    <div class="item-body">
      ${detailList(item)}
      <div class="item-progress">
        <div class="item-counts">
          ${item.service ? '' : quantityMeter('Recebidas',item.received_qty,item.qty)}
          ${quantityMeter(item.service ? 'Realizadas' : order.delivery_required===false?'Levantadas':'Entregues',item.delivered_qty,item.qty)}
        </div>
        ${item.qty>0 ? `<dl class="item-balances" aria-label="Saldo deste artigo">${counts.map(([label,count,tone])=>
          `<div data-ink="${count>0 ? tone : 'neutral'}"><dt>${label}</dt><dd>${quantity(Math.max(0,count))}</dd></div>`).join('')}</dl>` : ''}
      </div>
      <div class="order-item-context">${info.map(label=>`<small>${html(label)}</small>`).join('')}
        ${item.storage_position ? `<small><strong>${received>done?'Localização interna':'Última localização registada'}:</strong> ${html(item.storage_position)}</small>` : ''}
        ${order.can_edit && !order.is_closed && !order.cancellation && app.can('order:update') && !item.service && (received>done || item.storage_position) ?
          button('order-storage-position',received>done?(item.storage_position?'Alterar localização':'Localizar artigo'):'Remover localização','MapPin','text-btn',i) : ''}
        ${!item.service && canReportDamage(app,order,item) ? button('order-damage','Registar dano','TriangleAlert','text-btn',i) : ''}
        ${lineControls(app,item,i)}</div>
      <div class="item-move-actions">
        ${app.session.tenant.shared_inventory===true && order.location_id && item.line_id && item.product_id && !item.service ?
          button('stock-line','Stock e reserva','Package','secondary','',item.line_id) : ''}
        ${order.can_edit && !order.is_closed ? button('order-progress','Atualizar quantidades','Check','secondary',i) : ''}
      </div>
    </div>
  </details>`;
}

// Quanto falta para fechar: receber, entregar e cobrar, sem abrir nada.
function progressMeters(order) {
  const goods = (order.items || []).filter(item=>!item.service && !item.shipping), sum = key => goods.reduce((total,item)=>total+Number(item[key] || 0),0);
  const qty = sum('qty'), payment = order.payment, rows = [];
  if (qty>0) rows.push(['received','Recebido',quantity(sum('received_qty')),quantity(qty),sum('received_qty')/qty],
    ['handed',order.delivery_required===false?'Levantado':'Entregue',quantity(sum('delivered_qty')),quantity(qty),sum('delivered_qty')/qty]);
  if (payment?.total_cents>0) rows.push(['paid','Pago',money(payment.paid_cents/100),money(payment.total_cents/100),payment.paid_cents/payment.total_cents]);
  return rows.map(([key,label,value,total,ratio])=>`<div class="state-meter" data-state-dimension="${key}" data-ink="${ratio>=1?'green':'neutral'}"><dt>${label}</dt><dd><b>${value}</b> de ${total}<progress aria-label="${label}" max="1" value="${Math.max(0,Math.min(1,ratio))}"></progress></dd></div>`).join('');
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

function commitment(order, today, focus) {
  const phase = duePeriod(order,today);
  const title = order.delivery_required ? 'Entrega ao cliente' : order.delivery_required === false ? 'Levantamento' : 'Prazo previsto';
  const date = validDate(order.due_date) ? order.due_date : null;
  if (order.cancellation) return `<div class="dossier-commitment" data-phase="closed" data-testid="order-commitment">
    <span class="dossier-commitment-label">${icon(order.delivery_required?'Truck':'CalendarDays',19)}${title}</span>
    ${date ? `<small>Prazo original: <time datetime="${date}">${html(localDate(date))}</time></small>` : ''}
  </div>`;
  const [main,secondary] = dueText({...order,due_date:date},today).split(' · ');
  const primaryDeadlineIssue = focus?.code==='reschedule' || focus?.code==='set_due';
  const confirmedInState = phase==='delivered' && order.decision?.dimensions?.logistics==='delivered';
  const display = confirmedInState ? '' : primaryDeadlineIssue && date && order.decision?.focus ? localDate(date) : main;
  const completed = phase==='delivered' && order.delivered_at;
  if (confirmedInState && !completed) return `<div class="dossier-commitment" data-phase="${phase}" data-testid="order-commitment"><span class="dossier-commitment-label">${icon(order.delivery_required?'Truck':'CalendarDays',19)}${title}</span></div>`;
  return `<div class="dossier-commitment" data-phase="${phase}" data-testid="order-commitment">
    <span class="dossier-commitment-label">${icon(order.delivery_required?'Truck':'CalendarDays',19)}${title}</span>
    ${display ? `<strong>${date && (!secondary || display!==main) && phase!=='delivered' ? `<time datetime="${date}">${html(display)}</time>` : html(main)}</strong>` : ''}
    ${secondary && display===main ? `<time datetime="${date}">${html(secondary)}</time>` :
      completed ? `<small>Confirmado em ${html(dateTime(order.delivered_at))}</small>` : ''}
    ${!order.delivery_completed && deliveryWindowLabel(order) ? `<small data-testid="order-delivery-window">Janela horária: ${html(deliveryWindowLabel(order))}</small>` : ''}
  </div>`;
}

function orderFacts(order) {
  const payment = order.payment?.outstanding_cents;
  const amount = Number.isFinite(order.payment?.total_cents) ? order.payment.total_cents : null;
  const moneyKnown = Number.isFinite(payment);
  const sameTotal = moneyKnown && payment>0 && amount===payment;
  const financial = moneyKnown ? sameTotal || (payment===0 && ['paid','not_due','cancelled'].includes(order.decision?.dimensions?.finance)) ? null :
    [payment<0?'Crédito':payment>0?'Saldo por receber':'Saldo liquidado',money(Math.abs(payment)/100),payment>0?'amber':payment===0?'green':'blue','Tag'] :
    (order.items?.length ? null : ['Artigos na encomenda','Sem artigos detalhados','neutral','Package']);
  const facts = [
    ['Responsável',order.assignee_name || 'Por atribuir',order.assignee_name?'neutral':'amber','UserRound'],
    [sameTotal?'Total e saldo por receber':'Total da encomenda',money(amount!==null ? amount/100 : order.total),sameTotal?'amber':'neutral','FileText'],
    financial
  ];
  return `<dl class="dossier-facts" data-testid="order-details">${facts.filter(Boolean).map(([label,value,tone,symbol])=>
    `<div data-ink="${tone}"><dt>${icon(symbol,16)}${label}</dt><dd>${html(value)}</dd></div>`).join('')}</dl>`;
}

const sectionActionLabels = {items:'Ir para artigos',payments:'Ir para pagamentos',context:'Ver acompanhamento',attachments:'Ver documentos',history:'Ver histórico',data:'Ver dados'};
function followFocus(app,order,focus,sections) {
  const canEdit = order.can_edit && !order.is_closed;
  if (canEdit) {
    if (focus.code==='unblock' && order.blocked) return button('order-block','Tratar bloqueio','ArrowUpRight','dossier-focus-action');
    if (['reschedule','set_due'].includes(focus.code)) return button('order-schedule',focus.code==='set_due'?'Definir prazo':'Rever prazo','ArrowUpRight','dossier-focus-action');
    if (focus.code==='assign' && (app.can('order:assign') || app.session.tenant.member_access==='edit_all')) return button('order-schedule','Escolher responsável','ArrowUpRight','dossier-focus-action');
    if (focus.code==='close' && canCompleteOrder(app,order)) return button('order-complete-open','Concluir encomenda','Check','dossier-focus-action',order.id,'','aria-haspopup="dialog"');
    if (focus.code==='close' && app.can('order:update') && (app.session.tenant.statuses?.length || 0)>1) return button('status-choose','Rever estado','ArrowUpRight','dossier-focus-action','','focus','aria-haspopup="dialog"');
  }
  return sections.includes(focus.section) ?
    button('section-jump',sectionActionLabels[focus.section],'ArrowUpRight','dossier-focus-action',focus.section,'focus') : '';
}
function focusBand(app,order,focus,sections) {
  if (!focus) return '';
  const action = followFocus(app,order,focus,sections);
  return `<section class="dossier-focus" data-tone="${focus.tone}" data-testid="order-decision" aria-labelledby="dossier-focus-title">
    <div><p class="dossier-focus-kicker">${icon('ListChecks',17)}Próxima ação</p>
      <h2 id="dossier-focus-title">${html(focus.title)}</h2>
      ${focus.reason && focus.reason!==focus.title && !(focus.code==='assign' && !order.assignee_name) ? `<p class="dossier-focus-reason">${html(focus.reason)}</p>` : ''}
    </div>
    ${action ? `<div class="dossier-focus-tools">
      ${action}</div>` : ''}
  </section>`;
}

// Ocupam a coluna larga da ficha. As restantes ficam na guia lateral, sem alterar a ordem de leitura.
const workSections = ['items','shipments','payments','history'];

export function orderDetail(app) {
  const {order, events, documents, customer} = app.orderDetail;
  const status = app.status(order.status_id), priority = app.priority(order.priority_id);
  const stats = order.supplier_performance || {};
  const focus = orderFocus(order,app.clock.date);
  const canAct = order.can_edit && !order.is_closed;
  const info = [
    ...contactDisplayRows(order.customer_contact,order.customer_name).map(row=>[...row,true]),
    ...(!order.customer_contact && customer ? [['Telemóvel',customer.phone,true],['Email',customer.email,true]].filter(row=>row[1]) : []),
    ['Modalidade',order.delivery_required ? 'Entrega ao cliente' : order.delivery_required===false ? 'Levantamento' : ''],
    ['Fornecedores',order.supplier_names?.join(', ') || order.supplier_name],
    ['Referência',order.reference], ['Estabelecimento', order.location_name],
    ...(!order.decision?.dimensions?.logistics && !order.delivery_completed ? [['Entregue ou levantada','Não']] : []),
    ...(order.delivery_required ? [['Morada de entrega',order.delivery_address]] : []),
    ...(order.delivered_at && duePeriod(order,app.clock.date)!=='delivered' ? [['Confirmação',dateTime(order.delivered_at)]] : []),
    ...(app.session.tenant.custom_fields || []).map(f=>[f.label,order.custom?.[f.id]]),
    ...(order.created_at ? [['Criada',dateTime(order.created_at)+(order.created_by_name ? ' · '+order.created_by_name : '')]] : [])
  ].filter(([,value])=>value!==undefined && value!==null && value!=='');
  const attemptButton=contactAttemptButton(app,order);
  const quote=app.orderDetail.quote_origin;
  const quoteLink=quote?.id && quote.number && app.can('order:read') ?
    `<div><dt>Orçamento de origem</dt><dd><a href="#encomendas/orcamentos/${encodeURIComponent(quote.id)}" data-testid="order-quote-origin">${html(quote.number)}</a></dd></div>`:'';
  const toolGroup = (label, actions) => {
    const contents=actions.filter(Boolean).join('');
    return contents ? `<section class="order-tool-group" aria-label="${label}"><h3>${label}</h3>${contents}</section>` : '';
  };
  const flow = flowTools(app), extra = extraTools(app), client = clientTools(app);
  const tools = [
    toolGroup('Combinar com o cliente',[...client.ask,...client.files,...client.talk]),
    toolGroup('Organizar encomenda',[
      ...flow.arrange,
      cargoButton(app,order),
      canAct && !(order.blocked && focus?.code==='unblock') ? button('order-block',order.blocked?'Resolver bloqueio':'Bloquear','TriangleAlert') : '',
      app.can('order:create') ? button('order-template','Duplicar encomenda','Copy') + button('template-save-open','Guardar modelo','FileText') : '',
      !app.demo && app.can('order:assign') && canAct && app.session.tenant.module_flags?.recurrences!==false ? button('order-recurrence','Tornar recorrente','CalendarDays') : ''
    ]),
    toolGroup('Comunicação e resumo',[
      app.can('order:read') ? button('order-message-open','Preparar mensagem','Mail','secondary',order.id,'','aria-haspopup="dialog"') : '',
      app.can('order:read') ? button('order-summary-open','Gerar resumo','FileText','secondary',order.id,'','aria-haspopup="dialog"') : '',
      !app.demo && order.can_edit && app.session.tenant.module_flags?.portals!==false ? button('portal-links','Acesso externo','Users') : ''
    ]),
    toolGroup('Pagamento e pós-venda',[...client.money,...extra.money,...extra.after]),
    toolGroup('Encerrar ou remover',[
      ...flow.solve,
      focus?.code!=='close' && canCompleteOrder(app,order) ? button('order-complete-open','Concluir encomenda','Check','secondary',order.id,'','aria-haspopup="dialog"') : '',
      canCancelOrder(app,order) ? button('order-cancel-open','Cancelar encomenda','X','text-btn',order.id,'','aria-haspopup="dialog"') : '',
      app.can('order:delete') && !order.cancellation ? button('order-delete','Eliminar encomenda','Trash2','text-btn','',order.id) : ''
    ])
  ].join('');
  const back = app.orderOrigin?.page==='inicio'?'Painel':'Voltar';
  const preparation=preparationLines(order);
  const prep = canAct && app.can('order:update') && hasPreparation(preparation);
  const filtered=filterOrderLines(order,preparation,app.orderLineFilter);
  const itemEditor = canAct && !order.delivery_completed && app.can('order:update') && app.session.tenant.fields?.items ?
    button('order-edit-items','Adicionar artigo','Plus','secondary') : '';
  const articles = order.items?.length || itemEditor ? `<section class="page-section dossier-section" tabindex="-1" id="items">
    <div class="section-heading"><h2>Artigos</h2><span class="dossier-section-count">${order.items?.length || 0} ${order.items?.length===1?'linha':'linhas'}</span><div class="heading-actions">${prep ? button('order-preparation','Lista de preparação','ListChecks','secondary',order.id,'preparation-open','aria-haspopup="dialog"') : ''}${itemEditor}</div></div>
    ${lineRoundingNote(order.items)}
    ${lineFilterBar(order,filtered)}
    <div class="item-grid item-head" aria-hidden="true"><span>Artigo</span><span>Qtd.</span><span>PVP</span><span>Total</span><span>Situação</span></div>
    <div class="record-list" id="order-item-list">${filtered.rows.map(({item,index})=>itemDetails(app,item,index,stats)).join('') || `<p class="muted">${filtered.active==='unlocated' ? 'Todos os artigos disponíveis têm localização registada.' : order.items?.length ? 'Nenhum artigo nesta situação. Escolha «Todos» para voltar à lista completa.' : 'Ainda não há artigos detalhados nesta encomenda.'}</p>`}</div>
    ${moneySection(app)}
  </section>` : '';
  const attachments = app.demo ? '' : `<section class="page-section dossier-section" tabindex="-1" id="attachments">
    <div class="section-heading"><h2>Documentos</h2><span class="dossier-section-count">${documents.length} ${documents.length===1?'ficheiro':'ficheiros'}</span></div>
    ${order.can_edit && app.can('document:write') ? `<details class="quiet-form"><summary>${icon('Plus',17)}Carregar documento</summary>${form('document-upload', '<label>Ficheiro (até 15 MB)<input type="file" name="file" required></label>', 'Carregar documento')}</details>` : ''}
    ${recordList(documents, doc => `<div class="record-row" data-testid="document-${html(doc.id)}"><span><strong>${html(doc.filename)}</strong><small>${fileSize(doc.size)}</small></span>${button('document-download', 'Descarregar', 'Download', 'secondary', doc.filename, doc.id)}${order.can_edit && app.can('document:write') ? button('document-remove','Remover','Trash2','text-btn','',doc.id) : ''}</div>`, 'documentos')}
  </section>`;
  const dimensions = {...order.decision?.dimensions, operational:status?.name || 'Sem estado'};
  const meters = order.cancellation ? '' : progressMeters(order);
  if (!order.is_closed && order.blocked) dimensions.block = 'blocked';
  const stateBand = orderDecision({...order,decision:{...order.decision,dimensions}},'',true,{statesOnly:true,only:['operational',meters.includes('"received"') ? '' : 'logistics',meters.includes('"paid"') ? '' : 'finance'],meters,operationalControl:statusControl(app,order,status)});
  const advanced = order.is_closed?'':advancedDetail(app,{itemsVisible:!!articles,focus}), decision = orderDecision(order,'',true,{skipStates:true,watch:true,displayedFocus:focus,itemsVisible:!!articles,factsVisible:true});
  const notes = order.notes ? `<section class="page-section dossier-section dossier-note"><h2>Observações</h2><p class="preserve-lines" data-testid="order-notes">${html(order.notes)}</p></section>` : '';
  const tasks = taskSection(app), agreed = approvalSection(app), moves = movesSection(app);
  const context = advanced || decision || notes || tasks || agreed || moves ? `<div class="dossier-side" id="context" tabindex="-1">${notes}${agreed}${tasks}${advanced}${decision}${moves}</div>` : '';
  const stages = {
    items:articles, shipments:shipmentSection(app), payments:paymentSection(app,{showSummary:false,compactLedger:true,after:planSection(order)}), context, attachments,
    history:`<section class="page-section dossier-section trail" tabindex="-1" id="history">
      <div class="section-heading"><h2>Histórico</h2><span class="dossier-section-count">${events.length} ${events.length===1?'registo':'registos'}</span>${attemptButton || ''}</div>
      ${order.can_edit && app.can('order:note') ? `<details class="quiet-form"><summary data-testid="order-note-open">${icon('Plus',17)}Adicionar nota</summary>${form('order-note', textarea('text', 'Nova nota', '', 600).replace('rows="3"','rows="2" placeholder="O que aconteceu, com quem falou, o que ficou combinado…"') + ((app.members || []).length>1 ? select('mention','Avisar alguém',[['','Só quem acompanha'],...app.members.filter(m=>m.user_id!==app.session.user?.user_id).map(m=>[m.user_id,m.name])],'') : ''), 'Adicionar nota')}</details>` : ''}
      ${recordList(events, event => `<div class="record-row" data-testid="order-event-${html(event.id)}"><span><strong class="preserve-lines">${html(event.text)}</strong><small>${html(event.user_name)} · ${dateTime(event.at)}</small></span></div>`, 'alterações')}
    </section>`,
    data:`<section class="page-section dossier-section dossier-data" id="data" tabindex="-1">
      <div class="section-heading"><h2>Dados da encomenda</h2></div>
      <dl class="detail-grid">${info.map(([name,value,contact])=>`<div><dt>${html(name)}</dt><dd>${contact ? contactFactValue(name,value) : html(value ?? '—') || '—'}</dd></div>`).join('')}${quoteLink}${extraFacts(order)}</dl>
    </section>`
  };
  const sections = detailSections(order,Object.keys(stages).filter(key=>stages[key]),focus);
  return `<div class="order-dossier" data-testid="order-dossier">
    <div class="record-actions order-toolbar cover-bar">
      ${button('order-return',back,'ArrowLeft','text-btn','','',`aria-label="Voltar a ${back==='Painel'?'Painel':'Encomendas'}"`)}
      ${neighbours(app,order)}
      ${button('order-pdf','PDF','Download','secondary',order.id,'','aria-label="Descarregar PDF para imprimir" title="Descarregar PDF para imprimir"')}
      ${order.can_edit && !order.cancellation ? button('order-edit','Editar encomenda','SquarePen','primary') : ''}${moreActions(tools,'Ações da encomenda')}
    </div>
    <section class="order-summary dossier-cover" aria-labelledby="dossier-title">
      <div class="dossier-masthead${focus?' has-focus':''}">
        <header class="order-identity">
          <div class="dossier-id-line"><span class="sr-only">Encomenda</span><strong>${html(order.number)}</strong>${!order.is_closed && priority ? badge(priority.name,priority.tone) : ''}</div>
          <h1 id="dossier-title" data-testid="page-title">${html(orderClient(order))}</h1>
        </header>
        ${focusBand(app,order,focus,sections)}
        <div class="dossier-keys">
          ${commitment(order,app.clock.date,focus)}
          ${orderFacts(order)}
        </div>
      </div>
      <div class="decision-panel dossier-state-band" data-testid="order-status">${stateBand}</div>
    </section>
    ${flowNotices(app)}
    ${documentShortcut(app,sections)}
    <div class="dossier-body">
      ${sections.map((key,index)=>`<div class="dossier-stage${workSections.includes(key)?' dossier-work':''}" data-section="${key}"${index===0?' data-first="true"':''}>${stages[key]}</div>`).join('')}
    </div>
  </div>`;
}
