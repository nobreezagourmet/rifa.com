// Mascara dados pessoais antes de irem para os logs do servidor
// (os logs ficam no painel do Render, visíveis para quem tiver acesso a ele).
// "joao.silva@gmail.com" → "jo***@gmail.com"
const maskEmail = (email) => {
    const value = String(email || '');
    const at = value.lastIndexOf('@');
    if (at < 1) return value ? '***' : '';
    return `${value.slice(0, Math.min(2, at))}***${value.slice(at)}`;
};

module.exports = { maskEmail };
