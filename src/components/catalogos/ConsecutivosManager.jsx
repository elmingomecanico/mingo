import React, { useState, useEffect, useRef } from 'react';
import { ref, onValue, set } from 'firebase/database';
import { rtdb } from '../../firebase';
import { 
  Hash, Save, RotateCcw, Sparkles, FileText, Package, 
  Wrench, ShieldCheck, CheckCircle2, AlertCircle, Info, Lock, ArrowRightLeft
} from 'lucide-react';
import toast from 'react-hot-toast';
import { useConfirm } from '../../context/ConfirmContext';
import { APP_FEATURE_FLAGS } from '../../config/appConfig';
import { buildInvoiceFolioMigrationPlan, executeInvoiceFolioMigration, logSystemAudit } from '../../utils/integrityService';

export const DEFAULT_CONSECUTIVOS = {
  ventas: {
    prefijo: 'FAC-',
    siguiente_numero: 1,
    digitos_relleno: 4,
    incluir_prefijo_sucursal: false,
    descripcion: 'Formato correlativo para tickets y facturas de venta POS'
  },
  productos: {
    prefijo: 'PROD-',
    siguiente_numero: 1,
    digitos_relleno: 4,
    permitir_edicion_libre: true,
    descripcion: 'Código visible comercial/SKU para productos y repuestos'
  },
  servicios: {
    prefijo: 'SRV-',
    siguiente_numero: 1,
    digitos_relleno: 4,
    permitir_edicion_libre: true,
    descripcion: 'Código visible para servicios y mano de obra del taller'
  },
  ordenes_taller: {
    prefijo: 'OT-',
    siguiente_numero: 1,
    digitos_relleno: 4,
    incluir_prefijo_sucursal: false,
    descripcion: 'Número correlativo para órdenes de trabajo en taller'
  },
  traspasos: {
    prefijo: 'TRAS-',
    siguiente_numero: 1,
    digitos_relleno: 4,
    permitir_edicion_libre: true,
    descripcion: 'Correlativo y código de remisión para traslados de inventario entre sucursales'
  },
  entregas: {
    prefijo: 'ENT-',
    siguiente_numero: 1,
    digitos_relleno: 4,
    permitir_edicion_libre: true,
    descripcion: 'Correlativo y código de remisión para órdenes de entrega y custodia'
  }
};

export const normalizeConsecutivePrefix = (raw) => {
  const clean = (raw ?? '').toString().trim();
  if (!clean) return '';
  if (/[-_/#]$/.test(clean)) return clean;
  return `${clean}-`;
};

export const formatConsecutive = (config, currentNum = null) => {
  if (!config) return '';
  const num = currentNum !== null ? currentNum : (config.siguiente_numero || 1);
  const pad = Number(config.digitos_relleno) || 4;
  const numStr = num.toString().padStart(pad, '0');
  const pref = config.prefijo !== undefined ? normalizeConsecutivePrefix(config.prefijo) : '';
  return `${pref}${numStr}`;
};

export default function ConsecutivosManager({ user }) {
  const { confirm } = useConfirm();
  const [config, setConfig] = useState(DEFAULT_CONSECUTIVOS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [analyzingFolios, setAnalyzingFolios] = useState(false);
  const [applyingFolios, setApplyingFolios] = useState(false);
  const [migrationPlan, setMigrationPlan] = useState(null);
  const initialVentasNextRef = useRef(null);
  const isSuperAdmin = user?.rol === 'SuperAdmin';

  const handleAnalyzeFolios = async () => {
    setAnalyzingFolios(true);
    try {
      const plan = await buildInvoiceFolioMigrationPlan();
      setMigrationPlan(plan);
      if (plan.mappings.length === 0 && plan.conflicts.length === 0) {
        toast.success('Todas las facturas ya tienen el formato limpio (F-XXXX / M-XXXX).');
      } else {
        toast(`Análisis listo: ${plan.mappings.length} factura(s) para renombrar.`);
      }
    } catch (err) {
      toast.error('Error al analizar folios: ' + err.message);
    } finally {
      setAnalyzingFolios(false);
    }
  };

  const handleApplyFolios = async () => {
    if (!migrationPlan || migrationPlan.mappings.length === 0 || !isSuperAdmin) return;
    const ok = await confirm({
      title: `¿Renombrar ${migrationPlan.mappings.length} factura(s) de forma atómica?`,
      message: `Se actualizarán ${migrationPlan.mappings.length} factura(s) y ${migrationPlan.totalUpdates} registro(s) relacionados (CxC, Deudas de Empleados, Kardex, OT, Entregas, Contabilidad, Bancos y Devoluciones) en una sola operación atómica.\n\nLos folios anteriores quedarán respaldados en "folio_anterior" y se guardará un acta de auditoría.`,
      confirmText: 'Sí, Renombrar Todo',
      cancelText: 'Cancelar',
      isDanger: false,
      type: 'warning'
    });
    if (!ok) return;
    setApplyingFolios(true);
    const toastId = toast.loading('Aplicando renombrado atómico de folios...');
    try {
      const res = await executeInvoiceFolioMigration(migrationPlan, user?.nombre_completo || 'SuperAdmin');
      toast.success(`Migración completada: ${res.applied} factura(s) y ${res.totalUpdates} registro(s) actualizados`, { id: toastId });
      const fresh = await buildInvoiceFolioMigrationPlan();
      setMigrationPlan(fresh);
    } catch (err) {
      toast.error('Error al aplicar migración: ' + err.message, { id: toastId });
    } finally {
      setApplyingFolios(false);
    }
  };

  useEffect(() => {
    const consRef = ref(rtdb, 'configuracion/consecutivos');
    const unsub = onValue(consRef, (snap) => {
      if (snap.exists()) {
        const val = snap.val();
        const ventasNext = Number(val.ventas?.siguiente_numero ?? DEFAULT_CONSECUTIVOS.ventas.siguiente_numero);
        if (initialVentasNextRef.current === null) {
          initialVentasNextRef.current = ventasNext;
        }
        setConfig({
          ventas: { ...DEFAULT_CONSECUTIVOS.ventas, ...(val.ventas || {}) },
          productos: { ...DEFAULT_CONSECUTIVOS.productos, ...(val.productos || {}) },
          servicios: { ...DEFAULT_CONSECUTIVOS.servicios, ...(val.servicios || {}) },
          ordenes_taller: { ...DEFAULT_CONSECUTIVOS.ordenes_taller, ...(val.ordenes_taller || {}) },
          traspasos: { ...DEFAULT_CONSECUTIVOS.traspasos, ...(val.traspasos || {}) },
          entregas: { ...DEFAULT_CONSECUTIVOS.entregas, ...(val.entregas || {}) }
        });
      } else {
        if (initialVentasNextRef.current === null) {
          initialVentasNextRef.current = DEFAULT_CONSECUTIVOS.ventas.siguiente_numero;
        }
        setConfig(DEFAULT_CONSECUTIVOS);
      }
      setLoading(false);
    });

    return () => unsub();
  }, []);

  const handleSave = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (saving) return;

    const newVentasNext = Number(config.ventas?.siguiente_numero);
    const oldVentasNext = initialVentasNextRef.current;
    const ventasChanged =
      Number.isFinite(newVentasNext) &&
      newVentasNext > 0 &&
      oldVentasNext !== null &&
      newVentasNext !== oldVentasNext;

    if (ventasChanged && newVentasNext < oldVentasNext) {
      const ok = await confirm({
        title: '⚠️ ¿Retroceder correlativo de facturas?',
        message: `Estás bajando el siguiente número de ventas de ${oldVentasNext} a ${newVentasNext}. Esto podría generar folios duplicados si ya existen facturas con esos números.\n\n¿Deseas continuar?`,
        confirmText: 'Sí, cambiar contador',
        cancelText: 'Cancelar',
        isDanger: true
      });
      if (!ok) return;
    }

    setSaving(true);
    try {
      const consRef = ref(rtdb, 'configuracion/consecutivos');
      await set(consRef, {
        ...config,
        actualizado_en: new Date().toISOString(),
        actualizado_por: user?.nombre_completo || 'SuperAdmin'
      });

      // Solo sincronizar counters/ventas si el usuario cambió explícitamente ventas.siguiente_numero
      if (ventasChanged) {
        await set(ref(rtdb, 'counters/ventas'), newVentasNext - 1);
        initialVentasNextRef.current = newVentasNext;
      }

      await logSystemAudit({
        modulo: 'Configuración',
        accion: 'ACTUALIZAR_CONSECUTIVOS',
        referencia: 'configuracion/consecutivos',
        sucursal: 'GLOBAL',
        usuario: user?.nombre_completo || user?.usuario || 'SuperAdmin',
        resumen: `Folios actualizados. Ventas prefijo="${config.ventas?.prefijo || ''}"${ventasChanged ? `, siguiente #${oldVentasNext} → #${newVentasNext}` : ''}. Productos="${config.productos?.prefijo || ''}", Servicios="${config.servicios?.prefijo || ''}", OT="${config.ordenes_taller?.prefijo || ''}".`
      }).catch(() => {});

      toast.success('✨ Configuración de folios y consecutivos guardada exitosamente');
    } catch (err) {
      toast.error('Error al guardar consecutivos: ' + err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    const ok = await confirm({
      title: '¿Restablecer reglas de numeración?',
      message: '¿Desea restablecer todas las reglas de numeración y correlativos a los valores estándar de fábrica?',
      confirmText: 'Restablecer',
      cancelText: 'Cancelar',
      isDanger: false,
      type: 'warning'
    });
    if (!ok) return;
    setConfig(DEFAULT_CONSECUTIVOS);
    try {
      await set(ref(rtdb, 'configuracion/consecutivos'), DEFAULT_CONSECUTIVOS);
      toast.success('Reglas de folios restablecidas');
    } catch (err) {
      toast.error('Error al restablecer: ' + err.message);
    }
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      
      {/* ENCABEZADO */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-white p-5 rounded-2xl border border-gray-100 shadow-sm">
        <div>
          <h2 className="text-xl font-black text-gray-900 flex items-center gap-2">
            <Hash className="text-blue-600" size={24} />
            Configuración de Folios, Facturas y Códigos Visibles
          </h2>
          <p className="text-xs sm:text-sm text-gray-500 mt-0.5">
            Define prefijos (letras/símbolos), de dónde empieza el consecutivo y el formato visual de cada documento.
          </p>
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          {APP_FEATURE_FLAGS.SHOW_FACTORY_RESET_TOOLS && (
            <button
              type="button"
              onClick={handleReset}
              className="px-3.5 py-2.5 text-xs font-bold text-gray-600 hover:text-gray-900 hover:bg-gray-100 rounded-xl transition-colors flex items-center gap-1.5"
            >
              <RotateCcw size={15} /> Restablecer
            </button>
          )}
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs sm:text-sm px-5 py-2.5 rounded-xl shadow-md flex items-center gap-1.5 transition-all active:scale-95 disabled:opacity-50"
          >
            <Save size={16} /> {saving ? 'Guardando...' : 'Guardar Reglas'}
          </button>
        </div>
      </div>

      {/* NOTA AUDITABLE */}
      <div className="bg-blue-50/80 p-4 rounded-2xl border border-blue-100 flex items-start gap-3 text-xs text-blue-900">
        <Info size={18} className="text-blue-600 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <span className="font-black block">Garantía de Unicidad e Integridad de Base de Datos:</span>
          <p className="text-blue-800 leading-relaxed">
            Cada producto, factura, orden y movimiento conserva siempre su <strong>UUID interno irrepetible en la base de datos</strong>. Lo que tú defines aquí es el <strong>código visible al público</strong> (impreso en facturas, etiquetas y mostrado a clientes y cajeros), con total libertad para utilizar letras, guiones, símbolos o solo números.
          </p>
        </div>
      </div>

      {/* GRID DE LAS 4 ENTIDADES DE CONSECUTIVOS */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        
        {/* BLOQUE 1: FACTURAS DE VENTA POS */}
        <div className="bg-white p-5 rounded-2xl border border-gray-100 shadow-sm space-y-4">
          <div className="flex items-center justify-between border-b pb-3">
            <h3 className="text-sm font-black text-gray-900 flex items-center gap-2">
              <FileText className="text-blue-600" size={18} />
              1. Facturas y Tickets de Venta (POS)
            </h3>
            <span className="text-[10px] font-mono font-bold bg-blue-100 text-blue-800 px-2 py-0.5 rounded-md">
              Próximo: {formatConsecutive(config.ventas)}
            </span>
          </div>

          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-gray-600 uppercase mb-1">
                  Prefijo / Texto / Símbolo
                </label>
                <input
                  type="text"
                  placeholder="Ej: FAC-, F#, 001-"
                  value={config.ventas.prefijo}
                  onChange={e => setConfig({
                    ...config,
                    ventas: { ...config.ventas, prefijo: e.target.value }
                  })}
                  className="w-full border p-2.5 rounded-xl text-sm font-mono font-bold outline-none focus:ring-2 focus:ring-blue-500"
                />
                <p className="text-[10px] text-gray-400 mt-0.5">Letras o símbolos iniciales (o dejar en blanco)</p>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-600 uppercase mb-1">
                  Consecutivo Inicial / Actual *
                </label>
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={config.ventas.siguiente_numero}
                  onChange={e => setConfig({
                    ...config,
                    ventas: { ...config.ventas, siguiente_numero: Math.max(1, parseInt(e.target.value) || 1) }
                  })}
                  className="w-full border p-2.5 rounded-xl text-sm font-mono font-black text-blue-700 outline-none focus:ring-2 focus:ring-blue-500"
                />
                <p className="text-[10px] text-gray-400 mt-0.5">Desde qué número empieza a contar</p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 items-center">
              <div>
                <label className="block text-xs font-bold text-gray-600 uppercase mb-1">
                  Relleno de Ceros (Dígitos)
                </label>
                <select
                  value={config.ventas.digitos_relleno}
                  onChange={e => setConfig({
                    ...config,
                    ventas: { ...config.ventas, digitos_relleno: parseInt(e.target.value) }
                  })}
                  className="w-full border p-2.5 rounded-xl bg-gray-50 text-xs font-bold outline-none"
                >
                  <option value="3">3 dígitos (ej: 001)</option>
                  <option value="4">4 dígitos (ej: 0001)</option>
                  <option value="5">5 dígitos (ej: 00001)</option>
                  <option value="6">6 dígitos (ej: 000001)</option>
                  <option value="8">8 dígitos (ej: 00000001)</option>
                </select>
              </div>

              <div className="pt-4">
                <label className="flex items-center gap-2 cursor-pointer text-xs font-bold text-gray-700">
                  <input
                    type="checkbox"
                    checked={!!config.ventas.incluir_prefijo_sucursal}
                    onChange={e => setConfig({
                      ...config,
                      ventas: { ...config.ventas, incluir_prefijo_sucursal: e.target.checked }
                    })}
                    className="rounded text-blue-600"
                  />
                  <span>Usar prefijo propio de cada sucursal en lugar del general (ej: F-0001)</span>
                </label>
              </div>
            </div>

            {/* Muestra previa en vivo */}
            <div className="p-3 bg-gray-50 rounded-xl border border-gray-200 text-xs flex justify-between items-center gap-2">
              <span className="font-bold text-gray-500">
                {config.ventas.incluir_prefijo_sucursal
                  ? 'Ejemplo (se reemplazará el prefijo por el de cada sucursal):'
                  : 'Ejemplo de cómo saldrá la factura:'}
              </span>
              <span className="font-mono text-base font-black text-blue-900 bg-white px-3 py-1 rounded-lg border shadow-xs shrink-0">
                {formatConsecutive(config.ventas)}
              </span>
            </div>
          </div>
        </div>

        {/* BLOQUE 2: CÓDIGOS VISIBLES DE PRODUCTOS Y REPUESTOS */}
        <div className="bg-white p-5 rounded-2xl border border-gray-100 shadow-sm space-y-4">
          <div className="flex items-center justify-between border-b pb-3">
            <h3 className="text-sm font-black text-gray-900 flex items-center gap-2">
              <Package className="text-emerald-600" size={18} />
              2. Códigos Visibles de Productos y Repuestos (SKU)
            </h3>
            <span className="text-[10px] font-mono font-bold bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-md">
              Próximo: {formatConsecutive(config.productos)}
            </span>
          </div>

          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-gray-600 uppercase mb-1">
                  Prefijo / Texto / Símbolo
                </label>
                <input
                  type="text"
                  placeholder="Ej: PROD-, REP#, ART-"
                  value={config.productos.prefijo}
                  onChange={e => setConfig({
                    ...config,
                    productos: { ...config.productos, prefijo: e.target.value }
                  })}
                  className="w-full border p-2.5 rounded-xl text-sm font-mono font-bold outline-none focus:ring-2 focus:ring-emerald-500"
                />
                <p className="text-[10px] text-gray-400 mt-0.5">O déjalo vacío si solo quieres números (ej: 1001)</p>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-600 uppercase mb-1">
                  Consecutivo Inicial / Actual *
                </label>
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={config.productos.siguiente_numero}
                  onChange={e => setConfig({
                    ...config,
                    productos: { ...config.productos, siguiente_numero: Math.max(1, parseInt(e.target.value) || 1) }
                  })}
                  className="w-full border p-2.5 rounded-xl text-sm font-mono font-black text-emerald-700 outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 items-center">
              <div>
                <label className="block text-xs font-bold text-gray-600 uppercase mb-1">
                  Relleno de Ceros (Dígitos)
                </label>
                <select
                  value={config.productos.digitos_relleno}
                  onChange={e => setConfig({
                    ...config,
                    productos: { ...config.productos, digitos_relleno: parseInt(e.target.value) }
                  })}
                  className="w-full border p-2.5 rounded-xl bg-gray-50 text-xs font-bold outline-none"
                >
                  <option value="3">3 dígitos (ej: 001)</option>
                  <option value="4">4 dígitos (ej: 0001)</option>
                  <option value="5">5 dígitos (ej: 00001)</option>
                  <option value="6">6 dígitos (ej: 000001)</option>
                </select>
              </div>

              <div className="pt-4">
                <label className="flex items-center gap-2 cursor-pointer text-xs font-bold text-gray-700">
                  <input
                    type="checkbox"
                    checked={!!config.productos.permitir_edicion_libre}
                    onChange={e => setConfig({
                      ...config,
                      productos: { ...config.productos, permitir_edicion_libre: e.target.checked }
                    })}
                    className="rounded text-emerald-600"
                  />
                  <span>Permitir digitar código libre manual en inventario</span>
                </label>
              </div>
            </div>

            <div className="p-3 bg-gray-50 rounded-xl border border-gray-200 text-xs flex justify-between items-center">
              <span className="font-bold text-gray-500">Ejemplo de código visible generado:</span>
              <span className="font-mono text-base font-black text-emerald-900 bg-white px-3 py-1 rounded-lg border shadow-xs">
                {formatConsecutive(config.productos)}
              </span>
            </div>
          </div>
        </div>

        {/* BLOQUE 3: CÓDIGOS VISIBLES DE SERVICIOS */}
        <div className="bg-white p-5 rounded-2xl border border-gray-100 shadow-sm space-y-4">
          <div className="flex items-center justify-between border-b pb-3">
            <h3 className="text-sm font-black text-gray-900 flex items-center gap-2">
              <Wrench className="text-purple-600" size={18} />
              3. Códigos Visibles de Servicios y Mano de Obra
            </h3>
            <span className="text-[10px] font-mono font-bold bg-purple-100 text-purple-800 px-2 py-0.5 rounded-md">
              Próximo: {formatConsecutive(config.servicios)}
            </span>
          </div>

          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-gray-600 uppercase mb-1">
                  Prefijo / Símbolo
                </label>
                <input
                  type="text"
                  placeholder="Ej: SRV-, MEC#, MO-"
                  value={config.servicios.prefijo}
                  onChange={e => setConfig({
                    ...config,
                    servicios: { ...config.servicios, prefijo: e.target.value }
                  })}
                  className="w-full border p-2.5 rounded-xl text-sm font-mono font-bold outline-none focus:ring-2 focus:ring-purple-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-600 uppercase mb-1">
                  Consecutivo Inicial *
                </label>
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={config.servicios.siguiente_numero}
                  onChange={e => setConfig({
                    ...config,
                    servicios: { ...config.servicios, siguiente_numero: Math.max(1, parseInt(e.target.value) || 1) }
                  })}
                  className="w-full border p-2.5 rounded-xl text-sm font-mono font-black text-purple-700 outline-none focus:ring-2 focus:ring-purple-500"
                />
              </div>
            </div>

            <div className="p-3 bg-gray-50 rounded-xl border border-gray-200 text-xs flex justify-between items-center">
              <span className="font-bold text-gray-500">Ejemplo de código de servicio:</span>
              <span className="font-mono text-base font-black text-purple-900 bg-white px-3 py-1 rounded-lg border shadow-xs">
                {formatConsecutive(config.servicios)}
              </span>
            </div>
          </div>
        </div>

        {/* BLOQUE 4: ÓRDENES DE TRABAJO (TALLER) */}
        <div className="bg-white p-5 rounded-2xl border border-gray-100 shadow-sm space-y-4">
          <div className="flex items-center justify-between border-b pb-3">
            <h3 className="text-sm font-black text-gray-900 flex items-center gap-2">
              <Sparkles className="text-amber-600" size={18} />
              4. Órdenes de Trabajo de Mecánica (Taller)
            </h3>
            <span className="text-[10px] font-mono font-bold bg-amber-100 text-amber-800 px-2 py-0.5 rounded-md">
              Próximo: {formatConsecutive(config.ordenes_taller)}
            </span>
          </div>

          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-gray-600 uppercase mb-1">
                  Prefijo / Símbolo
                </label>
                <input
                  type="text"
                  placeholder="Ej: OT-, ORD#"
                  value={config.ordenes_taller.prefijo}
                  onChange={e => setConfig({
                    ...config,
                    ordenes_taller: { ...config.ordenes_taller, prefijo: e.target.value }
                  })}
                  className="w-full border p-2.5 rounded-xl text-sm font-mono font-bold outline-none focus:ring-2 focus:ring-amber-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-600 uppercase mb-1">
                  Consecutivo Inicial *
                </label>
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={config.ordenes_taller.siguiente_numero}
                  onChange={e => setConfig({
                    ...config,
                    ordenes_taller: { ...config.ordenes_taller, siguiente_numero: Math.max(1, parseInt(e.target.value) || 1) }
                  })}
                  className="w-full border p-2.5 rounded-xl text-sm font-mono font-black text-amber-700 outline-none focus:ring-2 focus:ring-amber-500"
                />
              </div>
            </div>

            <div className="p-3 bg-gray-50 rounded-xl border border-gray-200 text-xs flex justify-between items-center">
              <span className="font-bold text-gray-500">Ejemplo de número de orden:</span>
              <span className="font-mono text-base font-black text-amber-900 bg-white px-3 py-1 rounded-lg border shadow-xs">
                {formatConsecutive(config.ordenes_taller)}
              </span>
            </div>
          </div>
        </div>

        {/* BLOQUE 5: TRASPASOS ENTRE SUCURSALES */}
        <div className="bg-white p-5 rounded-2xl border border-gray-100 shadow-sm space-y-4">
          <div className="flex items-center justify-between border-b pb-3">
            <h3 className="text-sm font-black text-gray-900 flex items-center gap-2">
              <ArrowRightLeft className="text-emerald-600" size={18} />
              5. Traspasos de Inventario entre Sucursales
            </h3>
            <span className="text-[10px] font-mono font-bold bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-md">
              Próximo: {formatConsecutive(config.traspasos)}
            </span>
          </div>

          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-bold text-gray-600 uppercase mb-1">
                  Prefijo / Siglas
                </label>
                <input
                  type="text"
                  placeholder="Ej: TRAS-, T-, o en blanco"
                  value={config.traspasos?.prefijo ?? 'TRAS-'}
                  onChange={e => setConfig({
                    ...config,
                    traspasos: { ...(config.traspasos || DEFAULT_CONSECUTIVOS.traspasos), prefijo: e.target.value }
                  })}
                  className="w-full border p-2.5 rounded-xl text-sm font-mono font-bold outline-none focus:ring-2 focus:ring-emerald-500"
                />
                <p className="text-[10px] text-gray-400 mt-1">Puedes poner TRAS-, T- o dejarlo vacío para sin prefijo</p>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-600 uppercase mb-1">
                  Consecutivo Inicial *
                </label>
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={config.traspasos?.siguiente_numero || 1}
                  onChange={e => setConfig({
                    ...config,
                    traspasos: { ...(config.traspasos || DEFAULT_CONSECUTIVOS.traspasos), siguiente_numero: Math.max(1, parseInt(e.target.value) || 1) }
                  })}
                  className="w-full border p-2.5 rounded-xl text-sm font-mono font-black text-emerald-700 outline-none focus:ring-2 focus:ring-emerald-500"
                />
                <p className="text-[10px] text-gray-400 mt-1">Número correlativo de arranque</p>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-600 uppercase mb-1">
                  Relleno de Ceros
                </label>
                <select
                  value={config.traspasos?.digitos_relleno || 4}
                  onChange={e => setConfig({
                    ...config,
                    traspasos: { ...(config.traspasos || DEFAULT_CONSECUTIVOS.traspasos), digitos_relleno: parseInt(e.target.value) || 4 }
                  })}
                  className="w-full border p-2.5 rounded-xl text-sm font-bold outline-none focus:ring-2 focus:ring-emerald-500 bg-white"
                >
                  <option value={1}>Sin ceros (1, 2, 3...)</option>
                  <option value={2}>2 dígitos (01, 02...)</option>
                  <option value={3}>3 dígitos (001, 002...)</option>
                  <option value={4}>4 dígitos (0001, 0002...)</option>
                  <option value={5}>5 dígitos (00001...)</option>
                </select>
                <p className="text-[10px] text-gray-400 mt-1">Formato visual de numeración</p>
              </div>
            </div>

            <div className="flex items-center gap-2 pt-1">
              <label className="flex items-center gap-2 cursor-pointer text-xs font-bold text-gray-700 select-none">
                <input
                  type="checkbox"
                  checked={config.traspasos?.permitir_edicion_libre !== false}
                  onChange={e => setConfig({
                    ...config,
                    traspasos: { ...(config.traspasos || DEFAULT_CONSECUTIVOS.traspasos), permitir_edicion_libre: e.target.checked }
                  })}
                  className="rounded text-emerald-600 focus:ring-emerald-500"
                />
                Permitir al usuario modificar o personalizar el código al momento de traspasar
              </label>
            </div>

            <div className="p-3 bg-emerald-50/60 rounded-xl border border-emerald-200 text-xs flex justify-between items-center">
              <span className="font-bold text-emerald-900">Ejemplo de número de traspaso generado:</span>
              <span className="font-mono text-base font-black text-emerald-950 bg-white px-3 py-1 rounded-lg border border-emerald-300 shadow-xs">
                {formatConsecutive(config.traspasos || DEFAULT_CONSECUTIVOS.traspasos)}
              </span>
            </div>
          </div>
        </div>

        {/* BLOQUE 6: ÓRDENES DE ENTREGA Y CUSTODIA */}
        <div className="bg-white p-5 rounded-2xl border border-gray-100 shadow-sm space-y-4">
          <div className="flex items-center justify-between border-b pb-3">
            <h3 className="text-sm font-black text-gray-900 flex items-center gap-2">
              <Package className="text-indigo-600" size={18} />
              6. Órdenes de Entrega y Custodia
            </h3>
            <span className="text-[10px] font-mono font-bold bg-indigo-100 text-indigo-800 px-2 py-0.5 rounded-md">
              Próximo: {formatConsecutive(config.entregas || DEFAULT_CONSECUTIVOS.entregas)}
            </span>
          </div>

          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-bold text-gray-600 uppercase mb-1">
                  Prefijo / Siglas
                </label>
                <input
                  type="text"
                  placeholder="Ej: ENT-, E-, o en blanco"
                  value={config.entregas?.prefijo ?? 'ENT-'}
                  onChange={e => setConfig({
                    ...config,
                    entregas: { ...(config.entregas || DEFAULT_CONSECUTIVOS.entregas), prefijo: e.target.value }
                  })}
                  className="w-full border p-2.5 rounded-xl text-sm font-mono font-bold outline-none focus:ring-2 focus:ring-indigo-500"
                />
                <p className="text-[10px] text-gray-400 mt-1">Puedes poner ENT-, E- o dejarlo vacío para sin prefijo</p>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-600 uppercase mb-1">
                  Consecutivo Inicial *
                </label>
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={config.entregas?.siguiente_numero || 1}
                  onChange={e => setConfig({
                    ...config,
                    entregas: { ...(config.entregas || DEFAULT_CONSECUTIVOS.entregas), siguiente_numero: Math.max(1, parseInt(e.target.value) || 1) }
                  })}
                  className="w-full border p-2.5 rounded-xl text-sm font-mono font-black text-indigo-700 outline-none focus:ring-2 focus:ring-indigo-500"
                />
                <p className="text-[10px] text-gray-400 mt-1">Número correlativo de arranque</p>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-600 uppercase mb-1">
                  Relleno de Ceros
                </label>
                <select
                  value={config.entregas?.digitos_relleno || 4}
                  onChange={e => setConfig({
                    ...config,
                    entregas: { ...(config.entregas || DEFAULT_CONSECUTIVOS.entregas), digitos_relleno: parseInt(e.target.value) || 4 }
                  })}
                  className="w-full border p-2.5 rounded-xl text-sm font-bold outline-none focus:ring-2 focus:ring-indigo-500 bg-white"
                >
                  <option value={1}>Sin ceros (1, 2, 3...)</option>
                  <option value={2}>2 dígitos (01, 02...)</option>
                  <option value={3}>3 dígitos (001, 002...)</option>
                  <option value={4}>4 dígitos (0001, 0002...)</option>
                  <option value={5}>5 dígitos (00001...)</option>
                </select>
                <p className="text-[10px] text-gray-400 mt-1">Formato visual de numeración</p>
              </div>
            </div>

            <div className="flex items-center gap-2 pt-1">
              <label className="flex items-center gap-2 cursor-pointer text-xs font-bold text-gray-700 select-none">
                <input
                  type="checkbox"
                  checked={config.entregas?.permitir_edicion_libre !== false}
                  onChange={e => setConfig({
                    ...config,
                    entregas: { ...(config.entregas || DEFAULT_CONSECUTIVOS.entregas), permitir_edicion_libre: e.target.checked }
                  })}
                  className="rounded text-indigo-600 focus:ring-indigo-500"
                />
                Permitir al usuario modificar o personalizar el código al momento de registrar entrega
              </label>
            </div>

            <div className="p-3 bg-indigo-50/60 rounded-xl border border-indigo-200 text-xs flex justify-between items-center">
              <span className="font-bold text-indigo-900">Ejemplo de número de entrega generado:</span>
              <span className="font-mono text-base font-black text-indigo-950 bg-white px-3 py-1 rounded-lg border border-indigo-300 shadow-xs">
                {formatConsecutive(config.entregas || DEFAULT_CONSECUTIVOS.entregas)}
              </span>
            </div>
          </div>
        </div>

      </div>

      {/* HERRAMIENTA SUPERADMIN: NORMALIZAR FOLIOS HISTÓRICOS DE FACTURAS (F-FAC-XXXX → F-XXXX / M-XXXX) */}
      {isSuperAdmin && APP_FEATURE_FLAGS.SHOW_DEV_TOOLS && (
        <div className="bg-white p-5 rounded-2xl border-2 border-amber-200 shadow-sm space-y-4">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 border-b border-amber-100 pb-3">
            <div>
              <h3 className="text-sm sm:text-base font-black text-gray-900 flex items-center gap-2">
                <Sparkles className="text-amber-600" size={18} />
                Normalizar Folios Históricos de Facturas (F-XXXX / M-XXXX)
              </h3>
              <p className="text-xs text-gray-500 mt-0.5">
                Renombra facturas antiguas como <code className="font-mono bg-gray-100 px-1 rounded">F-FAC-0103</code> al prefijo exacto de cada sucursal (<code className="font-mono bg-gray-100 px-1 rounded">F-0103</code>, <code className="font-mono bg-gray-100 px-1 rounded">M-XXXX</code>) actualizando todas sus referencias en una sola operación atómica.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleAnalyzeFolios}
                disabled={analyzingFolios || applyingFolios}
                className="px-4 py-2 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-900 text-xs font-black transition-colors cursor-pointer disabled:opacity-50"
              >
                {analyzingFolios ? 'Analizando...' : 'Analizar y Ver Vista Previa'}
              </button>
              {migrationPlan && migrationPlan.mappings.length > 0 && (
                <button
                  type="button"
                  onClick={handleApplyFolios}
                  disabled={applyingFolios || analyzingFolios}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black shadow-sm transition-colors cursor-pointer disabled:opacity-50"
                >
                  {applyingFolios ? 'Aplicando...' : `Aplicar (${migrationPlan.mappings.length} facturas)`}
                </button>
              )}
            </div>
          </div>

          {migrationPlan && (
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                {Object.entries(migrationPlan.countsByCollection)
                  .filter(([, count]) => count > 0)
                  .map(([col, count]) => (
                    <div key={col} className="bg-gray-50 border border-gray-200 rounded-xl p-2 text-center">
                      <span className="block font-black text-base text-blue-700">{count}</span>
                      <span className="text-[10px] font-bold text-gray-500 uppercase">{col.replace(/_/g, ' ')}</span>
                    </div>
                  ))}
              </div>

              {migrationPlan.conflicts.length > 0 && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 space-y-1">
                  <div className="font-black flex items-center gap-1.5">
                    <AlertCircle size={15} /> {migrationPlan.conflicts.length} conflicto(s) detectado(s) (omitidos por seguridad):
                  </div>
                  {migrationPlan.conflicts.slice(0, 10).map((c) => (
                    <div key={c.saleId} className="font-mono text-[11px]">
                      {c.oldFolio} → {c.newFolio}: {c.razon}
                    </div>
                  ))}
                </div>
              )}

              {migrationPlan.mappings.length === 0 ? (
                <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-800 font-bold flex items-center gap-2">
                  <CheckCircle2 size={16} /> No hay facturas pendientes por normalizar. Todos los folios ya están limpios.
                </div>
              ) : (
                <div className="max-h-64 overflow-y-auto border border-gray-200 rounded-xl">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-gray-50 text-gray-500 font-bold uppercase text-[10px] sticky top-0">
                      <tr>
                        <th className="px-3 py-2">Sucursal</th>
                        <th className="px-3 py-2">Folio Actual</th>
                        <th className="px-3 py-2">Nuevo Folio</th>
                        <th className="px-3 py-2">Cliente</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {migrationPlan.mappings.map((m) => (
                        <tr key={m.saleId} className="hover:bg-amber-50/40">
                          <td className="px-3 py-1.5 font-mono font-bold text-gray-600">{m.sucursal}</td>
                          <td className="px-3 py-1.5 font-mono text-rose-600 line-through">{m.oldFolio}</td>
                          <td className="px-3 py-1.5 font-mono font-black text-emerald-700">{m.newFolio}</td>
                          <td className="px-3 py-1.5 text-gray-700 truncate max-w-xs">{m.cliente}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      )}

    </div>
  );
}
