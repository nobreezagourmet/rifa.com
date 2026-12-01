// Ponto único de configuração da API.
// Produção: VITE_API_URL é OBRIGATÓRIO (painel da Netlify/Vercel, ex.: https://meu-backend.onrender.com/api);
// o build falha sem ele (ver vite.config.ts). Não existe endereço fixo no código: um backend
// apagado cujo nome outra pessoa registrasse passaria a receber as senhas dos clientes.
// Desenvolvimento: usa o backend local se .env.local não definir outro.
const DEV_API_URL = 'http://localhost:5000/api';

export const API_BASE_URL = (import.meta.env.VITE_API_URL || (import.meta.env.DEV ? DEV_API_URL : '')).replace(/\/+$/, '');

// Origem do backend (sem o sufixo /api) — usada no link do painel admin.
export const BACKEND_ORIGIN = API_BASE_URL.replace(/\/api$/, '');

export const SESSION_EXPIRED_EVENT = 'rafflehub:session-expired';

export class ApiError extends Error {
  status: number;
  // Corpo da resposta (ex.: { needs2fa: true } no login de admin com 2FA)
  data: Record<string, unknown> | null;

  constructor(message: string, status: number, data: Record<string, unknown> | null = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  token?: string | null;
}

export async function apiRequest<T>(path: string, { method = 'GET', body, token }: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError('Não foi possível conectar ao servidor. Verifique sua conexão e tente novamente.', 0);
  }

  let data: unknown = null;
  try {
    data = await response.json();
  } catch {
    // resposta sem corpo JSON
  }

  const payload = data as { success?: boolean; message?: string } | null;

  // Login recusado pelo servidor (expirado, senha trocada, conta removida):
  // avisa o App para encerrar a sessão salva no navegador.
  if (response.status === 401 && token) {
    window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT));
  }

  if (!response.ok || payload?.success === false) {
    throw new ApiError(payload?.message || `Erro ${response.status} ao comunicar com o servidor`, response.status, payload as Record<string, unknown> | null);
  }

  return data as T;
}

export const getErrorMessage = (error: unknown, fallback = 'Ocorreu um erro. Tente novamente.'): string =>
  error instanceof Error && error.message ? error.message : fallback;
