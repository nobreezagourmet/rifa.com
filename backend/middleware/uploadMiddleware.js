const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const { uploadsCsp } = require('./security');

const UPLOAD_DIR = path.join(__dirname, '../uploads');

// A extensão do arquivo salvo vem do TIPO aceito, nunca do nome enviado
// (antes "virus.html" com tipo "image/png" era salvo como .html).
const EXT_BY_MIME = {
    'image/jpeg': '.jpg',
    'image/jpg': '.jpg',
    'image/png': '.png',
    'image/gif': '.gif',
    'image/webp': '.webp',
};

// Assinatura binária (primeiros bytes) de cada formato aceito
const looksLikeImage = (buf) => {
    if (buf.length < 12) return false;
    const hex = buf.subarray(0, 12).toString('hex');
    return hex.startsWith('ffd8ff') // JPEG
        || hex.startsWith('89504e470d0a1a0a') // PNG
        || hex.startsWith('474946383761') || hex.startsWith('474946383961') // GIF87a / GIF89a
        || (hex.startsWith('52494646') && buf.subarray(8, 12).toString('ascii') === 'WEBP'); // RIFF....WEBP
};

const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, UPLOAD_DIR),
    filename: (req, file, cb) => {
        cb(null, `${Date.now()}_${crypto.randomBytes(8).toString('hex')}${EXT_BY_MIME[file.mimetype] || '.bin'}`);
    },
});

const fileFilter = (req, file, cb) => {
    if (EXT_BY_MIME[file.mimetype]) return cb(null, true);
    const err = new Error('Tipo de arquivo não permitido. Apenas imagens (JPG, PNG, GIF, WEBP) são aceitas.');
    err.status = 400;
    cb(err, false);
};

const multerUpload = multer({
    storage,
    fileFilter,
    limits: {
        fileSize: 10 * 1024 * 1024, // 10MB
        files: 1,
        fields: 20,
        fieldSize: 100 * 1024,
    },
});

// Nome de arquivo seguro (impede "../" ao apagar)
const safeName = (fileName) => (typeof fileName === 'string' && /^[\w.-]+$/.test(fileName) ? fileName : null);

const deleteImage = (fileName) => {
    const name = safeName(fileName);
    if (!name) return false;
    const filePath = path.join(UPLOAD_DIR, name);
    if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
        return true;
    }
    return false;
};

// Depois do upload, confere o conteúdo real do arquivo (o tipo informado pelo
// navegador pode ser falsificado). Se não for imagem, apaga e recusa.
const verifyImage = (req, res, next) => {
    if (!req.file) return next();
    try {
        const fd = fs.openSync(req.file.path, 'r');
        const head = Buffer.alloc(12);
        fs.readSync(fd, head, 0, 12, 0);
        fs.closeSync(fd);
        if (looksLikeImage(head)) return next();
    } catch {
        // cai no erro abaixo
    }
    deleteImage(req.file.filename);
    req.file = undefined;
    return res.status(400).json({ success: false, message: 'O arquivo enviado não é uma imagem válida (JPG, PNG, GIF ou WEBP).' });
};

// Uso nas rotas: ...upload.single('image')... → mantém a mesma API, já com a verificação
const upload = {
    single: (field) => [multerUpload.single(field), verifyImage],
};

const configureUploads = (app) => {
    if (!fs.existsSync(UPLOAD_DIR)) {
        fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    }
    app.use('/uploads', uploadsCsp, express.static(UPLOAD_DIR, {
        dotfiles: 'deny',
        index: false,
        redirect: false,
        maxAge: '7d',
    }));
};

module.exports = {
    upload,
    configureUploads,
    deleteImage,
};
