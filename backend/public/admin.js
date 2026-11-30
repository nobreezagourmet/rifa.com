'use strict';
// Código do painel administrativo (servido em /admin.js).
// Fica fora do HTML para que o CSP possa bloquear qualquer script inline.

// O painel é servido pelo próprio backend: as chamadas usam a mesma origem.
const API = window.location.origin;
const LEADS_PAGE = 20;

let authToken = null;
let currentUser = null;
const rafflesById = new Map();

const $ = (id) => document.getElementById(id);

// Todo texto vindo do banco passa por aqui antes de entrar no HTML (evita XSS).
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

const brl = (n) => Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

const formatPhone = (phone) => {
    const d = String(phone || '').replace(/\D/g, '');
    if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
    if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
    return phone || '—';
};

async function api(path, { method = 'GET', body, isForm = false } = {}) {
    const headers = {};
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    if (body && !isForm) headers['Content-Type'] = 'application/json';

    const res = await fetch(API + path, {
        method,
        headers,
        body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
    });

    let data = null;
    try { data = await res.json(); } catch { /* resposta sem JSON */ }

    if (res.status === 401 && authToken) {
        logout('Sua sessão expirou. Faça login novamente.', { skipServer: true });
    }
    // 2FA obrigatório e ainda não ativado: o painel mostra só a configuração
    if (res.status === 403 && data && data.needs2faSetup) {
        setLocked(true);
    }
    if (!res.ok || !data || data.success === false) {
        const error = new Error((data && data.message) || `Erro ${res.status}`);
        error.data = data;
        throw error;
    }
    return data;
}

function showStatus(elementId, message, type = 'info') {
    const styles = {
        success: 'bg-emerald-50 text-emerald-800 border border-emerald-200',
        error: 'bg-red-50 text-red-700 border border-red-200',
        info: 'bg-blue-50 text-blue-800 border border-blue-200',
    };
    const el = $(elementId);
    el.innerHTML = `<div class="p-4 rounded-lg ${styles[type] || styles.info}">${escapeHtml(message)}</div>`;
    if (type === 'success') setTimeout(() => { el.innerHTML = ''; }, 6000);
}

function notify(message, type = 'info') {
    const colors = { success: 'bg-green-600', error: 'bg-red-600', info: 'bg-blue-600' };
    const el = document.createElement('div');
    el.className = `fixed top-4 right-4 z-50 p-4 rounded-lg shadow-lg text-white ${colors[type] || colors.info}`;
    el.textContent = message;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 3500);
}

async function copyText(text) {
    try {
        await navigator.clipboard.writeText(text);
        notify(`Copiado: ${text}`, 'success');
    } catch {
        notify('Não foi possível copiar', 'error');
    }
}

// ---------- Sessão ----------
// A sessão fica no sessionStorage: fechar a aba/navegador já desloga o painel.
const SESSION = window.sessionStorage;
const IDLE_LIMIT_MS = 15 * 60 * 1000; // sai sozinho após 15 min sem uso
let idleTimer = null;

function resetIdleTimer() {
    if (!authToken) return;
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => logout('Sessão encerrada por 15 minutos sem uso.'), IDLE_LIMIT_MS);
}
['click', 'keydown', 'mousemove', 'scroll', 'touchstart'].forEach((evt) => {
    document.addEventListener(evt, resetIdleTimer, { passive: true });
});

// Com o 2FA obrigatório ainda não ativado, esconde tudo menos a seção de segurança
let locked = false;
function setLocked(value) {
    if (value === locked) return;
    locked = value;
    for (const el of $('dashboardSection').children) {
        if (el.id === 'securitySection') continue;
        if (value) {
            el.dataset.wasHidden = el.classList.contains('hidden') ? '1' : '';
            el.classList.add('hidden');
        } else {
            el.classList.toggle('hidden', el.dataset.wasHidden === '1');
        }
    }
    $('twoFactorRequired').classList.toggle('hidden', !value);
}

function saveSession() {
    SESSION.setItem('adminToken', authToken);
    SESSION.setItem('currentUser', JSON.stringify(currentUser));
}

function showDashboard() {
    $('loginSection').classList.add('hidden');
    $('dashboardSection').classList.remove('hidden');
    $('userBox').classList.remove('hidden');
    $('userName').textContent = currentUser.email;
    resetIdleTimer();
    loadTwoFactor();
    // Confere primeiro se o painel está liberado (2FA obrigatório); travado,
    // não adianta disparar todas as outras consultas.
    api('/api/admin/stats')
        .then(() => loadAllData())
        .catch((error) => { if (!(error.data && error.data.needs2faSetup)) loadAllData(); });
}

function logout(message, { skipServer = false } = {}) {
    // Invalida o token no servidor: mesmo que alguém o tenha copiado, não vale mais
    if (authToken && !skipServer) {
        fetch(`${API}/api/auth/logout`, { method: 'POST', headers: { Authorization: `Bearer ${authToken}` } }).catch(() => {});
    }
    clearTimeout(idleTimer);
    authToken = null;
    currentUser = null;
    SESSION.removeItem('adminToken');
    SESSION.removeItem('currentUser');
    localStorage.removeItem('adminToken'); // versões antigas guardavam aqui
    localStorage.removeItem('currentUser');
    $('dashboardSection').classList.add('hidden');
    $('userBox').classList.add('hidden');
    $('loginSection').classList.remove('hidden');
    $('loginForm').reset();
    $('codeField').classList.add('hidden');
    $('loginStatus').innerHTML = '';
    if (message) showStatus('loginStatus', message, 'error');
}

$('logoutBtn').addEventListener('click', () => logout());

$('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('loginBtn');
    btn.disabled = true;
    showStatus('loginStatus', 'Autenticando...', 'info');

    try {
        const body = { email: $('email').value, password: $('password').value };
        if (!$('codeField').classList.contains('hidden')) body.code = $('loginCode').value.trim();
        const { data } = await api('/api/auth/login', { method: 'POST', body });
        if (!data.isAdmin) throw new Error('Este usuário não é administrador');

        authToken = data.token;
        currentUser = { _id: data._id, name: data.name, email: data.email, isAdmin: data.isAdmin, totpEnabled: data.totpEnabled };
        saveSession();
        $('loginStatus').innerHTML = '';
        $('loginCode').value = '';
        showDashboard();
    } catch (error) {
        if (error.data && error.data.needs2fa) {
            // Senha certa: agora pede o código do celular
            $('codeField').classList.remove('hidden');
            $('loginCode').value = '';
            $('loginCode').focus();
            showStatus('loginStatus', error.message, body2faInfo(error));
        } else if (error.data && error.data.locked) {
            // Conta bloqueada (talvez por um estranho errando a senha): com 2FA ativo,
            // senha + código certos na mesma tentativa ainda entram
            $('codeField').classList.remove('hidden');
            $('loginCode').focus();
            showStatus('loginStatus', `${error.message} Se a sua conta tem verificação em duas etapas, digite a senha E o código do autenticador para entrar mesmo assim.`, 'error');
        } else {
            showStatus('loginStatus', error.message, 'error');
        }
    } finally {
        btn.disabled = false;
    }
});

// 1º pedido do código = informação; código errado = erro
const body2faInfo = (error) => (/inválido/i.test(error.message) ? 'error' : 'info');

// ---------- Verificação em duas etapas ----------
async function loadTwoFactor() {
    try {
        const { data } = await api('/api/admin/2fa');
        currentUser.totpEnabled = data.enabled;
        renderTwoFactor();
    } catch (error) {
        showStatus('twoFactorStatus', error.message, 'error');
    }
}

function renderTwoFactor(setupData) {
    const box = $('twoFactorBox');
    if (currentUser.totpEnabled) {
        box.innerHTML = `
            <p class="text-emerald-700 font-semibold mb-4"><i class="fas fa-check-circle mr-2"></i>Verificação em duas etapas ATIVA</p>
            <details class="text-sm">
                <summary class="cursor-pointer text-gray-600">Desativar (não recomendado)</summary>
                <div class="grid grid-cols-1 md:grid-cols-3 gap-2 mt-3">
                    <input type="password" id="tfDisablePassword" class="field" placeholder="Sua senha" autocomplete="current-password">
                    <input type="text" id="tfDisableCode" class="field font-mono" placeholder="Código de 6 dígitos" inputmode="numeric" maxlength="6" autocomplete="one-time-code">
                    <button type="button" data-action="tf-disable" class="bg-red-600 hover:bg-red-700 text-white px-4 py-2 rounded-lg">Desativar</button>
                </div>
            </details>`;
        return;
    }
    if (setupData) {
        box.innerHTML = `
            <ol class="list-decimal list-inside text-sm text-gray-700 space-y-1 mb-4">
                <li>Abra o aplicativo autenticador no celular e escaneie o QR Code.</li>
                <li>Digite abaixo o código de 6 dígitos que aparecer.</li>
            </ol>
            <div class="flex flex-wrap gap-6 items-center">
                <img id="tfQr" alt="QR Code da verificação em duas etapas" class="w-48 h-48 border border-gray-200 rounded-lg p-2 bg-white">
                <div class="space-y-3 flex-1 min-w-[220px]">
                    <p class="text-xs text-gray-500">Não consegue escanear? Digite esta chave no app:</p>
                    <p class="font-mono text-sm break-all bg-gray-50 border border-gray-200 rounded p-2">${escapeHtml(setupData.secret.replace(/(.{4})/g, '$1 ').trim())}</p>
                    <div class="flex gap-2">
                        <input type="text" id="tfEnableCode" class="field font-mono text-center text-xl tracking-widest" placeholder="000000" inputmode="numeric" maxlength="6" autocomplete="one-time-code">
                        <button type="button" data-action="tf-enable" class="bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 rounded-lg whitespace-nowrap">Ativar</button>
                    </div>
                </div>
            </div>`;
        window.QRCode.toDataURL(setupData.otpauthUrl, { width: 192, margin: 1 })
            .then((url) => { $('tfQr').src = url; })
            .catch(() => showStatus('twoFactorStatus', 'Não foi possível gerar o QR Code: use a chave escrita.', 'error'));
        $('tfEnableCode').focus();
        return;
    }
    box.innerHTML = `
        <p class="text-amber-700 font-semibold mb-4"><i class="fas fa-exclamation-triangle mr-2"></i>Verificação em duas etapas DESATIVADA</p>
        <div class="flex flex-wrap gap-2">
            <input type="password" id="tfSetupPassword" class="field flex-1 min-w-[220px]" placeholder="Confirme sua senha" autocomplete="current-password">
            <button type="button" data-action="tf-setup" class="bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 rounded-lg"><i class="fas fa-qrcode mr-2"></i>Configurar</button>
        </div>`;
}

$('twoFactorBox').addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    btn.disabled = true;
    try {
        if (btn.dataset.action === 'tf-setup') {
            const { data } = await api('/api/admin/2fa/setup', { method: 'POST', body: { password: $('tfSetupPassword').value } });
            $('twoFactorStatus').innerHTML = '';
            renderTwoFactor(data);
        } else if (btn.dataset.action === 'tf-enable') {
            const res = await api('/api/admin/2fa/enable', { method: 'POST', body: { code: $('tfEnableCode').value.trim() } });
            authToken = res.data.token; // as outras sessões foram encerradas; esta continua
            currentUser.totpEnabled = true;
            saveSession();
            renderTwoFactor();
            setLocked(false);
            showStatus('twoFactorStatus', res.message, 'success');
            loadAllData();
        } else if (btn.dataset.action === 'tf-disable') {
            if (!confirm('Desativar a verificação em duas etapas deixa a conta protegida só pela senha. Continuar?')) return;
            const res = await api('/api/admin/2fa/disable', { method: 'POST', body: { password: $('tfDisablePassword').value, code: $('tfDisableCode').value.trim() } });
            currentUser.totpEnabled = false;
            saveSession();
            renderTwoFactor();
            showStatus('twoFactorStatus', res.message, 'info');
        }
    } catch (error) {
        showStatus('twoFactorStatus', error.message, 'error');
    } finally {
        btn.disabled = false;
    }
});

// ---------- Identidade visual ----------
function renderBrand(data) {
    $('logoPreview').innerHTML = data.logoUrl
        ? `<img src="${escapeHtml(data.logoUrl)}" alt="Logo" class="max-h-full max-w-full object-contain">`
        : '<span class="text-gray-400 text-sm text-center">Nenhuma logo enviada (o site usa a logo padrão RaffleHub)</span>';
}

async function loadSiteSettings() {
    try {
        const { data } = await api('/api/settings');
        renderBrand(data);
    } catch (error) {
        showStatus('brandStatus', `Erro ao carregar identidade visual: ${error.message}`, 'error');
    }
}

document.addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-action="upload-brand"], button[data-action="remove-brand"]');
    if (!btn) return;
    const { kind, action } = btn.dataset;

    try {
        let data;
        if (action === 'upload-brand') {
            const file = $('logoFile').files[0];
            if (!file) return showStatus('brandStatus', 'Escolha a imagem da logo', 'error');
            const form = new FormData();
            form.append('image', file);
            btn.disabled = true;
            data = await api(`/api/admin/settings/${kind}`, { method: 'POST', body: form, isForm: true });
            $('logoFile').value = '';
        } else {
            if (!confirm('Remover a logo? O site volta à logo padrão.')) return;
            data = await api(`/api/admin/settings/${kind}`, { method: 'DELETE' });
        }
        renderBrand(data.data);
        showStatus('brandStatus', data.message, 'success');
    } catch (error) {
        showStatus('brandStatus', error.message, 'error');
    } finally {
        btn.disabled = false;
    }
});

async function loadRefunds() {
    try {
        const { data } = await api('/api/admin/refunds');
        $('refundsSection').classList.toggle('hidden', !data.length);
        $('refundsList').innerHTML = data.map((r) => `
            <div class="bg-white border border-red-100 rounded-lg p-3 text-sm text-gray-700">
                <strong>${escapeHtml(r.customer ? r.customer.name : 'Cliente removido')}</strong>
                ${r.customer ? `· ${escapeHtml(r.customer.email)} · ${escapeHtml(formatPhone(r.customer.phone))}` : ''}<br>
                ${escapeHtml(r.raffle)} — faltaram <strong>${Number(r.missing)}</strong> de ${Number(r.quantity)} cota(s)
                · reembolsar <strong class="text-red-700">${brl(r.refundAmount)}</strong><br>
                <span class="text-xs text-gray-500">Pago em ${escapeHtml(new Date(r.paidAt).toLocaleString('pt-BR'))} · transação ${escapeHtml(r.transactionId)}</span>
            </div>`).join('');
    } catch (error) {
        console.error('Erro ao carregar reembolsos:', error);
    }
}

function loadAllData() {
    loadRefunds();
    loadSiteSettings();
    loadDashboardStats();
    loadAllRaffles();
    loadLeads();
    loadSwaps();
}

// ---------- Estatísticas ----------
async function loadDashboardStats() {
    try {
        const { data } = await api('/api/admin/stats');
        $('statQuotas').textContent = `${data.soldQuotas.toLocaleString('pt-BR')} / ${data.totalQuotas.toLocaleString('pt-BR')}`;
        $('statUsers').textContent = data.totalUsers.toLocaleString('pt-BR');
        $('statRaffles').textContent = `${data.activeRaffles} / ${data.totalRaffles}`;
    } catch (error) {
        console.error('Erro ao carregar estatísticas:', error);
    }
}

// ---------- Rifas ----------
async function loadAllRaffles() {
    const container = $('rafflesList');
    container.innerHTML = '<p class="text-gray-600"><i class="fas fa-spinner fa-spin mr-2"></i>Carregando rifas...</p>';

    try {
        const { data } = await api('/api/raffles/admin/all');
        rafflesById.clear();
        data.forEach((r) => rafflesById.set(String(r.id), r));
        renderRaffles(data);
    } catch (error) {
        container.innerHTML = `<p class="text-red-600"><i class="fas fa-exclamation-triangle mr-2"></i>Erro ao carregar rifas: ${escapeHtml(error.message)}</p>`;
    }
}

function renderRaffles(raffles) {
    const container = $('rafflesList');

    if (!raffles.length) {
        container.innerHTML = '<p class="text-gray-500 text-center py-8"><i class="fas fa-inbox text-4xl block mb-3"></i>Nenhuma rifa cadastrada ainda.</p>';
        return;
    }

    const cards = raffles.map((r) => {
        const id = escapeHtml(r.id);
        const pct = r.totalQuotas > 0 ? Math.round((r.soldQuotas / r.totalQuotas) * 100) : 0;
        return `
            <div class="bg-white border border-gray-200 rounded-xl p-6 shadow-sm">
                <div class="flex justify-between items-start gap-3 mb-4">
                    <div class="min-w-0">
                        <h3 class="text-gray-900 font-bold text-lg mb-1 break-words">${escapeHtml(r.title)}</h3>
                        <p class="text-xs text-blue-600 font-mono">${escapeHtml(r.formattedId)}</p>
                        <button type="button" data-action="copy" data-value="${id}" class="text-xs text-gray-500 hover:text-gray-900 font-mono" title="Copiar ID">
                            ${id} <i class="fas fa-copy ml-1"></i>
                        </button>
                    </div>
                    <span class="${r.status === 'completed' ? 'bg-amber-500' : r.isActive ? 'bg-green-500' : 'bg-gray-500'} text-white text-xs px-3 py-1 rounded-full whitespace-nowrap">
                        ${r.status === 'completed' ? 'ENCERRADA' : r.isActive ? 'ATIVA' : 'INATIVA'}
                    </span>
                </div>
                <div class="grid grid-cols-2 gap-3 mb-4">
                    <div class="bg-gray-50 rounded-lg p-3">
                        <p class="text-xs text-gray-500 mb-1">Preço/cota</p>
                        <p class="text-gray-900 font-bold">${brl(r.pricePerQuota)}</p>
                    </div>
                    <div class="bg-gray-50 rounded-lg p-3">
                        <p class="text-xs text-gray-500 mb-1">Vendidas</p>
                        <p class="text-gray-900 font-bold">${r.soldQuotas.toLocaleString('pt-BR')} / ${r.totalQuotas.toLocaleString('pt-BR')} (${pct}%)</p>
                    </div>
                </div>
                <div class="w-full bg-gray-100 rounded-full h-2 ${r.reservedQuotas > 0 ? 'mb-2' : 'mb-4'}">
                    <div class="bg-green-500 h-2 rounded-full" style="width: ${pct}%"></div>
                </div>
                ${r.reservedQuotas > 0 ? `<p class="text-xs text-amber-700 mb-4"><i class="fas fa-clock mr-1"></i>${r.reservedQuotas} reservada(s) aguardando pagamento</p>` : ''}
                ${r.status === 'completed' ? `
                <div class="bg-amber-50 border border-amber-200 rounded-lg p-3 mb-4 text-sm">
                    <p class="font-bold text-amber-800 mb-1"><i class="fas fa-trophy mr-1"></i>Vencedor — número <span class="font-mono">${escapeHtml(r.winningNumber)}</span></p>
                    ${r.winner ? `<p class="text-gray-900 font-semibold">${escapeHtml(r.winner.name)} <span class="text-xs text-blue-700">${escapeHtml(r.winner.formattedLeadId)}</span></p>
                    <p class="text-gray-600">${escapeHtml(r.winner.email)} · ${escapeHtml(formatPhone(r.winner.phone))}</p>` : '<p class="text-gray-600">Cliente removido</p>'}
                    <p class="text-xs text-gray-500 mt-1">Sorteada em ${escapeHtml(new Date(r.drawnAt).toLocaleString('pt-BR'))}</p>
                </div>` : ''}
                <div class="grid grid-cols-2 gap-2">
                    ${r.status !== 'completed' ? `
                    <button type="button" data-action="toggle" data-id="${id}"
                        class="${r.isActive ? 'bg-orange-600 hover:bg-orange-700' : 'bg-green-600 hover:bg-green-700'} text-white px-3 py-2 rounded-lg text-sm font-medium">
                        <i class="fas fa-power-off mr-1"></i>${r.isActive ? 'Desativar' : 'Ativar'}
                    </button>` : ''}
                    <button type="button" data-action="delete" data-id="${id}"
                        class="${r.status === 'completed' ? 'col-span-2 ' : ''}bg-red-600 hover:bg-red-700 text-white px-3 py-2 rounded-lg text-sm font-medium">
                        <i class="fas fa-trash mr-1"></i>Excluir
                    </button>
                    <button type="button" data-action="buyers" data-id="${id}"
                        class="col-span-2 bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-2 rounded-lg text-sm font-medium">
                        <i class="fas fa-list-ol mr-1"></i>Ver números dos clientes
                    </button>
                    ${r.status !== 'completed' ? `
                    <button type="button" data-action="draw" data-id="${id}"
                        class="col-span-2 bg-amber-500 hover:bg-amber-600 text-white px-3 py-2 rounded-lg text-sm font-semibold">
                        <i class="fas fa-trophy mr-1"></i>Sortear vencedor
                    </button>` : ''}
                </div>
            </div>`;
    }).join('');

    container.innerHTML = `
        <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">${cards}</div>
        <p class="mt-6 text-center text-gray-500 text-sm">${raffles.length} rifa(s)</p>`;
}

$('rafflesList').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const { action, id, value } = btn.dataset;
    if (action === 'copy') copyText(value);
    if (action === 'toggle') toggleRaffle(id, btn);
    if (action === 'delete') deleteRaffle(id, btn);
    if (action === 'buyers') loadBuyers(id);
    if (action === 'draw') openDraw(id);
});

// ---------- Sorteio ----------
let drawRaffleId = null;
let drawChecked = null; // número verificado e liberado para confirmar

function openDraw(id) {
    const raffle = rafflesById.get(id);
    if (!raffle) return;
    drawRaffleId = id;
    drawChecked = null;
    $('drawTitle').textContent = `${raffle.title} (${raffle.formattedId}) — números de ${'1'.padStart(String(raffle.totalQuotas).length, '0')} a ${raffle.totalQuotas}`;
    $('drawNumber').value = '';
    $('drawResult').innerHTML = '';
    $('drawConfirmBtn').classList.add('hidden');
    $('drawSection').classList.remove('hidden');
    $('drawSection').scrollIntoView({ behavior: 'smooth', block: 'start' });
    $('drawNumber').focus();
}

$('drawNumber').addEventListener('input', () => {
    drawChecked = null;
    $('drawConfirmBtn').classList.add('hidden');
});

$('drawCheckBtn').addEventListener('click', async () => {
    const number = $('drawNumber').value.trim();
    if (!number) return showStatus('drawResult', 'Digite o número sorteado', 'error');
    drawChecked = null;
    $('drawConfirmBtn').classList.add('hidden');
    $('drawResult').innerHTML = '<p class="text-gray-600"><i class="fas fa-spinner fa-spin mr-2"></i>Verificando...</p>';
    try {
        const { data } = await api(`/api/admin/raffle/${encodeURIComponent(drawRaffleId)}/draw?number=${encodeURIComponent(number)}`);
        const owner = data.owner;
        $('drawResult').innerHTML = `
            <div class="${data.canConfirm ? 'bg-emerald-50 border-emerald-200' : 'bg-red-50 border-red-200'} border rounded-xl p-4">
                <p class="text-sm text-gray-600 mb-1">Número <span class="font-mono font-bold text-gray-900">${escapeHtml(data.number)}</span></p>
                ${owner ? `<p class="text-lg font-bold text-gray-900">${escapeHtml(owner.name)} <span class="text-xs text-blue-700">${escapeHtml(owner.formattedLeadId)}</span></p>
                    <p class="text-sm text-gray-600">${escapeHtml(owner.email)} · ${escapeHtml(formatPhone(owner.phone))}</p>` : ''}
                ${data.canConfirm
                    ? '<p class="text-sm text-emerald-800 mt-2"><i class="fas fa-check-circle mr-1"></i>Número pago. Confira os dados e confirme o vencedor.</p>'
                    : `<p class="text-sm text-red-700 mt-2"><i class="fas fa-times-circle mr-1"></i>${escapeHtml(data.reason || 'Este número não pode ser o vencedor.')}</p>`}
            </div>`;
        if (data.canConfirm) {
            drawChecked = { number: data.number, name: owner.name };
            $('drawConfirmBtn').classList.remove('hidden');
        }
    } catch (error) {
        showStatus('drawResult', error.message, 'error');
    }
});

$('drawConfirmBtn').addEventListener('click', async () => {
    if (!drawChecked) return;
    const raffle = rafflesById.get(drawRaffleId);
    if (!confirm(`Confirmar ${drawChecked.name} como vencedor(a) com o número ${drawChecked.number}?\n\nA rifa "${raffle ? raffle.title : ''}" será ENCERRADA. Esta ação não pode ser desfeita.`)) return;
    const btn = $('drawConfirmBtn');
    btn.disabled = true;
    try {
        const data = await api(`/api/admin/raffle/${encodeURIComponent(drawRaffleId)}/draw`, { method: 'POST', body: { winningNumber: drawChecked.number } });
        $('drawResult').innerHTML = '';
        $('drawConfirmBtn').classList.add('hidden');
        showStatus('drawResult', data.message, 'success');
        notify('Vencedor definido e rifa encerrada', 'success');
        drawChecked = null;
        loadAllRaffles();
        loadDashboardStats();
    } catch (error) {
        showStatus('drawResult', error.message, 'error');
    } finally {
        btn.disabled = false;
    }
});

$('closeDrawBtn').addEventListener('click', () => {
    $('drawSection').classList.add('hidden');
    drawRaffleId = null;
    drawChecked = null;
});

// ---------- Números dos clientes ----------
let buyersData = null;

async function loadBuyers(id) {
    const section = $('buyersSection');
    section.classList.remove('hidden');
    $('buyersSearch').value = '';
    $('buyersList').innerHTML = '<p class="text-gray-600"><i class="fas fa-spinner fa-spin mr-2"></i>Carregando números...</p>';
    section.scrollIntoView({ behavior: 'smooth', block: 'start' });

    try {
        const { data } = await api(`/api/admin/raffle/${encodeURIComponent(id)}/buyers`);
        buyersData = data;
        $('buyersTitle').textContent = `${data.raffle.title} (${data.raffle.formattedId})`;
        $('buyersSummary').innerHTML = `
            <span class="bg-emerald-50 text-emerald-800 border border-emerald-200 px-3 py-1 rounded-full">${data.totals.sold.toLocaleString('pt-BR')} pagos</span>
            <span class="bg-amber-50 text-amber-800 border border-amber-200 px-3 py-1 rounded-full">${data.totals.reserved.toLocaleString('pt-BR')} aguardando pagamento</span>
            <span class="bg-gray-50 text-gray-700 border border-gray-200 px-3 py-1 rounded-full">${data.totals.buyers} cliente(s)</span>`;
        renderBuyers();
    } catch (error) {
        $('buyersList').innerHTML = `<p class="text-red-600">Erro ao carregar números: ${escapeHtml(error.message)}</p>`;
    }
}

function renderBuyers() {
    if (!buyersData) return;
    const term = $('buyersSearch').value.trim().toLowerCase();
    const digits = /^\d+$/.test(term) ? Number(term) : null;
    // Busca por número (aceita "42" para "0042") ou por nome/e-mail/telefone
    const matchesNumber = (n) => digits !== null && Number(n) === digits;

    const buyers = buyersData.buyers.filter((b) => {
        if (!term) return true;
        if (digits !== null) return b.numbers.some(matchesNumber) || b.pendingNumbers.some(matchesNumber) || (b.phone || '').includes(term);
        return [b.name, b.email, b.formattedLeadId].some((f) => (f || '').toLowerCase().includes(term));
    });

    if (!buyersData.buyers.length) {
        $('buyersList').innerHTML = '<p class="text-gray-500 text-center py-6">Nenhum número vendido ou reservado nesta rifa ainda.</p>';
        return;
    }
    if (!buyers.length) {
        $('buyersList').innerHTML = `<p class="text-gray-500 text-center py-6">Nenhum cliente encontrado para "${escapeHtml(term)}".</p>`;
        return;
    }

    const chip = (n, pending) => {
        const hit = matchesNumber(n) ? ' ring-2 ring-offset-1 ring-blue-500' : '';
        return pending
            ? `<span class="inline-block font-mono text-xs font-bold px-2 py-1 rounded border border-amber-300 bg-amber-50 text-amber-800${hit}">${escapeHtml(n)}</span>`
            : `<span class="inline-block font-mono text-xs font-bold px-2 py-1 rounded bg-emerald-600 text-white${hit}">${escapeHtml(n)}</span>`;
    };

    $('buyersList').innerHTML = buyers.map((b) => `
        <div class="bg-white rounded-lg p-4 border border-gray-200">
            <div class="flex flex-wrap items-center gap-2 mb-1">
                <h3 class="text-gray-900 font-semibold">${escapeHtml(b.name)}</h3>
                ${b.formattedLeadId ? `<span class="text-xs bg-blue-50 text-blue-700 px-2 py-0.5 rounded-full">${escapeHtml(b.formattedLeadId)}</span>` : ''}
                <span class="text-xs text-gray-500">${b.numbers.length} pago(s)${b.pendingNumbers.length ? ` · ${b.pendingNumbers.length} aguardando` : ''}</span>
            </div>
            <p class="text-sm text-gray-600 mb-3">${escapeHtml(b.email)} · ${escapeHtml(formatPhone(b.phone))}</p>
            ${b.numbers.length ? `<div class="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto mb-2">${b.numbers.map((n) => chip(n, false)).join('')}</div>` : ''}
            ${b.pendingNumbers.length ? `<p class="text-xs text-amber-700 mb-1"><i class="fas fa-clock mr-1"></i>Reservados, aguardando pagamento:</p>
                <div class="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto">${b.pendingNumbers.map((n) => chip(n, true)).join('')}</div>` : ''}
        </div>`).join('');
}

$('buyersSearch').addEventListener('input', renderBuyers);
$('closeBuyersBtn').addEventListener('click', () => {
    $('buyersSection').classList.add('hidden');
    buyersData = null;
});

$('reloadRafflesBtn').addEventListener('click', () => { loadAllRaffles(); loadDashboardStats(); });

async function toggleRaffle(id, btn) {
    const raffle = rafflesById.get(id);
    if (!raffle) return;
    const action = raffle.isActive ? 'desativar' : 'ativar';
    const effect = raffle.isActive ? 'A rifa deixará de aparecer no site.' : 'A rifa passará a aparecer no site.';
    if (!confirm(`Deseja ${action} a rifa "${raffle.title}"?\n\n${effect}`)) return;

    btn.disabled = true;
    try {
        const data = await api(`/api/raffles/${encodeURIComponent(id)}/toggle`, { method: 'PATCH' });
        notify(data.message, 'success');
        loadAllRaffles();
        loadDashboardStats();
    } catch (error) {
        notify(`Erro: ${error.message}`, 'error');
        btn.disabled = false;
    }
}

async function deleteRaffle(id, btn) {
    const raffle = rafflesById.get(id);
    if (!raffle) return;
    const sold = raffle.soldQuotas > 0 ? `\n\nATENÇÃO: ${raffle.soldQuotas} cota(s) já vendida(s) também serão apagadas!` : '';
    if (!confirm(`EXCLUIR a rifa "${raffle.title}"?${sold}\n\nEsta ação é irreversível.`)) return;

    btn.disabled = true;
    try {
        const data = await api(`/api/raffles/${encodeURIComponent(id)}`, { method: 'DELETE' });
        notify(data.message, 'success');
        loadAllRaffles();
        loadDashboardStats();
    } catch (error) {
        notify(`Erro: ${error.message}`, 'error');
        btn.disabled = false;
    }
}

$('createRaffleForm').addEventListener('submit', async (e) => {
    e.preventDefault();

    const title = $('raffleTitle').value.trim();
    const price = parseFloat($('pricePerQuota').value);
    const total = parseInt($('totalQuotas').value, 10);
    const packages = $('quickSelectPackages').value
        .split(',')
        .map((p) => parseInt(p.trim(), 10))
        .filter((p) => Number.isInteger(p) && p > 0);
    const image = $('raffleImage').files[0];

    if (!title) return showStatus('raffleStatus', 'Título é obrigatório', 'error');
    if (!(price >= 0.01)) return showStatus('raffleStatus', 'Preço deve ser no mínimo R$ 0,01', 'error');
    if (!Number.isInteger(total) || total < 1 || total > 100000) {
        return showStatus('raffleStatus', 'Total de cotas deve ser entre 1 e 100.000', 'error');
    }

    const form = new FormData();
    form.append('title', title);
    form.append('description', $('raffleDescription').value.trim());
    form.append('pricePerQuota', String(price));
    form.append('totalQuotas', String(total));
    form.append('quickSelectPackages', JSON.stringify(packages));
    if (image) form.append('image', image);

    const btn = $('createRaffleBtn');
    btn.disabled = true;
    showStatus('raffleStatus', `Criando rifa e gerando ${total.toLocaleString('pt-BR')} cotas... isso pode levar alguns segundos.`, 'info');

    try {
        const data = await api('/api/admin/create-raffle', { method: 'POST', body: form, isForm: true });
        showStatus('raffleStatus', data.message, 'success');
        $('createRaffleForm').reset();
        loadAllRaffles();
        loadDashboardStats();
    } catch (error) {
        showStatus('raffleStatus', error.message, 'error');
    } finally {
        btn.disabled = false;
    }
});

// ---------- Troca de cota ----------
$('swapQuotaForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = {
        raffleId: $('swapRaffleId').value.trim(),
        userAId: $('userAId').value.trim(),
        numberA: $('numberA').value.trim(),
        userBId: $('userBId').value.trim(),
        numberB: $('numberB').value.trim(),
    };
    if (!confirm(`Confirmar a troca?\n\nNúmero ${body.numberA} (cliente A) ↔ número ${body.numberB} (cliente B)`)) return;

    showStatus('swapStatus', 'Processando...', 'info');
    try {
        const data = await api('/api/admin/swap-quota', { method: 'POST', body });
        showStatus('swapStatus', data.message, 'success');
        $('swapQuotaForm').reset();
        loadSwaps();
    } catch (error) {
        showStatus('swapStatus', error.message, 'error');
    }
});

async function loadSwaps() {
    const list = $('swapsList');
    try {
        const { data } = await api('/api/admin/swaps');
        if (!data.length) {
            list.innerHTML = '<p class="text-gray-500 text-sm">Nenhuma troca realizada ainda.</p>';
            return;
        }
        list.innerHTML = data.map((s) => `
            <div class="bg-gray-50 border border-gray-100 rounded-lg p-3 text-sm text-gray-700">
                <span class="text-gray-500">${escapeHtml(new Date(s.createdAt).toLocaleString('pt-BR'))}</span> ·
                <span class="font-medium">${escapeHtml(s.raffle)}</span><br>
                <strong>${escapeHtml(s.userA.name)}</strong> entregou <span class="font-mono font-bold">${escapeHtml(s.numberA)}</span>
                ↔ <strong>${escapeHtml(s.userB.name)}</strong> entregou <span class="font-mono font-bold">${escapeHtml(s.numberB)}</span>
                <span class="text-gray-500">(por ${escapeHtml(s.admin.email || s.admin.name)})</span>
            </div>`).join('');
    } catch (error) {
        list.innerHTML = `<p class="text-red-600 text-sm">Erro ao carregar histórico: ${escapeHtml(error.message)}</p>`;
    }
}

// ---------- Clientes ----------
let leadsPage = 1;
let leadsSearchTimer = null;

async function loadLeads(page = leadsPage) {
    const container = $('leadsList');
    const pager = $('leadsPager');
    const term = $('leadsSearch').value.trim();
    leadsPage = page;
    container.innerHTML = '<p class="text-gray-600"><i class="fas fa-spinner fa-spin mr-2"></i>Carregando clientes...</p>';
    pager.innerHTML = '';

    try {
        const params = new URLSearchParams({ page: String(page), limit: String(LEADS_PAGE) });
        if (term) params.set('q', term);
        const { data, total, pages } = await api(`/api/customers?${params}`);
        if (!data.length) {
            container.innerHTML = term
                ? `<p class="text-gray-500 text-center py-8">Nenhum cliente encontrado para "${escapeHtml(term)}".</p>`
                : '<p class="text-gray-500 text-center py-8">Nenhum cliente cadastrado ainda.</p>';
            return;
        }

        const rows = data.map((lead) => `
            <div class="bg-white rounded-lg p-4 border border-gray-200">
                <div class="flex flex-wrap items-center gap-2 mb-2">
                    <h3 class="text-gray-900 font-semibold text-lg break-words">${escapeHtml(lead.name)}</h3>
                    <span class="text-xs bg-blue-50 text-blue-700 px-2 py-0.5 rounded-full">${escapeHtml(lead.formattedLeadId)}</span>
                    ${lead.isAdmin ? '<span class="text-xs bg-purple-50 text-purple-700 px-2 py-0.5 rounded-full">Admin</span>' : ''}
                </div>
                <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-sm">
                    <div><span class="text-gray-500">E-mail:</span><p class="text-gray-900 break-all">${escapeHtml(lead.email)}</p></div>
                    <div><span class="text-gray-500">Telefone:</span><p class="text-gray-900">${escapeHtml(formatPhone(lead.phone))}</p></div>
                    <div><span class="text-gray-500">Cadastro:</span><p class="text-gray-900">${escapeHtml(lead.registrationDate)} ${escapeHtml(lead.registrationTime)}</p></div>
                    <div>
                        <span class="text-gray-500">ID (para troca de cota):</span>
                        <button type="button" data-action="copy" data-value="${escapeHtml(lead.id)}" class="block text-gray-700 font-mono text-xs hover:text-blue-600 break-all text-left">
                            ${escapeHtml(lead.id)} <i class="fas fa-copy ml-1"></i>
                        </button>
                    </div>
                </div>
                <button type="button" data-action="numbers" data-id="${escapeHtml(lead.id)}"
                    class="mt-3 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 px-3 py-1.5 rounded-lg text-sm font-medium">
                    <i class="fas fa-list-ol mr-1"></i><span>Ver números</span>
                </button>
                <div data-numbers-for="${escapeHtml(lead.id)}" class="hidden mt-3"></div>
            </div>`).join('');

        container.innerHTML = `<div class="space-y-4">${rows}</div>`;
        const from = (page - 1) * LEADS_PAGE + 1;
        const btn = (p, label, disabled) => `<button type="button" data-page="${p}" ${disabled ? 'disabled' : ''}
            class="px-4 py-2 rounded-lg text-sm font-medium ${disabled ? 'bg-gray-100 text-gray-400 cursor-not-allowed' : 'bg-blue-600 hover:bg-blue-700 text-white'}">${label}</button>`;
        pager.innerHTML = `
            ${btn(page - 1, '← Anterior', page <= 1)}
            <span class="text-gray-600 text-sm">Clientes ${from}–${from + data.length - 1} de ${Number(total).toLocaleString('pt-BR')} · página ${page} de ${pages}</span>
            ${btn(page + 1, 'Próxima →', page >= pages)}`;
    } catch (error) {
        container.innerHTML = `<p class="text-red-600"><i class="fas fa-exclamation-triangle mr-2"></i>Erro ao carregar clientes: ${escapeHtml(error.message)}</p>`;
    }
}

$('leadsList').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    if (btn.dataset.action === 'copy') copyText(btn.dataset.value);
    if (btn.dataset.action === 'numbers') toggleCustomerNumbers(btn);
});

// Mostra/oculta os números de um cliente em todas as rifas
async function toggleCustomerNumbers(btn) {
    const id = btn.dataset.id;
    const box = document.querySelector(`[data-numbers-for="${CSS.escape(id)}"]`);
    const label = btn.querySelector('span');
    if (!box.classList.contains('hidden')) {
        box.classList.add('hidden');
        label.textContent = 'Ver números';
        return;
    }

    box.classList.remove('hidden');
    label.textContent = 'Ocultar números';
    box.innerHTML = '<p class="text-gray-600 text-sm"><i class="fas fa-spinner fa-spin mr-2"></i>Carregando...</p>';

    try {
        const { data } = await api(`/api/admin/customer/${encodeURIComponent(id)}/numbers`);
        if (!data.raffles.length) {
            box.innerHTML = '<p class="text-gray-500 text-sm bg-gray-50 rounded-lg p-3">Este cliente ainda não tem números em nenhuma rifa.</p>';
            return;
        }
        box.innerHTML = data.raffles.map((r) => `
            <div class="bg-gray-50 border border-gray-100 rounded-lg p-3 mb-2">
                <p class="text-sm font-semibold text-gray-900 mb-2">${escapeHtml(r.title)}
                    <span class="font-mono text-xs text-blue-600 ml-1">${escapeHtml(r.formattedId)}</span>
                    <span class="text-xs font-normal text-gray-500 ml-1">${r.numbers.length} pago(s)${r.pendingNumbers.length ? ` · ${r.pendingNumbers.length} aguardando` : ''}</span>
                </p>
                ${r.numbers.length ? `<div class="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto mb-2">${r.numbers.map((n) => `<span class="font-mono text-xs font-bold px-2 py-1 rounded bg-emerald-600 text-white">${escapeHtml(n)}</span>`).join('')}</div>` : ''}
                ${r.pendingNumbers.length ? `<p class="text-xs text-amber-700 mb-1"><i class="fas fa-clock mr-1"></i>Reservados, aguardando pagamento:</p>
                    <div class="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto">${r.pendingNumbers.map((n) => `<span class="font-mono text-xs font-bold px-2 py-1 rounded border border-amber-300 bg-amber-50 text-amber-800">${escapeHtml(n)}</span>`).join('')}</div>` : ''}
            </div>`).join('');
    } catch (error) {
        box.innerHTML = `<p class="text-red-600 text-sm">Erro: ${escapeHtml(error.message)}</p>`;
    }
}

$('reloadLeadsBtn').addEventListener('click', () => loadLeads(leadsPage));
$('leadsPager').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-page]');
    if (btn && !btn.disabled) loadLeads(Number(btn.dataset.page));
});
$('leadsSearch').addEventListener('input', () => {
    clearTimeout(leadsSearchTimer);
    leadsSearchTimer = setTimeout(() => loadLeads(1), 350);
});

// Exporta todos os clientes em CSV (abre no Excel com acentos corretos)
$('exportLeadsBtn').addEventListener('click', async () => {
    try {
        // Busca todas as páginas (antes o arquivo parava em 1.000 clientes)
        const data = [];
        for (let page = 1; ; page += 1) {
            const res = await api(`/api/customers?limit=1000&page=${page}`);
            data.push(...res.data);
            if (page >= res.pages) break;
        }
        // Escapa aspas e impede que o Excel execute células como fórmula
        const cell = (v) => {
            let t = String(v ?? '');
            if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`;
            return `"${t.replace(/"/g, '""')}"`;
        };
        const header = ['ID', 'Código', 'Nome', 'E-mail', 'Telefone', 'Cadastro', 'Hora', 'Admin', 'Status'];
        const rows = data.map((c) => [c.id, c.formattedLeadId, c.name, c.email, formatPhone(c.phone), c.registrationDate, c.registrationTime, c.isAdmin ? 'Sim' : 'Não', c.status]);
        const csv = [header, ...rows].map((r) => r.map(cell).join(',')).join('\n');
        const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = `clientes_${new Date().toISOString().split('T')[0]}.csv`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);
        notify(`${data.length} cliente(s) exportado(s)`, 'success');
    } catch (error) {
        notify(`Erro ao exportar: ${error.message}`, 'error');
    }
});

// ---------- Restaurar sessão ----------
(function init() {
    // Sessões antigas guardadas no localStorage (sobreviviam a fechar o navegador) são descartadas
    localStorage.removeItem('adminToken');
    localStorage.removeItem('currentUser');
    const savedToken = SESSION.getItem('adminToken');
    const savedUser = SESSION.getItem('currentUser');
    if (!savedToken || !savedUser) return;
    try {
        currentUser = JSON.parse(savedUser);
        authToken = savedToken;
        showDashboard();
    } catch {
        logout();
    }
})();
