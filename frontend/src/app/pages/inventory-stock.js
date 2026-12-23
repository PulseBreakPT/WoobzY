import {api, ApiError, query} from '../api.js';
import {dateTime, quantity} from '../model.js';
import {button, field, html, loading, select} from '../ui.js';
import {form} from './shared.js';

const movementNames = {receive:'Entrada em stock',adjust_out:'Saída de stock',reserve:'Reserva',release:'Libertação de reserva',arrive:'Chegou para encomenda',unarrive:'Receção corrigida',commit:'Reservado para encomenda',uncommit:'Reserva retirada',
  issue:'Entregue ao cliente',unissue:'Entrega corrigida',return_in:'Devolução do cliente',loss:'Perda ou dano',count_in:'Acerto de contagem (+)',count_out:'Acerto de contagem (−)',transfer_out:'Transferido para outro local',transfer_in:'Recebido de outro local'};
const labels = [['on_hand','Físico'],['reserved','Reservado'],['available','Disponível']];
const unavailable = '<p class="field-help">O stock partilhado não está disponível nesta instalação ou para este estabelecimento.</p>';

export function inventoryQuantity(value) {
  const raw = String(value ?? '').trim().replace(',','.');
  if (!/^\d{1,9}(?:\.\d{1,3})?$/.test(raw)) return null;
  const amount = Number(raw);
  return amount > 0 ? amount : null;
}

function allowedMoves(current,line) {
  if (!line) return current?.can_manage===true ? ['receive','adjust_out'] : [];
  return [...(current?.can_reserve===true?['reserve']:[]), ...(current?.can_release===true?['release']:[])];
}

function count(value) {
  const n = value === null || value === undefined || value === '' ? NaN : Number(value);
  return Number.isFinite(n) && n >= 0 ? quantity(n) : '—';
}

export function inventoryView(current, line = false) {
  if (!current || current.enabled===false || current.supported===false ||
      !labels.every(([key])=>current[key]!==undefined)) return unavailable;
  const kinds = allowedMoves(current,line);
  const recent = current.movements ?? current.recent_movements ?? current.recent;
  const rows = Array.isArray(recent) ? recent.slice(0,10) : [];
  return `<dl class="stock-balances" aria-label="Quantidades de stock">
      ${[...labels,...(line?[['line_reserved','Reservado para este artigo']]:[])].map(([key,title])=>
        `<div data-ink="${Number(current[key])>0 ? (key==='available'?'green':key==='on_hand'?'blue':'amber') : 'neutral'}"><dt>${title}</dt><dd>${count(current[key])}</dd></div>`).join('')}
    </dl>
    ${kinds.length ? form('stock-save',`<div class="form-grid">
      ${select('kind','Movimento',kinds.map(key=>[key,movementNames[key]]),kinds[0])}
      ${field('quantity','Quantidade','','type="text" inputmode="decimal" maxlength="13" autocomplete="off" required')}
    </div><p class="field-help">Use até três casas decimais. O Cais confirma o stock antes de guardar.</p>`,'Registar movimento') : ''}
    <details class="stock-recent" ${rows.length?'':'hidden'}><summary>Movimentos recentes</summary>
      <ol>${rows.map(m=>`<li><strong>${html(Object.hasOwn(movementNames,m.kind)?movementNames[m.kind]:'Movimento')}</strong> · ${count(m.quantity)}
        <small>${html([m.note,m.by,m.at ? dateTime(m.at) : ''].filter(Boolean).join(' · '))}</small></li>`).join('')}</ol>
    </details>`;
}

function panel(state) {
  const region = document.getElementById('stock-live');
  return region?.dataset.stockToken === state.token ? region : null;
}
async function load(app,state,keepFocus=false) {
  const region = panel(state);
  if (!region) return;
  const sequence = ++state.sequence;
  state.current = null;
  if (!state.location) {
    region.removeAttribute('aria-busy');
    region.innerHTML = '<p class="field-help">Escolha um estabelecimento para consultar o stock.</p>';
    return;
  }
  region.setAttribute('aria-busy','true');
  region.innerHTML = loading();
  try {
    const data = await api('/inventory/'+encodeURIComponent(state.product)+query({
      location_id:state.location,order_id:state.order,line_id:state.line
    }));
    if (!panel(state) || sequence !== state.sequence) return;
    state.current = data;
    region.innerHTML = inventoryView(data,!!state.line);
  } catch (error) {
    if (!panel(state) || sequence !== state.sequence) return;
    region.innerHTML = error.status===404 ? unavailable : `<p class="field-help" role="status">${html(error.message || 'Não foi possível consultar o stock.')}</p>${button('stock-retry','Tentar novamente','RotateCcw')}`;
  } finally {
    if (panel(state) && sequence===state.sequence) {
      region.removeAttribute('aria-busy');
      if (keepFocus) region.focus({preventScroll:true});
    }
  }
}

function open(app,{product,name,locations,order='',line=''}) {
  const state = app.inventoryStock = {
    product,order,line,locations,location:locations.length===1 ? locations[0].id : '',
    sequence:0,token:crypto.randomUUID(),current:null
  };
  app.pop(line?'Stock e reserva':'Stock do produto',`
    <p class="state-caption"><strong>${html(name)}</strong></p>
    <p class="field-help">A receção, a entrega e a devolução de encomendas já mexem no stock sozinhas. Use este formulário só para acertos manuais.</p>
    ${line ? `<p class="field-help">Estabelecimento: <strong>${html(locations[0].name)}</strong></p>` :
      locations.length ? select('stock_location','Estabelecimento',[['','Escolher estabelecimento'],...locations.map(l=>[l.id,l.name])],state.location,'data-change="stock-location"') :
        '<p class="field-help">Não há estabelecimentos disponíveis para consultar stock.</p>'}
    <p id="stock-feedback" role="status"></p><div id="stock-live" data-stock-token="${state.token}" tabindex="-1">${locations.length?'':unavailable}</div>
  `,'stock-dialog');
  if (locations.length) return load(app,state);
}
export default {
  actions:{
    'stock-product'(app,el) {
      if (app.session.tenant.shared_inventory!==true) return;
      const item = (app.ui.page==='stock' ? app.stock : app.catalog?.produtos)?.items.find(i=>i.id===el.dataset.id);
      if (!item) return;
      const {tenant,user,role} = app.session;
      const locations = (tenant.locations || []).filter(l=>role!=='member'||!user.location_ids?.length||user.location_ids.includes(l.id));
      return open(app,{product:item.id,name:item.name,locations});
    },
    'stock-line'(app,el) {
      if (app.session.tenant.shared_inventory!==true) return;
      const o = app.orderDetail?.order, item = o?.items?.find(i=>i.line_id===el.dataset.id);
      if (!o?.location_id || !item?.product_id) return;
      const location = app.session.tenant.locations?.find(l=>l.id===o.location_id) ||
        {id:o.location_id,name:o.location_name || 'Estabelecimento da encomenda'};
      return open(app,{product:item.product_id,name:item.name,locations:[location],order:o.id,line:item.line_id});
    },
    'stock-retry'(app) {
      const current = app.inventoryStock;
      if (current) return load(app,current,true);
    }
  },
  changes:{
    'stock-location'(app,el) {
      const current = app.inventoryStock;
      if (!current || !panel(current) || !['',...current.locations.map(l=>l.id)].includes(el.value)) return;
      current.location = el.value;
      document.getElementById('stock-feedback').textContent = '';
      return load(app,current);
    }
  },
  forms:{
    async 'stock-save'(app,el,data) {
      const state = app.inventoryStock;
      if (!state?.current || !panel(state)?.contains(el)) return;
      const allowed = allowedMoves(state.current,!!state.line).includes(data.kind);
      if (!allowed) throw new ApiError(403,'Este movimento não está disponível para a sua função.');
      const amount = inventoryQuantity(data.quantity);
      if (amount === null) throw new ApiError(422,'Indique uma quantidade positiva com até três casas decimais.');
      const body = {location_id:state.location,quantity:amount,kind:data.kind,...(state.line?{order_id:state.order,line_id:state.line}:{})};
      const pending = app.inventoryPending ??= new Map();
      const key = JSON.stringify([state.product,body]);
      if (!pending.has(key)) pending.set(key,crypto.randomUUID());
      const locationSelect = document.querySelector('select[name=stock_location]');
      if (locationSelect) locationSelect.disabled = true;
      el.querySelector('button[type=submit]').disabled = true;
      try {
        await api('/inventory/'+encodeURIComponent(state.product)+'/movement',{method:'POST',body:{...body,request_id:pending.get(key)}});
        pending.delete(key);
        if (!panel(state)) return;
        document.getElementById('stock-feedback').textContent = 'Movimento registado.';
        await load(app,state,true);
      } catch (error) {
        if (error.status>=400 && error.status<500) pending.delete(key);
        if (!panel(state)) return;
        if (error.status===404) {
          state.current=null;
          panel(state).innerHTML=unavailable;
          return;
        }
        throw error;
      } finally {
        if (locationSelect?.isConnected) locationSelect.disabled = false;
        if (el.isConnected) el.querySelector('button[type=submit]').disabled = false;
      }
    }
  }
};
