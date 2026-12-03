const asyncHandler = require('express-async-handler');
const SiteSettings = require('../models/SiteSettings');
const { deleteImage } = require('../middleware/uploadMiddleware');
const { toPublicUrl } = require('../utils/publicUrl');

// Imagens da identidade visual que o admin pode trocar
const KINDS = { logo: 'logoFileName' };

const getDoc = async () => (await SiteSettings.findOne({ key: 'site' })) || new SiteSettings({ key: 'site' });

const MAX_FOOTER_LOGOS = 12;

const format = (doc, req) => ({
    logoUrl: doc.logoFileName ? toPublicUrl(req, `/uploads/${doc.logoFileName}`) : null,
    footerLogos: (doc.footerLogos || []).map((l) => ({
        id: l.fileName,
        name: l.name || '',
        group: l.group || '',
        link: l.link || '',
        url: toPublicUrl(req, `/uploads/${l.fileName}`),
    })),
    updatedAt: doc.updatedAt || null,
});

const fieldFor = async (req, res) => {
    // Só as chaves do próprio objeto ("__proto__", "constructor"... não contam)
    const field = Object.prototype.hasOwnProperty.call(KINDS, req.params.kind) ? KINDS[req.params.kind] : null;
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

// @desc    Adiciona uma logo ao rodapé do site (multipart "image" + "name" opcional)
// @route   POST /api/admin/settings/footer-logos
// @access  Private/Admin
const addFooterLogo = asyncHandler(async (req, res) => {
    if (!req.file) {
        res.status(400);
        throw new Error('Envie uma imagem (JPG, PNG, GIF ou WEBP)');
    }
    const doc = await getDoc();
    if ((doc.footerLogos || []).length >= MAX_FOOTER_LOGOS) {
        await deleteImage(req.file.filename);
        res.status(400);
        throw new Error(`O rodapé aceita até ${MAX_FOOTER_LOGOS} logos. Remova uma antes de enviar outra.`);
    }
    // Textos sem < > (não viram HTML). Nome = texto alternativo da imagem.
    const clean = (v, max) => (typeof v === 'string' ? v.replace(/[<>]/g, '').trim().slice(0, max) : '');
    const name = clean(req.body.name, 60);
    const group = clean(req.body.group, 40);
    // Link de verificação do selo: só https (nada de javascript: ou http sem criptografia)
    let link = clean(req.body.link, 300);
    if (link) {
        let parsed = null;
        try { parsed = new URL(link); } catch { /* inválido */ }
        if (!parsed || parsed.protocol !== 'https:') {
            await deleteImage(req.file.filename);
            res.status(400);
            throw new Error('O link precisa começar com https:// (ex.: a página de verificação do selo)');
        }
        link = parsed.href;
    }
    doc.footerLogos.push({ fileName: req.file.filename, name, group, link });
    await doc.save();
    res.json({ success: true, message: 'Logo adicionada ao rodapé', data: format(doc, req) });
});

// @desc    Remove uma logo do rodapé
// @route   DELETE /api/admin/settings/footer-logos/:id
// @access  Private/Admin
const removeFooterLogo = asyncHandler(async (req, res) => {
    const doc = await getDoc();
    const item = (doc.footerLogos || []).find((l) => l.fileName === req.params.id);
    if (!item) {
        res.status(404);
        throw new Error('Logo não encontrada');
    }
    doc.footerLogos = doc.footerLogos.filter((l) => l.fileName !== req.params.id);
    await doc.save();
    await deleteImage(item.fileName);
    res.json({ success: true, message: 'Logo removida do rodapé', data: format(doc, req) });
});

module.exports = { getSiteSettings, uploadSiteImage, removeSiteImage, addFooterLogo, removeFooterLogo };
