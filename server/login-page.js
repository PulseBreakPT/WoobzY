// Antes da autenticação não há acesso ao CSS, às fontes nem aos dados do painel.
export function loginPage(message='') {
  const error=message.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  return `<!doctype html>
<html lang="pt-PT">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, interactive-widget=resizes-content">
  <meta name="robots" content="noindex,nofollow">
  <title>Entrar · WoobzY Faro</title>
  <style>
    :root{color-scheme:light;--surface:#fff;--ink:#252122;--muted:#625e5e;--bg:#f8f8f6;--edge:#e6e3df;--accent:#b50926;--gold:#ffda08;font:16px/1.5 system-ui,sans-serif}
    @media(prefers-color-scheme:dark){
      :root{color-scheme:dark;--surface:#252223;--ink:#faf9f7;--muted:#c0bbb6;--bg:#181617;--edge:#494344;--accent:#ff9daa}
    }
    *{box-sizing:border-box}
    body{display:grid;margin:0;padding:16px;min-height:100vh;min-height:100dvh;place-items:center;background:var(--bg);color:var(--ink)}
    main{width:min(100%,392px);min-width:0;background:var(--surface);border:1px solid var(--edge);border-radius:16px;box-shadow:0 12px 32px -20px #25212236}
    header{display:flex;align-items:center;gap:12px;padding:20px 24px;border-bottom:1px solid var(--edge);font-size:1.15rem;font-weight:800;letter-spacing:-.03em}
    header span{font-size:.875rem;letter-spacing:.04em;border-left:1px solid var(--edge);color:var(--accent);padding-left:12px}
    svg{width:40px;height:40px;background:#252122;color:var(--gold);padding:9px;border-radius:12px}
    form{padding:24px}
    h1{font-size:1.55rem;letter-spacing:-.04em;margin:0 0 16px}
    label,small{display:block;color:var(--muted)}
    label{font-size:.94rem;font-weight:600}
    input,button{display:block;width:100%;min-height:52px;font:inherit;border-radius:10px;padding:8px 12px}
    input{font-size:1.75rem;text-align:center;letter-spacing:.55em;text-indent:.55em;background:var(--bg);color:var(--ink);border:1px solid #87807e;margin-top:8px}
    button{margin-top:16px;border:0;background:#c7102e;color:white;font-weight:700;cursor:pointer;touch-action:manipulation}
    button:hover{background:#a50b24}
    button:active{transform:translateY(1px)}
    small{margin-top:16px}
    p{margin:12px 0 0;color:var(--accent);font-weight:600;font-size:.94rem}
    :focus-visible{outline:3px solid var(--accent);outline-offset:3px}
    @media(max-height:500px){header{padding:8px 16px}form{padding:12px 16px}h1{font-size:1.25rem;margin-bottom:8px}}
  </style>
</head>
<body>
  <main>
    <header>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
        <rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4M12 15v3"/>
      </svg>
      WoobzY <span>FARO</span>
    </header>
    <form action="/entrar" method="post">
      <h1>Acesso à loja</h1>
      <label for="pin">PIN de 4 dígitos</label>
      <input id="pin" name="pin" type="password" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" required autocomplete="off"${error?' aria-invalid="true" aria-describedby="error"':''}>
      ${error?'<p role="alert" id="error">'+error+'</p>':''}
      <button type="submit">Entrar</button>
      <small>O PIN é verificado no servidor. As tentativas são limitadas.</small>
    </form>
  </main>
</body>
</html>`;
}
