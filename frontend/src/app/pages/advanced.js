import {isCancellationStatus} from './order-cancellation.js';
import {api,download,query} from '../api.js';
import {badge,button,field,html,select} from '../ui.js';
import {form,recordList,textField,textarea,checkbox} from './shared.js';
import {openOrderEditor,resumeWizard} from './order-editor.js';
import {capture} from './order-wizard-model.js';
import {saveDraft,readDraft,clearDraft} from './offline-draft.js';
import {dateTime,quantity} from '../model.js';

const current=app=>app.orderDetail.order;
function draftFrom(order,tenant,item=null) {
  const clean=i=>Object.fromEntries(Object.entries(i).filter(([k])=>['product_id','name','sku','ean13','supplier_id','qty','unit_price'].includes(k)));
  return {title:item?'Substituição · '+item.name:order.title,reference:item?'Substituição de '+order.number:order.reference,
    customer_id:order.customer_id,location_id:order.location_id,supplier_id:order.supplier_id,items:item?[{...clean(item),qty:item.returned_qty||1}]:order.items.map(clean),
    total:item?0:order.total,status_id:tenant.statuses.find(s=>!s.closed).id,priority_id:order.priority_id,delivery_required:order.delivery_required,
    delivery_address:order.delivery_address,delivery_completed:false,custom:order.custom};
}
export function lineControls(app,item,index) {
  const o=current(app);
  return `<small>Reservadas: ${quantity(item.reserved_qty||0)} · Devolvidas: ${quantity(item.returned_qty||0)}</small>${item.supplier_confirmation?`<small>Fornecedor: ${html({available:'Disponível',partial:'Parcial',unavailable:'Indisponível'}[item.supplier_confirmation.availability])} · ${html(item.supplier_confirmation.eta||'Sem data')}</small>`:''}${item.anomaly?`<small class="due-late">${html(item.anomaly)}</small>`:''}<div class="item-actions">${o.can_edit&&!o.is_closed?button('line-reserve','Reserva','Package','text-btn',index):''}${o.can_edit && item.delivered_qty> (item.returned_qty||0)?button('line-return','Devolução','RotateCcw','text-btn',index):''}${o.can_edit && item.returned_qty>0?button('line-replace','Substituição','Plus','text-btn',index):''}</div>`;
}
function attentionRow(flag,itemsVisible) {
  const missing = flag.kind === 'dependency' && flag.items?.length;
  const title = missing ? (missing === 1 ? '1 artigo por receber' : `${missing} artigos por receber`) : flag.reason;
  return `<article class="order-flag amber">
    <strong>${html(missing && itemsVisible ? 'Receções a confirmar' : title)}</strong>
    <p>${html(flag.action)}</p>
    ${!missing && flag.items?.length ? `<ul>${flag.items.map(item => `<li><span>${html(item.name)}</span><b>${quantity(item.missing)} por receber</b></li>`).join('')}</ul>` : ''}
  </article>`;
}
export function advancedDetail(app,{itemsVisible=false,focus=null}={}) {
  const order=current(app), flags=(order.attention||[]).filter(flag=>!(
    itemsVisible && flag.kind==='dependency' && focus?.code==='supplier' && focus.title==='Confirmar disponibilidade com o fornecedor'
  ));
  const estimate = order.estimated_delivery;
  return `${estimate ? `<div class="wizard-notice blue"><div><strong>Estimativa histórica de entrega · ${html(estimate.date)}</strong><p>${html(estimate.method)} · ${estimate.sample} entregas de referência. Não é uma data confirmada. ${estimate.behind?'Estimativa já ultrapassada.':''}</p></div></div>` : ''}
    ${flags.length ? `<section class="page-section order-flags"><h2>Acompanhamento</h2><div>${flags.map(flag=>attentionRow(flag,itemsVisible)).join('')}</div></section>` : ''}`;
}
async function showLinks(app) {
  const order=current(app), data=await api('/orders/'+order.id+'/links');
  const suppliers=[...new Map(order.items.filter(i=>i.supplier_id).map(i=>[i.supplier_id,i.supplier_name||i.supplier_id])).entries()];
  app.pop('Partilhar acompanhamento',form('link-create',select('kind','Tipo de acesso',[['customer','Cliente'],['supplier','Fornecedor']],'customer')+select('supplier_id','Fornecedor (apenas acesso de fornecedor)',[['','Selecionar'],...suppliers],'')+field('days','Validade em dias',7,'type="number" min="1" max="30" required'),'Criar ligação')+recordList(data.items,l=>`<div class="record-row"><span><strong>${l.kind==='customer'?'Cliente':'Fornecedor'}</strong><small>Expira ${dateTime(l.expires_at)}</small></span>${button('link-revoke','Revogar','X','secondary',l.id)}</div>`,'acessos'));
}
function showImport(app,result=null) {
  const rows=result?.results||[];
  const valid=rows.filter(r=>r.ok).length;
  app.pop('Importar encomendas',form('order-import',`<p>CSV UTF-8 ou Excel .xlsx, até 100 linhas. Colunas: titulo, valor, referencia, prazo (AAAA-MM-DD), estabelecimento (nome exato). Um pedido por linha, sem artigos detalhados.</p><label>Ficheiro<input type="file" name="file" accept=".csv,.xlsx" required></label>`,'Pré-visualizar')+(result?`<p>${valid} válidas · ${rows.length-valid} com erros.</p>${recordList(rows,r=>`<div class="record-row"><span>Linha ${r.row} · ${html(r.title||r.reason)}</span>${badge(r.ok?'Válida':'Erro',r.ok?'green':'red')}</div>`,'linhas')}${valid?button('import-confirm','Importar linhas válidas','Check','primary'):''}`:'' ));
}
export function bulkCandidates(list) {
  return (list?.items || []).filter(order=>order.can_edit && !order.cancellation && order.id && order.updated_at)
    .map(order=>({id:order.id,version:order.updated_at,label:order.number+' · '+order.title}));
}
export function bulkSelection(candidates, values) {
  return candidates.flatMap(({id,version},index)=>values['order_'+index]==='on' ? [{id,version}] : []);
}

export const advancedActions={
  'draft-backup'(app){capture(app,document.getElementById('order-save'));app.pop('Guardar rascunho neste dispositivo',form('draft-backup-save',field('password','Frase-passe (mínimo 12 caracteres)','','type="password" minlength="12" required autocomplete="new-password"')+'<p>Cópia cifrada durante 7 dias. Substitui o rascunho local anterior. Não é uma encomenda confirmada e só poderá ser retomada após autenticação.</p>','Guardar cópia')+button('draft-return','Voltar ao pedido','ArrowLeft','secondary'));},
  'draft-return':app=>resumeWizard(app),
  'draft-restore'(app){app.pop('Recuperar rascunho',form('draft-restore-save',field('password','Frase-passe','','type="password" required')+'<p>Recupera os dados cifrados neste dispositivo. A encomenda só será guardada depois de a confirmares online.</p>','Recuperar')+button('draft-clear','Eliminar cópia local','Trash2','secondary'));},
  'draft-clear'(app){clearDraft(app);app.dismiss();app.toast('Cópia local eliminada.');},
  'template-save-open'(app){app.pop('Guardar modelo',form('template-save',textField('name','Nome do modelo',current(app).title,80,true)+'<p>Modelo pessoal, sem nome ou morada do cliente.</p>'));},
  async 'templates-open'(app){const d=await api('/order-templates');app.pop('Modelos pessoais',recordList(d.items,t=>`<div class="record-row"><span>${html(t.name)}</span>${button('template-use','Usar','Plus','secondary',t.id)}${button('template-delete','Eliminar','Trash2','text-btn',t.id)}</div>`,'modelos'));},
  async 'template-use'(app,el){const d=await api('/order-templates/'+el.dataset.value);await openOrderEditor(app,d.template);},
  async 'template-delete'(app,el){await api('/order-templates/'+el.dataset.value,{method:'DELETE'});app.dismiss();app.toast('Modelo eliminado.');},
  'order-template':app=>openOrderEditor(app,draftFrom(current(app),app.session.tenant)),
  'line-replace':(app,el)=>openOrderEditor(app,draftFrom(current(app),app.session.tenant,current(app).items[Number(el.dataset.value)])),
  'portal-links':app=>showLinks(app),
  'link-revoke'(app,el){const id=el.dataset.value;app.confirm({title:'Revogar acesso',text:'A ligação deixará de funcionar.',label:'Revogar',run:async()=>{await api('/orders/'+current(app).id+'/links/'+id,{method:'DELETE'});app.toast('Acesso revogado.');}});},
  'line-reserve'(app,el){const o=current(app),i=Number(el.dataset.value),item=o.items[i];app.lineEdit={index:i,kind:'reserve',id:o.id,version:o.updated_at};app.pop('Reservar para este cliente',form('line-operation-save',field('qty','Quantidade reservada',item.reserved_qty||0,'type="number" min="0" max="'+Math.max(0,item.received_qty-item.delivered_qty)+'" step="any" required')+'<p class="field-help">Reserva dos artigos recebidos nesta encomenda. Não consulta stock externo.</p>'));},
  'line-return'(app,el){const o=current(app),i=Number(el.dataset.value),item=o.items[i];app.lineEdit={index:i,kind:'return',id:o.id,version:o.updated_at};app.pop('Registar devolução',form('line-operation-save',field('qty','Quantidade devolvida',1,'type="number" min="0.001" max="'+(item.delivered_qty-(item.returned_qty||0))+'" step="any" required')+textField('reason','Motivo','',300,true)+'<p class="field-help">Não executa reembolso nem cria uma substituição automaticamente.</p>'));},
  'order-recurrence'(app){app.pop('Criar encomenda recorrente',form('recurrence-save',field('next_on','Primeira criação',app.clock.date,'type="date" required')+field('interval_days','Repetir a cada (dias)',30,'type="number" min="1" max="365" required')+field('lead_days','Prazo após criação (dias)',7,'type="number" min="0" max="365" required')+'<p>Cria novos pedidos a partir dos dados atuais enquanto a rotina estiver ativa. Não cobra nem encomenda automaticamente ao fornecedor.</p>'));},
  async 'recurrences'(app){const data=await api('/recurrences');app.pop('Encomendas recorrentes',recordList(data.items,r=>`<div class="record-row"><span><strong>${html(r.title)}</strong><small>Próxima: ${html(r.next_on)} · a cada ${r.interval_days} dias ${r.last_error?' · '+html(r.last_error):''}</small></span>${r.active?button('recurrence-stop','Pausar','X','secondary',r.id):badge('Pausada','neutral')}</div>`,'rotinas'));},
  async 'recurrence-stop'(app,el){await api('/recurrences/'+el.dataset.value,{method:'DELETE'});app.dismiss();app.toast('Rotina pausada.');},
  'order-import'(app){app.importBatch=null;showImport(app);},
  async 'import-confirm'(app,el){const b=app.importBatch;if(!b)return;el.disabled=true;try{const f=new FormData();f.append('file',b.file);f.append('confirm','true');f.append('digest',b.digest);f.append('batch',b.batch);const d=await api('/import/orders',{method:'POST',form:f});app.importBatch=null;await app.reload();app.pop('Resultado da importação',recordList(d.results,r=>`<div class="record-row"><span>Linha ${r.row} · ${html(r.number||r.reason)}</span>${badge(r.ok?'Criada':'Erro',r.ok?'green':'red')}</div>`,'linhas'));}finally{el.disabled=false;}},
  'order-bulk'(app) {
    if (app.ui.page!=='encomendas' || !app.can('order:assign')) return;
    const items=bulkCandidates(app.orderList), statuses=app.session.tenant.statuses.filter(s=>!isCancellationStatus(s));
    app.bulkEdit=null;
    if (!items.length || !statuses.length) {
      app.pop('Alterar estados em massa','<p>Não há encomendas elegíveis ou estados disponíveis nesta página.</p>');
      return;
    }
    app.bulkEdit={items,statuses:statuses.map(s=>s.id)};
    const scope='<p class="field-help">A seleção inclui apenas encomendas editáveis desta página. Nada muda até aplicares o novo estado.</p>';
    const controls=items.length>1 ? '<div class="heading-actions">'+button('bulk-mark','Selecionar esta página','','secondary','yes')+
      button('bulk-mark','Desmarcar todas','','text-btn','no')+'</div>' : '';
    app.pop('Alterar estados em massa',form('bulk-save',select('status_id','Novo estado',statuses.map(s=>[s.id,s.name]),statuses[0].id)+
      scope+controls+items.map((o,index)=>checkbox('order_'+index,o.label,false,'data-bulk-entry')).join(''),'Aplicar aos selecionados'));
  },
  'bulk-mark'(app,el) {
    const form=el.closest('#bulk-save'), value=el.dataset.value;
    if (!form || !app.bulkEdit || app.ui.page!=='encomendas' || !app.can('order:assign') || !['yes','no'].includes(value)) return;
    for (const input of form.querySelectorAll('input[data-bulk-entry]:not(:disabled)')) {
      if (input.checked===(value==='yes')) continue;
      input.checked=value==='yes';
      input.dispatchEvent(new Event('change',{bubbles:true}));
    }
  },
  async 'shift-summary'(app){const data=await api('/shift-summary');app.pop('Passagem de turno',`<label>Resumo<textarea rows="14" readonly>${html(data.text)}</textarea></label>`);},
  'custom-report'(app){const fields=[['number','Número'],['title','Título'],['customer_name','Cliente'],['location_name','Estabelecimento'],['status_name','Estado'],['due_date','Prazo'],['total','Valor'],['assignee_name','Responsável'],['paid','Recebido']];app.pop('Relatório personalizado',form('report-save',fields.map(([id,label])=>checkbox('col_'+id,label,true)).join('')+select('period','Filtro',[['','Todas'],['open','Em aberto'],['late','Em atraso'],['stale','Sem atividade'],['blocked','Bloqueadas']],'')+select('location','Estabelecimento',[['','Todos'],...app.session.tenant.locations.map(l=>[l.id,l.name])],'')+'<p class="field-help">Exporta até 5 000 encomendas, segundo os filtros.</p>','Exportar CSV'));},
  'workspace-backup':()=>download('/workspace/backup','cais-export.json'),
  async 'workspace-audit'(app){const d=await api('/workspace/audit');app.pop('Auditoria de operações',recordList(d.items,e=>`<div class="record-row"><span><strong>${html(e.text||e.kind)}</strong><small>${html(e.user_name||'Sistema')} · ${dateTime(e.at)}</small></span></div>`,'eventos'));}
};
export const advancedForms={
  async 'draft-backup-save'(app,el,data){const w=app.orderWizard;await saveDraft(app,data.password,w.draft,w.quote,w.requestId);resumeWizard(app);app.toast('Rascunho cifrado guardado.');},
  async 'draft-restore-save'(app,el,data){const r=await readDraft(app,data.password);await openOrderEditor(app,r.draft,r.quote);if(r.requestId)app.orderWizard.requestId=r.requestId;},
  async 'template-save'(app,el,data){await api('/orders/'+current(app).id+'/template',{method:'POST',body:{name:data.name}});app.dismiss();app.toast('Modelo guardado.');},
  async 'link-create'(app,el,data){const d=await api('/orders/'+current(app).id+'/links',{method:'POST',body:{kind:data.kind,supplier_id:data.supplier_id||null,days:Number(data.days)}});const url=new URL(location.href);url.hash='portal/'+d.token;app.pop('Ligação criada',`<p>Partilhe apenas com o destinatário. A ligação é apresentada uma única vez.</p><label>Ligação<input readonly value="${html(url.href)}"></label><p>Expira: ${dateTime(d.expires_at)}</p>`);},
  async 'line-operation-save'(app,el,data){const l=app.lineEdit;await api('/orders/'+l.id+'/line-operation',{method:'POST',body:{index:l.index,kind:l.kind,version:l.version,qty:Number(data.qty),reason:data.reason||''}});app.dismiss();await app.reload();app.toast('Artigo atualizado.');},
  async 'recurrence-save'(app,el,data){await api('/orders/'+current(app).id+'/recurrence',{method:'POST',body:{next_on:data.next_on,interval_days:Number(data.interval_days),lead_days:Number(data.lead_days)}});app.dismiss();app.toast('Encomenda recorrente configurada.');},
  async 'order-import'(app,el){const file=el.elements.file.files[0],f=new FormData();f.append('file',file);const d=await api('/import/orders',{method:'POST',form:f});app.importBatch={file,digest:d.digest,batch:crypto.randomUUID()};showImport(app,d);},
  async 'bulk-save'(app,el,data) {
    const batch=app.bulkEdit;
    if (!batch || app.ui.page!=='encomendas' || !app.can('order:assign')) return;
    const orders=bulkSelection(batch.items,data);
    if (!orders.length) throw Error('Seleciona pelo menos uma encomenda desta página.');
    if (!batch.statuses.includes(data.status_id)) throw Error('Escolhe um estado disponível.');
    const d=await api('/orders/bulk-status',{method:'POST',body:{orders,status_id:data.status_id}});
    app.bulkEdit=null;
    await app.reload();
    app.pop('Resultado das alterações',recordList(d.results,r=>`<div class="record-row"><span>${html(batch.items.find(o=>o.id===r.id)?.label||'Encomenda')} · ${html(r.reason||'Atualizada')}</span>${badge(r.ok?'OK':'Erro',r.ok?'green':'red')}</div>`,'alterações'));
  },
  async 'report-save'(app,el,data){const columns=Object.keys(data).filter(k=>k.startsWith('col_')&&data[k]==='on').map(k=>k.slice(4)).join(',');if(!columns)throw Error('Selecione colunas.');await download('/reports/orders'+query({columns,period:data.period,location:data.location}),'relatorio.csv');app.dismiss();}
};
