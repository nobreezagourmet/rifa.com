import React, { FormEvent, useEffect, useRef, useState } from 'react';
import { AuthData, User } from '../types';
import InputField from './InputField';
import SpinnerIcon from './icons/SpinnerIcon';
import Turnstile, { TurnstileHandle, TURNSTILE_SITE_KEY } from './Turnstile';
import { apiRequest, ApiError, getErrorMessage } from '../services/api';

type Channel = 'email' | 'whatsapp';

interface RecoverAccountProps {
  initialEmail?: string;
  onBackToLogin: () => void;
  onAuthSuccess: (user: User, token: string) => void;
}

const CHANNELS: { id: Channel; icon: string; title: string; text: string }[] = [
  { id: 'email', icon: 'fa-regular fa-envelope', title: 'Por e-mail', text: 'Enviamos o código para o e-mail da conta.' },
  { id: 'whatsapp', icon: 'fa-brands fa-whatsapp', title: 'Por WhatsApp', text: 'Enviamos o código para o telefone cadastrado.' },
];

// "Esqueci minha senha": 1) e-mail + onde receber o código  2) código + senha nova
const RecoverAccount: React.FC<RecoverAccountProps> = ({ initialEmail = '', onBackToLogin, onAuthSuccess }) => {
  // done = senha trocada numa conta de admin (precisa entrar com o 2FA)
  const [step, setStep] = useState<'request' | 'reset' | 'done'>('request');
  const [email, setEmail] = useState(initialEmail);
  const [channel, setChannel] = useState<Channel>('email');
  // Até o servidor responder, só o e-mail (o WhatsApp aparece quando estiver configurado)
  const [available, setAvailable] = useState<Record<Channel, boolean>>({ email: true, whatsapp: false });
  const [captchaToken, setCaptchaToken] = useState('');
  const captchaRef = useRef<TurnstileHandle>(null);

  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  // Conta de administrador: além do código do e-mail, o código do autenticador
  const [needsTotp, setNeedsTotp] = useState(false);
  const [totpCode, setTotpCode] = useState('');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  useEffect(() => {
    apiRequest<{ success: boolean; data: Record<Channel, boolean> }>('/auth/recovery/options')
      .then(({ data }) => {
        setAvailable(data);
        setChannel(!data.email && data.whatsapp ? 'whatsapp' : 'email');
      })
      .catch(() => { /* mantém as duas opções; o servidor avisa se alguma estiver fora */ });
  }, []);

  const requestCode = async (e?: FormEvent) => {
    e?.preventDefault();
    setError('');
    setInfo('');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return setError('Informe o e-mail da sua conta.');
    if (TURNSTILE_SITE_KEY && !captchaToken) return setError('Confirme que você não é um robô.');

    setLoading(true);
    try {
      const res = await apiRequest<{ success: boolean; message: string }>('/auth/recovery/request', {
        method: 'POST',
        body: { email: email.trim(), channel, captchaToken },
      });
      setInfo(res.message);
      setStep('reset');
    } catch (err) {
      setError(getErrorMessage(err, 'Não foi possível enviar o código.'));
    } finally {
      setLoading(false);
      setCaptchaToken('');
      captchaRef.current?.reset();
    }
  };

  const resetPassword = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (code.replace(/\D/g, '').length !== 6) return setError('Digite o código de 6 dígitos que você recebeu.');
    if (newPassword.length < 8) return setError('A nova senha deve ter pelo menos 8 caracteres.');
    if (newPassword !== confirmPassword) return setError('A confirmação não confere com a nova senha.');
    if (needsTotp && totpCode.length !== 6) return setError('Digite o código de 6 dígitos do aplicativo autenticador.');

    setLoading(true);
    try {
      const res = await apiRequest<{ success: boolean; message: string; data?: AuthData; needsLogin?: boolean }>('/auth/recovery/reset', {
        method: 'POST',
        body: { email: email.trim(), code, newPassword, ...(needsTotp ? { totpCode } : {}) },
      });
      // Conta de admin: não entra direto (falta o código do autenticador)
      if (res.needsLogin || !res.data) {
        setInfo(res.message);
        setStep('done');
        return;
      }
      const { token, ...user } = res.data;
      onAuthSuccess(user, token);
    } catch (err) {
      if (err instanceof ApiError && err.data?.needs2fa) setNeedsTotp(true);
      setTotpCode('');
      setError(getErrorMessage(err, 'Não foi possível alterar a senha.'));
    } finally {
      setLoading(false);
    }
  };

  const errorBox = error && (
    <div role="alert" className="bg-red-50 border border-red-200 text-red-700 p-3 rounded-xl text-sm">{error}</div>
  );
  const submitClass = 'w-full bg-emerald-600 hover:bg-emerald-700 text-white py-3 rounded-xl font-bold transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center';

  return (
    <div className="space-y-5">
      <div className="text-center">
        <h2 className="text-3xl font-extrabold text-gray-900 mb-2">Recuperar conta</h2>
        <p className="text-gray-500">
          {step === 'request' ? 'Informe o e-mail da sua conta para receber um código.'
            : step === 'reset' ? 'Digite o código recebido e crie uma senha nova.' : 'Pronto!'}
        </p>
      </div>

      {step === 'done' ? (
        <div className="space-y-4">
          <div role="status" className="bg-emerald-50 border border-emerald-200 text-emerald-800 p-3 rounded-xl text-sm">{info}</div>
          <button type="button" onClick={onBackToLogin} className="w-full bg-emerald-600 hover:bg-emerald-700 text-white py-3 rounded-xl font-bold transition-colors">
            Ir para o login
          </button>
        </div>
      ) : step === 'request' ? (
        <form onSubmit={requestCode} className="space-y-4" noValidate>
          <InputField id="rec-email" label="E-mail da conta" type="email" autoComplete="email"
            value={email} onChange={(e) => setEmail(e.target.value)} required />

          {/* Só há escolha quando mais de um canal estiver ligado; senão, aviso simples */}
          {CHANNELS.filter((c) => available[c.id]).length <= 1 ? (
            <p className="text-sm text-gray-600 bg-gray-50 border border-gray-200 rounded-xl p-3">
              <i className={`${channel === 'whatsapp' ? 'fa-brands fa-whatsapp' : 'fa-regular fa-envelope'} mr-2 text-emerald-700`}></i>
              {channel === 'whatsapp'
                ? 'Vamos enviar um código de 6 dígitos para o WhatsApp cadastrado na conta.'
                : 'Vamos enviar um código de 6 dígitos para o e-mail da conta.'}
            </p>
          ) : (
          <fieldset>
            <legend className="text-sm font-semibold text-gray-700 mb-2">Onde quer receber o código?</legend>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {CHANNELS.filter((c) => available[c.id]).map((c) => {
                const enabled = available[c.id];
                const selected = channel === c.id;
                return (
                  <label
                    key={c.id}
                    className={`flex items-start gap-3 rounded-xl border-2 p-3 transition-colors ${
                      !enabled ? 'opacity-50 cursor-not-allowed border-gray-200'
                        : selected ? 'border-emerald-500 bg-emerald-50 cursor-pointer' : 'border-gray-200 hover:border-emerald-300 cursor-pointer'
                    }`}
                  >
                    <input type="radio" name="channel" value={c.id} checked={selected} disabled={!enabled}
                      onChange={() => setChannel(c.id)} className="sr-only" />
                    <i className={`${c.icon} text-2xl ${c.id === 'whatsapp' ? 'text-green-600' : 'text-emerald-700'} mt-0.5`}></i>
                    <span>
                      <span className="block font-bold text-gray-900">{c.title}</span>
                      <span className="block text-xs text-gray-500">{enabled ? c.text : 'Indisponível no momento.'}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>
          )}

          <Turnstile ref={captchaRef} action="recovery" onToken={setCaptchaToken}
            onLoadError={() => setError('Não foi possível carregar a verificação anti-robô. Recarregue a página.')} />

          {errorBox}

          <button type="submit" disabled={loading} className={submitClass}>
            {loading ? <><SpinnerIcon className="w-5 h-5 mr-2 animate-spin" />Enviando...</> : 'Enviar código'}
          </button>
        </form>
      ) : (
        <form onSubmit={resetPassword} className="space-y-4" noValidate>
          {info && <div role="status" className="bg-emerald-50 border border-emerald-200 text-emerald-800 p-3 rounded-xl text-sm">{info}</div>}
          <p className="text-xs text-gray-500">O e-mail pode levar até 2 minutos. Confira também a caixa de spam. Para pedir outro código, aguarde 1 minuto.</p>

          <InputField id="rec-code" label="Código de 6 dígitos" type="text" inputMode="numeric" autoComplete="one-time-code"
            maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} autoFocus required />
          <InputField id="rec-new" label="Nova senha (mínimo 8 caracteres)" type="password" autoComplete="new-password"
            maxLength={72} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required />
          <InputField id="rec-confirm" label="Repita a nova senha" type="password" autoComplete="new-password"
            maxLength={72} value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required />
          {needsTotp && (
            <InputField id="rec-totp" label="Código de 6 dígitos do aplicativo autenticador" type="text" inputMode="numeric"
              autoComplete="one-time-code" maxLength={6} value={totpCode}
              onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ''))} />
          )}

          {errorBox}

          <button type="submit" disabled={loading} className={submitClass}>
            {loading ? <><SpinnerIcon className="w-5 h-5 mr-2 animate-spin" />Salvando...</> : 'Salvar senha nova e entrar'}
          </button>

          <button type="button" onClick={() => { setStep('request'); setCode(''); setError(''); setInfo(''); }}
            className="w-full text-sm text-emerald-700 hover:text-emerald-800 font-medium">
            Não recebeu? Confira o spam ou peça outro código
          </button>
        </form>
      )}

      <button type="button" onClick={onBackToLogin} className="w-full text-gray-500 hover:text-gray-900 transition-colors">
        Voltar para o login
      </button>
    </div>
  );
};

export default RecoverAccount;
