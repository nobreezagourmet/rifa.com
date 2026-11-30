// Converte caminhos relativos (ex.: /uploads/arquivo.jpg) em URL absoluta do
// backend, para que o frontend (hospedado em outro domínio) consiga exibir.
// Produção: sempre PUBLIC_URL (o servidor não sobe sem ele — ver server.js).
// O cabeçalho Host da requisição só é usado no desenvolvimento local, porque
// pode ser falsificado por quem faz a requisição.
const toPublicUrl = (req, url) => {
    if (!url) return null;
    if (/^(https?:)?\/\//i.test(url) || url.startsWith('data:')) return url;

    const configured = process.env.PUBLIC_URL;
    if (!configured && process.env.NODE_ENV === 'production') return url; // nunca confia no Host
    const base = (configured || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
    return `${base}${url.startsWith('/') ? '' : '/'}${url}`;
};

module.exports = { toPublicUrl };
