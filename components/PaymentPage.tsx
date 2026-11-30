import React, { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import CopyIcon from './icons/CopyIcon';
import SpinnerIcon from './icons/SpinnerIcon';
import { apiRequest, getErrorMessage } from '../services/api';
import RaffleService from '../services/raffleService';

interface OrderResponse {
  success: boolean;
  orderId: string;
  pixQRCode: string | null;
  pixCopyPaste: string;
  transactionId: string;
  reservedQuotaNumbers: string[];
  totalAmount: number;
  expiresAt?: string;
  reservationMinutes?: number;
}

interface PaymentPageProps {
  raffleId: string;
  raffleTitle: string;
  quantity: number;
  totalPrice: number;
  authToken: string;
  onBack: () => void;
  onGoToMyNumbers: () => void;
}

type Status = 'CREATING' | 'AWAITING_PAYMENT' | 'ERROR';

// O gateway pode devolver a imagem do QR em base64 (com ou sem prefixo data:).
// Se não devolver, o QR é gerado AQUI no navegador — o código PIX do cliente
// nunca é enviado a serviços de terceiros.
const gatewayQr = (order: OrderResponse): string | null => {
  const qr = order.pixQRCode;
  if (qr && /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(qr)) return qr;
  if (qr && /^[A-Za-z0-9+/=]{100,}$/.test(qr)) return `data:image/png;base64,${qr}`;
  return null;
};

const PaymentPage: React.FC<PaymentPageProps> = ({
  raffleId, raffleTitle, quantity, totalPrice, authToken, onBack, onGoToMyNumbers,
}) => {
  const [status, setStatus] = useState<Status>('CREATING');
  const [order, setOrder] = useState<OrderResponse | null>(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [qrSrc, setQrSrc] = useState<string | null>(null);
  // Evita criar o pedido (e reservar cotas) duas vezes — o StrictMode do React
  // executa os efeitos em dobro no modo de desenvolvimento.
  const requested = useRef(false);

  useEffect(() => {
    if (requested.current) return;
    requested.current = true;

    apiRequest<OrderResponse>('/payment/create-order', {
      method: 'POST',
      token: authToken,
      body: { raffleId, quantity },
    })
      .then((data) => {
        setOrder(data);
        setStatus('AWAITING_PAYMENT');
      })
      .catch((err) => {
        setError(getErrorMessage(err, 'Falha ao criar o pedido de pagamento.'));
        setStatus('ERROR');
      });
  }, [authToken, raffleId, quantity]);

  useEffect(() => {
    if (!order) return;
    const fromGateway = gatewayQr(order);
    if (fromGateway) {
      setQrSrc(fromGateway);
      return;
    }
    let cancelled = false;
    QRCode.toDataURL(order.pixCopyPaste, { width: 200, margin: 1, errorCorrectionLevel: 'M' })
      .then((url) => { if (!cancelled) setQrSrc(url); })
      .catch(() => { if (!cancelled) setQrSrc(null); });
    return () => { cancelled = true; };
  }, [order]);

  const handleCopy = async () => {
    if (!order) return;
    try {
      await navigator.clipboard.writeText(order.pixCopyPaste);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard indisponível: o usuário ainda pode copiar manualmente do campo
    }
  };

  const amount = order ? order.totalAmount : totalPrice;

  const renderContent = () => {
    if (status === 'CREATING') {
      return (
        <div className="text-center py-10">
          <div className="flex justify-center mb-4"><SpinnerIcon className="animate-spin h-8 w-8 text-emerald-600" /></div>
          <p className="text-gray-600">Reservando seus números e gerando o PIX...</p>
        </div>
      );
    }

    if (status === 'ERROR' || !order) {
      return (
        <div className="text-center">
          <h1 className="text-2xl font-bold text-red-600 mb-4">Não foi possível gerar o pagamento</h1>
          <p className="text-gray-600 mb-6">{error}</p>
          <button onClick={onBack} className="btn-primary text-white py-3 px-6 rounded-xl font-semibold">
            Voltar para a rifa
          </button>
        </div>
      );
    }

    return (
      <div className="text-center">
        <h1 className="text-2xl font-extrabold text-gray-900 mb-1">Pague via PIX</h1>
        <p className="text-gray-500 mb-2">{raffleTitle} — {quantity} cota{quantity > 1 ? 's' : ''}</p>
        <p className="text-4xl font-extrabold text-emerald-600 mb-2">{RaffleService.formatPrice(amount)}</p>
        {order.expiresAt && (
          <p className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-4">
            <i className="fa-solid fa-clock mr-2"></i>
            Pague até {new Date(order.expiresAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
            {order.reservationMinutes ? ` (${order.reservationMinutes} min)` : ''}. Depois disso os números voltam a ficar à venda.
          </p>
        )}

        <div className="flex justify-center my-6">
          <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm">
            {qrSrc ? (
              <img src={qrSrc} alt="QR Code PIX" width={200} height={200} />
            ) : (
              <div className="w-[200px] h-[200px] flex items-center justify-center text-sm text-gray-500">Use o código abaixo</div>
            )}
          </div>
        </div>

        <p className="text-gray-600 mb-2">Ou copie o código PIX:</p>
        <div className="relative mb-6">
          <input
            type="text"
            readOnly
            value={order.pixCopyPaste}
            onFocus={(e) => e.target.select()}
            className="w-full bg-gray-50 border border-gray-300 rounded-xl text-gray-700 text-sm p-3 pr-12 truncate"
            aria-label="Código PIX copia e cola"
          />
          <button
            onClick={handleCopy}
            className="absolute inset-y-0 right-0 flex items-center px-3 text-gray-400 hover:text-emerald-600"
            aria-label="Copiar código PIX"
          >
            {copied ? <i className="fa-solid fa-check text-emerald-600"></i> : <CopyIcon />}
          </button>
        </div>

        <div className="bg-gray-50 border border-gray-100 rounded-xl p-4 text-left text-sm text-gray-600 mb-6">
          <p className="mb-2">
            Reservamos <span className="font-semibold text-gray-900">{order.reservedQuotaNumbers.length}</span> número(s) para você.
            Eles serão confirmados assim que o pagamento for compensado.
          </p>
          <div className="max-h-28 overflow-y-auto flex flex-wrap gap-2">
            {order.reservedQuotaNumbers.map((n) => (
              <span key={n} className="bg-white border border-gray-200 text-gray-700 px-2 py-1 rounded text-xs font-mono">{n}</span>
            ))}
          </div>
        </div>

        <button onClick={onGoToMyNumbers} className="w-full btn-primary text-white py-3 px-4 rounded-xl text-lg font-semibold">
          Já paguei — ver meus números
        </button>

        <div className="flex items-center justify-center text-xs text-gray-500 mt-4">
          <i className="fa-solid fa-lock mr-2"></i>
          <span>A confirmação do pagamento é feita automaticamente pelo banco.</span>
        </div>
      </div>
    );
  };

  return (
    <div className="bg-white border border-gray-200 rounded-2xl shadow-xl p-8 md:p-12 w-full max-w-md mx-auto animate-fade-in mt-10">
      {status !== 'CREATING' && (
        <button onClick={onBack} className="text-emerald-700 hover:text-emerald-800 font-medium mb-6">&larr; Voltar</button>
      )}
      {renderContent()}
    </div>
  );
};

export default PaymentPage;
