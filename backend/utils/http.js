// Helpers comuns dos controllers.

// Erro com status HTTP (o tratador de erros do server.js usa `status`)
const httpError = (status, message) => Object.assign(new Error(message), { status });

// Escapa texto do usuário antes de virar RegExp (busca segura, sem operadores)
const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ID do MongoDB em texto (24 hex). Recusa objetos/operadores vindos do JSON.
const isObjectIdString = (v) => typeof v === 'string' && /^[a-f0-9]{24}$/i.test(v);

module.exports = { httpError, escapeRegex, isObjectIdString };
