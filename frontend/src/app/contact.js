// Ligações que abrem a aplicação do dispositivo com a mensagem escrita. Quem envia é sempre a pessoa.
import {html, icon} from './ui.js';

export function mobileNumber(phone) {
  const digits = String(phone || '').replace(/[^\d+]/g,'').replace(/^00/,'+');
  if (digits.startsWith('+')) return digits.slice(1);
  return digits.length === 9 ? '351' + digits : digits;
}
export function contactLinks({phone,email,subject = '',text}, id = 'contact') {
  const say = encodeURIComponent(text), number = mobileNumber(phone), mobile = /^3519\d{8}$/.test(number) || number && !number.startsWith('351');
  const link = (href, title, symbol, key, style = 'secondary') => `<a class="btn ${style}" href="${html(href)}" ${href.startsWith('https') ? 'target="_blank" rel="noreferrer"' : ''} data-testid="${id}-${key}">${icon(symbol)}${title}</a>`;
  return `<div class="contact-links">${mobile ? link(`https://wa.me/${number}?text=${say}`,'WhatsApp','MessageSquare','whatsapp') + link(`sms:+${number}?body=${say}`,'SMS','Smartphone','sms') : ''}
    ${number && !mobile ? link(`tel:+${number}`,'Ligar','Phone','call') : ''}${email ? link(`mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(subject)}&body=${say}`,'Email','Mail','email') : ''}</div>`;
}
