// Regras de e-mail (o e-mail já chega aqui em minúsculas).
//
// E-mail NOVO (cadastro, troca de e-mail, "Fale conosco"): só os caracteres de um
// e-mail comum. Nada de < > " ' ( ) , ; : — um "e-mail" como <svg/onload=...>@x.co
// viraria código dentro das outras telas.
const EMAIL_REGEX = /^[a-z0-9._%+-]{1,64}@(?:[a-z0-9-]{1,63}\.){1,8}(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;

// E-mail de conta que JÁ existe (recuperação de senha): a regra antiga, mais
// aberta, para nenhuma conta antiga ficar sem conseguir recuperar a senha.
const LEGACY_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

module.exports = { EMAIL_REGEX, LEGACY_EMAIL_REGEX };
