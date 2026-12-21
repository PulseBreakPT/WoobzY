import {button,html} from '../ui.js';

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
const inputs=new WeakMap();

function orderQuantityIssues(orders) {
  let invalidLines=0, affectedOrders=0;
  for (const order of orders) {
    // Older exports may omit progression fields. Mirror the defaults for legacy
    // order lines without treating explicitly invalid values as omitted.
    if (!Array.isArray(order.items)) continue;
    let invalid=0;
    for (const item of order.items) {
      if (!isObject(item)) {invalid++; continue;}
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
  const {invalidLines,affectedOrders}=orderQuantityIssues(data.collections.orders);
  if (invalidLines) warnings.push(`Quantidades incompatíveis: ${invalidLines} ${invalidLines===1?'linha':'linhas'} em ${affectedOrders} ${affectedOrders===1?'encomenda':'encomendas'}. Revê as receções, entregas, reservas e devoluções antes de usar a cópia.`);
  return {readable:true,counts,warnings};
}

export function inspectBackupText(text) {
  try {return inspectBackup(JSON.parse(text.replace(/^\uFEFF/,'')));}
  catch {return {readable:false,reason:'Não foi possível ler o JSON. Confirme se selecionaste a cópia correta.'};}
}

export function backupReport(summary) {
  if (!summary.readable) return `<p><strong>Cópia não verificada.</strong> ${html(summary.reason)}</p>
    ${summary.invalid?.length ? `<ul>${summary.invalid.map(name=>`<li>${html(name)}</li>`).join('')}</ul>` : ''}`;
  return `<p><strong>Estrutura legível${summary.warnings.length?' com avisos':''}.</strong></p>
    ${summary.warnings.length ? `<ul>${summary.warnings.map(w=>`<li>${html(w)}</li>`).join('')}</ul>` : ''}
    <dl class="detail-grid">${summary.counts.map(([name,total])=>`<div><dt>${html(name)}</dt><dd>${total}</dd></div>`).join('')}</dl>
    <p class="field-help">Isto não comprova autenticidade, não testa o restauro e não recupera anexos ou credenciais.</p>`;
}

export const backupCheckActions={
  'workspace-backup-check'(app) {
    if (!app.can('settings:manage')) return;
    app.pop('Verificar cópia lógica',`<div data-testid="backup-check-dialog">
      <p>Seleciona o JSON exportado pelo Cais. O ficheiro é lido só neste dispositivo, sem enviar, importar ou alterar nada.</p>
      <label>Cópia lógica (JSON, até 20 MB)<input type="file" accept=".json,application/json" data-change="backup-check-file" data-testid="backup-check-file"></label>
      <div role="status" aria-live="polite" data-testid="backup-check-result"></div>
      <div class="actions">${button('close','Fechar','','secondary')}</div>
    </div>`,'state-dialog');
  }
};

export const backupCheckChanges={
  async 'backup-check-file'(app,input) {
    if (!app.can('settings:manage')) return;
    const file=input.files?.[0], output=input.closest('[data-testid="backup-check-dialog"]')?.querySelector('[data-testid="backup-check-result"]');
    if (!file || !output) return;
    const token=Symbol();
    inputs.set(input,token);
    input.value='';
    if (file.size>MAX_BACKUP_SIZE) {
      output.textContent='O ficheiro ultrapassa 20 MB e não foi lido.';
      return;
    }
    output.textContent='A verificar o ficheiro neste dispositivo…';
    let report;
    try {report=inspectBackupText(await file.text());}
    catch {report={readable:false,reason:'Não foi possível ler o ficheiro neste dispositivo.'};}
    if (input.isConnected && inputs.get(input)===token && app.can('settings:manage')) output.innerHTML=backupReport(report);
  }
};
