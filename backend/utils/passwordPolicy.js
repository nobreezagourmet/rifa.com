// Regras de senha usadas no cadastro de clientes e na criação de admins.
// Bloqueia as senhas mais comuns em vazamentos (as primeiras que um atacante
// testa) e senhas montadas com o próprio e-mail ou nome.

const COMMON = new Set([
    // Sequências e repetições
    '12345678', '123456789', '1234567890', '12345678910', '87654321', '11111111', '00000000',
    '22222222', '88888888', '99999999', '12341234', '11223344', '12121212', '123123123',
    '147258369', '159753456', '963852741', '01020304', 'abcd1234', 'abc12345', '1q2w3e4r',
    '1q2w3e4r5t', 'qwertyui', 'qwerty123', 'qwerty12', 'asdfghjk', 'zxcvbnm1', 'qazwsxedc',
    'aaaaaaaa', 'abcdefgh', '1qaz2wsx',
    // Inglês
    'password', 'password1', 'password12', 'password123', 'passw0rd', 'iloveyou', 'sunshine',
    'princess', 'football', 'baseball', 'welcome1', 'letmein1', 'monkey12', 'dragon12',
    'master12', 'superman', 'trustno1', 'whatever', 'admin123', 'admin1234', 'administrator',
    'changeme', 'test1234', 'testando', 'qwertyuiop',
    // Português / Brasil
    'senha123', 'senha1234', 'senha12345', 'minhasenha', 'mudar123', 'brasil123', 'brasil2026',
    'flamengo', 'flamengo1', 'corinthians', 'palmeiras', 'saopaulo', 'vasco123', 'gremio123',
    'internacional', 'cruzeiro', 'botafogo', 'santos123', 'eusouodono', 'amorzinho', 'meuamor1',
    'teamo123', 'gabriel1', 'mariana1', 'beatriz1', 'deus1234', 'jesus123', 'jesuscristo',
    'rifa1234', 'rifa12345', 'sorteio1', 'raffle123', 'rafflehub', 'cotaaki', 'cotaaki1', 'cotaaki123', 'cotaaki2026',
]);

/**
 * @returns {string|null} mensagem de erro, ou null se a senha for aceita
 */
// O bcrypt só lê os primeiros 72 BYTES da senha e ignora o resto em silêncio:
// "minhasenha...(72)XYZ" e "minhasenha...(72)ABC" virariam a mesma senha.
// Letras com acento ocupam 2 bytes, emojis 4.
const BCRYPT_MAX_BYTES = 72;

const checkPassword = (password, { min = 8, max = BCRYPT_MAX_BYTES, email = '', name = '' } = {}) => {
    if (typeof password !== 'string' || password.length < min || password.length > max) {
        return `A senha deve ter entre ${min} e ${max} caracteres`;
    }
    if (Buffer.byteLength(password, 'utf8') > BCRYPT_MAX_BYTES) {
        return `A senha é longa demais: o máximo é ${BCRYPT_MAX_BYTES} caracteres (letras com acento e emojis contam como 2 ou mais)`;
    }
    const lower = password.toLowerCase();
    if (COMMON.has(lower) || /^(.)\1+$/.test(password) || /^\d+$/.test(password) && new Set(password).size <= 3) {
        return 'Essa senha é muito comum e fácil de adivinhar. Escolha outra.';
    }
    const emailUser = String(email).toLowerCase().split('@')[0];
    if (emailUser.length >= 4 && lower.includes(emailUser)) {
        return 'A senha não pode conter o seu e-mail';
    }
    const firstName = String(name).trim().split(/\s+/)[0].toLowerCase();
    if (firstName.length >= 4 && lower.replace(/[^a-zà-ú]/g, '') === firstName) {
        return 'A senha não pode ser só o seu nome';
    }
    return null;
};

// Conta de admin = acesso aos dados de todos os clientes: senha longa e variada.
// Vale em todo lugar onde a senha do admin muda (terminal, painel, site, recuperação).
const ADMIN_MIN = 12;
const checkAdminPassword = (password, { email = '', name = '' } = {}) => {
    if (typeof password !== 'string' || password.length < ADMIN_MIN || !/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/\d/.test(password)) {
        return `A senha do administrador deve ter pelo menos ${ADMIN_MIN} caracteres, com letra maiúscula, minúscula e número`;
    }
    return checkPassword(password, { min: ADMIN_MIN, email, name });
};

module.exports = { checkPassword, checkAdminPassword, BCRYPT_MAX_BYTES };
