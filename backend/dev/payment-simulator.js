// Simulador LOCAL do gateway PIX (somente teste) — porta 5056.
// Faz o papel da AlphaHub: gera um "PIX" de mentira e, quando você clica em
// "Simular pagamento", envia ao backend o webhook assinado (X-Webhook-Signature)
// no mesmo formato do gateway real.
// Uso (na pasta backend):  npm run dev:pay      → http://127.0.0.1:5056
// No backend/.env local: ALPHAHUB_API_URL=http://127.0.0.1:5056/api
const path = require('path');
const http = require('http');
const crypto = require('crypto');

require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const mongoose = require('mongoose');

if (process.env.NODE_ENV === 'production') {
    console.error('Simulador de pagamento não pode rodar em produção.');
    process.exit(1);
}

const PORT = 5056;

// O simulador assina o webhook com o segredo do .env: se o backend estiver usando
// o gateway DE VERDADE (e o banco de verdade), "Simular pagamento" entregaria as
// cotas de pedidos REAIS sem ninguém pagar. Então ele só liga no modo de teste,
// e só simula as cobranças de teste que ele mesmo criou (tx_local_...).
const SIM_API_URLS = [`http://127.0.0.1:${PORT}/api`, `http://localhost:${PORT}/api`];
const backendApiUrl = String(process.env.ALPHAHUB_API_URL || '').trim().replace(/\/+$/, '');
if (!SIM_API_URLS.includes(backendApiUrl)) {
    console.error('Simulador DESLIGADO: o backend está usando o gateway PIX de verdade (ALPHAHUB_API_URL não aponta para o simulador).');
    console.error('Simular pagamentos assim entregaria cotas de pedidos reais sem pagamento.');
    console.error(`Para testar com PIX de mentira, coloque no backend/.env: ALPHAHUB_API_URL=${SIM_API_URLS[0]} e reinicie o backend.`);
    process.exit(1);
}
const isTestCharge = (tx) => typeof tx === 'string' && /^tx_local_[a-f0-9]{20}$/.test(tx);
const BACKEND_URL = `http://127.0.0.1:${process.env.PORT || 5000}`;
const SECRET = process.env.ALPHAHUB_WEBHOOK_SECRET;

// Situação das cobranças de teste (para a consulta GET /pix/transactions/{id})
const charges = new Map();

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const readBody = (req) => new Promise((resolve) => { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => resolve(b)); });
const sendJson = (res, status, data) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };

const sendWebhook = async (payload) => {
    const body = JSON.stringify(payload);
    const signature = crypto.createHmac('sha256', SECRET).update(body).digest('hex');
    const res = await fetch(`${BACKEND_URL}/api/payment/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Webhook-Signature': signature, 'User-Agent': 'alphahub-webhook/1.0' },
        body,
    });
    const data = await res.json().catch(() => ({}));
    return `${res.status} — ${data.message || ''}`;
};

// Só os pedidos pagos com PIX de teste deste simulador (nunca pedidos reais)
const listOrders = (db) => db.collection('orders').aggregate([
    { $match: { transactionId: { $regex: '^tx_local_' } } },
    { $sort: { createdAt: -1 } },
    { $limit: 30 },
    { $lookup: { from: 'raffles', localField: 'raffleId', foreignField: '_id', as: 'raffle' } },
    { $lookup: { from: 'users', localField: 'userId', foreignField: '_id', as: 'user' } },
]).toArray();

const STATUS = { pending: ['Aguardando pagamento', '#92400e', '#fef3c7'], paid: ['Pago', '#065f46', '#d1fae5'], expired: ['Expirado', '#374151', '#e5e7eb'], cancelled: ['Cancelado', '#991b1b', '#fee2e2'], refunded: ['Estornado', '#6b21a8', '#f3e8ff'] };

const page = (orders, message) => `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Simulador de pagamento (local)</title>
<style>
  body { font-family: system-ui, sans-serif; background: #f9fafb; color: #111827; margin: 0; padding: 24px; }
  main { max-width: 780px; margin: 0 auto; }
  .warn { background: #fef3c7; color: #92400e; padding: 12px 16px; border-radius: 8px; margin-bottom: 20px; }
  .ok { background: #d1fae5; color: #065f46; padding: 12px 16px; border-radius: 8px; margin-bottom: 20px; }
  .card { background: #fff; border: 1px solid #e5e7eb; border-radius: 10px; padding: 16px; margin-bottom: 12px; }
  .nums { font-family: monospace; color: #6b7280; word-break: break-all; margin: 8px 0 12px; font-size: 13px; }
  .tag { font-size: 12px; padding: 2px 8px; border-radius: 999px; font-weight: 600; }
  button { border: 0; border-radius: 8px; padding: 9px 14px; font-weight: 600; cursor: pointer; margin-right: 6px; }
  .pay { background: #059669; color: #fff; } .fail { background: #e5e7eb; color: #111827; }
  a { color: #2563eb; }
</style></head><body><main>
<h1>Simulador do gateway PIX</h1>
<div class="warn">⚠️ Ferramenta de TESTE LOCAL. Ela faz o papel do banco: ao clicar, envia ao backend o webhook
assinado (HMAC) com o <b>transaction_code</b> do pedido, como a AlphaHub faria. Não existe em produção.</div>
${message ? `<div class="ok">${esc(message)}</div>` : ''}
<p><a href="/">Atualizar</a> · Faça uma compra no site: <a href="http://localhost:3000">localhost:3000</a></p>
<h2>Últimos pedidos (${orders.length})</h2>
${orders.length === 0 ? '<p>Nenhum pedido ainda.</p>' : ''}
${orders.map((o) => {
    const [label, fg, bg] = STATUS[o.status] || [o.status, '#111', '#eee'];
    const late = o.status !== 'pending' && o.status !== 'paid' && o.status !== 'refunded';
    return `<div class="card">
  <span class="tag" style="color:${fg};background:${bg}">${esc(label)}</span>
  <strong>${esc(o.user[0] ? o.user[0].name : 'usuário removido')}</strong> (${esc(o.user[0] ? o.user[0].email : '')})<br>
  Rifa: ${esc(o.raffle[0] ? o.raffle[0].title : 'rifa removida')} — ${o.quantity} cota(s) — R$ ${Number(o.amount).toFixed(2)}<br>
  <small>Transação: ${esc(o.transactionId)} · expira ${esc(new Date(o.expiresAt).toLocaleTimeString('pt-BR'))}</small>
  ${o.shortfall ? `<br><small style="color:#b91c1c">Faltaram ${o.shortfall} cota(s): reembolsar</small>` : ''}
  ${o.replacedNumbers && o.replacedNumbers.length ? `<br><small>Substituídos (pagamento atrasado): ${esc(o.replacedNumbers.join(', '))}</small>` : ''}
  <div class="nums">${esc((o.numbers || []).join(', '))}</div>
  ${o.status !== 'paid' && o.status !== 'refunded' ? `<form method="post" action="/simular" style="display:inline">
    <input type="hidden" name="tx" value="${esc(o.transactionId)}">
    <button class="pay" name="status" value="approved">${late ? 'Simular pagamento ATRASADO' : 'Simular pagamento aprovado'}</button>
    ${o.status === 'pending' ? '<button class="fail" name="status" value="expired">Simular PIX expirado</button>' : ''}
  </form>` : ''}
  ${o.status === 'paid' ? `<form method="post" action="/simular" style="display:inline">
    <input type="hidden" name="tx" value="${esc(o.transactionId)}">
    <button class="fail" name="status" value="refunded">Simular estorno</button>
    <button class="fail" name="status" value="med">Simular MED</button>
  </form>` : ''}
</div>`;
}).join('')}
</main></body></html>`;

(async () => {
    const conn = await mongoose.createConnection(process.env.MONGO_URI).asPromise();
    const { db } = conn;

    http.createServer(async (req, res) => {
        try {
            const url = new URL(req.url, `http://127.0.0.1:${PORT}`);

            // Só este computador: recusa outro "Host" (DNS rebinding) e formulários
            // enviados por outros sites abertos no navegador (CSRF).
            const self = [`127.0.0.1:${PORT}`, `localhost:${PORT}`];
            const origin = req.headers.origin;
            if (!self.includes(req.headers.host) || (origin && !self.some((h) => origin === `http://${h}`))) {
                return sendJson(res, 403, { message: 'origem não permitida' });
            }

            // Mesmo endpoint e formato de resposta da AlphaHub (POST /api/pix)
            if (req.method === 'POST' && url.pathname === '/api/pix') {
                if (!String(req.headers['x-api-key'] || '').startsWith('sk_')) {
                    return sendJson(res, 401, { success: false, error: 'Chave inválida', error_code: 'API-401' });
                }
                const p = JSON.parse((await readBody(req)) || '{}');
                const missing = ['amount', 'customer_name', 'customer_email', 'customer_phone', 'customer_document'].filter((k) => !p[k]);
                if (missing.length) {
                    return sendJson(res, 400, { success: false, error: `Campos obrigatórios: ${missing.join(', ')}`, error_code: 'API-400' });
                }
                const id = `tx_local_${crypto.randomBytes(10).toString('hex')}`;
                console.log(`[gateway] PIX de teste: R$ ${p.amount} — ${p.product_name} (${p.product_description})`);
                const now = Date.now();
                charges.set(id, { status: 'PENDING', amount: Number(p.amount) });
                return sendJson(res, 201, {
                    success: true,
                    data: {
                        id,
                        status: 'PENDING',
                        amount: p.amount,
                        currency: 'BRL',
                        paymentMethod: 'pix',
                        createdAt: new Date(now).toISOString(),
                        expiresAt: new Date(now + 30 * 60000).toISOString(),
                        pix: { qrCode: { emv: `PIX-DE-TESTE-LOCAL-NAO-PAGAR-${id}`, image: null } },
                    },
                });
            }

            const txMatch = url.pathname.match(/^\/api\/pix\/transactions\/([\w-]+)$/);
            if (req.method === 'GET' && txMatch) {
                const charge = charges.get(txMatch[1]);
                if (!charge) return sendJson(res, 404, { success: false, error: 'Pedido não encontrado', error_code: 'API-404' });
                return sendJson(res, 200, { success: true, data: { id: txMatch[1], status: charge.status, amount: charge.amount } });
            }

            if (req.method === 'POST' && url.pathname === '/simular') {
                const form = new URLSearchParams(await readBody(req));
                const tx = form.get('tx');
                if (!isTestCharge(tx)) {
                    return sendJson(res, 400, { message: 'só cobranças de teste deste simulador (tx_local_...) podem ser simuladas' });
                }
                const status = ['expired', 'refunded', 'med'].includes(form.get('status')) ? form.get('status') : 'approved';
                const order = await db.collection('orders').findOne({ transactionId: tx });
                if (charges.has(tx)) charges.get(tx).status = status.toUpperCase();
                // Formato do webhook da AlphaHub (valores em reais, como texto)
                const result = await sendWebhook({
                    event: status,
                    order: {
                        transaction_code: tx,
                        status,
                        amount: order ? Number(order.amount).toFixed(2) : undefined,
                        payment_method: 'pix',
                    },
                    timestamp: new Date().toISOString(),
                });
                const msg = `Webhook "${status}" enviado para ${tx}: backend respondeu ${result}`;
                console.log(`[gateway] ${msg}`);
                res.writeHead(303, { Location: `/?resultado=${encodeURIComponent(msg)}` });
                return res.end();
            }

            if (req.method === 'GET' && url.pathname === '/') {
                res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
                return res.end(page(await listOrders(db), url.searchParams.get('resultado')));
            }

            sendJson(res, 404, { message: 'não encontrado' });
        } catch (error) {
            console.error('[gateway] erro:', error);
            sendJson(res, 500, { message: error.message });
        }
    }).listen(PORT, '127.0.0.1', () => console.log(`[gateway] Simulador de pagamento: http://127.0.0.1:${PORT}`));
})().catch((error) => {
    console.error('[gateway] falhou:', error);
    process.exit(1);
});
