const axios = require('axios');

// Integração com o gateway XFLOW.
// ATENÇÃO: o endpoint e o formato do payload abaixo ainda precisam ser
// confirmados na documentação oficial da XFLOW antes de ir para produção.
// As credenciais vêm SOMENTE de variáveis de ambiente (nunca do código).

const getConfig = () => {
    const apiUrl = process.env.XFLOW_API_URL;
    const clientId = process.env.XFLOW_CLIENT_ID;
    const secretKey = process.env.XFLOW_SECRET_KEY;

    if (!apiUrl || !clientId || !secretKey) {
        console.error('[xflow] Variáveis XFLOW_API_URL, XFLOW_CLIENT_ID e XFLOW_SECRET_KEY não configuradas');
        const err = new Error('Pagamentos temporariamente indisponíveis');
        err.status = 503;
        throw err;
    }

    return { apiUrl, clientId, secretKey };
};

const generatePixPayment = async (amount, orderId, description) => {
    const { apiUrl, clientId, secretKey } = getConfig();

    try {
        const response = await axios.post(
            `${apiUrl}/pix/payments`,
            {
                client_id: clientId,
                secret_key: secretKey,
                amount,
                order_id: orderId,
                description,
                currency: 'BRL',
                payment_method: 'pix',
            },
            {
                headers: {
                    'Content-Type': 'application/json',
                    'X-Client-ID': clientId,
                },
                timeout: 15000,
            }
        );

        const data = response.data || {};
        const result = {
            pixQRCode: data.qr_code_base64 || data.qrCode || null,
            pixCopyPaste: data.pix_copy_paste || data.pixKey || null,
            transactionId: data.transaction_id || data.id || null,
        };

        if (!result.pixCopyPaste || !result.transactionId) {
            throw new Error('Resposta do gateway sem código PIX ou ID de transação');
        }

        return result;
    } catch (error) {
        // Nunca devolver um PIX falso: o pedido precisa falhar para que as
        // cotas reservadas sejam liberadas (a transação é abortada).
        const status = error.response ? error.response.status : 'sem resposta';
        console.error(`[xflow] Falha ao gerar PIX (status ${status}): ${error.message}`);
        const err = new Error('Não foi possível gerar o PIX no momento. Tente novamente em instantes.');
        err.status = 502;
        throw err;
    }
};

module.exports = { generatePixPayment };
