import React, { useState, useEffect, useMemo } from 'react';
import { ref, onValue } from 'firebase/database';
import { rtdb } from '../../firebase';
import {
  Store, Wrench, DollarSign, ArrowUpRight, TrendingUp,
  Package, Clock, User, RefreshCw, X, ExternalLink,
  Building2, Users, Eye, FileText, ArrowDownRight
} from 'lucide-react';
import { getLocalDateKey, getSaleBreakdown, formatSucursalLabel, formatDateNI, formatTimeNI } from '../../utils/dateUtils';
import { normalizePaymentMethod, mergeTurnoMovements } from '../../utils/cashTurnoService';
import ModuleStatusBar from '../ui/ModuleStatusBar';
import CashShiftAuditModal from './CashShiftAuditModal';

export default function ReporteGerencialCajas({
  user,
  filtroSucursalProp = null,
  onChangeSucursal = null
}) {
  const [cajas, setCajas] = useState([]);
  const [turnos, setTurnos] = useState([]);
  const [ventas, setVentas] = useState([]);
  const [movimientos, setMovimientos] = useState([]);
  const [movimientosContables, setMovimientosContables] = useState([]);
  const [ordenesTrabajo, setOrdenesTrabajo] = useState([]);
  const [mecanicos, setMecanicos] = useState([]);
  const [sucursales, setSucursales] = useState([]);
  const [loading, setLoading] = useState(true);

  const [fechaSeleccionada, setFechaSeleccionada] = useState(() => getLocalDateKey());
  const [internalSucursal, setInternalSucursal] = useState('Todas');
  const [auditTurnoTarget, setAuditTurnoTarget] = useState(null);
  const filtroSucursal = filtroSucursalProp !== null ? filtroSucursalProp : internalSucursal;
  const setFiltroSucursal = (val) => {
    if (onChangeSucursal) onChangeSucursal(val);
    else setInternalSucursal(val);
  };

  const [selectedCajaGastos, setSelectedCajaGastos] = useState(null);
  const [selectedMecanicoDetalle, setSelectedMecanicoDetalle] = useState(null);
  const [selectedWorkerDetalle, setSelectedWorkerDetalle] = useState(null);

  useEffect(() => {
    const cajasRef = ref(rtdb, 'configuracion/cajas');
    const turnosRef = ref(rtdb, 'turnos_caja');
    const ventasRef = ref(rtdb, 'ventas');
    const movRef = ref(rtdb, 'movimientos_caja');
    const movContRef = ref(rtdb, 'movimientos_contables');
    const otRef = ref(rtdb, 'ordenes_trabajo');
    const usrRef = ref(rtdb, 'usuarios');
    const sucRef = ref(rtdb, 'configuracion/sucursales');

    const unsubCajas = onValue(cajasRef, (snap) => {
      setCajas(snap.exists() ? Object.entries(snap.val()).map(([id, v]) => ({ id, ...v })) : []);
    });
    const unsubTurnos = onValue(turnosRef, (snap) => {
      setTurnos(snap.exists() ? Object.entries(snap.val()).map(([id, v]) => ({ id, ...v })) : []);
    });
    const unsubVentas = onValue(ventasRef, (snap) => {
      setVentas(
        snap.exists()
          ? Object.entries(snap.val())
              .map(([id, v]) => ({ id, ...v }))
              .filter((v) => v && v.estado !== 'Anulada')
          : []
      );
      setLoading(false);
    });
    const unsubMov = onValue(movRef, (snap) => {
      setMovimientos(snap.exists() ? Object.entries(snap.val()).map(([id, v]) => ({ id, ...v })) : []);
    });
    const unsubMovCont = onValue(movContRef, (snap) => {
      setMovimientosContables(snap.exists() ? Object.entries(snap.val()).map(([id, v]) => ({ id, ...v })) : []);
    });
    const unsubOT = onValue(otRef, (snap) => {
      setOrdenesTrabajo(
        snap.exists()
          ? Object.entries(snap.val())
              .map(([id, v]) => ({ id, ...v }))
              .filter((ot) => ot && ot.estado !== 'Cancelada')
          : []
      );
    });
    const unsubUsr = onValue(usrRef, (snap) => {
      if (snap.exists()) {
        const mecs = Object.entries(snap.val())
          .map(([id, v]) => ({ id, ...v }))
          .filter((u) => u.funcion === 'Mecánico' || u.rol === 'Mecánico');
        setMecanicos(mecs);
      } else {
        setMecanicos([]);
      }
    });
    const unsubSuc = onValue(sucRef, (snap) => {
      if (snap.exists()) {
        setSucursales(Object.entries(snap.val()).map(([id, v]) => ({ id, ...v })).filter((s) => s.estado !== 'Inactiva'));
      } else {
        setSucursales([]);
      }
    });

    return () => {
      unsubCajas();
      unsubTurnos();
      unsubVentas();
      unsubMov();
      unsubMovCont();
      unsubOT();
      unsubUsr();
      unsubSuc();
    };
  }, []);

  const hoyLocal = getLocalDateKey();
  const isFechaCoincide = (isoString) => getLocalDateKey(isoString) === fechaSeleccionada;

  const ventasDelDia = useMemo(() => {
    return ventas.filter((v) => {
      const matchFecha = isFechaCoincide(v.fecha);
      const matchSuc = filtroSucursal === 'Todas' || v.sucursal === filtroSucursal;
      return matchFecha && matchSuc;
    });
  }, [ventas, fechaSeleccionada, filtroSucursal]);

  const turnosDelDia = useMemo(() => {
    return turnos.filter((t) => {
      const matchFecha = isFechaCoincide(t.fecha_apertura) || (fechaSeleccionada === hoyLocal && t.estado === 'Abierta');
      const matchSuc = filtroSucursal === 'Todas' || t.sucursal === filtroSucursal;
      return matchFecha && matchSuc;
    });
  }, [turnos, fechaSeleccionada, hoyLocal, filtroSucursal]);

  const movimientosContDelDia = useMemo(() => {
    return movimientosContables.filter((m) => {
      const matchFecha = isFechaCoincide(m.fecha);
      const suc = m.sucursal || 'SUC-01';
      const matchSuc = filtroSucursal === 'Todas' || suc === filtroSucursal;
      return matchFecha && matchSuc;
    });
  }, [movimientosContables, fechaSeleccionada, filtroSucursal]);

  const ordenesDelDia = useMemo(() => {
    return ordenesTrabajo.filter((ot) => {
      const matchFecha = isFechaCoincide(ot.fecha_creacion);
      const matchSuc = filtroSucursal === 'Todas' || ot.sucursal === filtroSucursal;
      return matchFecha && matchSuc;
    });
  }, [ordenesTrabajo, fechaSeleccionada, filtroSucursal]);

  // Calcular detalle exacto por CADA TURNO operado (evita ocultar turnos o mezclar sucursales)
  const turnosReportData = useMemo(() => {
    const sorted = [...turnosDelDia].sort((a, b) => {
      if (a.estado === 'Abierta' && b.estado !== 'Abierta') return -1;
      if (b.estado === 'Abierta' && a.estado !== 'Abierta') return 1;
      return new Date(b.fecha_apertura || 0) - new Date(a.fecha_apertura || 0);
    });

    return sorted.map((turno) => {
      const cajaObj = cajas.find((c) => c.id === turno.id_caja) || {
        id: turno.id_caja || 'CAJA',
        codigo: turno.codigo_caja || turno.id_caja || 'CAJA',
        nombre: turno.nombre_caja || 'Terminal POS',
        sucursal: turno.sucursal
      };

      // Aislamiento estricto por turno
      const ventasTurno = ventas.filter((v) => {
        if (v.id_turno) return v.id_turno === turno.id;
        return (
          v.id_caja === turno.id_caja &&
          v.sucursal === turno.sucursal &&
          isFechaCoincide(v.fecha)
        );
      });

      const montoApertura = Number(turno.total_inicial_cordobas || 0);
      const aperturaNio = Number(turno.monto_inicial_cordobas || 0);
      const aperturaUsd = Number(turno.monto_inicial_dolares || 0);

      let totalProductos = 0;
      let totalServiciosTaller = 0;
      let totalServiciosGenerales = 0;
      let totalFacturado = 0;
      let efectivoCobrado = 0;
      let tarjetaCobrado = 0;
      let transferenciaCobrado = 0;
      let creditoCobrado = 0;

      ventasTurno.forEach((v) => {
        const b = getSaleBreakdown(v);
        totalFacturado += b.total;
        totalProductos += b.productos;
        totalServiciosTaller += b.serviciosTaller;
        totalServiciosGenerales += b.serviciosGenerales;

        const mp = normalizePaymentMethod(v.metodo_pago);
        if (mp === 'Efectivo') efectivoCobrado += b.total;
        else if (mp === 'Tarjeta') tarjetaCobrado += b.total;
        else if (mp === 'Transferencia') transferenciaCobrado += b.total;
        else if (mp === 'Crédito' || mp === 'Crédito Empleado') creditoCobrado += b.total;
      });

      // Combinar entradas (abonos CxC / ingresos) y salidas desde movimientos_caja y nodo turno.movimientos sin duplicar
      const {
        ingresosList,
        salidasList,
        totalIngresosEfectivo: totalIngresosCaja,
        totalSalidasEfectivo: totalGastosSalidas
      } = mergeTurnoMovements(turno.movimientos, movimientos, turno.id);

      const efectivoTeoricoEnCaja = montoApertura + efectivoCobrado + totalIngresosCaja - totalGastosSalidas;
      const isLive = turno.estado === 'Abierta';

      return {
        caja: cajaObj,
        turno,
        sucursalId: turno.sucursal || cajaObj.sucursal || 'SUC-01',
        isLive,
        cajero: turno.cajero_nombre || cajaObj.usuario_asignado_nombre || 'Sin Asignar',
        montoApertura,
        aperturaNio,
        aperturaUsd,
        ventasList: ventasTurno,
        ventasCount: ventasTurno.length,
        totalFacturado,
        totalProductos,
        totalServiciosTaller,
        totalServiciosGenerales,
        totalServicios: totalServiciosTaller + totalServiciosGenerales,
        efectivoCobrado,
        tarjetaCobrado,
        transferenciaCobrado,
        creditoCobrado,
        ingresosList,
        totalIngresosCaja,
        totalGastosSalidas,
        salidasList,
        efectivoTeoricoEnCaja,
        totalContado: turno.total_contado_cordobas !== undefined ? Number(turno.total_contado_cordobas) : null,
        diferencia: turno.diferencia_cordobas !== undefined ? Number(turno.diferencia_cordobas) : null
      };
    });
  }, [turnosDelDia, cajas, ventas, movimientos, fechaSeleccionada]);

  // Ventas huérfanas que no tienen turno coincidente en la fecha filtrada (ej. si algún ajuste o fecha difiere)
  const ventasSinTurnoEnFecha = useMemo(() => {
    const matchedIds = new Set();
    turnosReportData.forEach((tr) => tr.ventasList.forEach((v) => matchedIds.add(v.id)));
    return ventasDelDia.filter((v) => !matchedIds.has(v.id));
  }, [ventasDelDia, turnosReportData]);

  // Terminales sin movimiento en la fecha consultada
  const cajasSinMovimiento = useMemo(() => {
    const activeCajaIds = new Set(turnosReportData.map((tr) => tr.caja.id));
    return cajas.filter((c) => {
      if (filtroSucursal !== 'Todas' && c.sucursal !== filtroSucursal) return false;
      return !activeCajaIds.has(c.id);
    });
  }, [cajas, turnosReportData, filtroSucursal]);

  // Métricas Globales del Día
  const totalCajasActivas = turnosReportData.filter((c) => c.isLive).length;
  const granTotalAperturas = turnosReportData.reduce((sum, c) => sum + c.montoApertura, 0);
  const granTotalProductos = ventasDelDia.reduce((sum, v) => sum + getSaleBreakdown(v).productos, 0);
  const granTotalServiciosTaller = ventasDelDia.reduce((sum, v) => sum + getSaleBreakdown(v).serviciosTaller, 0);
  const granTotalServiciosGenerales = ventasDelDia.reduce((sum, v) => sum + getSaleBreakdown(v).serviciosGenerales, 0);
  const granTotalServicios = granTotalServiciosTaller + granTotalServiciosGenerales;
  const granTotalGastosSalidas = turnosReportData.reduce((sum, c) => sum + c.totalGastosSalidas, 0);
  const granTotalEfectivoEnCajas = turnosReportData.reduce((sum, c) => sum + c.efectivoTeoricoEnCaja, 0);

  // SECCIÓN A: Resumen Comparativo por Sucursal
  const sucursalesSummary = useMemo(() => {
    const ids = new Set();
    sucursales.forEach((s) => ids.add(s.id));
    turnosReportData.forEach((t) => ids.add(t.sucursalId));
    ventasDelDia.forEach((v) => v.sucursal && ids.add(v.sucursal));
    movimientosContDelDia.forEach((m) => ids.add(m.sucursal || 'SUC-01'));

    return Array.from(ids)
      .filter((id) => filtroSucursal === 'Todas' || id === filtroSucursal)
      .map((sucId) => {
        const sucTurnos = turnosReportData.filter((t) => t.sucursalId === sucId);
        const sucVentas = ventasDelDia.filter((v) => v.sucursal === sucId);
        const sucMovCont = movimientosContDelDia.filter((m) => (m.sucursal || 'SUC-01') === sucId);

        let productos = 0;
        let serviciosTaller = 0;
        let serviciosGenerales = 0;
        let totalPOS = 0;
        let efectivoPOS = 0;

        sucVentas.forEach((v) => {
          const b = getSaleBreakdown(v);
          totalPOS += b.total;
          productos += b.productos;
          serviciosTaller += b.serviciosTaller;
          serviciosGenerales += b.serviciosGenerales;
          if (normalizePaymentMethod(v.metodo_pago) === 'Efectivo') efectivoPOS += b.total;
        });

        const fondosIniciales = sucTurnos.reduce((s, t) => s + t.montoApertura, 0);
        const ingresosCaja = sucTurnos.reduce((s, t) => s + (t.totalIngresosCaja || 0), 0);
        const salidasCaja = sucTurnos.reduce((s, t) => s + t.totalGastosSalidas, 0);
        const ingresosManuales = sucMovCont
          .filter((m) => m.tipo === 'Ingreso')
          .reduce((s, m) => s + Number(m.monto || 0), 0);
        const egresosContables = sucMovCont
          .filter((m) => m.tipo === 'Egreso')
          .reduce((s, m) => s + Number(m.monto || 0), 0);

        return {
          sucId,
          label: formatSucursalLabel(sucId, sucursales),
          turnosCount: sucTurnos.length,
          cajasAbiertas: sucTurnos.filter((t) => t.isLive).length,
          fondosIniciales,
          facturasCount: sucVentas.length,
          productos,
          serviciosTaller,
          serviciosGenerales,
          totalPOS,
          efectivoPOS,
          ingresosCaja,
          salidasCaja,
          ingresosManuales,
          egresosContables,
          efectivoTeoricoGaveta: fondosIniciales + efectivoPOS + ingresosCaja - salidasCaja,
          movimientosContablesList: sucMovCont
        };
      });
  }, [sucursales, turnosReportData, ventasDelDia, movimientosContDelDia, filtroSucursal]);

  // SECCIÓN B: Avance Detallado por Trabajador / Cajero y Sucursal
  const workersSummary = useMemo(() => {
    const map = new Map();

    const getOrCreate = (cajero, sucId) => {
      const key = `${cajero || 'Cajero'}__${sucId || 'SUC-01'}`;
      if (!map.has(key)) {
        map.set(key, {
          key,
          cajero: cajero || 'Cajero POS',
          sucursalId: sucId || 'SUC-01',
          sucursalLabel: formatSucursalLabel(sucId || 'SUC-01', sucursales),
          turnos: [],
          ventas: [],
          salidas: [],
          fondoInicial: 0,
          productos: 0,
          serviciosTaller: 0,
          serviciosGenerales: 0,
          totalVendido: 0,
          efectivoVendido: 0,
          totalIngresosCaja: 0,
          totalSalidas: 0
        });
      }
      return map.get(key);
    };

    turnosReportData.forEach((tr) => {
      const row = getOrCreate(tr.cajero, tr.sucursalId);
      row.turnos.push(tr);
      row.fondoInicial += tr.montoApertura;
      row.totalIngresosCaja += tr.totalIngresosCaja || 0;
      row.totalSalidas += tr.totalGastosSalidas;
      row.salidas.push(...tr.salidasList);
      tr.ventasList.forEach((v) => {
        row.ventas.push(v);
        const b = getSaleBreakdown(v);
        row.productos += b.productos;
        row.serviciosTaller += b.serviciosTaller;
        row.serviciosGenerales += b.serviciosGenerales;
        row.totalVendido += b.total;
        if (normalizePaymentMethod(v.metodo_pago) === 'Efectivo') {
          row.efectivoVendido += b.total;
        }
      });
    });

    ventasSinTurnoEnFecha.forEach((v) => {
      const row = getOrCreate(v.cajero || 'Cajero POS', v.sucursal || 'SUC-01');
      row.ventas.push(v);
      const b = getSaleBreakdown(v);
      row.productos += b.productos;
      row.serviciosTaller += b.serviciosTaller;
      row.serviciosGenerales += b.serviciosGenerales;
      row.totalVendido += b.total;
      if (normalizePaymentMethod(v.metodo_pago) === 'Efectivo') {
        row.efectivoVendido += b.total;
      }
    });

    return Array.from(map.values())
      .map((r) => ({
        ...r,
        efectivoGaveta: r.fondoInicial + r.efectivoVendido + r.totalIngresosCaja - r.totalSalidas
      }))
      .sort((a, b) => b.totalVendido - a.totalVendido);
  }, [turnosReportData, ventasSinTurnoEnFecha, sucursales]);

  // SECCIÓN D: Rendimiento de Mecánicos en el Día
  const mecanicosReport = useMemo(() => {
    const list = mecanicos.map((mec) => {
      const ordenesDelMec = ordenesDelDia.filter((ot) => ot.id_mecanico === mec.id);
      const ordenesListas = ordenesDelMec.filter((ot) => ot.estado === 'Listo' || ot.estado === 'Completado');
      const ordenesEnProceso = ordenesDelMec.filter((ot) => ot.estado === 'En Proceso' || ot.estado === 'Pendiente');

      const totalLaborFacturada = ordenesDelMec.reduce((sum, ot) => sum + Number(ot.total_servicios || 0), 0);
      const comisionPorcentaje = Number(mec.porcentaje_comision || 50);

      const totalComisionGenerada = ordenesListas.reduce((sum, ot) => {
        const com = Number(ot.comision_mecanico_monto) ||
          (Number(ot.total_servicios || 0) * (Number(ot.comision_mecanico_porcentaje || comisionPorcentaje) / 100));
        return sum + com;
      }, 0);

      const totalComisionEstimada = ordenesEnProceso.reduce((sum, ot) => {
        const com = Number(ot.comision_mecanico_monto) ||
          (Number(ot.total_servicios || 0) * (Number(ot.comision_mecanico_porcentaje || comisionPorcentaje) / 100));
        return sum + com;
      }, 0);

      return {
        mecanico: mec,
        totalOrdenes: ordenesDelMec.length,
        completadas: ordenesListas.length,
        enProceso: ordenesEnProceso.length,
        totalLaborFacturada,
        comisionPorcentaje,
        totalComisionGenerada,
        totalComisionEstimada,
        ordenes: ordenesDelMec
      };
    }).filter((m) => m.totalOrdenes > 0 || m.mecanico.estado === 'Activo');

    list.sort((a, b) => b.totalComisionGenerada - a.totalComisionGenerada);
    return list;
  }, [mecanicos, ordenesDelDia]);

  const totalComisionesMecanicosHoy = mecanicosReport.reduce((sum, m) => sum + m.totalComisionGenerada, 0);

  return (
    <div className="space-y-3 animate-in fade-in duration-300">

      {/* BARRA SUPERIOR ÚNICA Y COMPACTA */}
      <div className="bg-white px-3 py-2 rounded-xl border border-gray-200 shadow-xs flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase px-2 py-1 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200 shrink-0">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-ping inline-block"></span>
            Tiempo Real
          </span>

          <input
            type="date"
            value={fechaSeleccionada}
            onChange={(e) => setFechaSeleccionada(e.target.value)}
            aria-label="Fecha de consulta"
            className="bg-gray-50 border border-gray-200 rounded-lg px-2 py-1 text-xs font-bold text-gray-700 outline-none focus:ring-2 focus:ring-blue-500"
          />

          <button
            type="button"
            onClick={() => setFechaSeleccionada(getLocalDateKey())}
            className="px-2.5 py-1 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 rounded-lg text-xs font-bold flex items-center gap-1 transition-all cursor-pointer"
            title="Volver al día de hoy"
          >
            <RefreshCw size={12} /> Hoy
          </button>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <select
            value={filtroSucursal}
            onChange={(e) => setFiltroSucursal(e.target.value)}
            aria-label="Filtrar por sucursal"
            className="bg-gray-50 border border-gray-200 rounded-lg px-2.5 py-1 text-xs font-bold text-gray-700 outline-none focus:ring-2 focus:ring-blue-500 cursor-pointer"
          >
            <option value="Todas">Todas las Sucursales</option>
            {sucursales.map((s) => (
              <option key={s.id} value={s.id}>{formatSucursalLabel(s.id, sucursales)}</option>
            ))}
          </select>

          {filtroSucursal !== 'Todas' && (
            <button
              type="button"
              onClick={() => setFiltroSucursal('Todas')}
              className="text-xs font-bold text-blue-700 bg-blue-50 hover:bg-blue-100 px-2.5 py-1 rounded-lg border border-blue-200 cursor-pointer"
            >
              Ver Todas
            </button>
          )}
        </div>
      </div>

      {/* SECCIÓN A: RESUMEN COMPARATIVO POR SUCURSAL (TABLA COMPACTA) */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-xs overflow-hidden">
        <div className="px-3 py-2 border-b border-gray-100 bg-gray-50/70 flex items-center justify-between gap-2 flex-wrap">
          <h3 className="text-xs sm:text-sm font-black text-gray-800 flex items-center gap-1.5">
            <Building2 className="text-blue-600" size={15} />
            Resumen por Sucursal ({formatDateNI(fechaSeleccionada)})
          </h3>
          <span className="text-[11px] text-gray-500 font-medium">Clic en una sucursal para filtrar</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-slate-800 text-white font-bold text-[10px] uppercase tracking-wider">
              <tr>
                <th className="px-2.5 py-2 whitespace-nowrap">Sucursal</th>
                <th className="px-2 py-2 text-center whitespace-nowrap">Turnos / Fact.</th>
                <th className="px-2 py-2 text-right whitespace-nowrap">Fondo</th>
                <th className="px-2 py-2 text-right whitespace-nowrap">Repuestos</th>
                <th className="px-2 py-2 text-right whitespace-nowrap">Serv. Taller</th>
                <th className="px-2 py-2 text-right whitespace-nowrap">Otros Serv.</th>
                <th className="px-2 py-2 text-right whitespace-nowrap">Total POS</th>
                <th className="px-2 py-2 text-right whitespace-nowrap">Ingr. Manual</th>
                <th className="px-2 py-2 text-right whitespace-nowrap">Gastos Cont.</th>
                <th className="px-2.5 py-2 text-right whitespace-nowrap">Ef. Gavetas</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {sucursalesSummary.map((suc) => (
                <tr
                  key={suc.sucId}
                  onClick={() => setFiltroSucursal(filtroSucursal === suc.sucId ? 'Todas' : suc.sucId)}
                  className="hover:bg-blue-50/50 transition-colors cursor-pointer"
                  title="Clic para filtrar por esta sucursal"
                >
                  <td className="px-2.5 py-1.5 whitespace-nowrap">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[10px] font-mono font-bold uppercase text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded border border-blue-200">
                        {suc.sucId}
                      </span>
                      <span className="font-bold text-gray-900 truncate max-w-[190px]" title={suc.label}>
                        {suc.label}
                      </span>
                    </div>
                  </td>
                  <td className="px-2 py-1.5 text-center whitespace-nowrap text-gray-600 font-semibold">
                    {suc.turnosCount}t / {suc.facturasCount}f
                  </td>
                  <td className="px-2 py-1.5 text-right font-mono text-blue-900 whitespace-nowrap">
                    C$ {suc.fondosIniciales.toFixed(2)}
                  </td>
                  <td className="px-2 py-1.5 text-right font-mono font-semibold text-amber-800 whitespace-nowrap">
                    C$ {suc.productos.toFixed(2)}
                  </td>
                  <td className="px-2 py-1.5 text-right font-mono font-semibold text-indigo-800 whitespace-nowrap">
                    C$ {suc.serviciosTaller.toFixed(2)}
                  </td>
                  <td className="px-2 py-1.5 text-right font-mono font-semibold text-sky-800 whitespace-nowrap">
                    C$ {suc.serviciosGenerales.toFixed(2)}
                  </td>
                  <td className="px-2 py-1.5 text-right font-mono font-black text-gray-900 whitespace-nowrap">
                    C$ {suc.totalPOS.toFixed(2)}
                  </td>
                  <td className="px-2 py-1.5 text-right font-mono font-semibold text-emerald-700 whitespace-nowrap">
                    C$ {suc.ingresosManuales.toFixed(2)}
                  </td>
                  <td className="px-2 py-1.5 text-right font-mono font-semibold text-rose-700 whitespace-nowrap">
                    C$ {suc.egresosContables.toFixed(2)}
                    {suc.movimientosContablesList.length > 0 && (
                      <span className="ml-1 text-[9px] bg-rose-100 text-rose-700 px-1 rounded">
                        {suc.movimientosContablesList.length}
                      </span>
                    )}
                  </td>
                  <td className="px-2.5 py-1.5 text-right font-mono font-black text-emerald-800 whitespace-nowrap">
                    C$ {suc.efectivoTeoricoGaveta.toFixed(2)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* SECCIÓN B: AVANCE DETALLADO POR TRABAJADOR / CAJERO Y SUCURSAL */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-xs overflow-hidden">
        <div className="px-3 py-2 border-b border-gray-100 bg-gray-50/70 flex items-center justify-between gap-2 flex-wrap">
          <h3 className="text-xs sm:text-sm font-black text-gray-800 flex items-center gap-1.5">
            <Users className="text-indigo-600" size={15} />
            Avance por Trabajador / Cajero
          </h3>
          <span className="text-[11px] font-bold text-indigo-800 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded-full">
            {workersSummary.length} con actividad
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-slate-800 text-white font-bold text-[10px] uppercase tracking-wider">
              <tr>
                <th className="px-2.5 py-2 whitespace-nowrap">Trabajador / Cajero</th>
                <th className="px-2 py-2 whitespace-nowrap hidden md:table-cell">Sucursal</th>
                <th className="px-2 py-2 whitespace-nowrap">Caja / Turno(s)</th>
                <th className="px-2 py-2 text-right whitespace-nowrap">Fondo</th>
                <th className="px-2 py-2 text-center whitespace-nowrap">Fact.</th>
                <th className="px-2 py-2 text-right whitespace-nowrap">Repuestos</th>
                <th className="px-2 py-2 text-right whitespace-nowrap hidden lg:table-cell">Taller</th>
                <th className="px-2 py-2 text-right whitespace-nowrap hidden lg:table-cell">Otros</th>
                <th className="px-2 py-2 text-right whitespace-nowrap">Vendido</th>
                <th className="px-2 py-2 text-right whitespace-nowrap">Ef. Gaveta</th>
                <th className="px-2.5 py-2 text-center whitespace-nowrap">Detalle</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {workersSummary.length === 0 ? (
                <tr>
                  <td colSpan="11" className="p-6 text-center text-gray-400">
                    No hay movimientos de trabajadores registrados para esta fecha y filtro.
                  </td>
                </tr>
              ) : (
                workersSummary.map((w) => (
                  <tr key={w.key} className="hover:bg-blue-50/40 transition-colors">
                    <td className="px-2.5 py-1.5 font-bold text-gray-900 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <div className="w-6 h-6 rounded-full bg-indigo-100 text-indigo-700 flex items-center justify-center font-black text-[10px] shrink-0">
                          {w.cajero.charAt(0)}
                        </div>
                        <span className="truncate max-w-[160px]" title={w.cajero}>{w.cajero}</span>
                      </div>
                    </td>
                    <td className="px-2 py-1.5 text-[11px] font-semibold text-gray-600 hidden md:table-cell truncate max-w-[140px]">
                      {w.sucursalLabel}
                    </td>
                    <td className="px-2 py-1.5">
                      <div className="flex flex-wrap gap-1">
                        {w.turnos.length > 0 ? w.turnos.map((tr) => (
                          <span key={tr.turno.id} className="font-mono text-[10px] font-bold bg-gray-100 text-gray-800 px-1.5 py-0.5 rounded border border-gray-200 whitespace-nowrap">
                            {tr.caja.codigo} ({tr.turno.numero_turno})
                          </span>
                        )) : <span className="text-[11px] text-gray-400">—</span>}
                      </div>
                    </td>
                    <td className="px-2 py-1.5 text-right font-mono text-gray-700 whitespace-nowrap">C$ {w.fondoInicial.toFixed(2)}</td>
                    <td className="px-2 py-1.5 text-center font-black text-blue-700">{w.ventas.length}</td>
                    <td className="px-2 py-1.5 text-right font-mono text-amber-800 font-bold whitespace-nowrap">C$ {w.productos.toFixed(2)}</td>
                    <td className="px-2 py-1.5 text-right font-mono text-indigo-800 font-bold whitespace-nowrap hidden lg:table-cell">C$ {w.serviciosTaller.toFixed(2)}</td>
                    <td className="px-2 py-1.5 text-right font-mono text-sky-800 font-bold whitespace-nowrap hidden lg:table-cell">C$ {w.serviciosGenerales.toFixed(2)}</td>
                    <td className="px-2 py-1.5 text-right font-mono font-black text-gray-950 whitespace-nowrap">C$ {w.totalVendido.toFixed(2)}</td>
                    <td className="px-2 py-1.5 text-right font-mono font-black text-emerald-700 whitespace-nowrap">C$ {w.efectivoGaveta.toFixed(2)}</td>
                    <td className="px-2.5 py-1.5 text-center whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => setSelectedWorkerDetalle(w)}
                        className="px-2 py-1 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Eye size={12} /> Ver
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* SECCIÓN C: TURNOS DE CAJA REGISTRADORA (TABLA COMPACTA) */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-xs overflow-hidden">
        <div className="px-3 py-2 border-b border-gray-100 bg-gray-50/70 flex justify-between items-center flex-wrap gap-2">
          <h3 className="text-xs sm:text-sm font-black text-gray-800 flex items-center gap-1.5">
            <Store className="text-blue-600" size={15} />
            Turnos de Caja Registradora ({turnosReportData.length})
          </h3>
          <span className="text-[11px] text-gray-500 font-medium">{formatDateNI(fechaSeleccionada)}</span>
        </div>

        {loading ? (
          <div className="text-center py-8 text-gray-400 text-xs">Cargando estado de cajas...</div>
        ) : turnosReportData.length === 0 ? (
          <div className="text-center py-8 text-gray-400 text-xs">
            No se registraron turnos abiertos o cerrados en esta fecha para la sucursal seleccionada.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-800 text-white font-bold text-[10px] uppercase tracking-wider">
                <tr>
                  <th className="px-2.5 py-2 whitespace-nowrap">Caja / Sede</th>
                  <th className="px-2 py-2 whitespace-nowrap">Turno / Horario</th>
                  <th className="px-2 py-2 whitespace-nowrap">Cajero</th>
                  <th className="px-2 py-2 text-center whitespace-nowrap">Estado</th>
                  <th className="px-2 py-2 text-right whitespace-nowrap">Fondo</th>
                  <th className="px-2 py-2 text-right whitespace-nowrap">Repuestos</th>
                  <th className="px-2 py-2 text-right whitespace-nowrap">Servicios</th>
                  <th className="px-2 py-2 text-right whitespace-nowrap">Facturado</th>
                  <th className="px-2 py-2 text-right whitespace-nowrap">Salidas</th>
                  <th className="px-2 py-2 text-right whitespace-nowrap">Ef. Teórico</th>
                  <th className="px-2.5 py-2 text-right whitespace-nowrap">Cuadre</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {turnosReportData.map(({
                  caja, turno, sucursalId, isLive, cajero, montoApertura, aperturaUsd,
                  ventasCount, totalFacturado, totalProductos, totalServiciosTaller, totalServiciosGenerales,
                  efectivoCobrado, tarjetaCobrado, transferenciaCobrado, creditoCobrado,
                  totalIngresosCaja, totalGastosSalidas, salidasList, efectivoTeoricoEnCaja, totalContado, diferencia
                }) => {
                  const totalServ = totalServiciosTaller + totalServiciosGenerales;
                  return (
                    <tr key={turno.id} className={`hover:bg-blue-50/40 transition-colors ${isLive ? 'bg-emerald-50/25' : ''}`}>
                      <td className="px-2.5 py-1.5 whitespace-nowrap">
                        <div className="font-bold text-gray-900 leading-tight">{caja.codigo || caja.id} <span className="font-normal text-gray-500">· {formatSucursalLabel(sucursalId, sucursales)}</span></div>
                        <span className="text-[10px] text-gray-400">{caja.nombre}</span>
                      </td>
                      <td className="px-2 py-1.5 whitespace-nowrap">
                        <span className="font-mono font-bold text-blue-700 block leading-tight">{turno.numero_turno || turno.id}</span>
                        <span className="text-[10px] text-gray-500">
                          {turno.fecha_apertura ? formatTimeNI(turno.fecha_apertura) : '-'}
                          {turno.fecha_cierre ? ` → ${formatTimeNI(turno.fecha_cierre)}` : ''}
                        </span>
                      </td>
                      <td className="px-2 py-1.5 font-semibold text-gray-800 whitespace-nowrap truncate max-w-[150px]" title={cajero}>
                        {cajero}
                      </td>
                      <td className="px-2 py-1.5 text-center whitespace-nowrap">
                        {isLive ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-200">
                            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-ping inline-block"></span>
                            ABIERTA
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-gray-100 text-gray-600 border border-gray-200">
                            <Clock size={10} /> CERRADA
                          </span>
                        )}
                      </td>
                      <td className="px-2 py-1.5 text-right font-mono font-bold text-blue-900 whitespace-nowrap" title={aperturaUsd > 0 ? `Incluye $${aperturaUsd.toFixed(2)} USD` : ''}>
                        C$ {montoApertura.toFixed(2)}
                      </td>
                      <td className="px-2 py-1.5 text-right font-mono text-amber-800 font-semibold whitespace-nowrap">
                        C$ {totalProductos.toFixed(2)}
                      </td>
                      <td
                        className="px-2 py-1.5 text-right font-mono text-indigo-800 font-semibold whitespace-nowrap"
                        title={`Taller: C$ ${totalServiciosTaller.toFixed(2)} • Otros: C$ ${totalServiciosGenerales.toFixed(2)}`}
                      >
                        C$ {totalServ.toFixed(2)}
                      </td>
                      <td
                        className="px-2 py-1.5 text-right whitespace-nowrap"
                        title={`Efectivo: C$ ${efectivoCobrado.toFixed(2)} | Tarjeta: C$ ${tarjetaCobrado.toFixed(2)} | Transf: C$ ${transferenciaCobrado.toFixed(2)} | Crédito: C$ ${creditoCobrado.toFixed(2)}`}
                      >
                        <span className="font-mono font-black text-gray-900 block leading-tight">C$ {totalFacturado.toFixed(2)}</span>
                        <span className="text-[10px] text-gray-400">
                          {ventasCount} fact.{totalIngresosCaja > 0 ? ` · +C$${totalIngresosCaja.toFixed(0)} ab.` : ''}
                        </span>
                      </td>
                      <td className="px-2 py-1.5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setSelectedCajaGastos({ caja, salidasList, totalGastosSalidas })}
                          className="font-mono font-bold text-rose-700 hover:underline cursor-pointer"
                          title="Ver detalle de salidas / retiros de este turno"
                        >
                          C$ {totalGastosSalidas.toFixed(2)} ({salidasList.length})
                        </button>
                      </td>
                      <td className="px-2 py-1.5 text-right font-mono font-black text-emerald-700 whitespace-nowrap">
                        C$ {efectivoTeoricoEnCaja.toFixed(2)}
                      </td>
                      <td className="px-2.5 py-1.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {!isLive && totalContado !== null ? (
                            <div>
                              <span className={`font-mono font-black block leading-tight text-[11px] ${Math.abs(diferencia || 0) < 0.01 ? 'text-emerald-700' : 'text-rose-700'}`}>
                                {Math.abs(diferencia || 0) < 0.01 ? '✓ Exacto' : `Dif: C$ ${(diferencia || 0).toFixed(2)}`}
                              </span>
                              <span className="text-[10px] text-gray-400 font-mono">Cont: C$ {totalContado.toFixed(2)}</span>
                            </div>
                          ) : (
                            <span className="text-[10px] text-gray-400">En curso</span>
                          )}
                          <button
                            type="button"
                            onClick={() => setAuditTurnoTarget(turno)}
                            className="p-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-md cursor-pointer transition-colors"
                            title="Auditar movimientos y facturas de este turno"
                          >
                            <Eye size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {cajasSinMovimiento.length > 0 && (
          <div className="bg-gray-50 border-t border-gray-200 px-3 py-2 text-[11px] text-gray-500 flex flex-wrap items-center gap-1.5">
            <span className="font-bold text-gray-600">Sin turnos hoy:</span>
            {cajasSinMovimiento.map((c) => (
              <span key={c.id} className="bg-white border border-gray-200 px-2 py-0.5 rounded text-[10px] font-medium text-gray-600">
                {c.codigo || c.id} ({c.nombre})
              </span>
            ))}
          </div>
        )}
      </div>

      {/* SECCIÓN D: MECÁNICOS QUE HAN REALIZADO SERVICIOS Y COMISIONES DEL DÍA */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-xs overflow-hidden">
        <div className="px-3 py-2 border-b border-gray-100 bg-gray-50/70 flex justify-between items-center gap-2 flex-wrap">
          <h3 className="text-xs sm:text-sm font-black text-gray-800 flex items-center gap-1.5">
            <Wrench className="text-indigo-600" size={15} />
            Servicios y Comisiones de Mecánicos
          </h3>

          <div className="flex items-center gap-1.5 px-2.5 py-0.5 bg-emerald-50 border border-emerald-200 rounded-full text-[11px] font-bold text-emerald-800">
            <span>Comisiones hoy:</span>
            <strong className="font-mono font-black text-emerald-700">
              C$ {totalComisionesMecanicosHoy.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </strong>
          </div>
        </div>

        {mecanicosReport.length === 0 ? (
          <div className="text-center py-6 text-gray-400 text-xs">
            No se han registrado órdenes de trabajo de mecánicos para esta fecha.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs whitespace-nowrap border-collapse">
              <thead className="bg-slate-800 text-white font-bold text-[10px] uppercase tracking-wider">
                <tr>
                  <th className="px-2.5 py-2">Mecánico</th>
                  <th className="px-2 py-2 text-center">Trabajos</th>
                  <th className="px-2 py-2 text-right">Mano de Obra</th>
                  <th className="px-2 py-2 text-center">% Com.</th>
                  <th className="px-2 py-2 text-right">Comisión (C$)</th>
                  <th className="px-2.5 py-2 text-center">Acción</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {mecanicosReport.map(({ mecanico, completadas, enProceso, totalLaborFacturada, comisionPorcentaje, totalComisionGenerada, totalComisionEstimada, ordenes }) => (
                  <tr key={mecanico.id} className="hover:bg-gray-50 transition-colors">
                    <td className="px-2.5 py-1.5">
                      <div className="flex items-center gap-2">
                        <div className="w-6 h-6 rounded-full bg-blue-100 text-blue-700 font-black flex items-center justify-center text-[10px]">
                          {mecanico.nombre_completo?.charAt(0) || 'M'}
                        </div>
                        <span className="font-bold text-gray-800">{mecanico.nombre_completo}</span>
                      </div>
                    </td>

                    <td className="px-2 py-1.5 text-center">
                      <div className="flex items-center justify-center gap-1">
                        <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                          ✓ {completadas}
                        </span>
                        {enProceso > 0 && (
                          <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 text-blue-800 border border-blue-200">
                            ⏳ {enProceso}
                          </span>
                        )}
                      </div>
                    </td>

                    <td className="px-2 py-1.5 text-right font-mono font-bold text-gray-800">
                      C$ {totalLaborFacturada.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </td>

                    <td className="px-2 py-1.5 text-center font-bold text-gray-600">
                      {comisionPorcentaje}%
                    </td>

                    <td className="px-2 py-1.5 text-right">
                      <span className="font-mono font-black text-emerald-700">
                        C$ {totalComisionGenerada.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </span>
                      {totalComisionEstimada > 0 && (
                        <span className="block text-[9px] text-blue-600 font-medium">
                          +C$ {totalComisionEstimada.toFixed(2)} en proc.
                        </span>
                      )}
                    </td>

                    <td className="px-2.5 py-1.5 text-center">
                      <button
                        type="button"
                        onClick={() => setSelectedMecanicoDetalle({ mecanico, ordenes, totalLaborFacturada, totalComisionGenerada })}
                        className="px-2 py-1 bg-blue-50 hover:bg-blue-100 text-blue-700 rounded-lg text-[11px] font-bold transition-colors inline-flex items-center gap-1 cursor-pointer"
                      >
                        <ExternalLink size={12} /> OTs
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ModuleStatusBar
        variant="sticky"
        items={[
          {
            icon: Store,
            iconClass: 'text-emerald-400 shrink-0',
            label: 'Turnos',
            value: `${totalCajasActivas} ab. / ${turnosReportData.length}`,
            valueClass: 'font-black text-emerald-300'
          },
          {
            icon: DollarSign,
            iconClass: 'text-sky-400 shrink-0',
            label: 'Fondo',
            value: `C$ ${granTotalAperturas.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
            valueClass: 'font-black text-sky-300'
          },
          {
            icon: Package,
            iconClass: 'text-amber-400 shrink-0',
            label: 'Repuestos',
            value: `C$ ${granTotalProductos.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
            valueClass: 'font-black text-amber-300'
          },
          {
            icon: Wrench,
            iconClass: 'text-indigo-400 shrink-0',
            label: 'Servicios',
            value: `C$ ${granTotalServicios.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
            valueClass: 'font-black text-indigo-300',
            title: `Taller: C$ ${granTotalServiciosTaller.toFixed(0)} • Otros: C$ ${granTotalServiciosGenerales.toFixed(0)}`
          },
          {
            icon: ArrowUpRight,
            iconClass: 'text-rose-400 shrink-0',
            label: 'Salidas',
            value: `C$ ${granTotalGastosSalidas.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
            valueClass: 'font-black text-rose-300'
          },
          {
            icon: TrendingUp,
            iconClass: 'text-emerald-400 shrink-0',
            label: 'Efectivo Cajas',
            value: `C$ ${granTotalEfectivoEnCajas.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
            valueClass: 'font-black text-emerald-300'
          }
        ]}
        rightText={formatDateNI(fechaSeleccionada)}
      />

      {/* MODAL DETALLE DE MOVIMIENTOS POR TRABAJADOR */}
      {selectedWorkerDetalle && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-3 sm:p-4 backdrop-blur-sm animate-in fade-in" onClick={() => setSelectedWorkerDetalle(null)}>
          <div className="bg-white rounded-3xl w-full max-w-3xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]" onClick={(e) => e.stopPropagation()}>
            <div className="p-4 sm:p-5 border-b border-gray-100 flex items-center justify-between bg-gradient-to-r from-indigo-900 to-blue-900 text-white">
              <div>
                <h3 className="font-black text-base sm:text-lg flex items-center gap-2">
                  <User size={18} /> {selectedWorkerDetalle.cajero}
                </h3>
                <p className="text-xs text-blue-200">
                  {selectedWorkerDetalle.sucursalLabel} • Fecha: {formatDateNI(fechaSeleccionada)}
                </p>
              </div>
              <button onClick={() => setSelectedWorkerDetalle(null)} className="p-1.5 rounded-full hover:bg-white/20 text-white cursor-pointer">
                <X size={20} />
              </button>
            </div>

            <div className="p-4 sm:p-6 overflow-y-auto space-y-4 flex-1">
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
                <div className="bg-blue-50 p-2.5 rounded-xl border border-blue-100">
                  <span className="text-[10px] font-bold text-blue-700 uppercase block">Fondo Inicial</span>
                  <strong className="font-black text-blue-950 font-mono">C$ {selectedWorkerDetalle.fondoInicial.toFixed(2)}</strong>
                </div>
                <div className="bg-amber-50 p-2.5 rounded-xl border border-amber-100">
                  <span className="text-[10px] font-bold text-amber-800 uppercase block">Repuestos</span>
                  <strong className="font-black text-amber-900 font-mono">C$ {selectedWorkerDetalle.productos.toFixed(2)}</strong>
                </div>
                <div className="bg-indigo-50 p-2.5 rounded-xl border border-indigo-100">
                  <span className="text-[10px] font-bold text-indigo-800 uppercase block">Serv. Taller</span>
                  <strong className="font-black text-indigo-900 font-mono">C$ {selectedWorkerDetalle.serviciosTaller.toFixed(2)}</strong>
                </div>
                <div className="bg-sky-50 p-2.5 rounded-xl border border-sky-100">
                  <span className="text-[10px] font-bold text-sky-800 uppercase block">Otros Serv.</span>
                  <strong className="font-black text-sky-900 font-mono">C$ {selectedWorkerDetalle.serviciosGenerales.toFixed(2)}</strong>
                </div>
                <div className="bg-emerald-50 p-2.5 rounded-xl border border-emerald-200">
                  <span className="text-[10px] font-bold text-emerald-800 uppercase block">Efectivo Gaveta</span>
                  <strong className="font-black text-emerald-900 font-mono">C$ {selectedWorkerDetalle.efectivoGaveta.toFixed(2)}</strong>
                </div>
              </div>

              <div className="space-y-2">
                <h4 className="text-xs font-black uppercase text-gray-500 tracking-wider flex items-center gap-1.5">
                  <FileText size={14} className="text-blue-600" />
                  Facturas Emitidas ({selectedWorkerDetalle.ventas.length})
                </h4>
                {selectedWorkerDetalle.ventas.length === 0 ? (
                  <p className="text-xs text-gray-400 py-4 text-center">No emitió facturas en esta fecha.</p>
                ) : (
                  <div className="space-y-2">
                    {selectedWorkerDetalle.ventas.map((v) => {
                      const b = getSaleBreakdown(v);
                      return (
                        <div key={v.id} className="bg-gray-50 border border-gray-200/80 rounded-xl p-3 text-xs space-y-1.5">
                          <div className="flex justify-between items-center flex-wrap gap-2">
                            <div className="flex items-center gap-2">
                              <span className="font-mono font-black text-blue-800">{v.numero_factura}</span>
                              <span className="text-gray-500">
                                {v.fecha ? formatTimeNI(v.fecha) : ''}
                              </span>
                              <span className="bg-white border border-gray-200 px-2 py-0.5 rounded text-[10px] font-bold text-gray-600">
                                {v.metodo_pago || 'Efectivo'}
                              </span>
                            </div>
                            <strong className="font-mono font-black text-gray-900 text-sm">
                              C$ {b.total.toFixed(2)}
                            </strong>
                          </div>
                          <p className="text-[11px] text-gray-600">
                            Cliente: <strong>{v.nombre_cliente || 'CLIENTE DE MOSTRADOR'}</strong>
                            {v.nombre_mecanico ? ` • Mecánico: ${v.nombre_mecanico}` : ''}
                          </p>
                          {Array.isArray(v.items) && v.items.length > 0 && (
                            <div className="bg-white border border-gray-200/70 rounded-lg p-2 space-y-1 text-[11px]">
                              {v.items.map((it, idx) => (
                                <div key={idx} className="flex justify-between gap-2 text-gray-700">
                                  <div className="min-w-0">
                                    <span>
                                      {it.type === 'servicio' ? (it.requiere_mecanico === false ? '⚡ ' : '🔧 ') : '📦 '}
                                      {it.cantidad} {it.unidad_medida || ''} × {it.name || it.nombre}
                                    </span>
                                    {it.detalle_servicio && (
                                      <span className="block text-[10px] text-indigo-700 italic pl-5 leading-snug break-words">
                                        Detalle: {it.detalle_servicio}
                                      </span>
                                    )}
                                  </div>
                                  <span className="font-mono font-bold shrink-0">C$ {Number(it.subtotal || 0).toFixed(2)}</span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {selectedWorkerDetalle.salidas.length > 0 && (
                <div className="space-y-2">
                  <h4 className="text-xs font-black uppercase text-rose-700 tracking-wider flex items-center gap-1.5">
                    <ArrowDownRight size={14} /> Salidas de Efectivo ({selectedWorkerDetalle.salidas.length})
                  </h4>
                  {selectedWorkerDetalle.salidas.map((m, idx) => (
                    <div key={m.id || idx} className="bg-rose-50 border border-rose-200 rounded-xl p-2.5 text-xs flex justify-between items-center">
                      <span>{m.motivo || m.tipo} ({m.recibido_por || ''})</span>
                      <strong className="font-mono text-rose-700">- C$ {Number(m.monto_cordobas || m.monto || 0).toFixed(2)}</strong>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="p-4 bg-gray-50 border-t border-gray-100 flex justify-end">
              <button onClick={() => setSelectedWorkerDetalle(null)} className="px-5 py-2 bg-gray-200 hover:bg-gray-300 text-gray-700 rounded-xl font-bold text-xs cursor-pointer">
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL DETALLE DE SALIDAS / GASTOS DE CAJA */}
      {selectedCajaGastos && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-3 sm:p-4 backdrop-blur-sm animate-in fade-in">
          <div className="bg-white rounded-3xl w-full max-w-lg shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="p-4 sm:p-5 border-b border-gray-100 flex items-center justify-between bg-gradient-to-r from-rose-600 to-red-700 text-white">
              <div>
                <h3 className="font-black text-base sm:text-lg">Salidas de Efectivo y Gastos</h3>
                <p className="text-xs text-rose-100">
                  {selectedCajaGastos.caja.codigo} - {selectedCajaGastos.caja.nombre}
                </p>
              </div>
              <button onClick={() => setSelectedCajaGastos(null)} className="p-1.5 rounded-full hover:bg-white/20 text-white/80 hover:text-white">
                <X size={20} />
              </button>
            </div>

            <div className="p-4 sm:p-6 overflow-y-auto space-y-3 flex-1">
              <div className="flex justify-between items-center bg-rose-50 p-3 rounded-2xl border border-rose-100 text-rose-900 text-xs">
                <span className="font-bold">Total Retirado de Caja:</span>
                <strong className="text-base font-black">
                  C$ {selectedCajaGastos.totalGastosSalidas.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </strong>
              </div>

              {selectedCajaGastos.salidasList.length === 0 ? (
                <div className="text-center py-6 text-gray-400 text-xs">
                  No hay salidas registradas en esta caja para la fecha seleccionada.
                </div>
              ) : (
                <div className="space-y-2">
                  {selectedCajaGastos.salidasList.map((mov, idx) => (
                    <div key={idx} className="bg-gray-50 p-3 rounded-xl border border-gray-100 text-xs space-y-1">
                      <div className="flex justify-between items-start">
                        <span className="font-bold text-gray-800">{mov.motivo}</span>
                        <strong className="text-rose-600 font-black">
                          - C$ {Number(mov.monto_cordobas || mov.monto || 0).toFixed(2)}
                        </strong>
                      </div>
                      <div className="flex justify-between text-[11px] text-gray-500 pt-1 border-t border-gray-200/50">
                        <span>Recibido por: <strong>{mov.recibido_por || 'N/A'}</strong></span>
                        <span>{formatTimeNI(mov.fecha)}</span>
                      </div>
                      {mov.autorizado_por && (
                        <div className="text-[10px] text-gray-400">
                          Autorizado por: {mov.autorizado_por}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="p-4 bg-gray-50 border-t border-gray-100 flex justify-end">
              <button onClick={() => setSelectedCajaGastos(null)} className="px-5 py-2 bg-gray-200 hover:bg-gray-300 text-gray-700 rounded-xl font-bold text-xs">
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL DETALLE DE TRABAJOS Y COMISIONES POR MECÁNICO */}
      {selectedMecanicoDetalle && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-3 sm:p-4 backdrop-blur-sm animate-in fade-in">
          <div className="bg-white rounded-3xl w-full max-w-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="p-4 sm:p-5 border-b border-gray-100 flex items-center justify-between bg-gradient-to-r from-blue-600 to-indigo-700 text-white">
              <div>
                <h3 className="font-black text-base sm:text-lg">
                  Órdenes de Trabajo de {selectedMecanicoDetalle.mecanico.nombre_completo}
                </h3>
                <p className="text-xs text-blue-100">
                  Esquema: {selectedMecanicoDetalle.mecanico.porcentaje_comision || 50}% de comisión sobre mano de obra
                </p>
              </div>
              <button onClick={() => setSelectedMecanicoDetalle(null)} className="p-1.5 rounded-full hover:bg-white/20 text-white/80 hover:text-white">
                <X size={20} />
              </button>
            </div>

            <div className="p-4 sm:p-6 overflow-y-auto space-y-3 flex-1">
              <div className="grid grid-cols-2 gap-3 bg-blue-50 p-3 rounded-2xl border border-blue-100 text-xs">
                <div>
                  <span className="text-[10px] uppercase font-bold text-blue-700 block">Total Mano de Obra</span>
                  <strong className="text-base font-black text-blue-950">
                    C$ {selectedMecanicoDetalle.totalLaborFacturada.toFixed(2)}
                  </strong>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-emerald-700 block">Comisión Ganada Acumulada</span>
                  <strong className="text-base font-black text-emerald-800">
                    C$ {selectedMecanicoDetalle.totalComisionGenerada.toFixed(2)}
                  </strong>
                </div>
              </div>

              <div className="space-y-2">
                {selectedMecanicoDetalle.ordenes.map((ot) => {
                  const isDone = ot.estado === 'Listo' || ot.estado === 'Completado';
                  const com = Number(ot.comision_mecanico_monto) ||
                    (Number(ot.total_servicios || 0) * (Number(ot.comision_mecanico_porcentaje || 50) / 100));

                  return (
                    <div key={ot.id} className="bg-gray-50 p-3 rounded-xl border border-gray-100 text-xs space-y-1.5">
                      <div className="flex justify-between items-center">
                        <div className="flex items-center gap-2">
                          <strong className="text-gray-800">{ot.numero_factura}</strong>
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            isDone ? 'bg-emerald-100 text-emerald-800' : 'bg-blue-100 text-blue-800'
                          }`}>
                            {ot.estado}
                          </span>
                        </div>
                        <span className="font-black text-emerald-700">
                          Comisión: C$ {com.toFixed(2)}
                        </span>
                      </div>

                      {ot.nombre_cliente && (
                        <p className="text-[11px] text-gray-500">
                          Cliente: <strong>{ot.nombre_cliente}</strong>
                        </p>
                      )}

                      <div className="bg-white p-2 rounded-lg border border-gray-200/60 text-[11px] space-y-1">
                        {ot.servicios?.map((s, idx) => (
                          <div key={idx} className="flex justify-between gap-2 text-gray-600">
                            <div className="min-w-0">
                              <span>{s.cantidad}x {s.nombre}</span>
                              {s.detalle_servicio && (
                                <span className="block text-[10px] text-indigo-700 italic leading-snug break-words">
                                  Detalle: {s.detalle_servicio}
                                </span>
                              )}
                            </div>
                            <span className="font-bold text-gray-800 shrink-0">C$ {Number(s.subtotal || 0).toFixed(2)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="p-4 bg-gray-50 border-t border-gray-100 flex justify-end">
              <button onClick={() => setSelectedMecanicoDetalle(null)} className="px-5 py-2 bg-gray-200 hover:bg-gray-300 text-gray-700 rounded-xl font-bold text-xs">
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      {auditTurnoTarget && (
        <CashShiftAuditModal
          turno={auditTurnoTarget}
          ventas={ventas}
          movimientosCaja={movimientos}
          sucursalesList={sucursales}
          onClose={() => setAuditTurnoTarget(null)}
        />
      )}

    </div>
  );
}
