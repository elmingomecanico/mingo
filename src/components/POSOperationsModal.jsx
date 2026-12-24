import React, { useState, useEffect, useMemo } from 'react';
import { ref, onValue, push, set, update, runTransaction } from 'firebase/database';
import {
  X, Search, Printer, Trash2, RotateCcw, HandCoins, Users, Receipt,
  ShieldCheck, AlertTriangle, PackageCheck, PackageX, Wallet, CheckCircle2
} from 'lucide-react';
import toast from 'react-hot-toast';
import { rtdb } from '../firebase';
import { useConfirm } from '../context/ConfirmContext';
import { reverseAndDeleteSale, processProductReturn, logPosSupervisorAudit } from '../utils/integrityService';
import { recalculateTurnoTotals } from '../utils/cashTurnoService';
import { getLocalDateKey, getOffsetDateKey, formatSucursalShort, formatSucursalLabel, formatDateTimeNI } from '../utils/dateUtils';
import SupervisorAuthModal from './SupervisorAuthModal';

export default function POSOperationsModal({
  isOpen,
  initialTab = 'facturas',
  onClose,
  activeTurno,
  sucursal,
  sucursalesList = [],
  user,
  clientes = [],
  empleados = [],
  onReprintSale
}) {
  const { confirm } = useConfirm();
  const [activeTab, setActiveTab] = useState(initialTab);
  const [ventas, setVentas] = useState([]);
  const [loadingVentas, setLoadingVentas] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [scope, setScope] = useState('turno'); // 'turno' | 'hoy' | '7dias' | 'todas'
  const [submitting, setSubmitting] = useState(false);

  // Supervisor Auth Modal State
  const [authModal, setAuthModal] = useState(null); // { title, description, callback }

  // Return Panel State
  const [returningSale, setReturningSale] = useState(null);
  const [returnQuantities, setReturnQuantities] = useState({});
  const [returnCondition, setReturnCondition] = useState('buen_estado'); // 'buen_estado' | 'danado'
  const [returnMotivo, setReturnMotivo] = useState('');
  const [returnRefundMethod, setReturnRefundMethod] = useState('caja_pos');

  // Deudas / Adelantos Manuales State
  const [deudaTarget, setDeudaTarget] = useState('empleado'); // 'empleado' | 'cliente'
  const [empDeudaForm, setEmpDeudaForm] = useState({
    id_empleado: '',
    tipo: 'Adelanto',
    monto_total: '',
    cuota_por_pago: '',
    motivo: '',
    origen_desembolso: 'caja_pos'
  });
  const [cliDeudaForm, setCliDeudaForm] = useState({
    id_cliente: '',
    numero_factura: '',
    concepto: '',
    monto_total: '',
    fecha_vencimiento: ''
  });

  const isPrivilegedUser = user?.rol === 'SuperAdmin' || user?.rol === 'Administrador';
  const cajeroNombre = user?.nombre_completo || user?.usuario || 'Caja POS';

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab || 'facturas');
      setReturningSale(null);
      setScope(activeTurno?.id ? 'turno' : 'hoy');
      setEmpDeudaForm((prev) => ({
        ...prev,
        origen_desembolso: activeTurno?.id ? 'caja_pos' : 'sin_desembolso'
      }));
    }
  }, [isOpen, initialTab, activeTurno?.id]);

  useEffect(() => {
    if (!isOpen) return;
    setLoadingVentas(true);
    const unsub = onValue(ref(rtdb, 'ventas'), (snap) => {
      if (snap.exists()) {
        const list = Object.entries(snap.val())
          .map(([id, v]) => ({ id, ...v }))
          .filter((v) => v && v.estado !== 'Anulada')
          .sort((a, b) => new Date(b.fecha || 0) - new Date(a.fecha || 0));
        setVentas(list);
      } else {
        setVentas([]);
      }
      setLoadingVentas(false);
    }, () => setLoadingVentas(false));
    return () => unsub();
  }, [isOpen]);

  const requireSupervisorAuth = (title, description, callback) => {
    if (isPrivilegedUser) {
      callback({
        id: user?.id || null,
        usuario: user?.usuario || '',
        nombre_completo: user?.nombre_completo || user?.usuario || 'Administrador',
        rol: user?.rol
      });
      return;
    }
    setAuthModal({ title, description, callback });
  };

  const filteredVentas = useMemo(() => {
    const today = getLocalDateKey();
    const weekStart = getOffsetDateKey(-6);
    const q = searchTerm.trim().toLowerCase();

    return ventas.filter((v) => {
      const vBranch = v.sucursal || 'SUC-01';
      if (scope === 'turno') {
        if (activeTurno?.id && v.id_turno !== activeTurno.id) return false;
      } else if (scope === 'hoy') {
        if (vBranch !== sucursal) return false;
        if (getLocalDateKey(v.fecha) !== today) return false;
      } else if (scope === '7dias') {
        if (vBranch !== sucursal) return false;
        const dk = getLocalDateKey(v.fecha);
        if (!dk || dk < weekStart || dk > today) return false;
      } else if (scope === 'todas') {
        if (vBranch !== sucursal) return false;
      }

      if (!q) return true;
      const itemsText = Array.isArray(v.items)
        ? v.items.map((i) => `${i.name || i.nombre || ''} ${i.detalle_servicio || ''}`).join(' ').toLowerCase()
        : '';
      return (
        (v.numero_factura || '').toLowerCase().includes(q) ||
        (v.nombre_cliente || '').toLowerCase().includes(q) ||
        (v.nombre_empleado_deudor || '').toLowerCase().includes(q) ||
        (v.cajero || '').toLowerCase().includes(q) ||
        itemsText.includes(q)
      );
    }).slice(0, 80);
  }, [ventas, scope, activeTurno?.id, sucursal, searchTerm]);

  const openReturnPanel = (sale) => {
    const initQty = {};
    (sale.items || []).forEach((it, idx) => {
      initQty[idx] = 0;
    });
    setReturningSale(sale);
    setReturnQuantities(initQty);
    setReturnCondition('buen_estado');
    setReturnMotivo('');
    if (sale.metodo_pago === 'Crédito' || sale.metodo_pago === 'Crédito Empleado') {
      setReturnRefundMethod('descontar_credito');
    } else if (activeTurno?.id) {
      setReturnRefundMethod('caja_pos');
    } else {
      setReturnRefundMethod('sin_salida');
    }
  };

  const estimatedReturnTotal = useMemo(() => {
    if (!returningSale || !Array.isArray(returningSale.items)) return 0;
    let total = 0;
    returningSale.items.forEach((it, idx) => {
      const qty = Number(returnQuantities[idx] || 0);
      if (qty <= 0) return;
      const origQty = Number(it.cantidad ?? it.qty ?? 0);
      const lineSub =
        it.subtotal !== undefined && it.subtotal !== null
          ? Number(it.subtotal)
          : Math.max(0, origQty * Number(it.precio_unitario ?? it.price ?? 0) - Number(it.descuento || 0));
      const unitNet = origQty > 0 ? lineSub / origQty : Number(it.precio_unitario ?? it.price ?? 0);
      total += unitNet * qty;
    });
    return Math.round(total * 100) / 100;
  }, [returningSale, returnQuantities]);

  const handleConfirmReturn = (e) => {
    e.preventDefault();
    if (!returningSale) return;
    const itemsToReturn = Object.entries(returnQuantities)
      .map(([idxStr, q]) => ({ index: Number(idxStr), qtyToReturn: Number(q) }))
      .filter((x) => x.qtyToReturn > 0);

    if (itemsToReturn.length === 0) {
      return toast.error('Indica al menos 1 producto y cantidad mayor a 0 para devolver.');
    }
    if (!returnMotivo.trim()) {
      return toast.error('Ingresa el motivo de la devolución.');
    }
    if (returnRefundMethod === 'caja_pos' && !activeTurno?.id) {
      return toast.error('No hay turno de caja abierto para reembolsar en efectivo.');
    }

    const numFac = returningSale.numero_factura || returningSale.id;
    requireSupervisorAuth(
      'Autorizar Devolución',
      `Se registrará una devolución en la factura ${numFac} por C$ ${estimatedReturnTotal.toFixed(2)} (${returnCondition === 'buen_estado' ? 'Reingresa a stock' : 'Dañado — SIN reingreso'}).`,
      async (authorizer) => {
        setSubmitting(true);
        const toastId = toast.loading('Procesando devolución...');
        try {
          await processProductReturn({
            venta: returningSale,
            returnItems: itemsToReturn,
            condicion: returnCondition,
            motivo: returnMotivo.trim(),
            metodoReembolso: returnRefundMethod,
            activeTurno,
            cajeroNombre,
            autorizadoPor: authorizer
          });
          toast.success(`Devolución aplicada y autorizada por ${authorizer.nombre_completo}`, { id: toastId });
          setReturningSale(null);
        } catch (err) {
          toast.error('Error al procesar devolución: ' + err.message, { id: toastId });
        } finally {
          setSubmitting(false);
        }
      }
    );
  };

  const handleVoidSale = async (venta) => {
    const numFac = venta.numero_factura || venta.id;
    const ok = await confirm({
      title: `¿Anular y Eliminar Factura ${numFac}?`,
      message: `Se revertirá toda la factura por C$ ${Number(venta.total || 0).toFixed(2)}:\n• Devuelve el stock vendido a bodega y registra Kardex\n• Elimina la deuda de empleado (RRHH), CxC, OT o Entrega Pendiente vinculada\n• Ajusta el turno de caja o cuenta bancaria.${!isPrivilegedUser ? '\n\nA continuación se pedirá contraseña de Administrador/SuperAdmin.' : ''}`,
      confirmText: 'Continuar',
      cancelText: 'Cancelar',
      isDanger: true
    });
    if (!ok) return;

    requireSupervisorAuth(
      'Autorizar Anulación de Factura',
      `Eliminar/anular definitivamente la factura ${numFac} por C$ ${Number(venta.total || 0).toFixed(2)} (Cliente: ${venta.nombre_empleado_deudor || venta.nombre_cliente || 'Mostrador'}).`,
      async (authorizer) => {
        setSubmitting(true);
        const toastId = toast.loading(`Anulando factura ${numFac}...`);
        try {
          await reverseAndDeleteSale(venta, `${cajeroNombre} (Aut: ${authorizer.nombre_completo})`, 'Anulación autorizada desde POS');
          await logPosSupervisorAudit({
            accion: 'ANULACION_FACTURA_POS',
            detalle: `Factura ${numFac} anulada y revertida. Cliente: ${venta.nombre_empleado_deudor || venta.nombre_cliente || 'Mostrador'}`,
            sucursal: venta.sucursal || sucursal,
            cajero: cajeroNombre,
            autorizadoPor: authorizer,
            referencia: numFac,
            monto: Number(venta.total || 0)
          });
          toast.success(`Factura ${numFac} anulada y revertida (Aut: ${authorizer.nombre_completo})`, { id: toastId });
        } catch (err) {
          toast.error('Error al anular factura: ' + err.message, { id: toastId });
        } finally {
          setSubmitting(false);
        }
      }
    );
  };

  const handleSaveEmpDeuda = (e) => {
    e.preventDefault();
    const monto = Number(empDeudaForm.monto_total);
    const cuota = Number(empDeudaForm.cuota_por_pago || monto);
    if (!empDeudaForm.id_empleado) return toast.error('Selecciona el empleado.');
    if (!monto || monto <= 0) return toast.error('El monto debe ser mayor a 0.');
    if (cuota <= 0 || cuota > monto) return toast.error('La cuota debe ser mayor a 0 y no superar el monto total.');
    if (empDeudaForm.origen_desembolso === 'caja_pos' && !activeTurno?.id) {
      return toast.error('No hay caja abierta para descontar efectivo.');
    }

    const empObj = empleados.find((x) => x.id === empDeudaForm.id_empleado);
    const empName = empObj?.nombre_completo || 'Empleado';
    const isCajaSalida = empDeudaForm.origen_desembolso === 'caja_pos';

    requireSupervisorAuth(
      `Autorizar ${empDeudaForm.tipo} a Empleado`,
      `Se registrará ${empDeudaForm.tipo} por C$ ${monto.toFixed(2)} para ${empName}${isCajaSalida ? ` descontando efectivo de ${activeTurno?.numero_turno || 'Caja POS'}` : ' (sin salida de efectivo hoy)'}.`,
      async (authorizer) => {
        setSubmitting(true);
        const toastId = toast.loading('Registrando deuda/adelanto...');
        try {
          const nowIso = new Date().toISOString();
          const deudaKey = push(ref(rtdb, 'deudas_empleados')).key;
          const cleanMotivo = empDeudaForm.motivo.trim() || `${empDeudaForm.tipo} registrado desde Caja POS`;
          const updates = {};
          let movKey = null;

          if (isCajaSalida && activeTurno?.id) {
            movKey = push(ref(rtdb, `turnos_caja/${activeTurno.id}/movimientos`)).key;
            const contKey = push(ref(rtdb, 'movimientos_contables')).key;
            const tipoMovCaja = empDeudaForm.tipo === 'Adelanto' ? 'Adelanto de Salario' : `${empDeudaForm.tipo} a Empleado`;
            const motivoMov = `${empDeudaForm.tipo} a ${empName}: ${cleanMotivo}`;

            const movData = {
              id: movKey,
              id_turno: activeTurno.id,
              numero_turno: activeTurno.numero_turno || 'N/A',
              sucursal: activeTurno.sucursal || sucursal,
              fecha: nowIso,
              sentido: 'egreso',
              tipo: tipoMovCaja,
              moneda: 'NIO',
              monto,
              tipo_cambio: 1,
              monto_cordobas: monto,
              autorizado_por: authorizer.nombre_completo,
              recibido_por: empName,
              cajero: cajeroNombre,
              motivo: motivoMov,
              id_deuda_empleado: deudaKey
            };

            updates[`turnos_caja/${activeTurno.id}/movimientos/${movKey}`] = movData;
            updates[`movimientos_caja/${movKey}`] = movData;
            updates[`movimientos_contables/${contKey}`] = {
              fecha: nowIso,
              sucursal: activeTurno.sucursal || sucursal,
              tipo: 'Egreso',
              categoria: 'Nómina y Adelantos de Salario',
              concepto: `${tipoMovCaja} - ${empName} (Caja ${activeTurno.numero_turno || 'POS'}) | ${cleanMotivo}`,
              descripcion: `${tipoMovCaja} - ${empName} | ${cleanMotivo}`,
              monto,
              metodo_pago: 'Efectivo',
              numero_comprobante: activeTurno.numero_turno || movKey,
              beneficiario: empName,
              id_referencia: deudaKey,
              id_movimiento_caja: movKey,
              id_turno: activeTurno.id,
              id_caja: activeTurno.id_caja || null,
              cajero: cajeroNombre,
              autorizado_por: authorizer.nombre_completo,
              usuario: cajeroNombre
            };
          }

          updates[`deudas_empleados/${deudaKey}`] = {
            id_empleado: empDeudaForm.id_empleado,
            nombre_empleado: empName,
            tipo: empDeudaForm.tipo,
            motivo: cleanMotivo,
            monto_total: monto,
            saldo_pendiente: monto,
            cuota_por_pago: cuota,
            fecha_creacion: nowIso,
            sucursal: activeTurno?.sucursal || sucursal || 'SUC-01',
            desembolso_origen: isCajaSalida ? 'caja_pos' : 'sin_desembolso',
            desembolso_etiqueta: isCajaSalida
              ? `Caja POS (${activeTurno?.numero_turno || 'Turno'})`
              : 'Registro POS (sin salida de caja)',
            desembolso_registrado: isCajaSalida,
            id_movimiento_caja: movKey,
            autorizado_por: authorizer.nombre_completo,
            creado_por: cajeroNombre,
            estado: 'Activo'
          };

          await update(ref(rtdb), updates);
          if (isCajaSalida && activeTurno?.id) {
            await recalculateTurnoTotals(activeTurno.id);
          }
          await logPosSupervisorAudit({
            accion: `DEUDA_EMPLEADO_${empDeudaForm.tipo.toUpperCase()}`,
            detalle: `${empName}: ${cleanMotivo} (${isCajaSalida ? 'Descontado de Caja POS' : 'Sin salida'})`,
            sucursal: activeTurno?.sucursal || sucursal,
            cajero: cajeroNombre,
            autorizadoPor: authorizer,
            referencia: deudaKey,
            monto
          });

          toast.success(`${empDeudaForm.tipo} registrado para ${empName} (Aut: ${authorizer.nombre_completo})`, { id: toastId });
          setEmpDeudaForm({
            id_empleado: '',
            tipo: 'Adelanto',
            monto_total: '',
            cuota_por_pago: '',
            motivo: '',
            origen_desembolso: activeTurno?.id ? 'caja_pos' : 'sin_desembolso'
          });
        } catch (err) {
          toast.error('Error al registrar deuda: ' + err.message, { id: toastId });
        } finally {
          setSubmitting(false);
        }
      }
    );
  };

  const handleSaveCliDeuda = (e) => {
    e.preventDefault();
    const monto = Number(cliDeudaForm.monto_total);
    if (!cliDeudaForm.id_cliente) return toast.error('Selecciona el cliente.');
    if (!monto || monto <= 0) return toast.error('El monto debe ser mayor a 0.');

    const cliObj = clientes.find((c) => c.id === cliDeudaForm.id_cliente);
    const cliName = cliObj?.nombre || 'Cliente';

    requireSupervisorAuth(
      'Autorizar Deuda Manual CxC',
      `Se registrará una Cuenta por Cobrar manual por C$ ${monto.toFixed(2)} para el cliente ${cliName} (sin alterar inventario).`,
      async (authorizer) => {
        setSubmitting(true);
        const toastId = toast.loading('Registrando cuenta por cobrar...');
        try {
          const folio = cliDeudaForm.numero_factura.trim() || `MAN-CXC-${Date.now().toString().slice(-4)}`;
          const nowIso = new Date().toISOString();
          const cxcRef = push(ref(rtdb, 'cxc'));
          await set(cxcRef, {
            id_cliente: cliDeudaForm.id_cliente,
            nombre_cliente: cliName,
            numero_factura: folio,
            concepto: cliDeudaForm.concepto.trim() || 'Deuda manual registrada desde Caja POS',
            fecha_emision: nowIso,
            fecha_vencimiento: cliDeudaForm.fecha_vencimiento
              ? new Date(`${cliDeudaForm.fecha_vencimiento}T12:00:00`).toISOString()
              : '',
            monto_total: monto,
            saldo_pendiente: monto,
            estado: 'Pendiente',
            sucursal: sucursal || 'SUC-01',
            origen: 'manual_pos',
            es_manual: true,
            creado_por: cajeroNombre,
            autorizado_por: authorizer.nombre_completo
          });
          await logPosSupervisorAudit({
            accion: 'DEUDA_MANUAL_CXC_POS',
            detalle: `${cliName} - ${folio}: ${cliDeudaForm.concepto.trim() || 'Deuda manual POS'}`,
            sucursal,
            cajero: cajeroNombre,
            autorizadoPor: authorizer,
            referencia: folio,
            monto
          });
          toast.success(`Deuda CxC ${folio} registrada para ${cliName} (Aut: ${authorizer.nombre_completo})`, { id: toastId });
          setCliDeudaForm({
            id_cliente: '',
            numero_factura: '',
            concepto: '',
            monto_total: '',
            fecha_vencimiento: ''
          });
        } catch (err) {
          toast.error('Error al registrar CxC: ' + err.message, { id: toastId });
        } finally {
          setSubmitting(false);
        }
      }
    );
  };

  if (!isOpen) return null;

  return (
    <>
      <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-2 sm:p-4 backdrop-blur-sm animate-in fade-in">
        <div className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-5xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
          {/* CABECERA */}
          <div className="p-4 sm:p-5 bg-slate-900 text-white flex items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-sky-500/20 border border-sky-400/30 text-sky-300 flex items-center justify-center shrink-0">
                <Receipt size={20} />
              </div>
              <div className="min-w-0">
                <h2 className="font-black text-base sm:text-lg leading-tight truncate">
                  Operaciones Directas de Caja POS
                </h2>
                <p className="text-[11px] text-slate-300 flex items-center gap-1.5 flex-wrap">
                  <span>{formatSucursalLabel(sucursal, sucursalesList)}</span>
                  <span>•</span>
                  {isPrivilegedUser ? (
                    <span className="text-emerald-300 font-bold flex items-center gap-1">
                      <ShieldCheck size={12} /> Acceso directo ({user?.rol})
                    </span>
                  ) : (
                    <span className="text-amber-300 font-bold flex items-center gap-1">
                      <ShieldCheck size={12} /> Requiere contraseña de Admin/SuperAdmin
                    </span>
                  )}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl hover:bg-white/10 transition-colors cursor-pointer shrink-0"
            >
              <X size={20} />
            </button>
          </div>

          {/* PESTAÑAS */}
          <div className="px-4 pt-3 bg-gray-50 border-b border-gray-200 flex gap-2 overflow-x-auto shrink-0">
            <button
              type="button"
              onClick={() => { setActiveTab('facturas'); setReturningSale(null); }}
              className={`px-4 py-2.5 rounded-t-xl text-xs sm:text-sm font-bold flex items-center gap-1.5 border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === 'facturas'
                  ? 'border-blue-600 text-blue-700 bg-white'
                  : 'border-transparent text-gray-500 hover:text-gray-800'
              }`}
            >
              <RotateCcw size={15} />
              Facturas, Devoluciones y Anulaciones
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('deudas')}
              className={`px-4 py-2.5 rounded-t-xl text-xs sm:text-sm font-bold flex items-center gap-1.5 border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === 'deudas'
                  ? 'border-purple-600 text-purple-700 bg-white'
                  : 'border-transparent text-gray-500 hover:text-gray-800'
              }`}
            >
              <HandCoins size={15} />
              Registrar Deuda / Adelanto Manual
            </button>
          </div>

          {/* CUERPO */}
          <div className="p-4 sm:p-5 overflow-y-auto flex-1 bg-gray-50/40">
            {activeTab === 'facturas' && (
              returningSale ? (
                /* PANEL DE DEVOLUCIÓN DE PRODUCTOS */
                <form onSubmit={handleConfirmReturn} className="space-y-4 bg-white p-4 sm:p-5 rounded-2xl border border-amber-200 shadow-sm">
                  <div className="flex items-start justify-between gap-3 border-b border-gray-100 pb-3">
                    <div>
                      <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase bg-amber-100 text-amber-800 px-2 py-0.5 rounded-full">
                        <RotateCcw size={11} /> Devolución de Productos
                      </span>
                      <h3 className="font-black text-base text-gray-800 mt-1">
                        Factura {returningSale.numero_factura || returningSale.id}
                      </h3>
                      <p className="text-xs text-gray-500">
                        Cliente: <strong>{returningSale.nombre_empleado_deudor || returningSale.nombre_cliente || 'Mostrador'}</strong> • Método original: <strong>{returningSale.metodo_pago || 'Efectivo'}</strong>
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setReturningSale(null)}
                      className="text-xs font-bold text-gray-500 hover:text-gray-800 px-3 py-1.5 rounded-lg bg-gray-100 hover:bg-gray-200 cursor-pointer"
                    >
                      ← Volver a lista
                    </button>
                  </div>

                  {/* Lista de productos para devolver */}
                  <div className="space-y-2">
                    <label className="block text-xs font-bold text-gray-600 uppercase">
                      Selecciona cantidades a devolver
                    </label>
                    {(returningSale.items || []).map((it, idx) => {
                      const origQty = Number(it.cantidad ?? it.qty ?? 0);
                      const alreadyDev = Number(it.cantidad_devuelta || 0);
                      const avail = Math.max(0, Math.round((origQty - alreadyDev) * 1000) / 1000);
                      const lineSub =
                        it.subtotal !== undefined && it.subtotal !== null
                          ? Number(it.subtotal)
                          : Math.max(0, origQty * Number(it.precio_unitario ?? it.price ?? 0) - Number(it.descuento || 0));
                      const unitNet = origQty > 0 ? lineSub / origQty : Number(it.precio_unitario ?? it.price ?? 0);

                      return (
                        <div key={idx} className={`p-3 rounded-xl border flex flex-wrap items-center justify-between gap-3 ${avail === 0 ? 'bg-gray-50 border-gray-200 opacity-60' : 'bg-white border-gray-200'}`}>
                          <div className="min-w-0 flex-1">
                            <div className="font-bold text-sm text-gray-800">
                              {it.name || it.nombre || 'Artículo'}
                              {it.type === 'servicio' && <span className="ml-1.5 text-[10px] bg-indigo-50 text-indigo-700 px-1.5 py-0.5 rounded font-bold">Servicio</span>}
                            </div>
                            {it.detalle_servicio && (
                              <div className="text-[11px] text-indigo-700 italic mt-0.5 leading-snug">
                                Detalle: {it.detalle_servicio}
                              </div>
                            )}
                            <div className="text-xs text-gray-500">
                              Vendido: <strong>{origQty}</strong> • Ya devuelto: <strong>{alreadyDev}</strong> • Disponible: <strong className="text-blue-700">{avail}</strong> • Unitario neto: C$ {unitNet.toFixed(2)}
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-bold text-gray-500">Devolver:</span>
                            <input
                              type="number"
                              min="0"
                              max={avail}
                              step="any"
                              disabled={avail === 0}
                              value={returnQuantities[idx] ?? 0}
                              onChange={(e) => {
                                const val = Math.min(avail, Math.max(0, Number(e.target.value) || 0));
                                setReturnQuantities((prev) => ({ ...prev, [idx]: val }));
                              }}
                              className="w-20 border border-gray-300 rounded-lg px-2 py-1.5 text-sm font-black text-center outline-none focus:ring-2 focus:ring-amber-500"
                            />
                            {avail > 0 && (
                              <button
                                type="button"
                                onClick={() => setReturnQuantities((prev) => ({ ...prev, [idx]: avail }))}
                                className="text-[11px] font-bold text-blue-600 hover:underline cursor-pointer"
                              >
                                Todo
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Condición del producto */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => setReturnCondition('buen_estado')}
                      className={`p-3 rounded-xl border-2 text-left transition-all cursor-pointer ${
                        returnCondition === 'buen_estado'
                          ? 'border-emerald-500 bg-emerald-50 text-emerald-900'
                          : 'border-gray-200 bg-white text-gray-600 hover:bg-gray-50'
                      }`}
                    >
                      <div className="font-black text-xs flex items-center gap-1.5">
                        <PackageCheck size={16} className="text-emerald-600" />
                        Buen estado (No le sirvió)
                      </div>
                      <p className="text-[11px] mt-1 opacity-80">
                        Reingresa automáticamente al stock vendible y registra entrada en Kardex.
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setReturnCondition('danado')}
                      className={`p-3 rounded-xl border-2 text-left transition-all cursor-pointer ${
                        returnCondition === 'danado'
                          ? 'border-rose-500 bg-rose-50 text-rose-900'
                          : 'border-gray-200 bg-white text-gray-600 hover:bg-gray-50'
                      }`}
                    >
                      <div className="font-black text-xs flex items-center gap-1.5">
                        <PackageX size={16} className="text-rose-600" />
                        Dañado / Garantía (Merma)
                      </div>
                      <p className="text-[11px] mt-1 opacity-80">
                        NO reingresa al inventario vendible. Deja constancia de garantía en Kardex.
                      </p>
                    </button>
                  </div>

                  {/* Método de reembolso y motivo */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-bold text-gray-600 uppercase mb-1">
                        ¿Cómo se compensa / reembolsa?
                      </label>
                      <select
                        value={returnRefundMethod}
                        onChange={(e) => setReturnRefundMethod(e.target.value)}
                        className="w-full border border-gray-300 rounded-xl p-2.5 text-sm font-bold bg-gray-50 outline-none focus:ring-2 focus:ring-amber-500"
                      >
                        <option value="caja_pos" disabled={!activeTurno?.id}>
                          Reembolso en Efectivo desde Caja POS {activeTurno?.id ? `(${activeTurno.numero_turno})` : '(Caja cerrada)'}
                        </option>
                        {(returningSale.metodo_pago === 'Crédito' || returningSale.metodo_pago === 'Crédito Empleado') && (
                          <option value="descontar_credito">
                            Descontar de Deuda ({returningSale.metodo_pago})
                          </option>
                        )}
                        <option value="sin_salida">
                          Solo cambio / Nota de crédito (Sin salida de efectivo)
                        </option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-gray-600 uppercase mb-1">
                        Motivo de la devolución *
                      </label>
                      <input
                        type="text"
                        required
                        value={returnMotivo}
                        onChange={(e) => setReturnMotivo(e.target.value)}
                        placeholder="Ej. Medida equivocada, defecto de fábrica..."
                        className="w-full border border-gray-300 rounded-xl p-2.5 text-sm outline-none focus:ring-2 focus:ring-amber-500"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-gray-100">
                    <div>
                      <span className="text-[11px] uppercase font-bold text-gray-400 block">Total a Devolver</span>
                      <span className="text-xl font-black text-amber-700">
                        C$ {estimatedReturnTotal.toLocaleString('es-NI', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </span>
                    </div>
                    <button
                      type="submit"
                      disabled={submitting || estimatedReturnTotal <= 0}
                      className="bg-amber-600 hover:bg-amber-700 disabled:bg-gray-300 text-white px-5 py-2.5 rounded-xl text-sm font-black flex items-center gap-2 shadow-sm cursor-pointer"
                    >
                      <ShieldCheck size={17} />
                      {submitting ? 'Procesando...' : isPrivilegedUser ? 'Confirmar Devolución' : 'Autorizar y Devolver'}
                    </button>
                  </div>
                </form>
              ) : (
                /* LISTA DE FACTURAS */
                <div className="space-y-3">
                  <div className="flex flex-col sm:flex-row gap-2.5">
                    <div className="relative flex-1">
                      <Search size={16} className="absolute left-3 top-2.5 text-gray-400" />
                      <input
                        type="text"
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        placeholder="Buscar por # factura, cliente, empleado o producto..."
                        className="w-full pl-9 pr-3 py-2 border border-gray-200 rounded-xl text-sm bg-white outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                    <select
                      value={scope}
                      onChange={(e) => setScope(e.target.value)}
                      className="border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold text-gray-700 bg-white outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      {activeTurno?.id && <option value="turno">Este turno ({activeTurno.numero_turno})</option>}
                      <option value="hoy">Hoy (Esta sucursal)</option>
                      <option value="7dias">Últimos 7 días</option>
                      <option value="todas">Todas (Esta sucursal)</option>
                    </select>
                  </div>

                  {loadingVentas ? (
                    <div className="p-8 text-center text-gray-400 text-sm">Cargando facturas...</div>
                  ) : filteredVentas.length === 0 ? (
                    <div className="p-8 text-center text-gray-400 text-sm bg-white rounded-2xl border border-gray-100">
                      No se encontraron facturas para este filtro.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {filteredVentas.map((v) => {
                        const itemsTxt = Array.isArray(v.items)
                          ? v.items.map((i) => `${i.cantidad ?? i.qty ?? 1}x ${i.name || i.nombre || 'Art.'}${i.detalle_servicio ? ` (${i.detalle_servicio})` : ''}`).join(', ')
                          : '';
                        return (
                          <div key={v.id} className="bg-white rounded-xl border border-gray-200 p-3 hover:border-blue-300 transition-colors flex flex-col md:flex-row md:items-center justify-between gap-3">
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-mono font-black text-xs bg-blue-50 text-blue-700 border border-blue-100 px-2 py-0.5 rounded">
                                  {v.numero_factura || v.id}
                                </span>
                                <span className="text-xs font-bold text-gray-800 truncate">
                                  {v.nombre_empleado_deudor || v.nombre_cliente || 'CLIENTE DE MOSTRADOR'}
                                </span>
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-gray-100 text-gray-600">
                                  {v.metodo_pago || 'Efectivo'}
                                </span>
                                <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 uppercase">
                                  {formatSucursalShort(v.sucursal, sucursalesList)}
                                </span>
                                {Number(v.total_devuelto || 0) > 0 && (
                                  <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                                    Devuelto: C$ {Number(v.total_devuelto).toFixed(2)}
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-gray-500 flex items-center gap-2 flex-wrap">
                                <span>{v.fecha ? formatDateTimeNI(v.fecha) : '-'}</span>
                                <span>•</span>
                                <span>Cajero: <strong>{v.cajero || 'POS'}</strong></span>
                                {itemsTxt && (
                                  <>
                                    <span>•</span>
                                    <span className="truncate max-w-md" title={itemsTxt}>{itemsTxt}</span>
                                  </>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center gap-2 flex-wrap shrink-0">
                              <span className="font-black text-sm text-gray-900 mr-1">
                                C$ {Number(v.total || 0).toLocaleString('es-NI', { minimumFractionDigits: 2 })}
                              </span>
                              <button
                                type="button"
                                onClick={() => onReprintSale && onReprintSale(v)}
                                className="px-2.5 py-1.5 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-bold flex items-center gap-1 cursor-pointer"
                                title="Reimprimir ticket"
                              >
                                <Printer size={13} /> Ticket
                              </button>
                              <button
                                type="button"
                                onClick={() => openReturnPanel(v)}
                                className="px-2.5 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-xs font-bold flex items-center gap-1 cursor-pointer"
                                title="Devolver uno o más productos"
                              >
                                <RotateCcw size={13} /> Devolver
                              </button>
                              <button
                                type="button"
                                disabled={submitting}
                                onClick={() => handleVoidSale(v)}
                                className="px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold flex items-center gap-1 cursor-pointer"
                                title="Anular y eliminar factura completa (duplicada o errónea)"
                              >
                                <Trash2 size={13} /> Anular
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )
            )}

            {activeTab === 'deudas' && (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-2.5 max-w-md">
                  <button
                    type="button"
                    onClick={() => setDeudaTarget('empleado')}
                    className={`p-3 rounded-xl border-2 text-xs font-black flex items-center justify-center gap-2 transition-all cursor-pointer ${
                      deudaTarget === 'empleado'
                        ? 'border-purple-600 bg-purple-50 text-purple-800'
                        : 'border-gray-200 bg-white text-gray-500 hover:bg-gray-50'
                    }`}
                  >
                    <Users size={16} />
                    Empleado (RRHH)
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeudaTarget('cliente')}
                    className={`p-3 rounded-xl border-2 text-xs font-black flex items-center justify-center gap-2 transition-all cursor-pointer ${
                      deudaTarget === 'cliente'
                        ? 'border-blue-600 bg-blue-50 text-blue-800'
                        : 'border-gray-200 bg-white text-gray-500 hover:bg-gray-50'
                    }`}
                  >
                    <Wallet size={16} />
                    Cliente (CxC)
                  </button>
                </div>

                {deudaTarget === 'empleado' ? (
                  <form onSubmit={handleSaveEmpDeuda} className="bg-white p-4 sm:p-5 rounded-2xl border border-purple-200 space-y-4 shadow-sm">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div>
                        <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Empleado *</label>
                        <select
                          required
                          value={empDeudaForm.id_empleado}
                          onChange={(e) => setEmpDeudaForm((p) => ({ ...p, id_empleado: e.target.value }))}
                          className="w-full border border-gray-300 rounded-xl p-2.5 text-sm font-bold bg-gray-50 outline-none focus:ring-2 focus:ring-purple-500"
                        >
                          <option value="">Seleccionar colaborador...</option>
                          {empleados.map((emp) => (
                            <option key={emp.id} value={emp.id}>
                              {emp.nombre_completo} ({emp.funcion || 'Personal'})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Tipo *</label>
                        <select
                          value={empDeudaForm.tipo}
                          onChange={(e) => setEmpDeudaForm((p) => ({ ...p, tipo: e.target.value }))}
                          className="w-full border border-gray-300 rounded-xl p-2.5 text-sm font-bold bg-gray-50 outline-none focus:ring-2 focus:ring-purple-500"
                        >
                          <option value="Adelanto">Adelanto de Salario</option>
                          <option value="Préstamo">Préstamo en Efectivo</option>
                          <option value="Crédito">Crédito / Deuda Manual</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Monto Total (C$) *</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          required
                          value={empDeudaForm.monto_total}
                          onChange={(e) => setEmpDeudaForm((p) => ({ ...p, monto_total: e.target.value }))}
                          placeholder="0.00"
                          className="w-full border border-gray-300 rounded-xl p-2.5 text-sm font-black outline-none focus:ring-2 focus:ring-purple-500"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Cuota por pago (opcional)</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          value={empDeudaForm.cuota_por_pago}
                          onChange={(e) => setEmpDeudaForm((p) => ({ ...p, cuota_por_pago: e.target.value }))}
                          placeholder="Igual al total si se deja vacío"
                          className="w-full border border-gray-300 rounded-xl p-2.5 text-sm outline-none focus:ring-2 focus:ring-purple-500"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-gray-600 uppercase mb-1">¿De dónde sale el dinero?</label>
                      <select
                        value={empDeudaForm.origen_desembolso}
                        onChange={(e) => setEmpDeudaForm((p) => ({ ...p, origen_desembolso: e.target.value }))}
                        className="w-full border border-gray-300 rounded-xl p-2.5 text-sm font-bold bg-gray-50 outline-none focus:ring-2 focus:ring-purple-500"
                      >
                        <option value="caja_pos" disabled={!activeTurno?.id}>
                          Descontar ahora de Caja POS {activeTurno?.id ? `(${activeTurno.numero_turno})` : '(Caja cerrada)'}
                        </option>
                        <option value="sin_desembolso">
                          Sin salida de efectivo hoy (solo registrar deuda histórica / ajuste)
                        </option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Motivo / Detalle</label>
                      <input
                        type="text"
                        value={empDeudaForm.motivo}
                        onChange={(e) => setEmpDeudaForm((p) => ({ ...p, motivo: e.target.value }))}
                        placeholder="Ej. Adelanto de quincena, saldo anotado en cuaderno..."
                        className="w-full border border-gray-300 rounded-xl p-2.5 text-sm outline-none focus:ring-2 focus:ring-purple-500"
                      />
                    </div>

                    <div className="flex justify-end pt-2 border-t border-gray-100">
                      <button
                        type="submit"
                        disabled={submitting}
                        className="bg-purple-600 hover:bg-purple-700 disabled:bg-purple-300 text-white px-5 py-2.5 rounded-xl text-sm font-black flex items-center gap-2 shadow-sm cursor-pointer"
                      >
                        <CheckCircle2 size={16} />
                        {isPrivilegedUser ? 'Registrar en RRHH y Caja' : 'Autorizar y Registrar'}
                      </button>
                    </div>
                  </form>
                ) : (
                  <form onSubmit={handleSaveCliDeuda} className="bg-white p-4 sm:p-5 rounded-2xl border border-blue-200 space-y-4 shadow-sm">
                    <div className="p-2.5 bg-blue-50 border border-blue-100 rounded-xl text-xs text-blue-800 flex items-center gap-2">
                      <AlertTriangle size={14} className="shrink-0" />
                      <span>Registra una deuda manual / saldo de cuaderno en Cuentas por Cobrar sin descontar inventario.</span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div>
                        <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Cliente *</label>
                        <select
                          required
                          value={cliDeudaForm.id_cliente}
                          onChange={(e) => setCliDeudaForm((p) => ({ ...p, id_cliente: e.target.value }))}
                          className="w-full border border-gray-300 rounded-xl p-2.5 text-sm font-bold bg-gray-50 outline-none focus:ring-2 focus:ring-blue-500"
                        >
                          <option value="">Seleccionar cliente...</option>
                          {clientes.map((c) => (
                            <option key={c.id} value={c.id}>{c.nombre}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Monto Total (C$) *</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          required
                          value={cliDeudaForm.monto_total}
                          onChange={(e) => setCliDeudaForm((p) => ({ ...p, monto_total: e.target.value }))}
                          placeholder="0.00"
                          className="w-full border border-gray-300 rounded-xl p-2.5 text-sm font-black outline-none focus:ring-2 focus:ring-blue-500"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Folio / Referencia (opcional)</label>
                        <input
                          type="text"
                          value={cliDeudaForm.numero_factura}
                          onChange={(e) => setCliDeudaForm((p) => ({ ...p, numero_factura: e.target.value }))}
                          placeholder="Auto (MAN-CXC-...)"
                          className="w-full border border-gray-300 rounded-xl p-2.5 text-sm outline-none focus:ring-2 focus:ring-blue-500"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Fecha vencimiento (opcional)</label>
                        <input
                          type="date"
                          value={cliDeudaForm.fecha_vencimiento}
                          onChange={(e) => setCliDeudaForm((p) => ({ ...p, fecha_vencimiento: e.target.value }))}
                          className="w-full border border-gray-300 rounded-xl p-2.5 text-sm outline-none focus:ring-2 focus:ring-blue-500"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Concepto / Detalle</label>
                      <input
                        type="text"
                        value={cliDeudaForm.concepto}
                        onChange={(e) => setCliDeudaForm((p) => ({ ...p, concepto: e.target.value }))}
                        placeholder="Ej. Saldo pendiente de cuaderno, repuestos anteriores..."
                        className="w-full border border-gray-300 rounded-xl p-2.5 text-sm outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>

                    <div className="flex justify-end pt-2 border-t border-gray-100">
                      <button
                        type="submit"
                        disabled={submitting}
                        className="bg-blue-600 hover:bg-blue-700 disabled:bg-blue-300 text-white px-5 py-2.5 rounded-xl text-sm font-black flex items-center gap-2 shadow-sm cursor-pointer"
                      >
                        <CheckCircle2 size={16} />
                        {isPrivilegedUser ? 'Registrar Cuenta por Cobrar' : 'Autorizar y Registrar CxC'}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      <SupervisorAuthModal
        isOpen={!!authModal}
        actionTitle={authModal?.title}
        actionDescription={authModal?.description}
        onClose={() => setAuthModal(null)}
        onAuthorized={(authorizer) => {
          const cb = authModal?.callback;
          setAuthModal(null);
          if (cb) cb(authorizer);
        }}
      />
    </>
  );
}
