/**
 * Cloudflare Pages Function: /api/send-email
 * Envía notificaciones por correo electrónico del ERP Taller El Mingo
 * usando Google Apps Script (gratis vía Gmail), Resend o Brevo.
 */

import {
  getCorsHeaders,
  checkApiAuth,
  isAllowedWebhookUrl
} from '../_lib/security.js';

export async function onRequestOptions({ request, env = {} }) {
  return new Response(null, {
    status: 204,
    headers: getCorsHeaders(request, env, 'POST, OPTIONS')
  });
}

export async function onRequestPost(context) {
  const { request, env = {} } = context;
  const corsHeaders = getCorsHeaders(request, env, 'POST, OPTIONS', {
    'Content-Type': 'application/json'
  });

  try {
    const authCheck = await checkApiAuth(request, env);
    if (!authCheck.allowed) {
      return new Response(JSON.stringify({ ok: false, error: authCheck.error, authStatus: authCheck.authStatus }), {
        status: authCheck.status,
        headers: corsHeaders
      });
    }

    const body = await request.json();

    const to = (body.to || env.NOTIFICATION_EMAIL || 'elmingomecanico@gmail.com').trim();
    const allowlistRaw = String(env.ALLOWED_EMAIL_RECIPIENTS || env.NOTIFICATION_EMAIL || '').trim();
    if (allowlistRaw) {
      const allowedList = allowlistRaw
        .split(',')
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean);
      if (allowedList.length > 0 && !allowedList.includes(to.toLowerCase())) {
        return new Response(
          JSON.stringify({ ok: false, message: 'Destinatario no autorizado por configuración del servidor.' }),
          { status: 403, headers: corsHeaders }
        );
      }
    }

    const subject = (body.subject || 'Notificación ERP Taller El Mingo').trim();
    const html = body.html || `<p>${body.text || 'Movimiento registrado en el sistema ERP.'}</p>`;
    const text = body.text || subject;
    const fromName = (body.fromName || 'ERP Taller El Mingo').trim();

    const provider = body.provider || '';
    // Priorizar secretos del servidor (env) sobre cualquier valor enviado por el cliente
    const webhookUrl = (env.APPS_SCRIPT_EMAIL_URL || body.webhookUrl || '').trim();
    if (webhookUrl && !isAllowedWebhookUrl(webhookUrl)) {
      return new Response(
        JSON.stringify({ ok: false, message: 'URL de webhook no permitida. Solo se aceptan direcciones de https://script.google.com/.' }),
        { status: 400, headers: corsHeaders }
      );
    }

    const resendKey = (
      env.RESEND_API_KEY ||
      (provider === 'resend' ? body.apiKey : '') ||
      (body.apiKey && body.apiKey.startsWith('re_') ? body.apiKey : '') ||
      ''
    ).trim();
    const brevoKey = (
      env.BREVO_API_KEY ||
      (provider === 'brevo' ? body.apiKey : '') ||
      (body.apiKey && body.apiKey.startsWith('xkeysib-') ? body.apiKey : '') ||
      ''
    ).trim();

    // 1. Google Apps Script Webhook (100% gratis directo desde la cuenta Gmail)
    if ((provider === 'apps_script' || (!resendKey && !brevoKey)) && webhookUrl) {
      const res = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ to, subject, html, text, fromName }),
        redirect: 'follow'
      });

      const resText = await res.text();
      if (!res.ok) {
        return new Response(
          JSON.stringify({ ok: false, provider: 'apps_script', message: `Apps Script respondió HTTP ${res.status}: ${resText.slice(0, 200)}` }),
          { status: 200, headers: corsHeaders }
        );
      }

      return new Response(
        JSON.stringify({ ok: true, provider: 'apps_script', message: `Correo enviado a ${to} vía Google Apps Script.` }),
        { status: 200, headers: corsHeaders }
      );
    }

    // 2. Resend API (3,000 correos/mes gratis)
    if (resendKey) {
      const fromEmail = env.RESEND_FROM_EMAIL || 'onboarding@resend.dev';
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${resendKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          from: `${fromName} <${fromEmail}>`,
          to: [to],
          subject,
          html,
          text
        })
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return new Response(
          JSON.stringify({ ok: false, provider: 'resend', message: data?.message || `Error Resend HTTP ${res.status}` }),
          { status: 200, headers: corsHeaders }
        );
      }

      return new Response(
        JSON.stringify({ ok: true, provider: 'resend', id: data.id, message: `Correo enviado a ${to} vía Resend.` }),
        { status: 200, headers: corsHeaders }
      );
    }

    // 3. Brevo API (300 correos/día gratis)
    if (brevoKey) {
      const senderEmail = env.BREVO_SENDER_EMAIL || to;
      const res = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'api-key': brevoKey,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          sender: { name: fromName, email: senderEmail },
          to: [{ email: to }],
          subject,
          htmlContent: html,
          textContent: text
        })
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return new Response(
          JSON.stringify({ ok: false, provider: 'brevo', message: data?.message || `Error Brevo HTTP ${res.status}` }),
          { status: 200, headers: corsHeaders }
        );
      }

      return new Response(
        JSON.stringify({ ok: true, provider: 'brevo', id: data.messageId, message: `Correo enviado a ${to} vía Brevo.` }),
        { status: 200, headers: corsHeaders }
      );
    }

    // Sin proveedor configurado todavía
    return new Response(
      JSON.stringify({
        ok: false,
        pendingConfig: true,
        message: 'No hay un proveedor de correo configurado todavía. Configure Google Apps Script (Gmail), Resend o Brevo en Configuración del Sistema → Notificaciones Email.'
      }),
      { status: 200, headers: corsHeaders }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ ok: false, message: err?.message || 'Error interno al enviar correo.' }),
      { status: 200, headers: corsHeaders }
    );
  }
}
