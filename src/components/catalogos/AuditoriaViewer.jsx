import React, { useState, useEffect, useMemo } from 'react';
import { ref, onValue } from 'firebase/database';
import { rtdb } from '../../firebase';
import { ShieldCheck, Search, Building2, ChevronDown, ChevronUp, Lock } from 'lucide-react';
import {
  getLocalDateKey, getOffsetDateKey, matchesDateFilter, formatDateTimeNI, formatSucursalLabel, formatSucursalShort
} from '../../utils/dateUtils';

const ACTION_BADGE_STYLES = {
  ANULAR_FACTURA: 'bg-rose-100 text-rose-800 border-rose-200',
  ANULACION_FACTURA_POS: 'bg-rose-100 text-rose-800 border-rose-200',
  ANULAR_COMPRA: 'bg-orange-100 text-orange-800 border-orange-200',
  CANCELAR_OT: 'bg-amber-100 text-amber-800 border-amber-200',
  DEVOLUCION_PRODUCTO: 'bg-amber-100 text-amber-900 border-amber-200',
  ELIMINAR_ASIENTO_CONTABLE: 'bg-rose-100 text-rose-800 border-rose-200',
  ELIMINAR_SALIDA_CAJA: 'bg-rose-100 text-rose-800 border-rose-200',
  ELIMINAR_TURNO_VACIO: 'bg-slate-200 text-slate-800 border-slate-300',
  ELIMINAR_DEUDA_EMPLEADO: 'bg-purple-100 text-purple-800 border-purple-200',
  ELIMINAR_PLANILLA: 'bg-purple-100 text-purple-800 border-purple-200',
  ELIMINAR_CXC_MANUAL: 'bg-rose-100 text-rose-800 border-rose-200',
  ELIMINAR_CXP_MANUAL: 'bg-rose-100 text-rose-800 border-rose-200',
  DESACTIVAR_PRODUCTO: 'bg-blue-100 text-blue-800 border-blue-200',
  ELIMINAR_PRODUCTO: 'bg-rose-100 text-rose-800 border-rose-200',
  DESACTIVAR_SERVICIO: 'bg-blue-100 text-blue-800 border-blue-200',
  ELIMINAR_SERVICIO: 'bg-rose-100 text-rose-800 border-rose-200',
  DESACTIVAR_CAJA: 'bg-blue-100 text-blue-800 border-blue-200',
  ELIMINAR_CAJA: 'bg-rose-100 text-rose-800 border-rose-200'
};

export default function AuditoriaViewer() {
  const [logs, setLogs] = useState([]);
  const [sucursales, setSucursales] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filtroModulo, setFiltroModulo] = useState('Todos');
  const [filtroSucursal, setFiltroSucursal] = useState('Todas');
  const [filtroPeriodo, setFiltroPeriodo] = useState('todo');
  const [fechaEspecifica, setFechaEspecifica] = useState(() => getLocalDateKey());
  const [fechaDesde, setFechaDesde] = useState(() => getOffsetDateKey(-6));
  const [fechaHasta, setFechaHasta] = useState(() => getLocalDateKey());
  const [expandedId, setExpandedId] = useState(null);

  useEffect(() => {
    const unsubLogs = onValue(ref(rtdb, 'auditoria_sistema'), (snap) => {
      if (snap.exists()) {
        const list = Object.entries(snap.val())
          .map(([id, v]) => ({ id, ...v }))
          .sort((a, b) => new Date(b.fecha || 0) - new Date(a.fecha || 0));
        setLogs(list);
      } else {
        setLogs([]);
      }
      setLoading(false);
    }, () => setLoading(false));

    const unsubSuc = onValue(ref(rtdb, 'configuracion/sucursales'), (snap) => {
      setSucursales(
        snap.exists() ? Object.entries(snap.val()).map(([id, v]) => ({ id, ...v })) : []
      );
    });

    return () => {
      unsubLogs();
      unsubSuc();
    };
  }, []);

  const modulosDisponibles = useMemo(() => {
    return Array.from(new Set(logs.map((l) => l.modulo).filter(Boolean))).sort();
  }, [logs]);

  const dateFilterParams = {
    periodo: filtroPeriodo,
    fechaEspecifica,
    fechaDesde,
    fechaHasta
  };

  const filtered = useMemo(() => {
    return logs.filter((l) => {
      if (filtroModulo !== 'Todos' && l.modulo !== filtroModulo) return false;
      if (filtroSucursal !== 'Todas' && (l.sucursal || 'SUC-01') !== filtroSucursal) return false;
      if (!matchesDateFilter(l.fecha, dateFilterParams)) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        const text = `${l.accion || ''} ${l.modulo || ''} ${l.referencia || ''} ${l.usuario || ''} ${l.autorizado_por || ''} ${l.motivo || ''} ${l.resumen || ''}`.toLowerCase();
        if (!text.includes(q)) return false;
      }
      return true;
    });
  }, [logs, filtroModulo, filtroSucursal, filtroPeriodo, fechaEspecifica, fechaDesde, fechaHasta, search]);

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-gray-100 pb-4">
        <div>
          <h2 className="text-lg font-black text-gray-800 flex items-center gap-2">
            <ShieldCheck className="text-emerald-600" size={20} />
            Bitácora Inmutable de Auditoría
          </h2>
          <p className="text-xs text-gray-500 mt-0.5">
            Registro histórico de solo lectura de anulaciones, eliminaciones, desactivaciones y autorizaciones sensibles.
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 text-[11px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 px-3 py-1 rounded-full self-start sm:self-auto">
          <Lock size={12} /> Solo lectura • {filtered.length} evento(s)
        </span>
      </div>

      {/* Barra de filtros */}
      <div className="bg-gray-50/70 p-3 rounded-2xl border border-gray-200 flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <input
            type="text"
            placeholder="Buscar folio, usuario, motivo o acción..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-gray-200 rounded-xl outline-none focus:ring-2 focus:ring-blue-500"
          />
          <Search size={14} className="absolute left-3 top-2.5 text-gray-400" />
        </div>

        <select
          value={filtroModulo}
          onChange={(e) => setFiltroModulo(e.target.value)}
          className="px-2.5 py-2 text-xs font-bold bg-white border border-gray-200 rounded-xl outline-none"
        >
          <option value="Todos">Todos los Módulos</option>
          {modulosDisponibles.map((m) => (
            <option key={m} value={m}>{m}</option>
          ))}
        </select>

        <select
          value={filtroSucursal}
          onChange={(e) => setFiltroSucursal(e.target.value)}
          className="px-2.5 py-2 text-xs font-bold bg-white border border-gray-200 rounded-xl outline-none"
        >
          <option value="Todas">Todas las Sedes</option>
          <option value="GLOBAL">Global (Catálogo)</option>
          {sucursales.map((s) => (
            <option key={s.id} value={s.id}>{formatSucursalLabel(s.id, sucursales)}</option>
          ))}
        </select>

        <select
          value={filtroPeriodo}
          onChange={(e) => setFiltroPeriodo(e.target.value)}
          className="px-2.5 py-2 text-xs font-bold bg-white border border-gray-200 rounded-xl outline-none"
        >
          <option value="todo">Todo el Histórico</option>
          <option value="hoy">Hoy</option>
          <option value="ayer">Ayer</option>
          <option value="semana">Últimos 7 días</option>
          <option value="mes">Este Mes</option>
          <option value="fecha">Fecha Específica</option>
          <option value="rango">Rango de Fechas</option>
        </select>

        {filtroPeriodo === 'fecha' && (
          <input
            type="date"
            value={fechaEspecifica}
            onChange={(e) => setFechaEspecifica(e.target.value)}
            className="px-2.5 py-2 text-xs font-bold bg-white border border-gray-200 rounded-xl outline-none"
          />
        )}

        {filtroPeriodo === 'rango' && (
          <div className="flex items-center gap-1.5">
            <input
              type="date"
              value={fechaDesde}
              onChange={(e) => setFechaDesde(e.target.value)}
              className="px-2 py-2 text-xs font-bold bg-white border border-gray-200 rounded-xl outline-none"
            />
            <span className="text-xs text-gray-400">a</span>
            <input
              type="date"
              value={fechaHasta}
              onChange={(e) => setFechaHasta(e.target.value)}
              className="px-2 py-2 text-xs font-bold bg-white border border-gray-200 rounded-xl outline-none"
            />
          </div>
        )}
      </div>

      {/* Lista responsiva */}
      {loading ? (
        <div className="p-8 text-center text-gray-400 text-sm">Cargando bitácora de auditoría...</div>
      ) : filtered.length === 0 ? (
        <div className="p-8 text-center text-gray-400 text-sm bg-gray-50 rounded-2xl border border-gray-200">
          No hay eventos de auditoría registrados para los filtros seleccionados.
        </div>
      ) : (
        <div className="space-y-2.5">
          {filtered.map((ev) => {
            const badgeStyle = ACTION_BADGE_STYLES[ev.accion] || 'bg-gray-100 text-gray-700 border-gray-200';
            const isExpanded = expandedId === ev.id;
            const hasSnapshot = ev.snapshot_antes && typeof ev.snapshot_antes === 'object';

            return (
              <div
                key={ev.id}
                className="bg-white border border-gray-200 rounded-2xl p-3.5 sm:p-4 shadow-2xs hover:border-blue-200 transition-colors"
              >
                <div className="flex flex-col md:flex-row md:items-start justify-between gap-2.5">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full border ${badgeStyle}`}>
                        {String(ev.accion || 'ACCION').replace(/_/g, ' ')}
                      </span>
                      <span className="text-[10px] font-bold bg-slate-100 text-slate-700 px-2 py-0.5 rounded">
                        {ev.modulo || 'Sistema'}
                      </span>
                      {ev.referencia && (
                        <span className="font-mono text-[11px] font-bold text-blue-700 bg-blue-50 border border-blue-100 px-2 py-0.5 rounded">
                          {ev.referencia}
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold text-gray-600 bg-gray-100 px-2 py-0.5 rounded">
                        <Building2 size={10} />
                        {ev.sucursal === 'GLOBAL' ? 'GLOBAL' : formatSucursalShort(ev.sucursal, sucursales)}
                      </span>
                    </div>

                    {ev.resumen && (
                      <p className="text-xs text-gray-800 font-medium leading-snug break-words">
                        {ev.resumen}
                      </p>
                    )}

                    {ev.motivo && (
                      <p className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200/80 rounded-lg px-2.5 py-1 leading-snug break-words">
                        <strong>Motivo:</strong> {ev.motivo}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-gray-500">
                      <span>📅 {formatDateTimeNI(ev.fecha)}</span>
                      <span>👤 <strong>{ev.usuario || 'Sistema'}</strong></span>
                      {ev.autorizado_por && (
                        <span>🛡️ Aut: <strong>{ev.autorizado_por}</strong>{ev.autorizado_por_rol ? ` (${ev.autorizado_por_rol})` : ''}</span>
                      )}
                    </div>
                  </div>

                  <div className="flex md:flex-col items-center md:items-end justify-between gap-2 shrink-0">
                    {Number(ev.monto || 0) > 0 && (
                      <span className="font-mono font-black text-sm text-gray-900">
                        C$ {Number(ev.monto).toLocaleString('es-NI', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </span>
                    )}
                    {hasSnapshot && (
                      <button
                        type="button"
                        onClick={() => setExpandedId(isExpanded ? null : ev.id)}
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-600 hover:text-blue-800 bg-blue-50 hover:bg-blue-100 px-2.5 py-1 rounded-lg cursor-pointer"
                      >
                        {isExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                        {isExpanded ? 'Ocultar detalle' : 'Ver detalle'}
                      </button>
                    )}
                  </div>
                </div>

                {isExpanded && hasSnapshot && (
                  <pre className="mt-3 p-3 bg-slate-900 text-slate-100 rounded-xl text-[11px] font-mono overflow-x-auto max-h-56 whitespace-pre-wrap break-words">
                    {JSON.stringify(ev.snapshot_antes, null, 2)}
                  </pre>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
