import { ref, get, update } from 'firebase/database';
import { rtdb } from '../firebase';
import { getLocalDateKey, getSaleBreakdown } from './dateUtils';

const round2 = (val) => Math.round((Number(val) || 0) * 100) / 100;

/**
 * Normaliza cualquier texto de método de pago para evitar que variantes como
 * "Transferencia Bancaria" o "Tarjeta / POS" caigan erróneamente en "Efectivo".
 */
export function normalizePaymentMethod(raw) {
  if (!raw || typeof raw !== 'string') return 'Efectivo';
  const s = raw
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  if (!s || s === 'efectivo' || s === 'contado') return 'Efectivo';
  if (s.includes('credito') && s.includes('empleado')) return 'Crédito Empleado';
  if (s.includes('transfer') || s.includes('transf')) return 'Transferencia';
  if (s.includes('tarjeta') || s.includes('pos') || s.includes('voucher')) return 'Tarjeta';
  if (s.includes('cheque')) return 'Cheque';
  if (s.includes('credito')) return 'Crédito';
  return 'Otro';
}

/**
 * Determina si un movimiento de caja suma efectivo a la gaveta ('ingreso').
 * Por compatibilidad retroactiva, todo registro antiguo sin campo `sentido`
 * se interpreta como 'egreso' (salida).
 */
export function isCashInflowMovement(mov) {
  if (!mov) return false;
  return mov.sentido === 'ingreso' || mov.direccion === 'ingreso';
}

/**
 * Fusiona y deduplica por ID los movimientos guardados en
 * `turnos_caja/{id}/movimientos` y en el nodo global `movimientos_caja`.
 */
export function mergeTurnoMovements(turnoMovsObj, globalMovsList = [], turnoId = null) {
  const byId = new Map();

  if (Array.isArray(globalMovsList)) {
    globalMovsList.forEach((m) => {
      if (!m || !m.id) return;
      if (turnoId && m.id_turno !== turnoId) return;
      byId.set(m.id, m);
    });
  } else if (globalMovsList && typeof globalMovsList === 'object') {
    Object.entries(globalMovsList).forEach(([k, m]) => {
      if (!m) return;
      if (turnoId && m.id_turno !== turnoId) return;
      byId.set(k, { id: k, ...m });
    });
  }

  if (Array.isArray(turnoMovsObj)) {
    turnoMovsObj.forEach((m, idx) => {
      if (!m) return;
      const key = m.id || `arr-${idx}`;
      if (!byId.has(key)) byId.set(key, { id: key, ...m });
    });
  } else if (turnoMovsObj && typeof turnoMovsObj === 'object') {
    Object.entries(turnoMovsObj).forEach(([k, m]) => {
      if (!m) return;
      if (!byId.has(k)) byId.set(k, { id: k, ...m });
    });
  }

  const allList = Array.from(byId.values()).sort(
    (a, b) => new Date(b.fecha || 0) - new Date(a.fecha || 0)
  );
  const ingresosList = allList.filter((m) => isCashInflowMovement(m));
  const salidasList = allList.filter((m) => !isCashInflowMovement(m));

  const sumAmount = (arr) =>
    round2(arr.reduce((sum, m) => sum + (Number(m.monto_cordobas ?? m.monto ?? 0) || 0), 0));

  return {
    allList,
    ingresosList,
    salidasList,
    totalIngresosEfectivo: sumAmount(ingresosList),
    totalSalidasEfectivo: sumAmount(salidasList)
  };
}

/**
 * Recalcula atómicamente los totales reales de un turno de caja (abierto o cerrado)
 * a partir de las ventas vigentes y todos sus movimientos de entrada/salida.
 * Garantiza que `efectivo_esperado_cordobas` y `diferencia_cordobas` estén siempre cuadrados.
 */
export async function recalculateTurnoTotals(turnoId) {
  if (!turnoId) return null;

  const [turnoSnap, ventasSnap, movCajaSnap] = await Promise.all([
    get(ref(rtdb, `turnos_caja/${turnoId}`)),
    get(ref(rtdb, 'ventas')),
    get(ref(rtdb, 'movimientos_caja'))
  ]);

  if (!turnoSnap.exists()) return null;
  const turno = turnoSnap.val() || {};
  const turnoDay = getLocalDateKey(turno.fecha_apertura);

  const ventasVal = ventasSnap.exists() ? ventasSnap.val() : {};
  const turnoSales = Object.entries(ventasVal)
    .map(([id, v]) => ({ id, ...v }))
    .filter((v) => {
      if (!v || v.estado === 'Anulada') return false;
      if (v.id_turno) return v.id_turno === turnoId;
      return (
        Boolean(turno.id_caja) &&
        v.id_caja === turno.id_caja &&
        v.sucursal === turno.sucursal &&
        Boolean(turnoDay) &&
        getLocalDateKey(v.fecha) === turnoDay
      );
    });

  let totalVentasEfectivo = 0;
  let totalVentasTarjeta = 0;
  let totalVentasTransferencia = 0;
  let totalVentasCredito = 0;
  let totalProductos = 0;
  let totalServicios = 0;
  let totalServiciosTaller = 0;
  let totalServiciosGenerales = 0;

  turnoSales.forEach((v) => {
    const b = getSaleBreakdown(v);
    totalProductos += b.productos;
    totalServicios += b.serviciosTotal;
    totalServiciosTaller += b.serviciosTaller;
    totalServiciosGenerales += b.serviciosGenerales;

    const total = Number(v.total || 0);
    const mp = normalizePaymentMethod(v.metodo_pago);
    if (mp === 'Efectivo') totalVentasEfectivo += total;
    else if (mp === 'Tarjeta') totalVentasTarjeta += total;
    else if (mp === 'Transferencia') totalVentasTransferencia += total;
    else if (mp === 'Crédito' || mp === 'Crédito Empleado') totalVentasCredito += total;
  });

  const globalMovsVal = movCajaSnap.exists() ? movCajaSnap.val() : {};
  const { totalIngresosEfectivo, totalSalidasEfectivo } = mergeTurnoMovements(
    turno.movimientos,
    globalMovsVal,
    turnoId
  );

  const fondoInicial = Number(turno.total_inicial_cordobas || 0);
  const efectivoEsperado = round2(
    fondoInicial + totalVentasEfectivo + totalIngresosEfectivo - totalSalidasEfectivo
  );

  const updatePayload = {
    total_ventas_efectivo: round2(totalVentasEfectivo),
    total_ventas_tarjeta: round2(totalVentasTarjeta),
    total_ventas_transferencia: round2(totalVentasTransferencia),
    total_ventas_credito: round2(totalVentasCredito),
    total_ventas_productos: round2(totalProductos),
    total_ventas_servicios: round2(totalServicios),
    total_ventas_servicios_taller: round2(totalServiciosTaller),
    total_ventas_servicios_generales: round2(totalServiciosGenerales),
    total_ingresos_efectivo: totalIngresosEfectivo,
    total_salidas_efectivo: totalSalidasEfectivo,
    efectivo_esperado_cordobas: efectivoEsperado,
    cantidad_facturas: turnoSales.length,
    fecha_recalculo: new Date().toISOString()
  };

  if (
    turno.estado === 'Cerrada' ||
    (turno.total_contado_cordobas !== undefined && turno.total_contado_cordobas !== null)
  ) {
    const totalContado = Number(turno.total_contado_cordobas || 0);
    updatePayload.diferencia_cordobas = round2(totalContado - efectivoEsperado);
  }

  await update(ref(rtdb, `turnos_caja/${turnoId}`), updatePayload);
  return { id: turnoId, ...turno, ...updatePayload };
}

/**
 * Devuelve turnos abiertos y (opcionalmente para Admin/SuperAdmin) turnos cerrados
 * dentro de los últimos `days` días, siempre incluyendo `includeId` si se especifica.
 */
export function getSelectableTurnos(turnosList = [], { includeClosedDays = 0, includeId = '' } = {}) {
  const cutoffMs = includeClosedDays > 0 ? Date.now() - includeClosedDays * 86400000 : Infinity;

  return turnosList
    .filter((t) => {
      if (!t) return false;
      if (includeId && t.id === includeId) return true;
      if (t.estado === 'Abierta') return true;
      if (includeClosedDays > 0) {
        const refMs = new Date(t.fecha_cierre || t.fecha_apertura || 0).getTime();
        return Number.isFinite(refMs) && refMs >= cutoffMs;
      }
      return false;
    })
    .sort((a, b) => {
      if (a.estado === 'Abierta' && b.estado !== 'Abierta') return -1;
      if (b.estado === 'Abierta' && a.estado !== 'Abierta') return 1;
      return new Date(b.fecha_apertura || 0) - new Date(a.fecha_apertura || 0);
    });
}
