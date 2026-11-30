import React, { useState, useEffect, useCallback } from 'react';
import RaffleService, { Raffle } from '../services/raffleService';
import { getErrorMessage } from '../services/api';

interface RaffleListProps {
  onRaffleSelect?: (raffle: Raffle, quantity?: number) => void;
}

const REFRESH_MS = 30000;
const MAX_COMBOS = 4;

const RaffleImage: React.FC<{ raffle: Raffle }> = ({ raffle }) => {
  const [failed, setFailed] = useState(false);

  if (!raffle.imageUrl || failed) {
    return (
      <div className="w-full h-full flex items-center justify-center">
        <i className="fa-solid fa-ticket text-6xl text-white/80"></i>
      </div>
    );
  }

  return (
    <img
      src={raffle.imageUrl}
      alt={raffle.title}
      loading="lazy"
      className="w-full h-full object-cover"
      onError={() => setFailed(true)}
    />
  );
};

const RaffleCard: React.FC<{ raffle: Raffle; onSelect?: (raffle: Raffle, quantity?: number) => void }> = ({ raffle, onSelect }) => {
  const soldOut = raffle.availableQuotas <= 0;
  const combos = (raffle.quickSelectPackages || [])
    .filter((p) => p <= raffle.availableQuotas && (!raffle.maxPerOrder || p <= raffle.maxPerOrder))
    .slice(0, MAX_COMBOS);
  const popular = combos.length > 1 ? combos[Math.floor(combos.length / 2)] : undefined;

  return (
    <article className="flex flex-col bg-white rounded-2xl overflow-hidden border border-gray-200 shadow-sm hover:shadow-lg transition-shadow duration-300">
      <button
        type="button"
        onClick={() => onSelect?.(raffle)}
        aria-label={`Ver rifa ${raffle.title}`}
        className="relative h-48 w-full shrink-0 bg-gradient-to-br from-emerald-500 to-blue-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300"
      >
        <RaffleImage raffle={raffle} />
        <span className={`absolute top-3 right-3 px-3 py-1 rounded-full text-xs font-semibold text-white shadow ${soldOut ? 'bg-gray-500' : 'bg-emerald-500'}`}>
          {RaffleService.getRaffleStatus(raffle)}
        </span>
      </button>

      <div className="p-5 w-full flex flex-col flex-1">
        <h3 className="text-lg font-extrabold text-gray-900 leading-snug mb-1 line-clamp-2">{raffle.title}</h3>
        {raffle.description && <p className="text-gray-500 text-sm mb-3 line-clamp-2">{raffle.description}</p>}

        <div className="mb-3">
          <span className="text-2xl font-extrabold text-emerald-600">{RaffleService.formatPrice(raffle.pricePerQuota)}</span>
          <span className="text-gray-500 text-sm ml-1">por cota</span>
        </div>

        <div className="mb-4">
          <div className="w-full bg-gray-100 rounded-full h-2 overflow-hidden">
            <div
              className={`h-2 rounded-full transition-all duration-500 ${RaffleService.getProgressColor(raffle.progressPercentage)}`}
              style={{ width: `${raffle.progressPercentage}%` }}
            ></div>
          </div>
          <div className="flex justify-between text-xs text-gray-500 mt-1">
            <span>{raffle.soldQuotas.toLocaleString('pt-BR')} vendidas ({raffle.progressPercentage}%)</span>
            <span>{raffle.totalQuotas.toLocaleString('pt-BR')} totais</span>
          </div>
        </div>

        {soldOut ? (
          <p className="text-center font-bold text-gray-500 py-4 mb-4 bg-gray-50 rounded-xl">Rifa esgotada</p>
        ) : combos.length > 0 && (
          <>
            <p className="text-sm font-semibold text-gray-700 mb-2">Escolha seu combo:</p>
            <div className="grid grid-cols-2 gap-2 mb-4">
              {combos.map((pkg) => (
                <button
                  key={pkg}
                  type="button"
                  onClick={() => onSelect?.(raffle, pkg)}
                  aria-label={`Escolher ${pkg} cotas — ${raffle.title}`}
                  className={`relative rounded-xl border-2 px-2 pt-3 pb-2 text-center transition-colors duration-200 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-200 ${
                    pkg === popular
                      ? 'border-emerald-500 bg-emerald-50 hover:bg-emerald-100'
                      : 'border-gray-200 bg-white hover:border-emerald-400 hover:bg-emerald-50'
                  }`}
                >
                  {pkg === popular && (
                    <span className="absolute -top-2.5 left-1/2 -translate-x-1/2 whitespace-nowrap bg-amber-400 text-gray-900 text-[10px] font-bold px-2 py-0.5 rounded-full">
                      MAIS POPULAR
                    </span>
                  )}
                  <span className="block text-xl font-extrabold text-gray-900 leading-none">+{pkg.toLocaleString('pt-BR')}</span>
                  <span className="block text-[11px] uppercase tracking-wide text-gray-500 mb-1">cotas</span>
                  <span className="block text-sm font-bold text-emerald-700">{RaffleService.formatPrice(pkg * raffle.pricePerQuota)}</span>
                </button>
              ))}
            </div>
          </>
        )}

        <button
          type="button"
          onClick={() => onSelect?.(raffle)}
          className="mt-auto w-full btn-primary text-white font-semibold py-3 rounded-xl"
        >
          {soldOut ? 'Ver rifa' : 'Escolher outra quantidade'}
        </button>
        <p className="text-[11px] text-gray-400 text-center mt-2">Criada em {RaffleService.formatDate(raffle.createdAt)}</p>
      </div>
    </article>
  );
};

const RaffleList: React.FC<RaffleListProps> = ({ onRaffleSelect }) => {
  const [raffles, setRaffles] = useState<Raffle[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // `silent` = atualização em segundo plano, sem trocar a lista pelo spinner
  const loadRaffles = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
      setError('');
    }
    try {
      setRaffles(await RaffleService.getRaffles());
      setError('');
    } catch (err) {
      if (!silent) setError(getErrorMessage(err, 'Erro ao carregar rifas'));
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadRaffles();
    const interval = setInterval(() => loadRaffles(true), REFRESH_MS);
    return () => clearInterval(interval);
  }, [loadRaffles]);

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-emerald-500 mx-auto mb-4"></div>
          <p className="text-gray-500">Carregando rifas...</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="text-center">
          <i className="fa-solid fa-circle-exclamation text-5xl text-red-500 mb-4"></i>
          <p className="text-red-600 mb-4">{error}</p>
          <button
            onClick={() => loadRaffles()}
            className="bg-emerald-600 hover:bg-emerald-700 text-white px-6 py-2 rounded-lg transition-colors"
          >
            Tentar novamente
          </button>
        </div>
      </div>
    );
  }

  if (raffles.length === 0) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="text-center">
          <i className="fa-solid fa-box-open text-5xl text-gray-300 mb-4"></i>
          <p className="text-gray-500">Nenhuma rifa disponível no momento.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
      {raffles.map((raffle) => (
        <RaffleCard key={raffle.id} raffle={raffle} onSelect={onRaffleSelect} />
      ))}
    </div>
  );
};

export default RaffleList;
