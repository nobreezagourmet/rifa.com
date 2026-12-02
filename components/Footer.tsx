import React from 'react';
import { AppView, FooterLogo } from '../types';
import { MIN_AGE } from './AgeGate';

interface FooterProps {
  onNavigate: (view: AppView) => void;
  logos?: FooterLogo[];
}

// Os atalhos (meus números, regulamento, resultados) ficam na barra fixa do
// rodapé da tela (BottomNav); aqui ficam o atendimento e os avisos.
const Footer: React.FC<FooterProps> = ({ onNavigate, logos = [] }) => {
  return (
    <footer className="w-full max-w-4xl mx-auto mt-6 pb-4 space-y-4">
      {/* Atendimento */}
      <button
        type="button"
        onClick={() => onNavigate(AppView.CONTACT)}
        className="w-full flex items-center gap-4 bg-white border border-gray-200 hover:border-emerald-400 rounded-2xl shadow-sm p-4 text-left transition-colors"
      >
        <span className="w-11 h-11 shrink-0 rounded-xl bg-gray-900 text-white flex items-center justify-center">
          <i className="fa-regular fa-comment-dots text-lg"></i>
        </span>
        <span className="flex-1">
          <span className="block font-bold text-gray-900">Dúvidas? Fale com a nossa equipe</span>
          <span className="block text-sm text-gray-500">Pagamento, números, sorteio ou prêmio: respondemos por aqui.</span>
        </span>
        <i className="fa-solid fa-arrow-right text-gray-400"></i>
      </button>

      {/* Avisos */}
      <div className="text-center space-y-3 px-2">
        <p className="inline-flex items-center gap-2 text-sm text-gray-600">
          <span className="bg-gray-900 text-white text-xs font-extrabold rounded-full px-2 py-0.5">{MIN_AGE}+</span>
          Permitido somente a partir de {MIN_AGE} anos
        </p>
        <p className="text-xs text-gray-400 leading-relaxed max-w-2xl mx-auto">
          Os sorteios usam o resultado do 1º prêmio da Loteria Federal, conforme o regulamento. A participação só é
          confirmada após o pagamento via PIX. A origem de cada resultado e o horário de encerramento das vendas
          ficam publicados na página de resultados. Imagens meramente ilustrativas. Antes de participar, leia o regulamento.
        </p>
        {/* Logos do rodapé (enviadas no painel → Configurações) */}
        {logos.length > 0 && (
          <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-4 pt-4 border-t border-gray-100">
            {logos.map((logo) => (
              <img
                key={logo.id}
                src={logo.url}
                alt={logo.name || 'Logo'}
                title={logo.name || undefined}
                loading="lazy"
                className="h-10 w-auto max-w-[120px] object-contain"
              />
            ))}
          </div>
        )}
        <p className="text-xs text-gray-400">© {new Date().getFullYear()} RaffleHub · Todos os direitos reservados.</p>
      </div>
    </footer>
  );
};

export default Footer;
