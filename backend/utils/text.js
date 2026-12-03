// Limpeza de texto digitado por clientes (nomes e mensagens).
//
// Remove caracteres invisíveis e de controle que servem para DISFARÇAR texto no
// painel: inversão de direção (U+202E faz "moc.etis" aparecer como "site.com"),
// espaços de largura zero, marcas de formatação... Mantém quebra de linha e tab.
const INVISIBLE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f­؜᠎​-‏‪-‮⁠-⁤⁦-⁩﻿]/g;

const stripInvisible = (value) => String(value ?? '').replace(INVISIBLE, '');

module.exports = { stripInvisible };
