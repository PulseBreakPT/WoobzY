# Cais · Gestão de encomendas

Plataforma SaaS modular para pequenas e médias empresas, com frontend React/Vite, API FastAPI, MongoDB e autenticação Clerk.

O [endereço histórico do WoobzY](https://pulsebreakpt.github.io/WoobzY/) é um ponto de encaminhamento. GitHub Pages não executa FastAPI nem MongoDB; não deve publicar o código da API como se fosse uma aplicação operacional. A aplicação completa corre num alojamento HTTP com o frontend compilado e a API na mesma origem.

## [Abrir a demonstração no Render](https://cais-woobzy.onrender.com/)

O alojamento gratuito apresenta uma empresa fictícia por navegador, com encomendas, produtos, clientes, fornecedores, orçamentos e colaboradores. É possível alterar registos e usar **Opções → Repor exemplos**. Não introduzir dados reais. O modo de demonstração não partilha a base de dados da empresa, não envia convites nem disponibiliza integrações externas, anexos ou tarefas agendadas.

O servidor processa uma cópia por pedido e devolve uma versão cifrada ao navegador. A cópia depende dos dados do site e de um cookie HttpOnly no mesmo navegador. Quem tiver acesso ao mesmo perfil de navegador poderá abrir a demonstração. O acesso à cópia expira após 30 dias sem gravação, ou ao mudar a chave. Limites por cópia de 1 000 registos e 600 000 bytes antes da compressão. A opção de exportar uma cópia lógica descarrega um ficheiro legível, sem credenciais.

O modo de demonstração requer HTTPS e apenas `CAIS_DEMO_KEY` no alojamento, uma chave Fernet gerada com aleatoriedade segura. Nunca a colocar no Git ou no frontend. Não configurar credenciais de produção neste ambiente. A configuração parcial das quatro variáveis principais mantém a aplicação em manutenção. Com as quatro preenchidas, o servidor inicia exclusivamente o modo MongoDB/Clerk. O endpoint `/api/ready` identifica a demonstração com `status=demo` e `production_ready=false`. A monitorização de produção deve verificar `status=ready`.

## Publicação para empresas

1. Compilar o Dockerfile na raiz do repositório, com Node.js 24 e Python 3.12.
2. Configurar no alojamento, como variáveis privadas, `MONGO_URL`, `DB_NAME`, `CLERK_SECRET_KEY`, `CLERK_PUBLISHABLE_KEY` e, para anexos, `EMERGENT_STORAGE_KEY` (e `INTEGRATION_PROXY_URL` se aplicável). Usar a base de dados e a instância Clerk existentes caso se pretenda preservar contas e dados. Configurar o domínio e proxy no Clerk conforme o ambiente. Nunca publicar segredos em GitHub.
3. Executar o container com HTTPS e porta `PORT` (8000 localmente). `CORS_ORIGINS` pode ficar vazio com frontend e API na mesma origem.
4. Verificar `/api/health`, `/api/ready`, `/api/clerk/config` (enabled=true), `/` e `/sign-in`. Confirmar login e acesso isolado a uma empresa, e validar anexos se configurados.
5. Só após a verificação, definir o URL HTTPS definitivo em `cais-deployment.json`, para encaminhar o endereço antigo. A chave `url` fica nula até existir um destino confirmado. O service worker antigo é retirado sem apagar os registos locais.

### Stock e avisos aos clientes

- **Stock:** só é ligado quando o MongoDB aceita transações (replica set, como no Atlas). Num servidor isolado, o resto da aplicação funciona e o módulo Stock explica porque está desligado.
- **Email automático:** opcional. Definir `SMTP_HOST` e `SMTP_FROM` (e, se necessário, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`) e ligar em Definições → Regras. Sem isto, os avisos ficam preparados em Entregas → Avisos para envio manual. Os SMS são sempre abertos no telemóvel de quem envia.
- **Pagamentos, faturação e mapa:** opcionais. As variáveis e as regras estão em [docs/VENDER-E-GERIR.md](docs/VENDER-E-GERIR.md).
- **Pedidos, seguimento de clientes, campanhas e vales:** ver [docs/PEDIDOS-E-CLIENTES.md](docs/PEDIDOS-E-CLIENTES.md).

O plano gratuito de alojamento pode suspender a API quando está inativa; tarefas recorrentes não são garantidas 24/7 nesse plano.

A versão histórica de Faro mantém-se no ramo `restore-woobzy-faro-20261220`. Não migrar dados pessoais do navegador automaticamente para o Cais.
