/**
 * Utilidades de seguridad compartidas para Cloudflare Pages Functions.
 * Fase 1 — Paso A: CORS restringido, validación anti-SSRF, validación de rutas R2
 * y verificación opcional/obligatoria de Firebase Auth ID Token.
 */

const DEFAULT_ALLOWED_ORIGINS = [
  'https://mingo-wnm.pages.dev',
  'http://localhost:5173',
  'http://localhost:4173',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:4173'
];

const DEFAULT_FIREBASE_WEB_API_KEY = 'AIzaSyB-QKUNxepmFPSboLhVBxJWkqNuvdWjJG8';

export function resolveAllowedOrigin(request, env = {}) {
  const origin = request?.headers?.get?.('Origin') || '';
  if (!origin) return DEFAULT_ALLOWED_ORIGINS[0];

  const extraOrigin = String(env.ALLOWED_ORIGIN || '').trim().replace(/\/+$/, '');
  if (extraOrigin && origin === extraOrigin) return origin;
  if (DEFAULT_ALLOWED_ORIGINS.includes(origin)) return origin;

  // Permitir previews oficiales de Cloudflare Pages de este proyecto
  if (/^https:\/\/[a-z0-9-]+\.mingo-wnm\.pages\.dev$/i.test(origin)) {
    return origin;
  }

  return DEFAULT_ALLOWED_ORIGINS[0];
}

export function getCorsHeaders(request, env = {}, methods = 'GET, POST, OPTIONS', extraHeaders = {}) {
  return {
    'Access-Control-Allow-Origin': resolveAllowedOrigin(request, env),
    'Access-Control-Allow-Methods': methods,
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, Cache-Control',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
    ...extraHeaders
  };
}

/**
 * Verifica un ID Token de Firebase Auth contra Identity Toolkit REST API.
 */
export async function verifyFirebaseIdToken(request, env = {}) {
  const authHeader = request?.headers?.get?.('Authorization') || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return { present: false, valid: false, reason: 'missing_token' };
  }

  const idToken = match[1].trim();
  if (!idToken) {
    return { present: false, valid: false, reason: 'empty_token' };
  }

  const apiKey = env.FIREBASE_WEB_API_KEY || DEFAULT_FIREBASE_WEB_API_KEY;
  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken })
      }
    );

    if (!res.ok) {
      return { present: true, valid: false, reason: 'invalid_token' };
    }

    const data = await res.json().catch(() => ({}));
    const fbUser = data?.users?.[0];
    if (!fbUser || !fbUser.localId) {
      return { present: true, valid: false, reason: 'user_not_found' };
    }

    return {
      present: true,
      valid: true,
      uid: fbUser.localId,
      email: fbUser.email || ''
    };
  } catch (err) {
    return { present: true, valid: false, reason: err?.message || 'verify_error' };
  }
}

/**
 * Evalúa la autenticación en Paso A (transición sin corte) y Paso B (estricto).
 * - Si el cliente envía Authorization: Bearer <token>, SIEMPRE se valida.
 * - Si no envía token y env.ENFORCE_API_AUTH === 'true', responde 401.
 * - Si no envía token y ENFORCE_API_AUTH !== 'true', permite paso en modo transición.
 */
export async function checkApiAuth(request, env = {}) {
  const enforced = String(env.ENFORCE_API_AUTH ?? 'true').toLowerCase() !== 'false';
  const verification = await verifyFirebaseIdToken(request, env);

  if (verification.present && !verification.valid) {
    return {
      allowed: false,
      status: 401,
      error: 'Token de sesión inválido o expirado. Vuelve a iniciar sesión en el ERP.',
      authStatus: 'invalid_token'
    };
  }

  if (verification.valid) {
    return {
      allowed: true,
      uid: verification.uid,
      email: verification.email,
      authStatus: 'authenticated'
    };
  }

  if (enforced) {
    return {
      allowed: false,
      status: 401,
      error: 'Acceso no autorizado. Inicia sesión en el ERP para realizar esta operación.',
      authStatus: 'missing_required_token'
    };
  }

  return {
    allowed: true,
    uid: null,
    email: null,
    authStatus: 'transition-mode'
  };
}

/**
 * Restringe escrituras R2 únicamente a rutas seguras dentro de productos/.
 */
export function isValidR2Key(key = '') {
  const clean = String(key || '').trim();
  if (!clean || clean.includes('..')) return false;
  return /^productos\/[a-zA-Z0-9._-]+$/.test(clean);
}

/**
 * Protección anti-SSRF para proxies de lectura de paquetes R2.
 */
export function isAllowedR2Url(url = '', publicDomain = '') {
  const rawUrl = String(url || '').trim();
  const domain = String(publicDomain || '').trim().replace(/\/+$/, '');
  if (!rawUrl || !domain || rawUrl.includes('..')) return false;
  return rawUrl.startsWith(`${domain}/`);
}

/**
 * Solo permite webhooks oficiales de Google Apps Script.
 */
export function isAllowedWebhookUrl(url = '') {
  const clean = String(url || '').trim();
  if (!clean) return true;
  return clean.startsWith('https://script.google.com/');
}
