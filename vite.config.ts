import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// A URL da API vem de VITE_API_URL (ver services/api.ts). O Vite já gera
// arquivos com hash no nome, então não é preciso nenhum "cache break" manual.
export default defineConfig({
  plugins: [react()],
  server: {
    // Só este computador acessa o servidor de desenvolvimento. Antes ele ficava
    // aberto para toda a rede (Wi-Fi), expondo arquivos do projeto.
    // Para testar no celular: DEV_HOST=0.0.0.0 npm run dev
    host: process.env.DEV_HOST || 'localhost',
    port: 3000,
    strictPort: true,
    fs: { strict: true, deny: ['.env', '.env.*', '*.{crt,pem,key}', '**/backend/**'] },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
});
