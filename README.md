# RaffleHub — Plataforma de Rifas

| Parte | Tecnologia | Onde roda |
|---|---|---|
| Site do cliente (raiz do projeto) | React 19 + Vite + TypeScript | Vercel — https://dark-fawn-phi.vercel.app |
| API + painel admin (`backend/`) | Node.js + Express + MongoDB (Mongoose) | Render — https://ddevs-86w2.onrender.com |

O painel administrativo é servido pelo próprio backend em **`/admin`**
(ex.: https://ddevs-86w2.onrender.com/admin).

## Estrutura

```
App.tsx, index.tsx, types.ts     # app React
components/                      # telas e componentes
services/api.ts                  # ÚNICO lugar com a URL da API
services/raffleService.ts        # rifas
backend/server.js                # servidor Express
backend/routes, controllers, models, middleware
backend/public/index-unificado.html   # painel admin
backend/createAdmin.js           # cria/promove administrador
```

## Rodando localmente

Requer **Node.js 22 LTS** (o Node 18 já está fora de suporte).

### 1. Backend

```bash
cd backend
cp .env.example .env      # preencha MONGO_URI e JWT_SECRET
npm install
npm run dev               # http://localhost:5000  (painel em /admin)
```

Criar (ou recuperar) um administrador:

```bash
npm run create-admin -- seu@email.com "UmaSenhaForte123" "Seu Nome"
```

Se o e-mail já existir, o usuário vira admin e a senha é redefinida.

### 2. Frontend

```bash
# na raiz do projeto
echo VITE_API_URL=http://localhost:5000/api > .env.local
npm install
npm run dev               # http://localhost:3000
npm run typecheck         # checagem de tipos (TypeScript strict)
npm run build:admin-css   # regenera backend/public/admin.css (após mudar classes do painel)
# O servidor de desenvolvimento só aceita este computador. Para testar no celular:
#   DEV_HOST=0.0.0.0 npm run dev
npm run build             # build de produção em dist/
```

## Deploy

> **Passo a passo completo (banco → backend → site → teste): [DEPLOY.md](DEPLOY.md).**

**Vercel (frontend):** defina a variável `VITE_API_URL` (ex.: `https://ddevs-86w2.onrender.com/api`).
Sem ela, o app usa esse mesmo endereço como padrão.

**Render (backend):** diretório raiz `backend`, comando `npm start`. Variáveis:

| Variável | Obrigatória | Descrição |
|---|---|---|
| `MONGO_URI` | sim | conexão do MongoDB Atlas |
| `JWT_SECRET` | sim | segredo aleatório longo (veja `.env.example`) |
| `NODE_ENV` | sim | `production` |
| `JWT_EXPIRES_IN` | não | validade do login (padrão `7d`) |
| `CORS_ORIGINS` | não | domínios do frontend, separados por vírgula |
| `PUBLIC_URL` | não | URL pública do backend (links das imagens) |
| `XFLOW_API_URL`, `XFLOW_CLIENT_ID`, `XFLOW_SECRET_KEY`, `XFLOW_WEBHOOK_SECRET` | para vender | gateway PIX |

## API

| Método | Rota | Acesso |
|---|---|---|
| GET | `/api/health` | público |
| POST | `/api/auth/register` · `/api/auth/login` | público |
| GET | `/api/auth/my-numbers` | logado |
| GET | `/api/raffles` · `/api/raffles/:id` | público |
| POST | `/api/payment/create-order` | logado |
| POST | `/api/payment/webhook` | gateway (assinatura HMAC) |
| GET | `/api/raffles/admin/all` | admin |
| PATCH | `/api/raffles/:id/toggle` | admin |
| DELETE | `/api/raffles/:id` | admin |
| POST | `/api/admin/create-raffle` (multipart, campo `image`) | admin |
| GET | `/api/admin/stats` · `/api/admin/refunds` · `/api/admin/swaps` | admin |
| GET | `/api/admin/raffle/:id/buyers` · `/api/admin/customer/:id/numbers` | admin |
| GET · POST | `/api/admin/raffle/:id/draw` (verificar · confirmar sorteio) | admin |
| POST · DELETE | `/api/admin/settings/logo` | admin |
| POST | `/api/admin/swap-quota` | admin |
| GET | `/api/customers?q=&page=&limit=` | admin |
| GET | `/api/raffles/results` · `/api/settings` | público |

## Segurança e pagamento

- **Pedidos (`Order`)**: cada compra gera um pedido salvo no banco. O webhook localiza o pedido
  pelo `transactionId` (ou `orderId`) e entrega as cotas do pedido. Números e cliente **nunca**
  vêm do payload do gateway. Webhook repetido não entrega em dobro; valor pago menor é recusado.
- **Reservas expiram** após `RESERVATION_MINUTES` (padrão 30). Um pagamento que chega depois
  recebe os mesmos números (ou substitutos sorteados); se não houver cotas livres, o pedido fica
  `paid` com `shortfall > 0` e o log avisa para **reembolsar** o cliente.
- **Limite de tentativas** (por IP): login 8/15 min por conta e 40/15 min por IP, cadastro 10/hora,
  pedidos 15/10 min, API 300/min. Além disso, **15 senhas erradas numa conta (de qualquer IP)
  bloqueiam a conta por 30 min** — contra ataques distribuídos (botnet). Contadores em memória
  (uma instância só). `TRUST_PROXY` (padrão 1 = Render) define quantos proxies são confiáveis.
- **Um pedido pendente por cliente em cada rifa**, garantido por índice único no banco.
- **Reembolsos**: pagamentos atrasados sem cotas livres aparecem em destaque no topo do painel.
- **Sem scripts de terceiros**: o Tailwind é compilado no build (site e painel). O site em produção
  tem CSP e headers de segurança no `vercel.json` — **se o endereço do backend mudar, atualize
  `img-src` e `connect-src` lá**. O QR Code do PIX é gerado no navegador.
- **Segredos fracos**: em produção o backend não sobe se `JWT_SECRET` tiver menos de 32 caracteres
  ou `XFLOW_WEBHOOK_SECRET` menos de 16.
- **Senha de administrador**: mínimo 12 caracteres, com maiúscula, minúscula e número.
- **Auditoria**: toda ação de admin que altera dados é registrada no log (`[auditoria] ...`).
- **Dependências**: `npm audit` sem vulnerabilidades no site e no backend (rodar de novo todo mês).
- **Headers**: nosniff, X-Frame-Options, HSTS (produção), CSP no painel (sem script inline: o código
  fica em `backend/public/admin.js`) e CSP `sandbox` nas imagens enviadas.
- **Uploads**: a extensão vem do tipo da imagem e o conteúdo é conferido pelos bytes iniciais.
- **Sessões**: token de admin dura 12 h; trocar a senha invalida todos os tokens anteriores.
- Rifa com cotas pagas não pode ser excluída (só desativada).

## Pendências conhecidas

1. **XFLOW**: confirmar endpoint, payload, nome do header de assinatura e os campos do webhook
   (`transactionId`/`transaction_id`, `status`, `amount`) na documentação oficial. Se possível,
   configurar no PIX o mesmo prazo de `RESERVATION_MINUTES`.
2. **Imagens**: o disco do Render é apagado a cada deploy; mover os uploads para um storage externo
   (Cloudinary, S3, etc.).
3. **Verificação em duas etapas (2FA)** para o login de administrador.

> Contadores de vendas: as cotas vendidas/reservadas de cada rifa são contadas direto na
> coleção `quotas`, e o webhook de pagamento atualiza as estatísticas do cliente
> (`totalQuotasPurchased`, `totalSpent`, `participatedRaffles`) e a receita da rifa.
