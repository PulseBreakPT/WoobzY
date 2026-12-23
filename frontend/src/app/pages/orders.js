import {orderDamageActions,orderDamageForms} from './order-damage.js';
import {html} from '../ui.js';
import {form,textField} from './shared.js';
import {orderCompletionActions,orderCompletionForms} from './order-completion.js';
import {orderContactActions,orderContactForms} from './order-contact-attempt.js';
import {orderCargoActions,orderCargoForms} from './order-cargo.js';
import {orderSummaryActions} from './order-summary.js';
import {orderCancellationActions,orderCancellationForms} from './order-cancellation.js';
import {orderCommunicationActions} from './order-communication.js';
import {api, download, query} from '../api.js';
import {orderList,removeFilter,submittedPeriod} from './order-list.js';
import {editorActions, editorChanges, editorInputs, saveOrder} from './order-editor.js';
import {saveStatus, statusChooser} from './order-workflow.js';
import {previewItems} from './fulfilment.js';
import {orderDetail} from './order-detail.js';
import {countPrepared, hasPreparation, preparationDialog, preparationLines, togglePreparationView} from './order-preparation.js';
import {changeLineFilter} from './order-line-filter.js';
import {fillProgress,previewProgress,progressForm,progressShortcuts,validateProgressDraft} from './order-progress-editor.js';
import {commercialActions,commercialForms,previewPayment,quoteList,quoteDetail} from './commercial.js';
import {advancedActions,advancedForms} from './advanced.js';
import {clientOrderActions,clientOrderChanges,clientOrderForms} from './order-client.js';
import {flowActions,flowChanges,flowForms,flowInputs} from './order-flow.js';

const state = app => app.orderFilters ??= {q: '', period: '', status: '', priority: '', assignee: '', due_from: '', due_to: '', sort: 'due', offset: 0};
export default {
  async load(app, current) {
    const [id,quote] = app.ui.params;
    if (id==='orcamentos') {
      const result = await api(quote ? '/quotes/'+encodeURIComponent(quote) : '/quotes'+query(app.quoteFilters || {}));
      if (current()) app[quote ? 'quoteDetail' : 'quoteList'] = result;
    } else if (id) {
      const result = await api('/orders/'+encodeURIComponent(id));
      if (current()) {
        if (app.orderLineFilter?.id!==id) delete app.orderLineFilter;
        app.orderDetail = result;
      }
    } else {
      const result = await api('/orders'+query({...state(app),limit:30}));
      if (!current()) return;
      app.orderList = result;
      app.openCount = result.counts.open;
    }
  },
  view: app => app.ui.params[0]==='orcamentos' ? (app.ui.params[1]?quoteDetail(app):quoteList(app)) : app.ui.params[0] ? orderDetail(app) : orderList(app, state(app)),
  actions: {
    ...editorActions,
    ...commercialActions,
    ...advancedActions,
    ...flowActions,
    ...clientOrderActions,
    ...orderCommunicationActions,
    ...orderCancellationActions,
    ...orderCompletionActions,
    ...orderContactActions,
    ...orderDamageActions,
    ...orderSummaryActions,
    ...orderCargoActions,
    'status-choose': statusChooser,
    'order-line-filter': changeLineFilter,
    'order-preparation'(app,el) {
      const order=app.orderDetail?.order;
      if (!order || order.id!==el.dataset.value || order.id!==app.ui.params[0] || !order.can_edit || !app.can('order:update')) return;
      const lines=preparationLines(order);
      if (hasPreparation(lines)) app.pop('Lista de preparação',preparationDialog(order,lines,app.clock?.date),'state-dialog');
    },
    'order-inspect'(app,el) {
      const order=app.orderList?.items.find(order=>order.id===el.dataset.value);
      if (order) app.pop('Progresso dos artigos',previewItems(order),'state-dialog');
    },
    'order-inspect-open'(app,el) {
      const row=app.host.querySelector(`[data-testid="order-row-${CSS.escape(el.dataset.value)}"]`);
      app.dismiss();
      row?.click();
    },
    'toggle-filters'(app,el) {
      const fields = el.form.querySelector('#order-fields');
      fields.hidden = !fields.hidden;
      el.setAttribute('aria-expanded',String(!fields.hidden));
    },
    'order-period'(app,el) {
      const current=state(app);
      const query=el.closest('.order-controls')?.querySelector('input[name=q]')?.value;
      Object.assign(current,{period:el.dataset.value,q:query ?? current.q,offset:0});
      return app.reload();
    },
    'order-unfilter': (app,el) => {
      app.orderFilters=removeFilter(state(app),el.dataset.value);
      return app.reload();
    },
    'order-reset': app => { delete app.orderFilters; delete app.orderParty; return app.reload(); },
    'order-page': (app, el) => { state(app).offset = Number(el.dataset.value); return app.reload(); },
    'order-export': app => download('/export/orders.csv' + query(state(app)), 'encomendas.csv'),
    'order-progress'(app,el) {
      const index=Number(el.dataset.value), order=app.orderDetail?.order, item=order?.items?.[index];
      if (!item || order.id!==app.ui.params[0] || !order.can_edit || order.is_closed || !app.can('order:update')) return;
      const total=Number(item.qty), pickup=order.delivery_required===false;
      const previous={received_qty:Number(item.received_qty ?? 0),delivered_qty:Number(item.delivered_qty ?? 0)};
      app.progressEdit={id:order.id,index,version:order.updated_at,total,previous,pickup,returned:Number(item.returned_qty ?? 0),
        shortcuts:progressShortcuts(total,previous.received_qty,previous.delivered_qty)};
      app.pop(pickup?'Receção e levantamento':'Receção e entrega',progressForm(item,pickup));
    },
    'order-storage-position'(app,el) {
      const index=Number(el.dataset.value), order=app.orderDetail?.order, item=order?.items?.[index];
      if (!item || order.id!==app.ui.params[0] || !order.can_edit || order.is_closed || order.cancellation || !app.can('order:update')) return;
      const available=Number(item.received_qty)>Number(item.delivered_qty);
      if (!available && !item.storage_position) return;
      app.storagePositionEdit={id:order.id,index,version:order.updated_at,removeOnly:!available};
      if (!available) {
        app.pop('Remover última localização',form('storage-position-save',
          `<p><strong>${html(item.name)}</strong></p><p>Última localização registada: ${html(item.storage_position)}</p><p class="field-help">Não há unidades disponíveis neste momento. Remover a referência não altera quantidades, stock nem reservas.</p>`,'Remover localização'));
        return;
      }
      app.pop('Localização interna do artigo',form('storage-position-save',
        `<p><strong>${html(item.name)}</strong></p>`+textField('position','Corredor, estante ou posição',item.storage_position || '',100)+
        '<p class="field-help">Use uma referência que a equipa reconheça. Deixe em branco para remover. Não altera stock nem reservas.</p>'));
    },
    'order-progress-fill': fillProgress,
    'preparation-toggle': togglePreparationView,
    'document-remove'(app,el) { app.confirm({title:'Remover documento',text:'Remover este ficheiro da encomenda?',label:'Remover',run:async()=>{await api('/documents/'+el.dataset.id,{method:'DELETE'}); await app.reload();}}); },
    'document-download': (app, el) => download('/documents/' + el.dataset.id + '/download', el.dataset.value),
    'order-delete'(app, el) { app.confirm({title: 'Eliminar encomenda', text: 'A encomenda deixará de aparecer nas listas. Confirmar?', label: 'Eliminar', run: async () => { await api('/orders/' + el.dataset.id, {method: 'DELETE'}); await app.go('encomendas'); }}); }
  },
  changes: {
    ...editorChanges,
    ...flowChanges,
    ...clientOrderChanges,
    'order-sort': (_,input) => input.form.requestSubmit(),
    'preparation-check': countPrepared,
    'payment-preview': previewPayment,
    'status-select': (_,input) => { input.form.querySelector('[type=submit]').disabled=false; }
  },
  inputs: {...editorInputs,...flowInputs,'progress-preview':previewProgress,'payment-preview':previewPayment},
  forms: {
    ...commercialForms,
    ...advancedForms,
    ...clientOrderForms,
    ...flowForms,
    ...orderCancellationForms,
    ...orderCompletionForms,
    ...orderContactForms,
    ...orderCargoForms,
    ...orderDamageForms,
    'order-filter': (app, el, data) => {
      if (data.due_from && data.due_to && data.due_from > data.due_to) {
        el.querySelector('#order-fields').hidden = false;
        el.querySelector('.filter-options').setAttribute('aria-expanded','true');
        throw new Error('A data inicial não pode ser posterior à data final. Reveja «Data prevista desde» e «Data prevista até».');
      }
      const selection=state(app);
      Object.assign(selection, data, {period:submittedPeriod(selection.period, data.period),offset:0}); return app.reload();
    },
    'status-save': saveStatus,
    'order-save': saveOrder,
    async 'storage-position-save'(app,el,data) {
      const edit=app.storagePositionEdit;
      if (!edit || edit.id!==app.ui.params[0] || !app.orderDetail?.order.can_edit || !app.can('order:update')) return;
      await api('/orders/'+encodeURIComponent(edit.id)+'/storage-position',{method:'POST',
        body:{index:edit.index,position:edit.removeOnly?'':(data.position || ''),expected_updated_at:edit.version}});
      app.dismiss(); await app.reload(); app.toast(edit.removeOnly?'Última localização removida.':'Localização interna atualizada.');
    },
    async 'progress-save'(app,el,data) {
      const p=app.progressEdit;
      if (!p || p.id!==app.ui.params[0] || p.id!==app.orderDetail?.order.id)
        throw new Error('Abra novamente o artigo para confirmar as quantidades.');
      const values=validateProgressDraft(p.total,data,p.returned);
      const result=await api(`/orders/${encodeURIComponent(p.id)}/progress`, {method:'POST',
        body:{index:p.index,...values,expected_updated_at:p.version}});
      app.dismiss(); await app.reload(); app.toast(result?.changed===false?'Nenhuma alteração às quantidades.':'Quantidades atualizadas.');
    },
    async 'document-upload'(app,el) { const data=new FormData(el); await api(`/orders/${app.orderDetail.order.id}/documents`,{method:'POST',form:data}); await app.reload(); app.toast('Documento carregado.'); },
    async 'order-note'(app, el, data) { if (!data.text.trim()) throw new Error('Escreva uma nota.'); await api(`/orders/${app.orderDetail.order.id}/notes`, {method: 'POST', body: {text: data.text, mentions: data.mention ? [data.mention] : []}}); await app.reload(); app.toast('Nota adicionada.'); }
  }
};