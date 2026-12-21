import React, { useState, useEffect, useMemo } from 'react';
import { ref, onValue } from 'firebase/database';
import { rtdb } from '../../firebase';
import { GitMerge, AlertTriangle, CheckCircle2, ArrowRight, ShieldAlert, Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import TokenizedSearchSelect from '../TokenizedSearchSelect';
import { useConfirm } from '../../context/ConfirmContext';
import { buildProductMergePlan, executeProductMerge } from '../../utils/integrityService';
import { formatDateTimeNI, formatSucursalLabel } from '../../utils/dateUtils';

export default function UnificacionCodigosManager({
  user,
  sucursalesList = [],
  productos = [],
  inventarioAll = {}
}) {
  const { confirmWithReason } = useConfirm();
  const isAdminOrSuper = user?.rol === 'SuperAdmin' || user?.rol === 'Administrador';

  const [sourceId, setSourceId] = useState('');
  const [targetId, setTargetId] = useState('');
  const [deleteSource, setDeleteSource] = useState(true);
  const [analyzing, setAnalyzing] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [plan, setPlan] = useState(null);
  const [historial, setHistorial] = useState([]);

  useEffect(() => {
    const unsub = onValue(ref(rtdb, 'auditoria_fusion_productos'), (snap) => {
      if (snap.exists()) {
        const list = Object.entries(snap.val()).map(([id, v]) => ({ id, ...v }));
        list.sort((a, b) => new Date(b.fecha || 0) - new Date(a.fecha || 0));
        setHistorial(list);
      } else {
        setHistorial([]);
      }
    });
    return () => unsub();
  }, []);

  const productOptions = useMemo(() => {
    return productos.map((p) => {
      let totalStock = 0;
      Object.values(inventarioAll || {}).forEach((bMap) => {
        if (bMap && bMap[p.id]) totalStock += Number(bMap[p.id].stock_actual || 0);
      });
      const cod = p.codigo_visible || p.codigo || p.id;
      const statusTag = p.estado === 'Inactivo' ? ' [Inactivo]' : '';
      return {
        id: p.id,
        value: p.id,
        codigo: cod,
        label: `${cod} · ${p.name || p.nombre || ''}${statusTag} (Total: ${Math.round(totalStock * 1000) / 1000})`,
        searchFields: [cod, p.name || p.nombre || '', p.barcode || '']
      };
    });
  }, [productos, inventarioAll]);

  const handleAnalyze = async () => {
    if (!sourceId || !targetId) return toast.error('Selecciona el código duplicado y el código principal.');
    if (sourceId === targetId) return toast.error('Debes seleccionar dos productos distintos.');
    setAnalyzing(true);
    setPlan(null);
    try {
      const built = await buildProductMergePlan({ sourceId, targetId, deleteSource });
      setPlan(built);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setAnalyzing(false);
    }
  };

  const handleExecute = async () => {
    if (!plan) return;
    const motivo = await confirmWithReason({
      title: `¿Unificar ${plan.source.codigo_visible} → ${plan.target.codigo_visible}?`,
      message:
        `Se sumarán las existencias de "${plan.source.name}" al código "${plan.target.codigo_visible}" y se migrarán ${plan.totalMovimientos} referencia(s) históricas.\n\n` +
        (plan.deleteSource
          ? `El código duplicado (${plan.source.codigo_visible}) será ELIMINADO y quedará libre para reutilizar.`
          : `El código duplicado (${plan.source.codigo_visible}) quedará archivado como Inactivo en cero.`),
      confirmText: 'Sí, Unificar Códigos',
      cancelText: 'Cancelar',
      isDanger: true,
      reasonLabel: 'Motivo de la unificación',
      reasonPlaceholder: 'Ej: Producto creado por error dos veces'
    });
    if (!motivo) return;

    setExecuting(true);
    try {
      const usuarioNombre = user?.nombre_completo || user?.usuario || 'SuperAdmin';
      const res = await executeProductMerge(plan, usuarioNombre, motivo);
      toast.success(`Unificación completada (${res.totalMovimientos} referencia(s) migrada(s))`);
      setPlan(null);
      setSourceId('');
      setTargetId('');
    } catch (err) {
      toast.error('Error al unificar códigos: ' + err.message);
    } finally {
      setExecuting(false);
    }
  };

  if (!isAdminOrSuper) {
    return (
      <div className="bg-amber-50 border border-amber-200 rounded-2xl p-6 text-center space-y-2">
        <ShieldAlert size={32} className="mx-auto text-amber-600" />
        <h3 className="font-black text-amber-900">Acción exclusiva de Administración</h3>
        <p className="text-sm text-amber-800">
          Solo un Administrador o SuperAdmin puede unificar códigos de producto duplicados.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5 animate-in fade-in duration-300">
      <div className="bg-white rounded-2xl border border-amber-300 shadow-xs p-4 sm:p-5 space-y-4">
        <div className="flex items-start gap-2 pb-3 border-b border-amber-100">
          <AlertTriangle size={18} className="text-amber-600 shrink-0 mt-0.5" />
          <p className="text-xs sm:text-sm text-amber-900">
            Usa esta herramienta cuando por error se crearon <strong>dos códigos para el mismo producto</strong>.
            Se sumarán las existencias en todas las sucursales, se migrará todo el historial (ventas, compras, Kardex, traspasos, ajustes, custodias y OT) y el código duplicado quedará libre.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] gap-3 items-end">
          <div className="min-w-0">
            <label className="block text-xs font-bold text-rose-700 uppercase mb-1">
              Código Duplicado (Origen — se vaciará) *
            </label>
            <TokenizedSearchSelect
              options={productOptions}
              value={sourceId}
              onChange={(sel) => { setSourceId(sel?.id || sel?.value || ''); setPlan(null); }}
              placeholder="Selecciona el código erróneo/duplicado..."
            />
          </div>

          <div className="hidden md:flex items-center justify-center pb-2 text-amber-600">
            <ArrowRight size={22} />
          </div>

          <div className="min-w-0">
            <label className="block text-xs font-bold text-emerald-700 uppercase mb-1">
              Código Principal (Destino — conservará todo) *
            </label>
            <TokenizedSearchSelect
              options={productOptions}
              value={targetId}
              onChange={(sel) => { setTargetId(sel?.id || sel?.value || ''); setPlan(null); }}
              placeholder="Selecciona el código correcto..."
            />
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
          <label className="inline-flex items-center gap-2 text-xs sm:text-sm font-bold text-gray-700 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={deleteSource}
              onChange={(e) => { setDeleteSource(e.target.checked); setPlan(null); }}
              className="w-4 h-4 accent-amber-500 cursor-pointer"
            />
            Eliminar el código duplicado después de unificar (dejar libre para reutilizar)
          </label>

          <button
            type="button"
            onClick={handleAnalyze}
            disabled={analyzing || !sourceId || !targetId || sourceId === targetId}
            className="bg-amber-400 hover:bg-amber-500 disabled:opacity-50 text-amber-950 font-black text-sm px-5 py-2.5 rounded-xl shadow-sm flex items-center justify-center gap-2 transition-all cursor-pointer"
          >
            {analyzing ? <Loader2 size={16} className="animate-spin" /> : <GitMerge size={16} />}
            {analyzing ? 'Analizando historial...' : 'Analizar Unificación'}
          </button>
        </div>

        {/* Vista previa del plan */}
        {plan && (
          <div className="rounded-2xl border-2 border-amber-300 bg-amber-50/60 p-4 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-black text-sm text-amber-950">
                <CheckCircle2 size={18} className="text-emerald-600" />
                Vista Previa: {plan.source.codigo_visible} → {plan.target.codigo_visible}
              </div>
              <span className="text-xs font-bold bg-amber-200 text-amber-950 px-2.5 py-1 rounded-full">
                {plan.totalMovimientos} referencia(s) histórica(s)
              </span>
            </div>

            {plan.branchMerges.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {plan.branchMerges.map((bm) => (
                  <div key={bm.sucursal} className="bg-white rounded-xl border border-amber-200 p-3 text-xs">
                    <div className="font-bold text-gray-700">{formatSucursalLabel(bm.sucursal, sucursalesList)}</div>
                    <div className="font-mono mt-1 text-gray-600">
                      Origen: <strong>{bm.stockOrigen}</strong> + Destino: <strong>{bm.stockDestinoAntes}</strong> ={' '}
                      <strong className="text-emerald-700">{bm.stockDestinoFinal}</strong>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="flex flex-wrap gap-2 text-xs">
              {Object.entries(plan.counts).map(([k, v]) => (
                <span key={k} className={`px-2.5 py-1 rounded-lg font-bold border ${v > 0 ? 'bg-white border-amber-300 text-amber-950' : 'bg-gray-100/70 border-gray-200 text-gray-400'}`}>
                  {k.replace(/_/g, ' ')}: {v}
                </span>
              ))}
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={handleExecute}
                disabled={executing}
                className="bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-amber-950 font-black text-sm px-5 py-2.5 rounded-xl shadow-md flex items-center gap-2 cursor-pointer"
              >
                {executing ? <Loader2 size={16} className="animate-spin" /> : <GitMerge size={16} />}
                {executing ? 'Unificando...' : 'Confirmar y Ejecutar Unificación'}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Historial de Unificaciones */}
      <div className="bg-white rounded-2xl border border-gray-100 shadow-xs overflow-hidden">
        <div className="p-4 border-b border-gray-100">
          <h3 className="font-black text-sm text-gray-800">Historial de Unificaciones ({historial.length})</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs sm:text-sm">
            <thead className="bg-gray-50 text-gray-600 font-bold border-b border-gray-100 text-[11px] uppercase">
              <tr>
                <th className="px-3 py-2.5">Fecha</th>
                <th className="px-3 py-2.5">Código Origen</th>
                <th className="px-3 py-2.5">Código Destino</th>
                <th className="px-3 py-2.5 text-center">Refs. Migradas</th>
                <th className="px-3 py-2.5">Motivo</th>
                <th className="px-3 py-2.5">Usuario</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {historial.length === 0 ? (
                <tr>
                  <td colSpan="6" className="p-8 text-center text-gray-400">
                    No se han realizado unificaciones de códigos todavía.
                  </td>
                </tr>
              ) : (
                historial.map((h) => (
                  <tr key={h.id} className="hover:bg-amber-50/30">
                    <td className="px-3 py-2.5 whitespace-nowrap text-gray-600">{h.fecha ? formatDateTimeNI(h.fecha) : '-'}</td>
                    <td className="px-3 py-2.5">
                      <span className="font-mono font-bold text-rose-700">{h.origen_codigo}</span> · {h.origen_nombre}
                      <div className="text-[10px] text-gray-500">{h.origen_eliminado ? 'Eliminado (libre)' : 'Archivado en 0'}</div>
                    </td>
                    <td className="px-3 py-2.5">
                      <span className="font-mono font-bold text-emerald-700">{h.destino_codigo}</span> · {h.destino_nombre}
                    </td>
                    <td className="px-3 py-2.5 text-center">
                      <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 font-black text-xs">
                        {h.total_movimientos || 0}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-gray-600">{h.motivo}</td>
                    <td className="px-3 py-2.5 text-xs text-gray-500 whitespace-nowrap">{h.usuario}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
