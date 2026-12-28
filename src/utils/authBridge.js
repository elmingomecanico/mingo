import { initializeApp, getApps } from 'firebase/app';
import {
  getAuth,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut
} from 'firebase/auth';
import { auth } from '../firebase';

/**
 * Convierte un nombre de usuario interno (ej. "admin", "Jessica Sanchez")
 * en un correo electrónico determinístico válido para Firebase Authentication.
 */
export function toInternalAuthEmail(username = '') {
  const raw = String(username || '').trim().toLowerCase();
  if (!raw) return '';
  if (raw.includes('@')) return raw;

  const clean = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9._-]+/g, '.')
    .replace(/\.{2,}/g, '.')
    .replace(/^\.|\.$/g, '');

  return `${clean || 'usuario'}@elmingo.internal`;
}

/**
 * Deriva una contraseña segura de 32 caracteres hexadecimales para Firebase Auth
 * a partir de la contraseña actual del usuario (permite migrar claves cortas
 * como "123" cumpliendo el mínimo de 6 caracteres de Firebase Auth).
 */
export async function deriveFirebasePassword(rawPassword = '') {
  const input = `mingo-auth-v1:${String(rawPassword || '')}`;
  const encoded = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  const hex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return hex.slice(0, 32);
}

/**
 * Intenta iniciar sesión en Firebase Auth con las credenciales actuales.
 */
export async function signInFirebaseWithCredentials(username, rawPassword) {
  const email = toInternalAuthEmail(username);
  if (!email) return { ok: false, code: 'auth/missing-email', message: 'Usuario vacío' };

  try {
    const derivedPass = await deriveFirebasePassword(rawPassword);
    const cred = await signInWithEmailAndPassword(auth, email, derivedPass);
    return { ok: true, user: cred.user, email, uid: cred.user.uid };
  } catch (err) {
    return {
      ok: false,
      code: err?.code || 'auth/unknown',
      message: err?.message || 'No se pudo autenticar en Firebase Auth',
      email
    };
  }
}

/**
 * Asegura que el usuario exista en Firebase Auth y quede con sesión activa.
 * Usado durante el Paso A de migración silenciosa.
 */
export async function ensureFirebaseAccountForUser(username, rawPassword) {
  const email = toInternalAuthEmail(username);
  if (!email) return { ok: false, code: 'auth/missing-email', message: 'Usuario vacío' };

  const derivedPass = await deriveFirebasePassword(rawPassword);

  try {
    const cred = await signInWithEmailAndPassword(auth, email, derivedPass);
    return { ok: true, created: false, user: cred.user, email, uid: cred.user.uid };
  } catch (signInErr) {
    const code = signInErr?.code || '';
    if (code === 'auth/operation-not-allowed') {
      return {
        ok: false,
        code,
        email,
        message: 'Email/Password aún no está habilitado en Firebase Console.'
      };
    }

    if (code === 'auth/user-not-found' || code === 'auth/invalid-credential') {
      try {
        const created = await createUserWithEmailAndPassword(auth, email, derivedPass);
        return { ok: true, created: true, user: created.user, email, uid: created.user.uid };
      } catch (createErr) {
        return {
          ok: false,
          code: createErr?.code || 'auth/create-failed',
          email,
          message: createErr?.message || 'No se pudo crear la cuenta en Firebase Auth'
        };
      }
    }

    return {
      ok: false,
      code,
      email,
      message: signInErr?.message || 'Error al vincular con Firebase Auth'
    };
  }
}

/**
 * Crea o verifica la cuenta de un empleado en Firebase Auth utilizando una app
 * secundaria aislada, para NO cerrar la sesión actual del SuperAdmin.
 */
export async function provisionUserInSecondaryAuth(username, rawPassword) {
  const email = toInternalAuthEmail(username);
  if (!email || !rawPassword) {
    return { ok: false, code: 'auth/missing-data', message: 'Usuario o contraseña vacíos' };
  }

  const secondaryApp =
    getApps().find((a) => a.name === 'admin-provisioner') ||
    initializeApp(auth.app.options, 'admin-provisioner');
  const secondaryAuth = getAuth(secondaryApp);
  const derivedPass = await deriveFirebasePassword(rawPassword);

  try {
    try {
      const cred = await signInWithEmailAndPassword(secondaryAuth, email, derivedPass);
      const uid = cred.user.uid;
      await signOut(secondaryAuth).catch(() => {});
      return { ok: true, status: 'existing', uid, email };
    } catch (signInErr) {
      const code = signInErr?.code || '';
      if (code === 'auth/operation-not-allowed') {
        return {
          ok: false,
          code,
          email,
          message: 'Habilita Email/Password en Firebase Console → Authentication → Sign-in method.'
        };
      }

      if (code === 'auth/user-not-found' || code === 'auth/invalid-credential') {
        try {
          const created = await createUserWithEmailAndPassword(secondaryAuth, email, derivedPass);
          const uid = created.user.uid;
          await signOut(secondaryAuth).catch(() => {});
          return { ok: true, status: 'created', uid, email };
        } catch (createErr) {
          if (createErr?.code === 'auth/email-already-in-use') {
            return {
              ok: false,
              code: 'auth/email-already-in-use',
              email,
              message: 'Ya existe una cuenta con este correo pero con otra contraseña previa.'
            };
          }
          return {
            ok: false,
            code: createErr?.code || 'auth/create-failed',
            email,
            message: createErr?.message || 'Error al crear usuario en Firebase Auth'
          };
        }
      }

      return {
        ok: false,
        code,
        email,
        message: signInErr?.message || 'Error al verificar usuario en Firebase Auth'
      };
    }
  } finally {
    await signOut(secondaryAuth).catch(() => {});
  }
}

/**
 * Verifica credenciales de un supervisor (Administrador/SuperAdmin) usando una
 * app secundaria aislada de Firebase Auth, sin alterar la sesión del cajero actual.
 */
export async function verifyCredentialsInSecondaryAuth(username, rawPassword) {
  const email = toInternalAuthEmail(username);
  if (!email || !rawPassword) {
    return { ok: false, code: 'auth/missing-data', message: 'Usuario o contraseña vacíos' };
  }

  const secondaryApp =
    getApps().find((a) => a.name === 'admin-provisioner') ||
    initializeApp(auth.app.options, 'admin-provisioner');
  const secondaryAuth = getAuth(secondaryApp);
  const derivedPass = await deriveFirebasePassword(rawPassword);

  try {
    const cred = await signInWithEmailAndPassword(secondaryAuth, email, derivedPass);
    const uid = cred.user.uid;
    return { ok: true, uid, email };
  } catch (err) {
    return {
      ok: false,
      code: err?.code || 'auth/invalid-credential',
      message: err?.message || 'Credenciales inválidas'
    };
  } finally {
    await signOut(secondaryAuth).catch(() => {});
  }
}

/**
 * Obtiene el ID Token JWT actual de Firebase Auth para enviarlo en el header
 * Authorization: Bearer <token> hacia Cloudflare Pages Functions.
 */
export async function getFirebaseIdToken() {
  try {
    if (!auth.currentUser) return '';
    return await auth.currentUser.getIdToken();
  } catch {
    return '';
  }
}
