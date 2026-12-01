import React, { useEffect, useRef, useState } from 'react';
import { apiRequest, getErrorMessage } from '../services/api';
import { formatPhoneNumber } from '../utils/formatters';
import Turnstile, { TurnstileHandle, TURNSTILE_SITE_KEY } from './Turnstile';
import SpinnerIcon from './icons/SpinnerIcon';
import { User } from '../types';

// ---------- Tipos (respostas de /api/support) ----------
interface TicketMessage { from: 'cliente' | 'equipe'; text: string; at: string }
interface Ticket {
  protocol: string;
  subjectLabel: string;
  status: 'aberto' | 'respondido' | 'fechado';
  statusLabel: string;
  raffleTitle: string | null;
  createdAt: string;
  lastMessageAt: string;
  messages: TicketMessage[];
}
interface RaffleOption { id: string; title: string }

const SUBJECTS: { value: string; label: string }[] = [
  { value: 'pagamento', label: 'Pagamento / PIX' },
  { value: 'numeros', label: 'Meus números' },
  { value: 'sorteio', label: 'Sorteio e resultado' },
  { value: 'premio', label: 'Entrega do prêmio' },
  { value: 'conta', label: 'Cadastro e acesso à conta' },
  { value: 'sugestao', label: 'Sugestão ou elogio' },
  { value: 'outro', label: 'Outro assunto' },
];
const MSG_MIN = 20;
const MSG_MAX = 500;

const STATUS_STYLE: Record<Ticket['status'], string> = {
  aberto: 'bg-amber-100 text-amber-800',
  respondido: 'bg-emerald-100 text-emerald-800',
  fechado: 'bg-gray-200 text-gray-600',
};

const fieldClass = 'w-full border border-gray-300 rounded-xl px-3 py-2.5 text-gray-900 focus:outline-none focus:border-emerald-500 focus:ring-4 focus:ring-emerald-100';
const fmt = (d: string) => new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });

// ---------- Conversa (cliente vê as próprias mensagens e as da equipe) ----------
const Conversation: React.FC<{
  ticket: Ticket;
  onReply: (text: string) => Promise<void>;
}> = ({ ticket, onReply }) => {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (text.trim().length < 2) return;
    setBusy(true);
    setError('');
    try {
      await onReply(text.trim());
      setText('');
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono font-bold text-gray-900">{ticket.protocol}</span>
        <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${STATUS_STYLE[ticket.status]}`}>{ticket.statusLabel}</span>
      </div>
      <p className="text-sm text-gray-500">
        {ticket.subjectLabel}{ticket.raffleTitle ? ` · ${ticket.raffleTitle}` : ''} · aberto em {fmt(ticket.createdAt)}
      </p>
      <div className="space-y-3 max-h-96 overflow-y-auto pr-1">
        {ticket.messages.map((m, i) => (
          <div key={i} className={`flex ${m.from === 'cliente' ? 'justify-end' : 'justify-start'}`}>
            <div className={`max-w-[85%] rounded-2xl px-4 py-2 text-sm whitespace-pre-wrap break-words ${m.from === 'cliente' ? 'bg-emerald-600 text-white rounded-br-sm' : 'bg-gray-100 text-gray-800 rounded-bl-sm border border-gray-200'}`}>
              <p className={`text-[11px] font-semibold mb-0.5 ${m.from === 'cliente' ? 'text-emerald-100' : 'text-emerald-700'}`}>
                {m.from === 'cliente' ? 'Você' : 'Equipe RaffleHub'} · {fmt(m.at)}
              </p>
              {m.text}
            </div>
          </div>
        ))}
      </div>
      {ticket.status === 'fechado' ? (
        <p className="text-sm text-gray-500 bg-gray-50 border border-gray-200 rounded-xl p-3">
          Este atendimento foi encerrado. Se precisar de algo mais, envie uma nova mensagem.
        </p>
      ) : (
        <form onSubmit={send} className="space-y-2">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value.slice(0, MSG_MAX))}
            rows={3}
            placeholder="Escreva sua resposta para a equipe"
            className={fieldClass}
            aria-label="Sua resposta"
          />
          {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
          <button type="submit" disabled={busy || text.trim().length < 2} className="btn-primary text-white font-semibold py-2 px-5 rounded-xl disabled:opacity-50">
            {busy ? 'Enviando...' : 'Responder'}
          </button>
        </form>
      )}
    </div>
  );
};

interface ContactPageProps {
  user: User | null;
  authToken: string | null;
  onBack: () => void;
}

type Tab = 'enviar' | 'acompanhar' | 'minhas';

const ContactPage: React.FC<ContactPageProps> = ({ user, authToken, onBack }) => {
  const [tab, setTab] = useState<Tab>('enviar');

  // ----- Enviar -----
  const [form, setForm] = useState({ name: user?.name || '', socialName: '', phone: '', email: user?.email || '', raffleId: '', subject: '', message: '' });
  const [showSocial, setShowSocial] = useState(false);
  const [raffles, setRaffles] = useState<RaffleOption[]>([]);
  const [captchaToken, setCaptchaToken] = useState('');
  const captchaRef = useRef<TurnstileHandle>(null);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');
  const [sent, setSent] = useState<{ protocol: string; accessCode: string } | null>(null);
  const [copied, setCopied] = useState(false);

  // ----- Acompanhar -----
  const [lookup, setLookup] = useState({ protocol: '', code: '' });
  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [lookupError, setLookupError] = useState('');
  const [lookingUp, setLookingUp] = useState(false);

  // ----- Minhas mensagens -----
  const [mine, setMine] = useState<Ticket[] | null>(null);

  useEffect(() => {
    // Rifas para o campo opcional "Rifa": ativas + concluídas
    Promise.all([
      apiRequest<{ data: RaffleOption[] }>('/raffles').catch(() => ({ data: [] as RaffleOption[] })),
      apiRequest<{ data: RaffleOption[] }>('/raffles/results').catch(() => ({ data: [] as RaffleOption[] })),
    ]).then(([a, b]) => {
      const seen = new Set<string>();
      setRaffles([...a.data, ...b.data].filter((r) => (seen.has(r.id) ? false : (seen.add(r.id), true))));
    });
  }, []);

  useEffect(() => {
    if (tab !== 'minhas' || !authToken) return;
    apiRequest<{ data: Ticket[] }>('/support/mine', { token: authToken })
      .then((r) => setMine(r.data))
      .catch(() => setMine([]));
  }, [tab, authToken]);

  const set = (field: keyof typeof form, value: string) => setForm((f) => ({ ...f, [field]: value }));

  const validate = (): string => {
    const name = form.name.trim();
    if (name.length < 3 || !/\s/.test(name)) return 'Informe seu nome e sobrenome';
    const phone = form.phone.replace(/\D/g, '');
    if (!phone && !form.email.trim()) return 'Informe um telefone ou e-mail para receber a resposta';
    if (phone && phone.length < 10) return 'Telefone incompleto (use DDD + número)';
    if (form.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) return 'E-mail inválido';
    if (!form.subject) return 'Selecione o assunto';
    if (form.message.trim().length < MSG_MIN) return `Descreva sua dúvida com pelo menos ${MSG_MIN} caracteres`;
    if (TURNSTILE_SITE_KEY && !captchaToken) return 'Confirme que você é humano';
    return '';
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const v = validate();
    setSendError(v);
    if (v) return;
    setSending(true);
    try {
      const res = await apiRequest<{ data: { protocol: string; accessCode: string } }>('/support', {
        method: 'POST',
        token: authToken,
        body: { ...form, socialName: showSocial ? form.socialName : '', captchaToken },
      });
      setSent(res.data);
      setLookup({ protocol: res.data.protocol, code: res.data.accessCode });
    } catch (err) {
      setSendError(getErrorMessage(err));
      captchaRef.current?.reset();
    } finally {
      setSending(false);
    }
  };

  const doLookup = async (e?: React.FormEvent, override?: { protocol: string; code: string }) => {
    e?.preventDefault();
    const q = override || lookup;
    setLookingUp(true);
    setLookupError('');
    try {
      const res = await apiRequest<{ data: Ticket }>('/support/lookup', { method: 'POST', token: authToken, body: { protocol: q.protocol.trim().toUpperCase(), code: q.code.trim() } });
      setTicket(res.data);
    } catch (err) {
      setTicket(null);
      setLookupError(getErrorMessage(err));
    } finally {
      setLookingUp(false);
    }
  };

  const reply = async (text: string) => {
    if (!ticket) return;
    const res = await apiRequest<{ data: Ticket }>('/support/reply', { method: 'POST', token: authToken, body: { protocol: ticket.protocol, code: lookup.code.trim(), text } });
    setTicket(res.data);
    setMine((list) => (list ? list.map((t) => (t.protocol === res.data.protocol ? res.data : t)) : list));
  };

  const copyCodes = async () => {
    if (!sent) return;
    try {
      await navigator.clipboard.writeText(`Protocolo: ${sent.protocol}\nCódigo de acesso: ${sent.accessCode}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* sem área de transferência */ }
  };

  const tabs: { id: Tab; label: string; icon: string }[] = [
    { id: 'enviar', label: 'Enviar mensagem', icon: 'fa-paper-plane' },
    { id: 'acompanhar', label: 'Acompanhar', icon: 'fa-magnifying-glass' },
    ...(authToken ? [{ id: 'minhas' as Tab, label: 'Minhas mensagens', icon: 'fa-inbox' }] : []),
  ];

  const renderSend = () => {
    if (sent) {
      return (
        <div className="text-center space-y-4">
          <div className="w-14 h-14 mx-auto rounded-full bg-emerald-100 flex items-center justify-center">
            <i className="fa-solid fa-check text-2xl text-emerald-600"></i>
          </div>
          <h2 className="text-xl font-extrabold text-gray-900">Mensagem recebida!</h2>
          <p className="text-gray-600">Nossa equipe vai responder por aqui{form.phone || form.email ? ' e pelo contato que você informou' : ''}.</p>
          <div className="bg-gray-50 border border-gray-200 rounded-xl p-4 text-left">
            <p className="text-sm text-gray-500">Protocolo</p>
            <p className="font-mono text-lg font-bold text-gray-900">{sent.protocol}</p>
            <p className="text-sm text-gray-500 mt-2">Código de acesso</p>
            <p className="font-mono text-lg font-bold text-gray-900 tracking-widest">{sent.accessCode}</p>
            <p className="text-xs text-amber-700 mt-2"><i className="fa-solid fa-triangle-exclamation mr-1"></i>Guarde os dois: eles servem para acompanhar a resposta.</p>
          </div>
          <div className="flex flex-wrap gap-2 justify-center">
            <button type="button" onClick={copyCodes} className="border border-gray-300 text-gray-800 hover:bg-gray-50 font-semibold py-2 px-4 rounded-xl">
              <i className={`fa-solid ${copied ? 'fa-check' : 'fa-copy'} mr-2`}></i>{copied ? 'Copiado' : 'Copiar'}
            </button>
            <button type="button" onClick={() => { setTab('acompanhar'); doLookup(undefined, { protocol: sent.protocol, code: sent.accessCode }); }} className="btn-primary text-white font-semibold py-2 px-4 rounded-xl">
              Acompanhar atendimento
            </button>
          </div>
        </div>
      );
    }
    return (
      <form onSubmit={submit} className="space-y-4" noValidate>
        <div>
          <label htmlFor="ct-name" className="block text-sm font-semibold text-gray-800 mb-1">Nome completo</label>
          <input id="ct-name" className={fieldClass} value={form.name} maxLength={100} autoComplete="name" placeholder="Seu nome e sobrenome" onChange={(e) => set('name', e.target.value)} />
          <button type="button" onClick={() => setShowSocial((s) => !s)} className="text-xs text-gray-500 hover:text-gray-800 mt-1">
            <i className={`fa-solid fa-caret-${showSocial ? 'down' : 'right'} mr-1`}></i>Quero informar meu nome social
          </button>
          {showSocial && (
            <input id="ct-social" className={`${fieldClass} mt-2`} value={form.socialName} maxLength={100} placeholder="Como você prefere ser chamado(a)" onChange={(e) => set('socialName', e.target.value)} />
          )}
        </div>
        <p className="text-xs text-gray-500">Informe telefone, e-mail ou os dois para recebermos o seu contato.</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="ct-phone" className="block text-sm font-semibold text-gray-800 mb-1">Telefone <span className="font-normal text-gray-400">(opcional com e-mail)</span></label>
            <input id="ct-phone" type="tel" className={fieldClass} value={form.phone} autoComplete="tel" placeholder="(00) 00000-0000" onChange={(e) => { if (e.target.value.replace(/\D/g, '').length <= 11) set('phone', formatPhoneNumber(e.target.value)); }} />
          </div>
          <div>
            <label htmlFor="ct-email" className="block text-sm font-semibold text-gray-800 mb-1">E-mail <span className="font-normal text-gray-400">(opcional com telefone)</span></label>
            <input id="ct-email" type="email" className={fieldClass} value={form.email} autoComplete="email" maxLength={254} placeholder="voce@exemplo.com" onChange={(e) => set('email', e.target.value)} />
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="ct-raffle" className="block text-sm font-semibold text-gray-800 mb-1">Rifa <span className="font-normal text-gray-400">(opcional)</span></label>
            <select id="ct-raffle" className={fieldClass} value={form.raffleId} onChange={(e) => set('raffleId', e.target.value)}>
              <option value="">Selecione uma rifa</option>
              {raffles.map((r) => <option key={r.id} value={r.id}>{r.title}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="ct-subject" className="block text-sm font-semibold text-gray-800 mb-1">Assunto</label>
            <select id="ct-subject" className={fieldClass} value={form.subject} onChange={(e) => set('subject', e.target.value)}>
              <option value="">Selecione o assunto</option>
              {SUBJECTS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </div>
        </div>
        <div>
          <label htmlFor="ct-message" className="block text-sm font-semibold text-gray-800 mb-1">Sua mensagem</label>
          <textarea id="ct-message" rows={5} className={fieldClass} value={form.message} placeholder="Conte com detalhes a sua dúvida ou o que aconteceu" onChange={(e) => set('message', e.target.value.slice(0, MSG_MAX))} />
          <div className="flex justify-between text-xs mt-1">
            <span className={form.message.trim().length < MSG_MIN ? 'text-gray-400' : 'text-emerald-700'}>mínimo de {MSG_MIN} caracteres</span>
            <span className="text-gray-400">{form.message.length}/{MSG_MAX}</span>
          </div>
        </div>
        <Turnstile ref={captchaRef} action="contact" onToken={setCaptchaToken} onLoadError={() => setSendError('Não foi possível carregar a verificação anti-robô. Recarregue a página.')} />
        {sendError && <div role="alert" className="bg-red-50 border border-red-200 text-red-700 p-3 rounded-xl text-sm">{sendError}</div>}
        <button type="submit" disabled={sending} className="w-full bg-gray-900 hover:bg-black text-white py-3 rounded-xl font-bold disabled:opacity-50 flex items-center justify-center gap-2">
          {sending ? <><SpinnerIcon className="w-5 h-5 animate-spin" />Enviando...</> : <>Enviar mensagem <i className="fa-solid fa-paper-plane"></i></>}
        </button>
      </form>
    );
  };

  const renderTrack = () => (
    <div className="space-y-5">
      <form onSubmit={doLookup} className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-2">
        <input className={`${fieldClass} font-mono uppercase`} placeholder="Protocolo (AT-...)" value={lookup.protocol} onChange={(e) => setLookup((l) => ({ ...l, protocol: e.target.value }))} aria-label="Protocolo" />
        <input className={`${fieldClass} font-mono uppercase`} placeholder="Código de acesso" value={lookup.code} onChange={(e) => setLookup((l) => ({ ...l, code: e.target.value }))} aria-label="Código de acesso" />
        <button type="submit" disabled={lookingUp || !lookup.protocol} className="btn-primary text-white font-semibold py-2.5 px-5 rounded-xl disabled:opacity-50">
          {lookingUp ? 'Buscando...' : 'Consultar'}
        </button>
      </form>
      {lookupError && <p className="text-sm text-red-600" role="alert">{lookupError}</p>}
      {ticket && <Conversation ticket={ticket} onReply={reply} />}
    </div>
  );

  const renderMine = () => {
    if (mine === null) return <div className="flex justify-center p-6 text-emerald-600"><SpinnerIcon className="animate-spin h-6 w-6" /></div>;
    if (ticket && mine.some((t) => t.protocol === ticket.protocol)) {
      return (
        <div className="space-y-4">
          <button type="button" onClick={() => setTicket(null)} className="text-emerald-700 font-medium text-sm">&larr; Todas as mensagens</button>
          <Conversation ticket={ticket} onReply={reply} />
        </div>
      );
    }
    if (mine.length === 0) return <p className="text-center text-gray-500 py-6">Você ainda não enviou nenhuma mensagem.</p>;
    return (
      <div className="space-y-3">
        {mine.map((t) => (
          <button key={t.protocol} type="button" onClick={() => setTicket(t)} className="w-full text-left bg-white border border-gray-200 hover:border-emerald-400 rounded-xl p-4">
            <div className="flex flex-wrap items-center gap-2 mb-1">
              <span className="font-mono font-bold text-gray-900 text-sm">{t.protocol}</span>
              <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${STATUS_STYLE[t.status]}`}>{t.statusLabel}</span>
            </div>
            <p className="text-sm text-gray-600">{t.subjectLabel}{t.raffleTitle ? ` · ${t.raffleTitle}` : ''}</p>
            <p className="text-xs text-gray-400">Última mensagem em {fmt(t.lastMessageAt)}</p>
          </button>
        ))}
      </div>
    );
  };

  return (
    <div className="bg-white border border-gray-200 rounded-2xl shadow-xl p-6 md:p-10 w-full max-w-2xl mx-auto animate-fade-in mt-6">
      <button type="button" onClick={onBack} className="text-emerald-700 hover:text-emerald-800 font-medium mb-4">&larr; Voltar</button>
      <div className="flex items-start gap-3 mb-6">
        <span className="w-11 h-11 shrink-0 rounded-xl bg-gray-100 flex items-center justify-center"><i className="fa-regular fa-envelope text-gray-700 text-lg"></i></span>
        <div>
          <h1 className="text-2xl font-extrabold text-gray-900">Fale conosco</h1>
          <p className="text-gray-500 text-sm">Tire suas dúvidas com a nossa equipe. Respondemos por aqui e pelo contato que você informar.</p>
        </div>
      </div>
      <div className="flex gap-1 bg-gray-100 rounded-xl p-1 mb-6" role="tablist">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => { setTab(t.id); if (t.id !== 'acompanhar') setTicket(null); }}
            className={`flex-1 text-sm font-semibold py-2 px-2 rounded-lg transition-colors ${tab === t.id ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-800'}`}
          >
            <i className={`fa-solid ${t.icon} mr-1.5 hidden sm:inline`}></i>{t.label}
          </button>
        ))}
      </div>
      {tab === 'enviar' && renderSend()}
      {tab === 'acompanhar' && renderTrack()}
      {tab === 'minhas' && renderMine()}
    </div>
  );
};

export default ContactPage;
