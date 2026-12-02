const mongoose = require('mongoose');

// Configurações visuais do site (documento único, key = 'site'):
// logo do cabeçalho, enviada pelo painel admin.
const siteSettingsSchema = mongoose.Schema({
    key: { type: String, required: true, unique: true, default: 'site' },
    logoFileName: { type: String, default: null },
    // Logos do rodapé (parceiros, selos, meios de pagamento...), na ordem de envio
    footerLogos: {
        type: [{
            fileName: { type: String, required: true },
            name: { type: String, default: '' },
            // Título do grupo no rodapé (ex.: "Certificado", "Segurança")
            group: { type: String, default: '' },
            // Link de verificação do selo (https), aberto ao clicar
            link: { type: String, default: '' },
        }],
        default: [],
    },
}, {
    timestamps: true,
});

module.exports = mongoose.model('SiteSettings', siteSettingsSchema);
