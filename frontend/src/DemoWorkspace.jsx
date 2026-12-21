import "./styles/expedition.css";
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
    <h1>Experimentar o Cais</h1>
    <p>Explore a gestão de encomendas com dados fictícios. A demonstração fica neste navegador e não dá acesso a contas reais.</p>
    <button className="btn primary" type="button" onClick={() => {
      history.replaceState(null, '', '/');
      setClosed(false);
    }}>Abrir demonstração</button>
  </section></AuthLayout>;
  return <div id="app" ref={host} data-testid="demo-workspace" />;
}
