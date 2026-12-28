import React, { useState, useEffect } from 'react';
import { ref, onValue, set } from 'firebase/database';
import { rtdb } from '../../firebase';
import {
  Globe, Save, Eye, EyeOff, Package, Wrench, MessageCircle,
  ShoppingCart, Building2, ExternalLink, CheckCircle2, Tag
} from 'lucide-react';
import toast from 'react-hot-toast';
import { logSystemAudit } from '../../utils/integrityService';

export const DEFAULT_TIENDA_CONFIG = {
  mostrar_precios: false,
  mostrar_precios_servicios: false,
  mostrar_existencia: 'disponible_agotado', // 'disponible_agotado' | 'oculto' | 'cantidad_exacta'
  mostrar_filtro_solo_stock: true,
  mostrar_servicios: true,
  mostrar_mano_obra: true,
  mostrar_boton_whatsapp: true,
  mostrar_sucursales: true,
  permitir_pedido_carrito: true,
  texto_precio_oculto: 'Consultar precio'
};

const EXISTENCIA_OPTIONS = [
  {
    value: 'disponible_agotado',
    title: 'Mostrar "Disponible / Agotado"',
    desc: 'Indica únicamente si hay existencia o está agotado sin revelar cantidades de bodega.'
  },
  {
    value: 'oculto',
    title: 'Ocultar Existencia por Completo',
    desc: 'No muestra etiquetas de stock ni disponibilidad en tarjetas, detalles ni filtros.'
  },
  {
    value: 'cantidad_exacta',
    title: 'Mostrar Cantidad Exacta',
    desc: 'Muestra al público el número exacto de unidades disponibles en cada sucursal.'
  }
];

export default function TiendaOnlineManager({ user }) {
  const [config, setConfig] = useState(DEFAULT_TIENDA_CONFIG);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const cfgRef = ref(rtdb, 'configuracion/tienda_online');
    const unsub = onValue(cfgRef, (snap) => {
      if (snap.exists()) {
        setConfig({ ...DEFAULT_TIENDA_CONFIG, ...snap.val() });
      } else {
        setConfig({ ...DEFAULT_TIENDA_CONFIG });
      }
    });
    return () => unsub();
  }, []);

  const persistConfig = async (nextConfig, silent = false) => {
    setSaving(true);
    try {
      await set(ref(rtdb, 'configuracion/tienda_online'), {
        ...nextConfig,
        texto_precio_oculto: (nextConfig.texto_precio_oculto || 'Consultar precio').trim(),
        actualizado_por: user?.nombre_completo || 'SuperAdmin',
        actualizado_en: new Date().toISOString()
      });
      await logSystemAudit({
        modulo: 'Configuración',
        accion: 'ACTUALIZAR_TIENDA_ONLINE',
        referencia: 'configuracion/tienda_online',
        sucursal: 'GLOBAL',
        usuario: user?.nombre_completo || user?.usuario || 'SuperAdmin',
        resumen: `Tienda Online: precios=${!!nextConfig.mostrar_precios}, stock=${nextConfig.modo_existencias || 'disponibilidad'}, servicios=${!!nextConfig.mostrar_servicios}, whatsapp=${!!nextConfig.mostrar_boton_whatsapp}.`
      }).catch(() => {});
      if (!silent) {
        toast.success('Opciones de Tienda Online guardadas');
      } else {
        toast.success('Preferencia aplicada en vivo en Tienda Online', { id: 'tienda_toggle' });
      }
    } catch (err) {
      toast.error('Error al guardar configuración: ' + err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = (key) => {
    if (saving) return;
    const next = { ...config, [key]: !config[key] };
    setConfig(next);
    persistConfig(next, true);
  };

  const handleSaveSubmit = (e) => {
    e.preventDefault();
    persistConfig(config, false);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-gray-100 pb-4">
        <div>
          <h2 className="text-lg font-black text-gray-800 flex items-center gap-2">
            <Globe className="text-indigo-600" size={20} />
            Visibilidad y Opciones de Tienda Online (Pública)
          </h2>
          <p className="text-xs text-gray-500 mt-0.5">
            Define exactamente qué información ven los clientes en el catálogo público en línea. Los cambios aplican en tiempo real.
          </p>
        </div>

        <a
          href="/"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-xs font-black transition-all shrink-0"
        >
          <ExternalLink size={14} />
          Abrir Tienda Pública
        </a>
      </div>

      <form onSubmit={handleSaveSubmit} className="space-y-6">
        {/* SECCIÓN 1: VISIBILIDAD DE PRECIOS */}
        <div className="bg-slate-50/80 border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="flex items-center gap-2 border-b border-slate-200 pb-2">
            <Tag size={16} className="text-blue-600" />
            <h3 className="text-xs font-black uppercase tracking-wider text-slate-800">
              Control de Precios en Catálogo Público
            </h3>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <label className="flex items-start justify-between gap-3 p-3.5 bg-white rounded-xl border border-slate-200 cursor-pointer select-none">
              <div className="space-y-0.5">
                <div className="text-xs font-black text-gray-900 flex items-center gap-1.5">
                  {config.mostrar_precios ? <Eye size={14} className="text-emerald-600" /> : <EyeOff size={14} className="text-amber-600" />}
                  Mostrar Precios de Productos
                </div>
                <p className="text-[11px] text-gray-500 leading-snug">
                  Si se desactiva, el público verá la leyenda de consulta en lugar de precios en tarjetas, detalles, carrito y WhatsApp.
                </p>
              </div>
              <input
                type="checkbox"
                checked={Boolean(config.mostrar_precios)}
                onChange={() => handleToggle('mostrar_precios')}
                className="w-5 h-5 mt-0.5 accent-blue-600 cursor-pointer shrink-0"
              />
            </label>

            <label className="flex items-start justify-between gap-3 p-3.5 bg-white rounded-xl border border-slate-200 cursor-pointer select-none">
              <div className="space-y-0.5">
                <div className="text-xs font-black text-gray-900 flex items-center gap-1.5">
                  <Wrench size={14} className="text-indigo-600" />
                  Mostrar Precios de Servicios de Taller
                </div>
                <p className="text-[11px] text-gray-500 leading-snug">
                  Muestra u oculta el monto referencial de mano de obra en la sección de Servicios de Taller.
                </p>
              </div>
              <input
                type="checkbox"
                checked={Boolean(config.mostrar_precios_servicios)}
                onChange={() => handleToggle('mostrar_precios_servicios')}
                className="w-5 h-5 mt-0.5 accent-blue-600 cursor-pointer shrink-0"
              />
            </label>
          </div>

          {!config.mostrar_precios && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center gap-3">
              <div className="flex-1">
                <label className="block text-[11px] font-black text-amber-900 uppercase mb-1">
                  Texto mostrado cuando el precio está oculto
                </label>
                <input
                  type="text"
                  value={config.texto_precio_oculto || ''}
                  onChange={(e) => setConfig({ ...config, texto_precio_oculto: e.target.value })}
                  placeholder="Consultar precio"
                  className="w-full sm:max-w-sm bg-white border border-amber-300 rounded-xl px-3 py-2 text-xs font-bold text-gray-800 outline-none focus:border-blue-500"
                />
              </div>
              <span className="text-[11px] text-amber-800 font-medium">
                Los precios permanecen ocultos al público hasta que actives la casilla de arriba.
              </span>
            </div>
          )}
        </div>

        {/* SECCIÓN 2: VISIBILIDAD DE EXISTENCIAS */}
        <div className="bg-slate-50/80 border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="flex items-center gap-2 border-b border-slate-200 pb-2">
            <Package size={16} className="text-emerald-600" />
            <h3 className="text-xs font-black uppercase tracking-wider text-slate-800">
              Visualización de Existencias / Stock
            </h3>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {EXISTENCIA_OPTIONS.map((opt) => {
              const selected = (config.mostrar_existencia || 'disponible_agotado') === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => {
                    const next = { ...config, mostrar_existencia: opt.value };
                    setConfig(next);
                    persistConfig(next, true);
                  }}
                  className={`p-3.5 rounded-xl border-2 text-left transition-all cursor-pointer flex flex-col justify-between gap-2 ${
                    selected
                      ? 'bg-blue-50/80 border-blue-600 shadow-xs'
                      : 'bg-white border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className={`text-xs font-black ${selected ? 'text-blue-950' : 'text-gray-800'}`}>
                      {opt.title}
                    </span>
                    {selected && <CheckCircle2 size={16} className="text-blue-600 shrink-0" />}
                  </div>
                  <p className="text-[11px] text-gray-500 leading-snug">{opt.desc}</p>
                </button>
              );
            })}
          </div>

          <label className="flex items-center gap-2.5 p-3 bg-white rounded-xl border border-slate-200 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={config.mostrar_filtro_solo_stock !== false}
              onChange={() => handleToggle('mostrar_filtro_solo_stock')}
              disabled={config.mostrar_existencia === 'oculto'}
              className="w-4 h-4 accent-blue-600 cursor-pointer"
            />
            <span className="text-xs font-bold text-gray-700">
              Mostrar filtro "Solo con stock disponible" en la barra de búsqueda pública
            </span>
          </label>
        </div>

        {/* SECCIÓN 3: ELEMENTOS Y CANALES DE INTERACCIÓN */}
        <div className="bg-slate-50/80 border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
          <h3 className="text-xs font-black uppercase tracking-wider text-slate-800 border-b border-slate-200 pb-2">
            Módulos y Botones Visibles al Público
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="flex items-center justify-between gap-3 p-3 bg-white rounded-xl border border-slate-200 cursor-pointer select-none">
              <div className="flex items-center gap-2.5">
                <Wrench size={16} className="text-blue-600 shrink-0" />
                <div>
                  <div className="text-xs font-black text-gray-800">Sección Servicios de Taller</div>
                  <div className="text-[11px] text-gray-500">Catálogo de mano de obra mecánica</div>
                </div>
              </div>
              <input
                type="checkbox"
                checked={config.mostrar_servicios !== false}
                onChange={() => handleToggle('mostrar_servicios')}
                className="w-4 h-4 accent-blue-600 cursor-pointer"
              />
            </label>

            <label className="flex items-center justify-between gap-3 p-3 bg-white rounded-xl border border-slate-200 cursor-pointer select-none">
              <div className="flex items-center gap-2.5">
                <Wrench size={16} className="text-amber-600 shrink-0" />
                <div>
                  <div className="text-xs font-black text-gray-800">Opción de Instalación en Piezas</div>
                  <div className="text-[11px] text-gray-500">Etiqueta de mano de obra vinculada por repuesto</div>
                </div>
              </div>
              <input
                type="checkbox"
                checked={config.mostrar_mano_obra !== false}
                onChange={() => handleToggle('mostrar_mano_obra')}
                className="w-4 h-4 accent-blue-600 cursor-pointer"
              />
            </label>

            <label className="flex items-center justify-between gap-3 p-3 bg-white rounded-xl border border-slate-200 cursor-pointer select-none">
              <div className="flex items-center gap-2.5">
                <ShoppingCart size={16} className="text-indigo-600 shrink-0" />
                <div>
                  <div className="text-xs font-black text-gray-800">Carrito / Armar Pedido Online</div>
                  <div className="text-[11px] text-gray-500">Permite agregar artículos y enviar lista de pedido</div>
                </div>
              </div>
              <input
                type="checkbox"
                checked={config.permitir_pedido_carrito !== false}
                onChange={() => handleToggle('permitir_pedido_carrito')}
                className="w-4 h-4 accent-blue-600 cursor-pointer"
              />
            </label>

            <label className="flex items-center justify-between gap-3 p-3 bg-white rounded-xl border border-slate-200 cursor-pointer select-none">
              <div className="flex items-center gap-2.5">
                <MessageCircle size={16} className="text-emerald-600 shrink-0" />
                <div>
                  <div className="text-xs font-black text-gray-800">Botón Rápido de WhatsApp por Artículo</div>
                  <div className="text-[11px] text-gray-500">Permite consultar directo sobre cada repuesto</div>
                </div>
              </div>
              <input
                type="checkbox"
                checked={config.mostrar_boton_whatsapp !== false}
                onChange={() => handleToggle('mostrar_boton_whatsapp')}
                className="w-4 h-4 accent-blue-600 cursor-pointer"
              />
            </label>

            <label className="flex items-center justify-between gap-3 p-3 bg-white rounded-xl border border-slate-200 cursor-pointer select-none sm:col-span-2">
              <div className="flex items-center gap-2.5">
                <Building2 size={16} className="text-slate-600 shrink-0" />
                <div>
                  <div className="text-xs font-black text-gray-800">Mostrar Sección de Sucursales y Direcciones</div>
                  <div className="text-[11px] text-gray-500">Tarjetas con ubicación y botón de sede en el pie de tienda</div>
                </div>
              </div>
              <input
                type="checkbox"
                checked={config.mostrar_sucursales !== false}
                onChange={() => handleToggle('mostrar_sucursales')}
                className="w-4 h-4 accent-blue-600 cursor-pointer"
              />
            </label>
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white px-6 py-2.5 rounded-xl font-bold text-sm flex items-center gap-2 shadow-md shadow-blue-200 cursor-pointer"
          >
            <Save size={16} />
            {saving ? 'Guardando...' : 'Guardar Opciones de Tienda'}
          </button>
        </div>
      </form>
    </div>
  );
}
