import React, { useState, useEffect } from 'react';
import { ref, onValue, get } from 'firebase/database';
import { rtdb } from '../firebase';
import { RefreshCw, ShieldAlert, X } from 'lucide-react';
import toast from 'react-hot-toast';

export default function FirebaseHealthBanner() {
  const [status, setStatus] = useState('checking'); // 'checking' | 'healthy' | 'permission_denied' | 'offline'
  const [dismissed, setDismissed] = useState(false);
  const [checking, setChecking] = useState(false);

  const checkConnection = async () => {
    setChecking(true);
    try {
      const testRef = ref(rtdb, 'configuracion');
      await get(testRef);
      setStatus('healthy');
      if (status !== 'healthy' && status !== 'checking') {
        toast.success('Conexión restablecida con éxito');
      }
    } catch (err) {
      const msg = err?.message || String(err);
      if (msg.includes('permission_denied') || msg.includes('Permission denied') || err.code === 'PERMISSION_DENIED') {
        setStatus('permission_denied');
      } else {
        setStatus('offline');
      }
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    const testRef = ref(rtdb, 'configuracion');
    const unsub = onValue(
      testRef,
      () => {
        setStatus('healthy');
      },
      (err) => {
        const msg = err?.message || '';
        if (msg.includes('permission_denied') || msg.includes('Permission denied') || err.code === 'PERMISSION_DENIED') {
          setStatus('permission_denied');
        } else {
          setStatus('offline');
        }
      }
    );

    return () => unsub();
  }, []);

  if (status === 'healthy' || status === 'checking' || dismissed) {
    return null;
  }

  return (
    <div className="bg-gradient-to-r from-amber-600 via-rose-600 to-red-700 text-white p-3 rounded-xl shadow-md mb-3 border border-white/20 animate-in slide-in-from-top-2 duration-300">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5">
        <div className="flex items-start gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-white/20 flex items-center justify-center shrink-0">
            <ShieldAlert size={18} className="text-white" />
          </div>
          <div>
            <h3 className="font-bold text-xs sm:text-sm tracking-tight">
              Error de conexión con el servidor
            </h3>
            <p className="text-xs text-white/90 mt-0.5 leading-snug">
              Verifica tu conexión a internet o contacta a Soporte Técnico si el problema persiste.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
          <button
            type="button"
            onClick={checkConnection}
            disabled={checking}
            className="px-3 py-1.5 bg-white/20 hover:bg-white/30 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw size={13} className={checking ? 'animate-spin' : ''} />
            {checking ? 'Verificando...' : 'Reintentar'}
          </button>
          <button
            type="button"
            onClick={() => setDismissed(true)}
            className="p-1.5 text-white/80 hover:text-white rounded-lg hover:bg-white/10 transition-colors cursor-pointer"
            title="Cerrar aviso"
          >
            <X size={15} />
          </button>
        </div>
      </div>
    </div>
  );
}
