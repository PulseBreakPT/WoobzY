import {bootClose} from "./boot.js";
import {useEffect,useState} from "react";
import {BACKEND_URL} from "./app/backend-url.js";
const base=BACKEND_URL+"/api/public/portal";
const day=value=>/^\d{4}-\d{2}-\d{2}/.test(value||"")?value.slice(0,10).split("-").reverse().join("/"):value;
export default function Portal({token}) {
  const [data,setData]=useState(null), [error,setError]=useState(""), [busy,setBusy]=useState(false);
  async function load(){try{const r=await fetch(base,{headers:{Authorization:"Bearer "+token},cache:"no-store"});if(!r.ok)throw Error("Este acesso expirou, foi revogado ou não está disponível.");setData(await r.json());setError("");}catch(e){setError(e.message);}}
  useEffect(()=>{bootClose();document.title="Acompanhamento · Cais";},[]);
  useEffect(()=>{load();},[token]);
  async function confirm(e,index){e.preventDefault();setBusy(true);try{const f=new FormData(e.currentTarget);const r=await fetch(base+"/confirmation",{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify({index,availability:f.get("availability"),eta:f.get("eta")||null,version:data.version})});if(!r.ok)throw Error((await r.json()).detail||"Não foi possível confirmar.");await load();}catch(e){setError(e.message);}finally{setBusy(false);}}
  const labels={available:"Disponível",partial:"Disponibilidade parcial",unavailable:"Indisponível"};
  const items=data?.items||[], customer=data?.kind==="customer";
  const sum=key=>items.reduce((total,item)=>total+(Number(item[key])||0),0), total=sum("qty"), done=sum("delivered");
  return <div className="portal">
    <header className="portal-top">
      <div className="portal-bar"><img src="/assets/icone.svg" width="40" height="40" alt=""/><img className="wordmark" src="/assets/nome-claro.svg" width="62" height="26" alt="Cais"/>{data&&<button className="btn secondary" onClick={load}>Atualizar</button>}</div>
      <p className="eyebrow">{data?.company||"Acompanhamento de encomendas"}</p>
      <h1>{data?.number?`Encomenda ${data.number}`:"Acesso à encomenda"}</h1>
      {data&&<p className="portal-lead">{customer?"Veja o estado e o que já foi entregue.":data.closed?"Esta encomenda já está fechada. Fica a consulta do que foi confirmado.":"Confirme a disponibilidade e a data de cada artigo."}</p>}
      {customer&&<dl className="portal-facts"><div><dt>Estado</dt><dd>{data.status}</dd></div><div><dt>Prazo previsto</dt><dd>{day(data.due)||"Por confirmar"}</dd></div><div><dt>Entrega</dt><dd>{data.complete?"Concluída":"Pendente"}</dd></div></dl>}
    </header>
    <main className="portal-sheet" id="main" tabIndex={-1}>
      {error&&<p role="alert" className="form-error">{error}</p>}
      {!data&&!error&&<p role="status">A carregar…</p>}
      {customer&&<section className="page-section">
        <div className="section-heading"><h2>Artigos</h2><span className="field-help">{done} de {total} entregues</span></div>
        <div className="record-list">{items.map((i,n)=><div className="record-row portal-line" key={n}><strong>{i.name}</strong><span>{i.delivered} / {i.qty} entregues</span><progress max={i.qty||1} value={Math.min(i.delivered,i.qty)} aria-label={`Entregue de ${i.name}`}/></div>)}</div>
      </section>}
      {data&&!customer&&items.map(i=><section className="page-section portal-item" key={i.index}>
        <div className="section-heading"><h2>{i.name}</h2><strong className="portal-qty">{i.qty}</strong></div>
        <dl className="detail-grid"><div><dt>Prazo previsto</dt><dd>{day(i.supplier_due)||"Por confirmar"}</dd></div>{i.confirmation&&<div><dt>Última confirmação</dt><dd>{labels[i.confirmation.availability]} · {day(i.confirmation.eta)||"Sem data"}</dd></div>}</dl>
        {!data.closed&&<form onSubmit={e=>confirm(e,i.index)}><label>Disponibilidade<select name="availability" defaultValue={i.confirmation?.availability||"available"}>{Object.entries(labels).map(([v,t])=><option key={v} value={v}>{t}</option>)}</select></label><label>Data estimada de receção<input type="date" name="eta" defaultValue={i.confirmation?.eta||""}/></label><button className="btn primary" disabled={busy}>Confirmar</button></form>}
      </section>)}
      {data&&<p className="field-help">Acesso válido até {new Date(data.expiry).toLocaleString("pt-PT")}. Não partilhe a ligação com outras pessoas.</p>}
    </main>
  </div>;
}
