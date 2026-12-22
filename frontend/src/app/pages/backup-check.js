import {button,html} from '../ui.js';
import {inspectBackupText,MAX_BACKUP_SIZE} from './backup-inspector.js';
export {inspectBackup,inspectBackupText,MAX_BACKUP_SIZE} from './backup-inspector.js';

const inputs=new WeakMap();

function inspectFileInBackground(file) {
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL('./backup-check.worker.js',import.meta.url),{type:'module'});
    let timer;
    function finish(callback,value) {
      clearTimeout(timer);
      worker.terminate();
      callback(value);
    }
    worker.onmessage=event=>finish(resolve,event.data);
    worker.onerror=event=>{event.preventDefault();finish(reject,event);};
    worker.onmessageerror=event=>finish(reject,event);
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
    const token=Symbol();
    inputs.set(input,token);
    input.value='';
    if (file.size>MAX_BACKUP_SIZE) {
      output.textContent='O ficheiro ultrapassa 20 MB e não foi lido.';
      return;
    }
    output.textContent='A verificar o ficheiro neste dispositivo…';
    let report;
    try {
      if (typeof Worker==='function') {
        try {report=await inspectFileInBackground(file);}
        catch {if (input.isConnected && inputs.get(input)===token) report=inspectBackupText(await file.text());}
      } else report=inspectBackupText(await file.text());
    }
    catch {report={readable:false,reason:'Não foi possível ler o ficheiro neste dispositivo.'};}
    if (input.isConnected && inputs.get(input)===token && app.can('settings:manage')) output.innerHTML=backupReport(report);
  }
};
