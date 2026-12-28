import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import { ref, get, push, set, update, onValue } from 'firebase/database';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { rtdb, auth } from '../firebase';
import toast from 'react-hot-toast';
import { getLocalDateKey } from '../utils/dateUtils';
import {
  signInFirebaseWithCredentials,
  ensureFirebaseAccountForUser
} from '../utils/authBridge';

const AuthContext = createContext();

/**
 * Elimina la contraseña en texto plano antes de persistir el perfil en localStorage.
 */
function stripSensitiveFields(userData = {}) {
  const { password: _omitted, ...safe } = userData;
  return safe;
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [firebaseUser, setFirebaseUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [sucursalActiva, setSucursalActivaState] = useState(null);
  const initializedRef = useRef(false);

  useEffect(() => {
    const unsubAuth = onAuthStateChanged(auth, async (fbUser) => {
      setFirebaseUser(fbUser || null);

      if (!initializedRef.current) {
        initializedRef.current = true;
        const rawSaved = localStorage.getItem('mingo_user');

        if (rawSaved) {
          try {
            const parsed = JSON.parse(rawSaved);

            if (fbUser) {
              // Sesión real de Firebase Auth activa: asegurar que no quede password en localStorage
              const safeUser = stripSensitiveFields(parsed);
              setUser(safeUser);
              localStorage.setItem('mingo_user', JSON.stringify(safeUser));
              const savedSuc = JSON.parse(localStorage.getItem('mingo_sucursal_activa') || 'null');
              if (savedSuc && savedSuc.userId === safeUser.id && savedSuc.sucursalId) {
                setSucursalActivaState(savedSuc.sucursalId);
              }
            } else if (parsed.usuario && parsed.password) {
              // Sesión heredada de antes de Fase 1: intentar migración silenciosa a Firebase Auth
              const upgraded = await signInFirebaseWithCredentials(parsed.usuario, parsed.password);
              if (upgraded.ok && upgraded.uid) {
                const safeUser = stripSensitiveFields({
                  ...parsed,
                  auth_uid: upgraded.uid,
                  auth_email: upgraded.email
                });
                setUser(safeUser);
                localStorage.setItem('mingo_user', JSON.stringify(safeUser));
                const savedSuc = JSON.parse(localStorage.getItem('mingo_sucursal_activa') || 'null');
                if (savedSuc && savedSuc.userId === safeUser.id && savedSuc.sucursalId) {
                  setSucursalActivaState(savedSuc.sucursalId);
                }
              } else {
                localStorage.removeItem('mingo_user');
                localStorage.removeItem('mingo_sucursal_activa');
                setUser(null);
                toast('Por actualización de seguridad, inicia sesión nuevamente.', { icon: '🔒' });
              }
            } else {
              // No hay sesión JWT activa en Firebase Auth: requerir inicio de sesión
              localStorage.removeItem('mingo_user');
              localStorage.removeItem('mingo_sucursal_activa');
              setUser(null);
            }
          } catch {
            localStorage.removeItem('mingo_user');
            localStorage.removeItem('mingo_sucursal_activa');
            setUser(null);
          }
        }
        setLoading(false);
      }
    });

    return () => unsubAuth();
  }, []);

  // Sincronización en vivo de permisos, rol, caja asignada y estado del usuario
  useEffect(() => {
    const userId = user?.id;
    if (!userId) return undefined;

    const userRef = ref(rtdb, `usuarios/${userId}`);
    const unsub = onValue(userRef, (snap) => {
      if (!snap.exists()) {
        signOut(auth).catch(() => {});
        setUser(null);
        setSucursalActivaState(null);
        localStorage.removeItem('mingo_user');
        localStorage.removeItem('mingo_sucursal_activa');
        toast.error('Tu sesión fue cerrada porque la cuenta ya no existe.');
        return;
      }

      const raw = snap.val();
      if (raw?.estado === 'Inactivo') {
        signOut(auth).catch(() => {});
        setUser(null);
        setSucursalActivaState(null);
        localStorage.removeItem('mingo_user');
        localStorage.removeItem('mingo_sucursal_activa');
        toast.error('Tu sesión fue cerrada porque el usuario está inactivo.');
        return;
      }

      const fresh = stripSensitiveFields({ id: userId, ...raw });
      setUser((prev) => {
        if (!prev || prev.id !== userId) return prev;
        const prevClean = stripSensitiveFields(prev);
        if (JSON.stringify(prevClean) === JSON.stringify(fresh)) {
          return prev;
        }
        try {
          localStorage.setItem('mingo_user', JSON.stringify(fresh));
        } catch {
          // ignore storage errors
        }
        return fresh;
      });
    }, () => {
      // Silenciar errores transitorios de red
    });

    return () => unsub();
  }, [user?.id]);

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
    const safeUser = stripSensitiveFields(userData);
    setUser(safeUser);
    setSucursalActivaState(null);
    localStorage.removeItem('mingo_sucursal_activa');
    localStorage.setItem('mingo_user', JSON.stringify(safeUser));
    toast.success(`Bienvenido, ${safeUser.nombre_completo}`);
    return true;
  };

  const login = async (username, password) => {
    try {
      const cleanUser = String(username || '').trim();
      const cleanPass = String(password || '').trim();

      // Autenticar contra Firebase Auth primero (requerido con reglas cerradas de Paso B)
      const fbAttempt = await signInFirebaseWithCredentials(cleanUser, cleanPass);
      if (fbAttempt.ok && fbAttempt.uid) {
        const snapshot = await get(ref(rtdb, 'usuarios'));
        if (snapshot.exists()) {
          const users = snapshot.val();
          const userKey = Object.keys(users).find(
            (key) =>
              users[key]?.auth_uid === fbAttempt.uid ||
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

            // Sincronizar mapa de roles por UID para futuras reglas RBAC en RTDB
            update(ref(rtdb, `usuarios_auth/${fbAttempt.uid}`), {
              rol: raw.rol || '',
              estado: raw.estado || 'Activo',
              user_id: userKey,
              actualizado_en: new Date().toISOString()
            }).catch(() => {});

            return finalizeLoginSession({
              id: userKey,
              ...raw,
              auth_uid: fbAttempt.uid,
              auth_email: fbAttempt.email
            });
          }
        }
        await signOut(auth).catch(() => {});
      }

      // Respaldo mientras database.rules.json aún no se publique en Firebase Console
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
      }

      return finalizeLoginSession(userData);
    } catch (error) {
      const msg = error?.message || '';
      if (msg.includes('permission_denied') || msg.includes('Permission denied')) {
        toast.error('Usuario o contraseña incorrectos (acceso denegado por seguridad).');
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
