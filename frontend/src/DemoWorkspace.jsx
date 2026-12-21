import {useEffect, useRef, useState} from 'react';
import {mountApp} from './app/core.js';
import {demoRequest, resetDemo} from './app/demo-session.js';
import './styles/demo.css';
import AuthLayout from './auth/AuthLayout.jsx';

export default function DemoWorkspace() {
  const host = useRef(null);
  const [closed, setClosed] = useState(location.pathname.startsWith('/sign-'));
  useEffect(() => {
    if (closed) return;
    document.getElementById('boot')?.remove();
    const bridge = {
      demoRequest, resetDemo,
      signOut: () => { history.replaceState(null, '', '/sign-in'); setClosed(true); },
    };
    return mountApp(host.current, bridge);
  }, [closed]);

  if (closed) return <AuthLayout><section className="demo-welcome">
    <span className="eyebrow" data-testid="demo-welcome-eyebrow">CONHEÇA O SEU PRÓXIMO ESPAÇO DE TRABALHO</span>
    <h1 data-testid="demo-welcome-title">Experimentar <b>o Cais</b></h1>
    <p data-testid="demo-welcome-description">Explore encomendas, clientes e produtos com dados fictícios. Esta demonstração fica neste navegador e não dá acesso a contas reais.</p>
    <button className="btn primary" type="button" data-testid="demo-enter" onClick={() => {
      history.replaceState(null, '', '/');
      setClosed(false);
    }}>Abrir demonstração</button>
  </section></AuthLayout>;
  return <div id="app" ref={host} data-testid="demo-workspace" />;
}
