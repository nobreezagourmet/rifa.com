// Detector de invasão: "portas com alarme" na frente da API.
//  1) Iscas e varredura: caminhos que só robôs/atacantes procuram (.env, .git,
//     WordPress, phpMyAdmin...) e rotas de admin FALSAS (ex.: /api/admin/login).
//     Respondem como uma rota inexistente qualquer, mas disparam o alarme.
//  2) Inspeção de cada requisição da API: injeção no banco (operadores $),
//     poluição de protótipo, XSS, SQL, path traversal, execução de comandos e
//     campos de privilégio (isAdmin...) mandados de propósito. Tudo isso é
//     BLOQUEADO (400) e vira alarme no painel → Segurança.
// Senhas, códigos e tokens nunca são inspecionados nem gravados no alarme.
const { raiseAlert } = require('../utils/securityAlert');

const BLOCKED = 'Requisição bloqueada pelo sistema de segurança.';

const safeDecode = (value) => {
    try {
        return decodeURIComponent(value);
    } catch {
        return value;
    }
};

// ---------- 1) Iscas e varredura ----------
// Rotas de admin que NÃO existem, mas que um invasor explorando a API tentaria
const BAIT_PATH = /^\/api\/(?:admin\/(?:login|users?|config|export|backup|debug|shell|exec|sql|db)(?:\/|$)|users?(?:\/|$)|v\d\/(?:admin|users?|auth)|auth\/admin(?:\/|$))/i;

// Arquivos e painéis que robôs de ataque procuram em qualquer site
const SCANNER_PATH = /(?:^|\/)\.(?:env|git|svn|hg|aws|ssh|htaccess|htpasswd|ds_store|idea|vscode|npmrc|docker)(?:[/.]|$)|wp-(?:admin|login|content|includes|config)|xmlrpc\.php|phpmyadmin|\/pma\/|\.(?:php\d?|asp|aspx|jsp|cgi|env|sql|bak|old|swp|ini|log|ya?ml|config)$|\/cgi-bin\/|\/actuator(?:\/|$)|\/server-status|\/manager\/html|\/solr\/|\/boaform|\/hnap1|\/vendor\/phpunit|\/(?:config|credentials|secrets?|settings)\.(?:json|js|ts)$|\/backups?(?:\/|$)|\/node_modules\/|\/package(?:-lock)?\.json$|\/server\.js$|\/id_rsa|\/etc\/passwd|\/(?:graphql|swagger|api-docs|telescope|_profiler|adminer|administrator)(?:\/|$)|\/admin\.php$/i;

// "../" no endereço (cru ou codificado): tentativa de sair da pasta e ler arquivos do servidor
const TRAVERSAL_PATH = /\.\.(?:\/|\\|%2f|%5c)|%2e%2e|%252e/i;

const trap = (req, res, next) => {
    const path = safeDecode(req.path);
    if (TRAVERSAL_PATH.test(req.path) || TRAVERSAL_PATH.test(path)) {
        raiseAlert('path_traversal', { req, detail: `${req.method} ${path}`.slice(0, 200) });
        return res.status(400).json({ success: false, message: BLOCKED });
    }
    if (BAIT_PATH.test(path)) {
        raiseAlert('isca', { req, detail: `${req.method} ${path}`.slice(0, 200) });
        return res.status(404).json({ success: false, message: 'Rota da API não encontrada' });
    }
    if (SCANNER_PATH.test(path)) {
        raiseAlert('varredura', { req, detail: `${req.method} ${path}`.slice(0, 200) });
        return res.status(404).json({ success: false, message: 'Não encontrado' });
    }
    return next();
};

// ---------- Site desconhecido chamando a API ----------
// O CORS já impede o navegador de ler a resposta; aqui só fica registrado
// (um clone do site para golpe costuma chamar a API verdadeira).
const watchOrigin = (isAllowed) => (req, res, next) => {
    const { origin } = req.headers;
    if (origin && req.path.startsWith('/api/') && !isAllowed(origin)) {
        raiseAlert('origem_desconhecida', { req, detail: `Origin: ${String(origin).slice(0, 200)}` });
    }
    next();
};

// ---------- 2) Inspeção das requisições ----------
// Campos com segredo: nem inspecionados nem gravados
const SECRET_FIELD = /pass|senha|token|captcha|secret|code$/i;

// Quantificadores sempre limitados ({0,N}): nenhuma regra fica lenta com texto grande
const RULES = [
    {
        type: 'injecao_comando',
        rx: /\$\{\s{0,5}(?:jndi|env|sys|java|lower|upper|date|ctx)\s{0,5}:|\{\{\s{0,5}\d{1,5}\s{0,5}[*+]\s{0,5}\d{1,5}\s{0,5}\}\}|\$\{\s{0,5}\d{1,5}\s{0,5}[*+]\s{0,5}\d{1,5}\s{0,5}\}|<%=?\s{0,5}\d{1,5}\s{0,5}[*+]|\|\s{0,5}(?:nc|bash|sh|powershell|cmd(?:\.exe)?)\b|;\s{0,5}(?:cat|wget|curl|bash|nc|powershell)\s{1,5}[/\-\w]|\$\(\s{0,5}(?:id|whoami|cat|curl|wget|uname)\b|`\s{0,5}(?:id|whoami|uname)\s{0,5}`/i,
    },
    {
        type: 'xss',
        rx: /<\s{0,5}\/?\s{0,5}script\b|javascript\s{0,5}:|vbscript\s{0,5}:|<\s{0,5}(?:svg|img|iframe|object|embed|math|body|meta|base|details|marquee|isindex|frameset|template|xss)\b|<[a-z][^>]{0,100}\son[a-z]{2,30}\s{0,5}=|\bsrcdoc\s{0,5}=|data\s{0,5}:\s{0,5}text\/html/i,
    },
    {
        type: 'path_traversal',
        rx: /\.\.(?:\/|\\|%2f|%5c)|%2e%2e|%252e|\/etc\/(?:passwd|shadow)\b|c:\\windows|\bwin\.ini\b|\/proc\/self\//i,
    },
    {
        type: 'sql_injection',
        rx: /\bunion\b[\s\S]{0,30}\bselect\b|['"]\s{0,5}or\s{1,5}['"]?\d{1,5}['"]?\s{0,5}=\s{0,5}['"]?\d{1,5}|['"]\s{0,5}or\s{1,5}['"][^'"]{0,20}['"]\s{0,5}=\s{0,5}['"]|;\s{0,5}(?:drop|truncate|alter)\s{1,5}table\b|;\s{0,5}delete\s{1,5}from\b|\bsleep\s{0,5}\(\s{0,5}\d{1,3}\s{0,5}\)|\bbenchmark\s{0,5}\(|\bwaitfor\s{1,5}delay\b|\bpg_sleep\s{0,5}\(|\binformation_schema\b|\bxp_cmdshell\b/i,
    },
];

// Chave com operador do MongoDB ("$gt", "email[$ne]") ou que mexe no protótipo
const OPERATOR_KEY = /^\$|\[\s{0,3}\$/;
const PROTO_KEY = /^(?:__proto__|constructor|prototype)$|\[\s{0,3}(?:__proto__|constructor|prototype)\s{0,3}\]/;

// Campos de privilégio: nenhuma tela do site manda. Quem manda está tentando virar admin.
const PRIVILEGED_FIELDS = ['isAdmin', 'admin', 'role', 'roles', 'permissions', 'totpEnabled', 'totpSecret', 'status',
    'passwordChangedAt', 'tokensValidAfter', 'resetCodeHash', 'sequentialId', 'leadId', '_id', 'totalSpent'];
const PROTECTED_ROUTE = /^\/api\/(?:auth\/(?:register|login|me)(?:\/|$)|support(?:\/|$)|payment\/create-order$)/;

const MAX_DEPTH = 8;
const MAX_NODES = 1000;
const MAX_TEXT = 5000;
// Total de caracteres conferidos por requisição (o detector nunca vira gargalo)
const MAX_TOTAL_TEXT = 60000;

const excerpt = (value) => String(value).replace(/\s+/g, ' ').slice(0, 160);

// Percorre objeto/lista: confere os nomes dos campos e os textos
const scan = (value, where) => {
    let nodes = 0;
    let budget = MAX_TOTAL_TEXT;
    const visit = (node, path, depth) => {
        nodes += 1;
        if (nodes > MAX_NODES || depth > MAX_DEPTH) return null;
        if (typeof node === 'string') {
            if (SECRET_FIELD.test(path.split('.').pop() || '') || budget <= 0) return null;
            const text = node.slice(0, Math.min(MAX_TEXT, budget));
            budget -= text.length;
            for (const rule of RULES) {
                if (rule.rx.test(text)) return { type: rule.type, detail: `${where} "${path}": ${excerpt(text)}` };
            }
            return null;
        }
        if (!node || typeof node !== 'object') return null;
        for (const key of Object.keys(node)) {
            if (OPERATOR_KEY.test(key)) return { type: 'injecao_nosql', detail: `${where}: campo "${excerpt(key)}" com operador do banco` };
            if (PROTO_KEY.test(key)) return { type: 'poluicao_prototipo', detail: `${where}: campo "${excerpt(key)}"` };
            const found = visit(node[key], path ? `${path}.${key}` : key, depth + 1);
            if (found) return found;
        }
        return null;
    };
    return visit(value, '', 0);
};

const findAttack = (req) => {
    // Endereço (caminho + query) decodificado: "..%2f", "%3Cscript%3E"...
    const url = req.originalUrl.slice(0, 2000);
    const decodedUrl = safeDecode(url);
    for (const rule of RULES) {
        if (rule.rx.test(url) || rule.rx.test(decodedUrl)) {
            return { type: rule.type, detail: `endereço: ${excerpt(decodedUrl)}` };
        }
    }

    const inQuery = scan(req.query, 'parâmetro da URL');
    if (inQuery) return inQuery;

    const { body } = req;
    if (body && typeof body === 'object') {
        if (PROTECTED_ROUTE.test(req.originalUrl.split('?')[0]) && !Array.isArray(body)) {
            const sent = PRIVILEGED_FIELDS.filter((f) => Object.prototype.hasOwnProperty.call(body, f));
            if (sent.length) return { type: 'campo_proibido', detail: `campo(s) ${sent.join(', ')} enviado(s) para ${req.originalUrl.split('?')[0]}` };
        }
        const inBody = scan(body, 'campo');
        if (inBody) return inBody;
    }
    return null;
};

// Montado em /api (o webhook do gateway fica de fora: tem assinatura própria)
const inspectRequest = (req, res, next) => {
    if (req.path.startsWith('/payment/webhook')) return next();
    const attack = findAttack(req);
    if (!attack) return next();
    raiseAlert(attack.type, { req, detail: attack.detail });
    return res.status(400).json({ success: false, message: BLOCKED });
};

module.exports = { trap, watchOrigin, inspectRequest, findAttack, BAIT_PATH, SCANNER_PATH };
