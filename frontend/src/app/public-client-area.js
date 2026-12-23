// Página pública aberta pela ligação pessoal do cliente.
import {BACKEND_URL} from './backend-url.js';
import {bootClose} from '../boot.js';
import {html} from './ui.js';
import {saveBlob} from './api.js';
import {mountClientArea} from './client-area.js';

export function mountPublicClientArea(root, token) {
  bootClose();
  document.title = 'Área do cliente';
  root.innerHTML = `<div class="portal"><header class="portal-top"><p class="eyebrow" id="client-company">Área do cliente</p><h1 id="client-title">A abrir…</h1><p class="portal-lead" id="client-lead"></p></header><main class="portal-sheet" id="main" tabindex="-1"></main></div>`;
  const request = async (path = '', options = {}) => {
    let reply;
    try { reply = await fetch(BACKEND_URL + '/api/public/client-area' + path,{cache:'no-store',...options,headers:{Authorization:'Bearer ' + token,...(options.body ? {'Content-Type':'application/json'} : {})}}); }
    catch { throw new Error('Sem ligação à internet. Tente novamente.'); }
    if (reply.ok) return reply;
    const detail = (await reply.json().catch(() => null))?.detail;
    throw new Error(reply.status === 404 && !options.body ? 'Esta ligação expirou ou foi retirada. Peça-nos uma nova.' : typeof detail === 'string' ? detail : 'Não foi possível concluir. Tente novamente.');
  };
  mountClientArea(document.getElementById('main'),{
    load:async () => (await request()).json(),
    call:async body => (await request('',{method:'POST',body:JSON.stringify(body)})).json(),
    pdf:async id => saveBlob(await (await request('/pdf/' + encodeURIComponent(id))).blob(),'documento.pdf'),
    onData:d => {
      document.getElementById('client-company').textContent = d.company;
      document.getElementById('client-title').textContent = d.kind === 'quote' ? `Proposta ${d.number}` : `Olá, ${d.customer_name}`;
      const contact = [d.contact.phone,d.contact.email].filter(Boolean).join(' · ');
      document.getElementById('client-lead').innerHTML = html(d.kind === 'quote' ? 'Veja os artigos e responda aqui mesmo.' : 'Acompanhe, repita e avalie as suas encomendas.') + (contact ? `<br>${html(contact)}` : '');
      document.title = `${d.company} · Área do cliente`;
    }
  });
}
