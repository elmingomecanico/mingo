import React, { useState, useEffect } from 'react';
import { ref, onValue, set, push, update, remove, runTransaction } from 'firebase/database';
import { rtdb } from '../firebase';
import {
  Wallet, Search, DollarSign, CheckCircle2, AlertCircle, Plus, BookOpen, Edit2, Trash2, UserPlus, User, Landmark,
  ChevronDown, ChevronUp, Users, List, Download
} from 'lucide-react';
import { exportToCSV, computeAgingSummary, getAgingBucketKey, AGING_BUCKETS_META } from '../utils/exportUtils';
import toast from 'react-hot-toast';
import { useAuth } from '../context/AuthContext';
import { useConfirm } from '../context/ConfirmContext';
import { logSystemAudit } from '../utils/integrityService';
import { recalculateTurnoTotals, getSelectableTurnos, payCustomerCxCGroup } from '../utils/cashTurnoService';
import { normPersonText } from '../utils/clientEmployeeMatch';
import TokenizedSearchSelect from '../components/TokenizedSearchSelect';
import {
  getLocalDateKey, getOffsetDateKey, getDocBranch, matchesDateFilter, getPeriodLabel, formatSucursalLabel, formatDateNI
} from '../utils/dateUtils';
import ModuleStatusBar from '../components/ui/ModuleStatusBar';

const toLocalNoonIso = (dateStr) => {
  if (!dateStr) return new Date().toISOString();
  if (dateStr.includes('T')) return dateStr;
  return new Date(`${dateStr}T12:00:00`).toISOString();
};

const toDateInputValue = (isoStr) => {
  if (!isoStr) return '';
  return getLocalDateKey(isoStr);
};

export default function CxC() {
  const { user, sucursalActiva } = useAuth();
  const { confirmWithReason } = useConfirm();
  const isAdminOrSuper = user?.rol === 'SuperAdmin' || user?.rol === 'Administrador';
  const [cxcList, setCxcList] = useState([]);
  const [ventasMap, setVentasMap] = useState({});
  const [clientesMap, setClientesMap] = useState({});
  const [clientesList, setClientesList] = useState([]);
  const [sucursalesList, setSucursalesList] = useState([]);
  const [turnosCaja, setTurnosCaja] = useState([]);
  const [cuentasBancarias, setCuentasBancarias] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filtroSucursal, setFiltroSucursal] = useState('Todas');
  const [filtroEstado, setFiltroEstado] = useState('Todos'); // 'Todos' | 'Pendiente' | 'Vencida' | 'Pagado'
  const [filtroAging, setFiltroAging] = useState('todos');
  const [filtroOrigen, setFiltroOrigen] = useState('Todos'); // 'Todos' | 'sistema' | 'cuaderno'
  const [filtroPeriodo, setFiltroPeriodo] = useState('todo');
  const [fechaEspecifica, setFechaEspecifica] = useState(() => getLocalDateKey());
  const [fechaDesde, setFechaDesde] = useState(() => getOffsetDateKey(-6));
  const [fechaHasta, setFechaHasta] = useState(() => getLocalDateKey());
  const [vistaMode, setVistaMode] = useState('clientes'); // 'clientes' | 'facturas'
  const [expandedClientes, setExpandedClientes] = useState({});

  // Modal de Abono (individual o consolidado por cliente)
  const [abonoModal, setAbonoModal] = useState(null);
  const [abonoGroupModal, setAbonoGroupModal] = useState(null);
  const [abonoSubmitting, setAbonoSubmitting] = useState(false);
  const [montoAbono, setMontoAbono] = useState('');
  const [metodoPagoAbono, setMetodoPagoAbono] = useState('Efectivo');
  const [destinoEfectivoAbono, setDestinoEfectivoAbono] = useState('');
  const [turnoAbonoId, setTurnoAbonoId] = useState('');
  const [cuentaBancariaAbonoId, setCuentaBancariaAbonoId] = useState('');
  const [referenciaAbono, setReferenciaAbono] = useState('');
  const [observacionAbono, setObservacionAbono] = useState('');

  // Modal Crear / Editar Cuenta o Saldo Inicial (Cuaderno)
  const [isManualModalOpen, setIsManualModalOpen] = useState(false);
  const [editingCxc, setEditingCxc] = useState(null);
  const [saldoMirrorActive, setSaldoMirrorActive] = useState(true);
  const [showQuickCliente, setShowQuickCliente] = useState(false);
  const [quickClienteForm, setQuickClienteForm] = useState({ nombre: '', telefono1: '' });
  const [savingManual, setSavingManual] = useState(false);
  const [manualForm, setManualForm] = useState({
    origen: 'saldo_inicial_cuaderno',
    sucursal: sucursalActiva || 'SUC-01',
    id_cliente: '',
    numero_factura: '',
    concepto: '',
    monto_total: '',
    saldo_pendiente: '',
    fecha_emision: getLocalDateKey(),
    fecha_vencimiento: ''
  });

  useEffect(() => {
    const sucRef = ref(rtdb, 'configuracion/sucursales');
    const unsubSuc = onValue(sucRef, (snapshot) => {
      if (snapshot.exists()) {
        const val = snapshot.val();
        setSucursalesList(Object.keys(val).map(k => ({ id: k, ...val[k] })));
      } else {
        setSucursalesList([]);
      }
    });

    const clientesRef = ref(rtdb, 'clientes');
    const unsubClientes = onValue(clientesRef, (snapshot) => {
      if (snapshot.exists()) {
        const val = snapshot.val();
        const map = {};
        const list = [];
        Object.keys(val).forEach(key => {
          map[key] = val[key].nombre;
          list.push({ id: key, ...val[key] });
        });
        list.sort((a, b) => (a.nombre || '').localeCompare(b.nombre || ''));
        setClientesMap(map);
        setClientesList(list);
      } else {
        setClientesMap({});
        setClientesList([]);
      }
    });

    const cxcRef = ref(rtdb, 'cxc');
    const unsubCxc = onValue(cxcRef, (snapshot) => {
      if (snapshot.exists()) {
        const val = snapshot.val();
        const parsed = Object.keys(val).map(key => ({ id: key, ...val[key] }));
        parsed.sort((a, b) => {
          if (a.estado === 'Pendiente' && b.estado === 'Pagado') return -1;
          if (a.estado === 'Pagado' && b.estado === 'Pendiente') return 1;
          return new Date(b.fecha_emision || 0) - new Date(a.fecha_emision || 0);
        });
        setCxcList(parsed);
      } else {
        setCxcList([]);
      }
      setLoading(false);
    });

    const ventasRef = ref(rtdb, 'ventas');
    const unsubVentas = onValue(ventasRef, (snapshot) => {
      if (snapshot.exists()) {
        setVentasMap(snapshot.val() || {});
      } else {
        setVentasMap({});
      }
    });

    const unsubTurnos = onValue(ref(rtdb, 'turnos_caja'), (snapshot) => {
      if (snapshot.exists()) {
        setTurnosCaja(Object.entries(snapshot.val()).map(([id, v]) => ({ id, ...v })));
      } else {
        setTurnosCaja([]);
      }
    });

    const unsubBancos = onValue(ref(rtdb, 'cuentas_bancarias'), (snapshot) => {
      if (snapshot.exists()) {
        setCuentasBancarias(
          Object.entries(snapshot.val())
            .map(([id, v]) => ({ id, ...v }))
            .filter(c => c && c.estado !== 'Inactiva')
        );
      } else {
        setCuentasBancarias([]);
      }
    });

    return () => { unsubSuc(); unsubClientes(); unsubCxc(); unsubVentas(); unsubTurnos(); unsubBancos(); };
  }, []);

  const openCreateManualModal = () => {
    setEditingCxc(null);
    setSaldoMirrorActive(true);
    setShowQuickCliente(false);
    setQuickClienteForm({ nombre: '', telefono1: '' });
    setManualForm({
      origen: 'saldo_inicial_cuaderno',
      sucursal: sucursalActiva || 'SUC-01',
      id_cliente: '',
      numero_factura: '',
      concepto: '',
      monto_total: '',
      saldo_pendiente: '',
      fecha_emision: getLocalDateKey(),
      fecha_vencimiento: ''
    });
    setIsManualModalOpen(true);
  };

  const openEditManualModal = (cxc) => {
    setEditingCxc(cxc);
    setSaldoMirrorActive(false);
    setShowQuickCliente(false);
    setQuickClienteForm({ nombre: '', telefono1: '' });
    setManualForm({
      origen: cxc.es_saldo_inicial || cxc.origen === 'saldo_inicial_cuaderno' ? 'saldo_inicial_cuaderno' : 'manual',
      sucursal: getDocBranch(cxc),
      id_cliente: cxc.id_cliente || '',
      numero_factura: cxc.numero_factura || '',
      concepto: cxc.concepto || '',
      monto_total: String(cxc.monto_total ?? ''),
      saldo_pendiente: String(cxc.saldo_pendiente ?? ''),
      fecha_emision: toDateInputValue(cxc.fecha_emision) || getLocalDateKey(),
      fecha_vencimiento: toDateInputValue(cxc.fecha_vencimiento)
    });
    setIsManualModalOpen(true);
  };

  const handleQuickCreateCliente = async () => {
    if (!quickClienteForm.nombre.trim()) {
      return toast.error('Ingresa el nombre del cliente');
    }
    try {
      const cliRef = push(ref(rtdb, 'clientes'));
      await set(cliRef, {
        nombre: quickClienteForm.nombre.trim(),
        telefono1: quickClienteForm.telefono1.trim(),
        credito_habilitado: true,
        limite_credito: 0,
        descuento_fijo: 0,
        tipo_cliente: 'Regular',
        fecha_registro: new Date().toISOString()
      });
      setManualForm(prev => ({ ...prev, id_cliente: cliRef.key }));
      setQuickClienteForm({ nombre: '', telefono1: '' });
      setShowQuickCliente(false);
      toast.success('Cliente creado y seleccionado');
    } catch (err) {
      toast.error('Error al crear cliente: ' + err.message);
    }
  };

  const handleSaveManualCxc = async (e) => {
    e.preventDefault();
    if (savingManual) return;
    if (!manualForm.id_cliente) {
      return toast.error('Selecciona o crea un cliente primero');
    }
    const montoTotal = Number(manualForm.monto_total);
    const saldoPend = Number(manualForm.saldo_pendiente);
    if (!montoTotal || montoTotal <= 0) {
      return toast.error('El monto original debe ser mayor a 0');
    }
    if (Number.isNaN(saldoPend) || saldoPend < 0 || saldoPend > montoTotal) {
      return toast.error('El saldo pendiente debe estar entre 0 y el monto original');
    }

    setSavingManual(true);
    try {
      const esSaldoInicial = manualForm.origen === 'saldo_inicial_cuaderno';
      const folio = manualForm.numero_factura.trim()
        || (esSaldoInicial
          ? `CUAD-CXC-${Date.now().toString().slice(-4)}`
          : `MAN-CXC-${Date.now().toString().slice(-4)}`);
      const nombreCliente = clientesMap[manualForm.id_cliente]
        || clientesList.find(c => c.id === manualForm.id_cliente)?.nombre
        || 'Cliente';

      const payload = {
        id_cliente: manualForm.id_cliente,
        nombre_cliente: nombreCliente,
        numero_factura: folio,
        concepto: manualForm.concepto.trim() || (esSaldoInicial ? 'Saldo inicial trasladado de cuaderno' : 'Cuenta por cobrar manual'),
        fecha_emision: toLocalNoonIso(manualForm.fecha_emision),
        fecha_vencimiento: manualForm.fecha_vencimiento ? toLocalNoonIso(manualForm.fecha_vencimiento) : '',
        monto_total: montoTotal,
        saldo_pendiente: saldoPend,
        sucursal: manualForm.sucursal || sucursalActiva || 'SUC-01',
        estado: saldoPend <= 0 ? 'Pagado' : 'Pendiente',
        origen: manualForm.origen,
        es_saldo_inicial: esSaldoInicial,
        es_manual: true
      };

      if (editingCxc) {
        await update(ref(rtdb, `cxc/${editingCxc.id}`), {
          ...payload,
          actualizado_por: user?.nombre_completo || 'Administración',
          fecha_actualizacion: new Date().toISOString()
        });
        toast.success('Cuenta por cobrar actualizada correctamente');
      } else {
        const cxcRef = push(ref(rtdb, 'cxc'));
        await set(cxcRef, {
          ...payload,
          creado_por: user?.nombre_completo || 'Administración',
          fecha_registro: new Date().toISOString()
        });
        toast.success('Cuenta del cuaderno / saldo inicial registrada sin alterar inventario');
      }

      setIsManualModalOpen(false);
      setEditingCxc(null);
    } catch (error) {
      toast.error('Error al guardar cuenta: ' + error.message);
    } finally {
      setSavingManual(false);
    }
  };

  const handleDeleteManualCxc = async (cxc) => {
    if (!isAdminOrSuper) {
      return toast.error('Solo un Administrador o SuperAdmin puede eliminar cuentas por cobrar manuales.');
    }
    const hasAbonos =
      (Array.isArray(cxc.historial_abonos) && cxc.historial_abonos.length > 0) ||
      Number(cxc.saldo_pendiente) < Number(cxc.monto_total) - 0.01;
    if (hasAbonos) {
      return toast.error('No se puede eliminar esta CxC porque ya tiene abonos registrados.', { duration: 5000 });
    }
    const motivo = await confirmWithReason({
      title: '¿Eliminar Cuenta por Cobrar?',
      message: `¿Seguro que deseas eliminar el registro "${cxc.numero_factura}" (${clientesMap[cxc.id_cliente] || cxc.nombre_cliente || 'Cliente'}) por C$ ${Number(cxc.saldo_pendiente || 0).toFixed(2)}? Quedará registrado en Auditoría.`,
      confirmText: 'Sí, Eliminar',
      cancelText: 'Cancelar',
      isDanger: true,
      reasonLabel: 'Motivo obligatorio de eliminación'
    });
    if (!motivo) return;
    try {
      await remove(ref(rtdb, `cxc/${cxc.id}`));
      await logSystemAudit({
        modulo: 'CxC',
        accion: 'ELIMINAR_CXC_MANUAL',
        entidadId: cxc.id,
        referencia: cxc.numero_factura || cxc.id,
        sucursal: getDocBranch(cxc),
        usuario: user?.nombre_completo || user?.usuario || 'Administrador',
        motivo,
        monto: Number(cxc.saldo_pendiente || 0),
        resumen: `CxC manual eliminada (${clientesMap[cxc.id_cliente] || cxc.nombre_cliente || 'Cliente'}).`
      });
      toast.success('Registro eliminado y auditado');
    } catch (err) {
      toast.error('Error al eliminar: ' + err.message);
    }
  };

  const handleAbonar = async (e) => {
    e.preventDefault();
    const monto = Number(montoAbono);
    if (monto <= 0) return toast.error("El abono debe ser mayor a 0");
    if (monto > abonoModal.saldo_pendiente) return toast.error("El abono no puede superar el saldo pendiente");

    const esEfectivo = metodoPagoAbono === 'Efectivo';
    const esBancario = metodoPagoAbono === 'Transferencia' || metodoPagoAbono === 'Tarjeta';

    if (esEfectivo && !destinoEfectivoAbono) {
      return toast.error('Selecciona obligatoriamente a dónde ingresa el efectivo.');
    }
    if (esEfectivo && destinoEfectivoAbono === 'caja_pos' && !turnoAbonoId) {
      return toast.error('Selecciona el turno de Caja POS donde ingresa el efectivo.');
    }
    if (esBancario && cuentasBancarias.length > 0 && !cuentaBancariaAbonoId) {
      return toast.error('Selecciona la cuenta bancaria donde ingresó el pago.');
    }

    try {
      const nowIso = new Date().toISOString();
      const docBranch = abonoModal.id_sucursal || abonoModal.sucursal || sucursalActiva || 'SUC-01';
      const clienteNombre = clientesMap[abonoModal.id_cliente] || abonoModal.nombre_cliente || 'Cliente';
      const turnoObj = esEfectivo && destinoEfectivoAbono === 'caja_pos'
        ? turnosCaja.find(t => t.id === turnoAbonoId)
        : null;
      const cuentaObj = esBancario
        ? cuentasBancarias.find(c => c.id === cuentaBancariaAbonoId)
        : null;

      const cxcRef = ref(rtdb, `cxc/${abonoModal.id}`);

      await runTransaction(cxcRef, (currentData) => {
        if (!currentData) return currentData;
        const nuevoSaldo = Math.max(0, Number(currentData.saldo_pendiente || 0) - monto);
        currentData.saldo_pendiente = Math.round(nuevoSaldo * 100) / 100;
        if (currentData.saldo_pendiente <= 0) {
          currentData.estado = 'Pagado';
        }

        if (!currentData.historial_abonos) currentData.historial_abonos = [];
        currentData.historial_abonos.push({
          fecha: nowIso,
          monto: monto,
          metodo_pago: metodoPagoAbono,
          destino_efectivo: esEfectivo ? destinoEfectivoAbono : null,
          id_turno: turnoObj ? turnoObj.id : null,
          id_cuenta_bancaria: cuentaObj ? cuentaObj.id : null,
          nombre_cuenta_bancaria: cuentaObj ? cuentaObj.alias : null,
          referencia: referenciaAbono.trim() || '',
          observacion: observacionAbono.trim() || ''
        });

        return currentData;
      });

      // Si ingresó por banco (Transferencia/Tarjeta), acreditar cuenta bancaria y registrar movimiento bancario
      if (esBancario && cuentaObj) {
        const txBank = await runTransaction(ref(rtdb, `cuentas_bancarias/${cuentaObj.id}/saldo_actual`), (cur) => {
          return Math.round(((Number(cur) || 0) + monto) * 100) / 100;
        });
        const saldoPost = Number(txBank.snapshot.val()) || monto;
        const saldoAnt = Math.round((saldoPost - monto) * 100) / 100;

        await set(push(ref(rtdb, 'movimientos_bancarios')), {
          id_cxc: abonoModal.id,
          id_cuenta: cuentaObj.id,
          nombre_cuenta: cuentaObj.alias,
          banco: cuentaObj.banco,
          moneda: cuentaObj.moneda,
          fecha: nowIso,
          tipo: 'Ingreso',
          razon_movimiento: 'Abono Cliente (CxC)',
          concepto: `Abono CxC ${abonoModal.numero_factura || ''} - ${clienteNombre}`,
          monto,
          referencia_bancaria: referenciaAbono.trim() || abonoModal.numero_factura || 'N/A',
          comprobante_relacionado: abonoModal.numero_factura || 'N/A',
          saldo_anterior: saldoAnt,
          saldo_posterior: saldoPost,
          beneficiario_o_depositante: clienteNombre,
          usuario: user?.nombre_completo || 'Caja',
          sucursal: docBranch,
          notas: observacionAbono.trim() || ''
        });
      }

      // Registrar ingreso en contabilidad (Libro Diario)
      const movRef = push(ref(rtdb, 'movimientos_contables'));
      let movCajaKey = null;

      // Si ingresó en efectivo a una Caja POS, registrarlo como 'ingreso' en el turno y recalcular cierre
      if (turnoObj) {
        movCajaKey = push(ref(rtdb, `turnos_caja/${turnoObj.id}/movimientos`)).key;
        const mcData = {
          id: movCajaKey,
          id_turno: turnoObj.id,
          numero_turno: turnoObj.numero_turno || '',
          sucursal: turnoObj.sucursal || docBranch,
          fecha: nowIso,
          sentido: 'ingreso',
          tipo: 'Abono Cliente (CxC)',
          moneda: 'NIO',
          monto,
          tipo_cambio: 1,
          monto_cordobas: monto,
          cajero: user?.nombre_completo || 'Caja',
          autorizado_por: user?.nombre_completo || 'Caja',
          recibido_por: user?.nombre_completo || 'Caja',
          pagado_por: clienteNombre,
          motivo: `Abono CxC ${abonoModal.numero_factura || ''} (${clienteNombre})${observacionAbono.trim() ? ` - ${observacionAbono.trim()}` : ''}`,
          id_cxc: abonoModal.id,
          id_movimiento_contable: movRef.key
        };
        await set(ref(rtdb, `turnos_caja/${turnoObj.id}/movimientos/${movCajaKey}`), mcData);
        await set(ref(rtdb, `movimientos_caja/${movCajaKey}`), mcData);
        await recalculateTurnoTotals(turnoObj.id);
      }

      await set(movRef, {
        fecha: nowIso,
        tipo: 'Ingreso',
        categoria: 'Cobro Cliente (CxC)',
        concepto: `Abono de cliente a ${abonoModal.es_saldo_inicial ? 'saldo cuaderno' : 'factura'} ${abonoModal.numero_factura || ''} (${clienteNombre})${observacionAbono.trim() ? ` - ${observacionAbono.trim()}` : ''}`,
        monto: monto,
        metodo_pago: metodoPagoAbono,
        origen_efectivo: esEfectivo ? destinoEfectivoAbono : null,
        id_turno: turnoObj ? turnoObj.id : null,
        id_caja: turnoObj ? (turnoObj.id_caja || null) : null,
        id_movimiento_caja: movCajaKey,
        id_cuenta_bancaria: cuentaObj ? cuentaObj.id : null,
        nombre_cuenta_bancaria: cuentaObj ? cuentaObj.alias : null,
        referencia_bancaria: referenciaAbono.trim() || null,
        id_referencia: abonoModal.id,
        numero_comprobante: referenciaAbono.trim() || abonoModal.numero_factura || '',
        beneficiario: clienteNombre,
        sucursal: docBranch,
        usuario: user?.nombre_completo || 'Caja'
      });

      toast.success(
        turnoObj
          ? `Abono registrado y sumado a ${turnoObj.numero_turno || turnoObj.codigo_caja}`
          : cuentaObj
            ? `Abono registrado y acreditado a ${cuentaObj.alias}`
            : 'Abono registrado en Caja General / Contabilidad'
      );
      setAbonoModal(null);
      setMontoAbono('');
      setMetodoPagoAbono('Efectivo');
      setDestinoEfectivoAbono('');
      setTurnoAbonoId('');
      setCuentaBancariaAbonoId('');
      setReferenciaAbono('');
      setObservacionAbono('');
    } catch (error) {
      toast.error("Error al registrar abono: " + error.message);
    }
  };

  const handleAbonarGrupo = async (e) => {
    e.preventDefault();
    if (!abonoGroupModal || abonoSubmitting) return;
    const monto = Number(montoAbono);
    if (!monto || monto <= 0) return toast.error('El abono debe ser mayor a 0');
    if (monto > Number(abonoGroupModal.totalPendiente || 0) + 0.009) {
      return toast.error('El abono no puede superar el saldo total pendiente del cliente');
    }
    const esEfectivo = metodoPagoAbono === 'Efectivo';
    const esBancario = metodoPagoAbono === 'Transferencia' || metodoPagoAbono === 'Tarjeta';
    if (esEfectivo && !destinoEfectivoAbono) {
      return toast.error('Selecciona obligatoriamente a dónde ingresa el efectivo.');
    }
    if (esEfectivo && destinoEfectivoAbono === 'caja_pos' && !turnoAbonoId) {
      return toast.error('Selecciona el turno de Caja POS donde ingresa el efectivo.');
    }
    if (esBancario && cuentasBancarias.length > 0 && !cuentaBancariaAbonoId) {
      return toast.error('Selecciona la cuenta bancaria donde ingresó el pago.');
    }

    const turnoObj = esEfectivo && destinoEfectivoAbono === 'caja_pos'
      ? turnosCaja.find(t => t.id === turnoAbonoId) || null
      : null;
    const cuentaObj = esBancario
      ? cuentasBancarias.find(c => c.id === cuentaBancariaAbonoId) || null
      : null;

    setAbonoSubmitting(true);
    const toastId = toast.loading('Aplicando abono consolidado (FIFO)...');
    try {
      const pendingItems = abonoGroupModal.items.filter(c => c.estado !== 'Pagado' && Number(c.saldo_pendiente || 0) > 0);
      const res = await payCustomerCxCGroup({
        cxcItems: pendingItems,
        clienteNombre: abonoGroupModal.clienteNombre,
        monto,
        metodoPago: metodoPagoAbono,
        destinoEfectivo: destinoEfectivoAbono,
        turnoObj,
        cuentaBancariaObj: cuentaObj,
        referencia: referenciaAbono,
        observacion: observacionAbono,
        usuario: user?.nombre_completo || user?.usuario || 'Caja',
        sucursal: abonoGroupModal.sucursales?.[0] || sucursalActiva || 'SUC-01'
      });
      toast.success(
        res.saldoRestanteCliente <= 0.009
          ? `Cuenta de ${abonoGroupModal.clienteNombre} liquidada (${res.appliedList.length} facturas)`
          : `Abono aplicado a ${res.appliedList.length} factura(s). Saldo restante: C$ ${res.saldoRestanteCliente.toFixed(2)}`,
        { id: toastId }
      );
      setAbonoGroupModal(null);
      setMontoAbono('');
      setMetodoPagoAbono('Efectivo');
      setDestinoEfectivoAbono('');
      setTurnoAbonoId('');
      setCuentaBancariaAbonoId('');
      setReferenciaAbono('');
      setObservacionAbono('');
    } catch (err) {
      toast.error('Error al registrar abono consolidado: ' + err.message, { id: toastId });
    } finally {
      setAbonoSubmitting(false);
    }
  };

  const dateFilterParams = {
    periodo: filtroPeriodo,
    fechaEspecifica,
    fechaDesde,
    fechaHasta
  };

  const cxcPreAging = cxcList.filter(c => {
    if (filtroSucursal !== 'Todas' && getDocBranch(c) !== filtroSucursal) return false;
    if (!matchesDateFilter(c.fecha_emision, dateFilterParams)) return false;

    const isCuaderno = Boolean(c.es_saldo_inicial || c.es_manual || c.origen === 'saldo_inicial_cuaderno' || c.origen === 'manual');
    if (filtroOrigen === 'cuaderno' && !isCuaderno) return false;
    if (filtroOrigen === 'sistema' && isCuaderno) return false;

    const isVencida = c.fecha_vencimiento && new Date(c.fecha_vencimiento) < new Date() && c.estado === 'Pendiente';
    if (filtroEstado === 'Pendiente' && c.estado !== 'Pendiente') return false;
    if (filtroEstado === 'Vencida' && !isVencida) return false;
    if (filtroEstado === 'Pagado' && c.estado !== 'Pagado') return false;

    if (!search.trim()) return true;
    const s = search.toLowerCase();
    const nombreCliente = clientesMap[c.id_cliente] || c.nombre_cliente || '';
    const ventaRel = c.id_factura ? ventasMap[c.id_factura] : null;
    const itemsConcepto = Array.isArray(ventaRel?.items)
      ? ventaRel.items.map(i => `${i.cantidad ?? i.qty ?? 1}x ${i.name || i.nombre || 'Art.'}${i.detalle_servicio ? ` (${i.detalle_servicio})` : ''}`).join(', ')
      : '';
    return nombreCliente.toLowerCase().includes(s) ||
           (c.numero_factura && c.numero_factura.toLowerCase().includes(s)) ||
           (c.concepto && c.concepto.toLowerCase().includes(s)) ||
           itemsConcepto.toLowerCase().includes(s);
  });

  const cxcAging = computeAgingSummary(
    cxcPreAging.filter(c => c.estado !== 'Pagado' && Number(c.saldo_pendiente || 0) > 0),
    (c) => c.fecha_vencimiento || c.fecha_emision,
    (c) => c.saldo_pendiente
  );

  const filtered = filtroAging === 'todos'
    ? cxcPreAging
    : cxcPreAging.filter(c => c.estado !== 'Pagado' && Number(c.saldo_pendiente || 0) > 0 && getAgingBucketKey(c.fecha_vencimiento || c.fecha_emision) === filtroAging);

  const pendientesFiltrados = filtered.filter(c => c.estado === 'Pendiente');
  const totalPendienteFiltrado = pendientesFiltrados.reduce((acc, curr) => acc + Number(curr.saldo_pendiente || 0), 0);
  const scopeLabel = `${formatSucursalLabel(filtroSucursal, sucursalesList)} • ${getPeriodLabel(dateFilterParams)}`;

  // Agrupación unificada por cliente
  const groupedByCliente = (() => {
    const map = new Map();
    const now = new Date();
    filtered.forEach(cxc => {
      const nombre = clientesMap[cxc.id_cliente] || cxc.nombre_cliente || 'Cliente Desconocido';
      const key = cxc.id_cliente ? `ID:${cxc.id_cliente}` : `NAME:${normPersonText(nombre)}`;
      if (!map.has(key)) {
        map.set(key, {
          key,
          clienteId: cxc.id_cliente || null,
          clienteNombre: nombre,
          sucursales: new Set(),
          items: [],
          totalOriginal: 0,
          totalPendiente: 0,
          pendientesCount: 0,
          hasVencida: false
        });
      }
      const g = map.get(key);
      g.sucursales.add(getDocBranch(cxc));
      g.items.push(cxc);
      const orig = Number(cxc.monto_total || 0);
      const pend = Number(cxc.saldo_pendiente || 0);
      g.totalOriginal += orig;
      if (cxc.estado !== 'Pagado' && pend > 0) {
        g.totalPendiente += pend;
        g.pendientesCount += 1;
        if (cxc.fecha_vencimiento && new Date(cxc.fecha_vencimiento) < now) {
          g.hasVencida = true;
        }
      }
    });

    return Array.from(map.values())
      .map(g => {
        const sortedItems = g.items.sort((a, b) => new Date(b.fecha_emision || 0) - new Date(a.fecha_emision || 0));
        const totalOriginal = Math.round(g.totalOriginal * 100) / 100;
        const totalPendiente = Math.round(g.totalPendiente * 100) / 100;
        const totalAbonado = Math.max(0, Math.round((totalOriginal - totalPendiente) * 100) / 100);
        return {
          ...g,
          sucursales: Array.from(g.sucursales),
          items: sortedItems,
          totalCount: sortedItems.length,
          totalOriginal,
          totalPendiente,
          totalAbonado
        };
      })
      .sort((a, b) => {
        if (a.totalPendiente > 0 && b.totalPendiente <= 0) return -1;
        if (b.totalPendiente > 0 && a.totalPendiente <= 0) return 1;
        return b.totalPendiente - a.totalPendiente || a.clienteNombre.localeCompare(b.clienteNombre);
      });
  })();

  const toggleClienteExpand = (key) => {
    setExpandedClientes(prev => ({ ...prev, [key]: !prev[key] }));
  };

  const getCxcConcepto = (cxc) => {
    if (cxc.concepto && String(cxc.concepto).trim()) return String(cxc.concepto).trim();
    const ventaRel = cxc.id_factura ? ventasMap[cxc.id_factura] : null;
    if (Array.isArray(ventaRel?.items) && ventaRel.items.length > 0) {
      return ventaRel.items
        .map(i => `${i.cantidad ?? i.qty ?? 1}x ${i.name || i.nombre || 'Art.'}${i.detalle_servicio ? ` (${i.detalle_servicio})` : ''}`)
        .join(', ');
    }
    return '';
  };

  const openGroupAbonoModal = (grupo) => {
    setAbonoGroupModal(grupo);
    setMontoAbono(Number(grupo.totalPendiente || 0).toFixed(2));
    setMetodoPagoAbono('Efectivo');
    setDestinoEfectivoAbono('');
    setTurnoAbonoId('');
    setCuentaBancariaAbonoId('');
    setReferenciaAbono('');
    setObservacionAbono('');
  };

  const getBranchBadge = (branchId) => {
    const found = sucursalesList.find(s => s.id === branchId);
    if (!found) return branchId;
    return found.codigo_visible ? `[${found.codigo_visible}] ${found.short || found.nombre || ''}` : (found.nombre || branchId);
  };

  return (
    <div className="h-full min-h-0 flex flex-col gap-2 overflow-hidden animate-in fade-in duration-300">
      <div className="flex-1 min-h-0 flex flex-col bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
        <div className="shrink-0 p-2.5 sm:p-3 border-b border-gray-100 bg-gray-50/60 flex flex-col xl:flex-row items-stretch xl:items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-1 min-w-[200px]">
            <div className="relative flex-1 max-w-md">
              <input
                type="text"
                placeholder="Buscar por cliente, folio, factura o detalle..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full pl-9 pr-3 py-1.5 border border-gray-200 rounded-lg text-xs sm:text-sm bg-white outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
              />
              <Search size={16} className="absolute left-2.5 top-2 text-gray-400" />
            </div>
            <button
              type="button"
              onClick={openCreateManualModal}
              className="bg-amber-600 hover:bg-amber-700 text-white px-3 py-1.5 rounded-lg font-bold flex items-center gap-1.5 shadow-sm transition-all active:scale-95 text-xs cursor-pointer shrink-0 whitespace-nowrap"
            >
              <BookOpen size={15} />
              + Cuenta / Cuaderno
            </button>
            <button
              type="button"
              onClick={() => {
                exportToCSV(
                  'cuentas_por_cobrar_cxc',
                  ['Cliente', 'Sucursal', 'Factura', 'Emision', 'Vencimiento', 'Monto Original', 'Saldo Pendiente', 'Estado'],
                  filtered.map((c) => [
                    clientesMap[c.id_cliente] || c.nombre_cliente || 'Cliente',
                    getDocBranch(c),
                    c.numero_factura || '',
                    c.fecha_emision ? formatDateNI(c.fecha_emision) : '',
                    c.fecha_vencimiento ? formatDateNI(c.fecha_vencimiento) : '',
                    Number(c.monto_total || c.monto_original || 0).toFixed(2),
                    Number(c.saldo_pendiente || 0).toFixed(2),
                    c.estado || 'Pendiente'
                  ])
                );
              }}
              className="bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 px-2.5 py-1.5 rounded-lg font-bold flex items-center gap-1 text-xs cursor-pointer shrink-0 whitespace-nowrap"
              title="Exportar CxC filtradas a Excel / CSV"
            >
              <Download size={14} /> CSV
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 justify-end">
            <div className="inline-flex rounded-xl border border-gray-200 bg-gray-100 p-0.5 shrink-0">
              <button
                type="button"
                onClick={() => setVistaMode('clientes')}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1 transition-all cursor-pointer whitespace-nowrap ${
                  vistaMode === 'clientes' ? 'bg-white text-blue-700 shadow-xs' : 'text-gray-600 hover:text-gray-900'
                }`}
              >
                <Users size={13} /> Por Cliente ({groupedByCliente.length})
              </button>
              <button
                type="button"
                onClick={() => setVistaMode('facturas')}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1 transition-all cursor-pointer whitespace-nowrap ${
                  vistaMode === 'facturas' ? 'bg-white text-blue-700 shadow-xs' : 'text-gray-600 hover:text-gray-900'
                }`}
              >
                <List size={13} /> Por Factura ({filtered.length})
              </button>
            </div>

            <select
              value={filtroSucursal}
              onChange={(e) => setFiltroSucursal(e.target.value)}
              className="border border-gray-200 bg-white px-3 py-2 rounded-xl text-xs font-bold text-gray-700 outline-none focus:ring-2 focus:ring-amber-400"
            >
              <option value="Todas">Todas las Sucursales</option>
              {sucursalesList.map(s => (
                <option key={s.id} value={s.id}>{formatSucursalLabel(s.id, sucursalesList)}</option>
              ))}
            </select>

            <select
              value={filtroOrigen}
              onChange={(e) => setFiltroOrigen(e.target.value)}
              className="border border-gray-200 bg-white px-3 py-2 rounded-xl text-xs font-bold text-gray-700 outline-none focus:ring-2 focus:ring-amber-400"
            >
              <option value="Todos">Todos los Orígenes</option>
              <option value="cuaderno">Solo Cuaderno / Iniciales</option>
              <option value="sistema">Solo Facturas POS</option>
            </select>

            <select
              value={filtroEstado}
              onChange={(e) => setFiltroEstado(e.target.value)}
              className="border border-gray-200 bg-white px-3 py-2 rounded-xl text-xs font-bold text-gray-700 outline-none focus:ring-2 focus:ring-amber-400"
            >
              <option value="Todos">Todos los Estados</option>
              <option value="Pendiente">Pendientes</option>
              <option value="Vencida">Vencidas</option>
              <option value="Pagado">Pagadas</option>
            </select>

            <select
              value={filtroPeriodo}
              onChange={(e) => setFiltroPeriodo(e.target.value)}
              className="border border-gray-200 bg-white px-3 py-2 rounded-xl text-xs font-bold text-gray-700 outline-none focus:ring-2 focus:ring-amber-400"
            >
              <option value="todo">Todas las Fechas</option>
              <option value="hoy">Hoy ({getLocalDateKey()})</option>
              <option value="ayer">Ayer ({getOffsetDateKey(-1)})</option>
              <option value="fecha">Fecha Específica</option>
              <option value="rango">Rango Desde - Hasta</option>
              <option value="semana">Últimos 7 días</option>
              <option value="mes">Este Mes</option>
              <option value="año">Este Año</option>
            </select>

            {filtroPeriodo === 'fecha' && (
              <input
                type="date"
                value={fechaEspecifica}
                onChange={(e) => setFechaEspecifica(e.target.value)}
                className="border border-gray-200 bg-white px-2.5 py-2 rounded-xl text-xs font-bold text-gray-700 outline-none"
              />
            )}

            {filtroPeriodo === 'rango' && (
              <div className="flex items-center gap-1.5">
                <input
                  type="date"
                  value={fechaDesde}
                  onChange={(e) => setFechaDesde(e.target.value)}
                  className="border border-gray-200 bg-white px-2.5 py-2 rounded-xl text-xs font-bold text-gray-700 outline-none"
                />
                <span className="text-xs font-bold text-gray-400">a</span>
                <input
                  type="date"
                  value={fechaHasta}
                  onChange={(e) => setFechaHasta(e.target.value)}
                  className="border border-gray-200 bg-white px-2.5 py-2 rounded-xl text-xs font-bold text-gray-700 outline-none"
                />
              </div>
            )}
          </div>
        </div>

        {/* Barra compacta de Antigüedad de Saldos (Aging CxC) */}
        <div className="shrink-0 flex flex-wrap items-center gap-1.5 px-3 py-1.5 border-b border-gray-100 bg-slate-50/70">
          <span className="text-[10px] font-black uppercase text-slate-500 mr-0.5">Antigüedad:</span>
          <button
            type="button"
            onClick={() => setFiltroAging('todos')}
            className={`px-2 py-0.5 rounded-md text-[10px] font-bold border cursor-pointer ${
              filtroAging === 'todos' ? 'bg-slate-800 text-white border-slate-800' : 'bg-white text-slate-700 border-slate-200'
            }`}
          >
            Todos ({cxcAging.totalCount})
          </button>
          {AGING_BUCKETS_META.map((b) => (
            <button
              key={b.key}
              type="button"
              onClick={() => setFiltroAging(prev => prev === b.key ? 'todos' : b.key)}
              className={`px-2 py-0.5 rounded-md text-[10px] font-bold border cursor-pointer font-mono ${
                filtroAging === b.key ? b.activeCls : b.cls
              }`}
              title={`Filtrar tramo ${b.label}`}
            >
              {b.label}: C$ {cxcAging[b.key].amount.toFixed(2)} ({cxcAging[b.key].count})
            </button>
          ))}
        </div>

        <div className="flex-1 min-h-0 erp-grid-scroll">
          {vistaMode === 'clientes' ? (
            <table className="w-full text-left text-xs sm:text-sm border-collapse whitespace-nowrap">
              <thead className="bg-gray-50 text-gray-600 font-medium border-b border-gray-100">
                <tr>
                  <th className="p-3.5">Cliente</th>
                  <th className="p-3.5">Sucursal</th>
                  <th className="p-3.5">Facturas / Folios</th>
                  <th className="p-3.5 text-right">Original Total</th>
                  <th className="p-3.5 text-right">Saldo Pendiente</th>
                  <th className="p-3.5 text-center">Estado</th>
                  <th className="p-3.5 text-center">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {loading ? (
                  <tr><td colSpan="7" className="p-8 text-center text-gray-400">Cargando cuentas...</td></tr>
                ) : groupedByCliente.length === 0 ? (
                  <tr><td colSpan="7" className="p-8 text-center text-gray-400">No hay cuentas por cobrar con estos filtros.</td></tr>
                ) : (
                  groupedByCliente.map(g => {
                    const isExp = Boolean(expandedClientes[g.key]);
                    const isPaid = g.totalPendiente <= 0.009;
                    return (
                      <React.Fragment key={g.key}>
                        <tr
                          className="hover:bg-blue-50/40 transition-colors cursor-pointer"
                          onClick={() => toggleClienteExpand(g.key)}
                        >
                          <td className="p-3.5 whitespace-normal min-w-[190px] max-w-[260px]">
                            <div className="font-bold text-gray-900 flex items-center gap-1.5">
                              {isExp ? <ChevronUp size={15} className="text-blue-600 shrink-0" /> : <ChevronDown size={15} className="text-gray-400 shrink-0" />}
                              <span>{g.clienteNombre}</span>
                            </div>
                            <div className="text-[11px] text-gray-500 pl-5 mt-0.5">
                              {g.pendientesCount > 0
                                ? `${g.pendientesCount} pendiente(s) de ${g.totalCount} reg.`
                                : `${g.totalCount} factura(s) pagada(s)`}
                              {g.totalAbonado > 0 && ` • Abonado: C$ ${g.totalAbonado.toFixed(2)}`}
                            </div>
                          </td>
                          <td className="p-3.5">
                            <div className="flex flex-wrap gap-1">
                              {g.sucursales.map(bId => (
                                <span key={bId} className="bg-gray-100 text-gray-700 font-semibold px-2 py-0.5 rounded text-[11px]">
                                  {getBranchBadge(bId)}
                                </span>
                              ))}
                            </div>
                          </td>
                          <td className="p-3.5 whitespace-normal max-w-[260px]">
                            <div className="flex flex-wrap gap-1">
                              {g.items.slice(0, 4).map(it => (
                                <span
                                  key={it.id}
                                  className={`font-mono font-bold text-[10px] px-1.5 py-0.5 rounded border ${
                                    it.estado === 'Pagado'
                                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200 line-through opacity-75'
                                      : 'bg-blue-50 text-blue-700 border-blue-200'
                                  }`}
                                >
                                  {it.numero_factura}
                                </span>
                              ))}
                              {g.items.length > 4 && (
                                <span className="text-[10px] font-bold text-gray-400 self-center">+{g.items.length - 4} más</span>
                              )}
                            </div>
                          </td>
                          <td className="p-3.5 text-right text-gray-600 font-medium font-mono">
                            C$ {g.totalOriginal.toFixed(2)}
                          </td>
                          <td className="p-3.5 text-right font-black text-base font-mono">
                            <span className={isPaid ? 'text-emerald-600' : 'text-rose-600'}>
                              C$ {g.totalPendiente.toFixed(2)}
                            </span>
                          </td>
                          <td className="p-3.5 text-center">
                            {isPaid ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-bold text-xs bg-green-100 text-green-700">
                                <CheckCircle2 size={13} /> Al día
                              </span>
                            ) : g.hasVencida ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-bold text-xs bg-red-100 text-red-700">
                                <AlertCircle size={13} /> Vencida
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-bold text-xs bg-amber-100 text-amber-700">
                                Pendiente
                              </span>
                            )}
                          </td>
                          <td className="p-3.5 text-center" onClick={e => e.stopPropagation()}>
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => toggleClienteExpand(g.key)}
                                className="px-2.5 py-1.5 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold text-xs cursor-pointer"
                              >
                                {isExp ? 'Ocultar' : 'Detalle'}
                              </button>
                              {!isPaid && (
                                <button
                                  type="button"
                                  onClick={() => openGroupAbonoModal(g)}
                                  className="bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 rounded-lg font-bold text-xs cursor-pointer"
                                >
                                  Abonar Cuenta
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>

                        {isExp && (
                          <tr className="bg-slate-50/90">
                            <td colSpan="7" className="p-3 sm:p-4">
                              <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
                                <div className="px-3.5 py-2 bg-slate-100/80 border-b border-slate-200 text-[11px] font-black uppercase text-slate-600 flex items-center justify-between">
                                  <span>Detalle completo de {g.clienteNombre} ({g.items.length} registros)</span>
                                  <span className="text-rose-600">Pendiente total: C$ {g.totalPendiente.toFixed(2)}</span>
                                </div>
                                <div className="overflow-x-auto">
                                  <table className="w-full text-left text-xs border-collapse">
                                    <thead className="bg-gray-50 text-gray-500 border-b border-gray-100">
                                      <tr>
                                        <th className="px-3 py-2">Folio / Origen</th>
                                        <th className="px-3 py-2">Emisión</th>
                                        <th className="px-3 py-2">Concepto / Productos</th>
                                        <th className="px-3 py-2 text-right">Original</th>
                                        <th className="px-3 py-2 text-right">Abonado</th>
                                        <th className="px-3 py-2 text-right">Saldo</th>
                                        <th className="px-3 py-2 text-center">Estado</th>
                                        <th className="px-3 py-2 text-center">Acciones</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-gray-100">
                                      {g.items.map(cxc => {
                                        const isVenc = cxc.fecha_vencimiento && new Date(cxc.fecha_vencimiento) < new Date() && cxc.estado === 'Pendiente';
                                        const isMan = Boolean(cxc.es_manual || cxc.es_saldo_inicial || cxc.origen === 'saldo_inicial_cuaderno' || cxc.origen === 'manual');
                                        const isCuad = Boolean(cxc.es_saldo_inicial || cxc.origen === 'saldo_inicial_cuaderno');
                                        const orig = Number(cxc.monto_total || 0);
                                        const sal = Number(cxc.saldo_pendiente || 0);
                                        const abonado = Math.max(0, Math.round((orig - sal) * 100) / 100);
                                        const concepto = getCxcConcepto(cxc);
                                        const abonos = Array.isArray(cxc.historial_abonos)
                                          ? cxc.historial_abonos
                                          : (cxc.historial_abonos && typeof cxc.historial_abonos === 'object' ? Object.values(cxc.historial_abonos) : []);

                                        return (
                                          <React.Fragment key={cxc.id}>
                                            <tr className="hover:bg-gray-50">
                                              <td className="px-3 py-2">
                                                <div className="font-mono font-bold text-blue-700">{cxc.numero_factura}</div>
                                                {isCuad && <span className="text-[10px] font-bold bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded">Cuaderno</span>}
                                                {!isCuad && isMan && <span className="text-[10px] font-bold bg-blue-100 text-blue-800 px-1.5 py-0.5 rounded">Manual</span>}
                                              </td>
                                              <td className="px-3 py-2 text-gray-600">{cxc.fecha_emision ? formatDateNI(cxc.fecha_emision) : '-'}</td>
                                              <td className="px-3 py-2 whitespace-normal min-w-[180px] max-w-[300px] text-gray-700">{concepto || '-'}</td>
                                              <td className="px-3 py-2 text-right font-mono text-gray-600">C$ {orig.toFixed(2)}</td>
                                              <td className="px-3 py-2 text-right font-mono text-emerald-700">C$ {abonado.toFixed(2)}</td>
                                              <td className="px-3 py-2 text-right font-mono font-black text-amber-700">C$ {sal.toFixed(2)}</td>
                                              <td className="px-3 py-2 text-center">
                                                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                                  cxc.estado === 'Pagado' ? 'bg-green-100 text-green-700' : isVenc ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-700'
                                                }`}>
                                                  {cxc.estado === 'Pagado' ? 'Pagado' : isVenc ? 'Vencida' : 'Pendiente'}
                                                </span>
                                              </td>
                                              <td className="px-3 py-2 text-center">
                                                <div className="inline-flex items-center gap-1">
                                                  {cxc.estado !== 'Pagado' && sal > 0 && (
                                                    <button
                                                      type="button"
                                                      onClick={() => {
                                                        setAbonoModal(cxc);
                                                        setMontoAbono(cxc.saldo_pendiente);
                                                        setMetodoPagoAbono('Efectivo');
                                                        setDestinoEfectivoAbono('');
                                                        setTurnoAbonoId('');
                                                        setCuentaBancariaAbonoId('');
                                                        setReferenciaAbono('');
                                                        setObservacionAbono('');
                                                      }}
                                                      className="bg-blue-100 hover:bg-blue-200 text-blue-700 px-2 py-1 rounded font-bold text-[11px] cursor-pointer"
                                                    >
                                                      Abonar
                                                    </button>
                                                  )}
                                                  {isMan && (
                                                    <>
                                                      <button type="button" onClick={() => openEditManualModal(cxc)} className="p-1 text-gray-500 hover:text-blue-600 cursor-pointer" title="Editar">
                                                        <Edit2 size={13} />
                                                      </button>
                                                      {isAdminOrSuper && (
                                                        <button type="button" onClick={() => handleDeleteManualCxc(cxc)} className="p-1 text-gray-400 hover:text-red-600 cursor-pointer" title="Eliminar">
                                                          <Trash2 size={13} />
                                                        </button>
                                                      )}
                                                    </>
                                                  )}
                                                </div>
                                              </td>
                                            </tr>
                                            {abonos.length > 0 && (
                                              <tr className="bg-emerald-50/30">
                                                <td colSpan="8" className="px-4 py-1.5">
                                                  <div className="flex flex-wrap items-center gap-2 text-[10px] text-emerald-900">
                                                    <span className="font-black uppercase">Abonos:</span>
                                                    {abonos.map((ab, idx) => (
                                                      <span key={idx} className="bg-white border border-emerald-200 px-2 py-0.5 rounded-full font-mono">
                                                        {ab.fecha ? formatDateNI(ab.fecha) : '-'} · <strong>C$ {Number(ab.monto || 0).toFixed(2)}</strong> ({ab.metodo_pago || 'Efectivo'})
                                                      </span>
                                                    ))}
                                                  </div>
                                                </td>
                                              </tr>
                                            )}
                                          </React.Fragment>
                                        );
                                      })}
                                    </tbody>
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
          ) : (
            <table className="w-full text-left text-xs sm:text-sm border-collapse whitespace-nowrap">
            <thead className="bg-gray-50 text-gray-600 font-medium border-b border-gray-100">
              <tr>
                <th className="p-4">Factura / Folio</th>
                <th className="p-4">Cliente / Detalle</th>
                <th className="p-4">Sucursal</th>
                <th className="p-4">Emisión / Vence</th>
                <th className="p-4 text-right">Monto Original</th>
                <th className="p-4 text-right">Saldo Pendiente</th>
                <th className="p-4 text-center">Estado</th>
                <th className="p-4 text-center">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading ? (
                <tr><td colSpan="8" className="p-8 text-center text-gray-400">Cargando cuentas...</td></tr>
              ) : filtered.length === 0 ? (
                <tr><td colSpan="8" className="p-8 text-center text-gray-400">No hay cuentas por cobrar con estos filtros.</td></tr>
              ) : (
                filtered.map(cxc => {
                  const isVencida = cxc.fecha_vencimiento && new Date(cxc.fecha_vencimiento) < new Date() && cxc.estado === 'Pendiente';
                  const branchId = getDocBranch(cxc);
                  const isManual = Boolean(cxc.es_manual || cxc.es_saldo_inicial || cxc.origen === 'saldo_inicial_cuaderno' || cxc.origen === 'manual');
                  const isCuaderno = Boolean(cxc.es_saldo_inicial || cxc.origen === 'saldo_inicial_cuaderno');
                  const ventaRel = cxc.id_factura ? ventasMap[cxc.id_factura] : null;
                  const itemsConcepto = Array.isArray(ventaRel?.items)
                    ? ventaRel.items
                        .map(i => `${i.cantidad ?? i.qty ?? 1}x ${i.name || i.nombre || 'Art.'}${i.detalle_servicio ? ` (${i.detalle_servicio})` : ''}`)
                        .join(', ')
                    : '';
                  const conceptoVisible = cxc.concepto || itemsConcepto;

                  return (
                    <tr key={cxc.id} className="hover:bg-gray-50 transition-colors">
                      <td className="p-4">
                        <div className="font-mono font-bold text-gray-700">{cxc.numero_factura}</div>
                        {isCuaderno ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200 px-1.5 py-0.5 rounded mt-0.5">
                            <BookOpen size={10} /> Cuaderno / Inicial
                          </span>
                        ) : isManual ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold bg-blue-100 text-blue-800 px-1.5 py-0.5 rounded mt-0.5">
                            Registro Manual
                          </span>
                        ) : null}
                      </td>
                      <td className="p-4 whitespace-normal min-w-[200px] max-w-[280px]">
                        <div className="font-bold text-gray-800">{clientesMap[cxc.id_cliente] || cxc.nombre_cliente || 'Cliente Desconocido'}</div>
                        {conceptoVisible && (
                          <div className="text-[11px] text-gray-500 mt-0.5 leading-snug">{conceptoVisible}</div>
                        )}
                      </td>
                      <td className="p-4">
                        <span className="bg-gray-100 text-gray-700 font-semibold px-2 py-0.5 rounded text-xs">
                          {getBranchBadge(branchId)}
                        </span>
                      </td>
                      <td className="p-4">
                        <div className="text-gray-700">{cxc.fecha_emision ? formatDateNI(cxc.fecha_emision) : '-'}</div>
                        <div className={`text-xs mt-0.5 font-bold ${isVencida ? 'text-red-500' : 'text-gray-500'}`}>
                          {cxc.fecha_vencimiento ? `Vence: ${formatDateNI(cxc.fecha_vencimiento)}` : 'Sin vencimiento'}
                        </div>
                      </td>
                      <td className="p-4 text-right text-gray-600 font-medium">C$ {Number(cxc.monto_total || 0).toFixed(2)}</td>
                      <td className="p-4 text-right font-black text-amber-600 text-base">C$ {Number(cxc.saldo_pendiente || 0).toFixed(2)}</td>
                      <td className="p-4 text-center">
                        {cxc.estado === 'Pagado' ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-bold text-xs bg-green-100 text-green-700">
                            <CheckCircle2 size={14} /> Pagado
                          </span>
                        ) : isVencida ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-bold text-xs bg-red-100 text-red-700">
                            <AlertCircle size={14} /> Vencida
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-bold text-xs bg-amber-100 text-amber-700">
                            Pendiente
                          </span>
                        )}
                      </td>
                      <td className="p-4 text-center">
                        <div className="inline-flex items-center gap-1.5">
                          {cxc.estado === 'Pendiente' && (
                            <button
                              onClick={() => {
                                setAbonoModal(cxc);
                                setMontoAbono(cxc.saldo_pendiente);
                                setMetodoPagoAbono('Efectivo');
                                setDestinoEfectivoAbono('');
                                setTurnoAbonoId('');
                                setCuentaBancariaAbonoId('');
                                setReferenciaAbono('');
                                setObservacionAbono('');
                              }}
                              className="bg-blue-100 hover:bg-blue-200 text-blue-700 px-3 py-1.5 rounded-lg font-bold text-xs transition-colors cursor-pointer"
                            >
                              Abonar
                            </button>
                          )}
                          {isManual && (
                            <>
                              <button
                                type="button"
                                onClick={() => openEditManualModal(cxc)}
                                className="p-1.5 text-gray-500 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors cursor-pointer"
                                title="Editar registro de cuaderno / manual"
                              >
                                <Edit2 size={15} />
                              </button>
                              {isAdminOrSuper && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteManualCxc(cxc)}
                                  className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                                  title="Eliminar registro manual (Admin/SuperAdmin)"
                                >
                                  <Trash2 size={15} />
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
          )}
        </div>

        <ModuleStatusBar
          variant="embedded"
          items={[
            {
              icon: Wallet,
              iconClass: 'text-sky-400 shrink-0',
              label: 'Cuentas Pendientes',
              value: pendientesFiltrados.length,
              valueClass: 'font-black text-sky-300'
            },
            {
              icon: DollarSign,
              iconClass: 'text-amber-400 shrink-0',
              label: 'Total por Cobrar',
              value: `C$ ${totalPendienteFiltrado.toLocaleString('es-NI', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
              valueClass: 'font-black text-amber-300'
            }
          ]}
          rightText={scopeLabel}
        />
      </div>

      {/* Modal Crear / Editar Cuenta o Saldo Inicial (Cuaderno) */}
      {isManualModalOpen && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-2 sm:p-4 backdrop-blur-sm animate-in fade-in duration-200 overflow-hidden">
          <div className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-lg shadow-2xl overflow-hidden flex flex-col max-h-[92vh] animate-in zoom-in-95 duration-200">
            <div className="p-4 sm:p-5 border-b border-gray-100 flex justify-between items-center bg-amber-50/70 shrink-0">
              <div className="flex items-center gap-2">
                <BookOpen className="text-amber-600" size={20} />
                <h2 className="text-base sm:text-lg font-black text-gray-800">
                  {editingCxc ? 'Editar Cuenta por Cobrar' : 'Registrar Cuenta / Saldo Inicial (Cuaderno)'}
                </h2>
              </div>
              <button onClick={() => setIsManualModalOpen(false)} className="text-gray-400 hover:text-gray-600 font-bold text-xl leading-none">&times;</button>
            </div>

            <form onSubmit={handleSaveManualCxc} className="flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="p-4 sm:p-6 space-y-4 overflow-y-auto flex-1">
                <div className="bg-blue-50 border border-blue-200 text-blue-900 rounded-xl p-3 text-xs leading-relaxed">
                  <strong>Para deudas anteriores o de cuaderno:</strong> este registro crea directamente la cuenta por cobrar <strong>sin descontar inventario ni generar facturas de venta duplicadas</strong>. Sus abonos futuros ingresarán a Caja/Contabilidad cuando el cliente pague.
                </div>

                {/* Tipo de registro */}
                <div>
                  <label className="block text-xs font-bold text-gray-700 uppercase mb-1.5">Tipo de Registro</label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setManualForm(prev => ({ ...prev, origen: 'saldo_inicial_cuaderno' }))}
                      className={`p-2.5 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                        manualForm.origen === 'saldo_inicial_cuaderno'
                          ? 'bg-amber-100 border-amber-400 text-amber-900'
                          : 'bg-gray-50 border-gray-200 text-gray-600 hover:bg-gray-100'
                      }`}
                    >
                      <BookOpen size={14} /> Saldo Inicial / Cuaderno
                    </button>
                    <button
                      type="button"
                      onClick={() => setManualForm(prev => ({ ...prev, origen: 'manual' }))}
                      className={`p-2.5 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                        manualForm.origen === 'manual'
                          ? 'bg-blue-100 border-blue-400 text-blue-900'
                          : 'bg-gray-50 border-gray-200 text-gray-600 hover:bg-gray-100'
                      }`}
                    >
                      <Plus size={14} /> Crédito Manual Directo
                    </button>
                  </div>
                </div>

                {/* Sucursal */}
                <div>
                  <label className="block text-xs font-bold text-gray-700 uppercase mb-1">Sucursal *</label>
                  <select
                    value={manualForm.sucursal}
                    onChange={e => setManualForm(prev => ({ ...prev, sucursal: e.target.value }))}
                    className="w-full border border-gray-200 p-2.5 rounded-xl outline-none focus:ring-2 focus:ring-amber-500 text-sm font-semibold bg-white"
                  >
                    {sucursalesList.length > 0 ? (
                      sucursalesList.map(s => (
                        <option key={s.id} value={s.id}>{formatSucursalLabel(s.id, sucursalesList)}</option>
                      ))
                    ) : (
                      <>
                        <option value="SUC-01">Taller y Repuestos El Mingo (SUC-01)</option>
                        <option value="SUC-02">Repuestos El Mingo (SUC-02)</option>
                      </>
                    )}
                  </select>
                </div>

                {/* Cliente + creación rápida */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-bold text-gray-700 uppercase">Cliente *</label>
                    <button
                      type="button"
                      onClick={() => setShowQuickCliente(v => !v)}
                      className="text-xs font-bold text-blue-600 hover:text-blue-800 flex items-center gap-1 cursor-pointer"
                    >
                      <UserPlus size={13} /> {showQuickCliente ? 'Cancelar nuevo cliente' : '+ Nuevo Cliente'}
                    </button>
                  </div>

                  {showQuickCliente ? (
                    <div className="bg-blue-50/70 border border-blue-200 rounded-xl p-3 space-y-2.5">
                      <p className="text-[11px] font-bold text-blue-900">Crear cliente rápido (se guardará en el catálogo):</p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input
                          type="text"
                          placeholder="Nombre completo *"
                          value={quickClienteForm.nombre}
                          onChange={e => setQuickClienteForm(prev => ({ ...prev, nombre: e.target.value }))}
                          className="border border-blue-200 bg-white p-2 rounded-lg text-xs font-semibold outline-none focus:border-blue-500"
                        />
                        <input
                          type="text"
                          placeholder="Teléfono (opcional)"
                          value={quickClienteForm.telefono1}
                          onChange={e => setQuickClienteForm(prev => ({ ...prev, telefono1: e.target.value }))}
                          className="border border-blue-200 bg-white p-2 rounded-lg text-xs font-semibold outline-none focus:border-blue-500"
                        />
                      </div>
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={handleQuickCreateCliente}
                          className="bg-blue-600 hover:bg-blue-700 text-white px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer"
                        >
                          Guardar y Seleccionar Cliente
                        </button>
                      </div>
                    </div>
                  ) : (
                    <TokenizedSearchSelect
                      options={clientesList.map(c => ({
                        id: c.id,
                        value: c.id,
                        label: c.nombre,
                        sublabel: [c.telefono1, c.cedula ? `Céd: ${c.cedula}` : ''].filter(Boolean).join(' • '),
                        searchFields: [c.nombre, c.telefono1, c.telefono2, c.cedula, c.direccion]
                      }))}
                      value={manualForm.id_cliente}
                      onChange={selected => setManualForm(prev => ({ ...prev, id_cliente: selected ? (selected.id || selected.value) : '' }))}
                      placeholder="Buscar cliente por nombre, teléfono o cédula..."
                      icon={User}
                    />
                  )}
                </div>

                {/* Folio / Concepto */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-gray-700 uppercase mb-1">Folio / Ref. Cuaderno</label>
                    <input
                      type="text"
                      value={manualForm.numero_factura}
                      onChange={e => setManualForm(prev => ({ ...prev, numero_factura: e.target.value }))}
                      placeholder="Opcional (ej. CUAD-01)"
                      className="w-full border border-gray-200 p-2.5 rounded-xl outline-none focus:ring-2 focus:ring-amber-500 text-sm font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-gray-700 uppercase mb-1">Concepto / Detalle</label>
                    <input
                      type="text"
                      value={manualForm.concepto}
                      onChange={e => setManualForm(prev => ({ ...prev, concepto: e.target.value }))}
                      placeholder="Ej. Repuestos fiados en cuaderno"
                      className="w-full border border-gray-200 p-2.5 rounded-xl outline-none focus:ring-2 focus:ring-amber-500 text-sm"
                    />
                  </div>
                </div>

                {/* Monto Original y Saldo Pendiente Actual */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-gray-700 uppercase mb-1">Monto Original (C$) *</label>
                    <input
                      required
                      type="number"
                      step="0.01"
                      min="0.01"
                      value={manualForm.monto_total}
                      onChange={e => {
                        const val = e.target.value;
                        setManualForm(prev => ({
                          ...prev,
                          monto_total: val,
                          saldo_pendiente: saldoMirrorActive ? val : prev.saldo_pendiente
                        }));
                      }}
                      placeholder="0.00"
                      className="w-full border border-gray-200 p-2.5 rounded-xl outline-none focus:ring-2 focus:ring-amber-500 text-base font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-gray-700 uppercase mb-1">Saldo Pendiente Actual (C$) *</label>
                    <input
                      required
                      type="number"
                      step="0.01"
                      min="0"
                      max={manualForm.monto_total || undefined}
                      value={manualForm.saldo_pendiente}
                      onChange={e => {
                        setSaldoMirrorActive(false);
                        setManualForm(prev => ({ ...prev, saldo_pendiente: e.target.value }));
                      }}
                      placeholder="Lo que debe hoy"
                      className="w-full border border-amber-300 bg-amber-50/40 p-2.5 rounded-xl outline-none focus:ring-2 focus:ring-amber-500 text-base font-black text-amber-800"
                    />
                    <p className="text-[10px] text-gray-400 mt-1">Si ya dio abonos en el cuaderno, pon aquí solo lo que falta por cobrar.</p>
                  </div>
                </div>

                {/* Fechas */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-gray-700 uppercase mb-1">Fecha de Deuda (Emisión)</label>
                    <input
                      type="date"
                      value={manualForm.fecha_emision}
                      onChange={e => setManualForm(prev => ({ ...prev, fecha_emision: e.target.value }))}
                      className="w-full border border-gray-200 p-2.5 rounded-xl outline-none focus:ring-2 focus:ring-amber-500 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-gray-700 uppercase mb-1">Fecha Vencimiento (Opcional)</label>
                    <input
                      type="date"
                      value={manualForm.fecha_vencimiento}
                      onChange={e => setManualForm(prev => ({ ...prev, fecha_vencimiento: e.target.value }))}
                      className="w-full border border-gray-200 p-2.5 rounded-xl outline-none focus:ring-2 focus:ring-amber-500 text-sm"
                    />
                  </div>
                </div>
              </div>

              <div className="p-3 sm:p-4 bg-gray-50 border-t border-gray-100 flex justify-end gap-3 shrink-0">
                <button type="button" onClick={() => setIsManualModalOpen(false)} className="px-4 py-2.5 rounded-xl text-gray-600 font-medium hover:bg-gray-100 text-sm">Cancelar</button>
                <button
                  type="submit"
                  disabled={savingManual}
                  className="bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white px-6 py-2.5 rounded-xl font-bold shadow-md shadow-amber-200 active:scale-95 transition-all text-sm cursor-pointer"
                >
                  {savingManual ? 'Guardando...' : editingCxc ? 'Guardar Cambios' : 'Registrar Cuenta'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal de Abono Consolidado por Cliente (FIFO) */}
      {abonoGroupModal && (() => {
        const totalPend = Number(abonoGroupModal.totalPendiente || 0);
        const pendingSorted = [...abonoGroupModal.items]
          .filter(c => c.estado !== 'Pagado' && Number(c.saldo_pendiente || 0) > 0)
          .sort((a, b) => new Date(a.fecha_emision || 0) - new Date(b.fecha_emision || 0));
        let rem = Math.max(0, Number(montoAbono) || 0);
        const preview = pendingSorted.map(it => {
          const s = Number(it.saldo_pendiente || 0);
          const apl = Math.round(Math.min(rem, s) * 100) / 100;
          rem = Math.max(0, Math.round((rem - apl) * 100) / 100);
          return { id: it.id, folio: it.numero_factura, fecha: it.fecha_emision, saldo: s, apl, queda: Math.max(0, Math.round((s - apl) * 100) / 100) };
        });
        const selectableTurnos = getSelectableTurnos(turnosCaja, {
          includeClosedDays: isAdminOrSuper ? 14 : 0
        });

        return (
          <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-2 sm:p-4 backdrop-blur-sm animate-in fade-in duration-200 overflow-hidden">
            <div className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-md shadow-2xl overflow-hidden flex flex-col max-h-[92vh] animate-in zoom-in-95 duration-200">
              <div className="p-4 sm:p-5 border-b border-emerald-100 flex justify-between items-center bg-emerald-50 shrink-0">
                <div>
                  <h2 className="text-base sm:text-lg font-black text-emerald-900">Abono Consolidado (FIFO)</h2>
                  <p className="text-xs text-emerald-700 font-bold">{abonoGroupModal.clienteNombre}</p>
                </div>
                <button type="button" onClick={() => setAbonoGroupModal(null)} className="text-gray-400 hover:text-gray-600 font-bold text-xl leading-none cursor-pointer">&times;</button>
              </div>

              <form onSubmit={handleAbonarGrupo} className="flex flex-col flex-1 min-h-0 overflow-hidden">
                <div className="p-4 sm:p-5 space-y-3.5 overflow-y-auto flex-1">
                  <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 flex items-center justify-between">
                    <div>
                      <p className="text-[10px] text-slate-500 font-bold uppercase">Deuda Total ({pendingSorted.length} fact.)</p>
                      <p className="text-2xl font-black text-rose-600">C$ {totalPend.toFixed(2)}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setMontoAbono(totalPend.toFixed(2))}
                      className="px-3 py-1.5 rounded-lg bg-emerald-100 hover:bg-emerald-200 text-emerald-800 text-xs font-black cursor-pointer"
                    >
                      Liquidar Todo
                    </button>
                  </div>

                  <div className="bg-emerald-50/50 border border-emerald-200 rounded-xl p-2.5 space-y-1 max-h-36 overflow-y-auto">
                    <p className="text-[10px] font-black text-emerald-900 uppercase">Aplicación automática (más antigua primero):</p>
                    {preview.map(row => (
                      <div key={row.id} className="flex items-center justify-between text-[11px] bg-white px-2 py-1 rounded border border-emerald-100 font-mono">
                        <span className="font-bold text-blue-700 truncate">{row.folio}</span>
                        <span className={row.apl > 0 ? 'font-black text-emerald-700' : 'text-gray-400'}>
                          {row.apl > 0 ? `-${row.apl.toFixed(2)} (${row.queda <= 0.009 ? 'Paga' : `Q: ${row.queda.toFixed(2)}`})` : `Saldo ${row.saldo.toFixed(2)}`}
                        </span>
                      </div>
                    ))}
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-gray-700 uppercase mb-1">Monto Total a Abonar (C$) *</label>
                    <input
                      required
                      type="number"
                      step="0.01"
                      min="0.01"
                      max={totalPend}
                      value={montoAbono}
                      onChange={e => setMontoAbono(e.target.value)}
                      className="w-full border-2 border-emerald-300 p-2.5 rounded-xl outline-none focus:border-emerald-500 text-lg font-black text-center text-emerald-800"
                      autoFocus
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-gray-700 uppercase mb-1">Método de Cobro</label>
                    <select
                      value={metodoPagoAbono}
                      onChange={e => {
                        const val = e.target.value;
                        setMetodoPagoAbono(val);
                        if (val === 'Transferencia' || val === 'Tarjeta') {
                          const defAcc = cuentasBancarias.find(c =>
                            val === 'Tarjeta' ? c.recibir_tarjetas_pos : c.recibir_transferencias_pos
                          ) || cuentasBancarias[0];
                          setCuentaBancariaAbonoId(defAcc?.id || '');
                          setDestinoEfectivoAbono('');
                          setTurnoAbonoId('');
                        } else {
                          setCuentaBancariaAbonoId('');
                        }
                      }}
                      className="w-full border border-gray-200 p-2.5 rounded-xl outline-none focus:border-emerald-500 text-sm font-semibold bg-white"
                    >
                      <option value="Efectivo">Efectivo</option>
                      <option value="Transferencia">Transferencia</option>
                      <option value="Tarjeta">Tarjeta</option>
                    </select>
                  </div>

                  {metodoPagoAbono === 'Efectivo' && (
                    <div className="p-3 bg-emerald-50/80 rounded-xl border border-emerald-200 space-y-2">
                      <label className="block text-[10px] font-black text-emerald-900 uppercase">
                        Destino del Efectivo (Obligatorio) *
                      </label>
                      <select
                        required
                        value={destinoEfectivoAbono}
                        onChange={e => setDestinoEfectivoAbono(e.target.value)}
                        className={`w-full border p-2 rounded-lg bg-white text-xs font-bold text-gray-800 outline-none focus:ring-2 ${!destinoEfectivoAbono ? 'border-amber-400 ring-1 ring-amber-300' : 'border-emerald-300'}`}
                      >
                        <option value="">— Seleccione a dónde ingresa el efectivo —</option>
                        <option value="caja_pos">🧾 Turno Caja POS (Suma al cierre de gaveta)</option>
                        <option value="caja_gerencia">💵 Caja General / Gerencia (No afecta POS)</option>
                      </select>
                      {destinoEfectivoAbono === 'caja_pos' && (
                        <select
                          required
                          value={turnoAbonoId}
                          onChange={e => setTurnoAbonoId(e.target.value)}
                          className="w-full border border-emerald-300 p-2 rounded-lg bg-white text-xs font-bold text-gray-800"
                        >
                          <option value="">— Seleccione turno POS —</option>
                          {selectableTurnos.map(t => (
                            <option key={t.id} value={t.id}>
                              {t.codigo_caja || t.id_caja} ({t.numero_turno || t.id}) — {t.cajero_nombre || 'Cajero'} [{t.sucursal || 'SUC-01'}] {t.estado !== 'Abierta' ? '(Cerrada)' : '(Abierta)'}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  )}

                  {(metodoPagoAbono === 'Transferencia' || metodoPagoAbono === 'Tarjeta') && (
                    <div className="p-3 bg-blue-50/80 rounded-xl border border-blue-200 space-y-2">
                      <select
                        required
                        value={cuentaBancariaAbonoId}
                        onChange={e => setCuentaBancariaAbonoId(e.target.value)}
                        className="w-full border border-blue-300 p-2 rounded-lg bg-white text-xs font-bold text-gray-800"
                      >
                        <option value="">— Seleccionar banco donde ingresó —</option>
                        {cuentasBancarias.map(c => (
                          <option key={c.id} value={c.id}>{c.alias} ({c.banco} - {c.moneda})</option>
                        ))}
                      </select>
                      <input
                        type="text"
                        value={referenciaAbono}
                        onChange={e => setReferenciaAbono(e.target.value)}
                        placeholder="Ref. / Minuta / Voucher (opcional)"
                        className="w-full border border-blue-200 p-2 rounded-lg bg-white text-xs font-mono"
                      />
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-bold text-gray-700 uppercase mb-1">Nota / Recibo (Opcional)</label>
                    <input
                      type="text"
                      value={observacionAbono}
                      onChange={e => setObservacionAbono(e.target.value)}
                      placeholder="Ej. Abono a cuenta general"
                      className="w-full border border-gray-200 p-2.5 rounded-xl outline-none focus:border-emerald-500 text-sm"
                    />
                  </div>
                </div>

                <div className="p-3 sm:p-4 bg-gray-50 border-t border-gray-100 flex justify-end gap-3 shrink-0">
                  <button type="button" onClick={() => setAbonoGroupModal(null)} className="px-4 py-2 rounded-xl text-gray-600 font-medium hover:bg-gray-100 text-sm cursor-pointer">Cancelar</button>
                  <button type="submit" disabled={abonoSubmitting} className="bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white px-5 py-2 rounded-xl font-bold shadow-md text-sm cursor-pointer">
                    {abonoSubmitting ? 'Aplicando...' : 'Aplicar Abono'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* Modal de Abono */}
      {abonoModal && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-2 sm:p-4 backdrop-blur-sm animate-in fade-in duration-200 overflow-hidden">
          <div className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-sm shadow-2xl overflow-hidden flex flex-col max-h-[92vh] animate-in zoom-in-95 duration-200">
            <div className="p-4 sm:p-5 border-b border-gray-100 flex justify-between items-center bg-gray-50/80 shrink-0">
              <h2 className="text-base sm:text-lg font-bold text-gray-800">Registrar Abono</h2>
              <button onClick={() => setAbonoModal(null)} className="text-gray-400 hover:text-gray-600 font-bold text-xl leading-none">&times;</button>
            </div>

            <form onSubmit={handleAbonar} className="flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="p-4 sm:p-6 space-y-4 overflow-y-auto flex-1">
                <div className="bg-amber-50 p-3 rounded-xl border border-amber-100 mb-2">
                  <p className="text-xs text-amber-600 font-bold uppercase mb-1">Saldo Pendiente Actual</p>
                  <p className="text-2xl font-black text-amber-700">C$ {Number(abonoModal.saldo_pendiente || 0).toFixed(2)}</p>
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-700 uppercase mb-1">Monto a Abonar (C$)</label>
                  <input
                    required
                    type="number"
                    step="0.01"
                    min="0.01"
                    max={abonoModal.saldo_pendiente}
                    value={montoAbono}
                    onChange={e => setMontoAbono(e.target.value)}
                    className="w-full border-2 border-gray-200 p-2.5 rounded-xl outline-none focus:border-blue-500 text-lg font-bold text-center"
                    autoFocus
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-700 uppercase mb-1">Método de Cobro</label>
                  <select
                    value={metodoPagoAbono}
                    onChange={e => {
                      const val = e.target.value;
                      setMetodoPagoAbono(val);
                      if (val === 'Transferencia' || val === 'Tarjeta') {
                        const defAcc = cuentasBancarias.find(c =>
                          val === 'Tarjeta' ? c.recibir_tarjetas_pos : c.recibir_transferencias_pos
                        ) || cuentasBancarias[0];
                        setCuentaBancariaAbonoId(defAcc?.id || '');
                        setDestinoEfectivoAbono('');
                        setTurnoAbonoId('');
                      } else {
                        setCuentaBancariaAbonoId('');
                      }
                    }}
                    className="w-full border border-gray-200 p-2.5 rounded-xl outline-none focus:border-blue-500 text-sm font-semibold bg-white"
                  >
                    <option value="Efectivo">Efectivo</option>
                    <option value="Transferencia">Transferencia</option>
                    <option value="Tarjeta">Tarjeta</option>
                  </select>
                </div>

                {metodoPagoAbono === 'Efectivo' && (() => {
                  const selectableTurnos = getSelectableTurnos(turnosCaja, {
                    includeClosedDays: isAdminOrSuper ? 14 : 0
                  });
                  const openInBranch = turnosCaja.find(
                    t => t.estado === 'Abierta' && (t.sucursal || 'SUC-01') === (abonoModal.id_sucursal || abonoModal.sucursal || sucursalActiva || 'SUC-01')
                  );
                  return (
                    <div className="p-3 bg-emerald-50/80 rounded-xl border border-emerald-200 space-y-2">
                      <label className="block text-[10px] font-black text-emerald-900 uppercase">
                        Destino del Efectivo (Obligatorio) *
                      </label>
                      {openInBranch && !destinoEfectivoAbono && (
                        <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1 leading-snug">
                          Turno abierto detectado: <strong>{openInBranch.numero_turno || openInBranch.codigo_caja}</strong>. Si el efectivo entró a la gaveta, selecciona <strong>Turno Caja POS</strong>.
                        </p>
                      )}
                      <select
                        required
                        value={destinoEfectivoAbono}
                        onChange={e => setDestinoEfectivoAbono(e.target.value)}
                        className={`w-full border p-2 rounded-lg bg-white text-xs font-bold text-gray-800 outline-none focus:ring-2 ${!destinoEfectivoAbono ? 'border-amber-400 ring-1 ring-amber-300 focus:ring-amber-400' : 'border-emerald-300 focus:ring-emerald-400'}`}
                      >
                        <option value="">— Seleccione a dónde ingresa el efectivo —</option>
                        <option value="caja_pos">🧾 Turno Caja POS (Suma al cierre de gaveta)</option>
                        <option value="caja_gerencia">💵 Caja General / Gerencia (No afecta POS)</option>
                      </select>
                      {destinoEfectivoAbono === 'caja_pos' && (
                        selectableTurnos.length === 0 ? (
                          <p className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2 py-1.5 font-medium">
                            No hay turnos de Caja POS abiertos en este momento.
                          </p>
                        ) : (
                          <select
                            required
                            value={turnoAbonoId}
                            onChange={e => setTurnoAbonoId(e.target.value)}
                            className="w-full border border-emerald-300 p-2 rounded-lg bg-white text-xs font-bold text-gray-800 outline-none focus:ring-2 focus:ring-emerald-400"
                          >
                            <option value="">— Seleccione turno POS —</option>
                            {selectableTurnos.map(t => (
                              <option key={t.id} value={t.id}>
                                {t.codigo_caja || t.id_caja} ({t.numero_turno || t.id}) — {t.cajero_nombre || 'Cajero'} [{t.sucursal || 'SUC-01'}] {t.estado !== 'Abierta' ? '(Cerrada — Recalcula cierre)' : '(Abierta)'}
                              </option>
                            ))}
                          </select>
                        )
                      )}
                    </div>
                  );
                })()}

                {(metodoPagoAbono === 'Transferencia' || metodoPagoAbono === 'Tarjeta') && (
                  <div className="p-3 bg-blue-50/80 rounded-xl border border-blue-200 space-y-2">
                    <span className="text-[10px] font-black text-blue-900 uppercase flex items-center gap-1">
                      <Landmark size={13} /> Cuenta Bancaria Destino *
                    </span>
                    {cuentasBancarias.length === 0 ? (
                      <p className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2 py-1.5 font-medium">
                        No hay cuentas bancarias activas configuradas en Contabilidad → Bancos.
                      </p>
                    ) : (
                      <select
                        required
                        value={cuentaBancariaAbonoId}
                        onChange={e => setCuentaBancariaAbonoId(e.target.value)}
                        className="w-full border border-blue-300 p-2 rounded-lg bg-white text-xs font-bold text-gray-800 outline-none focus:ring-2 focus:ring-blue-400"
                      >
                        <option value="">— Seleccionar banco donde ingresó —</option>
                        {cuentasBancarias.map(c => (
                          <option key={c.id} value={c.id}>
                            {c.alias} ({c.banco} - {c.moneda})
                          </option>
                        ))}
                      </select>
                    )}
                    <input
                      type="text"
                      value={referenciaAbono}
                      onChange={e => setReferenciaAbono(e.target.value)}
                      placeholder="Ref. / Minuta / Voucher (opcional)"
                      className="w-full border border-blue-200 p-2 rounded-lg bg-white text-xs font-mono outline-none focus:ring-2 focus:ring-blue-400"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-bold text-gray-700 uppercase mb-1">Nota / Recibo (Opcional)</label>
                  <input
                    type="text"
                    value={observacionAbono}
                    onChange={e => setObservacionAbono(e.target.value)}
                    placeholder="Ej. Recibo #123 o transferencia"
                    className="w-full border border-gray-200 p-2.5 rounded-xl outline-none focus:border-blue-500 text-sm"
                  />
                </div>
              </div>

              <div className="p-3 sm:p-4 bg-gray-50 border-t border-gray-100 flex justify-end gap-3 shrink-0">
                <button type="button" onClick={() => setAbonoModal(null)} className="px-4 py-2 rounded-xl text-gray-600 font-medium hover:bg-gray-100 text-sm">Cancelar</button>
                <button type="submit" className="bg-blue-600 hover:bg-blue-700 text-white px-5 py-2 rounded-xl font-bold shadow-md shadow-blue-200 active:scale-95 transition-all text-sm">Confirmar Abono</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
