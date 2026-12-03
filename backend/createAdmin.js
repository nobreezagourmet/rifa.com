// Cria um administrador, ou promove/redefine a senha de um usuário existente.
//
// Uso:
//   npm run create-admin -- <email> ["Nome"] [telefone]
//   npm run create-admin -- <email> --reset-2fa     (perdeu o celular do 2FA)
//
// A senha é PEDIDA NA TELA, sem aparecer enquanto você digita. Ela nunca vai no
// comando: tudo que é digitado no comando fica salvo no histórico do terminal.
// Sem terminal interativo (automação), use a variável ADMIN_PASSWORD.
// Também aceita ADMIN_EMAIL, ADMIN_NAME, ADMIN_PHONE.
// A senha é criptografada pelo próprio model User (não criptografar aqui,
// senão ela é criptografada duas vezes e o login nunca funciona).
// Redefinir a senha (ou o 2FA) encerra todas as sessões abertas desse usuário.
require('dotenv').config({ quiet: true });
const mongoose = require('mongoose');
const User = require('./models/User');
const { checkAdminPassword } = require('./utils/passwordPolicy');
const { raiseAlert } = require('./utils/securityAlert');
const { unlockAccount } = require('./middleware/security');

const args = process.argv.slice(2);
const reset2fa = args.includes('--reset-2fa');
const [argEmail, argName, argPhone] = args.filter((a) => !a.startsWith('--'));
const email = (argEmail || process.env.ADMIN_EMAIL || '').trim().toLowerCase();
const name = argName || process.env.ADMIN_NAME || 'Administrador';
const phone = (argPhone || process.env.ADMIN_PHONE || '00000000000').replace(/\D/g, '');

// Conta de admin = acesso aos dados de todos os clientes: senha longa e variada
const adminPasswordError = (pw) => checkAdminPassword(pw, { email, name });

// Lê uma linha do teclado sem mostrar o que é digitado
const askHidden = (question) => new Promise((resolve) => {
    const { stdin, stdout } = process;
    stdout.write(question);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    let value = '';
    const finish = () => {
        stdin.setRawMode(false);
        stdin.pause();
        stdin.removeListener('data', onData);
        stdout.write('\n');
    };
    function onData(chunk) {
        for (const ch of chunk) {
            if (ch === '\r' || ch === '\n') {
                finish();
                resolve(value);
                return;
            }
            if (ch === '\u0003') { // Ctrl+C
                finish();
                process.exit(130);
            }
            if (ch === '\u007f' || ch === '\b') {
                value = value.slice(0, -1);
            } else if (ch >= ' ') {
                value += ch;
            }
        }
    }
    stdin.on('data', onData);
});

const readPassword = async () => {
    if (process.env.ADMIN_PASSWORD) return process.env.ADMIN_PASSWORD;
    if (!process.stdin.isTTY) {
        throw new Error('Sem terminal interativo para digitar a senha. Defina a variável ADMIN_PASSWORD.');
    }
    console.log('A senha não aparece enquanto você digita (nem asteriscos). Pode colar.');
    const first = await askHidden('Senha do administrador: ');
    const second = await askHidden('Repita a senha: ');
    if (first !== second) throw new Error('As senhas não conferem. Nada foi alterado.');
    return first;
};

const main = async () => {
    if (!process.env.MONGO_URI) {
        throw new Error('MONGO_URI não definido (crie o arquivo backend/.env)');
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        throw new Error('Informe um e-mail válido. Uso: npm run create-admin -- <email> ["Nome"] [telefone]');
    }
    // Proteção contra o uso antigo "<email> <senha> <nome>": a senha viraria o NOME do admin
    if (argName && !/\s/.test(argName) && /[a-z]/.test(argName) && /[A-Z]/.test(argName) && /\d/.test(argName)) {
        throw new Error('O segundo valor parece uma senha. A senha não vai mais no comando (ficaria no histórico do terminal): '
            + 'rode só  npm run create-admin -- <email> "Nome"  e digite a senha quando for pedida. '
            + 'Recomendado: apague essa linha do histórico do terminal.');
    }

    const password = await readPassword();
    const weak = adminPasswordError(password);
    if (weak) throw new Error(weak);

    await mongoose.connect(process.env.MONGO_URI);

    // Tudo que este comando faz fica registrado no painel (Segurança): quem tiver
    // acesso ao banco não cria admin nem troca a senha do admin em silêncio.
    const viaTerminal = { ip: 'terminal', notifyEmail: false };
    let user = await User.findOne({ email });
    if (user) {
        const wasAdmin = user.isAdmin;
        user.isAdmin = true;
        user.password = password;
        user.status = 'active';
        if (reset2fa) {
            user.totpEnabled = false;
            user.totpSecret = null;
            user.totpPendingSecret = null;
            user.totpLastStep = -1;
        }
        await user.save();
        // Senha nova = sai de qualquer bloqueio por senhas/códigos errados (ex.: invasor travou o painel)
        await unlockAccount(email);
        console.log(`✅ Usuário promovido a administrador e senha redefinida: ${email}`);
        console.log('✅ Bloqueios por senha/código errado desta conta foram zerados.');
        if (reset2fa) console.log('✅ Verificação em duas etapas removida: configure de novo no painel.');
        await raiseAlert(reset2fa ? 'twofa_desativado' : (wasAdmin ? 'senha_admin_alterada' : 'admin_criado'), {
            ...viaTerminal,
            user,
            detail: `Pelo terminal (npm run create-admin): ${wasAdmin ? 'senha redefinida' : 'conta promovida a administrador'}${reset2fa ? ' e 2FA removido' : ''}.`,
        });
    } else {
        user = await User.create({ name, email, phone, password, isAdmin: true });
        console.log(`✅ Administrador criado: ${email}`);
        console.log('➡️  No primeiro acesso ao painel, ative a verificação em duas etapas.');
        await raiseAlert('admin_criado', { ...viaTerminal, user, detail: 'Pelo terminal (npm run create-admin).' });
    }
};

main()
    .then(() => mongoose.disconnect())
    .then(() => process.exit(0))
    .catch(async (error) => {
        console.error(`❌ ${error.message}`);
        await mongoose.disconnect().catch(() => {});
        process.exit(1);
    });
