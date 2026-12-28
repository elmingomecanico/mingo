import React, { useMemo, useRef, useState } from 'react';
import { useReactToPrint } from 'react-to-print';
import {
  X, Printer, ArrowDownRight, ArrowUpRight, Banknote, Receipt,
  CheckCircle2, AlertTriangle, Wallet, ChevronDown, ChevronRight, Wrench, Package
} from 'lucide-react';
import { mergeTurnoMovements, normalizePaymentMethod } from '../../utils/cashTurnoService';
import {
  getLocalDateKey, formatDateTimeNI, formatTimeNI, formatSucursalLabel
} from '../../utils/dateUtils';

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const methodBadgeClass = (mp) => {
  if (mp === 'Efectivo') return 'bg-emerald-100 text-emerald-800 border-emerald-200';
  if (mp === 'Transferencia') return 'bg-blue-100 text-blue-800 border-blue-200';
  if (mp === 'Tarjeta') return 'bg-indigo-100 text-indigo-800 border-indigo-200';
  if (mp === 'Crédito' || mp === 'Crédito Empleado') return 'bg-amber-100 text-amber-800 border-amber-200';
  return 'bg-gray-100 text-gray-700 border-gray-200';
};

export default function CashShiftAuditModal({
  turno,
  ventas = [],
  movimientosCaja = [],
  sucursalesList = [],
  onClose
}) {
  const [filterMode, setFilterMode] = useState('todos'); // 'todos' | 'entradas' | 'salidas' | 'efectivo'
  const [showAnuladas, setShowAnuladas] = useState(false);
  const [expandedSaleId, setExpandedSaleId] = useState(null);
  const printRef = useRef();

  const handlePrint = useReactToPrint({
    contentRef: printRef,
    documentTitle: `Auditoria_Movimientos_${turno?.numero_turno || turno?.id || 'Caja'}`,
    pageStyle: `@page { size: letter portrait; margin: 10mm; } @media print { body { -webkit-print-color-adjust: exact; } .no-print { display: none !important; } }`
  });

  const auditData = useMemo(() => {
    if (!turno) return null;
    const turnoDay = getLocalDateKey(turno.fecha_apertura);

    const matchesShift = (v) => {
      if (!v) return false;
      if (v.id_turno) return v.id_turno === turno.id;
      return (
        Boolean(turno.id_caja) &&
        v.id_caja === turno.id_caja &&
        v.sucursal === turno.sucursal &&
        Boolean(turnoDay) &&
        getLocalDateKey(v.fecha) === turnoDay
      );
    };

    const activeSales = ventas
      .filter((v) => v && v.estado !== 'Anulada' && matchesShift(v))
      .sort((a, b) => new Date(a.fecha || 0) - new Date(b.fecha || 0));

    const voidedSales = ventas
      .filter((v) => v && v.estado === 'Anulada' && matchesShift(v))
      .sort((a, b) => new Date(a.fecha || 0) - new Date(b.fecha || 0));

    let ventasEfectivo = 0;
    let ventasTransferencia = 0;
    let ventasTarjeta = 0;
    let ventasCredito = 0;
    let ventasCreditoEmp = 0;

    activeSales.forEach((v) => {
      const total = Number(v.total || 0);
      const mp = normalizePaymentMethod(v.metodo_pago);
      if (mp === 'Efectivo') ventasEfectivo += total;
      else if (mp === 'Transferencia') ventasTransferencia += total;
      else if (mp === 'Tarjeta') ventasTarjeta += total;
      else if (mp === 'Crédito Empleado') ventasCreditoEmp += total;
      else if (mp === 'Crédito') ventasCredito += total;
    });

    const { ingresosList, salidasList, totalIngresosEfectivo, totalSalidasEfectivo } = mergeTurnoMovements(
      turno.movimientos,
      movimientosCaja,
      turno.id
    );

    const ingresosAsc = [...ingresosList].sort((a, b) => new Date(a.fecha || 0) - new Date(b.fecha || 0));
    const salidasAsc = [...salidasList].sort((a, b) => new Date(a.fecha || 0) - new Date(b.fecha || 0));

    const fondoInicial = round2(turno.total_inicial_cordobas);
    const efectivoTeorico = round2(fondoInicial + ventasEfectivo + totalIngresosEfectivo - totalSalidasEfectivo);
    const isClosed = turno.estado === 'Cerrada';
    const contado = isClosed ? round2(turno.total_contado_cordobas) : null;
    const diferencia = isClosed ? round2((contado ?? 0) - efectivoTeorico) : null;

    return {
      activeSales,
      voidedSales,
      ventasEfectivo: round2(ventasEfectivo),
      ventasTransferencia: round2(ventasTransferencia),
      ventasTarjeta: round2(ventasTarjeta),
      ventasCredito: round2(ventasCredito),
      ventasCreditoEmp: round2(ventasCreditoEmp),
      ingresosList: ingresosAsc,
      salidasList: salidasAsc,
      totalIngresosEfectivo: round2(totalIngresosEfectivo),
      totalSalidasEfectivo: round2(totalSalidasEfectivo),
      fondoInicial,
      efectivoTeorico,
      isClosed,
      contado,
      diferencia
    };
  }, [turno, ventas, movimientosCaja]);

  if (!turno || !auditData) return null;

  const visibleSales = filterMode === 'efectivo'
    ? auditData.activeSales.filter((v) => normalizePaymentMethod(v.metodo_pago) === 'Efectivo')
    : auditData.activeSales;

  const showEntradas = filterMode === 'todos' || filterMode === 'entradas' || filterMode === 'efectivo';
  const showSalidas = filterMode === 'todos' || filterMode === 'salidas' || filterMode === 'efectivo';

  const getSaleItemsText = (v) => {
    if (!Array.isArray(v.items) || v.items.length === 0) return '-';
    return v.items
      .map((i) => `${i.cantidad ?? i.qty ?? 1}x ${i.name || i.nombre || 'Art.'}${i.detalle_servicio ? ` (${i.detalle_servicio})` : ''}`)
      .join(', ');
  };

  return (
    <div className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-2 sm:p-4 backdrop-blur-sm animate-in fade-in overflow-hidden">
      <div className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-6xl shadow-2xl overflow-hidden flex flex-col max-h-[94vh]">
        {/* Sticky Dark Header */}
        <div className="p-4 sm:p-5 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-3 shrink-0 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-indigo-500/20 border border-indigo-400/30 text-indigo-300 flex items-center justify-center shrink-0">
              <Receipt size={20} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="font-black text-base sm:text-lg leading-tight">
                  Auditoría de Movimientos — {turno.numero_turno || turno.id}
                </h2>
                <span className={`text-[10px] font-black px-2 py-0.5 rounded-full ${
                  auditData.isClosed ? 'bg-slate-700 text-slate-200' : 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'
                }`}>
                  {turno.estado || 'Abierta'}
                </span>
              </div>
              <p className="text-[11px] text-slate-300 flex items-center gap-2 flex-wrap mt-0.5">
                <span><strong>Cajero:</strong> {turno.cajero_nombre || turno.usuario_apertura || 'Cajero'}</span>
                <span>•</span>
                <span>{formatSucursalLabel(turno.sucursal, sucursalesList)}</span>
                <span>•</span>
                <span>Ap: {turno.fecha_apertura ? formatDateTimeNI(turno.fecha_apertura) : 'N/A'}</span>
                {turno.fecha_cierre && (
                  <>
                    <span>•</span>
                    <span>Ci: {formatDateTimeNI(turno.fecha_cierre)}</span>
                  </>
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handlePrint}
              className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Printer size={14} /> Imprimir Auditoría
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl hover:bg-white/10 transition-colors cursor-pointer"
              aria-label="Cerrar"
            >
              <X size={20} />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="p-4 sm:p-5 overflow-y-auto flex-1 bg-gray-50/50">
          <div ref={printRef} className="space-y-4">
            {/* Encabezado solo al imprimir */}
            <div className="hidden print:block border-b-2 border-gray-900 pb-2 mb-3">
              <h1 className="text-lg font-black">Taller y Repuestos El Mingo — Auditoría de Turno {turno.numero_turno || turno.id}</h1>
              <p className="text-xs text-gray-700">
                Cajero: <strong>{turno.cajero_nombre || 'Cajero'}</strong> · Sede: {formatSucursalLabel(turno.sucursal, sucursalesList)} · Estado: {turno.estado || 'Abierta'}
              </p>
              <p className="text-xs text-gray-600">
                Apertura: {turno.fecha_apertura ? formatDateTimeNI(turno.fecha_apertura) : 'N/A'}
                {turno.fecha_cierre ? ` · Cierre: ${formatDateTimeNI(turno.fecha_cierre)}` : ''}
              </p>
            </div>

            {/* Tarjetas de Resumen de Cuadre en Gaveta */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
              <div className="bg-white border border-gray-200 rounded-xl p-3">
                <span className="text-[10px] font-bold uppercase text-gray-500 block">Fondo Inicial</span>
                <span className="text-sm sm:text-base font-black text-gray-800 font-mono">C$ {auditData.fondoInicial.toFixed(2)}</span>
              </div>
              <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3">
                <span className="text-[10px] font-bold uppercase text-emerald-700 block">+ Ventas Efectivo</span>
                <span className="text-sm sm:text-base font-black text-emerald-700 font-mono">C$ {auditData.ventasEfectivo.toFixed(2)}</span>
              </div>
              <div className="bg-teal-50 border border-teal-200 rounded-xl p-3">
                <span className="text-[10px] font-bold uppercase text-teal-700 block">+ Otros Ingresos / Abonos</span>
                <span className="text-sm sm:text-base font-black text-teal-700 font-mono">C$ {auditData.totalIngresosEfectivo.toFixed(2)}</span>
              </div>
              <div className="bg-rose-50 border border-rose-200 rounded-xl p-3">
                <span className="text-[10px] font-bold uppercase text-rose-700 block">- Salidas / Egresos</span>
                <span className="text-sm sm:text-base font-black text-rose-700 font-mono">C$ {auditData.totalSalidasEfectivo.toFixed(2)}</span>
              </div>
              <div className="bg-slate-900 text-white rounded-xl p-3">
                <span className="text-[10px] font-bold uppercase text-slate-300 block">= Efectivo Teórico</span>
                <span className="text-sm sm:text-base font-black text-amber-300 font-mono">C$ {auditData.efectivoTeorico.toFixed(2)}</span>
              </div>
              <div className={`border rounded-xl p-3 ${
                !auditData.isClosed
                  ? 'bg-gray-50 border-gray-200'
                  : Math.abs(auditData.diferencia || 0) < 0.01
                    ? 'bg-emerald-50 border-emerald-300'
                    : (auditData.diferencia || 0) > 0
                      ? 'bg-blue-50 border-blue-300'
                      : 'bg-rose-50 border-rose-300'
              }`}>
                <span className="text-[10px] font-bold uppercase text-gray-600 block">Contado / Diferencia</span>
                {auditData.isClosed ? (
                  <>
                    <span className="text-sm font-black text-gray-900 font-mono block">C$ {(auditData.contado ?? 0).toFixed(2)}</span>
                    <span className={`text-[11px] font-black font-mono ${
                      Math.abs(auditData.diferencia || 0) < 0.01
                        ? 'text-emerald-700'
                        : (auditData.diferencia || 0) > 0 ? 'text-blue-700' : 'text-rose-700'
                    }`}>
                      {Math.abs(auditData.diferencia || 0) < 0.01
                        ? '✓ Exacto'
                        : `${(auditData.diferencia || 0) > 0 ? '+' : '-'}${Math.abs(auditData.diferencia || 0).toFixed(2)}`}
                    </span>
                  </>
                ) : (
                  <span className="text-xs font-bold text-gray-400 italic">Caja abierta</span>
                )}
              </div>
            </div>

            {/* Barra informativa de otros métodos (NO entran a gaveta) */}
            <div className="bg-slate-100 border border-slate-200 rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-3 text-slate-700 font-mono">
                <span><strong className="text-blue-700 font-sans">Transferencias:</strong> C$ {auditData.ventasTransferencia.toFixed(2)}</span>
                <span><strong className="text-indigo-700 font-sans">Tarjetas:</strong> C$ {auditData.ventasTarjeta.toFixed(2)}</span>
                <span><strong className="text-amber-700 font-sans">Crédito Clientes:</strong> C$ {auditData.ventasCredito.toFixed(2)}</span>
                <span><strong className="text-purple-700 font-sans">Crédito Empleados:</strong> C$ {auditData.ventasCreditoEmp.toFixed(2)}</span>
              </div>
              <span className="text-[10px] font-bold uppercase text-slate-500 italic">
                No entran al efectivo físico en gaveta
              </span>
            </div>

            {/* Filtros */}
            <div className="flex flex-wrap items-center justify-between gap-2 no-print">
              <div className="inline-flex rounded-xl bg-white border border-gray-200 p-0.5 flex-wrap">
                {[
                  { id: 'todos', label: 'Todos' },
                  { id: 'entradas', label: `Solo Entradas (${auditData.activeSales.length + auditData.ingresosList.length})` },
                  { id: 'salidas', label: `Solo Salidas (${auditData.salidasList.length})` },
                  { id: 'efectivo', label: 'Solo Efectivo en Gaveta' }
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setFilterMode(opt.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-all ${
                      filterMode === opt.id ? 'bg-slate-900 text-white shadow-xs' : 'text-gray-600 hover:text-gray-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {auditData.voidedSales.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowAnuladas((v) => !v)}
                  className="text-xs font-bold text-rose-700 bg-rose-50 border border-rose-200 px-3 py-1.5 rounded-xl cursor-pointer hover:bg-rose-100"
                >
                  {showAnuladas ? 'Ocultar' : 'Ver'} Anuladas ({auditData.voidedSales.length})
                </button>
              )}
            </div>

            {/* SECCIÓN 1: ENTRADAS / INGRESOS */}
            {showEntradas && (
              <div className="space-y-4">
                {/* 1A: Ventas / Facturas del turno */}
                <div className="bg-white rounded-2xl border border-emerald-200 overflow-hidden shadow-xs">
                  <div className="px-4 py-2.5 bg-emerald-50 border-b border-emerald-100 flex items-center justify-between">
                    <h3 className="font-black text-xs sm:text-sm text-emerald-900 flex items-center gap-1.5 flex-wrap">
                      <ArrowDownRight size={16} className="text-emerald-600" />
                      1A. Entradas — Ventas / Facturas del Turno ({visibleSales.length})
                      <span className="text-[10px] font-semibold text-emerald-700/80 no-print">· Clic en una factura para desglosar</span>
                    </h3>
                    <span className="font-mono font-black text-xs text-emerald-800">
                      Efectivo: C$ {auditData.ventasEfectivo.toFixed(2)}
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead className="bg-gray-50 text-gray-500 font-bold uppercase text-[10px] border-b border-gray-100">
                        <tr>
                          <th className="px-3 py-2">Hora</th>
                          <th className="px-3 py-2"># Factura</th>
                          <th className="px-3 py-2">Cliente</th>
                          <th className="px-3 py-2">Detalle / Artículos</th>
                          <th className="px-3 py-2 text-center">Método</th>
                          <th className="px-3 py-2 text-right">Efectivo Gaveta</th>
                          <th className="px-3 py-2 text-right">Total Factura</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {visibleSales.length === 0 ? (
                          <tr><td colSpan="7" className="p-5 text-center text-gray-400">No hay facturas en este filtro.</td></tr>
                        ) : (
                          visibleSales.map((v) => {
                            const mp = normalizePaymentMethod(v.metodo_pago);
                            const isEf = mp === 'Efectivo';
                            const total = Number(v.total || 0);
                            const isExpanded = expandedSaleId === v.id;
                            const items = Array.isArray(v.items) ? v.items : [];
                            const subtotalBruto = v.subtotal_bruto !== undefined
                              ? Number(v.subtotal_bruto)
                              : items.reduce((s, it) => {
                                  const q = Number(it.cantidad ?? it.qty ?? 1);
                                  const u = Number(it.precio_unitario ?? it.price ?? 0);
                                  return s + (it.subtotal_bruto !== undefined ? Number(it.subtotal_bruto) : q * u);
                                }, 0);
                            const descTotal = v.descuento_total !== undefined
                              ? Number(v.descuento_total)
                              : items.reduce((s, it) => s + Number(it.descuento ?? it.discount ?? 0), 0);

                            return (
                              <React.Fragment key={v.id}>
                                <tr
                                  onClick={() => setExpandedSaleId((prev) => (prev === v.id ? null : v.id))}
                                  className={`cursor-pointer transition-colors ${
                                    isExpanded
                                      ? 'bg-blue-50/90 border-l-4 border-l-blue-600 font-semibold'
                                      : 'hover:bg-gray-50'
                                  }`}
                                >
                                  <td className="px-3 py-2 font-mono text-gray-600 whitespace-nowrap">
                                    {v.fecha ? formatTimeNI(v.fecha) : '-'}
                                  </td>
                                  <td className="px-3 py-2 font-mono font-black text-blue-700 whitespace-nowrap">
                                    <span className="inline-flex items-center gap-1">
                                      {isExpanded
                                        ? <ChevronDown size={13} className="text-blue-600 shrink-0" />
                                        : <ChevronRight size={13} className="text-gray-400 shrink-0" />}
                                      {v.numero_factura || v.id}
                                    </span>
                                  </td>
                                  <td className="px-3 py-2 font-bold text-gray-800 whitespace-normal max-w-[160px]">
                                    {v.nombre_empleado_deudor || v.nombre_cliente || 'Mostrador'}
                                  </td>
                                  <td className="px-3 py-2 text-gray-600 whitespace-normal min-w-[180px] max-w-[300px] leading-snug">
                                    {getSaleItemsText(v)}
                                  </td>
                                  <td className="px-3 py-2 text-center whitespace-nowrap">
                                    <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold border ${methodBadgeClass(mp)}`}>
                                      {mp}
                                    </span>
                                  </td>
                                  <td className="px-3 py-2 text-right font-mono font-bold whitespace-nowrap">
                                    {isEf ? <span className="text-emerald-700">+ C$ {total.toFixed(2)}</span> : <span className="text-gray-400">—</span>}
                                  </td>
                                  <td className="px-3 py-2 text-right font-mono font-black text-gray-900 whitespace-nowrap">
                                    C$ {total.toFixed(2)}
                                  </td>
                                </tr>

                                {isExpanded && (
                                  <tr className="bg-blue-50/40">
                                    <td colSpan="7" className="px-3 sm:px-4 py-3">
                                      <div className="bg-white rounded-xl border border-blue-200 shadow-xs overflow-hidden">
                                        {/* Cabecera del desglose */}
                                        <div className="px-3.5 py-2 bg-blue-50/80 border-b border-blue-100 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                          <div className="flex flex-wrap items-center gap-2 text-blue-950">
                                            <span className="font-mono font-black text-blue-700 bg-white border border-blue-200 px-2 py-0.5 rounded">
                                              {v.numero_factura || v.id}
                                            </span>
                                            <span><strong>Cliente:</strong> {v.nombre_empleado_deudor || v.nombre_cliente || 'CLIENTE DE MOSTRADOR'}</span>
                                            {v.nombre_mecanico && (
                                              <span className="inline-flex items-center gap-1 bg-indigo-100 text-indigo-800 px-2 py-0.5 rounded-full font-bold">
                                                <Wrench size={11} /> {v.nombre_mecanico}
                                              </span>
                                            )}
                                            {v.nombre_cuenta_bancaria && (
                                              <span className="text-blue-800 font-semibold">
                                                · Banco: {v.nombre_cuenta_bancaria}{v.referencia_bancaria ? ` (Ref: ${v.referencia_bancaria})` : ''}
                                              </span>
                                            )}
                                          </div>
                                          <div className="text-gray-600">
                                            Cajero: <strong>{v.cajero || 'POS'}</strong>
                                          </div>
                                        </div>

                                        {/* Tabla de líneas / artículos */}
                                        <div className="overflow-x-auto">
                                          <table className="w-full text-left text-xs border-collapse">
                                            <thead className="bg-gray-50 text-gray-500 font-bold uppercase text-[10px] border-b border-gray-100">
                                              <tr>
                                                <th className="px-3 py-2">Tipo</th>
                                                <th className="px-3 py-2">Descripción / Detalle</th>
                                                <th className="px-3 py-2 text-center">Cant.</th>
                                                <th className="px-3 py-2 text-right">P. Unitario</th>
                                                <th className="px-3 py-2 text-right">Desc.</th>
                                                <th className="px-3 py-2 text-right">Subtotal</th>
                                              </tr>
                                            </thead>
                                            <tbody className="divide-y divide-gray-100">
                                              {items.length === 0 ? (
                                                <tr>
                                                  <td colSpan="6" className="p-3 text-center text-gray-400">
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
                                                    : Math.max(0, round2(qty * unitPrice - desc));
                                                  const code = it.codigo || it.code || '';

                                                  return (
                                                    <tr key={idx} className="hover:bg-slate-50">
                                                      <td className="px-3 py-2 whitespace-nowrap">
                                                        {isService ? (
                                                          <span className="inline-flex items-center gap-1 text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200 px-1.5 py-0.5 rounded">
                                                            <Wrench size={10} /> Servicio
                                                          </span>
                                                        ) : (
                                                          <span className="inline-flex items-center gap-1 text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-200 px-1.5 py-0.5 rounded">
                                                            <Package size={10} /> Producto
                                                          </span>
                                                        )}
                                                      </td>
                                                      <td className="px-3 py-2 whitespace-normal min-w-[200px]">
                                                        <div className="font-bold text-gray-800">
                                                          {it.name || it.nombre || 'Artículo'}
                                                          {code && (
                                                            <span className="ml-1.5 font-mono text-[10px] font-normal text-gray-500 bg-gray-100 px-1.5 py-0.5 rounded">
                                                              {code}
                                                            </span>
                                                          )}
                                                        </div>
                                                        {it.detalle_servicio && (
                                                          <div className="text-[11px] text-indigo-700 font-medium mt-0.5">
                                                            Detalle: {it.detalle_servicio}
                                                          </div>
                                                        )}
                                                      </td>
                                                      <td className="px-3 py-2 text-center font-mono font-bold text-gray-800 whitespace-nowrap">
                                                        {qty}{it.unidad_medida ? ` ${it.unidad_medida}` : ''}
                                                      </td>
                                                      <td className="px-3 py-2 text-right font-mono text-gray-700 whitespace-nowrap">
                                                        C$ {round2(unitPrice).toFixed(2)}
                                                      </td>
                                                      <td className="px-3 py-2 text-right font-mono whitespace-nowrap">
                                                        {desc > 0
                                                          ? <span className="text-amber-700 font-bold">- C$ {round2(desc).toFixed(2)}</span>
                                                          : <span className="text-gray-400">—</span>}
                                                      </td>
                                                      <td className="px-3 py-2 text-right font-mono font-black text-gray-900 whitespace-nowrap">
                                                        C$ {round2(lineSub).toFixed(2)}
                                                      </td>
                                                    </tr>
                                                  );
                                                })
                                              )}
                                            </tbody>
                                            <tfoot className="bg-slate-50 border-t border-gray-200 text-xs">
                                              <tr>
                                                <td colSpan="5" className="px-3 py-2 text-right text-gray-600 font-semibold">
                                                  <span>Subtotal bruto: <strong className="font-mono text-gray-800">C$ {round2(subtotalBruto).toFixed(2)}</strong></span>
                                                  {descTotal > 0 && (
                                                    <span className="ml-3 text-amber-700">Descuento: <strong className="font-mono">- C$ {round2(descTotal).toFixed(2)}</strong></span>
                                                  )}
                                                  <span className="ml-3 uppercase text-[10px] font-black text-gray-700">Total Factura:</span>
                                                </td>
                                                <td className="px-3 py-2 text-right font-mono font-black text-sm text-blue-900 whitespace-nowrap">
                                                  C$ {total.toFixed(2)}
                                                </td>
                                              </tr>
                                            </tfoot>
                                          </table>
                                        </div>
                                      </div>
                                    </td>
                                  </tr>
                                )}
                              </React.Fragment>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* 1B: Otros Ingresos / Abonos en Efectivo */}
                <div className="bg-white rounded-2xl border border-teal-200 overflow-hidden shadow-xs">
                  <div className="px-4 py-2.5 bg-teal-50 border-b border-teal-100 flex items-center justify-between">
                    <h3 className="font-black text-xs sm:text-sm text-teal-900 flex items-center gap-1.5">
                      <Banknote size={16} className="text-teal-600" />
                      1B. Entradas — Otros Ingresos / Abonos en Efectivo ({auditData.ingresosList.length})
                    </h3>
                    <span className="font-mono font-black text-xs text-teal-800">
                      + C$ {auditData.totalIngresosEfectivo.toFixed(2)}
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead className="bg-gray-50 text-gray-500 font-bold uppercase text-[10px] border-b border-gray-100">
                        <tr>
                          <th className="px-3 py-2">Hora</th>
                          <th className="px-3 py-2">Tipo</th>
                          <th className="px-3 py-2">Motivo / Concepto</th>
                          <th className="px-3 py-2">Cliente / Empleado</th>
                          <th className="px-3 py-2">Cajero</th>
                          <th className="px-3 py-2 text-right">Monto</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {auditData.ingresosList.length === 0 ? (
                          <tr><td colSpan="6" className="p-5 text-center text-gray-400">Sin abonos ni otros ingresos en efectivo registrados en este turno.</td></tr>
                        ) : (
                          auditData.ingresosList.map((m) => (
                            <tr key={m.id} className="hover:bg-gray-50">
                              <td className="px-3 py-2 font-mono text-gray-600 whitespace-nowrap">
                                {m.fecha ? formatTimeNI(m.fecha) : '-'}
                              </td>
                              <td className="px-3 py-2 whitespace-nowrap">
                                <span className="bg-teal-50 text-teal-800 border border-teal-200 px-2 py-0.5 rounded-full text-[10px] font-bold">
                                  {m.tipo || 'Ingreso'}
                                </span>
                              </td>
                              <td className="px-3 py-2 text-gray-700 whitespace-normal max-w-[260px]">{m.motivo || '-'}</td>
                              <td className="px-3 py-2 font-semibold text-gray-800">{m.beneficiario || m.pagado_por || '-'}</td>
                              <td className="px-3 py-2 text-gray-600">{m.cajero || '-'}</td>
                              <td className="px-3 py-2 text-right font-mono font-black text-teal-700 whitespace-nowrap">
                                + C$ {Number(m.monto_cordobas ?? m.monto ?? 0).toFixed(2)}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* SECCIÓN 2: SALIDAS / EGRESOS DE EFECTIVO */}
            {showSalidas && (
              <div className="bg-white rounded-2xl border border-rose-200 overflow-hidden shadow-xs">
                <div className="px-4 py-2.5 bg-rose-50 border-b border-rose-100 flex items-center justify-between">
                  <h3 className="font-black text-xs sm:text-sm text-rose-900 flex items-center gap-1.5">
                    <ArrowUpRight size={16} className="text-rose-600" />
                    2. Salidas / Egresos de Efectivo ({auditData.salidasList.length})
                  </h3>
                  <span className="font-mono font-black text-xs text-rose-800">
                    - C$ {auditData.totalSalidasEfectivo.toFixed(2)}
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-gray-50 text-gray-500 font-bold uppercase text-[10px] border-b border-gray-100">
                      <tr>
                        <th className="px-3 py-2">Hora</th>
                        <th className="px-3 py-2">Tipo</th>
                        <th className="px-3 py-2">Motivo / Concepto</th>
                        <th className="px-3 py-2">Beneficiario / Recibido por</th>
                        <th className="px-3 py-2">Autorizado por</th>
                        <th className="px-3 py-2">Cajero</th>
                        <th className="px-3 py-2 text-right">Monto</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {auditData.salidasList.length === 0 ? (
                        <tr><td colSpan="7" className="p-5 text-center text-gray-400">Sin salidas de efectivo registradas en este turno.</td></tr>
                      ) : (
                        auditData.salidasList.map((m) => (
                          <tr key={m.id} className="hover:bg-gray-50">
                            <td className="px-3 py-2 font-mono text-gray-600 whitespace-nowrap">
                              {m.fecha ? formatTimeNI(m.fecha) : '-'}
                            </td>
                            <td className="px-3 py-2 whitespace-nowrap">
                              <span className="bg-rose-50 text-rose-800 border border-rose-200 px-2 py-0.5 rounded-full text-[10px] font-bold">
                                {m.tipo || 'Salida'}
                              </span>
                            </td>
                            <td className="px-3 py-2 text-gray-700 whitespace-normal max-w-[260px]">{m.motivo || '-'}</td>
                            <td className="px-3 py-2 font-semibold text-gray-800">{m.beneficiario || m.recibido_por || '-'}</td>
                            <td className="px-3 py-2 text-gray-600">{m.autorizado_por || '-'}</td>
                            <td className="px-3 py-2 text-gray-600">{m.cajero || '-'}</td>
                            <td className="px-3 py-2 text-right font-mono font-black text-rose-700 whitespace-nowrap">
                              - C$ {Number(m.monto_cordobas ?? m.monto ?? 0).toFixed(2)}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Facturas Anuladas (opcional) */}
            {showAnuladas && auditData.voidedSales.length > 0 && (
              <div className="bg-white rounded-2xl border border-gray-300 overflow-hidden shadow-xs">
                <div className="px-4 py-2 bg-gray-100 border-b border-gray-200 text-xs font-black text-gray-700">
                  Facturas Anuladas del Turno ({auditData.voidedSales.length}) — No suman al efectivo
                </div>
                <div className="divide-y divide-gray-100">
                  {auditData.voidedSales.map((v) => (
                    <div key={v.id} className="px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-gray-500 line-through">
                      <span>
                        <strong className="font-mono">{v.numero_factura || v.id}</strong> · {v.nombre_cliente || 'Mostrador'} · {v.motivo_anulacion || 'Anulada'}
                      </span>
                      <span className="font-mono">C$ {Number(v.total || 0).toFixed(2)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="p-3 sm:p-4 bg-white border-t border-gray-200 flex justify-between items-center gap-2 shrink-0 no-print">
          <div className="text-[11px] text-gray-500 flex items-center gap-1.5">
            {auditData.isClosed && Math.abs(auditData.diferencia || 0) < 0.01 ? (
              <><CheckCircle2 size={14} className="text-emerald-600" /> Turno cuadrado exactamente.</>
            ) : auditData.isClosed ? (
              <><AlertTriangle size={14} className="text-amber-600" /> Diferencia de arqueo: C$ {Number(auditData.diferencia || 0).toFixed(2)}</>
            ) : (
              <><Wallet size={14} className="text-blue-600" /> Turno abierto — montos actualizados en vivo.</>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 rounded-xl bg-gray-900 hover:bg-black text-white text-xs font-bold cursor-pointer"
          >
            Cerrar Auditoría
          </button>
        </div>
      </div>
    </div>
  );
}
