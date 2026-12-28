import { ref, push, set, runTransaction } from 'firebase/database';
import { rtdb } from '../firebase';
import { consumeNextConsecutiveAtomic } from './consecutivosService';
import { notifyMovementByEmail } from './emailNotificationService';
import { logSystemAudit } from './integrityService';
import { round3 } from './numberUtils';

/**
 * Servicio para Repositorio de Productos Pendientes de Entrega y Órdenes de Despacho
 * Taller El Mingo ERP
 */

/**
 * Registrar mercancía vendida o apartada como pendiente de entrega
 */
export async function registrarPendienteEntrega({
  cliente_nombre,
  cliente_telefono = '',
  cliente_identificacion = '',
  id_venta_origen = null,
  sucursal = 'SUC-01',
  motivo = 'Cliente retira posteriormente en taller',
  items = [],
  usuario_registro = 'Cajero'
}) {
  if (!cliente_nombre || items.length === 0) {
    throw new Error('El nombre del cliente y los productos son obligatorios.');
  }

  // Obtener consecutivo atómico para entregas
  let codigoVisible = '';
  try {
    const consumed = await consumeNextConsecutiveAtomic('entregas');
    codigoVisible = consumed?.codigoFormateado || '';
  } catch (err) {
    console.warn('Error al consumir consecutivo entregas:', err);
  }

  const newRef = push(ref(rtdb, 'pendientes_entrega'));
  const id = newRef.key;
  if (!codigoVisible) {
    codigoVisible = `ENT-${Date.now().toString().slice(-4)}`;
  }

  const itemsNormalizados = items.map(it => {
    const qty = Number(it.cantidad || it.qty || 1);
    return {
      id_producto: it.id_producto || it.id || '',
      codigo_visible: it.codigo_visible || it.id || '',
      nombre: it.nombre || it.name || 'Producto',
      precio_unitario: Number(it.precio_unitario || it.price || 0),
      cantidad_total: qty,
      cantidad_entregada: 0,
      cantidad_pendiente: qty
    };
  });

  const record = {
    id,
    codigo_visible: codigoVisible,
    fecha_creacion: new Date().toISOString(),
    id_venta_origen: id_venta_origen || '',
    cliente_nombre: cliente_nombre.trim(),
    cliente_telefono: cliente_telefono?.trim() || '',
    cliente_identificacion: cliente_identificacion?.trim() || '',
    sucursal,
    motivo: motivo?.trim() || 'Retiro diferido de repuestos',
    estado: 'Pendiente', // 'Pendiente' | 'Parcial' | 'Entregado'
    items: itemsNormalizados,
    historial_despachos: [],
    usuario_registro
  };

  await set(ref(rtdb, `pendientes_entrega/${id}`), record);

  await logSystemAudit({
    modulo: 'Entregas en Custodia',
    accion: 'REGISTRAR_CUSTODIA',
    entidadId: id,
    referencia: codigoVisible,
    sucursal,
    usuario: usuario_registro,
    resumen: `Custodia registrada para ${cliente_nombre}: ${itemsNormalizados.map((it) => `${it.cantidad_total}x ${it.nombre}`).join(', ')}.`
  }).catch(() => {});

  // Notificación por correo (no bloqueante)
  notifyMovementByEmail({
    evento: 'ordenes_entrega',
    titulo: `Mercancía en Custodia / Pendiente de Retiro`,
    folio: codigoVisible,
    sucursal: record.sucursal || '',
    usuario: usuario_registro,
    clienteOProveedor: cliente_nombre,
    resumen: `Factura ${record.numero_factura || record.id_venta_origen || record.codigo_visible || 'S/N'} registrada con ${itemsNormalizados.length} artículo(s) pendiente(s) de retiro.`,
    items: itemsNormalizados.map((it) => ({
      nombre: `${it.codigo_visible || ''} ${it.nombre || ''}`.trim(),
      cantidad: it.cantidad_total
    }))
  });

  return record;
}

/**
 * Procesar una entrega / despacho (completa o parcial) y generar registro de Orden de Entrega
 */
export async function procesarDespachoEntrega({
  id_registro,
  despachado_por,
  recibido_por,
  cedula_recibe = '',
  observaciones = '',
  despacho_items = [] // [{ id_producto, cantidad_a_entregar }]
}) {
  const regRef = ref(rtdb, `pendientes_entrega/${id_registro}`);
  let txError = null;
  let txResult = null;
  const fechaDespacho = new Date().toISOString();

  const res = await runTransaction(regRef, (currentRecord) => {
    txError = null;
    txResult = null;
    if (!currentRecord) {
      return currentRecord;
    }

    const rawItems = Array.isArray(currentRecord.items)
      ? currentRecord.items
      : (currentRecord.items && typeof currentRecord.items === 'object' ? Object.values(currentRecord.items) : []);
    const currentItems = rawItems.map((it) => ({ ...it }));
    const prevHist = Array.isArray(currentRecord.historial_despachos)
      ? currentRecord.historial_despachos
      : (currentRecord.historial_despachos && typeof currentRecord.historial_despachos === 'object' ? Object.values(currentRecord.historial_despachos) : []);
    const idDespacho = `DSP-${currentRecord.codigo_visible}-${prevHist.length + 1}`;
    const itemsDespachadosFinal = [];
    let itemsRestantesTotal = 0;

    currentItems.forEach((item) => {
      const entregaReq = despacho_items.find((d) => d.id_producto === item.id_producto);
      const cantEntregar = entregaReq ? Math.max(0, round3(Number(entregaReq.cantidad_a_entregar || 0))) : 0;
      const pend = Math.max(0, round3(Number(item.cantidad_pendiente ?? (Number(item.cantidad_total || 0) - Number(item.cantidad_entregada || 0)))));
      if (cantEntregar > pend + 0.0001) {
        txError = `La cantidad solicitada para "${item.nombre}" (${cantEntregar}) supera el saldo pendiente (${pend}).`;
        return;
      }
      const entregaEfectiva = Math.min(pend, cantEntregar);

      if (entregaEfectiva > 0) {
        item.cantidad_entregada = round3(Number(item.cantidad_entregada || 0) + entregaEfectiva);
        item.cantidad_pendiente = Math.max(0, round3(Number(item.cantidad_total || 0) - item.cantidad_entregada));

        itemsDespachadosFinal.push({
          id_producto: item.id_producto,
          codigo_visible: item.codigo_visible,
          nombre: item.nombre,
          cantidad_despachada: entregaEfectiva,
          saldo_pendiente: item.cantidad_pendiente
        });
      }

      itemsRestantesTotal = round3(itemsRestantesTotal + Math.max(0, Number(item.cantidad_pendiente || 0)));
    });

    if (itemsDespachadosFinal.length === 0) {
      txError = 'Debe especificar al menos una unidad disponible para despachar.';
      return; // abortar transacción
    }

    const nuevoEstado = itemsRestantesTotal <= 0 ? 'Entregado' : 'Parcial';
    const detalleDespacho = {
      id_despacho: idDespacho,
      fecha: fechaDespacho,
      despachado_por: despachado_por || 'Personal de Bodega',
      recibido_por: recibido_por?.trim() || currentRecord.cliente_nombre,
      cedula_recibe: cedula_recibe?.trim() || currentRecord.cliente_identificacion || '',
      observaciones: observaciones?.trim() || '',
      items_despachados: itemsDespachadosFinal
    };

    const historialActualizado = [
      ...prevHist,
      detalleDespacho
    ];

    txResult = {
      record: currentRecord,
      nuevoEstado,
      detalleDespacho,
      itemsRestantesTotal,
      itemsDespachadosFinal
    };

    return {
      ...currentRecord,
      items: currentItems,
      estado: nuevoEstado,
      fecha_ultima_entrega: fechaDespacho,
      historial_despachos: historialActualizado
    };
  });

  if (txError) {
    throw new Error(txError);
  }
  if (!res.committed || !res.snapshot.exists() || !txResult) {
    throw new Error('El registro de pendiente de entrega no existe o fue modificado simultáneamente. Intente nuevamente.');
  }

  const { record, nuevoEstado, detalleDespacho, itemsRestantesTotal, itemsDespachadosFinal } = txResult;

  await logSystemAudit({
    modulo: 'Entregas en Custodia',
    accion: 'DESPACHAR_CUSTODIA',
    entidadId: id_registro,
    referencia: detalleDespacho.id_despacho,
    sucursal: record.sucursal || 'SUC-01',
    usuario: detalleDespacho.despachado_por,
    resumen: `Despacho (${nuevoEstado}) a ${detalleDespacho.recibido_por}: ${itemsDespachadosFinal.map((it) => `${it.cantidad_despachada}x ${it.nombre}`).join(', ')}. Restan ${itemsRestantesTotal}.`
  }).catch(() => {});

  // Notificación por correo del despacho realizado (no bloqueante)
  notifyMovementByEmail({
    evento: 'ordenes_entrega',
    titulo: `Orden de Entrega Despachada (${nuevoEstado})`,
    folio: detalleDespacho.id_despacho,
    sucursal: record.sucursal || '',
    usuario: detalleDespacho.despachado_por,
    clienteOProveedor: `${record.cliente_nombre} (Recibe: ${detalleDespacho.recibido_por})`,
    resumen: `Despacho sobre factura ${record.numero_factura || record.id_venta_origen || record.codigo_visible || 'S/N'}. Estado actual: ${nuevoEstado} (Restantes por entregar: ${itemsRestantesTotal} u.).`,
    items: itemsDespachadosFinal.map((it) => ({
      nombre: `${it.codigo_visible || ''} ${it.nombre || ''}`.trim(),
      cantidad: it.cantidad_despachada
    })),
    notas: detalleDespacho.observaciones
  });

  return {
    success: true,
    nuevoEstado,
    detalleDespacho,
    itemsRestantesTotal
  };
}
