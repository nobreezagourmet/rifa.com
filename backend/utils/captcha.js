// CAPTCHA do cadastro: Cloudflare Turnstile (gratuito, sem "clique nos semáforos").
// O site mostra o widget e envia o token; aqui o token é conferido com a Cloudflare.
// Sem TURNSTILE_SECRET_KEY o CAPTCHA fica desligado (o servidor avisa ao iniciar).
const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

const captchaEnabled = () => Boolean(process.env.TURNSTILE_SECRET_KEY);

/**
 * @param {unknown} token  valor enviado pelo navegador (campo captchaToken)
 * @param {string} ip      IP do cliente (a Cloudflare usa como sinal extra)
 * @param {string} action  ação esperada (a mesma configurada no widget)
 * @returns {Promise<boolean>} true se o token for válido (ou se o CAPTCHA estiver desligado)
 */
const verifyCaptcha = async (token, ip, action) => {
    if (!captchaEnabled()) return true;
    // Tokens do Turnstile têm até 2048 caracteres
    if (typeof token !== 'string' || !token || token.length > 2048) return false;

    try {
        const response = await fetch(VERIFY_URL, {
            method: 'POST',
            body: new URLSearchParams({ secret: process.env.TURNSTILE_SECRET_KEY, response: token, remoteip: ip || '' }),
            signal: AbortSignal.timeout(8000),
        });
        const data = await response.json();
        if (data.success !== true) {
            console.warn(`[captcha] recusado (${ip}): ${(data['error-codes'] || []).join(', ') || 'sem motivo'}`);
            return false;
        }
        // Token gerado para outra tela não vale aqui
        if (action && data.action && data.action !== action) {
            console.warn(`[captcha] ação inesperada (${ip}): ${data.action}`);
            return false;
        }
        return true;
    } catch (error) {
        // Cloudflare fora do ar: recusa (falha fechada) em vez de liberar robôs
        console.error('[captcha] falha ao verificar:', error.message);
        return false;
    }
};

module.exports = { verifyCaptcha, captchaEnabled };
