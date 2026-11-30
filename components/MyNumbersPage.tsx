import React, { useState, useEffect } from 'react';
import { Purchase, User } from '../types';
import SpinnerIcon from './icons/SpinnerIcon';
import { apiRequest, getErrorMessage } from '../services/api';

interface PurchaseAccordionProps {
  purchase: Purchase;
  isOpen: boolean;
  onToggle: () => void;
}

const PurchaseAccordion: React.FC<PurchaseAccordionProps> = ({ purchase, isOpen, onToggle }) => (
  <div className="bg-white rounded-xl overflow-hidden border border-gray-200">
    <button
      onClick={onToggle}
      className="w-full flex justify-between items-center p-4 text-left hover:bg-gray-50 transition-colors"
    >
      <div>
        <p className="text-gray-900 font-semibold">{purchase.raffleTitle}</p>
        <p className="text-sm text-gray-500">
          {purchase.quotas} número{purchase.quotas !== 1 ? 's' : ''} confirmado{purchase.quotas !== 1 ? 's' : ''}
          {purchase.pendingNumbers.length > 0 && ` · ${purchase.pendingNumbers.length} aguardando pagamento`}
        </p>
      </div>
      <i className={`fa-solid fa-chevron-down text-emerald-600 transition-transform duration-300 ${isOpen ? 'rotate-180' : ''}`}></i>
    </button>
    {isOpen && (
      <div className="p-4 bg-gray-50 border-t border-gray-100 animate-fade-in space-y-4">
        {purchase.numbers.length > 0 && (
          <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-3">
            {purchase.numbers.map((number) => (
              <div key={number} className="bg-emerald-600 text-white font-bold py-2 px-3 rounded-lg text-sm tracking-wider shadow-sm text-center">
                {number}
              </div>
            ))}
          </div>
        )}
        {purchase.pendingNumbers.length > 0 && (
          <div>
            <p className="text-amber-700 text-sm mb-2">
              <i className="fa-solid fa-clock mr-2"></i>Reservados — aguardando confirmação do pagamento:
            </p>
            <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-3">
              {purchase.pendingNumbers.map((number) => (
                <div key={number} className="border border-amber-300 bg-amber-50 text-amber-800 font-bold py-2 px-3 rounded-lg text-sm tracking-wider text-center">
                  {number}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    )}
  </div>
);

interface MyNumbersPageProps {
  user: User;
  authToken: string;
  onNewPurchase: () => void;
}

const MyNumbersPage: React.FC<MyNumbersPageProps> = ({ user, authToken, onNewPurchase }) => {
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    apiRequest<Purchase[]>('/auth/my-numbers', { token: authToken })
      .then((data) => {
        if (cancelled) return;
        const sorted = [...data].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
        setPurchases(sorted);
        if (sorted.length > 0) setOpenId(sorted[0].id);
      })
      .catch((err) => {
        if (!cancelled) setError(getErrorMessage(err, 'Falha ao buscar seus números. Tente novamente mais tarde.'));
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [authToken]);

  const totalConfirmed = purchases.reduce((acc, p) => acc + p.quotas, 0);

  const renderContent = () => {
    if (isLoading) {
      return <div className="flex justify-center items-center p-10 text-emerald-600"><SpinnerIcon className="animate-spin h-8 w-8" /></div>;
    }

    if (error) {
      return <p className="text-center text-red-600">{error}</p>;
    }

    if (purchases.length === 0) {
      return (
        <div className="text-center">
          <p className="text-gray-600 text-lg mb-8">Você ainda não possui números.</p>
          <button onClick={onNewPurchase} className="w-full max-w-xs mx-auto btn-primary text-white py-3 px-6 rounded-xl text-lg font-semibold">
            Participar de uma rifa
          </button>
        </div>
      );
    }

    return (
      <>
        <div className="space-y-4 my-8">
          {purchases.map((purchase) => (
            <PurchaseAccordion
              key={purchase.id}
              purchase={purchase}
              isOpen={openId === purchase.id}
              onToggle={() => setOpenId(openId === purchase.id ? null : purchase.id)}
            />
          ))}
        </div>
        <button
          onClick={onNewPurchase}
          className="w-full max-w-xs mx-auto block btn-primary text-white py-3 px-6 rounded-xl text-lg font-semibold shadow-md uppercase"
        >
          Comprar mais números
        </button>
      </>
    );
  };

  return (
    <div className="bg-white border border-gray-200 rounded-2xl shadow-xl p-8 md:p-12 w-full max-w-2xl mx-auto animate-fade-in mt-10">
      <div className="text-center">
        <h1 className="text-3xl md:text-4xl font-extrabold text-gray-900 mb-2">Meus Números, {user.name.split(' ')[0]}!</h1>
        {!isLoading && totalConfirmed > 0 && (
          <p className="text-gray-600 text-lg mb-8">
            Você tem <span className="font-bold text-emerald-600">{totalConfirmed} número{totalConfirmed !== 1 ? 's' : ''} da sorte</span> confirmado{totalConfirmed !== 1 ? 's' : ''}.
          </p>
        )}
      </div>
      {renderContent()}
    </div>
  );
};

export default MyNumbersPage;
