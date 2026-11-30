// Ponto único de configuração da API.
// Em produção, defina VITE_API_URL nas variáveis de ambiente da Vercel
// (ex.: https://ddevs-86w2.onrender.com/api). Localmente, use um arquivo .env.local.
const DEFAULT_API_URL = 'https://ddevs-86w2.onrender.com/api';

export const API_BASE_URL = (import.meta.env.VITE_API_URL || DEFAULT_API_URL).replace(/\/+$/, '');

// Origem do backend (sem o sufixo /api) — usada no link do painel admin.
export const BACKEND_ORIGIN = API_BASE_URL.replace(/\/api$/, '');

export const SESSION_EXPIRED_EVENT = 'rafflehub:session-expired';

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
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
    throw new ApiError(payload?.message || `Erro ${response.status} ao comunicar com o servidor`, response.status);
  }

  return data as T;
}

export const getErrorMessage = (error: unknown, fallback = 'Ocorreu um erro. Tente novamente.'): string =>
  error instanceof Error && error.message ? error.message : fallback;
