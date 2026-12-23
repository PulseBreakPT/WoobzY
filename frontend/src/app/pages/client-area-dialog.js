// A equipa vê a página do cliente, regista por ele e cria a ligação pessoal.
import {api, blob, saveBlob} from '../api.js';
import {button, html} from '../ui.js';
import {mountClientArea} from '../client-area.js';
import {contactLinks} from '../contact.js';
import {note} from './kit.js';

const linkText = (company, kind) => kind === 'quote' ? `${company}: veja a proposta e aceite aqui:` : `${company}: consulte e repita as suas encomendas aqui:`;
export default {
  actions: {
    'client-area'(app,el) {
      const kind = el.dataset.value, id = el.dataset.id, path = `/client-area/${kind}/${encodeURIComponent(id)}`;
      app.pop('O que o cliente vê','<div id="client-share"></div><div id="client-preview" class="client-preview"></div>','wide-dialog');
      let shared = false;
      mountClientArea(document.getElementById('client-preview'),{
        load:() => api(path),
        call:async body => { const result = await api(path,{method:'POST',body}); app.clientChanged = true; if (kind === 'quote' && result.order_id) app.orderDetail = null; return result; },
        pdf:async ref => saveBlob(await blob(`${path}/pdf/${encodeURIComponent(ref)}`),'documento.pdf'),
        onData:data => {
          const box = document.getElementById('client-share');
          if (!box || shared) return;
          shared = true;
          box.innerHTML = data.shareable ? `<div class="client-share">${button('client-link','Criar ligação para o cliente','Link','primary',kind,id)}${button('client-unlink','Retirar ligações','X','text-btn',kind,id)}</div>` :
            note('blue','Pré-visualização','Aqui registe pelo cliente. As ligações pessoais funcionam na instalação da empresa, não na demonstração.');
        }
      });
    },
    async 'client-link'(app,el) {
      const {value:kind,id} = el.dataset, {token} = await api(`/client-area/${kind}/${encodeURIComponent(id)}/link`,{method:'POST',body:{days:kind === 'quote' ? 30 : 90}});
      const url = `${location.origin}/#cliente/${token}`, who = kind === 'customer' ? app.cache.customers?.find(c => c.id === id) : null;
      const box = document.getElementById('client-share');
      if (box) box.innerHTML = `<div class="client-share"><label>Ligação pessoal (mostra-se uma só vez)<input readonly value="${html(url)}" id="client-url" data-testid="client-url"></label>${button('client-copy','Copiar','Copy','primary')}${contactLinks({phone:who?.phone,email:who?.email,subject:app.session.tenant.name,text:`${linkText(app.session.tenant.name,kind)} ${url}`},'client-send')}</div>`;
    },
    async 'client-copy'(app) { await navigator.clipboard.writeText(document.getElementById('client-url').value); app.toast('Ligação copiada.'); },
    async 'client-unlink'(app,el) {
      const {revoked} = await api(`/client-area/${el.dataset.value}/${encodeURIComponent(el.dataset.id)}/link`,{method:'DELETE'});
      app.toast(revoked ? `${revoked} ${revoked === 1 ? 'ligação retirada' : 'ligações retiradas'}.` : 'Não havia ligações ativas.');
    }
  }
};
