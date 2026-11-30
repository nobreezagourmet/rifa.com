import React from 'react';
import { AppView } from '../types';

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
    <footer className="w-full max-w-4xl mx-auto mt-6 pb-4">
      <div className="bg-white border border-gray-200 rounded-2xl shadow-sm p-4">
        <nav className="flex justify-around items-center text-center text-gray-500">
          {items.map((item) => (
            <button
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
    </footer>
  );
};

export default Footer;
