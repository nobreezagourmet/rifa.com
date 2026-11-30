// Imagens enviadas pelo painel (fotos das rifas e logo) ficam guardadas no
// próprio MongoDB (GridFS, coleções images.files / images.chunks).
// Antes ficavam no disco do servidor, que o Render apaga a cada deploy/reinício.
//
// O link público continua o mesmo: /uploads/<nome-do-arquivo>.
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const mongoose = require('mongoose');
const { uploadsCsp } = require('./security');

const BUCKET = 'images';
const MAX_BYTES = 10 * 1024 * 1024; // 10MB
// Pasta antiga: só leitura, para imagens enviadas antes da mudança (ver scripts/migrate-uploads)
const LEGACY_DIR = path.join(__dirname, '../uploads');

// Tipo REAL do arquivo pela assinatura binária (o tipo informado pelo navegador
// pode ser falsificado). Daqui sai a extensão e o Content-Type servido.
const detectImage = (buf) => {
    if (!buf || buf.length < 12) return null;
    const hex = buf.subarray(0, 12).toString('hex');
    if (hex.startsWith('ffd8ff')) return { ext: '.jpg', type: 'image/jpeg' };
    if (hex.startsWith('89504e470d0a1a0a')) return { ext: '.png', type: 'image/png' };
    if (hex.startsWith('474946383761') || hex.startsWith('474946383961')) return { ext: '.gif', type: 'image/gif' };
    if (hex.startsWith('52494646') && buf.subarray(8, 12).toString('ascii') === 'WEBP') return { ext: '.webp', type: 'image/webp' };
    return null;
};

const ALLOWED_MIME = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/gif', 'image/webp']);

// O arquivo fica na memória só durante a requisição (rotas de admin, já autenticadas)
const multerUpload = multer({
    storage: multer.memoryStorage(),
    fileFilter: (req, file, cb) => {
        if (ALLOWED_MIME.has(file.mimetype)) return cb(null, true);
        const err = new Error('Tipo de arquivo não permitido. Apenas imagens (JPG, PNG, GIF, WEBP) são aceitas.');
        err.status = 400;
        return cb(err, false);
    },
    limits: { fileSize: MAX_BYTES, files: 1, fields: 20, fieldSize: 100 * 1024 },
});

const bucket = () => {
    if (mongoose.connection.readyState !== 1) {
        throw Object.assign(new Error('Banco de dados indisponível'), { status: 503 });
    }
    return new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: BUCKET });
};

// Nome de arquivo seguro (só letras, números, "_", "-" e "."): impede "../" e afins
const safeName = (fileName) => (typeof fileName === 'string' && /^[\w-]+\.[a-z0-9]+$/i.test(fileName) && fileName.length <= 100 ? fileName : null);

// Grava o buffer no GridFS e devolve o nome gerado
const saveImage = (buffer, kind) => new Promise((resolve, reject) => {
    const filename = `${Date.now()}_${crypto.randomBytes(8).toString('hex')}${kind.ext}`;
    const stream = bucket().openUploadStream(filename, { metadata: { contentType: kind.type } });
    stream.once('error', reject);
    stream.once('finish', () => resolve(filename));
    stream.end(buffer);
});

// Apaga a imagem do banco (e a cópia antiga do disco, se existir). Nunca lança erro.
const deleteImage = async (fileName) => {
    const name = safeName(fileName);
    if (!name) return false;
    let removed = false;
    try {
        const b = bucket();
        for (const file of await b.find({ filename: name }).toArray()) {
            await b.delete(file._id);
            removed = true;
        }
    } catch (error) {
        console.error(`[imagens] falha ao apagar ${name}:`, error.message);
    }
    const legacy = path.join(LEGACY_DIR, name);
    if (fs.existsSync(legacy)) {
        try { fs.unlinkSync(legacy); removed = true; } catch { /* ignora */ }
    }
    return removed;
};

// Depois do multer: confere o conteúdo real e grava no banco.
// Os controllers continuam usando req.file.filename como antes.
const storeImage = async (req, res, next) => {
    if (!req.file) return next();
    const kind = detectImage(req.file.buffer);
    if (!kind) {
        req.file = undefined;
        return res.status(400).json({ success: false, message: 'O arquivo enviado não é uma imagem válida (JPG, PNG, GIF ou WEBP).' });
    }
    try {
        req.file.filename = await saveImage(req.file.buffer, kind);
        req.file.buffer = undefined; // libera a memória
        return next();
    } catch (error) {
        return next(error);
    }
};

// Uso nas rotas: ...upload.single('image')... → mesma API de antes
const upload = {
    single: (field) => [multerUpload.single(field), storeImage],
};

// Serve as imagens como conteúdo inerte (CSP sandbox + nosniff): mesmo que
// alguém conseguisse subir algo malicioso, não executa script nenhum.
const serveImage = async (req, res) => {
    const name = safeName(req.params.name);
    if (!name) return res.status(404).json({ success: false, message: 'Não encontrado' });

    try {
        const b = bucket();
        const [file] = await b.find({ filename: name }).sort({ uploadDate: -1 }).limit(1).toArray();
        if (file) {
            const type = (file.metadata && file.metadata.contentType) || 'application/octet-stream';
            res.setHeader('Content-Type', type);
            res.setHeader('Content-Length', String(file.length));
            // O nome é único e o arquivo nunca muda: pode ficar em cache por muito tempo
            res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
            res.setHeader('ETag', `"${file._id}"`);
            if (req.headers['if-none-match'] === `"${file._id}"`) return res.status(304).end();
            if (req.method === 'HEAD') return res.end();
            return b.openDownloadStream(file._id)
                .once('error', () => { if (!res.headersSent) res.status(500); res.end(); })
                .pipe(res);
        }
    } catch (error) {
        return res.status(error.status || 500).json({ success: false, message: error.status ? error.message : 'Erro ao carregar a imagem' });
    }

    // Imagem antiga, ainda no disco (enviada antes da mudança)
    const legacy = path.join(LEGACY_DIR, name);
    if (fs.existsSync(legacy)) {
        const head = Buffer.alloc(12);
        const fd = fs.openSync(legacy, 'r');
        fs.readSync(fd, head, 0, 12, 0);
        fs.closeSync(fd);
        const kind = detectImage(head);
        if (kind) {
            res.setHeader('Content-Type', kind.type);
            res.setHeader('Cache-Control', 'public, max-age=604800');
            return fs.createReadStream(legacy).pipe(res);
        }
    }
    return res.status(404).json({ success: false, message: 'Imagem não encontrada' });
};

const configureUploads = (app) => {
    app.get('/uploads/:name', uploadsCsp, serveImage);
};

module.exports = {
    upload,
    configureUploads,
    deleteImage,
    detectImage,
    saveImage,
    BUCKET,
};
