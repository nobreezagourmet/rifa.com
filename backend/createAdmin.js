// Cria um administrador, ou promove/redefine a senha de um usuário existente.
//
// Uso:
//   npm run create-admin -- <email> <senha> ["Nome"] [telefone]
//
// Também aceita as variáveis ADMIN_EMAIL, ADMIN_PASSWORD, ADMIN_NAME, ADMIN_PHONE.
// A senha é criptografada pelo próprio model User (não criptografar aqui,
// senão ela é criptografada duas vezes e o login nunca funciona).
require('dotenv').config();
const mongoose = require('mongoose');
const User = require('./models/User');

const [, , argEmail, argPassword, argName, argPhone] = process.argv;
const email = (argEmail || process.env.ADMIN_EMAIL || '').trim().toLowerCase();
const password = argPassword || process.env.ADMIN_PASSWORD || '';
const name = argName || process.env.ADMIN_NAME || 'Administrador';
const phone = (argPhone || process.env.ADMIN_PHONE || '00000000000').replace(/\D/g, '');

const main = async () => {
    if (!process.env.MONGO_URI) {
        throw new Error('MONGO_URI não definido (crie o arquivo backend/.env)');
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        throw new Error('Informe um e-mail válido. Uso: npm run create-admin -- <email> <senha> ["Nome"]');
    }
    // Conta de admin = acesso aos dados de todos os clientes: senha longa e variada
    if (password.length < 12 || !/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/d/.test(password)) {
        throw new Error('A senha do administrador deve ter pelo menos 12 caracteres, com maiúscula, minúscula e número');
    }

    await mongoose.connect(process.env.MONGO_URI);

    let user = await User.findOne({ email });
    if (user) {
        user.isAdmin = true;
        user.password = password;
        user.status = 'active';
        await user.save();
        console.log(`✅ Usuário existente promovido a administrador e senha redefinida: ${email}`);
    } else {
        user = await User.create({ name, email, phone, password, isAdmin: true });
        console.log(`✅ Administrador criado: ${email}`);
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
