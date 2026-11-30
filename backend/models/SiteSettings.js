const mongoose = require('mongoose');

// Configurações visuais do site (documento único, key = 'site'):
// logo do cabeçalho, enviada pelo painel admin.
const siteSettingsSchema = mongoose.Schema({
    key: { type: String, required: true, unique: true, default: 'site' },
    logoFileName: { type: String, default: null },
}, {
    timestamps: true,
});

module.exports = mongoose.model('SiteSettings', siteSettingsSchema);
