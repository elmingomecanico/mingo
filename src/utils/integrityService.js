import { ref, get, push, update, runTransaction } from 'firebase/database';
import { rtdb } from '../firebase';

/**
 * Anula y elimina una Factura de Venta revirtiendo de forma íntegra y atómica todos sus efectos:
 * 1. Reintegra el stock físico al inventario de la sucursal correspondiente (`runTransaction`).
 * 2. Registra la entrada por reversión en el `kardex` con saldos exactos.
 * 3. Descuenta el monto del turno de caja (`turnos_caja`) si fue en efectivo.
 * 4. Revierte el saldo en `cuentas_bancarias` y elimina el registro en `movimientos_bancarios` si fue Tarjeta/Transferencia.
 * 5. Elimina las cuentas por cobrar (`cxc`), deudas de empleado (`deudas_empleados`), órdenes de trabajo (`ordenes_trabajo`) y movimientos contables asociados.
 * 6. Elimina el documento de `ventas/{id}`.
 */
export const reverseAndDeleteSale = async (venta, usuarioNombre = 'SuperAdmin') => {
  if (!venta || !venta.id) throw new Error('Datos de venta inválidos');

  const saleId = venta.id;
  const numFactura = venta.numero_factura || saleId;
  const branchId = venta.sucursal || 'SUC-01';
  const multiUpdates = {};

  // 1. Revertir Stock de productos y preparar líneas de Kardex con valores transaccionales reales
  if (Array.isArray(venta.items)) {
    for (const item of venta.items) {
      const prodId = item.id_producto || item.id;
      const qty = Number(item.cantidad || item.qty || 0);
      if (item.type !== 'servicio' && prodId && qty > 0) {
        const stockRef = ref(rtdb, `inventario/${branchId}/${prodId}/stock_actual`);
        const txRes = await runTransaction(stockRef, (current) => {
          return Math.round(((Number(current) || 0) + qty) * 1000) / 1000;
        });

        const stockNuevo = Math.round((Number(txRes.snapshot.val()) || 0) * 1000) / 1000;
        const stockAnterior = Math.round((stockNuevo - qty) * 1000) / 1000;

        const kardexKey = push(ref(rtdb, 'kardex')).key;
        multiUpdates[`kardex/${kardexKey}`] = {
          fecha: new Date().toISOString(),
          id_sucursal: branchId,
          id_producto: prodId,
          nombre_producto: item.name || item.nombre || 'Producto',
          tipo_movimiento: 'Entrada por Anulación de Venta',
          cantidad: qty,
          id_referencia: numFactura,
          stock_anterior: stockAnterior,
          stock_nuevo: stockNuevo,
          usuario: usuarioNombre
        };
      }
    }
  }

  // 2. Si la venta estuvo asociada a un turno de caja, ajustar los acumuladores del turno
  if (venta.id_turno) {
    const turnoRef = ref(rtdb, `turnos_caja/${venta.id_turno}`);
    const turnoSnap = await get(turnoRef);
    if (turnoSnap.exists()) {
      await runTransaction(turnoRef, (t) => {
        if (!t) return t;
        const montoTotal = Number(venta.total || 0);
        const montoProd = Number(venta.total_productos || 0);
        const montoServ = Number(venta.total_servicios || 0);
        if (venta.metodo_pago === 'Efectivo') {
          t.total_ventas_efectivo = Math.max(0, (Number(t.total_ventas_efectivo) || 0) - montoTotal);
        }
        t.total_ventas_productos = Math.max(0, (Number(t.total_ventas_productos) || 0) - montoProd);
        t.total_ventas_servicios = Math.max(0, (Number(t.total_ventas_servicios) || 0) - montoServ);
        return t;
      });
    }
  }

  // 3. Si fue cobrada por Tarjeta o Transferencia, revertir saldo bancario y borrar movimiento bancario
  if (venta.metodo_pago === 'Tarjeta' || venta.metodo_pago === 'Transferencia') {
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

  // 4. Eliminar Cuentas por Cobrar (CxC) vinculadas a esta factura
  const cxcSnap = await get(ref(rtdb, 'cxc'));
  if (cxcSnap.exists()) {
    const cxcData = cxcSnap.val();
    for (const [cxcId, cxc] of Object.entries(cxcData)) {
      if (cxc.id_factura === saleId || (numFactura && cxc.numero_factura === numFactura)) {
        multiUpdates[`cxc/${cxcId}`] = null;
      }
    }
  }

  // 5. Eliminar Deudas de Empleados vinculadas a esta factura
  const deudasSnap = await get(ref(rtdb, 'deudas_empleados'));
  if (deudasSnap.exists()) {
    const deudasData = deudasSnap.val();
    for (const [dId, deuda] of Object.entries(deudasData)) {
      if (
        deuda.id_factura === saleId ||
        (numFactura && deuda.numero_factura === numFactura) ||
        (deuda.motivo && numFactura && deuda.motivo.includes(numFactura))
      ) {
        multiUpdates[`deudas_empleados/${dId}`] = null;
      }
    }
  }

  // 6. Eliminar Órdenes de Trabajo vinculadas a esta factura
  const otSnap = await get(ref(rtdb, 'ordenes_trabajo'));
  if (otSnap.exists()) {
    const otData = otSnap.val();
    for (const [otId, ot] of Object.entries(otData)) {
      if (ot.id_factura === saleId || (numFactura && ot.numero_factura === numFactura)) {
        multiUpdates[`ordenes_trabajo/${otId}`] = null;
      }
    }
  }

  // 7. Eliminar Movimientos Contables asociados a esta factura
  const movContSnap = await get(ref(rtdb, 'movimientos_contables'));
  if (movContSnap.exists()) {
    const movContData = movContSnap.val();
    for (const [mcId, mc] of Object.entries(movContData)) {
      if (mc.id_referencia === saleId || (numFactura && mc.numero_comprobante === numFactura)) {
        multiUpdates[`movimientos_contables/${mcId}`] = null;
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

  // 9. Eliminar el registro de la venta
  multiUpdates[`ventas/${saleId}`] = null;

  // Ejecutar borrado en cascada en un único paquete atómico
  await update(ref(rtdb), multiUpdates);
};

/**
 * Anula y elimina una Factura de Compra revirtiendo de forma íntegra y atómica todos sus efectos:
 * 1. Resta del inventario de la sucursal las unidades físicas que habían ingresado por esa compra (`runTransaction`).
 * 2. Registra la salida por anulación en el `kardex`.
 * 3. Elimina la Cuenta por Pagar (`cxp`) vinculada.
 * 4. Elimina el movimiento contable de egreso (`movimientos_contables`) y revierte banco si aplica.
 * 5. Elimina el documento `compras/{id}`.
 */
export const reverseAndDeletePurchase = async (compra, usuarioNombre = 'SuperAdmin') => {
  if (!compra || !compra.id) throw new Error('Datos de compra inválidos');

  const compraId = compra.id;
  const numFactura = compra.numero_factura || compraId;
  const branchId = compra.sucursal || 'SUC-01';
  const multiUpdates = {};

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
          fecha: new Date().toISOString(),
          id_sucursal: branchId,
          id_producto: prodId,
          nombre_producto: item.nombre || item.name || 'Producto',
          tipo_movimiento: 'Salida por Anulación de Compra',
          cantidad: qtyIngresada,
          id_referencia: numFactura,
          stock_anterior: stockAnterior,
          stock_nuevo: stockNuevo,
          usuario: usuarioNombre
        };
      }
    }
  }

  // 2. Eliminar Cuentas por Pagar (CxP) asociadas a esta compra
  const cxpSnap = await get(ref(rtdb, 'cxp'));
  if (cxpSnap.exists()) {
    const cxpData = cxpSnap.val();
    for (const [cxpId, cxp] of Object.entries(cxpData)) {
      if (cxp.id_compra === compraId || (numFactura && cxp.numero_factura === numFactura && cxp.id_proveedor === compra.id_proveedor)) {
        multiUpdates[`cxp/${cxpId}`] = null;
      }
    }
  }

  // 3. Eliminar Movimientos Contables asociados a esta compra
  const movContSnap = await get(ref(rtdb, 'movimientos_contables'));
  if (movContSnap.exists()) {
    const movContData = movContSnap.val();
    for (const [mcId, mc] of Object.entries(movContData)) {
      if (mc.id_referencia === compraId || (numFactura && mc.numero_comprobante === numFactura)) {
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

  // 5. Eliminar el registro de compra
  multiUpdates[`compras/${compraId}`] = null;

  await update(ref(rtdb), multiUpdates);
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
      (v) => v && v.id_cliente === clienteId && v.estado !== 'Anulado'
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
      (c) => c && c.id_proveedor === proveedorId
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
 * Elimina un producto de forma limpia en el catálogo maestro, en el nodo de imágenes WebP
 * y en todas las sucursales de inventario registradas.
 */
export const deleteProductCleanly = async (prodId) => {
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

  await update(ref(rtdb), multiUpdates);
};

/**
 * Elimina un movimiento de `movimientos_contables` revirtiendo también:
 * 1. Salida vinculada en `movimientos_caja` y `turnos_caja/{id_turno}/movimientos` + `total_salidas_efectivo`.
 * 2. Saldo bancario y registro en `movimientos_bancarios` si afectó una cuenta bancaria.
 * 3. Marca de desembolso en `deudas_empleados` si el asiento nació de un adelanto/préstamo RRHH.
 */
export const reverseAndDeleteContableMov = async (rawMov = {}, movId, movCajaList = []) => {
  if (!movId) throw new Error('ID de movimiento contable inválido');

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
  const montoCaja = Number(linkedMc?.monto_cordobas ?? linkedMc?.monto ?? rawMov.monto ?? 0);

  if (mcIdToRemove) {
    multiUpdates[`movimientos_caja/${mcIdToRemove}`] = null;
    if (turnoIdToAdjust) {
      multiUpdates[`turnos_caja/${turnoIdToAdjust}/movimientos/${mcIdToRemove}`] = null;
    }
  }

  if (turnoIdToAdjust && (linkedMc || rawMov.id_movimiento_caja || rawMov.id_referencia) && montoCaja > 0) {
    await runTransaction(ref(rtdb, `turnos_caja/${turnoIdToAdjust}/total_salidas_efectivo`), (cur) => {
      return Math.max(0, Number(((Number(cur) || 0) - montoCaja).toFixed(2)));
    });
  }

  if (rawMov.id_cuenta_bancaria) {
    const montoRev = Number(rawMov.monto || 0);
    const delta = rawMov.tipo === 'Ingreso' ? -montoRev : montoRev;
    if (Math.abs(delta) > 0.001) {
      await runTransaction(ref(rtdb, `cuentas_bancarias/${rawMov.id_cuenta_bancaria}/saldo_actual`), (cur) => {
        return Number(((Number(cur) || 0) + delta).toFixed(2));
      });
    }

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

  await update(ref(rtdb), multiUpdates);
};

/**
 * Elimina un movimiento huérfano de `movimientos_caja` (y del turno correspondiente)
 * descontando su monto de `total_salidas_efectivo`.
 */
export const reverseAndDeleteCashMov = async (mc) => {
  if (!mc || !mc.id) throw new Error('Movimiento de caja inválido');

  const multiUpdates = {
    [`movimientos_caja/${mc.id}`]: null
  };

  if (mc.id_turno) {
    multiUpdates[`turnos_caja/${mc.id_turno}/movimientos/${mc.id}`] = null;
    const montoRev = Number(mc.monto_cordobas ?? mc.monto ?? 0);
    if (montoRev > 0) {
      await runTransaction(ref(rtdb, `turnos_caja/${mc.id_turno}/total_salidas_efectivo`), (cur) => {
        return Math.max(0, Number(((Number(cur) || 0) - montoRev).toFixed(2)));
      });
    }
  }

  if (mc.id_deuda_empleado) {
    const deudaSnap = await get(ref(rtdb, `deudas_empleados/${mc.id_deuda_empleado}`));
    if (deudaSnap.exists() && deudaSnap.val()?.desembolso_registrado) {
      multiUpdates[`deudas_empleados/${mc.id_deuda_empleado}/desembolso_registrado`] = false;
      multiUpdates[`deudas_empleados/${mc.id_deuda_empleado}/desembolso_origen`] = 'sin_desembolso';
      multiUpdates[`deudas_empleados/${mc.id_deuda_empleado}/desembolso_etiqueta`] = 'Salida de caja anulada';
    }
  }

  await update(ref(rtdb), multiUpdates);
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
      }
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

    await runTransaction(ref(rtdb, `turnos_caja/${activeTurno.id}/total_salidas_efectivo`), (cur) => {
      return Math.round(((Number(cur) || 0) + montoDevolucion) * 100) / 100;
    });
  }

  // Descontar de deuda existente (Crédito Empleado o CxC)
  if (metodoReembolso === 'descontar_credito' && montoDevolucion > 0) {
    if (venta.metodo_pago === 'Crédito Empleado') {
      const deudasSnap = await get(ref(rtdb, 'deudas_empleados'));
      if (deudasSnap.exists()) {
        const dVal = deudasSnap.val();
        const foundKey = Object.keys(dVal).find(
          (k) => dVal[k]?.id_factura === venta.id || (numFactura && dVal[k]?.numero_factura === numFactura)
        );
        if (foundKey) {
          const curDeuda = dVal[foundKey];
          const newSaldo = Math.max(0, Math.round((Number(curDeuda.saldo_pendiente || 0) - montoDevolucion) * 100) / 100);
          multiUpdates[`deudas_empleados/${foundKey}/saldo_pendiente`] = newSaldo;
          if (newSaldo <= 0) multiUpdates[`deudas_empleados/${foundKey}/estado`] = 'Pagado';
        }
      }
    } else if (venta.metodo_pago === 'Crédito') {
      const cxcSnap = await get(ref(rtdb, 'cxc'));
      if (cxcSnap.exists()) {
        const cVal = cxcSnap.val();
        const foundKey = Object.keys(cVal).find(
          (k) => cVal[k]?.id_factura === venta.id || (numFactura && cVal[k]?.numero_factura === numFactura)
        );
        if (foundKey) {
          const curCxc = cVal[foundKey];
          const newSaldo = Math.max(0, Math.round((Number(curCxc.saldo_pendiente || 0) - montoDevolucion) * 100) / 100);
          multiUpdates[`cxc/${foundKey}/saldo_pendiente`] = newSaldo;
          if (newSaldo <= 0) multiUpdates[`cxc/${foundKey}/estado`] = 'Pagado';
        }
      }
    }
  }

  await update(ref(rtdb), multiUpdates);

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
