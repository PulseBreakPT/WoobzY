// Entregas sem rede: o que se conclui na rua fica guardado neste dispositivo e segue quando houver ligação.
import {api, ApiError} from './api.js';

const QUEUE = 'cais.entregas.pendentes', SEEN = 'cais.entregas.vistas';
const read = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
const write = (key, value) => { try { localStorage.setItem(key,JSON.stringify(value)); return true; } catch { return false; } };
const owner = app => app.session?.user?.user_id + '@' + app.session?.tenant?.id;

export const pending = app => read(QUEUE,[]).filter(row => row.owner === owner(app));
export const waitingFor = (app, id) => pending(app).find(row => row.id === id);

// Guarda a última lista de paragens, e quem a viu, para a aplicação abrir sem ligação.
export function remember(app, data) { write(SEEN,{owner:owner(app),at:new Date().toISOString(),session:app.session,data}); }
export function recall(app) { const saved = read(SEEN,null); return saved?.owner === owner(app) ? saved : null; }
export const savedSession = userId => { const saved = read(SEEN,null); return saved?.session && (!userId || saved.session.user.user_id === userId) ? saved.session : null; };
export function forget() { try { localStorage.removeItem(SEEN); } catch { /* nada guardado */ } }

// Envia já; sem rede, guarda. Um erro do servidor (não de ligação) chega à pessoa na mesma.
export async function sendOrKeep(app, {id,path,body,label}) {
  try { return {sent:true,result:await api(path,{method:'POST',body})}; }
  catch (error) {
    if (error.status !== 0) throw error;
    const rows = read(QUEUE,[]).filter(row => row.id !== id);
    if (!write(QUEUE,[...rows,{owner:owner(app),id,path,body,label,at:new Date().toISOString()}])) throw new ApiError(0,'Sem ligação e sem espaço para guardar. Retire a fotografia e tente de novo.');
    return {sent:false};
  }
}
let busy = false;
export async function sync(app) {
  if (busy || !pending(app).length) return null;
  busy = true;
  const outcome = {sent:0,failed:[]};
  try {
    for (const row of pending(app)) {
      if (row.error) continue;
      try { await api(row.path,{method:'POST',body:row.body}); outcome.sent++; }
      catch (error) {
        if (error.status === 0 || error.status >= 500) break;
        // Já não se aplica: fica à vista para a pessoa resolver, nunca se perde em silêncio.
        write(QUEUE,read(QUEUE,[]).map(x => x.id === row.id ? {...x,error:error.message} : x));
        outcome.failed.push(row.label);
        continue;
      }
      write(QUEUE,read(QUEUE,[]).filter(x => x.id !== row.id));
    }
  } finally { busy = false; }
  return outcome.sent || outcome.failed.length ? outcome : null;
}
export const discard = id => write(QUEUE,read(QUEUE,[]).filter(row => row.id !== id));
