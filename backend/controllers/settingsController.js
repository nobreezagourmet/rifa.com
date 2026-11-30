const asyncHandler = require('express-async-handler');
const SiteSettings = require('../models/SiteSettings');
const { deleteImage } = require('../middleware/uploadMiddleware');
const { toPublicUrl } = require('../utils/publicUrl');

// Imagens da identidade visual que o admin pode trocar
const KINDS = { logo: 'logoFileName' };

const getDoc = async () => (await SiteSettings.findOne({ key: 'site' })) || new SiteSettings({ key: 'site' });

const format = (doc, req) => ({
    logoUrl: doc.logoFileName ? toPublicUrl(req, `/uploads/${doc.logoFileName}`) : null,
    updatedAt: doc.updatedAt || null,
});

const fieldFor = async (req, res) => {
    const field = KINDS[req.params.kind];
    if (!field) {
        if (req.file) await deleteImage(req.file.filename);
        res.status(400);
        throw new Error('Tipo inválido: use "logo"');
    }
    return field;
};

// @desc    Identidade visual do site (logo)
// @route   GET /api/settings
// @access  Public
const getSiteSettings = asyncHandler(async (req, res) => {
    res.json({ success: true, data: format(await getDoc(), req) });
});

// @desc    Envia/troca a logo (campo multipart "image")
// @route   POST /api/admin/settings/logo
// @access  Private/Admin
const uploadSiteImage = asyncHandler(async (req, res) => {
    const field = await fieldFor(req, res);
    if (!req.file) {
        res.status(400);
        throw new Error('Envie uma imagem (JPG, PNG, GIF ou WEBP)');
    }

    const doc = await getDoc();
    const previous = doc[field];
    doc[field] = req.file.filename;
    await doc.save();
    if (previous) await deleteImage(previous);

    res.json({ success: true, message: 'Logo atualizada', data: format(doc, req) });
});

// @desc    Remove a logo (o site volta ao visual padrão)
// @route   DELETE /api/admin/settings/logo
// @access  Private/Admin
const removeSiteImage = asyncHandler(async (req, res) => {
    const field = await fieldFor(req, res);
    const doc = await getDoc();
    const previous = doc[field];
    doc[field] = null;
    await doc.save();
    if (previous) await deleteImage(previous);

    res.json({ success: true, message: 'Logo removida', data: format(doc, req) });
});

module.exports = { getSiteSettings, uploadSiteImage, removeSiteImage };
