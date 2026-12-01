import React, { useRef, useState, FormEvent } from 'react';
import { AuthData, AuthMode, User } from '../types';
import InputField from './InputField';
import { formatPhoneNumber, formatCpf, isValidCpf } from '../utils/formatters';
import SpinnerIcon from './icons/SpinnerIcon';
import { apiRequest, ApiError, getErrorMessage } from '../services/api';
import Turnstile, { TurnstileHandle, TURNSTILE_SITE_KEY } from './Turnstile';
import RecoverAccount from './RecoverAccount';

interface AuthPageProps {
  initialMode?: AuthMode;
  onBack: () => void;
  onAuthSuccess: (user: User, token: string) => void;
}

interface FormData {
  name: string;
  email: string;
  phone: string;
  cpf: string;
  password: string;
}

const AuthPage: React.FC<AuthPageProps> = ({ initialMode = AuthMode.REGISTER, onBack, onAuthSuccess }) => {
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [formData, setFormData] = useState<FormData>({ name: '', email: '', phone: '', cpf: '', password: '' });
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [captchaToken, setCaptchaToken] = useState('');
  // Conta com verificação em duas etapas (admins): o servidor pede o código do app
  const [needsCode, setNeedsCode] = useState(false);
  const [code, setCode] = useState('');
  const captchaRef = useRef<TurnstileHandle>(null);
  // "Esqueci minha senha"
  const [recovering, setRecovering] = useState(false);

  const isLogin = mode === AuthMode.LOGIN;

  const handleInputChange = (field: keyof FormData, value: string) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
  };

  const validateForm = (): string => {
    if (!isLogin && !formData.name.trim()) return 'Nome é obrigatório';
    if (!formData.email.trim()) return 'E-mail é obrigatório';
    if (!isLogin) {
      const digits = formData.phone.replace(/\D/g, '');
      if (digits.length < 10) return 'Informe um telefone válido com DDD';
      if (!isValidCpf(formData.cpf)) return 'CPF inválido. Confira os números digitados.';
    }
    // Contas antigas podem ter senha de 6 caracteres: o mínimo de 8 vale só para novos cadastros
    if (isLogin && !formData.password) return 'Informe sua senha';
    if (!isLogin && formData.password.length < 8) return 'A senha deve ter pelo menos 8 caracteres';
    if (!isLogin && TURNSTILE_SITE_KEY && !captchaToken) return 'Confirme que você não é um robô';
    return '';
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();

    const validationError = validateForm();
    setError(validationError);
    if (validationError) return;

    setIsLoading(true);
    try {
      const response = await apiRequest<{ success: boolean; data: AuthData }>(
        isLogin ? '/auth/login' : '/auth/register',
        {
          method: 'POST',
          body: isLogin
            ? { email: formData.email, password: formData.password, ...(needsCode && code ? { code: code.trim() } : {}) }
            : { name: formData.name, email: formData.email, phone: formData.phone, cpf: formData.cpf, password: formData.password, captchaToken },
        }
      );

      // O cadastro já devolve o token: não é preciso um segundo login.
      const { token, ...user } = response.data;
      onAuthSuccess(user, token);
    } catch (err) {
      if (isLogin && err instanceof ApiError && err.data?.needs2fa) {
        setNeedsCode(true);
        setCode('');
      }
      setError(getErrorMessage(err));
      // O token do CAPTCHA vale uma vez só: gera outro para a próxima tentativa
      if (!isLogin) captchaRef.current?.reset();
    } finally {
      setIsLoading(false);
    }
  };

  const handlePhoneChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.value.replace(/\D/g, '').length <= 11) {
      handleInputChange('phone', formatPhoneNumber(e.target.value));
    }
  };

  const toggleMode = () => {
    setMode(isLogin ? AuthMode.REGISTER : AuthMode.LOGIN);
    setError('');
    setCaptchaToken('');
    setNeedsCode(false);
    setCode('');
  };

  if (recovering) {
    return (
      <div className="min-h-[80vh] flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white border border-gray-200 rounded-2xl shadow-xl p-6 md:p-8">
          <RecoverAccount
            initialEmail={formData.email}
            onBackToLogin={() => { setRecovering(false); setError(''); }}
            onAuthSuccess={onAuthSuccess}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-[80vh] flex items-center justify-center p-4">
      <div className="max-w-md w-full space-y-6 bg-white border border-gray-200 rounded-2xl shadow-xl p-6 md:p-8">
        <div className="text-center">
          <h2 className="text-3xl font-extrabold text-gray-900 mb-2">{isLogin ? 'Bem-vindo de volta!' : 'Criar conta'}</h2>
          <p className="text-gray-500">
            {isLogin ? 'Faça login para continuar' : 'Preencha os dados para criar sua conta'}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          {!isLogin && (
            <InputField
              id="auth-name"
              label="Nome completo"
              type="text"
              autoComplete="name"
              maxLength={100}
              value={formData.name}
              onChange={(e) => handleInputChange('name', e.target.value)}
              required
            />
          )}

          <InputField
            id="auth-email"
            label="E-mail"
            type="email"
            autoComplete="email"
            value={formData.email}
            onChange={(e) => handleInputChange('email', e.target.value)}
            required
          />

          {!isLogin && (
            <InputField
              id="auth-phone"
              label="Telefone com DDD"
              type="tel"
              autoComplete="tel"
              value={formData.phone}
              onChange={handlePhoneChange}
              maxLength={15}
              required
            />
          )}

          {!isLogin && (
            <InputField
              id="auth-cpf"
              label="CPF (exigido pelo banco para o PIX)"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              value={formData.cpf}
              onChange={(e) => handleInputChange('cpf', formatCpf(e.target.value))}
              maxLength={14}
              required
            />
          )}

          <InputField
            id="auth-password"
            label={isLogin ? 'Senha' : 'Senha (mínimo 8 caracteres)'}
            type="password"
            autoComplete={isLogin ? 'current-password' : 'new-password'}
            maxLength={isLogin ? 128 : 72}
            value={formData.password}
            onChange={(e) => handleInputChange('password', e.target.value)}
            required
          />

          {isLogin && !needsCode && (
            <div className="text-right -mt-2">
              <button type="button" onClick={() => { setRecovering(true); setError(''); }}
                className="text-sm text-emerald-700 hover:text-emerald-800 font-medium">
                Esqueci minha senha
              </button>
            </div>
          )}

          {isLogin && needsCode && (
            <InputField
              id="auth-code"
              label="Código de 6 dígitos do autenticador"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              autoFocus
            />
          )}

          {!isLogin && (
            <Turnstile
              ref={captchaRef}
              action="register"
              onToken={setCaptchaToken}
              onLoadError={() => setError('Não foi possível carregar a verificação anti-robô. Recarregue a página.')}
            />
          )}

          {error && (
            <div role="alert" className="bg-red-50 border border-red-200 text-red-700 p-3 rounded-xl">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={isLoading}
            className="w-full bg-emerald-600 hover:bg-emerald-700 text-white py-3 rounded-xl font-bold transition-colors duration-200 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center"
          >
            {isLoading ? (
              <>
                <SpinnerIcon className="w-5 h-5 mr-2 animate-spin" />
                {isLogin ? 'Entrando...' : 'Cadastrando...'}
              </>
            ) : (
              isLogin ? 'Entrar' : 'Criar conta'
            )}
          </button>
        </form>

        <div className="text-center">
          <button type="button" onClick={toggleMode} className="text-emerald-700 hover:text-emerald-800 font-medium transition-colors">
            {isLogin ? 'Não tem uma conta? Criar conta' : 'Já tem uma conta? Fazer login'}
          </button>
        </div>

        <button type="button" onClick={onBack} className="w-full text-gray-500 hover:text-gray-900 transition-colors">
          ← Voltar
        </button>
      </div>
    </div>
  );
};

export default AuthPage;
