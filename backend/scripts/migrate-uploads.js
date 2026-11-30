// Copia as imagens antigas da pasta backend/uploads para o MongoDB (GridFS),
// mantendo o MESMO nome: as rifas e a logo já cadastradas continuam funcionando.
// Pode rodar quantas vezes quiser: imagens já copiadas são puladas.
//
// Uso (na pasta backend):  npm run migrate-uploads
// Depois de conferir o site, a pasta backend/uploads pode ser apagada.
require('dotenv').config({ quiet: true });
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const { detectImage, BUCKET } = require('../middleware/uploadMiddleware');

const DIR = path.join(__dirname, '..', 'uploads');

const main = async () => {
    if (!process.env.MONGO_URI) throw new Error('MONGO_URI não definido (crie o arquivo backend/.env)');
    if (!fs.existsSync(DIR)) {
        console.log('Nenhuma pasta backend/uploads: nada para migrar.');
        return;
    }
    await mongoose.connect(process.env.MONGO_URI);
    const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: BUCKET });

    let copied = 0;
    let skipped = 0;
    let invalid = 0;
    for (const name of fs.readdirSync(DIR)) {
        const file = path.join(DIR, name);
        if (!fs.statSync(file).isFile() || !/^[\w-]+\.[a-z0-9]+$/i.test(name)) continue;
        if (await bucket.find({ filename: name }).limit(1).hasNext()) {
            skipped += 1;
            continue;
        }
        const buffer = fs.readFileSync(file);
        const kind = detectImage(buffer);
        if (!kind) {
            console.warn(`⚠️  ${name}: não é uma imagem válida, ignorado`);
            invalid += 1;
            continue;
        }
        await new Promise((resolve, reject) => {
            const stream = bucket.openUploadStream(name, { metadata: { contentType: kind.type } });
            stream.once('error', reject).once('finish', resolve);
            stream.end(buffer);
        });
        console.log(`✔ ${name} (${Math.round(buffer.length / 1024)} KB)`);
        copied += 1;
    }
    console.log(`\nCopiadas: ${copied} · já estavam no banco: ${skipped} · inválidas: ${invalid}`);
};

main()
    .then(() => mongoose.disconnect())
    .then(() => process.exit(0))
    .catch(async (error) => {
        console.error(`❌ ${error.message}`);
        await mongoose.disconnect().catch(() => {});
        process.exit(1);
    });
