import React, { createContext, useContext, useState, useEffect } from 'react';
import { ref, get, push, set, update } from 'firebase/database';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { rtdb, auth } from '../firebase';
import toast from 'react-hot-toast';
import { getLocalDateKey } from '../utils/dateUtils';
import {
  signInFirebaseWithCredentials,
  ensureFirebaseAccountForUser
} from '../utils/authBridge';

const AuthContext = createContext();

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [firebaseUser, setFirebaseUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [sucursalActiva, setSucursalActivaState] = useState(null);

  useEffect(() => {
    const unsubAuth = onAuthStateChanged(auth, (fbUser) => {
      setFirebaseUser(fbUser || null);
    });

    // Check si hay sesión guardada en localStorage
    const savedUser = localStorage.getItem('mingo_user');
    if (savedUser) {
      try {
        const parsed = JSON.parse(savedUser);
        setUser(parsed);
        const savedSuc = JSON.parse(localStorage.getItem('mingo_sucursal_activa') || 'null');
        if (savedSuc && savedSuc.userId === parsed.id && savedSuc.sucursalId) {
          setSucursalActivaState(savedSuc.sucursalId);
        }
      } catch {
        // sin sesión válida
      }
    }
    setLoading(false);

    return () => unsubAuth();
  }, []);

  // Define la sucursal de trabajo de la sesión y deja constancia en la bitácora de accesos
  const seleccionarSucursal = async (sucursalId, sucursalNombre = '', tipo = 'inicio_sesion') => {
    if (!user || !sucursalId) return;
    setSucursalActivaState(sucursalId);
    localStorage.setItem('mingo_sucursal_activa', JSON.stringify({ userId: user.id, sucursalId }));
    try {
      const ahora = new Date();
      const fecha = getLocalDateKey(ahora);
      await set(push(ref(rtdb, 'bitacora_accesos_sucursal')), {
        id_usuario: user.id,
        usuario: user.usuario || '',
        nombre_completo: user.nombre_completo || '',
        rol: user.rol || '',
        id_sucursal: sucursalId,
        nombre_sucursal: sucursalNombre || sucursalId,
        tipo,
        fecha,
        timestamp: ahora.toISOString()
      });
    } catch (err) {
      console.warn('No se pudo registrar el acceso a sucursal:', err);
    }
  };

  const finalizeLoginSession = (userData) => {
    setUser(userData);
    setSucursalActivaState(null);
    localStorage.removeItem('mingo_sucursal_activa');
    localStorage.setItem('mingo_user', JSON.stringify(userData));
    toast.success(`Bienvenido, ${userData.nombre_completo}`);
    return true;
  };

  const login = async (username, password) => {
    try {
      const cleanUser = String(username || '').trim();
      const cleanPass = String(password || '').trim();

      // INTENTO 1 (compatible con reglas cerradas de Paso B):
      // Autenticar primero contra Firebase Auth para obtener sesión JWT real.
      const fbAttempt = await signInFirebaseWithCredentials(cleanUser, cleanPass);
      if (fbAttempt.ok && fbAttempt.uid) {
        const snapshot = await get(ref(rtdb, 'usuarios'));
        if (snapshot.exists()) {
          const users = snapshot.val();
          const userKey = Object.keys(users).find(
            (key) =>
              users[key]?.auth_uid === fbAttempt.uid ||
              (users[key]?.usuario === cleanUser && users[key]?.password === cleanPass) ||
              users[key]?.usuario === cleanUser
          );

          if (userKey) {
            const raw = users[userKey];
            if (raw.estado === 'Inactivo') {
              await signOut(auth).catch(() => {});
              toast.error('Este usuario está desactivado');
              return false;
            }

            if (!raw.auth_uid || raw.auth_email !== fbAttempt.email) {
              try {
                await update(ref(rtdb, `usuarios/${userKey}`), {
                  auth_uid: fbAttempt.uid,
                  auth_email: fbAttempt.email,
                  auth_migrated_at: new Date().toISOString()
                });
              } catch (syncErr) {
                console.warn('No se pudo actualizar auth_uid en usuario:', syncErr);
              }
            }

            return finalizeLoginSession({
              id: userKey,
              ...raw,
              auth_uid: fbAttempt.uid,
              auth_email: fbAttempt.email
            });
          }
        }
        // Si el UID no coincidió con ningún perfil RTDB, cerrar sesión y seguir al intento legacy
        await signOut(auth).catch(() => {});
      }

      // INTENTO 2 (migración automática silenciosa durante Paso A):
      // Valida credenciales actuales en RTDB y vincula automáticamente a Firebase Auth.
      const snapshot = await get(ref(rtdb, 'usuarios'));
      if (!snapshot.exists()) {
        toast.error('No hay usuarios registrados en el sistema');
        return false;
      }

      const users = snapshot.val();
      const userKey = Object.keys(users).find(
        (key) => users[key]?.usuario === cleanUser && users[key]?.password === cleanPass
      );

      if (!userKey) {
        toast.error('Usuario o contraseña incorrectos');
        return false;
      }

      const raw = users[userKey];
      if (raw.estado === 'Inactivo') {
        toast.error('Este usuario está desactivado');
        return false;
      }

      const userData = { id: userKey, ...raw };

      // Intentar vincular en Firebase Auth silenciosamente (si Email/Password ya está habilitado)
      const bridgeRes = await ensureFirebaseAccountForUser(cleanUser, cleanPass);
      if (bridgeRes.ok && bridgeRes.uid) {
        userData.auth_uid = bridgeRes.uid;
        userData.auth_email = bridgeRes.email;
        try {
          await update(ref(rtdb, `usuarios/${userKey}`), {
            auth_uid: bridgeRes.uid,
            auth_email: bridgeRes.email,
            auth_migrated_at: new Date().toISOString()
          });
        } catch (syncErr) {
          console.warn('No se pudo guardar auth_uid tras migración:', syncErr);
        }
      } else if (bridgeRes.code && bridgeRes.code !== 'auth/operation-not-allowed') {
        console.warn('Firebase Auth bridge aviso:', bridgeRes.code, bridgeRes.message);
      }

      return finalizeLoginSession(userData);
    } catch (error) {
      const msg = error?.message || '';
      if (msg.includes('permission_denied') || msg.includes('Permission denied')) {
        toast.error(
          'Error de permisos en Firebase: Verifique que Email/Password esté habilitado y las reglas de la base de datos estén sincronizadas.',
          { duration: 6000 }
        );
      } else {
        toast.error('Error de conexión: ' + error.message);
      }
      return false;
    }
  };

  const logout = () => {
    signOut(auth).catch(() => {});
    setUser(null);
    setSucursalActivaState(null);
    localStorage.removeItem('mingo_sucursal_activa');
    localStorage.removeItem('mingo_user');
    toast.success('Sesión cerrada');
  };

  return (
    <AuthContext.Provider value={{ user, firebaseUser, login, logout, loading, sucursalActiva, seleccionarSucursal }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
