// CSS do painel admin (backend/public/admin.css), gerado com:
//   npm run build:admin-css
// Rodar de novo sempre que mudar classes em backend/public/index-unificado.html ou admin.js.
/** @type {import('tailwindcss').Config} */
export default {
  content: ['./backend/public/index-unificado.html', './backend/public/admin.js'],
  theme: { extend: {} },
  plugins: [],
};
