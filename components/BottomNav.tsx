import React from 'react';
import { AppView } from '../types';

interface BottomNavProps {
  current: AppView;
  onNavigate: (view: AppView) => void;
}

const items = [
  { view: AppView.RAFFLE, icon: 'fa-house', label: 'início' },
  { view: AppView.MY_NUMBERS, icon: 'fa-ticket', label: 'meus números' },
  { view: AppView.RULES, icon: 'fa-scroll', label: 'regulamento' },
  { view: AppView.RESULTS, icon: 'fa-trophy', label: 'resultados' },
];

// Barra de atalhos fixa no rodapé da tela (sempre visível, também no celular)
const BottomNav: React.FC<BottomNavProps> = ({ current, onNavigate }) => (
  <nav
    aria-label="Atalhos"
    className="fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur border-t border-gray-200 shadow-[0_-4px_16px_rgba(0,0,0,0.06)]"
    style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
  >
    <div className="max-w-4xl mx-auto flex justify-around">
      {items.map((item) => {
        const active = current === item.view;
        return (
          <button
            type="button"
            key={item.label}
            onClick={() => onNavigate(item.view)}
            aria-current={active ? 'page' : undefined}
            className={`flex-1 flex flex-col items-center justify-center gap-1 py-2.5 transition-colors ${
              active ? 'text-emerald-600' : 'text-gray-500 hover:text-emerald-600'
            }`}
          >
            <i className={`fa-solid ${item.icon} text-xl`}></i>
            <span className="text-[11px] font-medium leading-none">{item.label}</span>
          </button>
        );
      })}
    </div>
  </nav>
);

export default BottomNav;
