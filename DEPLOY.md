# Deploy — passo a passo

Ordem: **banco → backend → site → admin → teste**. Cada etapa depende da anterior.
Nunca cole senhas ou chaves no código nem no chat: só nos painéis dos serviços.

## 1. Banco (MongoDB Atlas) — cloud.mongodb.com

1. Crie um cluster (o M0 gratuito serve para começar).
2. **Database Access** → crie um usuário com senha longa e aleatória (botão "Autogenerate").
3. **Network Access** → libere só o necessário. O Render (plano free) não tem IP fixo,
   então será preciso `0.0.0.0/0` — por isso a senha do usuário do banco precisa ser forte.
4. **Connect → Drivers** → copie a string `mongodb+srv://...` (é o `MONGO_URI`).

> ⚠️ Se for usar um banco **antigo** com clientes reais: antes de ligar o backend novo,
> verifique as cotas com status `reserved`. O backend novo libera automaticamente reservas
> com mais de 40 min — se algum cliente pagou e a cota ficou "reservada", ele perderia o número.

## 2. Backend (Render) — dashboard.render.com

1. **New → Blueprint** → escolha este repositório (ele lê o `render.yaml`).
2. Preencha as variáveis pedidas:
   - `MONGO_URI` = string do passo 1
   - `PUBLIC_URL` = endereço que o Render deu ao serviço (ex.: `https://rafflehub-api.onrender.com`).
     **Obrigatório**: sem ele o backend não sobe.
   - `CORS_ORIGINS` = endereço do site (ex.: `https://rafflehub.netlify.app`). **Obrigatório**: sem ele
     o backend não sobe. Se o site ainda não existe, escolha agora o nome dele (Netlify e Vercel
     deixam escolher o subdomínio) e use esse endereço. Só `https://`, sem `/` no final.
     Quando um site for apagado, **tire o endereço dele daqui** (outra pessoa pode registrar o nome).
   - `XFLOW_*` = credenciais do gateway (sem elas o site funciona, mas não vende)
   - `TURNSTILE_SECRET_KEY` = "Secret Key" do CAPTCHA (veja o passo 3.5)
3. Espere o deploy e abra `https://<backend>/api/health` → deve mostrar `"status":"ok"`.
4. Crie o administrador. A senha é **pedida na tela** e não aparece enquanto você digita
   (mínimo 12 caracteres, com maiúscula, minúscula e número). Nunca coloque a senha no comando:
   ela ficaria salva no histórico do terminal.
   - Plano pago: no Render, aba **Shell**:
     ```bash
     npm run create-admin -- seu@email.com "Seu Nome"
     ```
   - Plano gratuito (sem Shell): no seu computador, na pasta `backend`, apontando para o Atlas
     (PowerShell):
     ```powershell
     $env:MONGO_URI="mongodb+srv://..."; npm run create-admin -- seu@email.com "Seu Nome"
     ```
     Feche o terminal depois, para a string do banco não ficar na memória da sessão.

## 3. Site (Netlify ou Vercel)

1. No seu computador, aponte o site para o backend novo e salve no repositório:
   ```bash
   node scripts/set-backend-url.mjs https://<backend>.onrender.com
   ```
2. **Netlify**: Add new site → Import from Git → este repositório (lê o `netlify.toml`).
   **Vercel**: Add New → Project → este repositório (lê o `vercel.json`).
3. Variável de ambiente: `VITE_API_URL` = `https://<backend>.onrender.com/api` (obrigatória: o build
   falha sem ela, ou se ela não bater com o endereço do passo 1)
4. Variável de ambiente: `VITE_TURNSTILE_SITE_KEY` = "Site Key" do CAPTCHA (passo 3.5)
5. Se o endereço final do site for diferente do que você pôs em `CORS_ORIGINS`, corrija lá no Render.

## 3.5. CAPTCHA do cadastro (Cloudflare Turnstile, gratuito)

Impede robôs de criarem contas em massa para reservar cotas sem pagar.

1. Crie uma conta grátis em dash.cloudflare.com → menu **Turnstile** → **Add widget**.
2. Hostname: o endereço do site (ex.: `rafflehub.netlify.app`). Modo: **Managed**.
3. A Cloudflare mostra duas chaves:
   - **Site Key** (pública) → no Netlify/Vercel, variável `VITE_TURNSTILE_SITE_KEY`; publique o site de novo.
   - **Secret Key** (secreta) → no Render, variável `TURNSTILE_SECRET_KEY`.
4. Configure as **duas** — são obrigatórias: sem a secreta o backend não sobe, e sem a pública
   o build do site falha.

## 4. Gateway de pagamento (XFLOW)

- URL do webhook a cadastrar na XFLOW: `https://<backend>.onrender.com/api/payment/webhook`
- Confirme na documentação deles: nome do header de assinatura (o código usa
  `x-xflow-signature`, HMAC-SHA256 do corpo), e os campos `transactionId`, `status`, `amount`.
- O mesmo segredo do webhook vai em `XFLOW_WEBHOOK_SECRET` no Render.

## 5. Teste final (5 minutos)

- [ ] `https://<backend>/api/health` → ok
- [ ] Painel `https://<backend>/admin` → login do admin funciona
- [ ] Criar uma rifa de teste (R$ 0,01, 10 cotas) e ativar
- [ ] No site: cadastrar (o CAPTCHA aparece), comprar 1 cota, pagar o PIX de R$ 0,01
- [ ] Em até 1 min a cota aparece como paga em "Meus números" e no painel
- [ ] Excluir/desativar a rifa de teste

## Depois de publicar

- Ative a verificação em duas etapas (2FA) no GitHub, Render, Netlify/Vercel e Atlas.
- Rode `npm audit` nas pastas raiz e `backend/` uma vez por mês.
- Imagens enviadas pelo painel ficam **no MongoDB** (não se perdem em deploys). O plano gratuito
  do Atlas (M0) tem 512 MB no total: prefira fotos otimizadas (até ~500 KB cada).
  Acompanhe o espaço em Atlas → Database → Collections (`images.chunks`).
