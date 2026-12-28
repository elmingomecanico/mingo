/**
 * Cloudflare Pages Function: /api/upload-r2
 * Sube archivos y paquetes de fotos al bucket R2 "elmingo".
 *
 * VARIABLES DE ENTORNO REQUERIDAS EN CLOUDFLARE PAGES:
 * - R2_ACCESS_KEY   (Secret)
 * - R2_SECRET_KEY   (Secret)
 * Opcionales:
 * - R2_ENDPOINT      (default: endpoint del bucket elmingo)
 * - R2_BUCKET        (default: elmingo)
 * - R2_PUBLIC_DOMAIN (default: https://pub-b021436fa28941d3851a35e721679ab8.r2.dev)
 * - ENFORCE_API_AUTH ("true" en Paso B para exigir Bearer token de Firebase Auth)
 */

import {
  getCorsHeaders,
  checkApiAuth,
  isValidR2Key,
  isAllowedR2Url
} from '../_lib/security.js';

const DEFAULT_R2_ENDPOINT = '8bb730e7bd975472c1fa0274bb0bcffd.r2.cloudflarestorage.com';
const DEFAULT_R2_BUCKET = 'elmingo';
const DEFAULT_R2_PUBLIC_DOMAIN = 'https://pub-b021436fa28941d3851a35e721679ab8.r2.dev';

function getR2Env(env = {}) {
  return {
    endpoint: String(env.R2_ENDPOINT || DEFAULT_R2_ENDPOINT).trim(),
    bucket: String(env.R2_BUCKET || DEFAULT_R2_BUCKET).trim(),
    publicDomain: String(env.R2_PUBLIC_DOMAIN || DEFAULT_R2_PUBLIC_DOMAIN).trim().replace(/\/+$/, ''),
    accessKey: String(env.R2_ACCESS_KEY || '').trim(),
    secretKey: String(env.R2_SECRET_KEY || '').trim()
  };
}

async function hmacSha256(key, message) {
  const enc = new TextEncoder();
  const cryptoKey = typeof key === 'string'
    ? await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
    : await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return await crypto.subtle.sign('HMAC', cryptoKey, enc.encode(message));
}

async function sha256Hex(bufferOrString) {
  const enc = new TextEncoder();
  const buf = typeof bufferOrString === 'string' ? enc.encode(bufferOrString) : bufferOrString;
  const hash = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(hash)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function uploadToR2(cfg, key, bodyBuffer, contentType = 'image/webp') {
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.substr(0, 8);
  const region = 'auto';
  const service = 's3';

  const payloadHash = await sha256Hex(bodyBuffer);
  const canonicalUri = '/' + cfg.bucket + '/' + key;
  const canonicalHeaders = 'host:' + cfg.endpoint + '\nx-amz-content-sha256:' + payloadHash + '\nx-amz-date:' + amzDate + '\n';
  const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';
  const canonicalRequest = 'PUT\n' + canonicalUri + '\n\n' + canonicalHeaders + '\n' + signedHeaders + '\n' + payloadHash;

  const credentialScope = dateStamp + '/' + region + '/' + service + '/aws4_request';
  const stringToSign = 'AWS4-HMAC-SHA256\n' + amzDate + '\n' + credentialScope + '\n' + await sha256Hex(canonicalRequest);

  const kDate = await hmacSha256('AWS4' + cfg.secretKey, dateStamp);
  const kRegion = await hmacSha256(kDate, region);
  const kService = await hmacSha256(kRegion, service);
  const kSigning = await hmacSha256(kService, 'aws4_request');
  const signatureBytes = await hmacSha256(kSigning, stringToSign);
  const signature = Array.from(new Uint8Array(signatureBytes)).map((b) => b.toString(16).padStart(2, '0')).join('');

  const authHeader = 'AWS4-HMAC-SHA256 Credential=' + cfg.accessKey + '/' + credentialScope + ', SignedHeaders=' + signedHeaders + ', Signature=' + signature;

  const res = await fetch('https://' + cfg.endpoint + canonicalUri, {
    method: 'PUT',
    headers: {
      'Host': cfg.endpoint,
      'x-amz-date': amzDate,
      'x-amz-content-sha256': payloadHash,
      'Authorization': authHeader,
      'Content-Type': contentType,
      'Cache-Control': 'public, max-age=3600, stale-while-revalidate=86400'
    },
    body: bodyBuffer
  });

  return res.ok;
}

export async function onRequestPost({ request, env = {} }) {
  const corsHeaders = getCorsHeaders(request, env, 'GET, POST, OPTIONS');

  try {
    const authCheck = await checkApiAuth(request, env);
    if (!authCheck.allowed) {
      return new Response(JSON.stringify({ error: authCheck.error, authStatus: authCheck.authStatus }), {
        status: authCheck.status,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }

    const cfg = getR2Env(env);
    if (!cfg.accessKey || !cfg.secretKey) {
      return new Response(JSON.stringify({
        error: 'Faltan variables de entorno R2_ACCESS_KEY y R2_SECRET_KEY en Cloudflare Pages.',
        missingEnv: true
      }), {
        status: 503,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }

    const contentTypeHeader = request.headers.get('content-type') || '';
    let key = '';
    let contentType = 'image/webp';
    let bodyBuffer;

    if (contentTypeHeader.includes('application/json')) {
      const json = await request.json();
      key = String(json.key || '').trim();
      contentType = json.contentType || 'application/json';

      if (json.dataBase64) {
        const base64Data = String(json.dataBase64).replace(/^data:image\/\w+;base64,/, '');
        const binaryString = atob(base64Data);
        const len = binaryString.length;
        const bytes = new Uint8Array(len);
        for (let i = 0; i < len; i++) {
          bytes[i] = binaryString.charCodeAt(i);
        }
        bodyBuffer = bytes.buffer;
      } else if (json.bundleJson) {
        const str = JSON.stringify(json.bundleJson);
        bodyBuffer = new TextEncoder().encode(str);
        contentType = 'application/json';
      } else {
        return new Response(JSON.stringify({ error: 'Faltan datos de imagen o paquete' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        });
      }
    } else {
      const formData = await request.formData();
      const file = formData.get('file');
      key = String(formData.get('key') || `productos/${Date.now()}.webp`).trim();
      if (!file) {
        return new Response(JSON.stringify({ error: 'No se envió ningún archivo' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        });
      }
      contentType = file.type || 'image/webp';
      bodyBuffer = await file.arrayBuffer();
    }

    if (!isValidR2Key(key)) {
      return new Response(JSON.stringify({ error: 'Ruta key inválida. Solo se permiten archivos bajo productos/.' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }

    // Restringir extensiones permitidas y tamaño máximo (5 MB) en bucket público
    if (!/\.(webp|jpg|jpeg|png|json)$/i.test(key)) {
      return new Response(JSON.stringify({ error: 'Tipo de archivo no permitido. Solo se aceptan imágenes (.webp, .jpg, .png) y manifiestos (.json).' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }
    if (bodyBuffer && bodyBuffer.byteLength > 5 * 1024 * 1024) {
      return new Response(JSON.stringify({ error: 'El archivo excede el tamaño máximo permitido (5 MB).' }), {
        status: 413,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }

    const success = await uploadToR2(cfg, key, bodyBuffer, contentType);
    if (!success) {
      return new Response(JSON.stringify({ error: 'Fallo al almacenar en Cloudflare R2' }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }

    return new Response(JSON.stringify({
      success: true,
      key,
      url: `${cfg.publicDomain}/${key}`,
      cachedAt: new Date().toISOString()
    }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    });
  }
}

export async function onRequestOptions({ request, env = {} }) {
  return new Response(null, {
    status: 204,
    headers: getCorsHeaders(request, env, 'GET, POST, OPTIONS')
  });
}

export async function onRequestGet({ request, env = {} }) {
  const corsHeaders = getCorsHeaders(request, env, 'GET, POST, OPTIONS');
  const cfg = getR2Env(env);

  try {
    const urlObj = new URL(request.url);
    const bundleKey = urlObj.searchParams.get('bundleKey') || urlObj.searchParams.get('key');
    const bundleUrl = urlObj.searchParams.get('bundleUrl') || urlObj.searchParams.get('url');

    if (bundleKey || bundleUrl) {
      const fullUrl = bundleKey
        ? `${cfg.publicDomain}/${bundleKey.replace(/^\/+/, '')}`
        : String(bundleUrl || '');

      if (!isAllowedR2Url(fullUrl, cfg.publicDomain)) {
        return new Response(JSON.stringify({ error: 'URL no permitida por política de seguridad.' }), {
          status: 403,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        });
      }

      const fetchUrl = fullUrl.includes('?')
        ? `${fullUrl}&_t=${Date.now()}`
        : `${fullUrl}?_t=${Date.now()}`;

      const r2Res = await fetch(fetchUrl);
      if (!r2Res.ok) {
        return new Response(JSON.stringify({ error: `R2 respondió status ${r2Res.status}` }), {
          status: r2Res.status,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        });
      }
      const data = await r2Res.json();
      return new Response(JSON.stringify(data), {
        status: 200,
        headers: {
          ...corsHeaders,
          'Content-Type': 'application/json',
          'Cache-Control': 'no-cache, no-store, must-revalidate'
        }
      });
    }
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    });
  }

  return new Response(JSON.stringify({
    status: 'online'
  }), {
    status: 200,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' }
  });
}
