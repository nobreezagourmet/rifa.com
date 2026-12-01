import React from 'react';
import { AppView } from '../types';
import { MIN_AGE } from './AgeGate';

interface FooterProps {
  onNavigate: (view: AppView) => void;
}

const items = [
  { view: AppView.MY_NUMBERS, icon: 'fa-ticket', label: 'meus números' },
  { view: AppView.RULES, icon: 'fa-scroll', label: 'regulamento' },
  { view: AppView.RESULTS, icon: 'fa-trophy', label: 'resultados' },
];

const Footer: React.FC<FooterProps> = ({ onNavigate }) => {
  return (
    <footer className="w-full max-w-4xl mx-auto mt-6 pb-4 space-y-4">
      <div className="bg-white border border-gray-200 rounded-2xl shadow-sm p-4">
        <nav className="flex justify-around items-center text-center text-gray-500">
          {items.map((item) => (
            <button
              type="button"
              key={item.label}
              onClick={() => onNavigate(item.view)}
              className="flex flex-col items-center justify-center hover:text-emerald-600 transition-colors w-1/3"
            >
              <i className={`fa-solid ${item.icon} fa-2x mb-2`}></i>
              <span className="text-sm">{item.label}</span>
            </button>
          ))}
        </nav>
      </div>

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
        <p className="text-xs text-gray-400">© {new Date().getFullYear()} RaffleHub · Todos os direitos reservados.</p>
      </div>
    </footer>
  );
};

export default Footer;
