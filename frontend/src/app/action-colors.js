const groups = {
  danger: ['order-delete','document-remove','catalog-delete','template-delete','invite-revoke','link-revoke','integration-revoke','webhook-disable','recurrence-stop','draft-clear','discard','demo-reset','order-item-remove'],
  warning: ['order-block','quote-cancel','flow-return','ship-fail','ship-extend','flow-reopen','order-schedule','order-date','order-recurrence','import-confirm'],
  success: ['quote-convert','invite-accept','line-reserve','order-complete-open']
};
const byAction=new Map(Object.entries(groups).flatMap(([tone,actions])=>actions.map(action=>[action,tone])));
export function actionTone(action,value) {
  if (action==='payment-new') return value==='refund'?'warning':value==='payment'?'success':'';
  return byAction.get(action) || '';
}
const confirmed=new Set([
  'order-save-submit','status-save-submit','progress-save-submit','catalog-save-submit','quote-save-submit',
  'order-note-submit','order-complete-submit','stock-save-submit','progress-save-confirm'
]);
export function submitTone(testId) { return confirmed.has(testId) ? 'success' : ''; }
