// Provider-neutral transactional email adapter. Secrets stay in Worker bindings.
const BRAND = 'SOY INTERNATIONAL';
const SUPPORT_EMAIL = 'support@soyint.org';
const escapeHtml = value => String(value).replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[character]));

export function emailTemplate(kind, { email, actionUrl, displayName = 'SOY INTERNATIONAL Student' } = {}) {
  const isVerify = kind === 'verify_email';
  const isEmailChange = kind === 'email_change';
  const title = isVerify ? 'Verify your SOY INTERNATIONAL account' : isEmailChange ? 'Confirm your new SOY INTERNATIONAL email' : 'Reset your SOY INTERNATIONAL password';
  const safeDisplayName = escapeHtml(displayName);
  const intro = isVerify
    ? `Hello ${displayName}, confirm your email to keep your private learning progress safe.`
    : isEmailChange ? `Hello ${displayName}, confirm this address to change the email on your account.`
      : `Hello ${displayName}, use the link below to choose a new SOY INTERNATIONAL password.`;
  const htmlIntro = isVerify
    ? `Hello ${safeDisplayName}, confirm your email to keep your private learning progress safe.`
    : isEmailChange ? `Hello ${safeDisplayName}, confirm this address to change the email on your account.`
      : `Hello ${safeDisplayName}, use the link below to choose a new SOY INTERNATIONAL password.`;
  const fallback = actionUrl || `(link unavailable — contact ${SUPPORT_EMAIL})`;
  const text = `${BRAND}\n\n${intro}\n\n${fallback}\n\nThis link expires in one hour. If you did not request this, you can ignore this message.\n\nSupport: ${SUPPORT_EMAIL}`;
  const safeUrl = String(fallback).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const html = `<!doctype html><html><body style="font-family:Arial,sans-serif;color:#17233b;line-height:1.6"><div style="max-width:560px;margin:24px auto;padding:28px;border:1px solid #d9e2f2;border-radius:16px"><p style="color:#1463d6;font-weight:700;letter-spacing:.08em">${BRAND}</p><h1 style="font-size:24px">${title}</h1><p>${htmlIntro}</p><p><a href="${safeUrl}" style="display:inline-block;background:#1463d6;color:#fff;padding:12px 18px;border-radius:9px;text-decoration:none">${isVerify ? 'Verify email' : isEmailChange ? 'Confirm new email' : 'Reset password'}</a></p><p style="font-size:13px;color:#5f6d83">This link expires in one hour. If you did not request this, you can ignore this message.</p><p>Support: ${SUPPORT_EMAIL}</p></div></body></html>`;
  return { subject: `${BRAND} — ${title}`, text, html };
}

export function securityEmailTemplate({ email, displayName = 'SOY INTERNATIONAL Student', event = 'security update' } = {}) {
  const safeDisplayName = escapeHtml(displayName);
  const safeEvent = escapeHtml(event);
  const text = `${BRAND}\n\nHello ${displayName}, your account had a ${event}. If this was not you, reset your password and contact ${SUPPORT_EMAIL}.`;
  const html = `<p style="font-family:Arial,sans-serif;color:#17233b">Hello ${safeDisplayName},</p><p>Your SOY INTERNATIONAL account had a <strong>${safeEvent}</strong>.</p><p>If this was not you, reset your password and contact ${SUPPORT_EMAIL}.</p>`;
  return { subject: `${BRAND} security notification`, text, html, to: email };
}

export function createEmailProvider(env, fetchImpl = fetch) {
  const mode = String(env.EMAIL_PROVIDER || 'resend').toLowerCase();
  const endpoint = env.EMAIL_PROVIDER_URL || (mode === 'resend' ? 'https://api.resend.com/emails' : '');
  // RESEND_API_KEY is the staging secret name. Keep the older generic alias
  // for compatibility, but never serialize either secret into a response.
  const secret = env.RESEND_API_KEY || env.EMAIL_PROVIDER_SECRET;
  const from = env.EMAIL_FROM;
  return {
    async send({ to, kind, actionUrl, displayName, event }) {
      const template = kind === 'security_notification'
        ? securityEmailTemplate({ email: to, displayName, event })
        : emailTemplate(kind, { email: to, actionUrl, displayName });
      if (mode === 'mock') return { ok: true, mock: true, message: { to, kind, ...template } };
      if (!endpoint || !secret || !from) return { ok: false, reason: 'email_provider_not_configured' };
      const response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${secret}` },
        body: JSON.stringify({ from, to: [to], subject: template.subject, html: template.html, text: template.text })
      });
      return { ok: response.ok, status: response.status };
    }
  };
}

export function emailProviderConfigured(env, { allowMock = false } = {}) {
  const mode = String(env.EMAIL_PROVIDER || 'resend').toLowerCase();
  if (mode === 'mock') return allowMock;
  return Boolean((env.EMAIL_PROVIDER_URL || mode === 'resend') && (env.RESEND_API_KEY || env.EMAIL_PROVIDER_SECRET) && env.EMAIL_FROM);
}
