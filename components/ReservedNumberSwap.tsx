import React, { useState } from 'react';
import { apiRequest, getErrorMessage } from '../services/api';

interface SwapResponse {
  success: boolean;
  message: string;
  data: { raffleId: string; from: string; to: string; numbers: string[] };
}

interface ReservedNumberSwapProps {
  raffleId: string;
  reservedNumbers: string[];
  authToken: string;
  onSwapped: (numbers: string[], from: string, to: string) => void;
}

// Troca de um número RESERVADO (PIX ainda não pago) por outro número disponível.
// Toda a validação é do servidor: aqui só se escolhe o número e mostra o resultado.
const ReservedNumberSwap: React.FC<ReservedNumberSwapProps> = ({ raffleId, reservedNumbers, authToken, onSwapped }) => {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(reservedNumbers[0] || '');
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  if (reservedNumbers.length === 0) return null;
  const current = reservedNumbers.includes(from) ? from : reservedNumbers[0];

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const wanted = to.trim();
    if (!/^\d{1,7}$/.test(wanted)) {
      setFeedback({ ok: false, text: 'Digite só os números do número desejado.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const res = await apiRequest<SwapResponse>('/auth/my-numbers/swap', {
        method: 'POST',
        token: authToken,
        body: { raffleId, from: current, to: wanted },
      });
      setFeedback({ ok: true, text: res.message });
      setTo('');
      setFrom(res.data.to);
      onSwapped(res.data.numbers, res.data.from, res.data.to);
    } catch (err) {
      setFeedback({ ok: false, text: getErrorMessage(err, 'Não foi possível trocar o número.') });
    } finally {
      setBusy(false);
    }
  };

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="text-sm text-emerald-700 hover:text-emerald-800 font-medium underline">
        Quer outro número? Trocar um número reservado
      </button>
    );
  }

  return (
    <form onSubmit={submit} className="mt-2 bg-white border border-gray-200 rounded-xl p-3 text-left space-y-2">
      <p className="text-xs text-gray-500">
        Troque um número reservado por outro que ainda esteja disponível. O valor do PIX não muda.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <label className="text-sm text-gray-700" htmlFor="swap-from">Trocar</label>
        <select
          id="swap-from"
          value={current}
          onChange={(e) => setFrom(e.target.value)}
          className="border border-gray-300 rounded-lg px-2 py-1 font-mono text-sm"
        >
          {reservedNumbers.map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
        <label className="text-sm text-gray-700" htmlFor="swap-to">por</label>
        <input
          id="swap-to"
          type="text"
          inputMode="numeric"
          maxLength={7}
          value={to}
          onChange={(e) => setTo(e.target.value.replace(/\D/g, ''))}
          placeholder="Número desejado"
          className="border border-gray-300 rounded-lg px-2 py-1 font-mono text-sm w-36"
        />
        <button
          type="submit"
          disabled={busy || !to}
          className="btn-primary text-white text-sm px-3 py-1.5 rounded-lg font-semibold disabled:opacity-50"
        >
          {busy ? 'Trocando...' : 'Trocar'}
        </button>
      </div>
      {feedback && (
        <p className={`text-sm ${feedback.ok ? 'text-emerald-700' : 'text-red-600'}`} role="status">{feedback.text}</p>
      )}
    </form>
  );
};

export default ReservedNumberSwap;
