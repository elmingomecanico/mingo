import { ref, get, update, push, set, runTransaction } from 'firebase/database';
import { rtdb } from '../firebase';
import { getLocalDateKey, getSaleBreakdown } from './dateUtils';

import { round2 } from './numberUtils';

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
      if (!turno.id_caja || v.id_caja !== turno.id_caja || v.sucursal !== turno.sucursal) return false;
      const vMs = new Date(v.fecha || 0).getTime();
      const openMs = turno.fecha_apertura ? new Date(turno.fecha_apertura).getTime() : 0;
      const closeMs = turno.fecha_cierre ? new Date(turno.fecha_cierre).getTime() : Infinity;
      if (openMs > 0) return vMs >= openMs && vMs <= closeMs;
      return Boolean(turnoDay && getLocalDateKey(v.fecha) === turnoDay);
    });

  let totalVentasEfectivo = 0;
  let totalVentasTarjeta = 0;
  let totalVentasTransferencia = 0;
  let totalVentasCheque = 0;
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

    const totalBruto = round2(Number(v.total || 0));
    const totalNeto = Math.max(0, round2(Number(v.total || 0) - Number(v.total_devuelto || 0)));
    const mp = normalizePaymentMethod(v.metodo_pago);
    // Para Efectivo se suma lo físicamente recibido en gaveta (bruto);
    // las devoluciones en efectivo ya se restan en totalSalidasEfectivo vía movimientos_caja.
    if (mp === 'Efectivo') totalVentasEfectivo += totalBruto;
    else if (mp === 'Tarjeta') totalVentasTarjeta += totalNeto;
    else if (mp === 'Transferencia') totalVentasTransferencia += totalNeto;
    else if (mp === 'Cheque') totalVentasCheque += totalNeto;
    else if (mp === 'Crédito' || mp === 'Crédito Empleado') totalVentasCredito += totalNeto;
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
    total_ventas_cheque: round2(totalVentasCheque),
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

const normalizeAbonosArray = (raw) => {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw.filter(Boolean);
  if (typeof raw === 'object') return Object.values(raw).filter(Boolean);
  return [];
};

/**
 * Registra un abono o liquidación total de una deuda/préstamo/adelanto de empleado.
 * Actualiza saldo en `deudas_empleados`, acredita banco o turno de Caja POS (ingreso),
 * crea el asiento en `movimientos_contables` y recalcula el turno si aplica.
 */
export async function payEmployeeDebt({
  deuda,
  empleadoNombre = '',
  monto,
  metodoPago = 'Efectivo',
  destinoEfectivo = '',
  turnoObj = null,
  cuentaBancariaObj = null,
  referencia = '',
  observacion = '',
  usuario = 'Administrador',
  sucursal = 'SUC-01',
  skipRecalc = false
}) {
  if (!deuda?.id) throw new Error('Registro de deuda inválido.');
  const montoNum = round2(monto);
  const saldoActual = round2(deuda.saldo_pendiente);
  if (!montoNum || montoNum <= 0) throw new Error('El monto debe ser mayor a 0.');
  if (montoNum > saldoActual + 0.009) {
    throw new Error(`El monto (C$ ${montoNum.toFixed(2)}) supera el saldo pendiente (C$ ${saldoActual.toFixed(2)}).`);
  }

  const normMetodo = normalizePaymentMethod(metodoPago);
  const esBancario = normMetodo === 'Transferencia' || normMetodo === 'Tarjeta' || normMetodo === 'Cheque';
  const esEfectivo = !esBancario && normMetodo === 'Efectivo';

  if (esEfectivo && !destinoEfectivo) {
    throw new Error('Selecciona obligatoriamente a dónde ingresa el efectivo.');
  }
  if (esEfectivo && destinoEfectivo === 'caja_pos' && !turnoObj?.id) {
    throw new Error('Selecciona el turno de Caja POS donde ingresa el efectivo.');
  }
  if (esBancario && !cuentaBancariaObj?.id) {
    throw new Error('Selecciona la cuenta bancaria donde ingresó el pago.');
  }

  const nowIso = new Date().toISOString();
  const docBranch = turnoObj?.sucursal || deuda.sucursal || sucursal || 'SUC-01';
  const empName = empleadoNombre || deuda.nombre_empleado || 'Empleado';
  const cleanRef = (referencia || '').trim();
  const cleanObs = (observacion || '').trim();

  // 1. Transacción atómica en deudas_empleados/{id}
  const deudaRef = ref(rtdb, `deudas_empleados/${deuda.id}`);
  let appliedAmount = 0;
  let txAbortMsg = null;
  const txRes = await runTransaction(deudaRef, (cur) => {
    appliedAmount = 0;
    txAbortMsg = null;
    if (!cur) return cur;
    const currentBal = round2(cur.saldo_pendiente);
    if (currentBal <= 0.009 || cur.estado === 'Pagado') {
      txAbortMsg = 'Esta deuda ya fue liquidada por otro usuario.';
      return;
    }
    const applied = Math.min(montoNum, currentBal);
    appliedAmount = applied;
    const nuevoSaldo = Math.max(0, round2(currentBal - applied));
    cur.saldo_pendiente = nuevoSaldo;
    if (nuevoSaldo <= 0.009) {
      cur.saldo_pendiente = 0;
      cur.estado = 'Pagado';
      cur.fecha_liquidacion = nowIso;
    }
    const hist = normalizeAbonosArray(cur.historial_abonos);
    hist.push({
      fecha: nowIso,
      monto: applied,
      metodo_pago: normMetodo,
      destino_efectivo: esEfectivo ? destinoEfectivo : null,
      id_turno: turnoObj ? turnoObj.id : null,
      numero_turno: turnoObj ? (turnoObj.numero_turno || null) : null,
      id_cuenta_bancaria: cuentaBancariaObj ? cuentaBancariaObj.id : null,
      nombre_cuenta_bancaria: cuentaBancariaObj ? (cuentaBancariaObj.alias || cuentaBancariaObj.banco || null) : null,
      referencia: cleanRef,
      observacion: cleanObs,
      usuario
    });
    cur.historial_abonos = hist;
    return cur;
  });

  if (txAbortMsg) {
    throw new Error(txAbortMsg);
  }
  if (!txRes.committed || appliedAmount <= 0) {
    throw new Error('No se pudo actualizar el saldo de la deuda por un cambio concurrente. Intenta nuevamente.');
  }

  const saldoRestante = round2(txRes.snapshot.val()?.saldo_pendiente ?? 0);

  // 2. Movimiento bancario si es Transferencia / Tarjeta / Cheque
  let movBanEmpKey = null;
  if (esBancario && cuentaBancariaObj) {
    const bankTx = await runTransaction(
      ref(rtdb, `cuentas_bancarias/${cuentaBancariaObj.id}/saldo_actual`),
      (cur) => round2((Number(cur) || 0) + appliedAmount)
    );
    const saldoPost = round2(bankTx.snapshot.val());
    const saldoAnt = round2(saldoPost - appliedAmount);
    const mbRef = push(ref(rtdb, 'movimientos_bancarios'));
    movBanEmpKey = mbRef.key;
    await set(mbRef, {
      id_deuda_empleado: deuda.id,
      id_cuenta: cuentaBancariaObj.id,
      nombre_cuenta: cuentaBancariaObj.alias || cuentaBancariaObj.banco || 'Banco',
      banco: cuentaBancariaObj.banco || '',
      moneda: cuentaBancariaObj.moneda || 'NIO',
      fecha: nowIso,
      tipo: 'Ingreso',
      razon_movimiento: 'Devolución / Abono de Empleado',
      concepto: `Abono ${deuda.tipo || 'Préstamo'} - ${empName}${cleanObs ? ` | ${cleanObs}` : ''}`,
      monto: appliedAmount,
      referencia_bancaria: cleanRef || deuda.id,
      comprobante_relacionado: cleanRef || deuda.numero_factura || deuda.id,
      saldo_anterior: saldoAnt,
      saldo_posterior: saldoPost,
      beneficiario_o_depositante: empName,
      usuario,
      sucursal: docBranch,
      notas: cleanObs
    });
  }

  // 3. Movimiento de caja POS + Contabilidad + Auditoría (atómico)
  const updates = {};
  let movCajaKey = null;

  if (esEfectivo && destinoEfectivo === 'caja_pos' && turnoObj?.id) {
    movCajaKey = push(ref(rtdb, `turnos_caja/${turnoObj.id}/movimientos`)).key;
    const motivoCaja = `Devolución / Abono ${deuda.tipo || 'Préstamo'} de ${empName}${cleanObs ? `: ${cleanObs}` : ''}`;
    const movData = {
      id: movCajaKey,
      id_turno: turnoObj.id,
      numero_turno: turnoObj.numero_turno || 'N/A',
      sucursal: turnoObj.sucursal || docBranch,
      fecha: nowIso,
      sentido: 'ingreso',
      tipo: 'Devolución Préstamo / Adelanto Empleado',
      moneda: 'NIO',
      monto: appliedAmount,
      tipo_cambio: 1,
      monto_cordobas: appliedAmount,
      autorizado_por: usuario,
      recibido_por: usuario,
      cajero: usuario,
      beneficiario: empName,
      motivo: motivoCaja,
      id_deuda_empleado: deuda.id
    };
    updates[`turnos_caja/${turnoObj.id}/movimientos/${movCajaKey}`] = movData;
    updates[`movimientos_caja/${movCajaKey}`] = movData;
  }

  const contKey = push(ref(rtdb, 'movimientos_contables')).key;
  const destinoLabel = esEfectivo
    ? (destinoEfectivo === 'caja_pos'
        ? `Caja POS (${turnoObj?.numero_turno || 'Turno'})`
        : 'Caja General / Gerencia')
    : `Banco: ${cuentaBancariaObj?.alias || cuentaBancariaObj?.banco || normMetodo}`;

  updates[`movimientos_contables/${contKey}`] = {
    fecha: nowIso,
    sucursal: docBranch,
    tipo: 'Ingreso',
    categoria: 'Cobro / Devolución de Empleado',
    concepto: `Abono ${deuda.tipo || 'Préstamo'} - ${empName} (${destinoLabel})${cleanObs ? ` | ${cleanObs}` : ''}`,
    descripcion: `Devolución ${deuda.tipo || 'Préstamo'} - ${empName}`,
    monto: appliedAmount,
    metodo_pago: normMetodo,
    id_cuenta_bancaria: cuentaBancariaObj ? cuentaBancariaObj.id : null,
    nombre_cuenta_bancaria: cuentaBancariaObj ? (cuentaBancariaObj.alias || cuentaBancariaObj.banco || null) : null,
    id_movimiento_bancario: movBanEmpKey,
    numero_comprobante: cleanRef || turnoObj?.numero_turno || (esEfectivo && destinoEfectivo === 'caja_gerencia' ? 'GERENCIA' : deuda.id),
    beneficiario: empName,
    id_referencia: deuda.id,
    id_movimiento_caja: movCajaKey,
    id_turno: turnoObj ? turnoObj.id : null,
    id_caja: turnoObj ? (turnoObj.id_caja || null) : null,
    destino_efectivo: esEfectivo ? destinoEfectivo : null,
    cajero: usuario,
    usuario
  };

  const auditEmpKey = push(ref(rtdb, 'auditoria_sistema')).key;
  updates[`auditoria_sistema/${auditEmpKey}`] = {
    id: auditEmpKey,
    fecha: nowIso,
    modulo: 'RRHH / Deudas',
    accion: 'ABONO_DEUDA_EMPLEADO',
    entidad_id: deuda.id,
    referencia: empName,
    sucursal: docBranch,
    usuario,
    motivo: cleanObs || `Abono ${deuda.tipo || 'Préstamo'} (${destinoLabel})`,
    monto: appliedAmount,
    resumen: `Abono C$ ${appliedAmount.toFixed(2)} a deuda de ${empName}. Saldo restante: C$ ${saldoRestante.toFixed(2)}.`
  };

  await update(ref(rtdb), updates);

  if (!skipRecalc && esEfectivo && destinoEfectivo === 'caja_pos' && turnoObj?.id) {
    await recalculateTurnoTotals(turnoObj.id);
  }

  return { nuevoSaldo: saldoRestante, movCajaKey, contKey, appliedAmount };
}

/**
 * Registra un abono o liquidación consolidada (FIFO: más antigua primero)
 * sobre varias deudas/préstamos/adelantos de un mismo empleado.
 */
export async function payEmployeeDebtGroup({
  deudaItems = [],
  empleadoNombre = '',
  monto,
  metodoPago = 'Efectivo',
  destinoEfectivo = '',
  turnoObj = null,
  cuentaBancariaObj = null,
  referencia = '',
  observacion = '',
  usuario = 'Caja POS',
  sucursal = 'SUC-01'
}) {
  const sorted = (deudaItems || [])
    .filter((d) => d && (d.estado || 'Activo') !== 'Pagado' && Number(d.saldo_pendiente || 0) > 0)
    .sort((a, b) => new Date(a.fecha_creacion || 0) - new Date(b.fecha_creacion || 0));

  if (sorted.length === 0) throw new Error('No hay deudas pendientes para abonar.');
  const totalPendiente = round2(sorted.reduce((s, d) => s + Number(d.saldo_pendiente || 0), 0));
  const montoNum = round2(monto);
  if (!montoNum || montoNum <= 0) throw new Error('El abono debe ser mayor a 0.');
  if (montoNum > totalPendiente + 0.009) {
    throw new Error(`El abono (C$ ${montoNum.toFixed(2)}) supera el saldo total pendiente (C$ ${totalPendiente.toFixed(2)}).`);
  }

  const normMetodo = normalizePaymentMethod(metodoPago);
  const esBancario = normMetodo === 'Transferencia' || normMetodo === 'Tarjeta' || normMetodo === 'Cheque';
  const esEfectivo = !esBancario && normMetodo === 'Efectivo';

  if (esEfectivo && !destinoEfectivo) {
    throw new Error('Selecciona obligatoriamente a dónde ingresa el efectivo.');
  }
  if (esEfectivo && destinoEfectivo === 'caja_pos' && !turnoObj?.id) {
    throw new Error('Selecciona el turno de Caja POS donde ingresa el efectivo.');
  }
  if (esBancario && !cuentaBancariaObj?.id) {
    throw new Error('Selecciona la cuenta bancaria donde ingresó el pago.');
  }

  const obsFinal = observacion?.trim() ? `${observacion.trim()} (Abono consolidado)` : 'Abono consolidado a cuenta';
  let remaining = montoNum;
  const appliedList = [];

  for (const item of sorted) {
    if (remaining <= 0.009) break;
    const itemSaldo = round2(item.saldo_pendiente);
    if (itemSaldo <= 0) continue;
    const applied = round2(Math.min(remaining, itemSaldo));
    const res = await payEmployeeDebt({
      deuda: item,
      empleadoNombre: empleadoNombre || item.nombre_empleado || 'Empleado',
      monto: applied,
      metodoPago,
      destinoEfectivo,
      turnoObj,
      cuentaBancariaObj,
      referencia,
      observacion: obsFinal,
      usuario,
      sucursal: item.sucursal || sucursal,
      skipRecalc: true
    });
    appliedList.push({ id: item.id, tipo: item.tipo, applied, nuevoSaldo: res.nuevoSaldo });
    remaining = round2(remaining - applied);
  }

  if (esEfectivo && destinoEfectivo === 'caja_pos' && turnoObj?.id) {
    await recalculateTurnoTotals(turnoObj.id);
  }

  const totalApplied = round2(appliedList.reduce((s, x) => s + x.applied, 0));
  return {
    appliedList,
    totalApplied,
    saldoRestanteEmpleado: round2(Math.max(0, totalPendiente - totalApplied))
  };
}

/**
 * Registra un abono o liquidación de una Cuenta por Cobrar (CxC) de cliente.
 * Usable desde Caja POS o CxC con la misma consistencia contable/bancaria/caja.
 */
export async function payCustomerCxC({
  cxc,
  clienteNombre = '',
  monto,
  metodoPago = 'Efectivo',
  destinoEfectivo = '',
  turnoObj = null,
  cuentaBancariaObj = null,
  referencia = '',
  observacion = '',
  usuario = 'Caja POS',
  sucursal = 'SUC-01',
  skipRecalc = false
}) {
  if (!cxc?.id) throw new Error('Cuenta por cobrar inválida.');
  const montoNum = round2(monto);
  const saldoActual = round2(cxc.saldo_pendiente);
  if (!montoNum || montoNum <= 0) throw new Error('El abono debe ser mayor a 0.');
  if (montoNum > saldoActual + 0.009) {
    throw new Error(`El abono (C$ ${montoNum.toFixed(2)}) supera el saldo pendiente (C$ ${saldoActual.toFixed(2)}).`);
  }

  const normMetodo = normalizePaymentMethod(metodoPago);
  const esBancario = normMetodo === 'Transferencia' || normMetodo === 'Tarjeta' || normMetodo === 'Cheque';
  const esEfectivo = !esBancario && normMetodo === 'Efectivo';

  if (esEfectivo && !destinoEfectivo) {
    throw new Error('Selecciona obligatoriamente a dónde ingresa el efectivo.');
  }
  if (esEfectivo && destinoEfectivo === 'caja_pos' && !turnoObj?.id) {
    throw new Error('Selecciona el turno de Caja POS donde ingresa el efectivo.');
  }
  if (esBancario && !cuentaBancariaObj?.id) {
    throw new Error('Selecciona la cuenta bancaria donde ingresó el pago.');
  }

  const nowIso = new Date().toISOString();
  const docBranch = turnoObj?.sucursal || cxc.id_sucursal || cxc.sucursal || sucursal || 'SUC-01';
  const cliName = clienteNombre || cxc.nombre_cliente || 'Cliente';
  const cleanRef = (referencia || '').trim();
  const cleanObs = (observacion || '').trim();
  const numFac = cxc.numero_factura || cxc.id;

  // 1. Transacción atómica en cxc/{id}
  const cxcRef = ref(rtdb, `cxc/${cxc.id}`);
  let appliedAmount = 0;
  let txAbortMsg = null;
  const txRes = await runTransaction(cxcRef, (cur) => {
    appliedAmount = 0;
    txAbortMsg = null;
    if (!cur) return cur;
    const currentBal = round2(cur.saldo_pendiente);
    if (currentBal <= 0.009 || cur.estado === 'Pagado') {
      txAbortMsg = 'Esta cuenta por cobrar ya fue pagada por otro usuario.';
      return;
    }
    const applied = Math.min(montoNum, currentBal);
    appliedAmount = applied;
    const nuevoSaldo = Math.max(0, round2(currentBal - applied));
    cur.saldo_pendiente = nuevoSaldo;
    if (nuevoSaldo <= 0.009) {
      cur.saldo_pendiente = 0;
      cur.estado = 'Pagado';
    }
    const hist = normalizeAbonosArray(cur.historial_abonos);
    hist.push({
      fecha: nowIso,
      monto: applied,
      metodo_pago: normMetodo,
      destino_efectivo: esEfectivo ? destinoEfectivo : null,
      id_turno: turnoObj ? turnoObj.id : null,
      id_cuenta_bancaria: cuentaBancariaObj ? cuentaBancariaObj.id : null,
      nombre_cuenta_bancaria: cuentaBancariaObj ? (cuentaBancariaObj.alias || cuentaBancariaObj.banco || null) : null,
      referencia: cleanRef,
      observacion: cleanObs,
      usuario
    });
    cur.historial_abonos = hist;
    return cur;
  });

  if (txAbortMsg) {
    throw new Error(txAbortMsg);
  }
  if (!txRes.committed || appliedAmount <= 0) {
    throw new Error('No se pudo actualizar el saldo de CxC por un cambio concurrente. Intenta nuevamente.');
  }

  const saldoRestante = round2(txRes.snapshot.val()?.saldo_pendiente ?? 0);

  // 2. Movimiento bancario si aplica
  let movBanCxcKey = null;
  if (esBancario && cuentaBancariaObj) {
    const bankTx = await runTransaction(
      ref(rtdb, `cuentas_bancarias/${cuentaBancariaObj.id}/saldo_actual`),
      (cur) => round2((Number(cur) || 0) + appliedAmount)
    );
    const saldoPost = round2(bankTx.snapshot.val());
    const saldoAnt = round2(saldoPost - appliedAmount);
    const mbRef = push(ref(rtdb, 'movimientos_bancarios'));
    movBanCxcKey = mbRef.key;
    await set(mbRef, {
      id_cxc: cxc.id,
      id_cuenta: cuentaBancariaObj.id,
      nombre_cuenta: cuentaBancariaObj.alias || cuentaBancariaObj.banco || 'Banco',
      banco: cuentaBancariaObj.banco || '',
      moneda: cuentaBancariaObj.moneda || 'NIO',
      fecha: nowIso,
      tipo: 'Ingreso',
      razon_movimiento: 'Abono Cliente (CxC)',
      concepto: `Abono CxC ${numFac} - ${cliName}`,
      monto: appliedAmount,
      referencia_bancaria: cleanRef || numFac,
      comprobante_relacionado: numFac,
      saldo_anterior: saldoAnt,
      saldo_posterior: saldoPost,
      beneficiario_o_depositante: cliName,
      usuario,
      sucursal: docBranch,
      notas: cleanObs
    });
  }

  // 3. Movimiento de caja POS + Contabilidad + Auditoría (atómico)
  const updates = {};
  let movCajaKey = null;

  if (esEfectivo && destinoEfectivo === 'caja_pos' && turnoObj?.id) {
    movCajaKey = push(ref(rtdb, `turnos_caja/${turnoObj.id}/movimientos`)).key;
    const movData = {
      id: movCajaKey,
      id_turno: turnoObj.id,
      numero_turno: turnoObj.numero_turno || 'N/A',
      sucursal: turnoObj.sucursal || docBranch,
      fecha: nowIso,
      sentido: 'ingreso',
      tipo: 'Abono de Cliente (CxC)',
      moneda: 'NIO',
      monto: appliedAmount,
      tipo_cambio: 1,
      monto_cordobas: appliedAmount,
      autorizado_por: usuario,
      recibido_por: usuario,
      cajero: usuario,
      beneficiario: cliName,
      motivo: `Abono CxC Factura ${numFac} - ${cliName}${cleanObs ? `: ${cleanObs}` : ''}`,
      id_cxc: cxc.id
    };
    updates[`turnos_caja/${turnoObj.id}/movimientos/${movCajaKey}`] = movData;
    updates[`movimientos_caja/${movCajaKey}`] = movData;
  }

  const contKey = push(ref(rtdb, 'movimientos_contables')).key;
  const destinoLabel = esEfectivo
    ? (destinoEfectivo === 'caja_pos'
        ? `Caja POS (${turnoObj?.numero_turno || 'Turno'})`
        : 'Caja General / Gerencia')
    : `Banco: ${cuentaBancariaObj?.alias || cuentaBancariaObj?.banco || normMetodo}`;

  updates[`movimientos_contables/${contKey}`] = {
    fecha: nowIso,
    sucursal: docBranch,
    tipo: 'Ingreso',
    categoria: 'Cobro de Crédito (CxC)',
    concepto: `Abono a Factura ${numFac} - ${cliName} (${destinoLabel})${cleanObs ? ` | ${cleanObs}` : ''}`,
    descripcion: `Abono CxC ${numFac} - ${cliName}`,
    monto: appliedAmount,
    metodo_pago: normMetodo,
    id_cuenta_bancaria: cuentaBancariaObj ? cuentaBancariaObj.id : null,
    nombre_cuenta_bancaria: cuentaBancariaObj ? (cuentaBancariaObj.alias || cuentaBancariaObj.banco || null) : null,
    id_movimiento_bancario: movBanCxcKey,
    numero_comprobante: cleanRef || numFac,
    beneficiario: cliName,
    id_referencia: cxc.id,
    id_movimiento_caja: movCajaKey,
    id_turno: turnoObj ? turnoObj.id : null,
    id_caja: turnoObj ? (turnoObj.id_caja || null) : null,
    destino_efectivo: esEfectivo ? destinoEfectivo : null,
    cajero: usuario,
    usuario
  };

  const auditCxcKey = push(ref(rtdb, 'auditoria_sistema')).key;
  updates[`auditoria_sistema/${auditCxcKey}`] = {
    id: auditCxcKey,
    fecha: nowIso,
    modulo: 'CxC',
    accion: 'ABONO_CXC',
    entidad_id: cxc.id,
    referencia: numFac,
    sucursal: docBranch,
    usuario,
    motivo: cleanObs || `Abono CxC (${destinoLabel})`,
    monto: appliedAmount,
    resumen: `Abono C$ ${appliedAmount.toFixed(2)} a factura ${numFac} (${cliName}). Saldo restante: C$ ${saldoRestante.toFixed(2)}.`
  };

  await update(ref(rtdb), updates);

  if (!skipRecalc && esEfectivo && destinoEfectivo === 'caja_pos' && turnoObj?.id) {
    await recalculateTurnoTotals(turnoObj.id);
  }

  return { nuevoSaldo: saldoRestante, movCajaKey, contKey, appliedAmount };
}

/**
 * Registra un abono o liquidación consolidada (FIFO: más antigua primero)
 * sobre varias cuentas por cobrar (CxC) de un mismo cliente.
 * Invoca `payCustomerCxC` por factura afectada para preservar el emparejamiento
 * 1-a-1 con `movimientos_contables` y evitar duplicados en Contabilidad.
 */
export async function payCustomerCxCGroup({
  cxcItems = [],
  clienteNombre = '',
  monto,
  metodoPago = 'Efectivo',
  destinoEfectivo = '',
  turnoObj = null,
  cuentaBancariaObj = null,
  referencia = '',
  observacion = '',
  usuario = 'Caja POS',
  sucursal = 'SUC-01'
}) {
  const sorted = (cxcItems || [])
    .filter((c) => c && c.estado !== 'Pagado' && Number(c.saldo_pendiente || 0) > 0)
    .sort((a, b) => new Date(a.fecha_emision || 0) - new Date(b.fecha_emision || 0));

  if (sorted.length === 0) throw new Error('No hay facturas pendientes para abonar.');
  const totalPendiente = round2(sorted.reduce((s, c) => s + Number(c.saldo_pendiente || 0), 0));
  const montoNum = round2(monto);
  if (!montoNum || montoNum <= 0) throw new Error('El abono debe ser mayor a 0.');
  if (montoNum > totalPendiente + 0.009) {
    throw new Error(`El abono (C$ ${montoNum.toFixed(2)}) supera el saldo total pendiente (C$ ${totalPendiente.toFixed(2)}).`);
  }

  const normMetodo = normalizePaymentMethod(metodoPago);
  const esBancario = normMetodo === 'Transferencia' || normMetodo === 'Tarjeta' || normMetodo === 'Cheque';
  const esEfectivo = !esBancario && normMetodo === 'Efectivo';

  if (esEfectivo && !destinoEfectivo) {
    throw new Error('Selecciona obligatoriamente a dónde ingresa el efectivo.');
  }
  if (esEfectivo && destinoEfectivo === 'caja_pos' && !turnoObj?.id) {
    throw new Error('Selecciona el turno de Caja POS donde ingresa el efectivo.');
  }
  if (esBancario && !cuentaBancariaObj?.id) {
    throw new Error('Selecciona la cuenta bancaria donde ingresó el pago.');
  }

  const obsFinal = observacion?.trim() ? `${observacion.trim()} (Abono consolidado)` : 'Abono consolidado a cuenta';
  let remaining = montoNum;
  const appliedList = [];

  for (const item of sorted) {
    if (remaining <= 0.009) break;
    const itemSaldo = round2(item.saldo_pendiente);
    if (itemSaldo <= 0) continue;
    const applied = round2(Math.min(remaining, itemSaldo));
    const res = await payCustomerCxC({
      cxc: item,
      clienteNombre: clienteNombre || item.nombre_cliente || 'Cliente',
      monto: applied,
      metodoPago,
      destinoEfectivo,
      turnoObj,
      cuentaBancariaObj,
      referencia,
      observacion: obsFinal,
      usuario,
      sucursal: item.sucursal || sucursal,
      skipRecalc: true
    });
    appliedList.push({
      id: item.id,
      numero_factura: item.numero_factura || item.id,
      applied,
      nuevoSaldo: res.nuevoSaldo
    });
    remaining = round2(remaining - applied);
  }

  if (esEfectivo && destinoEfectivo === 'caja_pos' && turnoObj?.id) {
    await recalculateTurnoTotals(turnoObj.id);
  }

  const totalApplied = round2(appliedList.reduce((s, x) => s + x.applied, 0));
  return {
    appliedList,
    totalApplied,
    saldoRestanteCliente: round2(Math.max(0, totalPendiente - totalApplied))
  };
}

/**
 * Registra un pago o abono a una Cuenta por Pagar (CxP) de proveedor.
 * Debita banco o turno de Caja POS (egreso), escribe en `movimientos_contables`
 * y recalcula el turno si corresponde.
 */
export async function paySupplierCxP({
  cxp,
  proveedorNombre = '',
  monto,
  metodoPago = 'Efectivo',
  origenEfectivo = '',
  turnoObj = null,
  cuentaBancariaObj = null,
  comprobante = '',
  observacion = '',
  usuario = 'Caja POS',
  sucursal = 'SUC-01'
}) {
  if (!cxp?.id) throw new Error('Cuenta por pagar inválida.');
  const montoNum = round2(monto);
  const saldoActual = round2(cxp.saldo_pendiente);
  if (!montoNum || montoNum <= 0) throw new Error('El pago debe ser mayor a 0.');
  if (montoNum > saldoActual + 0.009) {
    throw new Error(`El pago (C$ ${montoNum.toFixed(2)}) supera el saldo pendiente (C$ ${saldoActual.toFixed(2)}).`);
  }

  const normMetodo = normalizePaymentMethod(metodoPago);
  const esBancario = normMetodo === 'Transferencia' || normMetodo === 'Tarjeta' || normMetodo === 'Cheque';
  const esEfectivo = !esBancario && normMetodo === 'Efectivo';

  if (esEfectivo && !origenEfectivo) {
    throw new Error('Selecciona obligatoriamente de dónde sale el efectivo.');
  }
  if (esEfectivo && origenEfectivo === 'caja_pos' && !turnoObj?.id) {
    throw new Error('Selecciona el turno de Caja POS del cual sale el efectivo.');
  }
  if (esBancario && !cuentaBancariaObj?.id) {
    throw new Error('Selecciona la cuenta bancaria desde donde se pagó.');
  }

  const nowIso = new Date().toISOString();
  const docBranch = turnoObj?.sucursal || cxp.sucursal || sucursal || 'SUC-01';
  const provName = proveedorNombre || cxp.nombre_proveedor || 'Proveedor';
  const cleanComp = (comprobante || '').trim();
  const cleanObs = (observacion || '').trim();
  const numFac = cxp.numero_factura || cxp.id;

  // 1. Transacción atómica en cxp/{id}
  const cxpRef = ref(rtdb, `cxp/${cxp.id}`);
  let appliedAmount = 0;
  let txAbortMsg = null;
  const txRes = await runTransaction(cxpRef, (cur) => {
    appliedAmount = 0;
    txAbortMsg = null;
    if (!cur) return cur;
    const currentBal = round2(cur.saldo_pendiente);
    if (currentBal <= 0.009 || cur.estado === 'Pagado') {
      txAbortMsg = 'Esta factura de proveedor ya fue pagada por otro usuario.';
      return;
    }
    const applied = Math.min(montoNum, currentBal);
    appliedAmount = applied;
    const nuevoSaldo = Math.max(0, round2(currentBal - applied));
    cur.saldo_pendiente = nuevoSaldo;
    if (nuevoSaldo <= 0.009) {
      cur.saldo_pendiente = 0;
      cur.estado = 'Pagado';
    }
    const hist = normalizeAbonosArray(cur.historial_abonos);
    hist.push({
      fecha: nowIso,
      monto: applied,
      metodo_pago: normMetodo,
      origen_efectivo: esEfectivo ? origenEfectivo : null,
      id_turno: turnoObj ? turnoObj.id : null,
      id_cuenta_bancaria: cuentaBancariaObj ? cuentaBancariaObj.id : null,
      nombre_cuenta_bancaria: cuentaBancariaObj ? (cuentaBancariaObj.alias || cuentaBancariaObj.banco || null) : null,
      comprobante: cleanComp,
      observacion: cleanObs,
      usuario
    });
    cur.historial_abonos = hist;
    return cur;
  });

  if (txAbortMsg) {
    throw new Error(txAbortMsg);
  }
  if (!txRes.committed || appliedAmount <= 0) {
    throw new Error('No se pudo actualizar el saldo de CxP por un cambio concurrente. Intenta nuevamente.');
  }

  const saldoRestante = round2(txRes.snapshot.val()?.saldo_pendiente ?? 0);

  // 2. Movimiento bancario (egreso) si aplica
  let movBanCxpKey = null;
  if (esBancario && cuentaBancariaObj) {
    const bankTx = await runTransaction(
      ref(rtdb, `cuentas_bancarias/${cuentaBancariaObj.id}/saldo_actual`),
      (cur) => round2((Number(cur) || 0) - appliedAmount)
    );
    const saldoPost = round2(bankTx.snapshot.val());
    const saldoAnt = round2(saldoPost + appliedAmount);
    const mbRef = push(ref(rtdb, 'movimientos_bancarios'));
    movBanCxpKey = mbRef.key;
    await set(mbRef, {
      id_cxp: cxp.id,
      id_cuenta: cuentaBancariaObj.id,
      nombre_cuenta: cuentaBancariaObj.alias || cuentaBancariaObj.banco || 'Banco',
      banco: cuentaBancariaObj.banco || '',
      moneda: cuentaBancariaObj.moneda || 'NIO',
      fecha: nowIso,
      tipo: 'Egreso',
      razon_movimiento: 'Pago a Proveedor (CxP)',
      concepto: `Pago CxP ${numFac} - ${provName}`,
      monto: appliedAmount,
      referencia_bancaria: cleanComp || numFac,
      comprobante_relacionado: numFac,
      saldo_anterior: saldoAnt,
      saldo_posterior: saldoPost,
      beneficiario_o_depositante: provName,
      usuario,
      sucursal: docBranch,
      notas: cleanObs
    });
  }

  // 3. Movimiento de caja POS (egreso) + Contabilidad + Auditoría (atómico)
  const updates = {};
  let movCajaKey = null;

  if (esEfectivo && origenEfectivo === 'caja_pos' && turnoObj?.id) {
    movCajaKey = push(ref(rtdb, `turnos_caja/${turnoObj.id}/movimientos`)).key;
    const movData = {
      id: movCajaKey,
      id_turno: turnoObj.id,
      numero_turno: turnoObj.numero_turno || 'N/A',
      sucursal: turnoObj.sucursal || docBranch,
      fecha: nowIso,
      sentido: 'egreso',
      tipo: 'Pago a Proveedor (CxP)',
      moneda: 'NIO',
      monto: appliedAmount,
      tipo_cambio: 1,
      monto_cordobas: appliedAmount,
      autorizado_por: usuario,
      recibido_por: provName,
      cajero: usuario,
      beneficiario: provName,
      motivo: `Pago CxP Factura ${numFac} (${provName})${cleanObs ? `: ${cleanObs}` : ''}`,
      id_cxp: cxp.id
    };
    updates[`turnos_caja/${turnoObj.id}/movimientos/${movCajaKey}`] = movData;
    updates[`movimientos_caja/${movCajaKey}`] = movData;
  }

  const contKey = push(ref(rtdb, 'movimientos_contables')).key;
  const origenLabel = esEfectivo
    ? (origenEfectivo === 'caja_pos'
        ? `Caja POS (${turnoObj?.numero_turno || 'Turno'})`
        : 'Caja General / Gerencia')
    : `Banco: ${cuentaBancariaObj?.alias || cuentaBancariaObj?.banco || normMetodo}`;

  updates[`movimientos_contables/${contKey}`] = {
    fecha: nowIso,
    sucursal: docBranch,
    tipo: 'Egreso',
    categoria: 'Pago a Proveedor (CxP)',
    concepto: `Abono a Factura ${numFac} (${provName}) — ${origenLabel}${cleanObs ? ` | ${cleanObs}` : ''}`,
    descripcion: `Pago CxP ${numFac} (${provName})`,
    monto: appliedAmount,
    metodo_pago: normMetodo,
    id_cuenta_bancaria: cuentaBancariaObj ? cuentaBancariaObj.id : null,
    nombre_cuenta_bancaria: cuentaBancariaObj ? (cuentaBancariaObj.alias || cuentaBancariaObj.banco || null) : null,
    id_movimiento_bancario: movBanCxpKey,
    numero_comprobante: cleanComp || numFac,
    beneficiario: provName,
    id_referencia: cxp.id,
    id_movimiento_caja: movCajaKey,
    id_turno: turnoObj ? turnoObj.id : null,
    id_caja: turnoObj ? (turnoObj.id_caja || null) : null,
    origen_efectivo: esEfectivo ? origenEfectivo : null,
    cajero: usuario,
    usuario
  };

  const auditCxpKey = push(ref(rtdb, 'auditoria_sistema')).key;
  updates[`auditoria_sistema/${auditCxpKey}`] = {
    id: auditCxpKey,
    fecha: nowIso,
    modulo: 'CxP',
    accion: 'PAGO_CXP',
    entidad_id: cxp.id,
    referencia: cleanComp || numFac,
    sucursal: docBranch,
    usuario,
    motivo: cleanObs || `Pago CxP (${origenLabel})`,
    monto: appliedAmount,
    resumen: `Pago C$ ${appliedAmount.toFixed(2)} a factura ${numFac} (${provName}). Saldo restante: C$ ${saldoRestante.toFixed(2)}.`
  };

  await update(ref(rtdb), updates);

  if (esEfectivo && origenEfectivo === 'caja_pos' && turnoObj?.id) {
    await recalculateTurnoTotals(turnoObj.id);
  }

  return { nuevoSaldo: saldoRestante, movCajaKey, contKey, appliedAmount };
}
