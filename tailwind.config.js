// Tailwind compilado no build (antes vinha de cdn.tailwindcss.com em tempo de
// execução: um script de terceiros rodando dentro do site, com acesso à sessão).
/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './index.tsx', './App.tsx', './components/**/*.tsx'],
  theme: { extend: {} },
  plugins: [],
};
