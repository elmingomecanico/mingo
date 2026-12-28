import React, { useState, useEffect } from 'react';
import { ShieldCheck, Lock, X, AlertCircle, UserCheck } from 'lucide-react';
import { ref, onValue, get } from 'firebase/database';
import { rtdb } from '../firebase';
import { verifyCredentialsInSecondaryAuth } from '../utils/authBridge';
import { can } from '../utils/routePermissions';

export default function SupervisorAuthModal({
  isOpen,
  actionTitle = 'Autorización de Supervisor Requerida',
  actionDescription = 'Esta acción requiere la contraseña de un Administrador o SuperAdmin.',
  onClose,
  onAuthorized
}) {
  const [supervisors, setSupervisors] = useState([]);
  const [selectedUser, setSelectedUser] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [verifying, setVerifying] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setPassword('');
    setError('');
    const unsub = onValue(ref(rtdb, 'usuarios'), (snap) => {
      if (!snap.exists()) {
        setSupervisors([]);
        return;
      }
      const list = Object.entries(snap.val())
        .map(([id, v]) => ({ id, ...v }))
        .filter((u) => u.estado === 'Activo' && can(u, 'autorizar.supervisor_pos'))
        .sort((a, b) => (a.rol === 'SuperAdmin' ? -1 : 1) - (b.rol === 'SuperAdmin' ? -1 : 1));
      setSupervisors(list);
      setSelectedUser((prev) => (prev && list.some((u) => u.usuario === prev) ? prev : (list[0]?.usuario || '')));
    });
    return () => unsub();
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    const usernameClean = selectedUser.trim();
    const passClean = password.trim();
    if (!usernameClean || !passClean) {
      setError('Selecciona un supervisor e ingresa su contraseña.');
      return;
    }

    setVerifying(true);
    try {
      const snap = await get(ref(rtdb, 'usuarios'));
      if (!snap.exists()) {
        setError('No se pudo validar los usuarios del sistema.');
        return;
      }
      const users = snap.val();
      const foundKey = Object.keys(users).find((k) => {
        const u = users[k];
        return (
          u &&
          u.estado === 'Activo' &&
          can(u, 'autorizar.supervisor_pos') &&
          u.usuario === usernameClean
        );
      });

      if (!foundKey) {
        setError('Usuario no encontrado o sin permiso para autorizar operaciones en POS.');
        return;
      }

      const authData = users[foundKey];
      let authorized = false;

      // Validación principal vía Firebase Auth (app secundaria aislada, no cierra sesión del cajero)
      if (authData.auth_uid) {
        const fbCheck = await verifyCredentialsInSecondaryAuth(usernameClean, passClean);
        authorized = Boolean(fbCheck.ok && fbCheck.uid && fbCheck.uid === authData.auth_uid);
      } else {
        // Fallback temporal únicamente para cuentas heredadas aún no vinculadas a Firebase Auth
        authorized = authData.password === passClean;
      }

      if (!authorized) {
        setError('Contraseña incorrecta o el usuario no tiene permiso para autorizar operaciones en POS.');
        return;
      }

      setPassword('');
      setError('');
      onAuthorized({
        id: foundKey,
        usuario: authData.usuario || usernameClean,
        nombre_completo: authData.nombre_completo || authData.usuario || usernameClean,
        rol: authData.rol
      });
    } catch (err) {
      setError('Error al verificar credenciales: ' + err.message);
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/70 z-[80] flex items-center justify-center p-3 backdrop-blur-sm animate-in fade-in">
      <div className="bg-white rounded-2xl w-full max-w-md shadow-2xl overflow-hidden border border-amber-200 animate-in zoom-in-95 duration-200">
        <div className="p-4 bg-gradient-to-r from-amber-500 to-orange-500 text-white flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-white/20 flex items-center justify-center shrink-0">
              <ShieldCheck size={20} />
            </div>
            <div>
              <h3 className="font-black text-sm leading-tight">{actionTitle}</h3>
              <p className="text-[11px] text-amber-100">Aprobación de Supervisor Autorizado</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-white/20 transition-colors cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 leading-relaxed">
            {actionDescription}
          </div>

          {error && (
            <div className="p-2.5 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700 font-semibold flex items-center gap-2">
              <AlertCircle size={15} className="shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-bold text-gray-600 uppercase mb-1 flex items-center gap-1">
              <UserCheck size={13} className="text-amber-600" />
              Supervisor que autoriza
            </label>
            {supervisors.length > 0 ? (
              <select
                value={selectedUser}
                onChange={(e) => setSelectedUser(e.target.value)}
                className="w-full border border-gray-300 rounded-xl p-2.5 text-sm font-bold text-gray-800 bg-gray-50 outline-none focus:ring-2 focus:ring-amber-500"
              >
                {supervisors.map((sup) => (
                  <option key={sup.id} value={sup.usuario}>
                    {sup.nombre_completo} ({sup.rol} • @{sup.usuario})
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                value={selectedUser}
                onChange={(e) => setSelectedUser(e.target.value)}
                placeholder="Usuario administrador"
                className="w-full border border-gray-300 rounded-xl p-2.5 text-sm font-semibold outline-none focus:ring-2 focus:ring-amber-500"
              />
            )}
          </div>

          <div>
            <label className="block text-xs font-bold text-gray-600 uppercase mb-1 flex items-center gap-1">
              <Lock size={13} className="text-amber-600" />
              Contraseña del Supervisor
            </label>
            <input
              type="password"
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Ingresa la contraseña para autorizar..."
              className="w-full border-2 border-gray-200 rounded-xl p-2.5 text-sm font-bold outline-none focus:border-amber-500"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-bold text-gray-600 hover:bg-gray-100 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={verifying}
              className="px-5 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:bg-amber-400 text-white text-xs font-black flex items-center gap-1.5 shadow-sm cursor-pointer"
            >
              <ShieldCheck size={15} />
              {verifying ? 'Verificando...' : 'Autorizar y Ejecutar'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
