const nodemailer = require("nodemailer");

function createTransporter() {
  if (!process.env.SMTP_HOST) return null;
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === "true",
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  });
}

const APP_URL = () => process.env.APP_URL || "http://localhost:3000";
const FROM = () => process.env.SMTP_FROM || process.env.SMTP_USER || "noreply@amigosecreto.app";

function wrap(title, content) {
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
  body{margin:0;padding:0;background:#f5f0eb;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif}
  .wrap{max-width:600px;margin:40px auto;padding:0 16px}
  .header{background:#B91C1C;border-radius:12px 12px 0 0;padding:32px 40px;text-align:center}
  .header h1{margin:0;color:#fff;font-size:1.5rem;font-weight:700}
  .header .sub{color:rgba(255,255,255,0.75);font-size:0.9rem;margin-top:4px}
  .body{background:#fff;border-radius:0 0 12px 12px;padding:40px;border:1px solid #e8e0d8;border-top:none}
  .btn{display:inline-block;background:#B91C1C;color:#fff;text-decoration:none;padding:14px 32px;border-radius:8px;font-weight:700;font-size:1rem;margin:24px 0}
  .footer{text-align:center;color:#9e9087;font-size:0.78rem;margin-top:24px}
  .reveal-box{background:#fdf6f0;border:2px solid #B91C1C;border-radius:12px;padding:24px 32px;margin:24px 0;text-align:center}
  .reveal-name{font-size:1.6rem;font-weight:700;color:#B91C1C;margin:8px 0}
  .hint-box{background:#fefce8;border-left:3px solid #F59E0B;padding:12px 16px;border-radius:0 8px 8px 0;margin-top:16px;text-align:left}
  .hint-label{font-size:0.75rem;text-transform:uppercase;letter-spacing:.05em;color:#92400E;font-weight:600}
  .hint-text{color:#1c1917;margin-top:4px}
</style>
</head>
<body>
<div class="wrap">
  <div class="header">
    <div style="font-size:2rem;margin-bottom:8px">🎁</div>
    <h1>${title}</h1>
  </div>
  <div class="body">${content}</div>
  <div class="footer">Amigo Secreto &bull; Não responda este email.</div>
</div>
</body></html>`;
}

async function sendReveal(group, giverEmail, receiverName, receiverHint) {
  const t = createTransporter();
  if (!t) {
    console.warn(`[email] SMTP não configurado. Revela: ${giverEmail} → ${receiverName}`);
    return false;
  }
  const hintHtml = receiverHint
    ? `<div class="hint-box"><div class="hint-label">💡 Dica de presente</div><div class="hint-text">${esc(receiverHint)}</div></div>`
    : `<p style="color:#78716c;font-size:0.9rem">Nenhuma dica cadastrada — surpresa total! 🎉</p>`;

  const html = wrap(`Sorteio do ${esc(group.name)}`, `
    <p>O sorteio foi realizado! 🎊 Veja quem você vai presentear:</p>
    <div class="reveal-box">
      <div style="color:#78716c;font-size:0.85rem">Você compra para</div>
      <div class="reveal-name">${esc(receiverName)}</div>
      ${hintHtml}
    </div>
    ${group.min_value > 0 || group.max_value > 0 ? `<p>💰 Valor combinado: <strong>${formatBudget(group.min_value, group.max_value)}</strong></p>` : ""}
    <a class="btn" href="${APP_URL()}/group.html?id=${group.id}">Ver grupo no app</a>
    <p style="color:#78716c;font-size:0.85rem">Guarde segredo até a troca de presentes! 🤫</p>
  `);

  await t.sendMail({
    from: FROM(),
    to: giverEmail,
    subject: `🎁 Sorteio do ${group.name} — veja seu amigo secreto`,
    html,
    text: `Sorteio do "${group.name}" realizado!\nVocê compra para: ${receiverName}\n${receiverHint ? `Dica: ${receiverHint}\n` : ""}Acesse: ${APP_URL()}/group.html?id=${group.id}`,
  });
  return true;
}

async function sendInvite(toEmail, groupName, ownerName, inviteCode) {
  const t = createTransporter();
  if (!t) {
    console.warn(`[email] SMTP não configurado. Convite: ${toEmail} para "${groupName}" (${inviteCode})`);
    return false;
  }
  const joinUrl = `${APP_URL()}/group.html?code=${inviteCode}`;
  const html = wrap(`Você foi convidado!`, `
    <p><strong>${esc(ownerName)}</strong> te convidou para o amigo secreto <strong>${esc(groupName)}</strong>.</p>
    <p>Clique no botão abaixo para participar:</p>
    <a class="btn" href="${joinUrl}">Entrar no grupo</a>
    <p style="color:#78716c;font-size:0.85rem">Ou use o código <strong>${esc(inviteCode)}</strong> no app.</p>
  `);
  await t.sendMail({
    from: FROM(),
    to: toEmail,
    subject: `🎁 ${esc(ownerName)} te convidou para o amigo secreto "${groupName}"`,
    html,
    text: `${ownerName} te convidou para o amigo secreto "${groupName}".\nAcesse: ${joinUrl}\nOu use o código: ${inviteCode}`,
  });
  return true;
}

async function sendPasswordReset(toEmail, token) {
  const t = createTransporter();
  const url = `${APP_URL()}/reset-password.html?token=${token}`;
  if (!t) {
    console.warn(`[email] SMTP não configurado. Reset: ${url}`);
    return false;
  }
  const html = wrap("Redefinição de senha", `
    <p>Você solicitou a redefinição de senha do <strong>Amigo Secreto</strong>.</p>
    <a class="btn" href="${url}">Redefinir minha senha</a>
    <p style="color:#78716c;font-size:0.85rem">Link válido por 1 hora. Se não foi você, ignore este email.</p>
  `);
  await t.sendMail({
    from: FROM(),
    to: toEmail,
    subject: "Amigo Secreto — Redefinição de senha",
    html,
    text: `Redefina sua senha:\n${url}\nVálido por 1 hora.`,
  });
  return true;
}

function esc(s) {
  return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function formatBudget(min, max) {
  const fmt = (v) => Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  if (min > 0 && max > 0) return `${fmt(min)} – ${fmt(max)}`;
  if (max > 0) return `até ${fmt(max)}`;
  if (min > 0) return `a partir de ${fmt(min)}`;
  return "";
}

module.exports = { sendReveal, sendInvite, sendPasswordReset };
