# Cais · Gestão de encomendas

Plataforma SaaS modular para pequenas e médias empresas, com frontend React/Vite, API FastAPI, MongoDB e autenticação Clerk.

O [endereço histórico do WoobzY](https://pulsebreakpt.github.io/WoobzY/) é um ponto de encaminhamento. GitHub Pages não executa FastAPI nem MongoDB; não deve publicar o código da API como se fosse uma aplicação operacional. A aplicação completa corre num alojamento HTTP com o frontend compilado e a API na mesma origem.

## Publicação

1. Compilar o Dockerfile na raiz do repositório, com Node.js 24 e Python 3.12.
2. Configurar no alojamento, como variáveis privadas, `MONGO_URL`, `DB_NAME`, `CLERK_SECRET_KEY`, `CLERK_PUBLISHABLE_KEY` e, para anexos, `EMERGENT_STORAGE_KEY` (e `INTEGRATION_PROXY_URL` se aplicável). Usar a base de dados e a instância Clerk existentes caso se pretenda preservar contas e dados. Configurar o domínio e proxy no Clerk conforme o ambiente. Nunca publicar segredos em GitHub.
3. Executar o container com HTTPS e porta `PORT` (8000 localmente). `CORS_ORIGINS` pode ficar vazio com frontend e API na mesma origem.
4. Verificar `/api/health`, `/api/ready`, `/api/clerk/config` (enabled=true), `/` e `/sign-in`. Confirmar login e acesso isolado a uma empresa, e validar anexos se configurados.
5. Só após a verificação, definir o URL HTTPS definitivo em `cais-deployment.json`, para encaminhar o endereço antigo. A chave `url` fica nula até existir um destino confirmado. O service worker antigo é retirado sem apagar os registos locais.

O plano gratuito de alojamento pode suspender a API quando está inativa; tarefas recorrentes não são garantidas 24/7 nesse plano.

A versão histórica de Faro mantém-se no ramo `restore-woobzy-faro-20261220`. Não migrar dados pessoais do navegador automaticamente para o Cais.
