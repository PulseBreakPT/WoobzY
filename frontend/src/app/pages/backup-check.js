import {button,html} from '../ui.js';
import {inspectBackupText,MAX_BACKUP_SIZE} from './backup-inspector.js';
export {inspectBackup,inspectBackupText,MAX_BACKUP_SIZE} from './backup-inspector.js';

const inputs=new WeakMap();

function inspectFileInBackground(file,signal) {
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL('./backup-check.worker.js',import.meta.url),{type:'module'});
    let timer, finished=false;
    const abort=()=>finish(reject,signal.reason);
    function finish(callback,value) {
      if (finished) return;
      finished=true;
      clearTimeout(timer);
      signal.removeEventListener('abort',abort);
      worker.terminate();
      callback(value);
    }
    worker.onmessage=event=>finish(resolve,event.data);
    worker.onerror=event=>{event.preventDefault();finish(reject,event);};
    worker.onmessageerror=event=>finish(reject,event);
    signal.addEventListener('abort',abort,{once:true});
    timer=setTimeout(()=>finish(reject,new Error('A verificação demorou demasiado.')),30_000);
    try {worker.postMessage(file);}
    catch (error) {finish(reject,error);}
  });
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
    inputs.get(input)?.abort();
    const controller=new AbortController(), {signal}=controller;
    inputs.set(input,controller);
    input.value='';
    const current=()=>!signal.aborted && input.isConnected && inputs.get(input)===controller && app.can('settings:manage');
    const dialog=input.closest('dialog');
    const observer=dialog&&typeof MutationObserver==='function'?new MutationObserver(()=>{
      if (!input.isConnected || !dialog.open) controller.abort();
    }):null;
    observer?.observe(dialog,{childList:true,subtree:true,attributes:true,attributeFilter:['open']});
    const read=async()=>{const text=await file.text();return current()?inspectBackupText(text):null;};
    try {
      if (file.size>MAX_BACKUP_SIZE) {
        output.textContent='O ficheiro ultrapassa 20 MB e não foi lido.';
        return;
      }
      output.textContent='A verificar o ficheiro neste dispositivo…';
      let report;
      if (typeof Worker==='function') {
        try {report=await inspectFileInBackground(file,signal);}
        catch {if (current()) report=await read();}
      } else report=await read();
      if (report && current()) output.innerHTML=backupReport(report);
    } catch {
      if (current()) output.innerHTML=backupReport({readable:false,reason:'Não foi possível ler o ficheiro neste dispositivo.'});
    } finally {
      observer?.disconnect();
      if (inputs.get(input)===controller) inputs.delete(input);
    }
  }
};
