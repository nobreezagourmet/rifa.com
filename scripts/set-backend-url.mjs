// Troca o endereço do backend em todos os lugares que o site usa:
//   - services/api.ts   (endereço padrão da API, se VITE_API_URL não for definido)
//   - vercel.json       (CSP: img-src e connect-src)
//   - netlify.toml      (CSP: img-src e connect-src)
// Uso: node scripts/set-backend-url.mjs https://rafflehub-api.onrender.com
import { readFileSync, writeFileSync } from 'node:fs';

const arg = process.argv[2];
let url;
try {
  url = new URL(arg);
} catch {
  console.error('Uso: node scripts/set-backend-url.mjs https://seu-backend.onrender.com');
  process.exit(1);
}
if (url.protocol !== 'https:') {
  console.error('O backend em produção precisa usar https://');
  process.exit(1);
}
const origin = url.origin;

const files = {
  'services/api.ts': (s) => s.replace(
    /const DEFAULT_API_URL = '[^']*';/,
    `const DEFAULT_API_URL = '${origin}/api';`
  ),
  'vercel.json': (s) => s.replace(/(img-src 'self' data: blob: )https:\/\/[^\s;]+/, `$1${origin}`)
    .replace(/(connect-src 'self' )https:\/\/[^\s;]+/, `$1${origin}`),
  'netlify.toml': (s) => s.replace(/(img-src 'self' data: blob: )https:\/\/[^\s;]+/, `$1${origin}`)
    .replace(/(connect-src 'self' )https:\/\/[^\s;]+/, `$1${origin}`),
};

for (const [file, update] of Object.entries(files)) {
  const before = readFileSync(file, 'utf8');
  const after = update(before);
  if (!after.includes(origin)) {
    console.error(`❌ ${file}: não encontrei onde trocar o endereço`);
    process.exit(1);
  }
  writeFileSync(file, after);
  console.log(`${before === after ? '=' : '✔'} ${file}`);
}
console.log(`\nBackend definido como ${origin}. Rode "npm run build" e publique o site de novo.`);
