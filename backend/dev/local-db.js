// Banco MongoDB LOCAL para desenvolvimento (não vai para produção).
// - Grava em disco: os dados de teste sobrevivem a reinícios do computador.
// - Pasta fora do OneDrive (o OneDrive trava os arquivos do banco):
//     %LOCALAPPDATA%\rafflehub-dev\db   (ou LOCAL_DB_PATH)
// - Replica set "rs0" em 127.0.0.1:27017 (o sistema usa transações, que exigem replica set).
// Uso (na pasta backend):  npm run dev:db      Para parar: Ctrl+C
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const { spawn } = require('child_process');
const { MongoBinary } = require('mongodb-memory-server-core');
const { MongoClient } = require('mongoose').mongo; // driver que já vem com o mongoose

const PORT = 27017;
const BASE = path.join(process.env.LOCALAPPDATA || os.homedir(), 'rafflehub-dev');
const DB_PATH = process.env.LOCAL_DB_PATH || path.join(BASE, 'db');
const LOG_PATH = path.join(BASE, 'mongod.log');
const URI = `mongodb://127.0.0.1:${PORT}/?directConnection=true`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const portOpen = () => new Promise((resolve) => {
    const s = net.connect(PORT, '127.0.0.1', () => { s.end(); resolve(true); });
    s.on('error', () => resolve(false));
});

(async () => {
    if (await portOpen()) {
        console.error(`❌ Já existe algo usando a porta ${PORT}. Feche o outro banco antes.`);
        process.exit(1);
    }
    fs.mkdirSync(DB_PATH, { recursive: true });

    console.log('[db] localizando o MongoDB (na 1ª vez ele é baixado, ~600 MB)...');
    const bin = await MongoBinary.getPath();

    const log = fs.openSync(LOG_PATH, 'a');
    const mongod = spawn(bin, [
        '--dbpath', DB_PATH,
        '--port', String(PORT),
        '--bind_ip', '127.0.0.1', // só este computador acessa
        '--replSet', 'rs0',
    ], { stdio: ['ignore', log, log], windowsHide: true });

    mongod.on('exit', (code) => {
        console.log(`[db] MongoDB encerrado (código ${code}). Detalhes em ${LOG_PATH}`);
        process.exit(code || 0);
    });

    for (let i = 0; i < 60 && !(await portOpen()); i += 1) await sleep(500);

    const client = await MongoClient.connect(URI);
    const admin = client.db('admin');
    try {
        await admin.command({ replSetGetStatus: 1 });
    } catch (error) {
        if (error.code !== 94) throw error; // 94 = NotYetInitialized (1ª execução)
        await admin.command({ replSetInitiate: { _id: 'rs0', members: [{ _id: 0, host: `127.0.0.1:${PORT}` }] } });
        console.log('[db] replica set criado (1ª execução)');
    }
    for (let i = 0; i < 60; i += 1) {
        const { ismaster } = await admin.command({ isMaster: 1 });
        if (ismaster) break;
        await sleep(500);
    }
    await client.close();

    console.log(`[db] ✅ MongoDB pronto em 127.0.0.1:${PORT} (replica set rs0)`);
    console.log(`[db] dados gravados em ${DB_PATH}`);

    // Desligamento limpo: pede ao próprio MongoDB para encerrar
    let stopping = false;
    const stop = async () => {
        if (stopping) return;
        stopping = true;
        console.log('[db] encerrando...');
        try {
            const c = await MongoClient.connect(URI, { serverSelectionTimeoutMS: 3000 });
            await c.db('admin').command({ shutdown: 1 }).catch(() => {});
            await c.close().catch(() => {});
        } catch {
            mongod.kill();
        }
    };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
})().catch((error) => {
    console.error('[db] ❌ falhou:', error.message);
    process.exit(1);
});
