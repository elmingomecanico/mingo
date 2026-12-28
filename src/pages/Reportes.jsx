import React, { useState, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ref, onValue, remove } from 'firebase/database';
import { rtdb } from '../firebase';
import { BarChart2, DollarSign, ShoppingBag, Calendar, FileText, Lock, Printer, ArrowUpRight, CheckCircle2, AlertTriangle, Eye, X, Store, Trash2, Search, Users, RefreshCw, Wrench, Package, Download } from 'lucide-react';
import { exportToCSV } from '../utils/exportUtils';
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
import { APP_FEATURE_FLAGS } from '../config/appConfig';
import { can, canAny } from '../utils/routePermissions';

const VALID_REPORTES_TABS = ['gerencial', 'ventas', 'cierres', 'empleados'];

export default function Reportes() {
  const { user } = useAuth();
  const { confirm, confirmWithReason } = useConfirm();
  const [searchParams, setSearchParams] = useSearchParams();
  const isAdminOrSuper = user?.rol === 'SuperAdmin' || user?.rol === 'Administrador';
  const isSuperAdmin = user?.rol === 'SuperAdmin';
  const canGerencial = can(user, 'reportes.gerencial');
  const canVentas = can(user, 'reportes.ventas');
  const canCierres = can(user, 'reportes.cierres');
  const canEmpleadosDeudas = can(user, 'rrhh.deudas.ver');
  const canAnularVenta = canAny(user, ['reportes.anular_venta', 'pos.anular_factura']);

  const allowedReportesTabs = React.useMemo(() => {
    const list = [];
    if (canGerencial) list.push('gerencial');
    if (canVentas) list.push('ventas');
    if (canCierres) list.push('cierres');
    if (canEmpleadosDeudas) list.push('empleados');
    return list;
  }, [canGerencial, canVentas, canCierres, canEmpleadosDeudas]);

  const [showAnuladas, setShowAnuladas] = useState(false);
  const [activeTab, setActiveTab] = useState(() => {
    const t = searchParams.get('tab');
    if (t && VALID_REPORTES_TABS.includes(t) && allowedReportesTabs.includes(t)) return t;
    return allowedReportesTabs[0] || 'gerencial';
  }); // 'gerencial' | 'ventas' | 'cierres' | 'empleados'

  useEffect(() => {
    const t = searchParams.get('tab');
    const resolved = (t && VALID_REPORTES_TABS.includes(t) && allowedReportesTabs.includes(t))
      ? t
      : (allowedReportesTabs[0] || 'gerencial');
    if (resolved !== activeTab) setActiveTab(resolved);
  }, [searchParams, allowedReportesTabs, activeTab]);

  const handleTabChange = (nextTab) => {
    if (!allowedReportesTabs.includes(nextTab)) return;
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

  // Para reimprimir acta de cierre, auditar movimientos de un turno y ver detalle de factura
  const [selectedTurnoPrint, setSelectedTurnoPrint] = useState(null);
  const [selectedTurnoAudit, setSelectedTurnoAudit] = useState(null);
  const [selectedVentaDetail, setSelectedVentaDetail] = useState(null);
  const printRef = useRef();
  const handlePrint = useReactToPrint({
    contentRef: printRef,
    documentTitle: `Acta_Cierre_${selectedTurnoPrint?.numero_turno || 'POS'}`,
    pageStyle: `@page { size: 80mm auto; margin: 0; } @media print { body { -webkit-print-color-adjust: exact; } .no-print, button { display: none !important; } }`
  });

  const handleDeleteVenta = async (venta) => {
    if (!canAnularVenta) {
      toast.error('No tienes permiso para anular facturas.');
      return false;
    }
    if (venta.estado === 'Anulada') {
      toast.error('Esta factura ya está anulada.');
      return false;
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
    if (!motivo) return false;
    const toastId = toast.loading(`Anulando factura ${num} y revirtiendo registros...`);
    try {
      await reverseAndDeleteSale(venta, user?.nombre_completo || user?.usuario || 'Administrador', motivo);
      toast.success(`Factura ${num} anulada (historial conservado y saldos revertidos)`, { id: toastId });
      return true;
    } catch (err) {
      toast.error('Error al anular factura: ' + err.message, { id: toastId });
      return false;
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
    <div className="space-y-2.5 animate-in fade-in duration-300">
      
      {/* Pestañas compactas únicamente para Ventas y Cierres + Selector de Sucursal */}
      {(activeTab === 'ventas' || activeTab === 'cierres') && (
        <div className="flex items-center justify-between gap-2 border-b border-gray-200 pb-1.5 flex-wrap">
          <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
            {canVentas && (
              <button
                onClick={() => handleTabChange('ventas')}
                className={`py-1.5 px-3 font-bold text-xs flex items-center gap-1.5 rounded-lg whitespace-nowrap shrink-0 cursor-pointer transition-all ${
                  activeTab === 'ventas'
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'bg-white text-gray-600 border border-gray-200 hover:bg-gray-100'
                }`}
              >
                <ShoppingBag size={14} />
                Ventas ({filteredVentas.length})
              </button>
            )}

            {canCierres && (
              <button
                onClick={() => handleTabChange('cierres')}
                className={`py-1.5 px-3 font-bold text-xs flex items-center gap-1.5 rounded-lg whitespace-nowrap shrink-0 cursor-pointer transition-all ${
                  activeTab === 'cierres'
                    ? 'bg-amber-600 text-white shadow-xs'
                    : 'bg-white text-gray-600 border border-gray-200 hover:bg-gray-100'
                }`}
              >
                <Lock size={14} />
                Cierres de Caja ({filteredTurnos.length})
              </button>
            )}
          </div>

          <select 
            value={filtroSucursal}
            onChange={(e) => {
              setFiltroSucursal(e.target.value);
              setFiltroCajero('Todos');
            }}
            className="border-gray-200 bg-white border px-2.5 py-1.5 rounded-lg font-bold text-xs text-gray-700 shadow-xs outline-none focus:ring-2 focus:ring-amber-500 shrink-0 cursor-pointer"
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
        <div className="space-y-2.5">
          <div className="bg-white p-2 rounded-xl border border-gray-200 shadow-xs flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex flex-wrap items-center gap-1.5 flex-1 min-w-[220px]">
              <div className="relative flex-1 min-w-[180px]">
                <input
                  type="text"
                  placeholder="Buscar factura, cliente, trabajador o artículo..."
                  value={searchVentas}
                  onChange={e => setSearchVentas(e.target.value)}
                  className="w-full pl-8 pr-3 py-1.5 text-xs border border-gray-200 rounded-lg outline-none focus:ring-2 focus:ring-blue-500"
                />
                <Search size={14} className="absolute left-2.5 top-2 text-gray-400" />
              </div>

              <select
                value={filtroCajero}
                onChange={e => setFiltroCajero(e.target.value)}
                className="border border-gray-200 bg-gray-50 py-1.5 px-2 rounded-lg text-xs font-bold text-gray-700 outline-none cursor-pointer"
              >
                <option value="Todos">Todos los Trabajadores</option>
                {cajerosDisponibles.map(c => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>

              <select
                value={filtroFechaModo}
                onChange={e => setFiltroFechaModo(e.target.value)}
                className="border border-gray-200 bg-gray-50 py-1.5 px-2 rounded-lg text-xs font-bold text-gray-700 outline-none cursor-pointer"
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
                  className="border border-gray-200 bg-gray-50 py-1.5 px-2 rounded-lg text-xs font-bold text-gray-700 outline-none"
                />
              )}

              {filtroFechaModo === 'rango' && (
                <div className="flex items-center gap-1.5">
                  <input
                    type="date"
                    value={fechaDesde}
                    onChange={e => setFechaDesde(e.target.value)}
                    className="border border-gray-200 bg-gray-50 py-1.5 px-2 rounded-lg text-xs font-bold text-gray-700 outline-none"
                  />
                  <span className="text-xs font-bold text-gray-400">a</span>
                  <input
                    type="date"
                    value={fechaHasta}
                    onChange={e => setFechaHasta(e.target.value)}
                    className="border border-gray-200 bg-gray-50 py-1.5 px-2 rounded-lg text-xs font-bold text-gray-700 outline-none"
                  />
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="bg-amber-50 text-amber-800 border border-amber-200 px-2 py-0.5 rounded-lg font-bold">
                Repuestos: C$ {totalRepuestosFiltrado.toFixed(2)}
              </span>
              <span className="bg-indigo-50 text-indigo-800 border border-indigo-200 px-2 py-0.5 rounded-lg font-bold">
                Serv. Taller: C$ {totalServTallerFiltrado.toFixed(2)}
              </span>
              <span className="bg-sky-50 text-sky-800 border border-sky-200 px-2 py-0.5 rounded-lg font-bold">
                Otros Serv.: C$ {totalServOtrosFiltrado.toFixed(2)}
              </span>
            </div>
          </div>

        <div className="bg-white rounded-xl shadow-xs border border-gray-200 overflow-hidden">
          <div className="px-3 py-2 border-b border-gray-100 bg-gray-50/70 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Calendar size={15} className="text-gray-500" />
              <h2 className="text-xs sm:text-sm font-bold text-gray-700">Historial de Facturas ({formatSucursalLabel(filtroSucursal, sucursalesList)})</h2>
            </div>
            <div className="flex items-center gap-2">
              {anuladasCount > 0 && (
                <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-rose-700 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-full cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={showAnuladas}
                    onChange={(e) => setShowAnuladas(e.target.checked)}
                    className="accent-rose-600 cursor-pointer"
                  />
                  Ver anuladas ({anuladasCount})
                </label>
              )}
              <span className="text-[11px] font-bold text-gray-500">{tableVentas.length} factura(s)</span>
              <button
                type="button"
                onClick={() => {
                  exportToCSV(
                    'ventas_facturas',
                    ['Factura', 'Fecha', 'Hora', 'Sucursal', 'Cliente', 'Cajero', 'Metodo Pago', 'Repuestos', 'Serv Taller', 'Otros Serv', 'Total', 'Estado'],
                    tableVentas.map((v) => {
                      const b = getSaleBreakdown(v);
                      return [
                        v.numero_factura || v.id,
                        formatDateNI(v.fecha),
                        formatTimeNI(v.fecha),
                        formatSucursalShort(v.sucursal, sucursalesList),
                        v.nombre_empleado_deudor || v.nombre_cliente || 'CLIENTE DE MOSTRADOR',
                        v.cajero || 'Caja POS',
                        v.metodo_pago || 'Efectivo',
                        b.productos.toFixed(2),
                        b.serviciosTaller.toFixed(2),
                        b.serviciosGenerales.toFixed(2),
                        Number(v.total || 0).toFixed(2),
                        v.estado || 'Completado'
                      ];
                    })
                  );
                }}
                className="inline-flex items-center gap-1 px-2 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 rounded-lg text-[11px] font-bold cursor-pointer transition-colors"
                title="Exportar ventas filtradas a Excel / CSV"
              >
                <Download size={12} /> CSV
              </button>
            </div>
          </div>

          <div className="overflow-x-auto custom-scrollbar">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-800 text-white font-bold text-[10px] uppercase tracking-wider">
                <tr>
                  <th className="px-2.5 py-2">Factura / Fecha</th>
                  <th className="px-2.5 py-2">Cliente / Cajero</th>
                  <th className="px-2.5 py-2">Pago / Arts.</th>
                  <th className="px-2.5 py-2 text-right">Total / Estado</th>
                  <th className="px-2.5 py-2 text-center">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {loading ? (
                  <tr>
                    <td colSpan="5" className="p-6 text-center text-gray-400">Cargando reporte de ventas...</td>
                  </tr>
                ) : tableVentas.length === 0 ? (
                  <tr>
                    <td colSpan="5" className="p-6 text-center text-gray-400">No hay ventas registradas para estos filtros.</td>
                  </tr>
                ) : (
                  tableVentas.map(venta => {
                    const isAnulada = venta.estado === 'Anulada';
                    const itemsList = Array.isArray(venta.items) ? venta.items : [];
                    const itemsCount = itemsList.length;
                    const itemsSummary = itemsCount > 0
                      ? itemsList.map(i => `${i.cantidad ?? i.qty ?? 1}x ${i.name || i.nombre || 'Prod'}${i.detalle_servicio ? ` (${i.detalle_servicio})` : ''}`).join(', ')
                      : 'Sin detalles';
                    const folio = venta.numero_factura || venta.id.substring(venta.id.length - 6).toUpperCase();
                    const clienteLabel = venta.nombre_empleado_deudor || venta.nombre_cliente || 'CLIENTE DE MOSTRADOR';

                    return (
                      <tr
                        key={venta.id}
                        onDoubleClick={() => setSelectedVentaDetail(venta)}
                        title="Doble clic para ver detalle completo"
                        className={`cursor-pointer transition-colors ${isAnulada ? 'bg-rose-50/40 opacity-80 hover:bg-rose-50/70' : 'hover:bg-slate-50'}`}
                      >
                        <td className="px-2.5 py-2 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-bold text-xs text-gray-900">{folio}</span>
                            <span
                              className="inline-block bg-blue-50 text-blue-800 border border-blue-200 px-1.5 py-0 rounded text-[10px] font-extrabold uppercase leading-4"
                              title={formatSucursalLabel(venta.sucursal, sucursalesList)}
                            >
                              {formatSucursalShort(venta.sucursal, sucursalesList)}
                            </span>
                          </div>
                          <div className="text-[10px] text-gray-500 mt-0.5">
                            {formatDateNI(venta.fecha)} {formatTimeNI(venta.fecha)}
                          </div>
                        </td>
                        <td className="px-2.5 py-2">
                          <div className="font-bold text-xs text-gray-800 truncate max-w-[190px]" title={clienteLabel}>
                            {clienteLabel}
                          </div>
                          <div className="text-[10px] text-gray-500 truncate max-w-[190px] mt-0.5">
                            {venta.cajero || 'Caja POS'}
                          </div>
                        </td>
                        <td className="px-2.5 py-2 whitespace-nowrap" title={itemsSummary}>
                          <div className="text-xs font-semibold text-gray-700 leading-tight">
                            {venta.metodo_pago || 'Efectivo'}
                          </div>
                          <span className="inline-block mt-0.5 font-mono text-[10px] bg-slate-100 text-slate-700 border border-slate-200 px-1.5 py-0.5 rounded font-bold">
                            {itemsCount} {itemsCount === 1 ? 'art.' : 'arts.'}
                          </span>
                        </td>
                        <td className="px-2.5 py-2 text-right whitespace-nowrap">
                          <div className={`font-black font-mono text-xs sm:text-sm ${isAnulada ? 'text-rose-500 line-through' : 'text-blue-700'}`}>
                            C$ {Number(venta.total || 0).toFixed(2)}
                          </div>
                          <div className="mt-0.5">
                            {isAnulada ? (
                              <span
                                className="inline-flex items-center px-1.5 py-0 rounded-full font-black text-[10px] bg-rose-100 text-rose-800 border border-rose-200"
                                title={venta.motivo_anulacion ? `Motivo: ${venta.motivo_anulacion}` : 'Anulada'}
                              >
                                ANULADA
                              </span>
                            ) : (
                              <span className="inline-flex items-center px-1.5 py-0 rounded-full font-bold text-[10px] bg-emerald-100 text-emerald-800">
                                {venta.estado || 'Completado'}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-2.5 py-2 text-center whitespace-nowrap">
                          <div className="inline-flex items-center justify-center gap-1">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedVentaDetail(venta);
                              }}
                              className="px-2 py-1 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
                              title="Ver detalle completo de la factura"
                            >
                              <Eye size={13} />
                              Detalle
                            </button>
                            {canAnularVenta && !isAnulada && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleDeleteVenta(venta);
                                }}
                                className="p-1 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                                title="Anular Factura (requiere motivo)"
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
        </div>
      )}

      {activeTab === 'cierres' && (
        /* PESTAÑA: HISTORIAL Y AUDITORÍA DE CIERRES DE CAJA */
        <div className="bg-white rounded-xl shadow-xs border border-gray-200 overflow-hidden">
          <div className="p-2.5 sm:p-3 border-b border-gray-100 bg-gray-50/50 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Lock size={15} className="text-amber-600" />
              <h2 className="font-bold text-xs sm:text-sm text-gray-700">Actas de Arqueo ({formatSucursalLabel(filtroSucursal, sucursalesList)})</h2>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <select
                value={filtroCajero}
                onChange={e => setFiltroCajero(e.target.value)}
                className="border border-gray-200 bg-white py-1.5 px-2 rounded-lg text-xs font-bold text-gray-700 outline-none cursor-pointer"
              >
                <option value="Todos">Todos los Trabajadores</option>
                {cajerosDisponibles.map(c => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>

              <select
                value={filtroFechaModo}
                onChange={e => setFiltroFechaModo(e.target.value)}
                className="border border-gray-200 bg-white py-1.5 px-2 rounded-lg text-xs font-bold text-gray-700 outline-none cursor-pointer"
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
              <button
                type="button"
                onClick={() => {
                  exportToCSV(
                    'cierres_caja',
                    ['Turno', 'Caja', 'Apertura', 'Cierre', 'Cajero', 'Sucursal', 'Fondo Inicial', 'Ventas Efectivo', 'Salidas', 'Esperado', 'Contado', 'Diferencia', 'Estado'],
                    filteredTurnos.map((t) => {
                      const isClosed = t.estado === 'Cerrada';
                      const liveEf = isClosed
                        ? Number(t.total_ventas_efectivo || 0)
                        : ventas
                            .filter(v => v && v.estado !== 'Anulada' && v.id_turno === t.id && normalizePaymentMethod(v.metodo_pago) === 'Efectivo')
                            .reduce((s, v) => s + Number(v.total || 0), 0);
                      const merged = !isClosed ? mergeTurnoMovements(t.movimientos, movimientosCaja, t.id) : null;
                      const ingEf = isClosed ? Number(t.total_ingresos_efectivo || 0) : merged.totalIngresosEfectivo;
                      const salEf = isClosed ? Number(t.total_salidas_efectivo || 0) : merged.totalSalidasEfectivo;
                      const esp = isClosed && t.efectivo_esperado_cordobas !== undefined
                        ? Number(t.efectivo_esperado_cordobas)
                        : (Number(t.total_inicial_cordobas || 0) + liveEf + ingEf - salEf);
                      return [
                        t.numero_turno || t.id,
                        t.codigo_caja || '',
                        t.fecha_apertura ? formatDateTimeNI(t.fecha_apertura) : '',
                        t.fecha_cierre ? formatDateTimeNI(t.fecha_cierre) : '',
                        t.cajero_nombre || 'Cajero',
                        formatSucursalLabel(t.sucursal, sucursalesList),
                        Number(t.total_inicial_cordobas || 0).toFixed(2),
                        liveEf.toFixed(2),
                        salEf.toFixed(2),
                        esp.toFixed(2),
                        isClosed && t.total_contado_cordobas !== undefined ? Number(t.total_contado_cordobas).toFixed(2) : '',
                        isClosed && t.diferencia_cordobas !== undefined ? Number(t.diferencia_cordobas).toFixed(2) : '',
                        t.estado || 'Abierta'
                      ];
                    })
                  );
                }}
                className="inline-flex items-center gap-1 px-2 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 rounded-lg text-[11px] font-bold cursor-pointer transition-colors"
                title="Exportar cierres de caja a Excel / CSV"
              >
                <Download size={12} /> CSV
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs whitespace-nowrap">
              <thead className="bg-slate-800 text-white font-bold text-[10px] uppercase tracking-wider">
                <tr>
                  <th className="px-2.5 py-2">Turno</th>
                  <th className="px-2.5 py-2">Apertura / Cierre</th>
                  <th className="px-2.5 py-2">Cajero</th>
                  <th className="px-2.5 py-2">Sucursal</th>
                  <th className="px-2.5 py-2 text-right">Fondo Inicial</th>
                  <th className="px-2.5 py-2 text-right">Ventas Efectivo</th>
                  <th className="px-2.5 py-2 text-right">Salidas Gerencia</th>
                  <th className="px-2.5 py-2 text-right">Efectivo Teórico</th>
                  <th className="px-2.5 py-2 text-right">Físico Contado</th>
                  <th className="px-2.5 py-2 text-center">Cuadre / Dif</th>
                  <th className="px-2.5 py-2 text-center">Estado</th>
                  <th className="px-2.5 py-2 text-center">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filteredTurnos.length === 0 ? (
                  <tr>
                    <td colSpan="12" className="p-6 text-center text-gray-400">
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
                          .filter(v => v && v.estado !== 'Anulada' && v.id_turno === turno.id && normalizePaymentMethod(v.metodo_pago) === 'Efectivo')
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
                        <td className="px-2.5 py-2 font-mono font-black text-gray-800">
                          {turno.numero_turno || (turno.id?.startsWith('-') ? 'TURNO' : turno.id)}
                          {turno.codigo_caja && (
                            <span className="block text-[10px] font-bold text-gray-400">{turno.codigo_caja}</span>
                          )}
                        </td>
                        <td className="px-2.5 py-2 text-xs text-gray-600">
                          <div>
                            <strong>Ap:</strong> {turno.fecha_apertura ? formatDateTimeNI(turno.fecha_apertura) : 'N/A'}
                          </div>
                          {turno.fecha_cierre && (
                            <div className="text-gray-400">
                              <strong>Ci:</strong> {formatDateTimeNI(turno.fecha_cierre)}
                            </div>
                          )}
                        </td>
                        <td className="px-2.5 py-2 text-xs font-bold text-gray-800 break-words max-w-[140px]">
                          {turno.cajero_nombre || 'Cajero'}
                        </td>
                        <td className="px-2.5 py-2 text-gray-600">
                          <span className="bg-blue-50 text-blue-800 border border-blue-200 px-2 py-0.5 rounded text-xs font-semibold">
                            {formatSucursalLabel(turno.sucursal, sucursalesList)}
                          </span>
                        </td>
                        <td className="px-2.5 py-2 text-right font-mono text-xs text-gray-700">
                          C$ {Number(turno.total_inicial_cordobas || 0).toFixed(2)}
                        </td>
                        <td className="px-2.5 py-2 text-right font-mono text-xs font-bold text-emerald-700">
                          <div>+ C$ {liveVentasEf.toFixed(2)}</div>
                          {totalIngEf > 0 && (
                            <div className="text-[10px] text-teal-700 font-semibold">+ C$ {totalIngEf.toFixed(2)} abonos</div>
                          )}
                        </td>
                        <td className="px-2.5 py-2 text-right font-mono text-xs font-bold text-rose-700">
                          - C$ {totalSalEf.toFixed(2)}
                        </td>
                        <td className="px-2.5 py-2 text-right font-mono text-xs font-bold text-slate-800">
                          C$ {esperadoFinal.toFixed(2)}
                        </td>
                        <td className="px-2.5 py-2 text-right font-mono text-xs font-black text-blue-900">
                          {isClosed ? `C$ ${Number(turno.total_contado_cordobas || 0).toFixed(2)}` : 'En curso'}
                        </td>
                        <td className="px-2.5 py-2 text-center">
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
                        <td className="px-2.5 py-2 text-center">
                          <span className={`inline-flex items-center px-2 py-0.5 rounded-full font-bold text-[11px] ${
                            isClosed ? 'bg-gray-100 text-gray-800' : 'bg-emerald-100 text-emerald-800 animate-pulse'
                          }`}>
                            {turno.estado || 'Abierta'}
                          </span>
                        </td>
                        <td className="px-2.5 py-2 text-center">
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
                            {isSuperAdmin && APP_FEATURE_FLAGS.SHOW_DEV_TOOLS && (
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

      {/* MODAL DETALLE COMPLETO DE FACTURA */}
      {selectedVentaDetail && (() => {
        const v = selectedVentaDetail;
        const isAnulada = v.estado === 'Anulada';
        const folio = v.numero_factura || (v.id ? v.id.substring(Math.max(0, v.id.length - 6)).toUpperCase() : 'FACTURA');
        const items = Array.isArray(v.items) ? v.items : [];
        const breakdown = getSaleBreakdown(v);
        const total = Number(v.total || 0);
        const descuentoTotal = Number(v.descuento_total ?? v.descuento ?? 0);
        const subtotalDoc = Number(v.subtotal ?? (descuentoTotal > 0 ? total + descuentoTotal : total));

        return (
          <div
            className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-2 sm:p-4 backdrop-blur-sm animate-in fade-in duration-200 overflow-hidden"
            onClick={() => setSelectedVentaDetail(null)}
          >
            <div
              className="bg-white rounded-2xl w-full max-w-[95vw] sm:max-w-3xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Header oscuro compacto */}
              <div className="bg-slate-900 text-white px-4 py-2.5 flex items-center justify-between gap-2 shrink-0">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <span className="font-mono font-black text-sm sm:text-base">{folio}</span>
                  {isAnulada ? (
                    <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-200 border border-rose-400/40">
                      ANULADA
                    </span>
                  ) : (
                    <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-200 border border-emerald-400/40">
                      {v.estado || 'Completado'}
                    </span>
                  )}
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-blue-500/20 text-blue-200 border border-blue-400/30">
                    {formatSucursalLabel(v.sucursal, sucursalesList)}
                  </span>
                  <span className="text-[11px] text-slate-300 font-medium">
                    {v.fecha ? formatDateTimeNI(v.fecha) : 'Sin fecha'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedVentaDetail(null)}
                  className="p-1 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition-colors cursor-pointer shrink-0"
                  title="Cerrar"
                >
                  <X size={18} />
                </button>
              </div>

              {/* Cuerpo con scroll */}
              <div className="p-3 sm:p-4 overflow-y-auto space-y-3 flex-1">
                {isAnulada && (
                  <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-xl px-3 py-2 text-xs space-y-0.5">
                    <div className="font-bold flex items-center gap-1.5">
                      <AlertTriangle size={14} className="shrink-0" />
                      Factura Anulada
                    </div>
                    {v.motivo_anulacion && (
                      <div><strong>Motivo:</strong> {v.motivo_anulacion}</div>
                    )}
                    {(v.anulada_por || v.fecha_anulacion) && (
                      <div className="text-[11px] text-rose-700">
                        {v.anulada_por && <span><strong>Por:</strong> {v.anulada_por}</span>}
                        {v.anulada_por && v.fecha_anulacion && <span> • </span>}
                        {v.fecha_anulacion && <span>{formatDateTimeNI(v.fecha_anulacion)}</span>}
                      </div>
                    )}
                  </div>
                )}

                {/* Metadatos en grid compacto */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-slate-50 border border-slate-200 rounded-xl p-2.5 text-xs">
                  <div className="min-w-0">
                    <div className="text-[10px] font-bold uppercase text-slate-400">Cliente</div>
                    <div className="font-bold text-slate-800 break-words">
                      {v.nombre_cliente || 'CLIENTE DE MOSTRADOR'}
                    </div>
                    {(v.metodo_pago === 'Crédito Empleado' || v.nombre_empleado_deudor) && (
                      <span className="inline-block mt-0.5 text-[10px] font-bold bg-purple-100 text-purple-800 px-1.5 py-0.5 rounded">
                        Emp: {v.nombre_empleado_deudor || v.nombre_cliente || 'Empleado'}
                      </span>
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="text-[10px] font-bold uppercase text-slate-400">Cajero / Turno</div>
                    <div className="font-bold text-slate-800 break-words">{v.cajero || 'Caja POS'}</div>
                    {v.numero_turno && (
                      <div className="font-mono text-[10px] font-bold text-purple-700 mt-0.5">
                        {v.numero_turno} {v.codigo_caja ? `(${v.codigo_caja})` : ''}
                      </div>
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="text-[10px] font-bold uppercase text-slate-400">Método de Pago</div>
                    <div className="font-bold text-slate-800">{v.metodo_pago || 'Efectivo'}</div>
                    {(v.nombre_cuenta_bancaria || v.referencia_bancaria) && (
                      <div className="text-[10px] text-blue-700 font-medium break-words mt-0.5">
                        {v.nombre_cuenta_bancaria || 'Banco'}
                        {v.referencia_bancaria ? ` (Ref: ${v.referencia_bancaria})` : ''}
                      </div>
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="text-[10px] font-bold uppercase text-slate-400">Mecánico</div>
                    <div className="font-bold text-slate-800 break-words">
                      {v.nombre_mecanico || 'No aplica'}
                    </div>
                  </div>
                </div>

                {/* Tabla completa de artículos y servicios */}
                <div className="border border-gray-200 rounded-xl overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead className="bg-slate-800 text-white font-bold text-[10px] uppercase tracking-wider">
                        <tr>
                          <th className="px-2.5 py-2">Tipo</th>
                          <th className="px-2.5 py-2">Producto / Servicio</th>
                          <th className="px-2.5 py-2 text-center">Cant.</th>
                          <th className="px-2.5 py-2 text-right">P. Unit.</th>
                          <th className="px-2.5 py-2 text-right">Desc.</th>
                          <th className="px-2.5 py-2 text-right">Subtotal</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {items.length === 0 ? (
                          <tr>
                            <td colSpan="6" className="p-4 text-center text-gray-400">
                              Esta factura no tiene detalle de artículos guardado.
                            </td>
                          </tr>
                        ) : (
                          items.map((it, idx) => {
                            const isService = it.type === 'servicio' || it.tipo === 'servicio';
                            const qty = Number(it.cantidad ?? it.qty ?? 1);
                            const desc = Number(it.descuento ?? it.discount ?? 0);
                            const rawSub = it.subtotal !== undefined && it.subtotal !== null ? Number(it.subtotal) : null;
                            const unitPrice = it.precio_unitario !== undefined && it.precio_unitario !== null
                              ? Number(it.precio_unitario)
                              : (it.price !== undefined && it.price !== null
                                  ? Number(it.price)
                                  : (qty > 0 && rawSub !== null ? (rawSub + desc) / qty : 0));
                            const lineSub = rawSub !== null
                              ? rawSub
                              : Math.max(0, Math.round((qty * unitPrice - desc) * 100) / 100);
                            const code = it.codigo_visible || it.sku || it.codigo || it.code || '';

                            return (
                              <tr key={idx} className="hover:bg-slate-50">
                                <td className="px-2.5 py-2 whitespace-nowrap">
                                  {isService ? (
                                    <span className="inline-flex items-center gap-1 text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200 px-1.5 py-0.5 rounded">
                                      <Wrench size={10} /> Servicio
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200 px-1.5 py-0.5 rounded">
                                      <Package size={10} /> Repuesto
                                    </span>
                                  )}
                                </td>
                                <td className="px-2.5 py-2 min-w-[180px]">
                                  <div className="font-semibold text-gray-800">
                                    {code && <span className="font-mono text-[10px] text-gray-400 mr-1.5">{code}</span>}
                                    {it.name || it.nombre || 'Producto / Servicio'}
                                  </div>
                                  {it.detalle_servicio && (
                                    <div className="text-[11px] text-indigo-700 italic mt-0.5">
                                      ↳ {it.detalle_servicio}
                                    </div>
                                  )}
                                </td>
                                <td className="px-2.5 py-2 text-center font-mono font-bold text-gray-700 whitespace-nowrap">
                                  {qty}
                                </td>
                                <td className="px-2.5 py-2 text-right font-mono text-gray-700 whitespace-nowrap">
                                  C$ {unitPrice.toFixed(2)}
                                </td>
                                <td className="px-2.5 py-2 text-right font-mono whitespace-nowrap">
                                  {desc > 0 ? <span className="text-rose-600">- C$ {desc.toFixed(2)}</span> : <span className="text-gray-300">—</span>}
                                </td>
                                <td className="px-2.5 py-2 text-right font-mono font-bold text-gray-900 whitespace-nowrap">
                                  C$ {lineSub.toFixed(2)}
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Resumen por rubro y total */}
                <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2">
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    {breakdown.productos > 0 && (
                      <span className="bg-amber-50 text-amber-800 border border-amber-200 px-2 py-0.5 rounded-lg font-bold font-mono">
                        Repuestos: C$ {breakdown.productos.toFixed(2)}
                      </span>
                    )}
                    {breakdown.serviciosTaller > 0 && (
                      <span className="bg-indigo-50 text-indigo-800 border border-indigo-200 px-2 py-0.5 rounded-lg font-bold font-mono">
                        Serv. Taller: C$ {breakdown.serviciosTaller.toFixed(2)}
                      </span>
                    )}
                    {breakdown.serviciosGenerales > 0 && (
                      <span className="bg-sky-50 text-sky-800 border border-sky-200 px-2 py-0.5 rounded-lg font-bold font-mono">
                        Otros Serv.: C$ {breakdown.serviciosGenerales.toFixed(2)}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-3 ml-auto text-xs">
                    {descuentoTotal > 0 && (
                      <>
                        <span className="text-gray-500 font-mono">
                          Subtotal: <strong className="text-gray-700">C$ {subtotalDoc.toFixed(2)}</strong>
                        </span>
                        <span className="text-rose-600 font-mono font-bold">
                          Desc: - C$ {descuentoTotal.toFixed(2)}
                        </span>
                      </>
                    )}
                    <div className="text-right">
                      <span className="text-[10px] font-bold uppercase text-gray-500 mr-1.5">Total</span>
                      <span className={`font-mono font-black text-base ${isAnulada ? 'text-rose-500 line-through' : 'text-blue-700'}`}>
                        C$ {total.toFixed(2)}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Footer compacto */}
              <div className="px-4 py-2.5 bg-gray-50 border-t border-gray-200 flex items-center justify-between gap-2 shrink-0">
                <div>
                  {canAnularVenta && !isAnulada && (
                    <button
                      type="button"
                      onClick={async () => {
                        const ok = await handleDeleteVenta(v);
                        if (ok) setSelectedVentaDetail(null);
                      }}
                      className="px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Trash2 size={14} />
                      Anular Factura
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedVentaDetail(null)}
                  className="px-4 py-1.5 bg-slate-800 hover:bg-slate-900 text-white rounded-lg text-xs font-bold cursor-pointer transition-colors"
                >
                  Cerrar
                </button>
              </div>
            </div>
          </div>
        );
      })()}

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
