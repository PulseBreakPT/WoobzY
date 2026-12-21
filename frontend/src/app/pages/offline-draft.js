// Explicit encrypted local draft. Never stores account credentials or authentication tokens.
const encoder=new TextEncoder(),decoder=new TextDecoder();
const keyName=app=>'cais.draft.'+app.session.tenant.id+'.'+app.session.user.user_id;
async function derive(password,salt){
  if(password.length<12)throw Error('Use uma frase-passe com pelo menos 12 caracteres.');
  const raw=await crypto.subtle.importKey('raw',encoder.encode(password),'PBKDF2',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:600000,hash:'SHA-256'},raw,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
export async function saveDraft(app,password,draft,quote,requestId){
  const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));
  const key=await derive(password,salt);
  const bytes=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,encoder.encode(JSON.stringify({draft,quote,requestId})));
  localStorage.setItem(keyName(app),JSON.stringify({salt:Array.from(salt),iv:Array.from(iv),bytes:Array.from(new Uint8Array(bytes)),expires:Date.now()+7*86400000}));
}
export async function readDraft(app,password){
  const raw=localStorage.getItem(keyName(app));
  if(!raw)throw Error('Não existe um rascunho local.');
  const data=JSON.parse(raw);
  if(data.expires<Date.now()){localStorage.removeItem(keyName(app));throw Error('O rascunho expirou.');}
  try {
    const key=await derive(password,new Uint8Array(data.salt));
    const value=await crypto.subtle.decrypt({name:'AES-GCM',iv:new Uint8Array(data.iv)},key,new Uint8Array(data.bytes));
    return JSON.parse(decoder.decode(value));
  }catch{throw Error('Frase-passe incorreta ou rascunho inválido.');}
}
export function clearDraft(app){localStorage.removeItem(keyName(app));}
