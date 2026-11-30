// Converte caminhos relativos (ex.: /uploads/arquivo.jpg) em URL absoluta do
// backend, para que o frontend (hospedado em outro domínio) consiga exibir.
// PUBLIC_URL pode ser definido para forçar a origem (ex.: https://api.meusite.com).
const toPublicUrl = (req, url) => {
    if (!url) return null;
    if (/^(https?:)?\/\//i.test(url) || url.startsWith('data:')) return url;

    const base = (process.env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
    return `${base}${url.startsWith('/') ? '' : '/'}${url}`;
};

module.exports = { toPublicUrl };
