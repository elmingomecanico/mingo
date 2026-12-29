import React, { useState, useEffect, useRef } from 'react';
import { Lock, Calculator, CheckCircle2, AlertTriangle, Printer, X, FileText, ArrowUpRight, ShieldCheck } from 'lucide-react';
import { ref, onValue, update, get } from 'firebase/database';
import { rtdb } from '../firebase';
import toast from 'react-hot-toast';
import { useReactToPrint } from 'react-to-print';
import MoneyCounterModal from './MoneyCounterModal';
import CashTicketPrinter from './CashTicketPrinter';
import { notifyMovementByEmail } from '../utils/emailNotificationService';
import { getSaleBreakdown, formatTimeNI } from '../utils/dateUtils';
import { normalizePaymentMethod, mergeTurnoMovements, recalculateTurnoTotals } from '../utils/cashTurnoService';
import { useConfirm } from '../context/ConfirmContext';
import { round2, sanitizeDecimalInput } from '../utils/numberUtils';
import { logSystemAudit } from '../utils/integrityService';

export default function CashCloseModal({
  isOpen,
  onClose,
  activeTurno,
  currentUser,
  salesList = [],
  onCloseSuccess = () => {}
}) {
  const { confirm } = useConfirm();
  const [montoContadoNio, setMontoContadoNio] = useState('');
  const [montoContadoUsd, setMontoContadoUsd] = useState('');
  const [tipoCambio, setTipoCambio] = useState(36.6240);
  const [desgloseCounts, setDesgloseCounts] = useState(null);
  const [observaciones, setObservaciones] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setMontoContadoNio('');
      setMontoContadoUsd('');
      setDesgloseCounts(null);
      setObservaciones('');
      setClosedTurnoData(null);
      setIsCounterOpen(false);
    }
  }, [isOpen]);

  // Sincronizar tasa de cambio oficial desde RTDB
  useEffect(() => {
    const tcRef = ref(rtdb, 'configuracion/tasa_cambio');
    const unsub = onValue(tcRef, (snap) => {
      if (snap.exists()) {
        const val = snap.val();
        const num = parseFloat(val?.valor || val);
        if (num > 0) setTipoCambio(num);
      }
    });
    return () => unsub();
  }, []);

  const [turnoMovsObj, setTurnoMovsObj] = useState({});
  const [globalMovsList, setGlobalMovsList] = useState([]);
  const [isCounterOpen, setIsCounterOpen] = useState(false);

  // Para modal de ticket final tras cerrar
  const [closedTurnoData, setClosedTurnoData] = useState(null);
  const printRef = useRef();
  const handlePrint = useReactToPrint({
    contentRef: printRef,
    documentTitle: `Cierre_Caja_${closedTurnoData?.numero_turno || 'POS'}`,
    pageStyle: `@page { size: 80mm auto; margin: 0; } @media print { body { -webkit-print-color-adjust: exact; } .no-print, button { display: none !important; } }`
  });

  // Cargar movimientos de entrada y salida del turno actual (subnodo + global deduplicado)
  useEffect(() => {
    if (!activeTurno?.id) return;
    const unsubSub = onValue(ref(rtdb, `turnos_caja/${activeTurno.id}/movimientos`), (snapshot) => {
      setTurnoMovsObj(snapshot.exists() ? (snapshot.val() || {}) : {});
    });
    const unsubGlobal = onValue(ref(rtdb, 'movimientos_caja'), (snapshot) => {
      if (snapshot.exists()) {
        setGlobalMovsList(
          Object.entries(snapshot.val())
            .map(([id, m]) => ({ id, ...m }))
            .filter(m => m && m.id_turno === activeTurno.id)
        );
      } else {
        setGlobalMovsList([]);
      }
    });
    return () => { unsubSub(); unsubGlobal(); };
  }, [activeTurno?.id]);

  if (!isOpen || !activeTurno) return null;

  // Filtrar ventas estrictamente correspondientes a este turno (evita mezcla entre 2 cajas abiertas)
  const turnoSales = salesList.filter(s => {
    if (s.id_turno) {
      return s.id_turno === activeTurno.id;
    }
    const sameCaja = !s.id_caja || !activeTurno.id_caja || s.id_caja === activeTurno.id_caja;
    const sameSuc = !s.sucursal || !activeTurno.sucursal || s.sucursal === activeTurno.sucursal;
    return sameCaja && sameSuc && Boolean(activeTurno.fecha_apertura) && new Date(s.fecha) >= new Date(activeTurno.fecha_apertura);
  });

  const breakdownTotals = turnoSales.reduce(
    (acc, s) => {
      const b = getSaleBreakdown(s);
      acc.productos += b.productos;
      acc.servicios += b.serviciosTotal;
      acc.serviciosTaller += b.serviciosTaller;
      acc.serviciosGenerales += b.serviciosGenerales;
      return acc;
    },
    { productos: 0, servicios: 0, serviciosTaller: 0, serviciosGenerales: 0 }
  );

  const totalVentasEfectivo = turnoSales
    .filter(s => normalizePaymentMethod(s.metodo_pago) === 'Efectivo')
    .reduce((sum, s) => sum + (parseFloat(s.total) || 0), 0);

  const totalVentasTarjeta = turnoSales
    .filter(s => normalizePaymentMethod(s.metodo_pago) === 'Tarjeta')
    .reduce((sum, s) => sum + (parseFloat(s.total) || 0), 0);

  const totalVentasTransferencia = turnoSales
    .filter(s => normalizePaymentMethod(s.metodo_pago) === 'Transferencia')
    .reduce((sum, s) => sum + (parseFloat(s.total) || 0), 0);

  const totalVentasCredito = turnoSales
    .filter(s => {
      const mp = normalizePaymentMethod(s.metodo_pago);
      return mp === 'Crédito' || mp === 'Crédito Empleado';
    })
    .reduce((sum, s) => sum + (parseFloat(s.total) || 0), 0);

  const granTotalVendido = totalVentasEfectivo + totalVentasTarjeta + totalVentasTransferencia + totalVentasCredito;

  // Entradas (abonos CxC / ingresos manuales) y salidas (gastos, retiros, pagos a proveedores) deduplicadas
  const {
    allList: movimientosList,
    ingresosList,
    salidasList,
    totalIngresosEfectivo,
    totalSalidasEfectivo
  } = mergeTurnoMovements(turnoMovsObj, globalMovsList, activeTurno.id);

  // Fondo Inicial
  const fondoInicial = round2(parseFloat(activeTurno.total_inicial_cordobas) || 0);

  // Efectivo Teórico Esperado
  const efectivoTeoricoEsperado = round2(fondoInicial + totalVentasEfectivo + totalIngresosEfectivo - totalSalidasEfectivo);

  // Conteo Físico Real del Cajero
  const contadoNio = round2(parseFloat(montoContadoNio) || 0);
  const contadoUsd = round2(parseFloat(montoContadoUsd) || 0);
  const tc = parseFloat(tipoCambio) || 36.624;
  const totalFisicoContado = round2(contadoNio + (contadoUsd * tc));

  // Diferencia
  const diferencia = round2(totalFisicoContado - efectivoTeoricoEsperado);

  const handleApplyCounter = (result) => {
    setMontoContadoNio(result.cordobas.toString());
    setMontoContadoUsd(result.dolares.toString());
    setTipoCambio(result.tipoCambio);
    setDesgloseCounts(result.desglose);
    toast.success('Conteo desglosado cargado al arqueo de cierre');
  };

  const handleConfirmClose = async (e) => {
    e.preventDefault();

    if (totalFisicoContado < 0) {
      return toast.error('El monto contado no puede ser negativo');
    }
    if (totalFisicoContado === 0 && efectivoTeoricoEsperado > 0) {
      const okZero = await confirm({
        title: '¿Confirmar cierre en C$ 0.00?',
        message: `El efectivo teórico esperado es C$ ${efectivoTeoricoEsperado.toFixed(2)}, pero el físico contado es C$ 0.00 (faltante de C$ ${efectivoTeoricoEsperado.toFixed(2)}). ¿Deseas cerrar el turno así?`,
        confirmText: 'Sí, Cerrar en C$ 0.00',
        cancelText: 'Corregir Conteo',
        isDanger: true
      });
      if (!okZero) return;
    }

    setLoading(true);
    try {
      // Recalcular turno con lecturas frescas de RTDB antes de cerrar
      const freshTurno = await recalculateTurnoTotals(activeTurno.id).catch(() => null);
      const effVentasEf = freshTurno ? round2(freshTurno.total_ventas_efectivo) : round2(totalVentasEfectivo);
      const effVentasTar = freshTurno ? round2(freshTurno.total_ventas_tarjeta) : round2(totalVentasTarjeta);
      const effVentasTr = freshTurno ? round2(freshTurno.total_ventas_transferencia) : round2(totalVentasTransferencia);
      const effVentasCred = freshTurno ? round2(freshTurno.total_ventas_credito) : round2(totalVentasCredito);
      const effIngEf = freshTurno ? round2(freshTurno.total_ingresos_efectivo) : round2(totalIngresosEfectivo);
      const effSalEf = freshTurno ? round2(freshTurno.total_salidas_efectivo) : round2(totalSalidasEfectivo);
      const effEsperado = freshTurno ? round2(freshTurno.efectivo_esperado_cordobas) : efectivoTeoricoEsperado;
      const effDiferencia = round2(totalFisicoContado - effEsperado);
      const effCantFac = freshTurno ? freshTurno.cantidad_facturas : turnoSales.length;

      const fechaCierre = new Date().toISOString();
      const cajeroFinal = currentUser?.nombre_completo || currentUser?.usuario || activeTurno.cajero_nombre || 'Cajero';

      const updateData = {
        estado: 'Cerrada',
        fecha_cierre: fechaCierre,
        monto_final_contado_cordobas: contadoNio,
        monto_final_contado_dolares: contadoUsd,
        tipo_cambio_cierre: tc,
        total_contado_cordobas: totalFisicoContado,
        total_ventas_efectivo: effVentasEf,
        total_ventas_tarjeta: effVentasTar,
        total_ventas_transferencia: effVentasTr,
        total_ventas_credito: effVentasCred,
        total_ventas_productos: freshTurno ? round2(freshTurno.total_ventas_productos) : round2(breakdownTotals.productos),
        total_ventas_servicios: freshTurno ? round2(freshTurno.total_ventas_servicios) : round2(breakdownTotals.servicios),
        total_ventas_servicios_taller: freshTurno ? round2(freshTurno.total_ventas_servicios_taller) : round2(breakdownTotals.serviciosTaller),
        total_ventas_servicios_generales: freshTurno ? round2(freshTurno.total_ventas_servicios_generales) : round2(breakdownTotals.serviciosGenerales),
        total_ingresos_efectivo: effIngEf,
        total_salidas_efectivo: effSalEf,
        efectivo_esperado_cordobas: effEsperado,
        diferencia_cordobas: effDiferencia,
        cantidad_facturas: effCantFac,
        desglose_cierre: desgloseCounts || null,
        observaciones_cierre: observaciones.trim(),
        usuario_cierre: cajeroFinal
      };

      const closeBatch = {};
      Object.entries(updateData).forEach(([k, val]) => {
        closeBatch[`turnos_caja/${activeTurno.id}/${k}`] = val;
      });
      if (activeTurno.id_caja) {
        const closedSuc = activeTurno.sucursal || 'SUC-01';
        closeBatch[`configuracion/cajas/${activeTurno.id_caja}/turnos_activos/${closedSuc}`] = null;
        closeBatch[`configuracion/cajas/${activeTurno.id_caja}/ultimo_cierre`] = fechaCierre;

        // Verificar si esta misma caja sigue teniendo otro turno abierto en otra sucursal
        let remainingOpen = null;
        try {
          const tSnap = await get(ref(rtdb, 'turnos_caja'));
          if (tSnap.exists()) {
            const entries = Object.entries(tSnap.val());
            const found = entries.find(
              ([id, t]) =>
                id !== activeTurno.id &&
                t &&
                t.estado === 'Abierta' &&
                (t.id_caja === activeTurno.id_caja || t.caja_id === activeTurno.id_caja)
            );
            if (found) {
              remainingOpen = { id: found[0], ...found[1] };
            }
          }
        } catch {
          remainingOpen = null;
        }

        if (remainingOpen) {
          closeBatch[`configuracion/cajas/${activeTurno.id_caja}/estado_turno`] = 'Abierto';
          closeBatch[`configuracion/cajas/${activeTurno.id_caja}/turno_actual_id`] = remainingOpen.id;
          closeBatch[`configuracion/cajas/${activeTurno.id_caja}/turno_actual_numero`] = remainingOpen.numero_turno || remainingOpen.id;
        } else {
          closeBatch[`configuracion/cajas/${activeTurno.id_caja}/estado_turno`] = 'Cerrado';
          closeBatch[`configuracion/cajas/${activeTurno.id_caja}/turno_actual_id`] = null;
          closeBatch[`configuracion/cajas/${activeTurno.id_caja}/turno_actual_numero`] = null;
        }
      }
      await update(ref(rtdb), closeBatch);

      await logSystemAudit({
        modulo: 'Caja POS',
        accion: 'CIERRE_TURNO_CAJA',
        entidadId: activeTurno.id,
        referencia: activeTurno.numero_turno || activeTurno.id,
        sucursal: activeTurno.sucursal || 'SUC-01',
        usuario: cajeroFinal,
        monto: totalFisicoContado,
        resumen: `Cierre turno ${activeTurno.numero_turno || ''}: Esperado=C$ ${effEsperado.toFixed(2)}, Contado=C$ ${totalFisicoContado.toFixed(2)}, Diferencia=C$ ${effDiferencia.toFixed(2)}.`
      }).catch(() => {});

      const fullClosedTurno = {
        ...activeTurno,
        ...updateData,
        movimientos: movimientosList
      };

      // Notificación por correo de cierre de caja (no bloqueante)
      notifyMovementByEmail({
        evento: 'cierres_caja',
        titulo: `Cierre de Turno ${activeTurno.numero_turno || ''} (${activeTurno.codigo_caja || 'Caja'})`,
        folio: activeTurno.numero_turno || activeTurno.id,
        sucursal: activeTurno.sucursal || '',
        usuario: currentUser?.nombre_completo || activeTurno.cajero_nombre || 'Cajero',
        monto: totalFisicoContado,
        resumen: `Esperado en gaveta: C$ ${efectivoTeoricoEsperado.toFixed(2)} | Contado físico: C$ ${totalFisicoContado.toFixed(2)} | Diferencia: C$ ${diferencia.toFixed(2)}. Ventas efectivo: C$ ${totalVentasEfectivo.toFixed(2)}, Tarjeta: C$ ${totalVentasTarjeta.toFixed(2)}.`,
        notas: observaciones.trim()
      });

      toast.success(`Turno ${activeTurno.numero_turno} cerrado exitosamente`);
      setClosedTurnoData(fullClosedTurno);
      onCloseSuccess(fullClosedTurno);
    } catch (err) {
      toast.error('Error al cerrar caja: ' + err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-2 sm:p-4 backdrop-blur-sm animate-in fade-in duration-200 overflow-hidden">
        <div className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh] animate-in zoom-in-95 duration-200">
          {/* Header */}
          <div className="p-4 sm:p-5 border-b border-gray-100 flex items-center justify-between bg-gradient-to-r from-gray-900 via-slate-800 to-gray-900 text-white shrink-0">
            <div className="flex items-center gap-3">
              <div className="p-2.5 bg-white/10 rounded-2xl backdrop-blur-sm">
                <Lock size={24} className="text-amber-400" />
              </div>
              <div>
                <h2 className="text-base sm:text-lg font-black tracking-tight">Cierre y Arqueo de Caja</h2>
                <p className="text-xs text-gray-300">
                  Turno: <span className="font-bold text-amber-300">{activeTurno.numero_turno || 'Activo'}</span> ({activeTurno.codigo_caja || activeTurno.id_caja || 'Caja'}) | Sede: {activeTurno.sucursal_nombre || activeTurno.sucursal}
                </p>
              </div>
            </div>
            <button 
              onClick={onClose} 
              className="p-1.5 rounded-full hover:bg-white/20 text-white/80 hover:text-white transition-colors"
            >
              <X size={20} />
            </button>
          </div>

          <form onSubmit={handleConfirmClose} className="flex flex-col flex-1 min-h-0 overflow-hidden">
            <div className="p-4 sm:p-6 space-y-5 overflow-y-auto flex-1">
            
            {/* Metadatos del Turno */}
            <div className="grid grid-cols-3 gap-2 bg-gray-50 p-3 rounded-2xl border border-gray-100 text-xs">
              <div>
                <span className="block text-gray-400 font-bold uppercase text-[10px]">Cajero</span>
                <span className="font-black text-gray-800 truncate block">{activeTurno.cajero_nombre}</span>
              </div>
              <div>
                <span className="block text-gray-400 font-bold uppercase text-[10px]">Apertura</span>
                <span className="font-bold text-gray-800">
                  {formatTimeNI(activeTurno.fecha_apertura)}
                </span>
              </div>
              <div>
                <span className="block text-gray-400 font-bold uppercase text-[10px]">Facturas Emitidas</span>
                <span className="font-black text-blue-700">{turnoSales.length} facturas</span>
              </div>
            </div>

            {/* CUADRE FINANCIERO DEL SISTEMA */}
            <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-2.5">
              <span className="text-xs font-black uppercase text-slate-700 tracking-wider block border-b border-slate-200 pb-1.5">
                1. Liquidación Teórica del Sistema (Efectivo)
              </span>

              <div className="space-y-1.5 text-xs text-slate-600">
                <div className="flex justify-between items-center">
                  <span>(+) Fondo Inicial en Caja:</span>
                  <span className="font-bold font-mono text-slate-800">C$ {fondoInicial.toFixed(2)}</span>
                </div>
                <div className="flex justify-between items-center text-emerald-800 font-semibold">
                  <span>(+) Ventas Facturadas en Efectivo:</span>
                  <span className="font-bold font-mono">+ C$ {totalVentasEfectivo.toFixed(2)}</span>
                </div>
                {totalIngresosEfectivo > 0 && (
                  <div className="space-y-1">
                    <div className="flex justify-between items-center text-teal-800 font-semibold">
                      <span>(+) Abonos CxC / Entradas en Efectivo ({ingresosList.length}):</span>
                      <span className="font-bold font-mono">+ C$ {totalIngresosEfectivo.toFixed(2)}</span>
                    </div>
                    <div className="pl-3 space-y-0.5 text-[10px] text-teal-700">
                      {ingresosList.map((m) => (
                        <div key={m.id} className="flex justify-between gap-2">
                          <span className="truncate">{m.motivo || m.tipo}</span>
                          <span className="font-mono shrink-0">+C$ {Number(m.monto_cordobas ?? m.monto ?? 0).toFixed(2)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                <div className="space-y-1">
                  <div className="flex justify-between items-center text-rose-700 font-semibold">
                    <span>(-) Entregas, Pagos a Proveedores y Gastos ({salidasList.length}):</span>
                    <span className="font-bold font-mono">- C$ {totalSalidasEfectivo.toFixed(2)}</span>
                  </div>
                  {salidasList.length > 0 && (
                    <div className="pl-3 space-y-0.5 text-[10px] text-rose-600">
                      {salidasList.map((m) => (
                        <div key={m.id} className="flex justify-between gap-2">
                          <span className="truncate">{m.motivo || m.tipo}</span>
                          <span className="font-mono shrink-0">-C$ {Number(m.monto_cordobas ?? m.monto ?? 0).toFixed(2)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="border-t-2 border-slate-300 pt-2 flex justify-between items-center">
                <div>
                  <span className="font-black text-slate-900 text-sm block">EFECTIVO TEÓRICO EN GAVETA:</span>
                  <span className="text-[10px] text-slate-500">Monto exacto que el cajero debe entregar</span>
                </div>
                <div className="text-xl font-black text-slate-950 font-mono">
                  C$ {efectivoTeoricoEsperado.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </div>
              </div>

              {/* Métodos adicionales informativos */}
              <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-200/70 text-[11px] text-gray-500">
                <div>Tarjetas: <strong className="text-gray-700 font-mono">C$ {totalVentasTarjeta.toFixed(2)}</strong></div>
                <div>Transf: <strong className="text-gray-700 font-mono">C$ {totalVentasTransferencia.toFixed(2)}</strong></div>
                <div>Crédito: <strong className="text-gray-700 font-mono">C$ {totalVentasCredito.toFixed(2)}</strong></div>
              </div>

              {/* Desglose por rubro (Repuestos / Servicios Taller / Otros Servicios) */}
              <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-200/70 text-[11px] text-slate-600">
                <div>Repuestos: <strong className="text-amber-800 font-mono">C$ {breakdownTotals.productos.toFixed(2)}</strong></div>
                <div>Serv. Taller: <strong className="text-indigo-800 font-mono">C$ {breakdownTotals.serviciosTaller.toFixed(2)}</strong></div>
                <div>Otros Serv.: <strong className="text-sky-800 font-mono">C$ {breakdownTotals.serviciosGenerales.toFixed(2)}</strong></div>
              </div>
            </div>

            {/* CONTEO FÍSICO REAL DEL CAJERO */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black uppercase text-gray-700 tracking-wider">
                  2. Conteo Físico Real del Cajero (Arqueo)
                </span>
                <button
                  type="button"
                  onClick={() => setIsCounterOpen(true)}
                  className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-sm transition-all"
                >
                  <Calculator size={14} />
                  Abrir Contador de Billetes
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="md:col-span-1">
                  <label className="block text-[11px] font-bold text-gray-600 mb-1 uppercase">
                    Efectivo Córdobas (C$) *
                  </label>
                  <div className="relative">
                    <span className="absolute left-3 top-2.5 font-bold text-gray-400 text-sm">C$</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      lang="en-US"
                      autoComplete="off"
                      required
                      placeholder="0.00"
                      value={montoContadoNio}
                      onChange={e => setMontoContadoNio(sanitizeDecimalInput(e.target.value, 2))}
                      className="w-full pl-9 pr-3 py-2 border rounded-xl font-black text-gray-800 text-base focus:ring-2 focus:ring-blue-500 outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-gray-600 mb-1 uppercase">
                    Efectivo Dólares ($USD)
                  </label>
                  <div className="relative">
                    <span className="absolute left-3 top-2.5 font-bold text-gray-400 text-sm">$</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      lang="en-US"
                      autoComplete="off"
                      placeholder="0.00"
                      value={montoContadoUsd}
                      onChange={e => setMontoContadoUsd(sanitizeDecimalInput(e.target.value, 2))}
                      className="w-full pl-8 pr-3 py-2 border rounded-xl font-black text-gray-800 text-base focus:ring-2 focus:ring-emerald-500 outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-gray-600 mb-1 uppercase">
                    T/C (Córdobas x $1)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    lang="en-US"
                    autoComplete="off"
                    value={tipoCambio}
                    onChange={e => setTipoCambio(sanitizeDecimalInput(e.target.value, 4))}
                    className="w-full px-3 py-2 border rounded-xl font-bold text-gray-800 text-base focus:ring-2 focus:ring-blue-500 outline-none"
                  />
                </div>
              </div>
            </div>

            {/* COMPARADOR Y CUADRE EN TIEMPO REAL */}
            <div className={`p-4 rounded-2xl border transition-all ${
              Math.abs(diferencia) < 0.01
                ? 'bg-emerald-50 border-emerald-300'
                : diferencia > 0
                ? 'bg-blue-50 border-blue-300'
                : 'bg-rose-50 border-rose-300'
            }`}>
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-2">
                  {Math.abs(diferencia) < 0.01 ? (
                    <CheckCircle2 size={20} className="text-emerald-600" />
                  ) : (
                    <AlertTriangle size={20} className={diferencia > 0 ? 'text-blue-600' : 'text-rose-600'} />
                  )}
                  <span className="font-black text-sm uppercase tracking-wide">
                    {Math.abs(diferencia) < 0.01
                      ? '✓ Caja Cuadrada Exacta'
                      : diferencia > 0
                      ? '▲ Sobrante de Efectivo'
                      : '▼ Faltante de Efectivo'}
                  </span>
                </div>
                <div className="text-xs font-bold">
                  Total Contado: <span className="font-mono font-black text-sm">C$ {totalFisicoContado.toFixed(2)}</span>
                </div>
              </div>

              <div className="flex justify-between items-center pt-2 border-t border-black/10 text-sm">
                <span className="font-bold">Diferencia de Cuadre:</span>
                <span className={`text-xl font-black font-mono ${
                  Math.abs(diferencia) < 0.01
                    ? 'text-emerald-700'
                    : diferencia > 0
                    ? 'text-blue-800'
                    : 'text-rose-700'
                }`}>
                  {diferencia >= 0 ? `+ C$ ${diferencia.toFixed(2)}` : `- C$ ${Math.abs(diferencia).toFixed(2)}`}
                </span>
              </div>
            </div>

            {/* Observaciones */}
            <div>
              <label className="block text-xs font-bold text-gray-700 mb-1 uppercase">
                Observaciones / Novedades de Cierre
              </label>
              <textarea
                rows="2"
                value={observaciones}
                onChange={e => setObservaciones(e.target.value)}
                placeholder="Ej: Se cuadró sin novedades. Se entregan billetes en sobre a gerencia..."
                className="w-full p-2.5 border rounded-xl text-xs outline-none focus:ring-2 focus:ring-gray-500"
              />
            </div>

            </div>

            {/* Acciones */}
            <div className="p-3 sm:p-4 bg-gray-50 border-t border-gray-100 flex items-center justify-end gap-3 shrink-0">
              <button
                type="button"
                onClick={onClose}
                disabled={loading}
                className="px-4 py-2.5 rounded-xl border border-gray-300 font-bold text-gray-600 hover:bg-gray-100 text-sm transition-colors"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={loading}
                className="px-6 py-2.5 rounded-xl bg-gray-900 hover:bg-black text-white font-bold text-sm shadow-lg shadow-gray-300 flex items-center gap-2 transition-all active:scale-95 disabled:bg-gray-400"
              >
                <ShieldCheck size={18} />
                {loading ? 'Cerrando Turno...' : 'Finalizar y Cerrar Caja'}
              </button>
            </div>

          </form>
        </div>
      </div>

      {/* Modal Contador de billetes y monedas */}
      <MoneyCounterModal
        isOpen={isCounterOpen}
        onClose={() => setIsCounterOpen(false)}
        onApply={handleApplyCounter}
        initialCounts={desgloseCounts ? { nio: desgloseCounts.nio, usd: desgloseCounts.usd, tipoCambio } : null}
        title="Contador de Dinero - Cierre de Caja"
        subtitle="Desglose los billetes y monedas que tiene físicamente en la gaveta"
      />

      {/* Modal Impresión del Acta de Cierre */}
      {closedTurnoData && (
        <div className="fixed inset-0 bg-black/70 z-[60] flex items-center justify-center p-2 sm:p-4 backdrop-blur-sm animate-in fade-in duration-200 overflow-hidden">
          <div className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-sm shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
            <div className="p-4 border-b border-gray-100 flex items-center justify-between bg-gray-50 shrink-0 no-print print:hidden">
              <span className="text-xs font-bold text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-full">
                ✓ Turno Cerrado: {closedTurnoData.numero_turno}
              </span>
              <button onClick={() => { setClosedTurnoData(null); onClose(); }} className="text-gray-400 hover:text-gray-600 font-bold text-xl leading-none">&times;</button>
            </div>

            <div className="p-4 overflow-y-auto bg-gray-100 flex-1 flex justify-center">
              <CashTicketPrinter data={closedTurnoData} type="cierre" isPreview={true} />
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
                onClick={() => { setClosedTurnoData(null); onClose(); }}
                className="w-full text-gray-500 font-bold hover:bg-gray-100 py-2 rounded-xl text-xs transition-colors"
              >
                Listo y Cerrar
              </button>
            </div>

            <div className="hidden">
              <CashTicketPrinter ref={printRef} data={closedTurnoData} type="cierre" isPreview={false} />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
