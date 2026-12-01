// Verificação em duas etapas (TOTP, RFC 6238) — o mesmo padrão do Google
// Authenticator, Microsoft Authenticator e Authy. Implementado só com o
// módulo nativo "crypto" (sem dependências).
//
// O segredo de cada admin é guardado CRIPTOGRAFADO no banco (AES-256-GCM, chave
// derivada do JWT_SECRET): quem copiar o banco não consegue gerar os códigos.
const crypto = require('crypto');

const STEP_SECONDS = 30;
const DIGITS = 6;
const ISSUER = process.env.TOTP_ISSUER || 'RaffleHub';

// ---------- Base32 (formato que os apps autenticadores usam) ----------
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

const base32Encode = (buf) => {
    let bits = 0;
    let value = 0;
    let out = '';
    for (const byte of buf) {
        value = (value << 8) | byte;
        bits += 8;
        while (bits >= 5) {
            out += ALPHABET[(value >>> (bits - 5)) & 31];
            bits -= 5;
        }
    }
    if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
    return out;
};

const base32Decode = (str) => {
    const clean = String(str).toUpperCase().replace(/[^A-Z2-7]/g, '');
    let bits = 0;
    let value = 0;
    const out = [];
    for (const ch of clean) {
        value = (value << 5) | ALPHABET.indexOf(ch);
        bits += 5;
        if (bits >= 8) {
            out.push((value >>> (bits - 8)) & 255);
            bits -= 8;
        }
    }
    return Buffer.from(out);
};

// ---------- Códigos ----------
const hotp = (secret, counter) => {
    const msg = Buffer.alloc(8);
    msg.writeBigUInt64BE(BigInt(counter));
    const hmac = crypto.createHmac('sha1', secret).update(msg).digest();
    const offset = hmac[hmac.length - 1] & 0x0f;
    const code = (hmac.readUInt32BE(offset) & 0x7fffffff) % 10 ** DIGITS;
    return String(code).padStart(DIGITS, '0');
};

const currentStep = (now = Date.now()) => Math.floor(now / 1000 / STEP_SECONDS);

/**
 * Confere um código. Aceita 1 passo de tolerância (relógio do celular
 * adiantado/atrasado ~30 s) e recusa códigos já usados (replay).
 * @returns {number|null} o passo aceito (para gravar como "último usado") ou null
 */
const verify = (secretBase32, code, lastUsedStep = -1) => {
    const digits = String(code || '').replace(/\s/g, '');
    if (!/^\d{6}$/.test(digits)) return null;
    const secret = base32Decode(secretBase32);
    const now = currentStep();
    for (const step of [now - 1, now, now + 1]) {
        if (step <= lastUsedStep) continue;
        const expected = Buffer.from(hotp(secret, step));
        if (crypto.timingSafeEqual(expected, Buffer.from(digits))) return step;
    }
    return null;
};

const generateSecret = () => base32Encode(crypto.randomBytes(20)); // 160 bits

const otpauthUrl = (secretBase32, accountName) => {
    const label = encodeURIComponent(`${ISSUER}:${accountName}`);
    return `otpauth://totp/${label}?secret=${secretBase32}&issuer=${encodeURIComponent(ISSUER)}&algorithm=SHA1&digits=${DIGITS}&period=${STEP_SECONDS}`;
};

// ---------- Criptografia do segredo no banco ----------
// Chave própria (TOTP_ENCRYPTION_KEY) recomendada: assim trocar o JWT_SECRET
// (ex.: após um vazamento) não inutiliza o 2FA de todos os admins. Sem ela,
// continua derivando do JWT_SECRET (compatível com os segredos já gravados).
const deriveKey = (material) => Buffer.from(crypto.hkdfSync('sha256', Buffer.from(material || ''), Buffer.alloc(0), Buffer.from('rafflehub-totp-v1'), 32));
const keys = () => {
    const list = [process.env.TOTP_ENCRYPTION_KEY, process.env.JWT_SECRET].filter(Boolean);
    return [...new Set(list)].map(deriveKey);
};

const encrypt = (plain) => {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', keys()[0], iv);
    const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), data.toString('base64')].join(':');
};

// Tenta a chave atual e, se falhar, a derivada do JWT_SECRET (segredos antigos)
const decrypt = (stored) => {
    const [version, iv, tag, data] = String(stored || '').split(':');
    if (version !== 'v1') throw new Error('Formato de segredo 2FA desconhecido');
    let lastError;
    for (const k of keys()) {
        try {
            const decipher = crypto.createDecipheriv('aes-256-gcm', k, Buffer.from(iv, 'base64'));
            decipher.setAuthTag(Buffer.from(tag, 'base64'));
            return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8');
        } catch (error) {
            lastError = error;
        }
    }
    throw lastError || new Error('Sem chave para o segredo 2FA');
};

module.exports = { generateSecret, otpauthUrl, verify, encrypt, decrypt, hotp, base32Decode, currentStep };
