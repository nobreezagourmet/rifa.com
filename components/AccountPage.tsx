import React, { FormEvent, useEffect, useState } from 'react';
import { AuthData, User, UserProfile } from '../types';
import InputField from './InputField';
import SpinnerIcon from './icons/SpinnerIcon';
import { apiRequest, ApiError, getErrorMessage } from '../services/api';
import { formatCpf, formatPhoneNumber, isValidCpf } from '../utils/formatters';

// Conta de administrador: o servidor pede também o código do aplicativo autenticador
const asksFor2fa = (err: unknown): boolean => err instanceof ApiError && Boolean(err.data?.needs2fa);

interface AccountPageProps {
  authToken: string;
  onBack: () => void;
  // Nome/e-mail mudaram: atualiza o cabeçalho e a sessão salva
  onProfileUpdated: (user: User) => void;
  // Senha trocada: o servidor devolve um login novo (os antigos deixam de valer)
  onSessionRenewed: (user: User, token: string) => void;
}

type Feedback = { type: 'ok' | 'error'; text: string } | null;

const FeedbackBox: React.FC<{ feedback: Feedback }> = ({ feedback }) => {
  if (!feedback) return null;
  const ok = feedback.type === 'ok';
  return (
    <div
      role={ok ? 'status' : 'alert'}
      className={`p-3 rounded-xl border text-sm ${ok ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-red-50 border-red-200 text-red-700'}`}
    >
      {feedback.text}
    </div>
  );
};

// Área do cliente: dados cadastrais e senha
const AccountPage: React.FC<AccountPageProps> = ({ authToken, onBack, onProfileUpdated, onSessionRenewed }) => {
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loadError, setLoadError] = useState('');

  // Formulário de dados
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [editCpf, setEditCpf] = useState(false);
  const [cpf, setCpf] = useState('');
  const [profilePassword, setProfilePassword] = useState('');
  const [profileNeeds2fa, setProfileNeeds2fa] = useState(false);
  const [profileTotp, setProfileTotp] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileFeedback, setProfileFeedback] = useState<Feedback>(null);

  // Confirmação do e-mail novo (código enviado para ele)
  const [emailCode, setEmailCode] = useState('');
  const [confirmingEmail, setConfirmingEmail] = useState(false);
  const [emailFeedback, setEmailFeedback] = useState<Feedback>(null);

  // Formulário de senha
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordNeeds2fa, setPasswordNeeds2fa] = useState(false);
  const [passwordTotp, setPasswordTotp] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordFeedback, setPasswordFeedback] = useState<Feedback>(null);

  const fillForm = (data: UserProfile) => {
    setProfile(data);
    setName(data.name);
    setPhone(formatPhoneNumber(data.phone || ''));
    setEmail(data.email);
    setCpf('');
    setEditCpf(!data.hasCpf);
    setProfilePassword('');
    setProfileTotp('');
    setProfileNeeds2fa(false);
  };

  useEffect(() => {
    apiRequest<{ success: boolean; data: UserProfile }>('/auth/me', { token: authToken })
      .then((res) => fillForm(res.data))
      .catch((err) => setLoadError(getErrorMessage(err, 'Não foi possível carregar seus dados.')));
  }, [authToken]);

  if (loadError) {
    return (
      <div className="max-w-xl mx-auto bg-white border border-gray-200 rounded-2xl shadow-xl p-8 text-center mt-6">
        <p className="text-red-600 mb-4">{loadError}</p>
        <button type="button" onClick={onBack} className="btn-primary text-white py-3 px-6 rounded-xl font-semibold">Voltar</button>
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="flex justify-center py-16">
        <SpinnerIcon className="animate-spin h-8 w-8 text-emerald-600" />
      </div>
    );
  }

  const emailChanged = email.trim().toLowerCase() !== profile.email;
  const cpfChanged = editCpf && cpf.replace(/\D/g, '').length > 0;
  // E-mail (é o login) e CPF (vai no PIX) só mudam com a senha atual
  const needsPassword = emailChanged || cpfChanged;

  const saveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setProfileFeedback(null);

    if (name.trim().length < 2) return setProfileFeedback({ type: 'error', text: 'Informe seu nome completo.' });
    if (phone.replace(/\D/g, '').length < 10) return setProfileFeedback({ type: 'error', text: 'Informe um telefone válido com DDD.' });
    if (cpfChanged && !isValidCpf(cpf)) return setProfileFeedback({ type: 'error', text: 'CPF inválido. Confira os números digitados.' });
    if (needsPassword && !profilePassword) {
      return setProfileFeedback({ type: 'error', text: 'Para alterar e-mail ou CPF, digite sua senha atual.' });
    }

    setSavingProfile(true);
    try {
      const res = await apiRequest<{ success: boolean; message: string; data: UserProfile }>('/auth/me', {
        method: 'PUT',
        token: authToken,
        body: {
          name,
          phone,
          email,
          ...(cpfChanged ? { cpf } : {}),
          ...(needsPassword ? { currentPassword: profilePassword } : {}),
          ...(profileNeeds2fa && profileTotp ? { totpCode: profileTotp } : {}),
        },
      });
      fillForm(res.data);
      onProfileUpdated({ name: res.data.name, email: res.data.email });
      if (res.data.pendingEmail) {
        // A troca de e-mail só vale depois do código: o aviso fica na caixa de confirmação
        setEmailCode('');
        setEmailFeedback({ type: 'ok', text: res.message });
        setProfileFeedback(null);
      } else {
        setProfileFeedback({ type: 'ok', text: res.message === 'Nada foi alterado' ? 'Nenhuma alteração para salvar.' : 'Dados atualizados com sucesso.' });
      }
    } catch (err) {
      if (asksFor2fa(err)) setProfileNeeds2fa(true);
      setProfileTotp('');
      setProfileFeedback({ type: 'error', text: getErrorMessage(err, 'Não foi possível salvar seus dados.') });
    } finally {
      setSavingProfile(false);
    }
  };

  const confirmEmail = async (e: FormEvent) => {
    e.preventDefault();
    setEmailFeedback(null);
    if (emailCode.replace(/\D/g, '').length !== 6) {
      return setEmailFeedback({ type: 'error', text: 'Digite o código de 6 dígitos enviado ao novo e-mail.' });
    }
    setConfirmingEmail(true);
    try {
      const res = await apiRequest<{ success: boolean; message: string; data: UserProfile }>('/auth/me/email/confirm', {
        method: 'POST',
        token: authToken,
        body: { code: emailCode },
      });
      fillForm(res.data);
      onProfileUpdated({ name: res.data.name, email: res.data.email });
      setEmailCode('');
      setEmailFeedback(null);
      setProfileFeedback({ type: 'ok', text: res.message });
    } catch (err) {
      setEmailFeedback({ type: 'error', text: getErrorMessage(err, 'Não foi possível confirmar o e-mail.') });
    } finally {
      setConfirmingEmail(false);
    }
  };

  const cancelEmail = async () => {
    setEmailFeedback(null);
    try {
      const res = await apiRequest<{ success: boolean; message: string; data: UserProfile }>('/auth/me/email/pending', {
        method: 'DELETE',
        token: authToken,
      });
      fillForm(res.data);
      setEmailCode('');
      setProfileFeedback({ type: 'ok', text: res.message });
    } catch (err) {
      setEmailFeedback({ type: 'error', text: getErrorMessage(err, 'Não foi possível cancelar.') });
    }
  };

  const savePassword = async (e: FormEvent) => {
    e.preventDefault();
    setPasswordFeedback(null);

    if (!currentPassword) return setPasswordFeedback({ type: 'error', text: 'Digite sua senha atual.' });
    if (newPassword.length < 8) return setPasswordFeedback({ type: 'error', text: 'A nova senha deve ter pelo menos 8 caracteres.' });
    if (newPassword !== confirmPassword) return setPasswordFeedback({ type: 'error', text: 'A confirmação não confere com a nova senha.' });

    setSavingPassword(true);
    try {
      const res = await apiRequest<{ success: boolean; message: string; data: AuthData }>('/auth/me/password', {
        method: 'PUT',
        token: authToken,
        body: { currentPassword, newPassword, ...(passwordNeeds2fa && passwordTotp ? { totpCode: passwordTotp } : {}) },
      });
      const { token, ...user } = res.data;
      onSessionRenewed(user, token);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPasswordTotp('');
      setPasswordNeeds2fa(false);
      setPasswordFeedback({ type: 'ok', text: res.message });
    } catch (err) {
      if (asksFor2fa(err)) setPasswordNeeds2fa(true);
      setPasswordTotp('');
      setPasswordFeedback({ type: 'error', text: getErrorMessage(err, 'Não foi possível alterar a senha.') });
    } finally {
      setSavingPassword(false);
    }
  };

  const sectionClass = 'bg-white border border-gray-200 rounded-2xl shadow-sm p-6 md:p-8';
  const submitClass = 'w-full btn-primary text-white py-3 px-4 rounded-xl font-semibold disabled:opacity-60 disabled:cursor-not-allowed flex items-center justify-center';

  return (
    <div className="max-w-xl mx-auto space-y-6 animate-fade-in mt-2">
      <div>
        <button type="button" onClick={onBack} className="text-emerald-700 hover:text-emerald-800 font-medium mb-4">Voltar</button>
        <h1 className="text-3xl font-extrabold text-gray-900">Minha conta</h1>
        <p className="text-gray-500 mt-1">Confira e atualize seus dados. Eles são usados para gerar o PIX e falar com você sobre os sorteios.</p>
      </div>

      <form onSubmit={saveProfile} className={`${sectionClass} space-y-4`} noValidate>
        <h2 className="text-xl font-bold text-gray-900">Meus dados</h2>

        <InputField id="acc-name" label="Nome completo" type="text" autoComplete="name" maxLength={100}
          value={name} onChange={(e) => setName(e.target.value)} required />

        <InputField id="acc-phone" label="Telefone com DDD" type="tel" autoComplete="tel" maxLength={15}
          value={phone}
          onChange={(e) => { if (e.target.value.replace(/\D/g, '').length <= 11) setPhone(formatPhoneNumber(e.target.value)); }}
          required />

        <InputField id="acc-email" label="E-mail (usado para entrar)" type="email" autoComplete="email"
          value={email} onChange={(e) => setEmail(e.target.value)} required />
        {emailChanged && !profile.pendingEmail && (
          <p className="text-xs text-gray-500 -mt-2">Vamos enviar um código para o novo e-mail. A troca só vale depois que você digitar esse código.</p>
        )}

        {editCpf ? (
          <div>
            <InputField id="acc-cpf" label={profile.hasCpf ? 'Novo CPF' : 'CPF (exigido pelo banco para o PIX)'} type="text"
              inputMode="numeric" autoComplete="off" maxLength={14}
              value={cpf} onChange={(e) => setCpf(formatCpf(e.target.value))} />
            {profile.hasCpf && (
              <button type="button" onClick={() => { setEditCpf(false); setCpf(''); }} className="text-sm text-gray-500 hover:text-gray-800 mt-2">
                Cancelar troca do CPF
              </button>
            )}
          </div>
        ) : (
          <div className="flex items-center justify-between gap-3 border border-gray-200 rounded-xl px-3 py-3">
            <div>
              <p className="text-xs text-gray-500">CPF</p>
              <p className="font-mono text-gray-900">{profile.cpf}</p>
            </div>
            <button type="button" onClick={() => setEditCpf(true)} className="text-emerald-700 hover:text-emerald-800 font-semibold text-sm">
              Alterar
            </button>
          </div>
        )}

        {needsPassword && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 space-y-3">
            <p className="text-sm text-amber-800">Para alterar {emailChanged && cpfChanged ? 'e-mail e CPF' : emailChanged ? 'o e-mail' : 'o CPF'}, confirme com sua senha atual.</p>
            <InputField id="acc-confirm" label="Senha atual" type="password" autoComplete="current-password" maxLength={128}
              value={profilePassword} onChange={(e) => setProfilePassword(e.target.value)} />
            {profileNeeds2fa && (
              <InputField id="acc-totp" label="Código de 6 dígitos do aplicativo autenticador" type="text" inputMode="numeric"
                autoComplete="one-time-code" maxLength={6}
                value={profileTotp} onChange={(e) => setProfileTotp(e.target.value.replace(/\D/g, ''))} />
            )}
          </div>
        )}

        <FeedbackBox feedback={profileFeedback} />

        <button type="submit" disabled={savingProfile} className={submitClass}>
          {savingProfile ? <><SpinnerIcon className="w-5 h-5 mr-2 animate-spin" />Salvando...</> : 'Salvar dados'}
        </button>
      </form>

      {profile.pendingEmail && (
        <form onSubmit={confirmEmail} className={`${sectionClass} space-y-4 border-emerald-300 ring-2 ring-emerald-100`} noValidate>
          <h2 className="text-xl font-bold text-gray-900">Confirme o novo e-mail</h2>
          <p className="text-sm text-gray-600">
            Enviamos um código de 6 dígitos para <span className="font-semibold text-gray-900 break-all">{profile.pendingEmail}</span>.
            Enquanto não confirmar, você continua entrando com <span className="font-semibold break-all">{profile.email}</span>.
            Não chegou? Confira o spam.
          </p>
          <InputField id="acc-email-code" label="Código de 6 dígitos" type="text" inputMode="numeric" autoComplete="one-time-code"
            maxLength={6} value={emailCode} onChange={(e) => setEmailCode(e.target.value.replace(/\D/g, ''))} />
          <FeedbackBox feedback={emailFeedback} />
          <button type="submit" disabled={confirmingEmail} className={submitClass}>
            {confirmingEmail ? <><SpinnerIcon className="w-5 h-5 mr-2 animate-spin" />Confirmando...</> : 'Confirmar novo e-mail'}
          </button>
          <button type="button" onClick={cancelEmail} className="w-full text-sm text-gray-500 hover:text-gray-800">
            Cancelar a troca de e-mail
          </button>
        </form>
      )}

      <form onSubmit={savePassword} className={`${sectionClass} space-y-4`} noValidate>
        <h2 className="text-xl font-bold text-gray-900">Alterar senha</h2>

        <InputField id="pw-current" label="Senha atual" type="password" autoComplete="current-password" maxLength={128}
          value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} required />
        <InputField id="pw-new" label="Nova senha (mínimo 8 caracteres)" type="password" autoComplete="new-password" maxLength={72}
          value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required />
        <InputField id="pw-confirm" label="Repita a nova senha" type="password" autoComplete="new-password" maxLength={72}
          value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required />
        {passwordNeeds2fa && (
          <InputField id="pw-totp" label="Código de 6 dígitos do aplicativo autenticador" type="text" inputMode="numeric"
            autoComplete="one-time-code" maxLength={6}
            value={passwordTotp} onChange={(e) => setPasswordTotp(e.target.value.replace(/\D/g, ''))} />
        )}

        <p className="text-xs text-gray-500">Ao trocar a senha, os outros aparelhos conectados à sua conta são desconectados.</p>

        <FeedbackBox feedback={passwordFeedback} />

        <button type="submit" disabled={savingPassword} className={submitClass}>
          {savingPassword ? <><SpinnerIcon className="w-5 h-5 mr-2 animate-spin" />Alterando...</> : 'Alterar senha'}
        </button>
      </form>
    </div>
  );
};

export default AccountPage;
