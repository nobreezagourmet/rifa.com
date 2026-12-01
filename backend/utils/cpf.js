// CPF do pagador: o gateway (AlphaHub) exige e confere os dígitos verificadores.

// Só os dígitos ("123.456.789-09" → "12345678909")
const normalizeCpf = (value) => String(value ?? '').replace(/\D/g, '');

const isValidCpf = (value) => {
    const cpf = normalizeCpf(value);
    if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false;

    const digit = (len) => {
        let sum = 0;
        for (let i = 0; i < len; i += 1) sum += Number(cpf[i]) * (len + 1 - i);
        const rest = (sum * 10) % 11;
        return rest === 10 ? 0 : rest;
    };
    return digit(9) === Number(cpf[9]) && digit(10) === Number(cpf[10]);
};

module.exports = { normalizeCpf, isValidCpf };
