import {field,html,select} from '../ui.js';

const keys=['first_name','last_name','phone','email','company_name'];
export const blankOrderContact = () => ({first_name:'',last_name:'',phone:'',email:'',is_company:false,company_name:''});
export const orderContactName = contact => contact?.company_name || [contact?.first_name,contact?.last_name].filter(Boolean).join(' ');
export function orderContactFields(contact={}) {
  contact=contact||{};
  return `<fieldset class="wizard-inline-customer"><legend>Contacto deste pedido</legend>
    <div class="form-grid">
    ${field('order_contact_first_name','Primeiro nome',contact.first_name,'maxlength="120" autocomplete="given-name"')}
    ${field('order_contact_last_name','Último nome',contact.last_name,'maxlength="120" autocomplete="family-name"')}
    ${field('order_contact_phone','Telemóvel',contact.phone,'type="tel" maxlength="32" autocomplete="tel"')}
    ${field('order_contact_email','Email',contact.email,'type="email" maxlength="120" autocomplete="email"')}
    ${select('order_contact_company','É uma empresa?',[['no','Não'],['yes','Sim']],contact.is_company?'yes':'no','data-change="order-contact-company"')}
    ${contact.is_company?field('order_contact_company_name','Nome da empresa',contact.company_name,'required maxlength="120" autocomplete="organization"'):''}
    </div><p class="field-help">Fica neste pedido. Não altera o diretório de clientes.</p></fieldset>`;
}
export function captureOrderContact(draft, values) {
  if (!Object.hasOwn(values,'order_contact_company')) return;
  const known=draft.customer_contact || blankOrderContact();
  const next=Object.fromEntries(keys.map(key=>[key,String(values['order_contact_'+key]??known[key]??'').trim()]));
  next.is_company=values.order_contact_company==='yes';
  if (!next.is_company) next.company_name='';
  draft.customer_contact=Object.values(next).some(Boolean)?next:null;
}
export function catalogContactCopy(customer, index=null) {
  if (!customer) return null;
  const extra=index===null?null:customer.contacts?.[index];
  if (index!==null && !extra) return null;
  return {first_name:extra ? extra.name||'' : customer.first_name || (!customer.last_name && !customer.is_company ? customer.name||'' : ''),
    last_name:extra ? '' : customer.last_name || '',
    phone:extra ? extra.phone||'' : customer.phone||'', email:extra ? extra.email||'' : customer.email||'',
    is_company:customer.is_company===true,company_name:customer.is_company===true ? customer.company_name || customer.name || '' : ''};
}

export function contactDisplayRows(contact, currentName='') {
  if (!contact) return [];
  const person=[contact.first_name,contact.last_name].filter(Boolean).join(' ');
  return [['Contacto do pedido',person===currentName?'':person],['Empresa',contact.company_name===currentName?'':contact.company_name],
    ['Telemóvel',contact.phone],['Email',contact.email]].filter(([,value])=>Boolean(value));
}


export function contactFactValue(label,value) {
  const display=html(value ?? '—') || '—';
  if (typeof value!=='string') return display;
  const normalized=value.trim();
  if (label==='Telemóvel' && /^\+?[\d\s().-]+$/.test(normalized)) {
    const target=normalized.replace(/[\s().-]/g,'');
    if (/^\+?\d{6,15}$/.test(target))
      return `<a class="order-contact-link" href="tel:${target}" aria-label="Ligar para ${html(normalized)}">${display}</a>`;
  }
  if (label==='Email' && /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(normalized)) {
    const target=encodeURIComponent(normalized).replace('%40','@');
    return `<a class="order-contact-link" href="mailto:${html(target)}" aria-label="Preparar email para ${html(normalized)}">${display}</a>`;
  }
  return display;
}
