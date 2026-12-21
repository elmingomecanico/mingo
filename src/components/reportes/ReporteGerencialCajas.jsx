import React, { useState, useEffect, useMemo } from 'react';
import { ref, onValue } from 'firebase/database';
import { rtdb } from '../../firebase';
import {
  Store, Wrench, DollarSign, ArrowUpRight, TrendingUp,
  Package, Clock, User, RefreshCw, X, ExternalLink,
  Building2, Users, Eye, FileText, ArrowDownRight
} from 'lucide-react';
import { getLocalDateKey, getSaleBreakdown, formatSucursalLabel, formatDateNI, formatTimeNI } from '../../utils/dateUtils';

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

        const mp = (v.metodo_pago || '').toLowerCase();
        if (mp === 'efectivo') efectivoCobrado += b.total;
        else if (mp.includes('tarjeta')) tarjetaCobrado += b.total;
        else if (mp.includes('transferencia')) transferenciaCobrado += b.total;
        else if (mp.includes('crédito') || mp.includes('credito')) creditoCobrado += b.total;
        else efectivoCobrado += b.total;
      });

      // Combinar salidas desde movimientos_caja y nodo turno.movimientos sin duplicar
      const salidasMap = new Map();
      movimientos
        .filter((m) => m.id_turno === turno.id)
        .forEach((m) => salidasMap.set(m.id, m));
      if (turno.movimientos && typeof turno.movimientos === 'object') {
        Object.entries(turno.movimientos).forEach(([k, m]) => {
          if (!salidasMap.has(k)) salidasMap.set(k, { id: k, ...m });
        });
      }
      const salidasList = Array.from(salidasMap.values());
      const totalGastosSalidas = salidasList.reduce(
        (sum, m) => sum + Number(m.monto_cordobas || m.monto || 0),
        0
      );

      const efectivoTeoricoEnCaja = montoApertura + efectivoCobrado - totalGastosSalidas;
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
          if ((v.metodo_pago || '').toLowerCase() === 'efectivo') efectivoPOS += b.total;
        });

        const fondosIniciales = sucTurnos.reduce((s, t) => s + t.montoApertura, 0);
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
          salidasCaja,
          ingresosManuales,
          egresosContables,
          efectivoTeoricoGaveta: fondosIniciales + efectivoPOS - salidasCaja,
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
          totalSalidas: 0
        });
      }
      return map.get(key);
    };

    turnosReportData.forEach((tr) => {
      const row = getOrCreate(tr.cajero, tr.sucursalId);
      row.turnos.push(tr);
      row.fondoInicial += tr.montoApertura;
      row.totalSalidas += tr.totalGastosSalidas;
      row.salidas.push(...tr.salidasList);
      tr.ventasList.forEach((v) => {
        row.ventas.push(v);
        const b = getSaleBreakdown(v);
        row.productos += b.productos;
        row.serviciosTaller += b.serviciosTaller;
        row.serviciosGenerales += b.serviciosGenerales;
        row.totalVendido += b.total;
        if ((v.metodo_pago || '').toLowerCase() === 'efectivo') {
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
      if ((v.metodo_pago || '').toLowerCase() === 'efectivo') {
        row.efectivoVendido += b.total;
      }
    });

    return Array.from(map.values())
      .map((r) => ({
        ...r,
        efectivoGaveta: r.fondoInicial + r.efectivoVendido - r.totalSalidas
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
    <div className="space-y-6 animate-in fade-in duration-300">

      {/* BARRA DE FILTROS Y ESTADO DE TIEMPO REAL */}
      <div className="bg-white p-4 sm:p-5 rounded-2xl border border-gray-100 shadow-sm flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div className="flex items-center gap-3">
          <div className="p-3 bg-blue-50 text-blue-600 rounded-2xl">
            <Store size={24} />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-lg font-black text-gray-800">Monitor Gerencial por Sucursal, Caja y Trabajador</h2>
              <span className="flex items-center gap-1.5 text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200">
                <span className="h-2 w-2 rounded-full bg-emerald-500 animate-ping inline-block"></span>
                Tiempo Real
              </span>
            </div>
            <p className="text-xs text-gray-500">
              Cierre aislado por turno, fondo inicial de apertura, desglose Repuestos vs Servicios y avance detallado por empleado.
            </p>
          </div>
        </div>

        <div className="flex items-end gap-3 w-full md:w-auto flex-wrap">
          <div>
            <label className="block text-[10px] font-bold uppercase text-gray-400 mb-1">Fecha de Consulta</label>
            <input
              type="date"
              value={fechaSeleccionada}
              onChange={(e) => setFechaSeleccionada(e.target.value)}
              className="bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold text-gray-700 outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          {filtroSucursalProp === null && (
            <div>
              <label className="block text-[10px] font-bold uppercase text-gray-400 mb-1">Sucursal</label>
              <select
                value={filtroSucursal}
                onChange={(e) => setFiltroSucursal(e.target.value)}
                className="bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold text-gray-700 outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="Todas">Todas las Sucursales</option>
                {sucursales.map((s) => (
                  <option key={s.id} value={s.id}>{formatSucursalLabel(s.id, sucursales)}</option>
                ))}
              </select>
            </div>
          )}

          <button
            type="button"
            onClick={() => setFechaSeleccionada(getLocalDateKey())}
            className="px-3 py-2 bg-blue-50 hover:bg-blue-100 text-blue-700 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer"
            title="Volver al día de hoy"
          >
            <RefreshCw size={14} /> Hoy
          </button>
        </div>
      </div>

      {/* METRICAS CONSOLIDADAS DEL DÍA */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 sm:gap-4">
        <div className="bg-white p-4 rounded-2xl border border-gray-100 shadow-sm flex flex-col justify-between">
          <div className="flex justify-between items-start">
            <span className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">Turnos del Día</span>
            <span className="p-1.5 bg-emerald-50 text-emerald-600 rounded-xl"><Store size={16} /></span>
          </div>
          <div className="mt-2">
            <div className="flex items-baseline gap-1.5">
              <span className="text-2xl font-black text-emerald-600">{totalCajasActivas}</span>
              <span className="text-xs text-gray-400 font-bold">abiertas / {turnosReportData.length}</span>
            </div>
            <span className="text-[10px] text-gray-500 font-medium block mt-0.5">
              {turnosReportData.length - totalCajasActivas} cerradas en {formatDateNI(fechaSeleccionada)}
            </span>
          </div>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-gray-100 shadow-sm flex flex-col justify-between">
          <div className="flex justify-between items-start">
            <span className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">Fondo Inicial Total</span>
            <span className="p-1.5 bg-blue-50 text-blue-600 rounded-xl"><DollarSign size={16} /></span>
          </div>
          <div className="mt-2">
            <span className="text-base sm:text-lg font-black text-gray-800 block break-words leading-tight">
              C$ {granTotalAperturas.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </span>
            <span className="text-[10px] text-gray-400 font-medium block mt-0.5">Base de apertura (no es venta)</span>
          </div>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-gray-100 shadow-sm flex flex-col justify-between">
          <div className="flex justify-between items-start">
            <span className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">Ventas Repuestos</span>
            <span className="p-1.5 bg-amber-50 text-amber-600 rounded-xl"><Package size={16} /></span>
          </div>
          <div className="mt-2">
            <span className="text-base sm:text-lg font-black text-amber-700 block break-words leading-tight">
              C$ {granTotalProductos.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </span>
            <span className="text-[10px] text-gray-400 font-medium block mt-0.5">Productos físicos POS</span>
          </div>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-gray-100 shadow-sm flex flex-col justify-between">
          <div className="flex justify-between items-start">
            <span className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">Servicios POS</span>
            <span className="p-1.5 bg-indigo-50 text-indigo-600 rounded-xl"><Wrench size={16} /></span>
          </div>
          <div className="mt-2">
            <span className="text-base sm:text-lg font-black text-indigo-700 block break-words leading-tight">
              C$ {granTotalServicios.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </span>
            <span className="text-[10px] text-gray-500 font-medium block mt-0.5">
              Taller: C$ {granTotalServiciosTaller.toFixed(0)} • Otros: C$ {granTotalServiciosGenerales.toFixed(0)}
            </span>
          </div>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-gray-100 shadow-sm flex flex-col justify-between">
          <div className="flex justify-between items-start">
            <span className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">Gastos / Salidas</span>
            <span className="p-1.5 bg-rose-50 text-rose-600 rounded-xl"><ArrowUpRight size={16} /></span>
          </div>
          <div className="mt-2">
            <span className="text-base sm:text-lg font-black text-rose-600 block break-words leading-tight">
              C$ {granTotalGastosSalidas.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </span>
            <span className="text-[10px] text-gray-400 font-medium block mt-0.5">Retiros de gaveta POS</span>
          </div>
        </div>

        <div className="bg-gradient-to-br from-emerald-600 to-teal-700 text-white p-4 rounded-2xl shadow-md flex flex-col justify-between">
          <div className="flex justify-between items-start">
            <span className="text-[11px] font-bold text-emerald-100 uppercase tracking-wider">Efectivo en Cajas</span>
            <span className="p-1.5 bg-white/20 text-white rounded-xl"><TrendingUp size={16} /></span>
          </div>
          <div className="mt-2">
            <span className="text-lg sm:text-xl font-black text-white block break-words leading-tight">
              C$ {granTotalEfectivoEnCajas.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </span>
            <span className="text-[10px] text-emerald-200 block mt-0.5">Fondo + Efectivo - Salidas</span>
          </div>
        </div>
      </div>

      {/* SECCIÓN A: RESUMEN COMPARATIVO POR SUCURSAL */}
      <div className="space-y-3">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div>
            <h3 className="text-lg font-black text-gray-800 flex items-center gap-2">
              <Building2 className="text-blue-600" size={20} />
              Resumen Comparativo por Sucursal ({formatDateNI(fechaSeleccionada)})
            </h3>
            <p className="text-xs text-gray-500">
              Cuentas separadas por sede: caja inicial, repuestos, servicios de taller, otros servicios y movimientos contables.
            </p>
          </div>
          {filtroSucursal !== 'Todas' && (
            <button
              type="button"
              onClick={() => setFiltroSucursal('Todas')}
              className="text-xs font-bold text-blue-700 bg-blue-50 hover:bg-blue-100 px-3 py-1.5 rounded-xl border border-blue-200 cursor-pointer"
            >
              Ver Ambas Sucursales
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {sucursalesSummary.map((suc) => (
            <div key={suc.sucId} className="bg-white rounded-2xl border border-gray-200 shadow-sm p-5 space-y-4">
              <div className="flex items-start justify-between gap-2 border-b border-gray-100 pb-3">
                <div>
                  <span className="text-[10px] font-mono font-bold uppercase text-blue-700 bg-blue-50 px-2 py-0.5 rounded border border-blue-200">
                    {suc.sucId}
                  </span>
                  <h4 className="font-black text-base text-gray-900 mt-1">{suc.label}</h4>
                  <p className="text-[11px] text-gray-500">
                    {suc.turnosCount} turno(s) • {suc.facturasCount} factura(s) POS
                  </p>
                </div>
                {filtroSucursal === 'Todas' && (
                  <button
                    type="button"
                    onClick={() => setFiltroSucursal(suc.sucId)}
                    className="text-xs font-bold text-blue-700 hover:text-blue-900 bg-blue-50 hover:bg-blue-100 px-3 py-1.5 rounded-xl transition-colors cursor-pointer shrink-0"
                  >
                    Ver solo esta sucursal →
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                <div className="bg-blue-50/70 border border-blue-100 rounded-xl p-2.5">
                  <span className="text-[10px] font-bold text-blue-800 block uppercase">Fondo Inicial</span>
                  <strong className="text-sm font-black text-blue-950 font-mono block mt-0.5">
                    C$ {suc.fondosIniciales.toFixed(2)}
                  </strong>
                </div>
                <div className="bg-amber-50/80 border border-amber-100 rounded-xl p-2.5">
                  <span className="text-[10px] font-bold text-amber-800 block uppercase">Repuestos POS</span>
                  <strong className="text-sm font-black text-amber-900 font-mono block mt-0.5">
                    C$ {suc.productos.toFixed(2)}
                  </strong>
                </div>
                <div className="bg-indigo-50/80 border border-indigo-100 rounded-xl p-2.5">
                  <span className="text-[10px] font-bold text-indigo-800 block uppercase">Serv. Taller</span>
                  <strong className="text-sm font-black text-indigo-900 font-mono block mt-0.5">
                    C$ {suc.serviciosTaller.toFixed(2)}
                  </strong>
                </div>
                <div className="bg-sky-50/80 border border-sky-100 rounded-xl p-2.5">
                  <span className="text-[10px] font-bold text-sky-800 block uppercase">Otros Serv.</span>
                  <strong className="text-sm font-black text-sky-900 font-mono block mt-0.5">
                    C$ {suc.serviciosGenerales.toFixed(2)}
                  </strong>
                </div>
              </div>

              <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-3 space-y-1.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-gray-600 font-medium">Total Facturado en Caja POS:</span>
                  <strong className="font-mono font-black text-gray-900">C$ {suc.totalPOS.toFixed(2)}</strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-emerald-700 font-medium">(+) Asientos Manuales en Contabilidad (ej. Mano de Obra):</span>
                  <strong className="font-mono font-bold text-emerald-700">C$ {suc.ingresosManuales.toFixed(2)}</strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-rose-700 font-medium">(-) Gastos / Pagos Registrados en Contabilidad:</span>
                  <strong className="font-mono font-bold text-rose-700">C$ {suc.egresosContables.toFixed(2)}</strong>
                </div>
                <div className="flex justify-between pt-1.5 border-t border-slate-200">
                  <span className="font-black text-slate-900">Efectivo Teórico en Gavetas (Fondo + Efectivo POS - Salidas):</span>
                  <strong className="font-mono font-black text-emerald-800">C$ {suc.efectivoTeoricoGaveta.toFixed(2)}</strong>
                </div>
              </div>

              {suc.movimientosContablesList.length > 0 && (
                <div className="text-[11px] bg-white border border-gray-200 rounded-xl p-2.5 space-y-1">
                  <span className="font-bold text-gray-500 uppercase block text-[10px]">
                    Movimientos Contables Directos en {suc.sucId}:
                  </span>
                  {suc.movimientosContablesList.map((mc) => (
                    <div key={mc.id} className="flex items-center justify-between gap-2">
                      <span className="text-gray-700 truncate">
                        {mc.tipo === 'Ingreso' ? '➕' : '➖'} {mc.concepto || mc.descripcion || mc.categoria}
                      </span>
                      <span className={`font-mono font-bold shrink-0 ${mc.tipo === 'Ingreso' ? 'text-emerald-700' : 'text-rose-700'}`}>
                        {mc.tipo === 'Ingreso' ? '+' : '-'} C$ {Number(mc.monto || 0).toFixed(2)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* SECCIÓN B: AVANCE DETALLADO POR TRABAJADOR / CAJERO Y SUCURSAL */}
      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-gray-100 bg-gray-50/60 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-lg font-black text-gray-800 flex items-center gap-2">
              <Users className="text-indigo-600" size={20} />
              Avance Detallado por Trabajador / Cajero y Sucursal
            </h3>
            <p className="text-xs text-gray-500">
              Producción exacta de cada colaborador en su sucursal y caja durante el día seleccionado.
            </p>
          </div>
          <span className="text-xs font-bold text-indigo-800 bg-indigo-50 border border-indigo-200 px-3 py-1 rounded-full">
            {workersSummary.length} trabajador(es) con actividad
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs sm:text-sm border-collapse">
            <thead className="bg-gray-50 text-gray-600 font-bold text-[11px] uppercase border-b border-gray-200">
              <tr>
                <th className="p-3.5">Trabajador / Cajero</th>
                <th className="p-3.5">Sucursal</th>
                <th className="p-3.5">Caja / Turno(s)</th>
                <th className="p-3.5 text-right">Fondo Inicial</th>
                <th className="p-3.5 text-center">Facturas</th>
                <th className="p-3.5 text-right">Repuestos</th>
                <th className="p-3.5 text-right">Serv. Taller</th>
                <th className="p-3.5 text-right">Otros Serv.</th>
                <th className="p-3.5 text-right">Total Vendido</th>
                <th className="p-3.5 text-right">Efectivo Gaveta</th>
                <th className="p-3.5 text-center">Detalle</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {workersSummary.length === 0 ? (
                <tr>
                  <td colSpan="11" className="p-8 text-center text-gray-400">
                    No hay movimientos de trabajadores registrados para esta fecha y filtro.
                  </td>
                </tr>
              ) : (
                workersSummary.map((w) => (
                  <tr key={w.key} className="hover:bg-blue-50/40 transition-colors">
                    <td className="p-3.5 font-bold text-gray-900">
                      <div className="flex items-center gap-2">
                        <div className="w-7 h-7 rounded-full bg-indigo-100 text-indigo-700 flex items-center justify-center font-black text-xs shrink-0">
                          {w.cajero.charAt(0)}
                        </div>
                        <span>{w.cajero}</span>
                      </div>
                    </td>
                    <td className="p-3.5 text-xs font-semibold text-gray-700">
                      {w.sucursalLabel}
                    </td>
                    <td className="p-3.5">
                      <div className="flex flex-wrap gap-1">
                        {w.turnos.length > 0 ? w.turnos.map((tr) => (
                          <span key={tr.turno.id} className="font-mono text-[10px] font-bold bg-gray-100 text-gray-800 px-2 py-0.5 rounded border border-gray-200">
                            {tr.caja.codigo} ({tr.turno.numero_turno})
                          </span>
                        )) : <span className="text-[11px] text-gray-400">Sin turno</span>}
                      </div>
                    </td>
                    <td className="p-3.5 text-right font-mono text-gray-700">C$ {w.fondoInicial.toFixed(2)}</td>
                    <td className="p-3.5 text-center font-black text-blue-700">{w.ventas.length}</td>
                    <td className="p-3.5 text-right font-mono text-amber-800 font-bold">C$ {w.productos.toFixed(2)}</td>
                    <td className="p-3.5 text-right font-mono text-indigo-800 font-bold">C$ {w.serviciosTaller.toFixed(2)}</td>
                    <td className="p-3.5 text-right font-mono text-sky-800 font-bold">C$ {w.serviciosGenerales.toFixed(2)}</td>
                    <td className="p-3.5 text-right font-mono font-black text-gray-950">C$ {w.totalVendido.toFixed(2)}</td>
                    <td className="p-3.5 text-right font-mono font-black text-emerald-700">C$ {w.efectivoGaveta.toFixed(2)}</td>
                    <td className="p-3.5 text-center">
                      <button
                        type="button"
                        onClick={() => setSelectedWorkerDetalle(w)}
                        className="px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 rounded-xl text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Eye size={13} /> Ver Movimientos
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* SECCIÓN C: MONITOR DETALLADO POR TURNO / CAJA OPERADA */}
      <div className="space-y-4">
        <div className="flex justify-between items-center flex-wrap gap-2">
          <div>
            <h3 className="text-lg font-black text-gray-800 flex items-center gap-2">
              <Store className="text-blue-600" size={20} />
              Turnos de Caja Registradora ({formatDateNI(fechaSeleccionada)})
            </h3>
            <p className="text-xs text-gray-500">
              Cada tarjeta muestra un turno independiente sin mezclar ventas de otras cajas o sucursales.
            </p>
          </div>
        </div>

        {loading ? (
          <div className="text-center py-12 bg-white rounded-2xl border border-gray-100 text-gray-400 text-sm">
            Cargando estado de cajas...
          </div>
        ) : turnosReportData.length === 0 ? (
          <div className="text-center py-10 bg-white rounded-2xl border border-gray-100 text-gray-400 text-sm">
            No se registraron turnos abiertos o cerrados en esta fecha para la sucursal seleccionada.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
            {turnosReportData.map(({
              caja, turno, sucursalId, isLive, cajero, montoApertura, aperturaNio, aperturaUsd,
              ventasCount, totalFacturado, totalProductos, totalServiciosTaller, totalServiciosGenerales,
              efectivoCobrado, tarjetaCobrado, transferenciaCobrado, creditoCobrado,
              totalGastosSalidas, salidasList, efectivoTeoricoEnCaja, totalContado, diferencia
            }) => (
              <div
                key={turno.id}
                className={`bg-white rounded-2xl border p-5 shadow-sm transition-all hover:shadow-md flex flex-col justify-between ${
                  isLive ? 'border-emerald-200 ring-2 ring-emerald-500/20' : 'border-gray-200'
                }`}
              >
                <div>
                  <div className="flex justify-between items-start mb-3 gap-2">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-base font-black text-gray-800">{caja.codigo || caja.id}</span>
                        <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-blue-50 text-blue-800 border border-blue-200">
                          {formatSucursalLabel(sucursalId, sucursales)}
                        </span>
                      </div>
                      <h4 className="text-xs font-bold text-gray-600 mt-0.5">{caja.nombre}</h4>
                    </div>

                    <div>
                      {isLive ? (
                        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-black bg-emerald-100 text-emerald-800 border border-emerald-200">
                          <span className="h-2 w-2 rounded-full bg-emerald-500 animate-ping inline-block"></span>
                          ABIERTA
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-bold bg-gray-100 text-gray-700 border border-gray-200">
                          <Clock size={12} /> CERRADA
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="bg-gray-50/80 p-3 rounded-xl border border-gray-100 mb-4 text-xs space-y-1">
                    <div className="flex justify-between">
                      <span className="text-gray-400 font-bold uppercase text-[10px]">Cajero Operativo:</span>
                      <strong className="text-gray-800">{cajero}</strong>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-gray-400 font-bold uppercase text-[10px]">Turno:</span>
                      <span className="font-mono font-bold text-blue-600">{turno.numero_turno || turno.id}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-gray-400 font-bold uppercase text-[10px]">Horario:</span>
                      <span className="text-gray-600 font-medium">
                        {turno.fecha_apertura ? formatTimeNI(turno.fecha_apertura) : '-'}
                        {turno.fecha_cierre ? ` → ${formatTimeNI(turno.fecha_cierre)}` : ''}
                      </span>
                    </div>
                  </div>

                  <div className="mb-4 bg-blue-50/60 p-3.5 rounded-xl border border-blue-100">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-blue-800 block mb-1">
                      Fondo Inicial de Apertura
                    </span>
                    <div className="flex justify-between items-baseline flex-wrap gap-1">
                      <span className="text-lg sm:text-xl font-black text-blue-900">
                        C$ {montoApertura.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </span>
                      <div className="text-[11px] text-blue-700 text-right">
                        <span>C$ {aperturaNio.toFixed(2)}</span>
                        {aperturaUsd > 0 && <span className="block">+ ${aperturaUsd.toFixed(2)} USD</span>}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2 mb-4">
                    <div className="flex justify-between items-center text-xs">
                      <span className="font-bold text-gray-500 uppercase text-[10px]">Desglose POS del Turno</span>
                      <span className="font-bold text-gray-400">{ventasCount} Facturas</span>
                    </div>

                    <div className="grid grid-cols-3 gap-2 text-xs">
                      <div className="bg-amber-50/80 p-2 rounded-xl border border-amber-100">
                        <span className="text-[10px] font-bold text-amber-800 block">📦 Repuestos</span>
                        <span className="text-xs font-black text-amber-900 block mt-0.5">
                          C$ {totalProductos.toFixed(2)}
                        </span>
                      </div>
                      <div className="bg-indigo-50/80 p-2 rounded-xl border border-indigo-100">
                        <span className="text-[10px] font-bold text-indigo-800 block">🔧 Taller</span>
                        <span className="text-xs font-black text-indigo-900 block mt-0.5">
                          C$ {totalServiciosTaller.toFixed(2)}
                        </span>
                      </div>
                      <div className="bg-sky-50/80 p-2 rounded-xl border border-sky-100">
                        <span className="text-[10px] font-bold text-sky-800 block">⚡ Otros Serv.</span>
                        <span className="text-xs font-black text-sky-900 block mt-0.5">
                          C$ {totalServiciosGenerales.toFixed(2)}
                        </span>
                      </div>
                    </div>

                    <div className="flex justify-between items-center bg-gray-50 p-2.5 rounded-xl text-xs flex-wrap gap-1">
                      <span className="font-bold text-gray-700">Total Facturado en Turno:</span>
                      <strong className="text-sm font-black text-gray-900">
                        C$ {totalFacturado.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </strong>
                    </div>

                    <div className="grid grid-cols-4 gap-1 text-[10px] pt-1">
                      <div className="bg-gray-100/70 p-1.5 rounded-lg text-center">
                        <span className="block text-gray-400 font-bold uppercase">Efectivo</span>
                        <span className="font-black text-gray-700">C${efectivoCobrado.toFixed(0)}</span>
                      </div>
                      <div className="bg-gray-100/70 p-1.5 rounded-lg text-center">
                        <span className="block text-gray-400 font-bold uppercase">Tarjeta</span>
                        <span className="font-black text-gray-700">C${tarjetaCobrado.toFixed(0)}</span>
                      </div>
                      <div className="bg-gray-100/70 p-1.5 rounded-lg text-center">
                        <span className="block text-gray-400 font-bold uppercase">Transf.</span>
                        <span className="font-black text-gray-700">C${transferenciaCobrado.toFixed(0)}</span>
                      </div>
                      <div className="bg-gray-100/70 p-1.5 rounded-lg text-center">
                        <span className="block text-gray-400 font-bold uppercase">Crédito</span>
                        <span className="font-black text-gray-700">C${creditoCobrado.toFixed(0)}</span>
                      </div>
                    </div>
                  </div>

                  <div className="bg-rose-50/70 p-3 rounded-xl border border-rose-100 mb-4">
                    <div className="flex justify-between items-center text-xs">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-rose-800 flex items-center gap-1">
                        <ArrowUpRight size={13} /> Salidas / Gastos
                      </span>
                      <button
                        type="button"
                        onClick={() => setSelectedCajaGastos({ caja, salidasList, totalGastosSalidas })}
                        className="text-[11px] font-bold text-rose-700 hover:text-rose-900 underline cursor-pointer"
                      >
                        Ver Detalle ({salidasList.length})
                      </button>
                    </div>
                    <div className="mt-1 flex justify-between items-baseline flex-wrap gap-1">
                      <span className="text-sm font-black text-rose-700">
                        C$ {totalGastosSalidas.toFixed(2)}
                      </span>
                      <span className="text-[10px] text-rose-600">{salidasList.length} retiro(s)</span>
                    </div>
                  </div>
                </div>

                <div className="pt-3 border-t border-gray-100 bg-gray-50/50 -mx-5 -mb-5 p-4 rounded-b-2xl space-y-1.5">
                  <div className="flex justify-between items-center flex-wrap gap-2">
                    <div>
                      <span className="text-[10px] font-bold uppercase text-gray-400 block">Efectivo Teórico en Gaveta</span>
                      <span className="text-xs text-gray-500">(Fondo + Efectivo - Gastos)</span>
                    </div>
                    <span className="text-base sm:text-lg font-black text-emerald-700">
                      C$ {efectivoTeoricoEnCaja.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </span>
                  </div>
                  {!isLive && totalContado !== null && (
                    <div className="flex justify-between items-center text-[11px] pt-1.5 border-t border-gray-200/70">
                      <span className="text-gray-600 font-semibold">Contado al cierre: <strong className="font-mono">C$ {totalContado.toFixed(2)}</strong></span>
                      <span className={`font-black font-mono ${Math.abs(diferencia || 0) < 0.01 ? 'text-emerald-700' : 'text-rose-700'}`}>
                        {Math.abs(diferencia || 0) < 0.01 ? '✓ Cuadre exacto' : `Dif: C$ ${(diferencia || 0).toFixed(2)}`}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {cajasSinMovimiento.length > 0 && (
          <div className="bg-gray-50 border border-gray-200 rounded-xl p-3 text-xs text-gray-500 flex flex-wrap items-center gap-2">
            <span className="font-bold text-gray-600">Terminales sin turnos en esta fecha:</span>
            {cajasSinMovimiento.map((c) => (
              <span key={c.id} className="bg-white border border-gray-200 px-2.5 py-0.5 rounded-lg text-[11px] font-medium text-gray-600">
                {c.codigo || c.id} ({c.nombre})
              </span>
            ))}
          </div>
        )}
      </div>

      {/* SECCIÓN D: MECÁNICOS QUE HAN REALIZADO SERVICIOS Y COMISIONES DEL DÍA */}
      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5 space-y-4">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
          <div>
            <h3 className="text-lg font-black text-gray-800 flex items-center gap-2">
              <Wrench className="text-indigo-600" size={20} />
              Servicios y Comisiones de Mecánicos en el Día
            </h3>
            <p className="text-xs text-gray-500">
              Mano de obra ejecutada, órdenes finalizadas y comisión generada por cada mecánico (excluye servicios sin mecánico).
            </p>
          </div>

          <div className="flex items-center gap-2 px-3 py-1.5 bg-emerald-50 border border-emerald-200 rounded-xl text-xs font-bold text-emerald-800 flex-wrap">
            <span>Total Comisiones Hoy:</span>
            <strong className="text-sm font-black text-emerald-700">
              C$ {totalComisionesMecanicosHoy.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </strong>
          </div>
        </div>

        {mecanicosReport.length === 0 ? (
          <div className="text-center py-8 text-gray-400 text-sm">
            No se han registrado órdenes de trabajo de mecánicos para esta fecha.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm whitespace-nowrap">
              <thead className="bg-gray-50 text-gray-600 font-bold text-xs uppercase border-b border-gray-100">
                <tr>
                  <th className="p-3">Mecánico</th>
                  <th className="p-3 text-center">Trabajos Hoy</th>
                  <th className="p-3 text-right">Mano de Obra Facturada</th>
                  <th className="p-3 text-center">% Comisión</th>
                  <th className="p-3 text-right text-emerald-700 font-black">Comisión Ganada (C$)</th>
                  <th className="p-3 text-center">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {mecanicosReport.map(({ mecanico, completadas, enProceso, totalLaborFacturada, comisionPorcentaje, totalComisionGenerada, totalComisionEstimada, ordenes }) => (
                  <tr key={mecanico.id} className="hover:bg-gray-50 transition-colors">
                    <td className="p-3">
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 rounded-full bg-blue-100 text-blue-700 font-black flex items-center justify-center text-xs">
                          {mecanico.nombre_completo?.charAt(0) || 'M'}
                        </div>
                        <div>
                          <span className="font-bold text-gray-800 block">{mecanico.nombre_completo}</span>
                          <span className="text-[11px] text-gray-400">
                            Sucursal: {formatSucursalLabel(mecanico.id_sucursal || 'SUC-01', sucursales)}
                          </span>
                        </div>
                      </div>
                    </td>

                    <td className="p-3 text-center">
                      <div className="flex items-center justify-center gap-1.5">
                        <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                          ✓ {completadas}
                        </span>
                        {enProceso > 0 && (
                          <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-blue-100 text-blue-800 border border-blue-200">
                            ⏳ {enProceso}
                          </span>
                        )}
                      </div>
                    </td>

                    <td className="p-3 text-right font-black text-gray-800">
                      C$ {totalLaborFacturada.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </td>

                    <td className="p-3 text-center font-bold text-gray-600">
                      <span className="px-2.5 py-1 bg-gray-100 rounded-lg text-xs">{comisionPorcentaje}%</span>
                    </td>

                    <td className="p-3 text-right">
                      <div className="font-black text-emerald-700 text-base">
                        C$ {totalComisionGenerada.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </div>
                      {totalComisionEstimada > 0 && (
                        <div className="text-[10px] text-blue-600 font-medium">
                          + C$ {totalComisionEstimada.toFixed(2)} en proceso
                        </div>
                      )}
                    </td>

                    <td className="p-3 text-center">
                      <button
                        type="button"
                        onClick={() => setSelectedMecanicoDetalle({ mecanico, ordenes, totalLaborFacturada, totalComisionGenerada })}
                        className="px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 rounded-xl text-xs font-bold transition-colors inline-flex items-center gap-1 cursor-pointer"
                      >
                        <ExternalLink size={13} /> Detalle de OTs
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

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

    </div>
  );
}
