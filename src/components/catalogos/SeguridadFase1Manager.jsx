import React, { useState, useEffect } from 'react';
import { ref, onValue, update } from 'firebase/database';
import { rtdb } from '../../firebase';
import { useAuth } from '../../context/AuthContext';
import {
  ShieldCheck, ShieldAlert, CheckCircle2, AlertTriangle, RefreshCw,
  KeyRound, Users, Cloud, Lock, Loader2, Copy, Check
} from 'lucide-react';
import toast from 'react-hot-toast';
import { provisionUserInSecondaryAuth, toInternalAuthEmail } from '../../utils/authBridge';

const SECURE_RTDB_RULES = `{
  "rules": {
    ".read": "auth != null",
    ".write": "auth != null",

    "productos": {
      ".read": true,
      ".write": "auth != null"
    },
    "servicios": {
      ".read": true,
      ".write": "auth != null"
    },
    "inventario": {
      ".read": true,
      ".write": "auth != null"
    },
    "productos_imagenes": {
      ".read": true,
      ".write": "auth != null"
    },
    "configuracion": {
      "sucursales": {
        ".read": true,
        ".write": "auth != null"
      },
      "tienda_online": {
        ".read": true,
        ".write": "auth != null"
      }
    },
    "catalogos": {
      "categorias": {
        ".read": true,
        ".write": "auth != null"
      },
      "modelos": {
        ".read": true,
        ".write": "auth != null"
      }
    },

    "auditoria_sistema": {
      ".read": "auth != null",
      "$eventId": {
        ".write": "auth != null && !data.exists()"
      }
    },
    "auditoria_pos_autorizaciones": {
      ".read": "auth != null",
      "$eventId": {
        ".write": "auth != null && !data.exists()"
      }
    },
    "auditoria_eliminaciones_nominas": {
      ".read": "auth != null",
      "$eventId": {
        ".write": "auth != null && !data.exists()"
      }
    },
    "auditoria_migraciones_folios": {
      ".read": "auth != null",
      "$eventId": {
        ".write": "auth != null && !data.exists()"
      }
    },
    "auditoria_fusion_clientes": {
      ".read": "auth != null",
      "$eventId": {
        ".write": "auth != null && !data.exists()"
      }
    },
    "auditoria_fusion_productos": {
      ".read": "auth != null",
      "$eventId": {
        ".write": "auth != null && !data.exists()"
      }
    }
  }
}`;

export default function SeguridadFase1Manager() {
  const { user, firebaseUser } = useAuth();
  const isSuperAdmin = user?.rol === 'SuperAdmin';

  const [usuarios, setUsuarios] = useState([]);
  const [apiStatus, setApiStatus] = useState({
    loading: true,
    ok: false,
    r2Configured: false,
    authEnforced: false,
    error: ''
  });
  const [syncing, setSyncing] = useState(false);
  const [syncReport, setSyncReport] = useState(null);
  const [copiedRules, setCopiedRules] = useState(false);

  const handleCopyRules = async () => {
    try {
      await navigator.clipboard.writeText(SECURE_RTDB_RULES);
      setCopiedRules(true);
      toast.success('Reglas seguras copiadas. Pégalas en Firebase Console → Realtime Database → Reglas.');
      setTimeout(() => setCopiedRules(false), 3000);
    } catch {
      toast.error('No se pudo copiar automáticamente; selecciona el texto manualmente.');
    }
  };

  useEffect(() => {
    const unsub = onValue(ref(rtdb, 'usuarios'), (snap) => {
      if (snap.exists()) {
        const list = Object.entries(snap.val())
          .map(([id, v]) => ({ id, ...v }))
          .filter((u) => u && u.estado !== 'Inactivo');
        setUsuarios(list);
      } else {
        setUsuarios([]);
      }
    });
    return () => unsub();
  }, []);

  const checkCloudflareApi = async () => {
    setApiStatus((prev) => ({ ...prev, loading: true, error: '' }));
    try {
      const res = await fetch(`/api/upload-r2?_t=${Date.now()}`);
      if (!res.ok) {
        setApiStatus({
          loading: false,
          ok: false,
          r2Configured: false,
          authEnforced: false,
          error: `HTTP ${res.status} al consultar /api/upload-r2`
        });
        return;
      }
      const data = await res.json();
      setApiStatus({
        loading: false,
        ok: true,
        r2Configured: Boolean(data.r2Configured),
        authEnforced: Boolean(data.authEnforced),
        error: ''
      });
    } catch (err) {
      setApiStatus({
        loading: false,
        ok: false,
        r2Configured: false,
        authEnforced: false,
        error: err?.message || 'Sin conexión con /api/upload-r2'
      });
    }
  };

  useEffect(() => {
    checkCloudflareApi();
  }, []);

  const syncedUsers = usuarios.filter((u) => Boolean(u.auth_uid));
  const pendingUsers = usuarios.filter((u) => !u.auth_uid);

  const handleSyncAllUsers = async () => {
    if (!isSuperAdmin) return;
    if (usuarios.length === 0) {
      toast.error('No hay usuarios activos para sincronizar.');
      return;
    }

    setSyncing(true);
    setSyncReport(null);
    const results = [];
    let okCount = 0;
    let errCount = 0;

    try {
      for (const u of usuarios) {
        if (!u.usuario || !u.password) {
          results.push({ usuario: u.usuario || u.nombre_completo || u.id, ok: false, detail: 'Falta usuario o contraseña' });
          errCount += 1;
          continue;
        }

        const res = await provisionUserInSecondaryAuth(u.usuario, u.password);
        if (res.ok && res.uid) {
          await update(ref(rtdb, `usuarios/${u.id}`), {
            auth_uid: res.uid,
            auth_email: res.email,
            auth_migrated_at: new Date().toISOString()
          });
          results.push({
            usuario: u.usuario,
            email: res.email,
            ok: true,
            detail: res.status === 'created' ? 'Creado en Firebase Auth' : 'Verificado y vinculado'
          });
          okCount += 1;
        } else {
          results.push({
            usuario: u.usuario,
            email: res.email || toInternalAuthEmail(u.usuario),
            ok: false,
            detail: res.message || res.code || 'Error desconocido'
          });
          errCount += 1;
          if (res.code === 'auth/operation-not-allowed') {
            toast.error('Primero habilita Email/Password en Firebase Console.');
            break;
          }
        }
      }

      setSyncReport({ okCount, errCount, results });
      if (okCount > 0 && errCount === 0) {
        toast.success(`¡Listo! ${okCount} usuario(s) sincronizados en Firebase Auth.`);
      } else if (okCount > 0) {
        toast(`Sincronización parcial: ${okCount} OK, ${errCount} con aviso.`, { icon: '⚠️' });
      }
    } catch (err) {
      toast.error('Error al sincronizar usuarios: ' + err.message);
    } finally {
      setSyncing(false);
    }
  };

  if (!isSuperAdmin) {
    return (
      <div className="bg-amber-50 border border-amber-200 rounded-2xl p-6 text-center space-y-2">
        <ShieldAlert size={32} className="mx-auto text-amber-600" />
        <h3 className="font-black text-amber-900">Panel exclusivo de SuperAdmin</h3>
        <p className="text-sm text-amber-800">Solo el SuperAdmin puede gestionar la migración de seguridad de Fase 1.</p>
      </div>
    );
  }

  const allReadyForStepB =
    Boolean(firebaseUser) &&
    usuarios.length > 0 &&
    pendingUsers.length === 0 &&
    apiStatus.r2Configured;

  return (
    <div className="space-y-5 animate-in fade-in duration-300">
      {/* Banner estado general */}
      <div className={`rounded-2xl border p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${allReadyForStepB ? 'bg-emerald-50 border-emerald-200' : 'bg-amber-50 border-amber-200'}`}>
        <div className="flex items-start gap-3">
          {allReadyForStepB ? (
            <ShieldCheck size={24} className="text-emerald-600 shrink-0 mt-0.5" />
          ) : (
            <Lock size={24} className="text-amber-600 shrink-0 mt-0.5" />
          )}
          <div>
            <h3 className={`font-black text-sm sm:text-base ${allReadyForStepB ? 'text-emerald-900' : 'text-amber-900'}`}>
              {apiStatus.authEnforced && allReadyForStepB
                ? 'Paso B activo en APIs y App — Publica las reglas en Firebase Console'
                : allReadyForStepB
                ? 'Todo listo para el Paso B (Cerrar reglas de Firebase)'
                : 'Fase 1 — Paso A en transición (sin corte de servicio)'}
            </h3>
            <p className={`text-xs sm:text-sm mt-0.5 ${allReadyForStepB ? 'text-emerald-800' : 'text-amber-800'}`}>
              {apiStatus.authEnforced && allReadyForStepB
                ? 'Cloudflare Functions ya exige token JWT de Firebase Auth. Copia y publica el bloque de reglas abajo en Firebase Console para completar el cierre.'
                : allReadyForStepB
                ? 'Todos los usuarios están vinculados a Firebase Auth y R2 lee variables de entorno. Ya puedes solicitar el Paso B.'
                : 'Completa los 3 requisitos del semáforo antes de cerrar database.rules.json y activar ENFORCE_API_AUTH=true.'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={checkCloudflareApi}
          disabled={apiStatus.loading}
          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-gray-200 hover:bg-gray-50 text-gray-700 text-xs font-bold shadow-xs cursor-pointer shrink-0"
        >
          <RefreshCw size={14} className={apiStatus.loading ? 'animate-spin' : ''} />
          Reverificar Estado
        </button>
      </div>

      {/* Semáforo de 3 requisitos */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* 1. Sesión Firebase Auth */}
        <div className="bg-white rounded-2xl border border-gray-200 p-4 space-y-2 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-2 text-xs font-black uppercase text-gray-500">
              <KeyRound size={15} className="text-blue-600" />
              1. Tu Sesión Auth
            </span>
            {firebaseUser ? (
              <span className="inline-flex items-center gap-1 text-[11px] font-black text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-full">
                <CheckCircle2 size={12} /> Activa
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-[11px] font-black text-amber-800 bg-amber-100 px-2 py-0.5 rounded-full">
                <AlertTriangle size={12} /> Pendiente
              </span>
            )}
          </div>
          <p className="text-xs text-gray-600 leading-relaxed">
            {firebaseUser ? (
              <>
                Conectado como <span className="font-mono font-bold text-gray-800">{firebaseUser.email}</span>
                <br />
                <span className="text-[11px] text-gray-400 font-mono">UID: {firebaseUser.uid.slice(0, 12)}…</span>
              </>
            ) : (
              'Aún no tienes sesión JWT de Firebase Auth. Habilita Email/Password en Firebase Console y vuelve a iniciar sesión.'
            )}
          </p>
        </div>

        {/* 2. Usuarios sincronizados */}
        <div className="bg-white rounded-2xl border border-gray-200 p-4 space-y-2 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-2 text-xs font-black uppercase text-gray-500">
              <Users size={15} className="text-indigo-600" />
              2. Usuarios Vinculados
            </span>
            {usuarios.length > 0 && pendingUsers.length === 0 ? (
              <span className="inline-flex items-center gap-1 text-[11px] font-black text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-full">
                <CheckCircle2 size={12} /> {syncedUsers.length}/{usuarios.length}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-[11px] font-black text-amber-800 bg-amber-100 px-2 py-0.5 rounded-full">
                {syncedUsers.length}/{usuarios.length}
              </span>
            )}
          </div>
          <p className="text-xs text-gray-600">
            {pendingUsers.length === 0
              ? 'Todos los usuarios activos ya tienen cuenta vinculada en Firebase Auth.'
              : `${pendingUsers.length} usuario(s) activo(s) pendientes de vincular en Firebase Auth.`}
          </p>
          <button
            type="button"
            onClick={handleSyncAllUsers}
            disabled={syncing}
            className="w-full mt-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-bold shadow-xs cursor-pointer"
          >
            {syncing ? <Loader2 size={14} className="animate-spin" /> : <Users size={14} />}
            {syncing ? 'Sincronizando...' : 'Sincronizar Usuarios a Firebase Auth'}
          </button>
        </div>

        {/* 3. Variables Cloudflare Pages */}
        <div className="bg-white rounded-2xl border border-gray-200 p-4 space-y-2 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-2 text-xs font-black uppercase text-gray-500">
              <Cloud size={15} className="text-orange-500" />
              3. Cloudflare R2 & API
            </span>
            {apiStatus.loading ? (
              <span className="text-[11px] font-bold text-gray-400">Verificando...</span>
            ) : apiStatus.r2Configured ? (
              <span className="inline-flex items-center gap-1 text-[11px] font-black text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-full">
                <CheckCircle2 size={12} /> Configurado
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-[11px] font-black text-rose-700 bg-rose-100 px-2 py-0.5 rounded-full">
                <AlertTriangle size={12} /> Faltan Keys
              </span>
            )}
          </div>
          <p className="text-xs text-gray-600 leading-relaxed">
            {apiStatus.error ? (
              <span className="text-rose-600 font-semibold">{apiStatus.error}</span>
            ) : (
              <>
                Llaves R2 en env: <strong>{apiStatus.r2Configured ? 'SÍ' : 'NO (configurar en Cloudflare)'}</strong>
                <br />
                Auth estricto (`ENFORCE_API_AUTH`): <strong>{apiStatus.authEnforced ? 'ACTIVO (Paso B)' : 'Transición (Paso A)'}</strong>
              </>
            )}
          </p>
        </div>
      </div>

      {/* Resultado de sincronización */}
      {syncReport && (
        <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-xs">
          <div className="px-4 py-3 bg-gray-50 border-b border-gray-100 flex items-center justify-between">
            <h4 className="font-black text-xs text-gray-700 uppercase">Resultado de Sincronización</h4>
            <span className="text-xs font-bold text-gray-600">
              ✅ {syncReport.okCount} • ⚠️ {syncReport.errCount}
            </span>
          </div>
          <div className="divide-y divide-gray-100 max-h-60 overflow-y-auto">
            {syncReport.results.map((r, i) => (
              <div key={i} className="px-4 py-2 text-xs flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-bold text-gray-800">{r.usuario}</span>
                  {r.email && <span className="ml-2 font-mono text-[11px] text-gray-400">{r.email}</span>}
                </div>
                <span className={r.ok ? 'text-emerald-700 font-semibold' : 'text-rose-600 font-semibold'}>
                  {r.detail}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Bloque de reglas cerradas listo para publicar en Firebase Console */}
      <div className="bg-white rounded-2xl border border-emerald-200 p-4 sm:p-5 space-y-3 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h4 className="font-black text-sm text-gray-800">Último paso: Publicar reglas cerradas en Firebase Console</h4>
            <p className="text-xs text-gray-500">
              Abre <strong>Firebase Console → Realtime Database → Reglas</strong>, reemplaza todo por este bloque y pulsa <strong>Publicar</strong>.
            </p>
          </div>
          <button
            type="button"
            onClick={handleCopyRules}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black shadow-xs cursor-pointer shrink-0"
          >
            {copiedRules ? <Check size={14} /> : <Copy size={14} />}
            {copiedRules ? '¡Reglas Copiadas!' : 'Copiar Reglas para Firebase Console'}
          </button>
        </div>
        <pre className="bg-slate-950 text-emerald-300 text-[11px] font-mono p-3.5 rounded-xl overflow-x-auto max-h-64 leading-relaxed">
          {SECURE_RTDB_RULES}
        </pre>
      </div>
    </div>
  );
}
