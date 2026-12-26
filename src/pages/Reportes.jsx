import React, { useState, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ref, onValue, remove } from 'firebase/database';
import { rtdb } from '../firebase';
import { BarChart2, DollarSign, ShoppingBag, Calendar, FileText, Lock, Printer, ArrowUpRight, CheckCircle2, AlertTriangle, Eye, X, Store, Trash2, Search, Users, RefreshCw } from 'lucide-react';
import { useReactToPrint } from 'react-to-print';
import toast from 'react-hot-toast';
import CashTicketPrinter from '../components/CashTicketPrinter';
import ReporteGerencialCajas from '../components/reportes/ReporteGerencialCajas';
import ReporteEmpleadosDeudas from '../components/reportes/ReporteEmpleadosDeudas';
import CashShiftAuditModal from '../components/reportes/CashShiftAuditModal';
import { useAuth } from '../context/AuthContext';
import { reverseAndDeleteSale, validateTurnoDeletion, logSystemAudit } from '../utils/integrityService';
import { useConfirm } from '../context/ConfirmContext';
import { getLocalDateKey, getOffsetDateKey, getDocBranch, matchesDateFilter, getPeriodLabel, getSaleBreakdown, formatSucursalLabel, formatSucursalShort, formatDateNI, formatTimeNI, formatDateTimeNI } from '../utils/dateUtils';
import { normalizePaymentMethod, recalculateTurnoTotals, mergeTurnoMovements } from '../utils/cashTurnoService';
import ModuleStatusBar from '../components/ui/ModuleStatusBar';

const VALID_REPORTES_TABS = ['gerencial', 'ventas', 'cierres', 'empleados'];

export default function Reportes() {
  const { user } = useAuth();
  const { confirm, confirmWithReason } = useConfirm();
  const [searchParams, setSearchParams] = useSearchParams();
  const isAdminOrSuper = user?.rol === 'SuperAdmin' || user?.rol === 'Administrador';
  const isSuperAdmin = user?.rol === 'SuperAdmin';
  const [showAnuladas, setShowAnuladas] = useState(false);
  const [activeTab, setActiveTab] = useState(() => {
    const t = searchParams.get('tab');
    return t && VALID_REPORTES_TABS.includes(t) ? t : 'gerencial';
  }); // 'gerencial' | 'ventas' | 'cierres' | 'empleados'

  useEffect(() => {
    const t = searchParams.get('tab');
    const resolved = t && VALID_REPORTES_TABS.includes(t) ? t : 'gerencial';
    if (resolved !== activeTab) setActiveTab(resolved);
  }, [searchParams]);

  const handleTabChange = (nextTab) => {
    setActiveTab(nextTab);
    if (nextTab === 'gerencial') {
      setSearchParams({}, { replace: true });
    } else {
      setSearchParams({ tab: nextTab }, { replace: true });
    }
  };
  const [ventas, setVentas] = useState([]);
  const [turnos, setTurnos] = useState([]);
  const [movimientosCaja, setMovimientosCaja] = useState([]);
  const [sucursalesList, setSucursalesList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filtroSucursal, setFiltroSucursal] = useState('Todas');
  const [filtroCajero, setFiltroCajero] = useState('Todos');
  const [filtroFechaModo, setFiltroFechaModo] = useState('todas'); // 'todas' | 'hoy' | 'ayer' | 'fecha' | 'rango' | 'semana' | 'mes' | 'año'
  const [fechaEspecifica, setFechaEspecifica] = useState(() => getLocalDateKey());
  const [fechaDesde, setFechaDesde] = useState(() => getOffsetDateKey(-6));
  const [fechaHasta, setFechaHasta] = useState(() => getLocalDateKey());
  const [searchVentas, setSearchVentas] = useState('');

  // Para reimprimir acta de cierre y auditar movimientos de un turno
  const [selectedTurnoPrint, setSelectedTurnoPrint] = useState(null);
  const [selectedTurnoAudit, setSelectedTurnoAudit] = useState(null);
  const printRef = useRef();
  const handlePrint = useReactToPrint({
    contentRef: printRef,
    documentTitle: `Acta_Cierre_${selectedTurnoPrint?.numero_turno || 'POS'}`,
    pageStyle: `@page { size: 80mm auto; margin: 0; } @media print { body { -webkit-print-color-adjust: exact; } .no-print, button { display: none !important; } }`
  });

  const handleDeleteVenta = async (venta) => {
    if (!isAdminOrSuper) {
      return toast.error('Solo un Administrador o SuperAdmin puede anular facturas.');
    }
    if (venta.estado === 'Anulada') {
      return toast.error('Esta factura ya está anulada.');
    }
    const num = venta.numero_factura || venta.id;
    const motivo = await confirmWithReason({
      title: `¿Anular Factura ${num}?`,
      message: `La factura quedará marcada como ANULADA (conservando su folio para auditoría) y se ejecutará la reversión completa:\n• Devolverá únicamente el stock no devuelto previamente a bodega\n• Registrará la entrada por anulación en Kardex\n• Eliminará la CxC, Deuda de Empleado o Custodia vinculada y cancelará la OT\n• Revertirá el ingreso neto del turno de caja o cuenta bancaria.`,
      confirmText: 'Sí, Anular Factura',
      cancelText: 'Cancelar',
      isDanger: true,
      reasonLabel: 'Motivo de anulación obligatorio',
      reasonPlaceholder: 'Ej: Factura duplicada, error de cliente, venta cancelada...'
    });
    if (!motivo) return;
    const toastId = toast.loading(`Anulando factura ${num} y revirtiendo registros...`);
    try {
      await reverseAndDeleteSale(venta, user?.nombre_completo || user?.usuario || 'Administrador', motivo);
      toast.success(`Factura ${num} anulada (historial conservado y saldos revertidos)`, { id: toastId });
    } catch (err) {
      toast.error('Error al anular factura: ' + err.message, { id: toastId });
    }
  };

  const handleDeleteTurno = async (turno) => {
    if (!isSuperAdmin) {
      return toast.error('Solo el SuperAdministrador puede eliminar turnos vacíos.');
    }
    const val = await validateTurnoDeletion(turno);
    if (!val.canDelete) {
      return toast.error(val.message, { duration: 6000 });
    }
    const num = turno.numero_turno || turno.id;
    const motivo = await confirmWithReason({
      title: `¿Eliminar Turno Vacío ${num}?`,
      message: `Este turno no tiene facturas ni salidas asociadas. Se registrará esta eliminación en la Bitácora de Auditoría.`,
      confirmText: 'Sí, Eliminar Turno',
      cancelText: 'Cancelar',
      isDanger: true
    });
    if (!motivo) return;
    try {
      await remove(ref(rtdb, `turnos_caja/${turno.id}`));
      await logSystemAudit({
        modulo: 'Caja POS',
        accion: 'ELIMINAR_TURNO_VACIO',
        entidadId: turno.id,
        referencia: num,
        sucursal: getDocBranch(turno),
        usuario: user?.nombre_completo || 'SuperAdmin',
        motivo,
        resumen: `Turno vacío ${num} eliminado.`
      });
      toast.success(`Turno ${num} eliminado y auditado correctamente`);
    } catch (err) {
      toast.error('Error al eliminar turno: ' + err.message);
    }
  };

  useEffect(() => {
    const safetyTimer = setTimeout(() => setLoading(false), 3000);
    const ventasRef = ref(rtdb, 'ventas');
    const turnosRef = ref(rtdb, 'turnos_caja');
    const sucRef = ref(rtdb, 'configuracion/sucursales');
    
    const unsubVentas = onValue(ventasRef, (snapshot) => {
      if (snapshot.exists()) {
        const data = snapshot.val();
        const parsed = Object.keys(data).map(key => ({
          id: key,
          ...data[key]
        }));
        parsed.sort((a, b) => new Date(b.fecha || 0) - new Date(a.fecha || 0));
        setVentas(parsed);
      } else {
        setVentas([]);
      }
      setLoading(false);
    }, () => setLoading(false));

    const unsubTurnos = onValue(turnosRef, (snapshot) => {
      if (snapshot.exists()) {
        const data = snapshot.val();
        const parsed = Object.keys(data).map(key => ({
          id: key,
          ...data[key]
        }));
        parsed.sort((a, b) => new Date(b.fecha_apertura || 0) - new Date(a.fecha_apertura || 0));
        setTurnos(parsed);
      } else {
        setTurnos([]);
      }
    });

    const unsubSuc = onValue(sucRef, (snapshot) => {
      if (snapshot.exists()) {
        setSucursalesList(Object.entries(snapshot.val()).map(([id, v]) => ({ id, ...v })).filter(s => s.estado !== 'Inactiva'));
      } else {
        setSucursalesList([]);
      }
    });

    const unsubMovCaja = onValue(ref(rtdb, 'movimientos_caja'), (snapshot) => {
      if (snapshot.exists()) {
        setMovimientosCaja(Object.entries(snapshot.val()).map(([id, v]) => ({ id, ...v })));
      } else {
        setMovimientosCaja([]);
      }
    });

    return () => {
      clearTimeout(safetyTimer);
      unsubVentas();
      unsubTurnos();
      unsubSuc();
      unsubMovCaja();
    };
  }, []);

  const ventasSucursalBase = filtroSucursal === 'Todas'
    ? ventas
    : ventas.filter(v => getDocBranch(v) === filtroSucursal);

  const filteredVentasPorSucursal = ventasSucursalBase.filter(v => v && v.estado !== 'Anulada');
  const anuladasCount = ventasSucursalBase.filter(v => v && v.estado === 'Anulada').length;

  const cajerosDisponibles = Array.from(
    new Set([
      ...filteredVentasPorSucursal.map(v => v.cajero).filter(Boolean),
      ...turnos
        .filter(t => filtroSucursal === 'Todas' || getDocBranch(t) === filtroSucursal)
        .map(t => t.cajero_nombre || t.usuario_apertura)
        .filter(Boolean)
    ])
  ).sort((a, b) => a.localeCompare(b));

  const hoy = getLocalDateKey();
  const dateFilterParams = {
    periodo: filtroFechaModo,
    fechaEspecifica,
    fechaDesde,
    fechaHasta
  };

  const matchesVentaFilters = (v) => {
    if (filtroCajero !== 'Todos' && (v.cajero || 'Caja POS') !== filtroCajero) return false;
    if (!matchesDateFilter(v.fecha, dateFilterParams)) return false;
    if (searchVentas.trim()) {
      const q = searchVentas.toLowerCase();
      const itemsText = (v.items || []).map(i => `${i.name || ''} ${i.nombre || ''} ${i.detalle_servicio || ''}`).join(' ');
      const txt = `${v.numero_factura || ''} ${v.nombre_cliente || ''} ${v.nombre_empleado_deudor || ''} ${v.cajero || ''} ${v.nombre_mecanico || ''} ${v.motivo_anulacion || ''} ${itemsText}`.toLowerCase();
      if (!txt.includes(q)) return false;
    }
    return true;
  };

  const filteredVentas = filteredVentasPorSucursal.filter(matchesVentaFilters);
  const tableVentas = (showAnuladas ? ventasSucursalBase.filter(Boolean) : filteredVentasPorSucursal).filter(matchesVentaFilters);

  const filteredTurnos = turnos.filter(t => {
    if (filtroSucursal !== 'Todas' && getDocBranch(t) !== filtroSucursal) return false;
    if (filtroCajero !== 'Todos' && (t.cajero_nombre || t.usuario_apertura || 'Cajero') !== filtroCajero) return false;
    if (!matchesDateFilter(t.fecha_apertura || t.fecha_cierre, dateFilterParams)) return false;
    return true;
  });

  // Cálculos de totales
  const totalIngresos = filteredVentas.reduce((sum, v) => sum + (v.total || 0), 0);
  const totalRepuestosFiltrado = filteredVentas.reduce((sum, v) => sum + getSaleBreakdown(v).productos, 0);
  const totalServTallerFiltrado = filteredVentas.reduce((sum, v) => sum + getSaleBreakdown(v).serviciosTaller, 0);
  const totalServOtrosFiltrado = filteredVentas.reduce((sum, v) => sum + getSaleBreakdown(v).serviciosGenerales, 0);
  const ventasHoy = filteredVentasPorSucursal.filter(v => getLocalDateKey(v.fecha) === hoy);
  const ingresosHoy = ventasHoy.reduce((sum, v) => sum + (v.total || 0), 0);

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      
      {/* Barra superior compacta y Selector de Sucursal */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2.5">
        <p className="text-gray-500 text-xs sm:text-sm">
          {activeTab === 'gerencial'
            ? 'Supervisión en tiempo real de cajas abiertas, ingresos y cuadre por sucursal.'
            : activeTab === 'empleados'
            ? 'Estado de cuenta consolidado por colaborador: créditos, adelantos y préstamos.'
            : 'Detalle de facturas emitidas y auditoría de cierres de caja.'}
        </p>
        
        <select 
          value={filtroSucursal}
          onChange={(e) => {
            setFiltroSucursal(e.target.value);
            setFiltroCajero('Todos');
          }}
          className="border-gray-200 bg-white border px-3 py-2 rounded-xl font-bold text-xs sm:text-sm text-gray-700 shadow-xs outline-none focus:ring-2 focus:ring-amber-500 shrink-0"
        >
          <option value="Todas">Todas las Sucursales</option>
          {sucursalesList.length > 0 ? (
            sucursalesList.map(s => (
              <option key={s.id} value={s.id}>{formatSucursalLabel(s.id, sucursalesList)}</option>
            ))
          ) : (
            <>
              <option value="SUC-01">Taller y Repuestos El Mingo (CENTRAL)</option>
              <option value="SUC-02">Repuestos El Mingo (SUR)</option>
            </>
          )}
        </select>
      </div>

      {/* Pestañas únicamente para Ventas y Cierres (Monitor y Deudas tienen acceso propio en el menú lateral) */}
      {(activeTab === 'ventas' || activeTab === 'cierres') && (
        <div className="flex border-b border-gray-200 gap-2 overflow-x-auto scrollbar-hide">
          <button
            onClick={() => handleTabChange('ventas')}
            className={`pb-3 px-4 font-black text-sm flex items-center gap-2 border-b-2 whitespace-nowrap shrink-0 cursor-pointer transition-all ${
              activeTab === 'ventas'
                ? 'border-blue-600 text-blue-600'
                : 'border-transparent text-gray-500 hover:text-gray-700'
            }`}
          >
            <ShoppingBag size={18} />
            Facturación y Ventas ({filteredVentas.length})
          </button>

          <button
            onClick={() => handleTabChange('cierres')}
            className={`pb-3 px-4 font-black text-sm flex items-center gap-2 border-b-2 whitespace-nowrap shrink-0 cursor-pointer transition-all ${
              activeTab === 'cierres'
                ? 'border-amber-600 text-amber-600'
                : 'border-transparent text-gray-500 hover:text-gray-700'
            }`}
          >
            <Lock size={18} />
            Auditoría de Cierres de Caja ({filteredTurnos.length})
          </button>
        </div>
      )}

      {/* CONTENIDO SEGÚN LA PESTAÑA */}
      {activeTab === 'gerencial' && (
        <ReporteGerencialCajas
          user={user}
          filtroSucursalProp={filtroSucursal}
          onChangeSucursal={(val) => {
            setFiltroSucursal(val);
            setFiltroCajero('Todos');
          }}
        />
      )}

      {activeTab === 'empleados' && (
        <ReporteEmpleadosDeudas
          user={user}
          filtroSucursalProp={filtroSucursal}
          onChangeSucursal={(val) => {
            setFiltroSucursal(val);
            setFiltroCajero('Todos');
          }}
        />
      )}

      {activeTab === 'ventas' && (
        /* Historial de Ventas */
        <div className="space-y-4">
          <div className="bg-white p-4 rounded-2xl border border-gray-100 shadow-sm flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
              <div className="relative flex-1 min-w-[200px]">
                <input
                  type="text"
                  placeholder="Buscar factura, cliente, trabajador o artículo..."
                  value={searchVentas}
                  onChange={e => setSearchVentas(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm border border-gray-200 rounded-xl outline-none focus:ring-2 focus:ring-blue-500"
                />
                <Search size={15} className="absolute left-3 top-2.5 text-gray-400" />
              </div>

              <select
                value={filtroCajero}
                onChange={e => setFiltroCajero(e.target.value)}
                className="border border-gray-200 bg-gray-50 p-2 rounded-xl text-xs font-bold text-gray-700 outline-none"
              >
                <option value="Todos">Todos los Trabajadores</option>
                {cajerosDisponibles.map(c => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>

              <select
                value={filtroFechaModo}
                onChange={e => setFiltroFechaModo(e.target.value)}
                className="border border-gray-200 bg-gray-50 p-2 rounded-xl text-xs font-bold text-gray-700 outline-none"
              >
                <option value="todas">Todas las Fechas</option>
                <option value="hoy">Hoy ({formatDateNI(hoy)})</option>
                <option value="ayer">Ayer ({formatDateNI(getOffsetDateKey(-1))})</option>
                <option value="fecha">Fecha Específica</option>
                <option value="rango">Rango Desde - Hasta</option>
                <option value="semana">Últimos 7 días</option>
                <option value="mes">Este Mes</option>
                <option value="año">Este Año</option>
              </select>

              {filtroFechaModo === 'fecha' && (
                <input
                  type="date"
                  value={fechaEspecifica}
                  onChange={e => setFechaEspecifica(e.target.value)}
                  className="border border-gray-200 bg-gray-50 p-2 rounded-xl text-xs font-bold text-gray-700 outline-none"
                />
              )}

              {filtroFechaModo === 'rango' && (
                <div className="flex items-center gap-1.5">
                  <input
                    type="date"
                    value={fechaDesde}
                    onChange={e => setFechaDesde(e.target.value)}
                    className="border border-gray-200 bg-gray-50 p-2 rounded-xl text-xs font-bold text-gray-700 outline-none"
                  />
                  <span className="text-xs font-bold text-gray-400">a</span>
                  <input
                    type="date"
                    value={fechaHasta}
                    onChange={e => setFechaHasta(e.target.value)}
                    className="border border-gray-200 bg-gray-50 p-2 rounded-xl text-xs font-bold text-gray-700 outline-none"
                  />
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="bg-amber-50 text-amber-800 border border-amber-200 px-2.5 py-1 rounded-lg font-bold">
                Repuestos: C$ {totalRepuestosFiltrado.toFixed(2)}
              </span>
              <span className="bg-indigo-50 text-indigo-800 border border-indigo-200 px-2.5 py-1 rounded-lg font-bold">
                Serv. Taller: C$ {totalServTallerFiltrado.toFixed(2)}
              </span>
              <span className="bg-sky-50 text-sky-800 border border-sky-200 px-2.5 py-1 rounded-lg font-bold">
                Otros Serv.: C$ {totalServOtrosFiltrado.toFixed(2)}
              </span>
            </div>
          </div>

        <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
          <div className="p-5 border-b border-gray-100 bg-gray-50/50 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Calendar size={18} className="text-gray-500" />
              <h2 className="font-bold text-gray-700">Historial Detallado de Facturas Emitidas ({formatSucursalLabel(filtroSucursal, sucursalesList)})</h2>
            </div>
            <div className="flex items-center gap-3">
              {anuladasCount > 0 && (
                <label className="inline-flex items-center gap-1.5 text-xs font-bold text-rose-700 bg-rose-50 border border-rose-200 px-2.5 py-1 rounded-full cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={showAnuladas}
                    onChange={(e) => setShowAnuladas(e.target.checked)}
                    className="accent-rose-600 cursor-pointer"
                  />
                  Ver anuladas ({anuladasCount})
                </label>
              )}
              <span className="text-xs font-bold text-gray-500">{tableVentas.length} factura(s)</span>
            </div>
          </div>

          <div className="overflow-x-auto custom-scrollbar">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead className="bg-gray-50 text-gray-600 font-bold border-b border-gray-100 text-[11px] uppercase">
                <tr>
                  <th className="px-3 py-3">Factura / Fecha</th>
                  <th className="px-3 py-3">Cajero / Turno</th>
                  <th className="px-3 py-3">Sede / Método</th>
                  <th className="px-3 py-3">Productos / Servicios</th>
                  <th className="px-3 py-3">Desglose</th>
                  <th className="px-3 py-3 text-right">Total / Estado</th>
                  <th className="px-3 py-3 text-center sticky right-0 bg-gray-50 z-20 shadow-[-4px_0_8px_-4px_rgba(0,0,0,0.08)]">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {loading ? (
                  <tr>
                    <td colSpan="7" className="p-8 text-center text-gray-400">Cargando reporte de ventas...</td>
                  </tr>
                ) : tableVentas.length === 0 ? (
                  <tr>
                    <td colSpan="7" className="p-8 text-center text-gray-400">No hay ventas registradas para estos filtros.</td>
                  </tr>
                ) : (
                  tableVentas.map(venta => {
                    const isAnulada = venta.estado === 'Anulada';
                    const b = getSaleBreakdown(venta);
                    const itemsSummary = venta.items 
                      ? venta.items.map(i => `${i.cantidad}x ${i.name || 'Prod'}${i.detalle_servicio ? ` (${i.detalle_servicio})` : ''}`).join(', ')
                      : 'Sin detalles';
                    
                    return (
                      <tr key={venta.id} className={`group transition-colors ${isAnulada ? 'bg-rose-50/40 opacity-80' : 'hover:bg-gray-50'}`}>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <div className="font-mono font-bold text-gray-800 text-xs sm:text-sm">
                            {venta.numero_factura || venta.id.substring(venta.id.length - 6).toUpperCase()}
                          </div>
                          <div className="text-[11px] text-gray-500 mt-0.5">
                            {formatDateNI(venta.fecha)} {formatTimeNI(venta.fecha)}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-xs whitespace-nowrap">
                          <div className="font-bold text-gray-800">{venta.cajero || 'Caja POS'}</div>
                          {venta.nombre_mecanico && (
                            <div className="text-[10px] font-medium text-indigo-600">
                              Mec: {venta.nombre_mecanico}
                            </div>
                          )}
                          {venta.numero_turno && (
                            <span className="inline-block mt-1 font-mono text-[10px] bg-purple-50 text-purple-700 px-1.5 py-0.5 rounded font-bold">
                              {venta.numero_turno} {venta.codigo_caja ? `(${venta.codigo_caja})` : ''}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-xs whitespace-nowrap">
                          <span
                            className="inline-block bg-blue-50 text-blue-800 border border-blue-200 px-2 py-0.5 rounded text-[11px] font-extrabold uppercase"
                            title={formatSucursalLabel(venta.sucursal, sucursalesList)}
                          >
                            {formatSucursalShort(venta.sucursal, sucursalesList)}
                          </span>
                          <div className="text-gray-700 font-semibold mt-1">{venta.metodo_pago || 'Efectivo'}</div>
                          {(venta.metodo_pago === 'Crédito Empleado' || venta.nombre_empleado_deudor) && (
                            <div className="text-[10px] font-bold text-purple-700 mt-0.5">
                              Emp: {venta.nombre_empleado_deudor || venta.nombre_cliente || 'Empleado'}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2.5 whitespace-normal min-w-[200px] max-w-[290px] break-words leading-snug text-gray-600 text-xs" title={itemsSummary}>
                          {Array.isArray(venta.items) && venta.items.length > 0 ? (
                            <div className="space-y-1">
                              {venta.items.map((it, idx) => (
                                <div key={idx} className="leading-snug">
                                  <span className="font-medium text-gray-700">
                                    {it.cantidad ?? it.qty ?? 1}x {it.name || it.nombre || 'Prod'}
                                  </span>
                                  {it.detalle_servicio && (
                                    <span className="block text-[11px] text-indigo-700 italic leading-snug">
                                      ↳ {it.detalle_servicio}
                                    </span>
                                  )}
                                </div>
                              ))}
                            </div>
                          ) : (
                            'Sin detalles'
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-[11px] font-mono whitespace-nowrap">
                          {b.productos > 0 && <span className="block text-amber-800">Rep: C$ {b.productos.toFixed(2)}</span>}
                          {b.serviciosTaller > 0 && <span className="block text-indigo-700">Taller: C$ {b.serviciosTaller.toFixed(2)}</span>}
                          {b.serviciosGenerales > 0 && <span className="block text-sky-700">Otros: C$ {b.serviciosGenerales.toFixed(2)}</span>}
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          <div className={`font-black font-mono text-sm ${isAnulada ? 'text-rose-500 line-through' : 'text-blue-700'}`}>
                            C$ {Number(venta.total || 0).toFixed(2)}
                          </div>
                          {isAnulada ? (
                            <div className="mt-1 flex flex-col items-end gap-0.5">
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full font-black text-[10px] bg-rose-100 text-rose-800 border border-rose-200">
                                ANULADA
                              </span>
                              {venta.motivo_anulacion && (
                                <span className="text-[10px] text-rose-700 italic max-w-[160px] truncate" title={`Por: ${venta.anulada_por || 'Admin'} — ${venta.motivo_anulacion}`}>
                                  {venta.motivo_anulacion}
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full font-bold text-[10px] bg-emerald-100 text-emerald-800 mt-1">
                              {venta.estado || 'Completado'}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-center sticky right-0 bg-white group-hover:bg-gray-50 z-10 shadow-[-4px_0_8px_-4px_rgba(0,0,0,0.06)] whitespace-nowrap">
                          {isAdminOrSuper && !isAnulada ? (
                            <button
                              onClick={() => handleDeleteVenta(venta)}
                              className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                              title="Anular Factura (requiere motivo)"
                            >
                              <Trash2 size={16} />
                            </button>
                          ) : (
                            <span className="text-[10px] text-gray-300 font-mono">{isAnulada ? 'Anul.' : '—'}</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
        </div>
      )}

      {activeTab === 'cierres' && (
        /* PESTAÑA: HISTORIAL Y AUDITORÍA DE CIERRES DE CAJA */
        <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-gray-100 bg-gray-50/50 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Lock size={18} className="text-amber-600" />
              <h2 className="font-bold text-gray-700">Actas de Arqueo y Turnos de Caja ({formatSucursalLabel(filtroSucursal, sucursalesList)})</h2>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={filtroCajero}
                onChange={e => setFiltroCajero(e.target.value)}
                className="border border-gray-200 bg-white p-2 rounded-xl text-xs font-bold text-gray-700 outline-none"
              >
                <option value="Todos">Todos los Trabajadores</option>
                {cajerosDisponibles.map(c => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>

              <select
                value={filtroFechaModo}
                onChange={e => setFiltroFechaModo(e.target.value)}
                className="border border-gray-200 bg-white p-2 rounded-xl text-xs font-bold text-gray-700 outline-none"
              >
                <option value="todas">Todas las Fechas</option>
                <option value="hoy">Hoy ({formatDateNI(hoy)})</option>
                <option value="ayer">Ayer ({formatDateNI(getOffsetDateKey(-1))})</option>
                <option value="fecha">Fecha Específica</option>
                <option value="rango">Rango Desde - Hasta</option>
                <option value="semana">Últimos 7 días</option>
                <option value="mes">Este Mes</option>
                <option value="año">Este Año</option>
              </select>

              {filtroFechaModo === 'fecha' && (
                <input
                  type="date"
                  value={fechaEspecifica}
                  onChange={e => setFechaEspecifica(e.target.value)}
                  className="border border-gray-200 bg-white p-2 rounded-xl text-xs font-bold text-gray-700 outline-none"
                />
              )}

              {filtroFechaModo === 'rango' && (
                <div className="flex items-center gap-1.5">
                  <input
                    type="date"
                    value={fechaDesde}
                    onChange={e => setFechaDesde(e.target.value)}
                    className="border border-gray-200 bg-white p-2 rounded-xl text-xs font-bold text-gray-700 outline-none"
                  />
                  <span className="text-xs font-bold text-gray-400">a</span>
                  <input
                    type="date"
                    value={fechaHasta}
                    onChange={e => setFechaHasta(e.target.value)}
                    className="border border-gray-200 bg-white p-2 rounded-xl text-xs font-bold text-gray-700 outline-none"
                  />
                </div>
              )}

              <span className="text-xs text-gray-500 font-bold">
                Total Turnos: {filteredTurnos.length}
              </span>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm whitespace-nowrap">
              <thead className="bg-gray-50 text-gray-600 font-bold border-b border-gray-100 text-xs uppercase">
                <tr>
                  <th className="p-4">Turno</th>
                  <th className="p-4">Apertura / Cierre</th>
                  <th className="p-4">Cajero</th>
                  <th className="p-4">Sucursal</th>
                  <th className="p-4 text-right">Fondo Inicial</th>
                  <th className="p-4 text-right">Ventas Efectivo</th>
                  <th className="p-4 text-right">Salidas Gerencia</th>
                  <th className="p-4 text-right">Efectivo Teórico</th>
                  <th className="p-4 text-right">Físico Contado</th>
                  <th className="p-4 text-center">Cuadre / Dif</th>
                  <th className="p-4 text-center">Estado</th>
                  <th className="p-4 text-center">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filteredTurnos.length === 0 ? (
                  <tr>
                    <td colSpan="12" className="p-8 text-center text-gray-400">
                      No hay turnos de caja registrados para esta sucursal.
                    </td>
                  </tr>
                ) : (
                  filteredTurnos.map(turno => {
                    const dif = Number(turno.diferencia_cordobas || 0);
                    const isClosed = turno.estado === 'Cerrada';
                    const liveVentasEf = isClosed
                      ? Number(turno.total_ventas_efectivo || 0)
                      : ventas
                          .filter(v => v.id_turno === turno.id && normalizePaymentMethod(v.metodo_pago) === 'Efectivo')
                          .reduce((s, v) => s + Number(v.total || 0), 0);
                    const mergedMovs = !isClosed
                      ? mergeTurnoMovements(turno.movimientos, movimientosCaja, turno.id)
                      : null;
                    const totalIngEf = isClosed
                      ? Number(turno.total_ingresos_efectivo || 0)
                      : mergedMovs.totalIngresosEfectivo;
                    const totalSalEf = isClosed
                      ? Number(turno.total_salidas_efectivo || 0)
                      : mergedMovs.totalSalidasEfectivo;
                    const esperadoFinal = isClosed && turno.efectivo_esperado_cordobas !== undefined
                      ? Number(turno.efectivo_esperado_cordobas)
                      : (Number(turno.total_inicial_cordobas || 0) + liveVentasEf + totalIngEf - totalSalEf);

                    return (
                      <tr key={turno.id} className="hover:bg-gray-50 transition-colors">
                        <td className="p-4 font-mono font-black text-gray-800">
                          {turno.numero_turno || (turno.id?.startsWith('-') ? 'TURNO' : turno.id)}
                          {turno.codigo_caja && (
                            <span className="block text-[10px] font-bold text-gray-400">{turno.codigo_caja}</span>
                          )}
                        </td>
                        <td className="p-4 text-xs text-gray-600">
                          <div>
                            <strong>Ap:</strong> {turno.fecha_apertura ? formatDateTimeNI(turno.fecha_apertura) : 'N/A'}
                          </div>
                          {turno.fecha_cierre && (
                            <div className="text-gray-400">
                              <strong>Ci:</strong> {formatDateTimeNI(turno.fecha_cierre)}
                            </div>
                          )}
                        </td>
                        <td className="p-4 text-xs font-bold text-gray-800 break-words max-w-[140px]">
                          {turno.cajero_nombre || 'Cajero'}
                        </td>
                        <td className="p-4 text-gray-600">
                          <span className="bg-blue-50 text-blue-800 border border-blue-200 px-2 py-0.5 rounded text-xs font-semibold">
                            {formatSucursalLabel(turno.sucursal, sucursalesList)}
                          </span>
                        </td>
                        <td className="p-4 text-right font-mono text-xs text-gray-700">
                          C$ {Number(turno.total_inicial_cordobas || 0).toFixed(2)}
                        </td>
                        <td className="p-4 text-right font-mono text-xs font-bold text-emerald-700">
                          <div>+ C$ {liveVentasEf.toFixed(2)}</div>
                          {totalIngEf > 0 && (
                            <div className="text-[10px] text-teal-700 font-semibold">+ C$ {totalIngEf.toFixed(2)} abonos</div>
                          )}
                        </td>
                        <td className="p-4 text-right font-mono text-xs font-bold text-rose-700">
                          - C$ {totalSalEf.toFixed(2)}
                        </td>
                        <td className="p-4 text-right font-mono text-xs font-bold text-slate-800">
                          C$ {esperadoFinal.toFixed(2)}
                        </td>
                        <td className="p-4 text-right font-mono text-xs font-black text-blue-900">
                          {isClosed ? `C$ ${Number(turno.total_contado_cordobas || 0).toFixed(2)}` : 'En curso'}
                        </td>
                        <td className="p-4 text-center">
                          {!isClosed ? (
                            <span className="text-xs text-gray-400 italic">Abierta</span>
                          ) : Math.abs(dif) < 0.01 ? (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full font-bold text-[11px] bg-emerald-100 text-emerald-800">
                              ✓ Exacto
                            </span>
                          ) : dif > 0 ? (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full font-bold text-[11px] bg-blue-100 text-blue-800 font-mono">
                              +{dif.toFixed(2)}
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full font-bold text-[11px] bg-rose-100 text-rose-800 font-mono">
                              -{Math.abs(dif).toFixed(2)}
                            </span>
                          )}
                        </td>
                        <td className="p-4 text-center">
                          <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full font-bold text-xs ${
                            isClosed ? 'bg-gray-100 text-gray-800' : 'bg-emerald-100 text-emerald-800 animate-pulse'
                          }`}>
                            {turno.estado || 'Abierta'}
                          </span>
                        </td>
                        <td className="p-4 text-center">
                          <div className="flex items-center justify-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setSelectedTurnoAudit(turno)}
                              className="px-2.5 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-lg text-xs font-bold flex items-center gap-1 transition-colors cursor-pointer"
                              title="Ver detalle completo de entradas y salidas del turno"
                            >
                              <Eye size={13} />
                              Movimientos
                            </button>
                            {isClosed && (
                              <button
                                type="button"
                                onClick={() => setSelectedTurnoPrint(turno)}
                                className="px-2.5 py-1.5 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg text-xs font-bold flex items-center gap-1 transition-colors cursor-pointer"
                                title="Ver y reimprimir Acta de Cierre"
                              >
                                <Printer size={13} />
                                Acta
                              </button>
                            )}
                            {isSuperAdmin && (
                              <button
                                type="button"
                                onClick={async () => {
                                  const tId = toast.loading('Recalculando turno...');
                                  try {
                                    const res = await recalculateTurnoTotals(turno.id);
                                    if (res) {
                                      toast.success(
                                        `Recalculado: Teórico C$ ${Number(res.efectivo_esperado_cordobas || 0).toFixed(2)}${res.diferencia_cordobas !== undefined ? ` | Dif: C$ ${Number(res.diferencia_cordobas).toFixed(2)}` : ''}`,
                                        { id: tId, duration: 5000 }
                                      );
                                    } else {
                                      toast.error('No se encontró el turno', { id: tId });
                                    }
                                  } catch (err) {
                                    toast.error('Error al recalcular: ' + err.message, { id: tId });
                                  }
                                }}
                                className="p-1.5 text-blue-600 hover:text-blue-800 hover:bg-blue-50 rounded-lg transition-colors cursor-pointer"
                                title="Recalcular cierre exacto desde ventas y movimientos (SuperAdmin)"
                              >
                                <RefreshCw size={14} />
                              </button>
                            )}
                            {isSuperAdmin && !isClosed && (
                              <button
                                type="button"
                                onClick={() => handleDeleteTurno(turno)}
                                className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                                title="Eliminar turno vacío (SuperAdmin)"
                              >
                                <Trash2 size={14} />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {(activeTab === 'ventas' || activeTab === 'cierres') && (
        <ModuleStatusBar
          variant="sticky"
          items={[
            {
              icon: DollarSign,
              iconClass: 'text-emerald-400 shrink-0',
              label: 'Ingresos Hoy',
              value: `C$ ${ingresosHoy.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
              valueClass: 'font-black text-emerald-300'
            },
            {
              icon: ShoppingBag,
              iconClass: 'text-sky-400 shrink-0',
              label: 'Facturas Hoy',
              value: ventasHoy.length,
              valueClass: 'font-black text-sky-300'
            },
            {
              icon: FileText,
              iconClass: 'text-amber-400 shrink-0',
              label: 'Total Facturado',
              value: `C$ ${totalIngresos.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
              valueClass: 'font-black text-amber-300',
              sub: getPeriodLabel(dateFilterParams)
            }
          ]}
          rightText={formatSucursalLabel(filtroSucursal, sucursalesList)}
        />
      )}

      {/* MODAL AUDITORÍA DE MOVIMIENTOS DEL TURNO */}
      {selectedTurnoAudit && (
        <CashShiftAuditModal
          turno={selectedTurnoAudit}
          ventas={ventas}
          movimientosCaja={movimientosCaja}
          sucursalesList={sucursalesList}
          onClose={() => setSelectedTurnoAudit(null)}
        />
      )}

      {/* MODAL PARA REIMPRIMIR ACTA DE CIERRE */}
      {selectedTurnoPrint && (
        <div className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-2 sm:p-4 backdrop-blur-sm animate-in fade-in duration-200 overflow-hidden">
          <div className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-sm shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
            <div className="p-4 border-b border-gray-100 flex items-center justify-between bg-gray-50 shrink-0 no-print print:hidden">
              <span className="text-xs font-bold text-slate-800 bg-slate-100 px-2.5 py-1 rounded-full">
                Acta de Cierre: {selectedTurnoPrint.numero_turno}
              </span>
              <button onClick={() => setSelectedTurnoPrint(null)} className="text-gray-400 hover:text-gray-600 font-bold text-xl leading-none">&times;</button>
            </div>

            <div className="p-4 overflow-y-auto bg-gray-100 flex-1 flex justify-center">
              <CashTicketPrinter data={selectedTurnoPrint} type="cierre" isPreview={true} />
            </div>

            <div className="p-3 sm:p-4 bg-white border-t border-gray-100 space-y-2 shrink-0 no-print print:hidden">
              <button
                type="button"
                onClick={handlePrint}
                className="w-full bg-gray-900 hover:bg-black text-white font-bold py-3 rounded-xl text-sm shadow-lg shadow-gray-200 flex items-center justify-center gap-2 transition-all active:scale-95"
              >
                <Printer size={18} />
                Imprimir Acta de Arqueo (POS-80)
              </button>
              <button
                type="button"
                onClick={() => setSelectedTurnoPrint(null)}
                className="w-full text-gray-500 font-bold hover:bg-gray-100 py-2 rounded-xl text-xs transition-colors"
              >
                Cerrar
              </button>
            </div>

            <div className="hidden">
              <CashTicketPrinter ref={printRef} data={selectedTurnoPrint} type="cierre" isPreview={false} />
            </div>
          </div>
        </div>
      )}
      
    </div>
  );
}
