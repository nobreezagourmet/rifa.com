const axios = require('axios');

// Integração com o gateway PIX AlphaHub (https://alphahub-sub.online/docs).
// Autenticação: header X-Api-Key com a chave SECRETA (sk_live_...), que vem
// SOMENTE de variável de ambiente e nunca vai para o navegador.
// A chave pública (pk_live_) é só leitura e não é usada pelo backend.

// A documentação mostra /api/api/pix, mas o endereço que funciona é /api/pix
const DEFAULT_API_URL = 'https://alphahub-sub.online/api';

const getConfig = () => {
    const apiUrl = (process.env.ALPHAHUB_API_URL || DEFAULT_API_URL).replace(/\/+$/, '');
    const secretKey = process.env.ALPHAHUB_SECRET_KEY;

    if (!secretKey) {
        console.error('[alphahub] ALPHAHUB_SECRET_KEY não configurada');
        const err = new Error('Pagamentos temporariamente indisponíveis');
        err.status = 503;
        throw err;
    }
    return { apiUrl, secretKey };
};

// Gera a cobrança PIX. Chamado UMA vez por pedido: a API não documenta chave
// de idempotência, então repetir após um timeout poderia criar cobrança dupla.
const generatePixPayment = async ({ amount, customer, productName, productDescription }) => {
    const { apiUrl, secretKey } = getConfig();

    try {
        const response = await axios.post(
            `${apiUrl}/pix`,
            {
                amount: Math.round(amount * 100) / 100,
                customer_name: customer.name,
                customer_email: customer.email,
                customer_phone: customer.phone,
                customer_document: customer.document,
                product_name: productName,
                product_description: productDescription,
            },
            {
                headers: { 'Content-Type': 'application/json', 'X-Api-Key': secretKey },
                // A documentação recomenda timeouts generosos (30–60 s)
                timeout: 30000,
            }
        );

        const data = (response.data && response.data.data) || {};
        const qrCode = (data.pix && data.pix.qrCode) || {};
        const result = {
            transactionId: data.id || null,
            pixCopyPaste: qrCode.emv || null,
            // data:image/png;base64,... (a tela gera o QR sozinha se vier vazio)
            pixQRCode: qrCode.image || null,
            gatewayExpiresAt: data.expiresAt || null,
        };

        if (!response.data || response.data.success !== true || !result.pixCopyPaste || !result.transactionId) {
            throw new Error('Resposta do gateway sem código PIX ou ID de transação');
        }
        return result;
    } catch (error) {
        // Nunca devolver um PIX falso: o pedido precisa falhar para que as
        // cotas reservadas sejam liberadas.
        const status = error.response ? error.response.status : 'sem resposta';
        const gatewayError = error.response && error.response.data
            ? ` — ${error.response.data.error_code || ''} ${error.response.data.error || ''}`.trimEnd()
            : '';
        console.error(`[alphahub] Falha ao gerar PIX (status ${status}): ${error.message}${gatewayError}`);

        // Pedido recusado pelo gateway (ex.: valor mínimo, CPF): mostra o motivo
        // que a AlphaHub informou, que já vem em português para o cliente.
        if (error.response && [400, 422].includes(error.response.status)) {
            const reason = error.response.data && typeof error.response.data.error === 'string'
                ? error.response.data.error.replace(/[<>]/g, '').trim().slice(0, 200)
                : '';
            const err = new Error(reason || 'O banco recusou o pedido de PIX. Confira seus dados e tente novamente.');
            err.status = 400;
            throw err;
        }
        const err = new Error('Não foi possível gerar o PIX no momento. Tente novamente em instantes.');
        err.status = 502;
        throw err;
    }
};

// Consulta uma cobrança direto na AlphaHub (GET /pix/transactions/{id}).
// Usado para confirmar o pagamento sem depender do webhook (ex.: webhook
// perdido, ou rodando no computador, onde o webhook não chega).
// Devolve { status: 'approved' | 'pending' | ..., amount } ou null se falhar.
const getTransaction = async (transactionId) => {
    const { apiUrl, secretKey } = getConfig();
    try {
        const response = await axios.get(`${apiUrl}/pix/transactions/${encodeURIComponent(transactionId)}`, {
            headers: { 'X-Api-Key': secretKey },
            timeout: 10000,
        });
        const data = (response.data && response.data.data) || {};
        if (!response.data || response.data.success !== true || !data.status) return null;
        return { status: String(data.status).toLowerCase(), amount: Number(data.amount) };
    } catch (error) {
        const status = error.response ? error.response.status : 'sem resposta';
        console.warn(`[alphahub] Falha ao consultar a transação ${transactionId} (status ${status}): ${error.message}`);
        return null;
    }
};

// A AlphaHub recusa cobranças PIX abaixo de R$ 1,00
const MIN_PIX_AMOUNT = 1;

module.exports = { generatePixPayment, getTransaction, MIN_PIX_AMOUNT };
