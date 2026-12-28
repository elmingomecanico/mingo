import { ref, get, push, update, runTransaction } from 'firebase/database';
import { rtdb } from '../firebase';
import { formatDateNI } from './dateUtils';
import { recalculateTurnoTotals, normalizePaymentMethod } from './cashTurnoService';

/**
 * Construye un registro normalizado para la bitácora inmutable `auditoria_sistema`.
 */
export const buildAuditRecord = ({
  modulo = 'Sistema',
  accion = 'ACCION',
  entidadId = null,
  referencia = '',
  sucursal = 'SUC-01',
  usuario = 'Sistema',
  autorizadoPor = null,
  motivo = '',
  monto = 0,
  resumen = '',
  snapshotAntes = null
} = {}) => {
  const auditKey = push(ref(rtdb, 'auditoria_sistema')).key;
  return {
    key: auditKey,
    record: {
      id: auditKey,
      fecha: new Date().toISOString(),
      modulo,
      accion,
      entidad_id: entidadId || null,
      referencia: String(referencia || ''),
      sucursal: sucursal || 'SUC-01',
      usuario: usuario || 'Sistema',
      autorizado_por: autorizadoPor?.nombre_completo || autorizadoPor?.usuario || (typeof autorizadoPor === 'string' ? autorizadoPor : null),
      autorizado_por_rol: autorizadoPor?.rol || null,
      motivo: String(motivo || '').trim(),
      monto: Number(monto || 0),
      resumen: String(resumen || '').trim(),
      snapshot_antes: snapshotAntes || null
    }
  };
};

/**
 * Escribe un registro append-only en `auditoria_sistema` sin bloquear flujos si ocurre un error menor.
 */
export const logSystemAudit = async (params = {}) => {
  try {
    const { key, record } = buildAuditRecord(params);
    await update(ref(rtdb), {
      [`auditoria_sistema/${key}`]: record
    });
    return key;
  } catch (err) {
    console.warn('No se pudo registrar auditoría del sistema:', err);
    return null;
  }
};

/**
 * Anula lógicamente una Factura de Venta (soft delete) revirtiendo de forma íntegra sus efectos:
 * 1. Reintegra únicamente el stock NO devuelto previamente (`cantidad - cantidad_devuelta`).
 * 2. Registra la entrada por reversión en el `kardex` con saldos exactos.
 * 3. Descuenta el monto neto no devuelto del turno de caja (`turnos_caja`) si fue en efectivo.
 * 4. Revierte el saldo en `cuentas_bancarias` y elimina el registro en `movimientos_bancarios` si fue Tarjeta/Transferencia.
 * 5. Elimina cuentas por cobrar (`cxc`), deudas de empleado (`deudas_empleados`), movimientos contables y custodia asociados;
 *    marca las órdenes de trabajo (`ordenes_trabajo`) como `Cancelada`.
 * 6. Marca `ventas/{id}` como `estado: 'Anulada'` conservando el folio y datos de auditoría.
 */
export const reverseAndDeleteSale = async (venta, usuarioNombre = 'SuperAdmin', motivo = '') => {
  if (!venta || !venta.id) throw new Error('Datos de venta inválidos');
  if (venta.estado === 'Anulada') {
    throw new Error('Esta factura ya fue anulada previamente.');
  }

  const saleId = venta.id;
  const numFactura = venta.numero_factura || saleId;
  const branchId = venta.sucursal || 'SUC-01';
  const nowIso = new Date().toISOString();
  const cleanMotivo = String(motivo || '').trim() || 'Anulación administrativa';
  const multiUpdates = {};

  // 1. Revertir Stock de productos NO devueltos y preparar líneas de Kardex con valores transaccionales reales
  if (Array.isArray(venta.items)) {
    for (const item of venta.items) {
      const prodId = item.id_producto || item.id;
      const qtyOrig = Number(item.cantidad || item.qty || 0);
      const qtyDev = Number(item.cantidad_devuelta || 0);
      const qtyToRestore = Math.max(0, Math.round((qtyOrig - qtyDev) * 1000) / 1000);
      if (item.type !== 'servicio' && prodId && qtyToRestore > 0) {
        const stockRef = ref(rtdb, `inventario/${branchId}/${prodId}/stock_actual`);
        const txRes = await runTransaction(stockRef, (current) => {
          return Math.round(((Number(current) || 0) + qtyToRestore) * 1000) / 1000;
        });

        const stockNuevo = Math.round((Number(txRes.snapshot.val()) || 0) * 1000) / 1000;
        const stockAnterior = Math.round((stockNuevo - qtyToRestore) * 1000) / 1000;

        const kardexKey = push(ref(rtdb, 'kardex')).key;
        multiUpdates[`kardex/${kardexKey}`] = {
          fecha: nowIso,
          id_sucursal: branchId,
          id_producto: prodId,
          nombre_producto: item.name || item.nombre || 'Producto',
          tipo_movimiento: 'Entrada por Anulación de Venta',
          cantidad: qtyToRestore,
          id_referencia: numFactura,
          stock_anterior: stockAnterior,
          stock_nuevo: stockNuevo,
          motivo: cleanMotivo,
          usuario: usuarioNombre
        };
      }
    }
  }

  // 2. Recalcular turno de caja (si estuvo vinculada) se ejecutará tras el commit atómico
  const turnoIdToRecalcAfterSaleDelete = venta.id_turno || null;

  // 3. Si fue cobrada por Tarjeta o Transferencia (normalizado), revertir saldo bancario y borrar movimiento bancario
  const normMetodoVenta = normalizePaymentMethod(venta.metodo_pago);
  if (normMetodoVenta === 'Tarjeta' || normMetodoVenta === 'Transferencia' || normMetodoVenta === 'Cheque') {
    const movsBancSnap = await get(ref(rtdb, 'movimientos_bancarios'));
    if (movsBancSnap.exists()) {
      const movsBanc = movsBancSnap.val();
      for (const [mbId, mb] of Object.entries(movsBanc)) {
        if (
          mb.id_venta === saleId ||
          mb.referencia_bancaria === numFactura ||
          mb.comprobante_relacionado === numFactura
        ) {
          if (mb.id_cuenta) {
            const montoRev = Number(mb.monto || venta.total || 0);
            await runTransaction(ref(rtdb, `cuentas_bancarias/${mb.id_cuenta}/saldo_actual`), (cur) => {
              return (Number(cur) || 0) - montoRev;
            });
          }
          multiUpdates[`movimientos_bancarios/${mbId}`] = null;
        }
      }
    }
  }

  // 4. Validar que CxC y Deudas de Empleados vinculadas NO tengan abonos previos antes de anular
  const escapeReg = (s) => String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const numFacturaRegex = numFactura ? new RegExp(`(?<![A-Za-z0-9])${escapeReg(numFactura)}(?![A-Za-z0-9])`) : null;

  const [cxcSnap, deudasSnap] = await Promise.all([
    get(ref(rtdb, 'cxc')),
    get(ref(rtdb, 'deudas_empleados'))
  ]);

  const cxcKeysToDelete = [];
  if (cxcSnap.exists()) {
    const cxcData = cxcSnap.val();
    for (const [cxcId, cxc] of Object.entries(cxcData)) {
      if (cxc && (cxc.id_factura === saleId || (numFactura && cxc.numero_factura === numFactura))) {
        const hist = Array.isArray(cxc.historial_abonos) ? cxc.historial_abonos : (cxc.historial_abonos ? Object.values(cxc.historial_abonos) : []);
        if (hist.length > 0 || Number(cxc.saldo_pendiente || 0) < Number(cxc.monto_total || 0) - 0.01) {
          throw new Error(`No se puede anular la factura ${numFactura || saleId}: su cuenta por cobrar (${cxcId}) ya tiene abonos registrados.`);
        }
        cxcKeysToDelete.push(cxcId);
      }
    }
  }

  const deudaKeysToDelete = [];
  if (deudasSnap.exists()) {
    const deudasData = deudasSnap.val();
    for (const [dId, deuda] of Object.entries(deudasData)) {
      if (
        deuda && (
          deuda.id_factura === saleId ||
          (numFactura && deuda.numero_factura === numFactura) ||
          (deuda.motivo && numFacturaRegex && numFacturaRegex.test(deuda.motivo))
        )
      ) {
        const hist = Array.isArray(deuda.historial_abonos) ? deuda.historial_abonos : (deuda.historial_abonos ? Object.values(deuda.historial_abonos) : []);
        if (hist.length > 0 || Number(deuda.saldo_pendiente || 0) < Number(deuda.monto_total || 0) - 0.01) {
          throw new Error(`No se puede anular la factura ${numFactura || saleId}: la deuda de empleado vinculada (${dId}) ya tiene abonos o deducciones.`);
        }
        deudaKeysToDelete.push(dId);
      }
    }
  }

  cxcKeysToDelete.forEach((cxcId) => { multiUpdates[`cxc/${cxcId}`] = null; });
  deudaKeysToDelete.forEach((dId) => { multiUpdates[`deudas_empleados/${dId}`] = null; });

  // 6. Marcar Órdenes de Trabajo vinculadas como Cancelada (soft delete para trazabilidad)
  const otSnap = await get(ref(rtdb, 'ordenes_trabajo'));
  if (otSnap.exists()) {
    const otData = otSnap.val();
    for (const [otId, ot] of Object.entries(otData)) {
      if (ot.id_factura === saleId || (numFactura && ot.numero_factura === numFactura)) {
        multiUpdates[`ordenes_trabajo/${otId}/estado`] = 'Cancelada';
        multiUpdates[`ordenes_trabajo/${otId}/fecha_cancelacion`] = nowIso;
        multiUpdates[`ordenes_trabajo/${otId}/cancelada_por`] = usuarioNombre;
        multiUpdates[`ordenes_trabajo/${otId}/motivo_cancelacion`] = `Factura ${numFactura} anulada: ${cleanMotivo}`;
      }
    }
  }

  // 7. Eliminar Movimientos Contables asociados a esta factura (y devoluciones previas vinculadas)
  const devSnap = await get(ref(rtdb, 'devoluciones'));
  const devIds = new Set();
  if (devSnap.exists()) {
    const devData = devSnap.val();
    for (const [devId, dev] of Object.entries(devData)) {
      if (dev && (dev.id_venta === saleId || (numFactura && dev.numero_factura === numFactura))) {
        devIds.add(devId);
        multiUpdates[`devoluciones/${devId}/estado`] = 'Anulada';
        multiUpdates[`devoluciones/${devId}/fecha_anulacion`] = nowIso;
        multiUpdates[`devoluciones/${devId}/anulada_por`] = usuarioNombre;
      }
    }
  }

  const devComp = numFactura ? `DEV-${numFactura}` : '';
  const movContSnap = await get(ref(rtdb, 'movimientos_contables'));
  if (movContSnap.exists()) {
    const movContData = movContSnap.val();
    for (const [mcId, mc] of Object.entries(movContData)) {
      if (
        mc.id_referencia === saleId ||
        (numFactura && mc.numero_comprobante === numFactura) ||
        (mc.id_referencia && devIds.has(mc.id_referencia)) ||
        (devComp && mc.numero_comprobante === devComp)
      ) {
        multiUpdates[`movimientos_contables/${mcId}`] = null;
      }
    }
  }

  // 7b. Eliminar egresos en movimientos_caja / turnos_caja asociados a devoluciones previas de esta factura
  const turnosToRecalc = new Set();
  if (turnoIdToRecalcAfterSaleDelete) turnosToRecalc.add(turnoIdToRecalcAfterSaleDelete);
  if (devIds.size > 0 || devComp) {
    const mcCajaSnap = await get(ref(rtdb, 'movimientos_caja'));
    if (mcCajaSnap.exists()) {
      for (const [mId, m] of Object.entries(mcCajaSnap.val())) {
        const matchesDev =
          m && (
            (m.id_devolucion && devIds.has(m.id_devolucion)) ||
            (m.id_venta === saleId && String(m.tipo || '').toLowerCase().includes('devoluci')) ||
            (devComp && String(m.motivo || '').includes(devComp))
          );
        if (matchesDev) {
          multiUpdates[`movimientos_caja/${mId}`] = null;
          if (m.id_turno) {
            multiUpdates[`turnos_caja/${m.id_turno}/movimientos/${mId}`] = null;
            turnosToRecalc.add(m.id_turno);
          }
        }
      }
    }
  }

  // 8. Eliminar registros de Pendientes de Entrega / Custodia vinculados para no dejar retiros huérfanos
  const entregasSnap = await get(ref(rtdb, 'pendientes_entrega'));
  if (entregasSnap.exists()) {
    const entregasData = entregasSnap.val();
    for (const [eId, ent] of Object.entries(entregasData)) {
      if (
        ent &&
        (ent.id_venta === saleId ||
          (numFactura && (ent.id_venta_origen === numFactura || ent.numero_factura === numFactura)))
      ) {
        multiUpdates[`pendientes_entrega/${eId}`] = null;
      }
    }
  }

  // 9. Anulación lógica de la venta (conserva folio correlativo y evidencia de auditoría)
  multiUpdates[`ventas/${saleId}/estado`] = 'Anulada';
  multiUpdates[`ventas/${saleId}/fecha_anulacion`] = nowIso;
  multiUpdates[`ventas/${saleId}/anulada_por`] = usuarioNombre;
  multiUpdates[`ventas/${saleId}/motivo_anulacion`] = cleanMotivo;

  // 10. Registrar en bitácora inmutable de auditoría
  const audit = buildAuditRecord({
    modulo: 'Ventas',
    accion: 'ANULAR_FACTURA',
    entidadId: saleId,
    referencia: numFactura,
    sucursal: branchId,
    usuario: usuarioNombre,
    motivo: cleanMotivo,
    monto: Number(venta.total || 0),
    resumen: `Factura ${numFactura} anulada (${venta.metodo_pago || 'Efectivo'}). Cliente: ${venta.nombre_empleado_deudor || venta.nombre_cliente || 'Mostrador'}.`,
    snapshotAntes: {
      numero_factura: numFactura,
      fecha: venta.fecha || null,
      cliente: venta.nombre_empleado_deudor || venta.nombre_cliente || 'Mostrador',
      metodo_pago: venta.metodo_pago || 'Efectivo',
      total: Number(venta.total || 0),
      total_devuelto: Number(venta.total_devuelto || 0),
      cajero: venta.cajero || 'POS',
      items_count: Array.isArray(venta.items) ? venta.items.length : 0
    }
  });
  multiUpdates[`auditoria_sistema/${audit.key}`] = audit.record;

  // Ejecutar reversión y anulación en un único paquete atómico
  await update(ref(rtdb), multiUpdates);
  for (const tId of turnosToRecalc) {
    await recalculateTurnoTotals(tId);
  }
};

/**
 * Anula lógicamente una Factura de Compra (soft delete) revirtiendo sus efectos:
 * 0. Bloquea si la CxP vinculada ya tiene abonos registrados.
 * 1. Resta del inventario de la sucursal las unidades físicas que habían ingresado por esa compra (`runTransaction`).
 * 2. Registra la salida por anulación en el `kardex`.
 * 3. Elimina la Cuenta por Pagar (`cxp`) vinculada (sin abonos).
 * 4. Elimina el movimiento contable de egreso (`movimientos_contables`) y revierte banco si aplica.
 * 5. Marca `compras/{id}` como `estado: 'Anulada'` conservando historial y auditoría.
 */
export const reverseAndDeletePurchase = async (compra, usuarioNombre = 'SuperAdmin', motivo = '') => {
  if (!compra || !compra.id) throw new Error('Datos de compra inválidos');
  if (compra.estado === 'Anulada') {
    throw new Error('Esta compra ya fue anulada previamente.');
  }

  const compraId = compra.id;
  const numFactura = compra.numero_factura || compraId;
  const branchId = compra.sucursal || 'SUC-01';
  const nowIso = new Date().toISOString();
  const cleanMotivo = String(motivo || '').trim() || 'Anulación administrativa de compra';
  const multiUpdates = {};

  // 0. Validar primero CxP vinculada ANTES de tocar inventario
  const cxpSnap = await get(ref(rtdb, 'cxp'));
  const cxpIdsToDelete = [];
  if (cxpSnap.exists()) {
    const cxpData = cxpSnap.val();
    for (const [cxpId, cxp] of Object.entries(cxpData)) {
      if (cxp.id_compra === compraId || (numFactura && cxp.numero_factura === numFactura && cxp.id_proveedor === compra.id_proveedor)) {
        const hasAbonos =
          (Array.isArray(cxp.historial_abonos) && cxp.historial_abonos.length > 0) ||
          Number(cxp.saldo_pendiente) < Number(cxp.monto_total) - 0.01;
        if (hasAbonos) {
          throw new Error(`No se puede anular esta compra porque la Cuenta por Pagar "${cxp.numero_factura || numFactura}" ya tiene abonos registrados.`);
        }
        cxpIdsToDelete.push(cxpId);
      }
    }
  }

  // 1. Descontar del inventario las unidades que ingresaron en esta compra
  if (Array.isArray(compra.items)) {
    for (const item of compra.items) {
      const prodId = item.id_producto || item.id;
      const qtyIngresada = Number(item.total_unidades || item.cantidad_facturada || 0);
      if (prodId && qtyIngresada > 0) {
        const stockRef = ref(rtdb, `inventario/${branchId}/${prodId}/stock_actual`);
        const txRes = await runTransaction(stockRef, (current) => {
          return (Number(current) || 0) - qtyIngresada;
        });

        const stockNuevo = Number(txRes.snapshot.val()) || 0;
        const stockAnterior = stockNuevo + qtyIngresada;

        const kardexKey = push(ref(rtdb, 'kardex')).key;
        multiUpdates[`kardex/${kardexKey}`] = {
          fecha: nowIso,
          id_sucursal: branchId,
          id_producto: prodId,
          nombre_producto: item.nombre || item.name || 'Producto',
          tipo_movimiento: 'Salida por Anulación de Compra',
          cantidad: qtyIngresada,
          id_referencia: numFactura,
          stock_anterior: stockAnterior,
          stock_nuevo: stockNuevo,
          motivo: cleanMotivo,
          usuario: usuarioNombre
        };
      }
    }
  }

  // 2. Eliminar Cuentas por Pagar (CxP) sin abonos asociadas a esta compra
  for (const cxpId of cxpIdsToDelete) {
    multiUpdates[`cxp/${cxpId}`] = null;
  }

  // 3. Eliminar Movimientos Contables asociados a esta compra
  const movContSnap = await get(ref(rtdb, 'movimientos_contables'));
  if (movContSnap.exists()) {
    const movContData = movContSnap.val();
    for (const [mcId, mc] of Object.entries(movContData)) {
      if (
        mc && (
          mc.id_referencia === compraId ||
          (numFactura && mc.tipo === 'Egreso' && mc.numero_comprobante === numFactura && (!compra.nombre_proveedor || mc.beneficiario === compra.nombre_proveedor))
        )
      ) {
        multiUpdates[`movimientos_contables/${mcId}`] = null;
      }
    }
  }

  // 4. Si hubo movimiento bancario asociado a esta compra, revertir saldo y borrar movimiento
  const movBancSnap = await get(ref(rtdb, 'movimientos_bancarios'));
  if (movBancSnap.exists()) {
    const movBancData = movBancSnap.val();
    for (const [mbId, mb] of Object.entries(movBancData)) {
      if (mb.id_compra === compraId || mb.comprobante_relacionado === compraId) {
        if (mb.id_cuenta) {
          const montoRev = Number(mb.monto || compra.total || 0);
          await runTransaction(ref(rtdb, `cuentas_bancarias/${mb.id_cuenta}/saldo_actual`), (cur) => {
            return (Number(cur) || 0) + montoRev;
          });
        }
        multiUpdates[`movimientos_bancarios/${mbId}`] = null;
      }
    }
  }

  // 4b. Si hubo salida de Caja POS vinculada a esta compra, revertir turno y borrar movimiento de caja
  const movCajaSnap = await get(ref(rtdb, 'movimientos_caja'));
  const turnosToRecalcCompra = new Set();
  if (movCajaSnap.exists()) {
    const movCajaData = movCajaSnap.val();
    for (const [mcId, mc] of Object.entries(movCajaData)) {
      if (mc && mc.id_compra === compraId) {
        multiUpdates[`movimientos_caja/${mcId}`] = null;
        if (mc.id_turno) {
          multiUpdates[`turnos_caja/${mc.id_turno}/movimientos/${mcId}`] = null;
          turnosToRecalcCompra.add(mc.id_turno);
        }
      }
    }
  }

  // 5. Anulación lógica del registro de compra
  multiUpdates[`compras/${compraId}/estado`] = 'Anulada';
  multiUpdates[`compras/${compraId}/fecha_anulacion`] = nowIso;
  multiUpdates[`compras/${compraId}/anulada_por`] = usuarioNombre;
  multiUpdates[`compras/${compraId}/motivo_anulacion`] = cleanMotivo;

  // 6. Registrar en bitácora inmutable de auditoría
  const audit = buildAuditRecord({
    modulo: 'Compras',
    accion: 'ANULAR_COMPRA',
    entidadId: compraId,
    referencia: numFactura,
    sucursal: branchId,
    usuario: usuarioNombre,
    motivo: cleanMotivo,
    monto: Number(compra.total || 0),
    resumen: `Compra ${numFactura} anulada. Proveedor: ${compra.nombre_proveedor || 'Proveedor'} (${compra.metodo_pago || 'Contado'}).`,
    snapshotAntes: {
      numero_factura: numFactura,
      fecha: compra.fecha || null,
      proveedor: compra.nombre_proveedor || 'Proveedor',
      metodo_pago: compra.metodo_pago || 'Contado',
      total: Number(compra.total || 0),
      total_unidades: Number(compra.total_unidades || 0)
    }
  });
  multiUpdates[`auditoria_sistema/${audit.key}`] = audit.record;

  await update(ref(rtdb), multiUpdates);
  for (const tid of turnosToRecalcCompra) {
    await recalculateTurnoTotals(tid);
  }
};

/**
 * Verifica si un Cliente puede ser eliminado sin dejar cuentas por cobrar (CxC),
 * facturas de venta o entregas en custodia huérfanas.
 */
export const validateClienteDeletion = async (clienteId) => {
  const [cxcSnap, ventasSnap, entregasSnap] = await Promise.all([
    get(ref(rtdb, 'cxc')),
    get(ref(rtdb, 'ventas')),
    get(ref(rtdb, 'pendientes_entrega'))
  ]);

  const razones = [];
  const pasos = [];

  // 1. Cuentas por cobrar pendientes
  if (cxcSnap.exists()) {
    const pendientes = Object.values(cxcSnap.val()).filter(
      (c) => c && c.id_cliente === clienteId && c.estado === 'Pendiente' && Number(c.saldo_pendiente) > 0
    );
    if (pendientes.length > 0) {
      const totalDeuda = pendientes.reduce((acc, c) => acc + Number(c.saldo_pendiente || 0), 0);
      const facturas = pendientes.map((c) => c.numero_factura || 'S/N').slice(0, 5).join(', ');
      razones.push(`• ${pendientes.length} cuenta(s) por cobrar pendiente(s) (${facturas}) por C$ ${totalDeuda.toLocaleString('es-NI', { minimumFractionDigits: 2 })}.`);
      pasos.push('1. Liquide el saldo pendiente en el módulo "Cuentas por Cobrar (CxC)" o anule/elimine la(s) factura(s) desde "Reportes y Ventas".');
    }
  }

  // 2. Pendientes de entrega / custodia activos
  if (entregasSnap.exists()) {
    const custodias = Object.values(entregasSnap.val()).filter(
      (e) => e && e.id_cliente === clienteId && e.estado !== 'Entregado' && e.estado !== 'Cancelado'
    );
    if (custodias.length > 0) {
      const codigos = custodias.map((e) => e.codigo_visible || e.numero_factura || 'S/N').slice(0, 5).join(', ');
      razones.push(`• ${custodias.length} orden(es) pendiente(s) de entrega en custodia (${codigos}).`);
      pasos.push(`${pasos.length + 1}. Despache o cierre los productos pendientes en el módulo "Pendientes de Entrega".`);
    }
  }

  // 3. Historial de facturas de venta asociadas
  if (ventasSnap.exists()) {
    const ventasCliente = Object.values(ventasSnap.val()).filter(
      (v) => v && v.id_cliente === clienteId && v.estado !== 'Anulada' && v.estado !== 'Anulado'
    );
    if (ventasCliente.length > 0) {
      const folios = ventasCliente.map((v) => v.numero_factura || v.id).slice(0, 5).join(', ');
      razones.push(`• ${ventasCliente.length} factura(s) de venta registrada(s) en historial (${folios}${ventasCliente.length > 5 ? '...' : ''}).`);
      pasos.push(`${pasos.length + 1}. Si son facturas de prueba y realmente desea eliminar el cliente, anule/elimine primero dichas facturas en "Reportes y Ventas".`);
    }
  }

  if (razones.length > 0) {
    const msg =
      `Este cliente no se puede eliminar porque tiene movimientos vinculados:\n\n` +
      `${razones.join('\n')}\n\n` +
      `¿Qué puede hacer si realmente desea eliminarlo?\n` +
      `${pasos.join('\n')}\n\n` +
      `💡 Alternativa recomendada: Si el cliente tiene historial real que debe conservar para auditoría, edite su perfil, desactive su línea de crédito y marque "(Inactivo)" en su nombre.`;

    return {
      allowed: false,
      canDelete: false,
      message: msg,
      reason: msg
    };
  }

  return { allowed: true, canDelete: true };
};

/**
 * Verifica si un Proveedor puede ser eliminado sin dejar cuentas por pagar (CxP)
 * o historial de compras huérfanas.
 */
export const validateProveedorDeletion = async (proveedorId) => {
  const [cxpSnap, comprasSnap] = await Promise.all([
    get(ref(rtdb, 'cxp')),
    get(ref(rtdb, 'compras'))
  ]);

  const razones = [];
  const pasos = [];

  if (cxpSnap.exists()) {
    const pendientes = Object.values(cxpSnap.val()).filter(
      (c) => c && c.id_proveedor === proveedorId && c.estado === 'Pendiente' && Number(c.saldo_pendiente) > 0
    );
    if (pendientes.length > 0) {
      const totalDeuda = pendientes.reduce((acc, c) => acc + Number(c.saldo_pendiente || 0), 0);
      const facturas = pendientes.map((c) => c.numero_factura || 'S/N').slice(0, 5).join(', ');
      razones.push(`• ${pendientes.length} factura(s) por pagar pendiente(s) (${facturas}) por C$ ${totalDeuda.toLocaleString('es-NI', { minimumFractionDigits: 2 })}.`);
      pasos.push('1. Liquide la deuda en "Contabilidad & CxP" o elimine la compra de prueba en "Compras".');
    }
  }

  if (comprasSnap.exists()) {
    const comprasProv = Object.values(comprasSnap.val()).filter(
      (c) => c && c.id_proveedor === proveedorId && c.estado !== 'Anulada'
    );
    if (comprasProv.length > 0) {
      razones.push(`• ${comprasProv.length} compra(s) registrada(s) en el historial de entradas.`);
      pasos.push(`${pasos.length + 1}. Si son compras de prueba, elimínelas primero desde el historial del módulo "Compras".`);
    }
  }

  if (razones.length > 0) {
    const msg =
      `Este proveedor no se puede eliminar porque tiene registros vinculados:\n\n` +
      `${razones.join('\n')}\n\n` +
      `¿Qué puede hacer si realmente desea eliminarlo?\n` +
      `${pasos.join('\n')}`;

    return {
      allowed: false,
      canDelete: false,
      message: msg,
      reason: msg
    };
  }

  return { allowed: true, canDelete: true };
};

/**
 * Verifica si un producto puede borrarse físicamente o si debe archivarse (`Inactivo`).
 */
export const validateProductDeletion = async (prodId) => {
  if (!prodId) return { canDelete: false, reasons: ['ID de producto inválido.'], message: 'ID de producto inválido.' };

  const [invSnap, entregasSnap, ventasSnap, comprasSnap, kardexSnap] = await Promise.all([
    get(ref(rtdb, 'inventario')),
    get(ref(rtdb, 'pendientes_entrega')),
    get(ref(rtdb, 'ventas')),
    get(ref(rtdb, 'compras')),
    get(ref(rtdb, 'kardex'))
  ]);

  const reasons = [];

  if (invSnap.exists()) {
    const branches = invSnap.val();
    const conStock = [];
    for (const [bKey, bMap] of Object.entries(branches)) {
      if (bMap && typeof bMap === 'object' && bMap[prodId]) {
        const st = Number(bMap[prodId].stock_actual || 0);
        if (Math.abs(st) > 0.0001) {
          conStock.push(`${bKey}: ${st}`);
        }
      }
    }
    if (conStock.length > 0) {
      reasons.push(`• Tiene existencias registradas (${conStock.join(', ')}).`);
    }
  }

  if (entregasSnap.exists()) {
    const enCustodia = Object.values(entregasSnap.val()).filter((e) => {
      if (!e || e.estado === 'Entregado' || e.estado === 'Cancelado') return false;
      return Array.isArray(e.items) && e.items.some((it) => (it.id_producto || it.id) === prodId && Number(it.cantidad_pendiente || 0) > 0);
    });
    if (enCustodia.length > 0) {
      reasons.push(`• Tiene ${enCustodia.length} orden(es) pendiente(s) de entrega en custodia.`);
    }
  }

  if (ventasSnap.exists()) {
    const enVentas = Object.values(ventasSnap.val()).filter(
      (v) => v && v.estado !== 'Anulada' && Array.isArray(v.items) && v.items.some((it) => (it.id_producto || it.id) === prodId)
    );
    if (enVentas.length > 0) {
      reasons.push(`• Aparece en ${enVentas.length} factura(s) de venta.`);
    }
  }

  if (comprasSnap.exists()) {
    const enCompras = Object.values(comprasSnap.val()).filter(
      (c) => c && c.estado !== 'Anulada' && Array.isArray(c.items) && c.items.some((it) => (it.id_producto || it.id) === prodId)
    );
    if (enCompras.length > 0) {
      reasons.push(`• Aparece en ${enCompras.length} factura(s) de compra.`);
    }
  }

  if (kardexSnap.exists()) {
    const enKardex = Object.values(kardexSnap.val()).filter((k) => k && k.id_producto === prodId);
    if (enKardex.length > 0) {
      reasons.push(`• Tiene ${enKardex.length} movimiento(s) en el historial de Kardex.`);
    }
  }

  if (reasons.length > 0) {
    return {
      canDelete: false,
      reasons,
      message:
        `No se recomienda eliminar físicamente este producto porque tiene información vinculada:\n\n` +
        `${reasons.join('\n')}\n\n` +
        `Para proteger la integridad histórica y contable, puedes "Desactivar / Archivar" este producto. Así dejará de aparecer en Caja POS y en la Tienda Online, pero conservará su historial intacto.`
    };
  }

  return { canDelete: true, reasons: [], message: '' };
};

/**
 * Elimina un producto de forma limpia en el catálogo maestro, en el nodo de imágenes WebP
 * y en todas las sucursales de inventario registradas, dejando registro en auditoría.
 */
export const deleteProductCleanly = async (prodId, usuarioNombre = 'SuperAdmin', motivo = '', productSnapshot = null) => {
  if (!prodId) return;
  const multiUpdates = {
    [`productos/${prodId}`]: null,
    [`productos_imagenes/${prodId}`]: null,
    [`inventario/${prodId}`]: null // Limpieza por si existía algún nodo en raíz heredado
  };

  const invSnap = await get(ref(rtdb, 'inventario'));
  if (invSnap.exists()) {
    const invBranches = invSnap.val();
    for (const branchKey of Object.keys(invBranches)) {
      if (invBranches[branchKey] && typeof invBranches[branchKey] === 'object' && invBranches[branchKey][prodId] !== undefined) {
        multiUpdates[`inventario/${branchKey}/${prodId}`] = null;
      }
    }
  }

  const audit = buildAuditRecord({
    modulo: 'Inventario',
    accion: 'ELIMINAR_PRODUCTO',
    entidadId: prodId,
    referencia: productSnapshot?.codigo_visible || prodId,
    sucursal: 'GLOBAL',
    usuario: usuarioNombre,
    motivo: motivo || 'Eliminación de producto sin historial',
    monto: Number(productSnapshot?.price || 0),
    resumen: `Producto eliminado: ${productSnapshot?.name || prodId}.`,
    snapshotAntes: productSnapshot
      ? {
          codigo_visible: productSnapshot.codigo_visible || prodId,
          name: productSnapshot.name || '',
          price: Number(productSnapshot.price || 0),
          cost: Number(productSnapshot.cost || 0)
        }
      : null
  });
  multiUpdates[`auditoria_sistema/${audit.key}`] = audit.record;

  await update(ref(rtdb), multiUpdates);
};

/**
 * Verifica si un servicio del catálogo puede eliminarse o si debe desactivarse.
 */
export const validateServiceDeletion = async (serviceId) => {
  if (!serviceId) return { canDelete: false, message: 'ID de servicio inválido.' };
  const [otSnap, ventasSnap] = await Promise.all([
    get(ref(rtdb, 'ordenes_trabajo')),
    get(ref(rtdb, 'ventas'))
  ]);

  const reasons = [];
  if (otSnap.exists()) {
    const enOT = Object.values(otSnap.val()).filter(
      (ot) => ot && Array.isArray(ot.servicios) && ot.servicios.some((s) => (s.id_servicio || s.id) === serviceId)
    );
    if (enOT.length > 0) reasons.push(`• Está vinculado a ${enOT.length} orden(es) de taller.`);
  }
  if (ventasSnap.exists()) {
    const enVentas = Object.values(ventasSnap.val()).filter(
      (v) => v && v.estado !== 'Anulada' && Array.isArray(v.items) && v.items.some((it) => it.type === 'servicio' && (it.id_producto || it.id) === serviceId)
    );
    if (enVentas.length > 0) reasons.push(`• Aparece en ${enVentas.length} factura(s) de venta.`);
  }

  if (reasons.length > 0) {
    return {
      canDelete: false,
      message:
        `Este servicio tiene historial vinculado:\n\n${reasons.join('\n')}\n\n` +
        `Para no alterar reportes ni comisiones pasadas, puedes "Desactivar" el servicio (dejará de aparecer en POS y Tienda Online).`
    };
  }
  return { canDelete: true, message: '' };
};

/**
 * Verifica si una caja registradora tiene turnos abiertos o cerrados antes de eliminarla.
 */
export const validateCajaDeletion = async (cajaId) => {
  if (!cajaId) return { canDelete: false, hasOpenShift: false, shiftsCount: 0, message: 'ID de caja inválido.' };
  const turnosSnap = await get(ref(rtdb, 'turnos_caja'));
  if (!turnosSnap.exists()) {
    return { canDelete: true, hasOpenShift: false, shiftsCount: 0, message: '' };
  }
  const turnos = Object.values(turnosSnap.val()).filter((t) => t && t.id_caja === cajaId);
  const hasOpenShift = turnos.some((t) => t.estado === 'Abierta');
  if (hasOpenShift) {
    return {
      canDelete: false,
      hasOpenShift: true,
      shiftsCount: turnos.length,
      message: 'No puedes eliminar ni desactivar esta caja porque tiene un turno abierto en este momento.'
    };
  }
  if (turnos.length > 0) {
    return {
      canDelete: false,
      hasOpenShift: false,
      shiftsCount: turnos.length,
      message: `Esta caja tiene ${turnos.length} turno(s) histórico(s) registrado(s). Para preservar la auditoría de cierres, puedes "Desactivar" la caja en lugar de eliminarla.`
    };
  }
  return { canDelete: true, hasOpenShift: false, shiftsCount: 0, message: '' };
};

/**
 * Verifica si un turno de caja puede eliminarse (bloquea turnos cerrados o con facturas/movimientos).
 */
export const validateTurnoDeletion = async (turno) => {
  if (!turno || !turno.id) return { canDelete: false, message: 'Turno inválido.' };
  if (turno.estado === 'Cerrada') {
    return {
      canDelete: false,
      message: `El turno "${turno.numero_turno || turno.id}" está CERRADO. Por integridad y auditoría de arqueos, los turnos cerrados no pueden eliminarse.`
    };
  }
  const [ventasSnap, movSnap] = await Promise.all([
    get(ref(rtdb, 'ventas')),
    get(ref(rtdb, 'movimientos_caja'))
  ]);
  if (ventasSnap.exists()) {
    const vCount = Object.values(ventasSnap.val()).filter((v) => v && v.id_turno === turno.id).length;
    if (vCount > 0) {
      return {
        canDelete: false,
        message: `El turno "${turno.numero_turno || turno.id}" tiene ${vCount} factura(s) vinculada(s). Anula primero esas facturas o realiza el cierre normal del turno.`
      };
    }
  }
  if (movSnap.exists()) {
    const mCount = Object.values(movSnap.val()).filter((m) => m && m.id_turno === turno.id).length;
    if (mCount > 0) {
      return {
        canDelete: false,
        message: `El turno "${turno.numero_turno || turno.id}" tiene ${mCount} salida(s) de efectivo registrada(s). No puede eliminarse con movimientos activos.`
      };
    }
  }
  return { canDelete: true, message: '' };
};

/**
 * Elimina una deuda/adelanto de empleado revirtiendo cualquier salida de caja POS,
 * asiento contable o movimiento bancario vinculado, y registra auditoría inmutable.
 */
export const reverseAndDeleteEmployeeDebt = async (deuda, usuarioNombre = 'SuperAdmin', motivo = '') => {
  if (!deuda || !deuda.id) throw new Error('Deuda de empleado inválida');

  const montoOrig = Number(deuda.monto_total || 0);
  const saldoPend = Number(deuda.saldo_pendiente ?? montoOrig);
  if (deuda.estado === 'Pagado' || saldoPend < montoOrig - 0.01) {
    throw new Error('No se puede eliminar esta deuda porque ya tiene deducciones aplicadas en nómina o pagos registrados.');
  }

  const cleanMotivo = String(motivo || '').trim() || 'Eliminación administrativa de deuda/adelanto';
  const multiUpdates = {
    [`deudas_empleados/${deuda.id}`]: null
  };

  const [movCajaSnap, movContSnap, movBancSnap] = await Promise.all([
    get(ref(rtdb, 'movimientos_caja')),
    get(ref(rtdb, 'movimientos_contables')),
    get(ref(rtdb, 'movimientos_bancarios'))
  ]);

  let reversedCash = 0;
  let reversedBank = 0;
  let removedMovCont = 0;

  const turnosToRecalcDeuda = new Set();
  if (movCajaSnap.exists()) {
    for (const [mcId, mc] of Object.entries(movCajaSnap.val())) {
      if (mc && mc.id_deuda_empleado === deuda.id) {
        const montoMc = Number(mc.monto_cordobas ?? mc.monto ?? 0);
        multiUpdates[`movimientos_caja/${mcId}`] = null;
        if (mc.id_turno) {
          multiUpdates[`turnos_caja/${mc.id_turno}/movimientos/${mcId}`] = null;
          turnosToRecalcDeuda.add(mc.id_turno);
        }
        reversedCash += montoMc;
      }
    }
  }

  if (movContSnap.exists()) {
    for (const [mId, m] of Object.entries(movContSnap.val())) {
      if (m && m.id_referencia === deuda.id) {
        multiUpdates[`movimientos_contables/${mId}`] = null;
        removedMovCont += 1;
        if (m.id_cuenta_bancaria && Number(m.monto || 0) > 0) {
          const delta = m.tipo === 'Ingreso' ? -Number(m.monto) : Number(m.monto);
          await runTransaction(ref(rtdb, `cuentas_bancarias/${m.id_cuenta_bancaria}/saldo_actual`), (cur) => {
            return Number(((Number(cur) || 0) + delta).toFixed(2));
          });
          reversedBank += Math.abs(delta);
        }
      }
    }
  }

  if (movBancSnap.exists()) {
    for (const [mbId, mb] of Object.entries(movBancSnap.val())) {
      if (mb && (mb.id_deuda_empleado === deuda.id || mb.id_referencia === deuda.id)) {
        if (reversedBank === 0 && mb.id_cuenta && Number(mb.monto || 0) > 0) {
          const delta = mb.tipo === 'Ingreso' ? -Number(mb.monto) : Number(mb.monto);
          await runTransaction(ref(rtdb, `cuentas_bancarias/${mb.id_cuenta}/saldo_actual`), (cur) => {
            return Number(((Number(cur) || 0) + delta).toFixed(2));
          });
          reversedBank += Math.abs(delta);
        }
        multiUpdates[`movimientos_bancarios/${mbId}`] = null;
      }
    }
  }

  const audit = buildAuditRecord({
    modulo: 'RRHH',
    accion: 'ELIMINAR_DEUDA_EMPLEADO',
    entidadId: deuda.id,
    referencia: deuda.numero_factura || deuda.tipo || 'Deuda',
    sucursal: deuda.sucursal || 'SUC-01',
    usuario: usuarioNombre,
    motivo: cleanMotivo,
    monto: montoOrig,
    resumen: `Deuda/adelanto eliminado (${deuda.tipo || 'Deuda'}) de ${deuda.nombre_empleado || deuda.id_empleado || 'Empleado'}. Reversión caja: C$ ${reversedCash.toFixed(2)}, banco: C$ ${reversedBank.toFixed(2)}, asientos contables eliminados: ${removedMovCont}.`,
    snapshotAntes: {
      tipo: deuda.tipo || '',
      empleado: deuda.nombre_empleado || '',
      motivo_original: deuda.motivo || '',
      monto_total: montoOrig,
      saldo_pendiente: saldoPend,
      desembolso_etiqueta: deuda.desembolso_etiqueta || ''
    }
  });
  multiUpdates[`auditoria_sistema/${audit.key}`] = audit.record;

  await update(ref(rtdb), multiUpdates);
  for (const tid of turnosToRecalcDeuda) {
    await recalculateTurnoTotals(tid);
  }
  return { reversedCash, reversedBank, removedMovCont };
};

/**
 * Elimina un movimiento de `movimientos_contables` revirtiendo también:
 * 1. Salida vinculada en `movimientos_caja` y `turnos_caja/{id_turno}/movimientos` + `total_salidas_efectivo`.
 * 2. Saldo bancario y registro en `movimientos_bancarios` si afectó una cuenta bancaria.
 * 3. Marca de desembolso en `deudas_empleados` si el asiento nació de un adelanto/préstamo RRHH.
 * 4. Registro en bitácora inmutable `auditoria_sistema`.
 */
export const reverseAndDeleteContableMov = async (rawMov = {}, movId, movCajaList = [], usuarioNombre = 'SuperAdmin', motivo = '') => {
  if (!movId) throw new Error('ID de movimiento contable inválido');

  // Proteger asientos originados en abonos CxC/CxP o nóminas para no dejar saldos desfasados
  const catLower = String(rawMov.categoria || '').toLowerCase();
  const isProtectedLink = Boolean(
    rawMov.id_referencia && (
      catLower.includes('cobro de crédito') ||
      catLower.includes('cobro cliente') ||
      catLower.includes('pago a proveedor') ||
      catLower.includes('nómina') ||
      catLower.includes('nomina')
    )
  );
  if (isProtectedLink) {
    throw new Error('Este asiento proviene de un abono CxC, pago CxP o nómina. Revierte la operación desde su módulo origen para mantener la integridad de saldos.');
  }

  const multiUpdates = {
    [`movimientos_contables/${movId}`]: null
  };

  const linkedMc = movCajaList.find((mc) =>
    mc && (
      (rawMov.id_movimiento_caja && mc.id === rawMov.id_movimiento_caja) ||
      (rawMov.id_referencia && mc.id === rawMov.id_referencia) ||
      (rawMov.id_referencia && mc.id_deuda_empleado === rawMov.id_referencia && (!rawMov.id_turno || mc.id_turno === rawMov.id_turno))
    )
  );

  const mcIdToRemove = linkedMc?.id || rawMov.id_movimiento_caja || null;
  const turnoIdToAdjust = linkedMc?.id_turno || rawMov.id_turno || null;

  if (mcIdToRemove) {
    multiUpdates[`movimientos_caja/${mcIdToRemove}`] = null;
    if (turnoIdToAdjust) {
      multiUpdates[`turnos_caja/${turnoIdToAdjust}/movimientos/${mcIdToRemove}`] = null;
    }
  }

  if (rawMov.id_cuenta_bancaria) {
    const montoRev = Number(rawMov.monto || 0);
    const delta = rawMov.tipo === 'Ingreso' ? -montoRev : montoRev;
    if (Math.abs(delta) > 0.001) {
      await runTransaction(ref(rtdb, `cuentas_bancarias/${rawMov.id_cuenta_bancaria}/saldo_actual`), (cur) => {
        return Number(((Number(cur) || 0) + delta).toFixed(2));
      });
    }

    if (rawMov.id_movimiento_bancario) {
      multiUpdates[`movimientos_bancarios/${rawMov.id_movimiento_bancario}`] = null;
    } else {
      const movBancSnap = await get(ref(rtdb, 'movimientos_bancarios'));
      if (movBancSnap.exists()) {
        const mbData = movBancSnap.val();
        for (const [mbId, mb] of Object.entries(mbData)) {
          if (
            mb &&
            mb.id_cuenta === rawMov.id_cuenta_bancaria &&
            mb.fecha === rawMov.fecha &&
            Math.abs(Number(mb.monto || 0) - montoRev) < 0.01
          ) {
            multiUpdates[`movimientos_bancarios/${mbId}`] = null;
          }
        }
      }
    }
  }

  if (rawMov.id_referencia) {
    const deudaRef = ref(rtdb, `deudas_empleados/${rawMov.id_referencia}`);
    const deudaSnap = await get(deudaRef);
    if (deudaSnap.exists()) {
      const deudaData = deudaSnap.val();
      if (deudaData?.desembolso_registrado) {
        multiUpdates[`deudas_empleados/${rawMov.id_referencia}/desembolso_registrado`] = false;
        multiUpdates[`deudas_empleados/${rawMov.id_referencia}/desembolso_origen`] = 'sin_desembolso';
        multiUpdates[`deudas_empleados/${rawMov.id_referencia}/desembolso_etiqueta`] = 'Salida contable anulada';
      }
    }
  }

  const audit = buildAuditRecord({
    modulo: 'Contabilidad',
    accion: 'ELIMINAR_ASIENTO_CONTABLE',
    entidadId: movId,
    referencia: rawMov.numero_comprobante || movId,
    sucursal: rawMov.sucursal || 'SUC-01',
    usuario: usuarioNombre,
    motivo: String(motivo || '').trim() || 'Anulación de asiento contable',
    monto: Number(rawMov.monto || 0),
    resumen: `${rawMov.tipo || 'Movimiento'} eliminado: ${rawMov.concepto || rawMov.descripcion || rawMov.categoria || ''}.`,
    snapshotAntes: {
      tipo: rawMov.tipo || '',
      categoria: rawMov.categoria || '',
      concepto: rawMov.concepto || rawMov.descripcion || '',
      metodo_pago: rawMov.metodo_pago || '',
      beneficiario: rawMov.beneficiario || '',
      usuario_original: rawMov.usuario || ''
    }
  });
  multiUpdates[`auditoria_sistema/${audit.key}`] = audit.record;

  await update(ref(rtdb), multiUpdates);
  if (turnoIdToAdjust) {
    await recalculateTurnoTotals(turnoIdToAdjust);
  }
};

/**
 * Elimina un movimiento huérfano de `movimientos_caja` (y del turno correspondiente)
 * recalculando los totales del turno y registrando auditoría.
 */
export const reverseAndDeleteCashMov = async (mc, usuarioNombre = 'SuperAdmin', motivo = '') => {
  if (!mc || !mc.id) throw new Error('Movimiento de caja inválido');

  const multiUpdates = {
    [`movimientos_caja/${mc.id}`]: null
  };

  if (mc.id_turno) {
    multiUpdates[`turnos_caja/${mc.id_turno}/movimientos/${mc.id}`] = null;
  }

  if (mc.id_deuda_empleado) {
    const deudaSnap = await get(ref(rtdb, `deudas_empleados/${mc.id_deuda_empleado}`));
    if (deudaSnap.exists() && deudaSnap.val()?.desembolso_registrado) {
      multiUpdates[`deudas_empleados/${mc.id_deuda_empleado}/desembolso_registrado`] = false;
      multiUpdates[`deudas_empleados/${mc.id_deuda_empleado}/desembolso_origen`] = 'sin_desembolso';
      multiUpdates[`deudas_empleados/${mc.id_deuda_empleado}/desembolso_etiqueta`] = 'Salida de caja anulada';
    }
  }

  const audit = buildAuditRecord({
    modulo: 'Caja POS',
    accion: 'ELIMINAR_SALIDA_CAJA',
    entidadId: mc.id,
    referencia: mc.numero_turno || mc.id,
    sucursal: mc.sucursal || 'SUC-01',
    usuario: usuarioNombre,
    motivo: String(motivo || '').trim() || 'Eliminación de salida de caja',
    monto: Number(mc.monto_cordobas ?? mc.monto ?? 0),
    resumen: `Salida de caja eliminada: ${mc.tipo || 'Salida'} - ${mc.motivo || ''}.`,
    snapshotAntes: {
      tipo: mc.tipo || '',
      motivo_original: mc.motivo || '',
      recibido_por: mc.recibido_por || '',
      cajero: mc.cajero || ''
    }
  });
  multiUpdates[`auditoria_sistema/${audit.key}`] = audit.record;

  await update(ref(rtdb), multiUpdates);
  if (mc.id_turno) {
    await recalculateTurnoTotals(mc.id_turno);
  }
};

/**
 * Registra en auditoría quién autorizó (o ejecutó como Admin/SuperAdmin) una operación sensible desde POS.
 */
export const logPosSupervisorAudit = async ({
  accion = 'OPERACION_POS',
  detalle = '',
  sucursal = 'SUC-01',
  cajero = 'Caja POS',
  autorizadoPor = null,
  referencia = '',
  monto = 0
} = {}) => {
  try {
    const auditKey = push(ref(rtdb, 'auditoria_pos_autorizaciones')).key;
    const sysAudit = buildAuditRecord({
      modulo: 'Caja POS',
      accion,
      referencia,
      sucursal,
      usuario: cajero,
      autorizadoPor,
      motivo: detalle,
      monto,
      resumen: detalle
    });
    await update(ref(rtdb), {
      [`auditoria_pos_autorizaciones/${auditKey}`]: {
        id: auditKey,
        fecha: new Date().toISOString(),
        accion,
        detalle,
        sucursal,
        cajero,
        autorizado_por_id: autorizadoPor?.id || null,
        autorizado_por_nombre: autorizadoPor?.nombre_completo || autorizadoPor?.usuario || 'N/A',
        autorizado_por_rol: autorizadoPor?.rol || 'N/A',
        referencia,
        monto: Number(monto || 0)
      },
      [`auditoria_sistema/${sysAudit.key}`]: sysAudit.record
    });
  } catch (err) {
    console.warn('No se pudo registrar auditoría POS:', err);
  }
};

/**
 * Procesa una devolución total o parcial de productos desde Caja POS:
 * - Si condicion === 'buen_estado': reingresa al stock vendible y registra Entrada por Devolución en Kardex.
 * - Si condicion === 'danado': NO reingresa al stock vendible y registra merma/garantía en Kardex.
 * - Maneja reembolso por 'caja_pos' (egreso en turno y contabilidad deduplicado), 'descontar_credito' (CxC / Deuda Empleado) o 'sin_salida'.
 */
export const processProductReturn = async ({
  venta,
  returnItems = [],
  condicion = 'buen_estado',
  motivo = '',
  metodoReembolso = 'sin_salida',
  activeTurno = null,
  cajeroNombre = 'Caja POS',
  autorizadoPor = null
}) => {
  if (!venta || !venta.id) throw new Error('Factura inválida para devolución');
  const validItems = (returnItems || []).filter((it) => Number(it.qtyToReturn) > 0);
  if (validItems.length === 0) throw new Error('Selecciona al menos un producto con cantidad mayor a 0 para devolver');
  if (metodoReembolso === 'caja_pos' && !activeTurno?.id) {
    throw new Error('No hay un turno de caja abierto para reembolsar en efectivo');
  }

  const nowIso = new Date().toISOString();
  const branchId = venta.sucursal || activeTurno?.sucursal || 'SUC-01';
  const numFactura = venta.numero_factura || venta.id;
  const authName = autorizadoPor?.nombre_completo || autorizadoPor?.usuario || cajeroNombre;
  const reingresaStock = condicion === 'buen_estado';
  const devKey = push(ref(rtdb, 'devoluciones')).key;
  const multiUpdates = {};

  let montoDevolucion = 0;
  const processedItems = [];
  const updatedVentaItems = Array.isArray(venta.items) ? venta.items.map((it) => ({ ...it })) : [];

  for (const rItem of validItems) {
    const qty = Math.round(Number(rItem.qtyToReturn) * 1000) / 1000;
    const itemIdx = typeof rItem.index === 'number' ? rItem.index : -1;
    const origItem = itemIdx >= 0 ? updatedVentaItems[itemIdx] : null;
    if (!origItem) continue;

    const origQty = Number(origItem.cantidad ?? origItem.qty ?? 0);
    const alreadyReturned = Number(origItem.cantidad_devuelta || 0);
    const availableToReturn = Math.max(0, Math.round((origQty - alreadyReturned) * 1000) / 1000);
    if (qty > availableToReturn + 0.0001) {
      throw new Error(`La cantidad a devolver de "${origItem.name || origItem.nombre}" excede lo disponible (${availableToReturn}).`);
    }

    const lineSubtotal =
      origItem.subtotal !== undefined && origItem.subtotal !== null
        ? Number(origItem.subtotal)
        : Math.max(0, origQty * Number(origItem.precio_unitario ?? origItem.price ?? 0) - Number(origItem.descuento || 0));
    const unitNet = origQty > 0 ? lineSubtotal / origQty : Number(origItem.precio_unitario ?? origItem.price ?? 0);
    const itemRefund = Math.round(unitNet * qty * 100) / 100;
    montoDevolucion = Math.round((montoDevolucion + itemRefund) * 100) / 100;

    origItem.cantidad_devuelta = Math.round((alreadyReturned + qty) * 1000) / 1000;

    const prodId = origItem.id_producto || origItem.id;
    const prodName = origItem.name || origItem.nombre || 'Producto';

    if (origItem.type !== 'servicio' && prodId) {
      const stockRef = ref(rtdb, `inventario/${branchId}/${prodId}/stock_actual`);
      let stockAnterior = 0;
      let stockNuevo = 0;

      if (reingresaStock) {
        const txRes = await runTransaction(stockRef, (cur) => {
          return Math.round(((Number(cur) || 0) + qty) * 1000) / 1000;
        });
        stockNuevo = Math.round((Number(txRes.snapshot.val()) || 0) * 1000) / 1000;
        stockAnterior = Math.round((stockNuevo - qty) * 1000) / 1000;
      } else {
        const snapStock = await get(stockRef);
        const curVal = Math.round((Number(snapStock.val()) || 0) * 1000) / 1000;
        stockAnterior = curVal;
        stockNuevo = curVal;
      }

      const kardexKey = push(ref(rtdb, 'kardex')).key;
      multiUpdates[`kardex/${kardexKey}`] = {
        fecha: nowIso,
        id_sucursal: branchId,
        id_producto: prodId,
        nombre_producto: prodName,
        tipo_movimiento: reingresaStock
          ? 'Entrada por Devolución (Buen Estado)'
          : 'Devolución por Daño / Garantía (Sin Reingreso)',
        cantidad: qty,
        id_referencia: `DEV-${numFactura}`,
        stock_anterior: stockAnterior,
        stock_nuevo: stockNuevo,
        motivo: motivo || (reingresaStock ? 'Producto no le sirvió al cliente' : 'Producto dañado / garantía'),
        usuario: `${cajeroNombre} (Aut: ${authName})`
      };
    }

    processedItems.push({
      id_producto: prodId || null,
      nombre: prodName,
      tipo: origItem.type || 'producto',
      cantidad_devuelta: qty,
      monto_reembolso: itemRefund
    });
  }

  const prevDevs = Array.isArray(venta.devoluciones_registradas) ? venta.devoluciones_registradas : [];
  const devSummary = {
    id: devKey,
    fecha: nowIso,
    condicion,
    reingreso_stock: reingresaStock,
    motivo: motivo.trim(),
    metodo_reembolso: metodoReembolso,
    monto_devolucion: montoDevolucion,
    items: processedItems,
    cajero: cajeroNombre,
    autorizado_por: authName
  };

  const totalDevueltoPrev = Number(venta.total_devuelto || 0);
  multiUpdates[`ventas/${venta.id}/items`] = updatedVentaItems;
  multiUpdates[`ventas/${venta.id}/total_devuelto`] = Math.round((totalDevueltoPrev + montoDevolucion) * 100) / 100;
  multiUpdates[`ventas/${venta.id}/devoluciones_registradas`] = [...prevDevs, devSummary];

  multiUpdates[`devoluciones/${devKey}`] = {
    ...devSummary,
    id_venta: venta.id,
    numero_factura: numFactura,
    sucursal: branchId,
    nombre_cliente: venta.nombre_empleado_deudor || venta.nombre_cliente || 'CLIENTE DE MOSTRADOR'
  };

  // Reembolso en efectivo desde turno activo POS
  if (metodoReembolso === 'caja_pos' && activeTurno?.id && montoDevolucion > 0) {
    const movKey = push(ref(rtdb, `turnos_caja/${activeTurno.id}/movimientos`)).key;
    const contKey = push(ref(rtdb, 'movimientos_contables')).key;
    const motivoMov = `Devolución ${numFactura} (${reingresaStock ? 'Buen estado' : 'Daño'}): ${motivo.trim()}`;

    const movData = {
      id: movKey,
      id_turno: activeTurno.id,
      numero_turno: activeTurno.numero_turno || 'N/A',
      sucursal: activeTurno.sucursal || branchId,
      fecha: nowIso,
      sentido: 'egreso',
      tipo: 'Devolución Cliente',
      moneda: 'NIO',
      monto: montoDevolucion,
      tipo_cambio: 1,
      monto_cordobas: montoDevolucion,
      autorizado_por: authName,
      recibido_por: venta.nombre_cliente || 'Cliente',
      cajero: cajeroNombre,
      motivo: motivoMov,
      id_devolucion: devKey
    };

    multiUpdates[`turnos_caja/${activeTurno.id}/movimientos/${movKey}`] = movData;
    multiUpdates[`movimientos_caja/${movKey}`] = movData;
    multiUpdates[`movimientos_contables/${contKey}`] = {
      fecha: nowIso,
      sucursal: activeTurno.sucursal || branchId,
      tipo: 'Egreso',
      categoria: 'Devoluciones de Clientes',
      concepto: `${motivoMov} - ${venta.nombre_cliente || 'Cliente'}`,
      descripcion: `${motivoMov} - ${venta.nombre_cliente || 'Cliente'}`,
      monto: montoDevolucion,
      metodo_pago: 'Efectivo',
      numero_comprobante: `DEV-${numFactura}`,
      beneficiario: venta.nombre_cliente || 'Cliente',
      id_referencia: devKey,
      id_movimiento_caja: movKey,
      id_turno: activeTurno.id,
      id_caja: activeTurno.id_caja || null,
      cajero: cajeroNombre,
      autorizado_por: authName,
      usuario: cajeroNombre
    };
  }

  // Descontar de deuda existente (Crédito Empleado o CxC) con transacción atómica + historial + custodia
  if (metodoReembolso === 'descontar_credito' && montoDevolucion > 0) {
    const normMP = normalizePaymentMethod(venta.metodo_pago);
    if (normMP === 'Crédito Empleado') {
      const deudasSnap = await get(ref(rtdb, 'deudas_empleados'));
      if (deudasSnap.exists()) {
        const dVal = deudasSnap.val();
        const foundKey = Object.keys(dVal).find(
          (k) => dVal[k]?.id_factura === venta.id || (numFactura && dVal[k]?.numero_factura === numFactura)
        );
        if (foundKey) {
          let applied = 0;
          let excedente = 0;
          await runTransaction(ref(rtdb, `deudas_empleados/${foundKey}`), (cur) => {
            if (!cur) return cur;
            const prev = Number(cur.saldo_pendiente || 0);
            applied = Math.min(prev, montoDevolucion);
            excedente = Math.max(0, Math.round((montoDevolucion - prev) * 100) / 100);
            const newSaldo = Math.max(0, Math.round((prev - applied) * 100) / 100);
            const hist = Array.isArray(cur.historial_abonos) ? cur.historial_abonos : (cur.historial_abonos ? Object.values(cur.historial_abonos) : []);
            hist.push({
              tipo: 'Devolución',
              fecha: nowIso,
              monto: applied,
              excedente_no_aplicado: excedente,
              motivo: `Devolución sobre ${numFactura}: ${motivo}`,
              usuario: cajeroNombre
            });
            return { ...cur, saldo_pendiente: newSaldo, estado: newSaldo <= 0.009 ? 'Pagado' : (cur.estado || 'Activo'), historial_abonos: hist };
          });
          devSummary.excedente_credito = excedente;
          multiUpdates[`devoluciones/${devKey}/excedente_credito`] = excedente;
        }
      }
    } else if (normMP === 'Crédito') {
      const cxcSnap = await get(ref(rtdb, 'cxc'));
      if (cxcSnap.exists()) {
        const cVal = cxcSnap.val();
        const foundKey = Object.keys(cVal).find(
          (k) => cVal[k]?.id_factura === venta.id || (numFactura && cVal[k]?.numero_factura === numFactura)
        );
        if (foundKey) {
          let applied = 0;
          let excedente = 0;
          await runTransaction(ref(rtdb, `cxc/${foundKey}`), (cur) => {
            if (!cur) return cur;
            const prev = Number(cur.saldo_pendiente || 0);
            applied = Math.min(prev, montoDevolucion);
            excedente = Math.max(0, Math.round((montoDevolucion - prev) * 100) / 100);
            const newSaldo = Math.max(0, Math.round((prev - applied) * 100) / 100);
            const hist = Array.isArray(cur.historial_abonos) ? cur.historial_abonos : (cur.historial_abonos ? Object.values(cur.historial_abonos) : []);
            hist.push({
              tipo: 'Devolución',
              fecha: nowIso,
              monto: applied,
              excedente_no_aplicado: excedente,
              motivo: `Devolución sobre ${numFactura}: ${motivo}`,
              usuario: cajeroNombre
            });
            return { ...cur, saldo_pendiente: newSaldo, estado: newSaldo <= 0.009 ? 'Pagado' : (cur.estado || 'Pendiente'), historial_abonos: hist };
          });
          devSummary.excedente_credito = excedente;
          multiUpdates[`devoluciones/${devKey}/excedente_credito`] = excedente;
        }
      }
    }
  }

  // Reducir pendientes_entrega (custodia) si la factura tenía artículos aún sin retirar
  const entSnapDev = await get(ref(rtdb, 'pendientes_entrega'));
  if (entSnapDev.exists()) {
    for (const [eId, ent] of Object.entries(entSnapDev.val())) {
      if (!ent || ent.estado === 'Entregado' || ent.estado === 'Cancelado') continue;
      if (ent.id_venta_origen !== venta.id && !(numFactura && ent.numero_factura === numFactura)) continue;
      const itemsEnt = Array.isArray(ent.items) ? ent.items.map((it) => ({ ...it })) : [];
      let changed = false;
      let restTotal = 0;
      for (const it of itemsEnt) {
        const devIt = processedItems.find((p) => p.id_producto === it.id_producto);
        if (devIt && Number(it.cantidad_pendiente || 0) > 0) {
          const dec = Math.min(Number(it.cantidad_pendiente || 0), Number(devIt.cantidad_devuelta || 0));
          if (dec > 0) {
            it.cantidad_pendiente = Math.max(0, Math.round((Number(it.cantidad_pendiente) - dec) * 1000) / 1000);
            it.cantidad_total = Math.max(0, Math.round((Number(it.cantidad_total || 0) - dec) * 1000) / 1000);
            changed = true;
          }
        }
        restTotal += Number(it.cantidad_pendiente || 0);
      }
      if (changed) {
        multiUpdates[`pendientes_entrega/${eId}/items`] = itemsEnt;
        multiUpdates[`pendientes_entrega/${eId}/estado`] = restTotal <= 0 ? 'Entregado' : ent.estado;
      }
    }
  }

  await update(ref(rtdb), multiUpdates);
  if (metodoReembolso === 'caja_pos' && activeTurno?.id && montoDevolucion > 0) {
    await recalculateTurnoTotals(activeTurno.id);
  }

  await logPosSupervisorAudit({
    accion: 'DEVOLUCION_PRODUCTO',
    detalle: `${processedItems.map((i) => `${i.cantidad_devuelta}x ${i.nombre}`).join(', ')} | ${reingresaStock ? 'Reingresó a stock' : 'Daño sin reingreso'} | ${motivo}`,
    sucursal: branchId,
    cajero: cajeroNombre,
    autorizadoPor,
    referencia: numFactura,
    monto: montoDevolucion
  });

  return devSummary;
};

const normPrefixForMigration = (raw) => {
  const clean = (raw ?? '').toString().trim();
  if (!clean) return '';
  if (/[-_/#]$/.test(clean)) return clean;
  return `${clean}-`;
};

const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Construye un plan de migración en memoria (SOLO LECTURA) para normalizar folios de facturas
 * (`F-FAC-0103` → `F-0103`, `M-FAC-0012` → `M-0012`, etc.) según el `prefijo_factura`
 * configurado en cada sucursal, manteniendo intactas TODAS las referencias cruzadas.
 */
export const buildInvoiceFolioMigrationPlan = async () => {
  const [
    sucSnap,
    consVentasSnap,
    ventasSnap,
    cxcSnap,
    deudasSnap,
    kardexSnap,
    otSnap,
    entregasSnap,
    movContSnap,
    movBancSnap,
    devSnap,
    auditSnap
  ] = await Promise.all([
    get(ref(rtdb, 'configuracion/sucursales')),
    get(ref(rtdb, 'configuracion/consecutivos/ventas')),
    get(ref(rtdb, 'ventas')),
    get(ref(rtdb, 'cxc')),
    get(ref(rtdb, 'deudas_empleados')),
    get(ref(rtdb, 'kardex')),
    get(ref(rtdb, 'ordenes_trabajo')),
    get(ref(rtdb, 'pendientes_entrega')),
    get(ref(rtdb, 'movimientos_contables')),
    get(ref(rtdb, 'movimientos_bancarios')),
    get(ref(rtdb, 'devoluciones')),
    get(ref(rtdb, 'auditoria_pos_autorizaciones'))
  ]);

  const sucursales = sucSnap.exists() ? sucSnap.val() : {};
  const digitos = Math.max(1, Number(consVentasSnap.val()?.digitos_relleno) || 4);
  const ventas = ventasSnap.exists() ? ventasSnap.val() : {};

  // Folios existentes actualmente por ID de venta
  const existingFolioToSaleIds = new Map();
  for (const [saleId, v] of Object.entries(ventas)) {
    if (!v?.numero_factura) continue;
    const f = String(v.numero_factura).trim();
    if (!existingFolioToSaleIds.has(f)) existingFolioToSaleIds.set(f, []);
    existingFolioToSaleIds.get(f).push(saleId);
  }

  const candidateMappings = [];
  const conflicts = [];
  const targetFolioCount = new Map();

  for (const [saleId, v] of Object.entries(ventas)) {
    if (!v || !v.numero_factura) continue;
    const oldFolio = String(v.numero_factura).trim();
    const branchId = v.sucursal || 'SUC-01';
    const branchObj = sucursales[branchId];
    const branchPrefix = normPrefixForMigration(
      branchObj?.prefijo_factura || branchObj?.codigo_visible || branchId
    );
    const digitsMatch = oldFolio.match(/(\d+)$/);
    if (!branchPrefix || !digitsMatch) continue;

    const numericPart = digitsMatch[1].padStart(digitos, '0');
    const newFolio = `${branchPrefix}${numericPart}`;
    if (newFolio === oldFolio) continue;

    targetFolioCount.set(newFolio, (targetFolioCount.get(newFolio) || 0) + 1);
    candidateMappings.push({
      saleId,
      sucursal: branchId,
      oldFolio,
      newFolio,
      cliente: v.nombre_empleado_deudor || v.nombre_cliente || 'Mostrador',
      fecha: v.fecha || ''
    });
  }

  const mappings = [];
  const oldToNewMap = new Map();
  const saleIdToNewFolio = new Map();

  for (const m of candidateMappings) {
    const existingWithTarget = existingFolioToSaleIds.get(m.newFolio) || [];
    const collidesWithExisting = existingWithTarget.some((id) => id !== m.saleId);
    const collidesWithBatch = (targetFolioCount.get(m.newFolio) || 0) > 1;

    if (collidesWithExisting || collidesWithBatch) {
      conflicts.push({
        ...m,
        razon: collidesWithExisting
          ? `El folio destino "${m.newFolio}" ya existe en otra factura.`
          : `Dos o más facturas resultarían con el mismo folio "${m.newFolio}".`
      });
      continue;
    }

    mappings.push(m);
    oldToNewMap.set(m.oldFolio, m.newFolio);
    saleIdToNewFolio.set(m.saleId, m.newFolio);
  }

  const sortedOldFolios = Array.from(oldToNewMap.keys()).sort((a, b) => b.length - a.length);

  const replaceFoliosInText = (text) => {
    if (typeof text !== 'string' || !text || sortedOldFolios.length === 0) return text;
    let updated = text;
    for (const oldF of sortedOldFolios) {
      const newF = oldToNewMap.get(oldF);
      const re = new RegExp(`(?<![A-Za-z0-9])${escapeRegex(oldF)}(?![A-Za-z0-9])`, 'g');
      updated = updated.replace(re, newF);
    }
    return updated;
  };

  const replacePrefixedFolio = (val) => {
    if (typeof val !== 'string' || !val) return val;
    if (oldToNewMap.has(val)) return oldToNewMap.get(val);
    if (val.startsWith('DEV-') && oldToNewMap.has(val.slice(4))) {
      return `DEV-${oldToNewMap.get(val.slice(4))}`;
    }
    if (val.startsWith('ENT-') && oldToNewMap.has(val.slice(4))) {
      return `ENT-${oldToNewMap.get(val.slice(4))}`;
    }
    return val;
  };

  const multiUpdates = {};
  const countsByCollection = {
    ventas: 0,
    cxc: 0,
    deudas_empleados: 0,
    kardex: 0,
    ordenes_trabajo: 0,
    pendientes_entrega: 0,
    movimientos_contables: 0,
    movimientos_bancarios: 0,
    devoluciones: 0,
    auditoria_pos_autorizaciones: 0
  };

  // 1. ventas
  for (const m of mappings) {
    const v = ventas[m.saleId];
    multiUpdates[`ventas/${m.saleId}/numero_factura`] = m.newFolio;
    multiUpdates[`ventas/${m.saleId}/folio_anterior`] = v.folio_anterior || m.oldFolio;
    if (v.codigo_entrega) {
      const nextEnt = replacePrefixedFolio(v.codigo_entrega);
      if (nextEnt !== v.codigo_entrega) {
        multiUpdates[`ventas/${m.saleId}/codigo_entrega`] = nextEnt;
      }
    }
    countsByCollection.ventas += 1;
  }

  // 2. cxc
  if (cxcSnap.exists()) {
    for (const [id, row] of Object.entries(cxcSnap.val())) {
      if (!row || typeof row !== 'object') continue;
      let changed = false;
      const targetNew = saleIdToNewFolio.get(row.id_factura) || oldToNewMap.get(row.numero_factura);
      if (targetNew && row.numero_factura !== targetNew) {
        multiUpdates[`cxc/${id}/numero_factura`] = targetNew;
        changed = true;
      }
      if (row.concepto) {
        const nextConcepto = replaceFoliosInText(row.concepto);
        if (nextConcepto !== row.concepto) {
          multiUpdates[`cxc/${id}/concepto`] = nextConcepto;
          changed = true;
        }
      }
      if (changed) countsByCollection.cxc += 1;
    }
  }

  // 3. deudas_empleados
  if (deudasSnap.exists()) {
    for (const [id, row] of Object.entries(deudasSnap.val())) {
      if (!row || typeof row !== 'object') continue;
      let changed = false;
      const targetNew = saleIdToNewFolio.get(row.id_factura) || oldToNewMap.get(row.numero_factura);
      if (targetNew && row.numero_factura !== targetNew) {
        multiUpdates[`deudas_empleados/${id}/numero_factura`] = targetNew;
        changed = true;
      }
      for (const field of ['motivo', 'desembolso_etiqueta']) {
        if (row[field]) {
          const next = replaceFoliosInText(row[field]);
          if (next !== row[field]) {
            multiUpdates[`deudas_empleados/${id}/${field}`] = next;
            changed = true;
          }
        }
      }
      if (changed) countsByCollection.deudas_empleados += 1;
    }
  }

  // 4. kardex (soporta estructura plana y anidada)
  const walkKardex = (node, path) => {
    if (!node || typeof node !== 'object') return;
    const isLeaf = 'fecha' in node || 'tipo_movimiento' in node || 'id_referencia' in node;
    if (isLeaf) {
      let changed = false;
      if (node.id_referencia) {
        const nextRef = replacePrefixedFolio(node.id_referencia);
        if (nextRef !== node.id_referencia) {
          multiUpdates[`${path}/id_referencia`] = nextRef;
          changed = true;
        }
      }
      if (node.motivo) {
        const nextMot = replaceFoliosInText(node.motivo);
        if (nextMot !== node.motivo) {
          multiUpdates[`${path}/motivo`] = nextMot;
          changed = true;
        }
      }
      if (changed) countsByCollection.kardex += 1;
      return;
    }
    for (const [k, child] of Object.entries(node)) {
      if (child && typeof child === 'object') {
        walkKardex(child, `${path}/${k}`);
      }
    }
  };
  if (kardexSnap.exists()) walkKardex(kardexSnap.val(), 'kardex');

  // 5. ordenes_trabajo
  if (otSnap.exists()) {
    for (const [id, row] of Object.entries(otSnap.val())) {
      if (!row || typeof row !== 'object') continue;
      const targetNew = saleIdToNewFolio.get(row.id_factura) || oldToNewMap.get(row.numero_factura);
      if (targetNew && row.numero_factura !== targetNew) {
        multiUpdates[`ordenes_trabajo/${id}/numero_factura`] = targetNew;
        countsByCollection.ordenes_trabajo += 1;
      }
    }
  }

  // 6. pendientes_entrega
  if (entregasSnap.exists()) {
    for (const [id, row] of Object.entries(entregasSnap.val())) {
      if (!row || typeof row !== 'object') continue;
      let changed = false;
      const targetNew = saleIdToNewFolio.get(row.id_venta) || oldToNewMap.get(row.numero_factura) || oldToNewMap.get(row.id_venta_origen);
      if (targetNew && row.numero_factura !== targetNew) {
        multiUpdates[`pendientes_entrega/${id}/numero_factura`] = targetNew;
        changed = true;
      }
      if (targetNew && row.id_venta_origen !== targetNew) {
        multiUpdates[`pendientes_entrega/${id}/id_venta_origen`] = targetNew;
        changed = true;
      }
      if (row.codigo_visible) {
        const nextCod = replacePrefixedFolio(row.codigo_visible);
        if (nextCod !== row.codigo_visible) {
          multiUpdates[`pendientes_entrega/${id}/codigo_visible`] = nextCod;
          changed = true;
        }
      }
      if (Array.isArray(row.historial_despachos)) {
        const nextHist = row.historial_despachos.map((d) => {
          if (!d || typeof d !== 'object') return d;
          const nd = { ...d };
          if (nd.id_despacho) nd.id_despacho = replaceFoliosInText(nd.id_despacho);
          if (nd.observaciones) nd.observaciones = replaceFoliosInText(nd.observaciones);
          return nd;
        });
        if (JSON.stringify(nextHist) !== JSON.stringify(row.historial_despachos)) {
          multiUpdates[`pendientes_entrega/${id}/historial_despachos`] = nextHist;
          changed = true;
        }
      }
      if (changed) countsByCollection.pendientes_entrega += 1;
    }
  }

  // 7. movimientos_contables
  if (movContSnap.exists()) {
    for (const [id, row] of Object.entries(movContSnap.val())) {
      if (!row || typeof row !== 'object') continue;
      let changed = false;
      if (row.numero_comprobante) {
        const nextComp = replacePrefixedFolio(row.numero_comprobante);
        if (nextComp !== row.numero_comprobante) {
          multiUpdates[`movimientos_contables/${id}/numero_comprobante`] = nextComp;
          changed = true;
        }
      }
      for (const field of ['concepto', 'descripcion']) {
        if (row[field]) {
          const next = replaceFoliosInText(row[field]);
          if (next !== row[field]) {
            multiUpdates[`movimientos_contables/${id}/${field}`] = next;
            changed = true;
          }
        }
      }
      if (changed) countsByCollection.movimientos_contables += 1;
    }
  }

  // 8. movimientos_bancarios
  if (movBancSnap.exists()) {
    for (const [id, row] of Object.entries(movBancSnap.val())) {
      if (!row || typeof row !== 'object') continue;
      let changed = false;
      for (const field of ['referencia_bancaria', 'comprobante_relacionado']) {
        if (row[field]) {
          const next = replacePrefixedFolio(row[field]);
          if (next !== row[field]) {
            multiUpdates[`movimientos_bancarios/${id}/${field}`] = next;
            changed = true;
          }
        }
      }
      for (const field of ['concepto', 'notas']) {
        if (row[field]) {
          const next = replaceFoliosInText(row[field]);
          if (next !== row[field]) {
            multiUpdates[`movimientos_bancarios/${id}/${field}`] = next;
            changed = true;
          }
        }
      }
      if (changed) countsByCollection.movimientos_bancarios += 1;
    }
  }

  // 9. devoluciones
  if (devSnap.exists()) {
    for (const [id, row] of Object.entries(devSnap.val())) {
      if (!row || typeof row !== 'object') continue;
      const targetNew = saleIdToNewFolio.get(row.id_venta) || oldToNewMap.get(row.numero_factura);
      if (targetNew && row.numero_factura !== targetNew) {
        multiUpdates[`devoluciones/${id}/numero_factura`] = targetNew;
        countsByCollection.devoluciones += 1;
      }
    }
  }

  // 10. auditoria_pos_autorizaciones
  if (auditSnap.exists()) {
    for (const [id, row] of Object.entries(auditSnap.val())) {
      if (!row || typeof row !== 'object') continue;
      let changed = false;
      if (row.referencia) {
        const nextRef = replacePrefixedFolio(row.referencia);
        if (nextRef !== row.referencia) {
          multiUpdates[`auditoria_pos_autorizaciones/${id}/referencia`] = nextRef;
          changed = true;
        }
      }
      if (row.detalle) {
        const nextDet = replaceFoliosInText(row.detalle);
        if (nextDet !== row.detalle) {
          multiUpdates[`auditoria_pos_autorizaciones/${id}/detalle`] = nextDet;
          changed = true;
        }
      }
      if (changed) countsByCollection.auditoria_pos_autorizaciones += 1;
    }
  }

  const totalUpdates = Object.values(countsByCollection).reduce((sum, n) => sum + n, 0);

  return {
    mappings: mappings.sort((a, b) => a.oldFolio.localeCompare(b.oldFolio)),
    conflicts,
    countsByCollection,
    multiUpdates,
    totalUpdates
  };
};

/**
 * Ejecuta el plan de migración de folios de forma ATÓMICA (un solo `update` raíz)
 * y guarda un acta en `auditoria_migraciones_folios`.
 */
export const executeInvoiceFolioMigration = async (plan, usuarioNombre = 'SuperAdmin') => {
  if (!plan || !plan.mappings || plan.mappings.length === 0) {
    return { applied: 0 };
  }
  const auditKey = push(ref(rtdb, 'auditoria_migraciones_folios')).key;
  const sysAudit = buildAuditRecord({
    modulo: 'Configuración',
    accion: 'MIGRAR_FOLIOS',
    entidadId: auditKey,
    referencia: `${plan.mappings.length} facturas`,
    sucursal: 'GLOBAL',
    usuario: usuarioNombre,
    motivo: 'Renombrado atómico de folios históricos',
    resumen: `${plan.mappings.length} factura(s) renombradas (${plan.totalUpdates} registros actualizados).`,
    snapshotAntes: {
      total_facturas: plan.mappings.length,
      total_registros_actualizados: plan.totalUpdates,
      resumen_colecciones: plan.countsByCollection
    }
  });
  const finalUpdates = {
    ...plan.multiUpdates,
    [`auditoria_migraciones_folios/${auditKey}`]: {
      id: auditKey,
      fecha: new Date().toISOString(),
      usuario: usuarioNombre,
      total_facturas: plan.mappings.length,
      total_registros_actualizados: plan.totalUpdates,
      resumen_colecciones: plan.countsByCollection,
      conflictos_omitidos: plan.conflicts.length,
      equivalencias: plan.mappings.map((m) => ({
        saleId: m.saleId,
        sucursal: m.sucursal,
        anterior: m.oldFolio,
        nuevo: m.newFolio
      }))
    },
    [`auditoria_sistema/${sysAudit.key}`]: sysAudit.record
  };
  await update(ref(rtdb), finalUpdates);
  return { applied: plan.mappings.length, totalUpdates: plan.totalUpdates };
};

const normNameForMerge = (v) =>
  String(v || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');

/**
 * Reasigna las referencias de una factura (CxC, Orden de Trabajo, Entrega pendiente) a otro cliente
 * cuando el SuperAdmin corrige el cliente de una venta.
 */
export const reassignSaleClientReferences = async ({ venta, newClienteId, newClienteNombre }) => {
  if (!venta || !venta.id) return;
  const numFactura = venta.numero_factura;
  const updates = {};

  const [cxcSnap, otSnap, entSnap] = await Promise.all([
    get(ref(rtdb, 'cxc')),
    get(ref(rtdb, 'ordenes_trabajo')),
    get(ref(rtdb, 'pendientes_entrega'))
  ]);

  if (cxcSnap.exists()) {
    for (const [id, row] of Object.entries(cxcSnap.val())) {
      if (row && (row.id_factura === venta.id || (numFactura && row.numero_factura === numFactura))) {
        updates[`cxc/${id}/id_cliente`] = newClienteId;
        updates[`cxc/${id}/nombre_cliente`] = newClienteNombre;
      }
    }
  }
  if (otSnap.exists()) {
    for (const [id, row] of Object.entries(otSnap.val())) {
      if (row && (row.id_factura === venta.id || (numFactura && row.numero_factura === numFactura))) {
        updates[`ordenes_trabajo/${id}/id_cliente`] = newClienteId;
        updates[`ordenes_trabajo/${id}/nombre_cliente`] = newClienteNombre;
      }
    }
  }
  if (entSnap.exists()) {
    for (const [id, row] of Object.entries(entSnap.val())) {
      if (row && (row.id_venta === venta.id || (numFactura && row.numero_factura === numFactura))) {
        updates[`pendientes_entrega/${id}/id_cliente`] = newClienteId;
        updates[`pendientes_entrega/${id}/cliente_nombre`] = newClienteNombre;
      }
    }
  }

  if (Object.keys(updates).length > 0) {
    await update(ref(rtdb), updates);
  }
};

/**
 * Construye (solo lectura) el plan para unificar un cliente duplicado (`sourceId`) en otro destino:
 * - target.type === 'cliente': mueve TODAS las referencias al cliente destino y elimina el duplicado.
 * - target.type === 'empleado': el registro duplicado pasa a ser el cliente oficial del empleado
 *   (se renombra con el nombre del empleado y se vincula por `id_empleado`), sin perder movimientos.
 */
export const buildClienteMergePlan = async ({ sourceId, target }) => {
  if (!sourceId || !target) throw new Error('Datos de unificación incompletos');

  const [cliSnap, ventasSnap, cxcSnap, entSnap, otSnap, movSnap, devSnap] = await Promise.all([
    get(ref(rtdb, 'clientes')),
    get(ref(rtdb, 'ventas')),
    get(ref(rtdb, 'cxc')),
    get(ref(rtdb, 'pendientes_entrega')),
    get(ref(rtdb, 'ordenes_trabajo')),
    get(ref(rtdb, 'movimientos_contables')),
    get(ref(rtdb, 'devoluciones'))
  ]);

  const clientes = cliSnap.exists() ? cliSnap.val() : {};
  const source = clientes[sourceId];
  if (!source) throw new Error('El cliente a unificar ya no existe');

  const sourceName = source.nombre || '';
  const sourceNorm = normNameForMerge(sourceName);
  const isClienteTarget = target.type === 'cliente';

  let targetId = sourceId;
  let targetName = '';
  const updates = {};
  const counts = { ventas: 0, cxc: 0, pendientes_entrega: 0, ordenes_trabajo: 0, movimientos_contables: 0, devoluciones: 0 };

  if (isClienteTarget) {
    const tgt = clientes[target.id];
    if (!tgt) throw new Error('El cliente destino ya no existe');
    if (target.id === sourceId) throw new Error('El origen y el destino no pueden ser el mismo cliente');
    targetId = target.id;
    targetName = tgt.nombre || '';

    // Completar datos faltantes en el destino
    ['cedula', 'telefono1', 'telefono2', 'direccion'].forEach((f) => {
      if (!tgt[f] && source[f]) updates[`clientes/${targetId}/${f}`] = source[f];
    });
    if (!tgt.id_empleado && source.id_empleado) updates[`clientes/${targetId}/id_empleado`] = source.id_empleado;
    const tgtSinCredito = !tgt.credito_habilitado || !(Number(tgt.limite_credito) > 0);
    if (tgtSinCredito && source.credito_habilitado && Number(source.limite_credito) > 0) {
      updates[`clientes/${targetId}/credito_habilitado`] = true;
      updates[`clientes/${targetId}/limite_credito`] = Number(source.limite_credito);
    }
    if (!(Number(tgt.descuento_fijo) > 0) && Number(source.descuento_fijo) > 0) {
      updates[`clientes/${targetId}/descuento_fijo`] = Number(source.descuento_fijo);
      if (source.descuento_metodos) updates[`clientes/${targetId}/descuento_metodos`] = source.descuento_metodos;
    }
    updates[`clientes/${sourceId}`] = null;
  } else {
    const emp = target.empleado;
    if (!emp || !emp.id) throw new Error('Empleado destino inválido');
    targetId = `EMP_${emp.id}`;
    targetName = emp.nombre_completo || sourceName;
    // Asegurar que el nodo clientes/EMP_{id} exista para evitar id_cliente huérfanos
    if (!clientes[targetId]) {
      updates[`clientes/${targetId}`] = {
        nombre: targetName,
        id_empleado: emp.id,
        telefono1: emp.telefono || source.telefono1 || '',
        cedula: emp.cedula || source.cedula || '',
        credito_habilitado: true,
        limite_credito: Number(source.limite_credito || 0),
        descuento_fijo: Number(source.descuento_fijo || 0),
        tipo_cliente: 'Empleado',
        fecha_registro: new Date().toISOString()
      };
    }
    updates[`clientes/${sourceId}`] = null;
  }

  const refs = [
    ['ventas', ventasSnap, 'nombre_cliente', 'ventas'],
    ['cxc', cxcSnap, 'nombre_cliente', 'cxc'],
    ['pendientes_entrega', entSnap, 'cliente_nombre', 'pendientes_entrega'],
    ['ordenes_trabajo', otSnap, 'nombre_cliente', 'ordenes_trabajo']
  ];
  for (const [col, snap, nameField, key] of refs) {
    if (!snap.exists()) continue;
    for (const [id, row] of Object.entries(snap.val())) {
      if (!row || row.id_cliente !== sourceId) continue;
      updates[`${col}/${id}/id_cliente`] = targetId;
      const isEmpCredit = col === 'ventas' && row.metodo_pago === 'Crédito Empleado';
      if (!isEmpCredit) updates[`${col}/${id}/${nameField}`] = targetName;
      counts[key] += 1;
    }
  }

  if (movSnap.exists()) {
    for (const [id, row] of Object.entries(movSnap.val())) {
      if (row && row.beneficiario && normNameForMerge(row.beneficiario) === sourceNorm && sourceNorm) {
        updates[`movimientos_contables/${id}/beneficiario`] = targetName;
        counts.movimientos_contables += 1;
      }
    }
  }
  if (devSnap.exists()) {
    for (const [id, row] of Object.entries(devSnap.val())) {
      if (row && row.nombre_cliente && normNameForMerge(row.nombre_cliente) === sourceNorm && sourceNorm) {
        updates[`devoluciones/${id}/nombre_cliente`] = targetName;
        counts.devoluciones += 1;
      }
    }
  }

  const totalMovimientos = Object.values(counts).reduce((s, n) => s + n, 0);

  return {
    sourceId,
    sourceName,
    targetType: target.type,
    targetId,
    targetName,
    deletesSource: true,
    counts,
    totalMovimientos,
    updates
  };
};

export const executeClienteMerge = async (plan, usuarioNombre = 'SuperAdmin') => {
  if (!plan || !plan.updates) throw new Error('Plan de unificación inválido');
  const auditKey = push(ref(rtdb, 'auditoria_fusion_clientes')).key;
  const sysAudit = buildAuditRecord({
    modulo: 'Clientes',
    accion: 'UNIFICAR_CLIENTE',
    entidadId: auditKey,
    referencia: `${plan.sourceName} → ${plan.targetName}`,
    sucursal: 'GLOBAL',
    usuario: usuarioNombre,
    motivo: 'Unificación de cliente duplicado',
    resumen: `Movimientos de "${plan.sourceName}" transferidos a "${plan.targetName}".`,
    snapshotAntes: {
      origen_nombre: plan.sourceName,
      destino_nombre: plan.targetName,
      destino_tipo: plan.targetType,
      movimientos_actualizados: plan.counts
    }
  });
  await update(ref(rtdb), {
    ...plan.updates,
    [`auditoria_fusion_clientes/${auditKey}`]: {
      id: auditKey,
      fecha: new Date().toISOString(),
      usuario: usuarioNombre,
      origen_id: plan.sourceId,
      origen_nombre: plan.sourceName,
      destino_tipo: plan.targetType,
      destino_id: plan.targetId,
      destino_nombre: plan.targetName,
      origen_eliminado: plan.deletesSource,
      movimientos_actualizados: plan.counts
    },
    [`auditoria_sistema/${sysAudit.key}`]: sysAudit.record
  });
  return { totalMovimientos: plan.totalMovimientos };
};

const round2Payroll = (n) => Math.round((Number(n) || 0) * 100) / 100;

/**
 * Elimina una nómina de forma ATÓMICA:
 * - Si estaba aprobada (o era una planilla histórica sin campo `estado`), revierte los saldos descontados
 *   en `deudas_empleados` y elimina el asiento contable vinculado en `movimientos_contables`.
 * - Guarda un acta en `auditoria_eliminaciones_nominas`.
 */
export const reverseAndDeletePayroll = async (nomina, usuarioNombre = 'SuperAdmin', motivo = '') => {
  if (!nomina || !nomina.id) throw new Error('Nómina inválida');

  const cleanMotivo = String(motivo || '').trim() || 'Eliminación administrativa de planilla';
  const multiUpdates = {
    [`nominas/${nomina.id}`]: null
  };
  const wasApproved = !nomina.estado || nomina.estado === 'Aprobada';
  let restoredDebtsCount = 0;
  let removedMovsCount = 0;

  if (wasApproved) {
    const [deudasSnap, movsSnap] = await Promise.all([
      get(ref(rtdb, 'deudas_empleados')),
      get(ref(rtdb, 'movimientos_contables'))
    ]);

    if (deudasSnap.exists() && Array.isArray(nomina.detalles)) {
      const deudasData = deudasSnap.val();
      const debtRefundMap = {};
      for (const line of nomina.detalles) {
        if (!Array.isArray(line?.detalles_deducciones)) continue;
        for (const ded of line.detalles_deducciones) {
          if (ded?.id_deuda && Number(ded.monto_deducido) > 0) {
            debtRefundMap[ded.id_deuda] = round2Payroll((debtRefundMap[ded.id_deuda] || 0) + Number(ded.monto_deducido));
          }
        }
      }

      for (const [deudaId, refundMonto] of Object.entries(debtRefundMap)) {
        const d = deudasData[deudaId];
        if (!d) continue;
        const maxTotal = Number(d.monto_total || 0);
        const rawRestored = round2Payroll(Number(d.saldo_pendiente || 0) + refundMonto);
        const nuevoSaldo = maxTotal > 0 ? Math.min(maxTotal, rawRestored) : rawRestored;
        multiUpdates[`deudas_empleados/${deudaId}/saldo_pendiente`] = nuevoSaldo;
        if (nuevoSaldo > 0) {
          multiUpdates[`deudas_empleados/${deudaId}/estado`] = 'Activo';
        }
        const prevHist = Array.isArray(d.historial_abonos) ? d.historial_abonos : (d.historial_abonos ? Object.values(d.historial_abonos) : []);
        const filteredHist = prevHist.filter((h) => h?.id_nomina !== nomina.id);
        if (filteredHist.length !== prevHist.length) {
          multiUpdates[`deudas_empleados/${deudaId}/historial_abonos`] = filteredHist;
        }
        restoredDebtsCount += 1;
      }
    }

    // Liberar órdenes de trabajo marcadas con esta nómina para que sus comisiones puedan volver a liquidarse
    const otSnapNom = await get(ref(rtdb, 'ordenes_trabajo'));
    if (otSnapNom.exists()) {
      for (const [otId, ot] of Object.entries(otSnapNom.val())) {
        if (ot && ot.id_nomina === nomina.id) {
          multiUpdates[`ordenes_trabajo/${otId}/id_nomina`] = null;
          multiUpdates[`ordenes_trabajo/${otId}/fecha_pago_comision`] = null;
        }
      }
    }

    if (movsSnap.exists()) {
      const movsData = movsSnap.val();
      for (const [mcId, mc] of Object.entries(movsData)) {
        if (mc && mc.id_referencia === nomina.id) {
          multiUpdates[`movimientos_contables/${mcId}`] = null;
          removedMovsCount += 1;
        }
      }
    }
  }

  const auditKey = push(ref(rtdb, 'auditoria_eliminaciones_nominas')).key;
  multiUpdates[`auditoria_eliminaciones_nominas/${auditKey}`] = {
    id: auditKey,
    fecha: new Date().toISOString(),
    usuario: usuarioNombre,
    nomina_id: nomina.id,
    periodo: `${nomina.fecha_inicio || ''} al ${nomina.fecha_fin || ''}`,
    periodicidad: nomina.periodicidad || 'Quincenal',
    estado_previo: nomina.estado || 'Aprobada',
    total_pagado: round2Payroll(nomina.total_pagado || 0),
    colaboradores: Array.isArray(nomina.detalles) ? nomina.detalles.length : 0,
    deudas_revertidas: restoredDebtsCount,
    asientos_eliminados: removedMovsCount,
    motivo: cleanMotivo
  };

  const sysAudit = buildAuditRecord({
    modulo: 'RRHH / Nómina',
    accion: 'ELIMINAR_PLANILLA',
    entidadId: nomina.id,
    referencia: `${nomina.fecha_inicio || ''} al ${nomina.fecha_fin || ''}`,
    sucursal: nomina.sucursal || 'GLOBAL',
    usuario: usuarioNombre,
    motivo: cleanMotivo,
    monto: round2Payroll(nomina.total_pagado || 0),
    resumen: `Planilla (${nomina.periodicidad || 'Quincenal'}, ${nomina.estado || 'Aprobada'}) eliminada. Deudas revertidas: ${restoredDebtsCount}, asientos eliminados: ${removedMovsCount}.`,
    snapshotAntes: {
      periodo: `${nomina.fecha_inicio || ''} al ${nomina.fecha_fin || ''}`,
      periodicidad: nomina.periodicidad || 'Quincenal',
      estado_previo: nomina.estado || 'Aprobada',
      total_pagado: round2Payroll(nomina.total_pagado || 0),
      colaboradores: Array.isArray(nomina.detalles) ? nomina.detalles.length : 0
    }
  });
  multiUpdates[`auditoria_sistema/${sysAudit.key}`] = sysAudit.record;

  await update(ref(rtdb), multiUpdates);
  return { restoredDebtsCount, removedMovsCount };
};

/**
 * Guarda un borrador, aprueba una nómina o rectifica una nómina ya aprobada en una única operación atómica:
 * - mode === 'borrador': no toca `deudas_empleados` ni `movimientos_contables`.
 * - mode === 'aprobar' | 'rectificar_aprobada': revierte deducciones previas si ya estaba aprobada,
 *   aplica las nuevas deducciones exactas y crea/actualiza/elimina el asiento en `movimientos_contables`.
 */
export const saveOrRectifyPayroll = async ({
  nominaId = null,
  previousNomina = null,
  payload,
  mode = 'aprobar',
  usuarioNombre = 'Gerencia RRHH'
}) => {
  const finalNominaId = nominaId || push(ref(rtdb, 'nominas')).key;
  const nowIso = new Date().toISOString();
  const isDraftSave = mode === 'borrador';
  const wasPrevApproved = Boolean(previousNomina && (!previousNomina.estado || previousNomina.estado === 'Aprobada'));

  const detalles = Array.isArray(payload?.detalles) ? payload.detalles : [];
  const totalPagado = round2Payroll(detalles.reduce((sum, l) => sum + Number(l.neto || 0), 0));
  const totalInss = round2Payroll(detalles.reduce((sum, l) => sum + Number(l.inss_laboral || 0), 0));
  const totalIr = round2Payroll(detalles.reduce((sum, l) => sum + Number(l.ir || 0), 0));
  const totalBonos = round2Payroll(detalles.reduce((sum, l) => sum + Number(l.bonos_extra || 0), 0));
  const totalOtrosDesc = round2Payroll(detalles.reduce((sum, l) => sum + Number(l.otros_descuentos || 0), 0));

  const nominaDoc = {
    ...(previousNomina || {}),
    id: finalNominaId,
    fecha_generacion: previousNomina?.fecha_generacion || nowIso,
    fecha_inicio: payload.fecha_inicio,
    fecha_fin: payload.fecha_fin,
    periodicidad: payload.periodicidad || 'Quincenal',
    estado: isDraftSave ? 'Borrador' : 'Aprobada',
    total_pagado: totalPagado,
    total_inss: totalInss,
    total_ir: totalIr,
    total_bonos: totalBonos,
    total_otros_descuentos: totalOtrosDesc,
    detalles,
    ...(previousNomina ? {
      rectificada: true,
      ultima_modificacion: nowIso,
      modificado_por: usuarioNombre
    } : {
      creado_por: usuarioNombre
    }),
    ...(!isDraftSave && (!previousNomina || previousNomina.estado === 'Borrador') ? {
      fecha_aprobacion: nowIso,
      aprobado_por: usuarioNombre
    } : {})
  };

  const multiUpdates = {
    [`nominas/${finalNominaId}`]: nominaDoc
  };

  if (!isDraftSave) {
    const [deudasSnap, movsSnap] = await Promise.all([
      get(ref(rtdb, 'deudas_empleados')),
      get(ref(rtdb, 'movimientos_contables'))
    ]);

    // Calcular delta neto por deuda (reversión previa - nueva deducción)
    if (deudasSnap.exists()) {
      const deudasData = deudasSnap.val();
      const debtDelta = {}; // positivo = devolver saldo, negativo = descontar saldo

      if (wasPrevApproved && Array.isArray(previousNomina?.detalles)) {
        for (const line of previousNomina.detalles) {
          if (!Array.isArray(line?.detalles_deducciones)) continue;
          for (const ded of line.detalles_deducciones) {
            if (ded?.id_deuda && Number(ded.monto_deducido) > 0) {
              debtDelta[ded.id_deuda] = round2Payroll((debtDelta[ded.id_deuda] || 0) + Number(ded.monto_deducido));
            }
          }
        }
      }

      for (const line of detalles) {
        if (!Array.isArray(line?.detalles_deducciones)) continue;
        for (const ded of line.detalles_deducciones) {
          if (ded?.id_deuda && Number(ded.monto_deducido) > 0) {
            debtDelta[ded.id_deuda] = round2Payroll((debtDelta[ded.id_deuda] || 0) - Number(ded.monto_deducido));
          }
        }
      }

      for (const [deudaId, delta] of Object.entries(debtDelta)) {
        if (Math.abs(delta) < 0.001) continue;
        if (!deudasData[deudaId]) continue;
        await runTransaction(ref(rtdb, `deudas_empleados/${deudaId}`), (curr) => {
          if (!curr) return curr;
          const maxTotal = Number(curr.monto_total || 0);
          const rawNext = round2Payroll(Number(curr.saldo_pendiente || 0) + delta);
          const clampedNext = maxTotal > 0 ? Math.min(maxTotal, Math.max(0, rawNext)) : Math.max(0, rawNext);
          const prevHist = Array.isArray(curr.historial_abonos) ? curr.historial_abonos : (curr.historial_abonos ? Object.values(curr.historial_abonos) : []);
          const nextHist = prevHist.filter((h) => h?.id_nomina !== finalNominaId);
          if (delta < 0) {
            nextHist.push({
              tipo: 'Deducción Planilla',
              id_nomina: finalNominaId,
              fecha: nowIso,
              monto: round2Payroll(Math.abs(delta)),
              usuario: usuarioNombre
            });
          }
          return {
            ...curr,
            saldo_pendiente: clampedNext,
            estado: clampedNext <= 0 ? 'Pagado' : 'Activo',
            historial_abonos: nextHist
          };
        });
      }
    }

    // Marcar órdenes de trabajo incluidas en la planilla para evitar doble pago de comisiones
    const otSnapPayroll = await get(ref(rtdb, 'ordenes_trabajo'));
    if (otSnapPayroll.exists()) {
      const otData = otSnapPayroll.val();
      const includedOtIds = new Set();
      detalles.forEach((line) => {
        if (Array.isArray(line?.ordenes_ids)) {
          line.ordenes_ids.forEach((id) => id && includedOtIds.add(id));
        }
      });
      if (includedOtIds.size > 0) {
        for (const [otId, ot] of Object.entries(otData)) {
          if (!ot) continue;
          if (includedOtIds.has(otId)) {
            multiUpdates[`ordenes_trabajo/${otId}/id_nomina`] = finalNominaId;
            multiUpdates[`ordenes_trabajo/${otId}/fecha_pago_comision`] = nowIso;
          } else if (ot.id_nomina === finalNominaId) {
            multiUpdates[`ordenes_trabajo/${otId}/id_nomina`] = null;
            multiUpdates[`ordenes_trabajo/${otId}/fecha_pago_comision`] = null;
          }
        }
      }
    }

    // Sincronizar asiento contable en movimientos_contables
    let existingMovKey = null;
    if (movsSnap.exists()) {
      const movsData = movsSnap.val();
      existingMovKey = Object.keys(movsData).find((k) => movsData[k]?.id_referencia === finalNominaId) || null;
    }

    const conceptoMov = `Pago de Nómina (${nominaDoc.periodicidad}) del ${formatDateNI(nominaDoc.fecha_inicio)} al ${formatDateNI(nominaDoc.fecha_fin)}`;
    if (totalPagado > 0) {
      if (existingMovKey) {
        multiUpdates[`movimientos_contables/${existingMovKey}/monto`] = totalPagado;
        multiUpdates[`movimientos_contables/${existingMovKey}/concepto`] = conceptoMov;
        multiUpdates[`movimientos_contables/${existingMovKey}/beneficiario`] = `Planilla (${detalles.length} colaboradores)`;
        multiUpdates[`movimientos_contables/${existingMovKey}/editado_por`] = usuarioNombre;
        multiUpdates[`movimientos_contables/${existingMovKey}/fecha_edicion`] = nowIso;
      } else {
        const movKey = push(ref(rtdb, 'movimientos_contables')).key;
        multiUpdates[`movimientos_contables/${movKey}`] = {
          fecha: nominaDoc.fecha_generacion || nowIso,
          tipo: 'Egreso',
          categoria: 'Nómina y Adelantos de Salario',
          concepto: conceptoMov,
          monto: totalPagado,
          metodo_pago: 'Efectivo',
          numero_comprobante: `NOM-${finalNominaId.slice(-6).toUpperCase()}`,
          beneficiario: `Planilla (${detalles.length} colaboradores)`,
          sucursal: 'General',
          usuario: usuarioNombre,
          id_referencia: finalNominaId
        };
      }
    } else if (existingMovKey) {
      multiUpdates[`movimientos_contables/${existingMovKey}`] = null;
    }
  }

  const sysAudit = buildAuditRecord({
    modulo: 'RRHH / Nómina',
    accion: previousNomina ? (isDraftSave ? 'EDITAR_BORRADOR_PLANILLA' : 'RECTIFICAR_PLANILLA') : (isDraftSave ? 'GUARDAR_BORRADOR_PLANILLA' : 'APROBAR_PLANILLA'),
    entidadId: finalNominaId,
    referencia: `${nominaDoc.fecha_inicio || ''} al ${nominaDoc.fecha_fin || ''}`,
    sucursal: nominaDoc.sucursal || 'GLOBAL',
    usuario: usuarioNombre,
    monto: totalPagado,
    resumen: `Planilla (${nominaDoc.periodicidad}, ${nominaDoc.estado}) ${previousNomina ? 'rectificada' : 'registrada'}. Colaboradores: ${detalles.length}.`
  });
  multiUpdates[`auditoria_sistema/${sysAudit.key}`] = sysAudit.record;

  await update(ref(rtdb), multiUpdates);
  return { nominaId: finalNominaId, estado: nominaDoc.estado, totalPagado };
};

const round3Stock = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

/**
 * Construye el plan atómico para unificar dos códigos de producto duplicados.
 * Suma existencias por sucursal en el producto destino, reescribe referencias históricas
 * y opcionalmente elimina el código duplicado para dejarlo libre y reutilizable.
 */
export const buildProductMergePlan = async ({ sourceId, targetId, deleteSource = true }) => {
  if (!sourceId || !targetId) throw new Error('Debes seleccionar el código duplicado y el código principal.');
  if (sourceId === targetId) throw new Error('El código duplicado y el código principal no pueden ser el mismo.');

  const [
    prodSnap,
    invSnap,
    ventasSnap,
    comprasSnap,
    kardexSnap,
    ajustesSnap,
    traspasosSnap,
    entregasSnap,
    otSnap,
    devSnap,
    imgSnap
  ] = await Promise.all([
    get(ref(rtdb, 'productos')),
    get(ref(rtdb, 'inventario')),
    get(ref(rtdb, 'ventas')),
    get(ref(rtdb, 'compras')),
    get(ref(rtdb, 'kardex')),
    get(ref(rtdb, 'ajustes_inventario')),
    get(ref(rtdb, 'traspasos')),
    get(ref(rtdb, 'pendientes_entrega')),
    get(ref(rtdb, 'ordenes_trabajo')),
    get(ref(rtdb, 'devoluciones')),
    get(ref(rtdb, 'productos_imagenes'))
  ]);

  const productos = prodSnap.exists() ? prodSnap.val() : {};
  const source = productos[sourceId];
  const target = productos[targetId];
  if (!source) throw new Error('El producto duplicado seleccionado ya no existe.');
  if (!target) throw new Error('El producto principal seleccionado ya no existe.');

  const targetCodigo = target.codigo_visible || target.codigo || targetId;
  const targetName = target.name || target.nombre || targetId;
  const updates = {};
  const branchMerges = [];

  // 1. Sumar existencias en todas las sucursales
  if (invSnap.exists()) {
    const invAll = invSnap.val();
    for (const [bKey, bMap] of Object.entries(invAll)) {
      if (!bMap || typeof bMap !== 'object') continue;
      const srcInv = bMap[sourceId];
      if (!srcInv || typeof srcInv !== 'object') continue;
      const tgtInv = bMap[targetId] || {};
      const stSource = Number(srcInv.stock_actual || 0);
      const stTarget = Number(tgtInv.stock_actual || 0);
      const stFinal = round3Stock(stTarget + stSource);

      updates[`inventario/${bKey}/${targetId}/stock_actual`] = stFinal;
      if (srcInv.ubicacion && !tgtInv.ubicacion) {
        updates[`inventario/${bKey}/${targetId}/ubicacion`] = srcInv.ubicacion;
      }

      if (deleteSource) {
        updates[`inventario/${bKey}/${sourceId}`] = null;
      } else {
        updates[`inventario/${bKey}/${sourceId}/stock_actual`] = 0;
      }

      branchMerges.push({
        sucursal: bKey,
        stockOrigen: stSource,
        stockDestinoAntes: stTarget,
        stockDestinoFinal: stFinal
      });
    }
  }

  const counts = {
    ventas: 0,
    compras: 0,
    kardex: 0,
    ajustes_inventario: 0,
    traspasos: 0,
    pendientes_entrega: 0,
    ordenes_trabajo: 0,
    devoluciones: 0
  };

  const patchItemArray = (arr) => {
    if (!Array.isArray(arr)) return { changed: false, next: arr, hits: 0 };
    let changed = false;
    let hits = 0;
    const next = arr.map((it) => {
      if (!it || typeof it !== 'object') return it;
      const matchesId = it.id === sourceId || it.id_producto === sourceId;
      if (!matchesId) return it;
      changed = true;
      hits += 1;
      const patched = { ...it };
      if ('id' in patched && patched.id === sourceId) patched.id = targetId;
      if ('id_producto' in patched && patched.id_producto === sourceId) patched.id_producto = targetId;
      if ('codigo' in patched) patched.codigo = targetCodigo;
      if ('codigo_visible' in patched) patched.codigo_visible = targetCodigo;
      if ('name' in patched) patched.name = targetName;
      if ('nombre' in patched) patched.nombre = targetName;
      if ('nombre_producto' in patched) patched.nombre_producto = targetName;
      return patched;
    });
    return { changed, next, hits };
  };

  // 2. Reescribir referencias en ventas, compras, traspasos, pendientes_entrega, devoluciones
  const arrayCollections = [
    ['ventas', ventasSnap, 'items'],
    ['compras', comprasSnap, 'items'],
    ['traspasos', traspasosSnap, 'items'],
    ['pendientes_entrega', entregasSnap, 'items'],
    ['devoluciones', devSnap, 'items']
  ];
  for (const [col, snap, field] of arrayCollections) {
    if (!snap.exists()) continue;
    for (const [docId, doc] of Object.entries(snap.val())) {
      if (!doc) continue;
      const res = patchItemArray(doc[field]);
      if (res.changed) {
        updates[`${col}/${docId}/${field}`] = res.next;
        counts[col] += res.hits;
      }
    }
  }

  // 3. Órdenes de trabajo (puede tener repuestos y/o items)
  if (otSnap.exists()) {
    for (const [docId, doc] of Object.entries(otSnap.val())) {
      if (!doc) continue;
      let hit = false;
      for (const field of ['repuestos', 'items']) {
        const res = patchItemArray(doc[field]);
        if (res.changed) {
          updates[`ordenes_trabajo/${docId}/${field}`] = res.next;
          hit = true;
        }
      }
      if (hit) counts.ordenes_trabajo += 1;
    }
  }

  // 4. Kardex
  if (kardexSnap.exists()) {
    for (const [docId, row] of Object.entries(kardexSnap.val())) {
      if (!row || (row.id_producto !== sourceId && row.codigo_producto !== (source.codigo_visible || sourceId))) continue;
      if (row.id_producto === sourceId) {
        updates[`kardex/${docId}/id_producto`] = targetId;
        if ('nombre_producto' in row) updates[`kardex/${docId}/nombre_producto`] = targetName;
        if ('codigo_producto' in row) updates[`kardex/${docId}/codigo_producto`] = targetCodigo;
        if ('codigo_visible' in row) updates[`kardex/${docId}/codigo_visible`] = targetCodigo;
        counts.kardex += 1;
      }
    }
  }

  // 5. Ajustes de inventario
  if (ajustesSnap.exists()) {
    for (const [docId, row] of Object.entries(ajustesSnap.val())) {
      if (!row || row.id_producto !== sourceId) continue;
      updates[`ajustes_inventario/${docId}/id_producto`] = targetId;
      if ('nombre_producto' in row) updates[`ajustes_inventario/${docId}/nombre_producto`] = targetName;
      counts.ajustes_inventario += 1;
    }
  }

  // 6. Conservar imagen en destino si destino no tiene
  if (imgSnap.exists()) {
    const imgs = imgSnap.val();
    if (imgs[sourceId] && !imgs[targetId]) {
      updates[`productos_imagenes/${targetId}`] = imgs[sourceId];
    }
    if (deleteSource && imgs[sourceId]) {
      updates[`productos_imagenes/${sourceId}`] = null;
    }
  }

  // 7. Eliminar o archivar producto origen
  if (deleteSource) {
    updates[`productos/${sourceId}`] = null;
  } else {
    updates[`productos/${sourceId}/estado`] = 'Inactivo';
    updates[`productos/${sourceId}/unificado_en`] = targetId;
    updates[`productos/${sourceId}/fecha_unificacion`] = new Date().toISOString();
  }

  const totalMovimientos = Object.values(counts).reduce((s, n) => s + n, 0);

  return {
    source: {
      id: sourceId,
      codigo_visible: source.codigo_visible || source.codigo || sourceId,
      name: source.name || source.nombre || sourceId
    },
    target: {
      id: targetId,
      codigo_visible: targetCodigo,
      name: targetName
    },
    deleteSource,
    branchMerges,
    counts,
    totalMovimientos,
    updates
  };
};

export const executeProductMerge = async (plan, usuarioNombre = 'SuperAdmin', motivo = '') => {
  if (!plan || !plan.updates) throw new Error('Plan de unificación inválido.');
  const nowIso = new Date().toISOString();
  const auditKey = push(ref(rtdb, 'auditoria_fusion_productos')).key;

  const sysAudit = buildAuditRecord({
    modulo: 'Inventario',
    accion: 'UNIFICAR_PRODUCTO',
    entidadId: auditKey,
    referencia: `${plan.source.codigo_visible} → ${plan.target.codigo_visible}`,
    sucursal: 'GLOBAL',
    usuario: usuarioNombre,
    motivo: motivo || 'Unificación de códigos duplicados',
    resumen: `Código duplicado "${plan.source.codigo_visible} (${plan.source.name})" unificado en "${plan.target.codigo_visible} (${plan.target.name})". ${plan.totalMovimientos} referencia(s) migrada(s).`,
    snapshotAntes: {
      origen: plan.source,
      destino: plan.target,
      origen_eliminado: plan.deleteSource,
      sucursales_fusionadas: plan.branchMerges,
      referencias_actualizadas: plan.counts
    }
  });

  const finalUpdates = {
    ...plan.updates,
    [`auditoria_fusion_productos/${auditKey}`]: {
      id: auditKey,
      fecha: nowIso,
      usuario: usuarioNombre,
      motivo: motivo || 'Unificación de códigos duplicados',
      origen_id: plan.source.id,
      origen_codigo: plan.source.codigo_visible,
      origen_nombre: plan.source.name,
      destino_id: plan.target.id,
      destino_codigo: plan.target.codigo_visible,
      destino_nombre: plan.target.name,
      origen_eliminado: plan.deleteSource,
      sucursales_fusionadas: plan.branchMerges,
      referencias_actualizadas: plan.counts,
      total_movimientos: plan.totalMovimientos
    },
    [`auditoria_sistema/${sysAudit.key}`]: sysAudit.record
  };

  // Registrar nota de trazabilidad en Kardex por cada sucursal con stock transferido
  for (const bm of plan.branchMerges || []) {
    if (Math.abs(bm.stockOrigen) > 0.0001) {
      const kKey = push(ref(rtdb, 'kardex')).key;
      finalUpdates[`kardex/${kKey}`] = {
        fecha: nowIso,
        id_sucursal: bm.sucursal,
        sucursal: bm.sucursal,
        id_producto: plan.target.id,
        codigo_visible: plan.target.codigo_visible,
        nombre_producto: plan.target.name,
        tipo_movimiento: 'Entrada por Ajuste',
        cantidad: bm.stockOrigen,
        stock_anterior: bm.stockDestinoAntes,
        stock_nuevo: bm.stockDestinoFinal,
        id_referencia: `FUS-${plan.source.codigo_visible}→${plan.target.codigo_visible}`,
        motivo: `Unificación desde código duplicado ${plan.source.codigo_visible} (${plan.source.name}). ${motivo ? `Motivo: ${motivo}` : ''}`,
        usuario: usuarioNombre
      };
    }
  }

  await update(ref(rtdb), finalUpdates);
  return { auditKey, totalMovimientos: plan.totalMovimientos };
};
