const groups = {
  danger: ['order-delete','document-remove','catalog-delete','template-delete','invite-revoke','link-revoke','integration-revoke','webhook-disable','recurrence-stop','draft-clear','discard','demo-reset','order-item-remove'],
  warning: ['order-block','quote-cancel','line-return','line-replace','order-schedule','order-date','order-recurrence','import-confirm'],
  success: ['quote-convert','invite-accept','line-reserve'],
  logistics: ['order-progress','order-preparation','order-progress-fill','stock-line','stock-product','stock-retry','order-add-product','order-code-lookup','order-item-add'],
  documents: ['order-pdf','quote-pdf','document-download','order-export','catalog-export','dashboard-export','privacy-export','custom-report','workspace-backup','draft-backup','order-import','supplier-performance']
};
const byAction=new Map(Object.entries(groups).flatMap(([tone,actions])=>actions.map(action=>[action,tone])));
export function actionTone(action,value) {
  if (action==='payment-new') return value==='refund'?'warning':value==='payment'?'success':'';
  return byAction.get(action) || '';
}
const confirmed=new Set([
  'order-save-submit','status-save-submit','progress-save-submit','catalog-save-submit','quote-save-submit',
  'order-note-submit','stock-save-submit','progress-save-confirm'
]);
export function submitTone(testId) { return confirmed.has(testId) ? 'success' : ''; }
