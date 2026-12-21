import assert from 'node:assert/strict';
import test from 'node:test';
import { createEmailProvider, emailProviderConfigured, emailTemplate, securityEmailTemplate } from '../src/email.js';

test('mock provider renders branded verification email without external calls', async () => {
  const result = await createEmailProvider({ EMAIL_PROVIDER: 'mock' }).send({
    to: 'student@example.com', kind: 'verify_email', actionUrl: 'https://beta.test/#/verify?token=opaque'
  });
  assert.equal(result.ok, true);
  assert.equal(result.mock, true);
  assert.match(result.message.subject, /SOY INTERNATIONAL/);
  assert.match(result.message.html, /Verify email/);
  assert.match(result.message.text, /opaque/);
  assert.match(result.message.text, /support@soyint\.org/);
});

test('provider requires secret and verified sender outside isolated mock mode', () => {
  assert.equal(emailProviderConfigured({ EMAIL_PROVIDER: 'resend', RESEND_API_KEY: 'x', EMAIL_FROM: 'SOY INTERNATIONAL <noreply@example.com>' }), true);
  assert.equal(emailProviderConfigured({ EMAIL_PROVIDER: 'resend', EMAIL_PROVIDER_SECRET: 'x' }), false);
  assert.equal(emailProviderConfigured({ EMAIL_PROVIDER: 'mock' }), false);
  assert.equal(emailProviderConfigured({ EMAIL_PROVIDER: 'mock' }, { allowMock: true }), true);
});

test('compatible provider receives a safe branded payload', async () => {
  const calls = [];
  const fetchImpl = async (url, options) => { calls.push({ url, options }); return new Response('', { status: 202 }); };
  const result = await createEmailProvider({ EMAIL_PROVIDER: 'compatible', EMAIL_PROVIDER_URL: 'https://mail.test/send', RESEND_API_KEY: 'secret', EMAIL_FROM: 'SOY INTERNATIONAL <noreply@example.com>' }, fetchImpl).send({ to: 'student@example.com', kind: 'reset_password', actionUrl: 'https://beta.test/#/reset-password?token=t' });
  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  const body = JSON.parse(calls[0].options.body);
  assert.equal(body.from, 'SOY INTERNATIONAL <noreply@example.com>');
  assert.deepEqual(body.to, ['student@example.com']);
  assert.match(body.html, /Reset password/);
  assert.equal(body.token, undefined);
  assert.equal(JSON.stringify(body).includes('secret'), false);
});

test('security notification template is available for future account events', () => {
  const template = securityEmailTemplate({ email: 'student@example.com', event: 'new login' });
  assert.match(template.subject, /security notification/);
  assert.match(template.text, /new login/);
  assert.match(emailTemplate('verify_email', { actionUrl: 'https://beta.test' }).subject, /Verify/);
});

test('email templates escape account-controlled HTML in display names and events', () => {
  const injected = '<img src=x onerror=alert(1)>&"\'';
  const transactional = emailTemplate('verify_email', { displayName: injected, actionUrl: 'https://beta.test/verify' });
  const notification = securityEmailTemplate({ email: 'student@example.com', displayName: injected, event: injected });
  for (const template of [transactional, notification]) {
    assert.doesNotMatch(template.html, /<img|<\/script/i);
    assert.match(template.html, /&lt;img/);
    assert.match(template.html, /&amp;/);
    assert.match(template.html, /&quot;/);
    assert.match(template.html, /&#39;/);
  }
});

test('email-change confirmation and security notices use escaped transactional templates', async () => {
  const verification=emailTemplate('email_change',{displayName:'<Student>',actionUrl:'https://beta.test/#/email-change?token=opaque'});
  assert.match(verification.subject,/Confirm your new SOY INTERNATIONAL email/);
  assert.match(verification.html,/Confirm new email/);
  assert.match(verification.html,/&lt;Student&gt;/);
  const result=await createEmailProvider({EMAIL_PROVIDER:'mock'}).send({to:'old@example.test',kind:'security_notification',event:'account email changed'});
  assert.match(result.message.subject,/security notification/);
  assert.match(result.message.text,/account email changed/);
});
