import React, { useState, useEffect, useMemo } from 'react';
import { ref, onValue, push, set, update } from 'firebase/database';
import {
  X, Search, Printer, Trash2, RotateCcw, HandCoins, Users, Receipt,
  ShieldCheck, AlertTriangle, PackageCheck, PackageX, Wallet, CheckCircle2,
  Banknote, CreditCard, ChevronDown, ChevronUp
} from 'lucide-react';
import toast from 'react-hot-toast';
import { rtdb } from '../firebase';
import { useConfirm } from '../context/ConfirmContext';
import { reverseAndDeleteSale, processProductReturn, logPosSupervisorAudit } from '../utils/integrityService';
import {
  recalculateTurnoTotals,
  payEmployeeDebt,
  payEmployeeDebtGroup,
  payCustomerCxC,
  payCustomerCxCGroup,
  paySupplierCxP,
  getSelectableTurnos,
  normalizePaymentMethod
} from '../utils/cashTurnoService';
import { normPersonText } from '../utils/clientEmployeeMatch';
import { getLocalDateKey, getOffsetDateKey, formatSucursalShort, formatSucursalLabel, formatDateTimeNI, formatDateNI } from '../utils/dateUtils';
import { sanitizeDecimalInput, parseDecimalInput } from '../utils/numberUtils';
import { can, canAny } from '../utils/routePermissions';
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

  // Datos para Cobros / Abonos (Empleados & CxC) y Pago a Proveedores (CxP)
  const [deudasEmp, setDeudasEmp] = useState([]);
  const [cxcList, setCxcList] = useState([]);
  const [cxpList, setCxpList] = useState([]);
  const [proveedoresMap, setProveedoresMap] = useState({});
  const [turnosList, setTurnosList] = useState([]);
  const [cuentasBancarias, setCuentasBancarias] = useState([]);

  // Tab Abonos / Cobros state
  const [abonoSource, setAbonoSource] = useState('empleado'); // 'empleado' | 'cxc'
  const [abonoSearch, setAbonoSearch] = useState('');
  const [expandedAbonoKeys, setExpandedAbonoKeys] = useState({});
  const [selectedAbonoItem, setSelectedAbonoItem] = useState(null); // { kind: 'empleado'|'empleado_group'|'cxc'|'cxc_group', data }
  const [abonoForm, setAbonoForm] = useState({
    monto: '',
    metodo_pago: 'Efectivo',
    destino_efectivo: '',
    id_turno: '',
    id_cuenta_bancaria: '',
    referencia: '',
    observacion: ''
  });

  // Tab Pagar Proveedor (CxP) state
  const [cxpSearch, setCxpSearch] = useState('');
  const [selectedCxpItem, setSelectedCxpItem] = useState(null);
  const [cxpForm, setCxpForm] = useState({
    monto: '',
    metodo_pago: 'Efectivo',
    origen_efectivo: '',
    id_turno: '',
    id_cuenta_bancaria: '',
    comprobante: '',
    observacion: ''
  });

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

  const isPrivilegedUser = can(user, 'autorizar.supervisor_pos');
  const cajeroNombre = user?.nombre_completo || user?.usuario || 'Caja POS';

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab || 'facturas');
      setReturningSale(null);
      setSelectedAbonoItem(null);
      setSelectedCxpItem(null);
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
    const unsubVentas = onValue(ref(rtdb, 'ventas'), (snap) => {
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

    const unsubDeudas = onValue(ref(rtdb, 'deudas_empleados'), (snap) => {
      if (snap.exists()) {
        const list = Object.entries(snap.val())
          .map(([id, v]) => ({ id, ...v }))
          .filter((d) => d && (d.estado || 'Activo') !== 'Pagado' && Number(d.saldo_pendiente || 0) > 0)
          .sort((a, b) => new Date(b.fecha_creacion || 0) - new Date(a.fecha_creacion || 0));
        setDeudasEmp(list);
      } else {
        setDeudasEmp([]);
      }
    });

    const unsubCxc = onValue(ref(rtdb, 'cxc'), (snap) => {
      if (snap.exists()) {
        const list = Object.entries(snap.val())
          .map(([id, v]) => ({ id, ...v }))
          .filter((c) => c && c.estado !== 'Pagado' && Number(c.saldo_pendiente || 0) > 0)
          .sort((a, b) => new Date(b.fecha_emision || 0) - new Date(a.fecha_emision || 0));
        setCxcList(list);
      } else {
        setCxcList([]);
      }
    });

    const unsubCxp = onValue(ref(rtdb, 'cxp'), (snap) => {
      if (snap.exists()) {
        const list = Object.entries(snap.val())
          .map(([id, v]) => ({ id, ...v }))
          .filter((c) => c && c.estado !== 'Pagado' && Number(c.saldo_pendiente || 0) > 0)
          .sort((a, b) => new Date(b.fecha_emision || 0) - new Date(a.fecha_emision || 0));
        setCxpList(list);
      } else {
        setCxpList([]);
      }
    });

    const unsubProv = onValue(ref(rtdb, 'proveedores'), (snap) => {
      if (snap.exists()) {
        const map = {};
        Object.entries(snap.val()).forEach(([id, v]) => {
          map[id] = v?.nombre || v?.razon_social || id;
        });
        setProveedoresMap(map);
      } else {
        setProveedoresMap({});
      }
    });

    const unsubTurnos = onValue(ref(rtdb, 'turnos_caja'), (snap) => {
      if (snap.exists()) {
        setTurnosList(Object.entries(snap.val()).map(([id, v]) => ({ id, ...v })));
      } else {
        setTurnosList([]);
      }
    });

    const unsubBancos = onValue(ref(rtdb, 'cuentas_bancarias'), (snap) => {
      if (snap.exists()) {
        setCuentasBancarias(
          Object.entries(snap.val())
            .map(([id, v]) => ({ id, ...v }))
            .filter((c) => c && c.estado !== 'Inactiva')
        );
      } else {
        setCuentasBancarias([]);
      }
    });

    return () => {
      unsubVentas();
      unsubDeudas();
      unsubCxc();
      unsubCxp();
      unsubProv();
      unsubTurnos();
      unsubBancos();
    };
  }, [isOpen]);

  const requireSupervisorAuth = (title, description, callback, directPerm = null) => {
    const allowedDirectly = directPerm
      ? (Array.isArray(directPerm) ? canAny(user, directPerm) : can(user, directPerm))
      : isPrivilegedUser;
    if (isPrivilegedUser || allowedDirectly) {
      callback({
        id: user?.id || null,
        usuario: user?.usuario || '',
        nombre_completo: user?.nombre_completo || user?.usuario || 'Supervisor',
        rol: user?.rol
      });
      return;
    }
    setAuthModal({ title, description, callback });
  };

  const selectableTurnos = useMemo(
    () => getSelectableTurnos(turnosList, { includeClosedDays: isPrivilegedUser ? 14 : 0, includeId: activeTurno?.id || '' }),
    [turnosList, isPrivilegedUser, activeTurno?.id]
  );

  const clientesMap = useMemo(() => {
    const m = {};
    clientes.forEach((c) => { if (c?.id) m[c.id] = c.nombre || ''; });
    return m;
  }, [clientes]);

  const empleadosMap = useMemo(() => {
    const m = {};
    empleados.forEach((e) => { if (e?.id) m[e.id] = e.nombre_completo || ''; });
    return m;
  }, [empleados]);

  const ventasMap = useMemo(() => {
    const m = {};
    ventas.forEach((v) => { if (v?.id) m[v.id] = v; });
    return m;
  }, [ventas]);

  const getCxcConcepto = (c) => {
    if (c?.concepto && String(c.concepto).trim()) return String(c.concepto).trim();
    const ventaRel = c?.id_factura ? ventasMap[c.id_factura] : null;
    if (Array.isArray(ventaRel?.items) && ventaRel.items.length > 0) {
      return ventaRel.items
        .map((i) => `${i.cantidad ?? i.qty ?? 1}x ${i.name || i.nombre || 'Art.'}${i.detalle_servicio ? ` (${i.detalle_servicio})` : ''}`)
        .join(', ');
    }
    return '';
  };

  const filteredDeudasEmp = useMemo(() => {
    const q = abonoSearch.trim().toLowerCase();
    return deudasEmp.filter((d) => {
      if (!q) return true;
      const empName = d.nombre_empleado || empleadosMap[d.id_empleado] || '';
      return (
        empName.toLowerCase().includes(q) ||
        (d.tipo || '').toLowerCase().includes(q) ||
        (d.motivo || '').toLowerCase().includes(q) ||
        (d.numero_factura || '').toLowerCase().includes(q)
      );
    });
  }, [deudasEmp, empleadosMap, abonoSearch]);

  const filteredCxc = useMemo(() => {
    const q = abonoSearch.trim().toLowerCase();
    return cxcList.filter((c) => {
      if (!q) return true;
      const cliName = c.nombre_cliente || clientesMap[c.id_cliente] || '';
      const det = getCxcConcepto(c);
      return (
        cliName.toLowerCase().includes(q) ||
        (c.numero_factura || '').toLowerCase().includes(q) ||
        det.toLowerCase().includes(q)
      );
    });
  }, [cxcList, clientesMap, ventasMap, abonoSearch]);

  const groupedDeudasEmp = useMemo(() => {
    const map = new Map();
    filteredDeudasEmp.forEach((d) => {
      const empName = d.nombre_empleado || empleadosMap[d.id_empleado] || 'Empleado';
      const key = d.id_empleado ? `EMP:${d.id_empleado}` : `NAME:${normPersonText(empName)}`;
      if (!map.has(key)) {
        map.set(key, {
          key,
          empleadoNombre: empName,
          sucursales: new Set(),
          items: [],
          totalOriginal: 0,
          totalSaldo: 0,
          latestFecha: ''
        });
      }
      const g = map.get(key);
      if (d.sucursal) g.sucursales.add(d.sucursal);
      g.items.push(d);
      g.totalOriginal += Number(d.monto_total || 0);
      g.totalSaldo += Number(d.saldo_pendiente || 0);
      if (!g.latestFecha || new Date(d.fecha_creacion || 0) > new Date(g.latestFecha || 0)) {
        g.latestFecha = d.fecha_creacion || '';
      }
    });
    return Array.from(map.values())
      .map((g) => ({
        ...g,
        sucursales: Array.from(g.sucursales),
        items: g.items.sort((a, b) => new Date(b.fecha_creacion || 0) - new Date(a.fecha_creacion || 0)),
        totalOriginal: Math.round(g.totalOriginal * 100) / 100,
        totalSaldo: Math.round(g.totalSaldo * 100) / 100
      }))
      .sort((a, b) => b.totalSaldo - a.totalSaldo || a.empleadoNombre.localeCompare(b.empleadoNombre));
  }, [filteredDeudasEmp, empleadosMap]);

  const groupedCxc = useMemo(() => {
    const map = new Map();
    filteredCxc.forEach((c) => {
      const cliName = c.nombre_cliente || clientesMap[c.id_cliente] || 'Cliente';
      const key = c.id_cliente ? `ID:${c.id_cliente}` : `NAME:${normPersonText(cliName)}`;
      if (!map.has(key)) {
        map.set(key, {
          key,
          clienteNombre: cliName,
          sucursales: new Set(),
          items: [],
          totalOriginal: 0,
          totalSaldo: 0,
          latestFecha: ''
        });
      }
      const g = map.get(key);
      if (c.sucursal) g.sucursales.add(c.sucursal);
      g.items.push(c);
      g.totalOriginal += Number(c.monto_total || 0);
      g.totalSaldo += Number(c.saldo_pendiente || 0);
      if (!g.latestFecha || new Date(c.fecha_emision || 0) > new Date(g.latestFecha || 0)) {
        g.latestFecha = c.fecha_emision || '';
      }
    });
    return Array.from(map.values())
      .map((g) => ({
        ...g,
        sucursales: Array.from(g.sucursales),
        items: g.items.sort((a, b) => new Date(b.fecha_emision || 0) - new Date(a.fecha_emision || 0)),
        totalOriginal: Math.round(g.totalOriginal * 100) / 100,
        totalSaldo: Math.round(g.totalSaldo * 100) / 100
      }))
      .sort((a, b) => b.totalSaldo - a.totalSaldo || a.clienteNombre.localeCompare(b.clienteNombre));
  }, [filteredCxc, clientesMap]);

  const toggleAbonoExpand = (key) => {
    setExpandedAbonoKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const filteredCxp = useMemo(() => {
    const q = cxpSearch.trim().toLowerCase();
    return cxpList.filter((c) => {
      if (!q) return true;
      const provName = c.nombre_proveedor || proveedoresMap[c.id_proveedor] || '';
      return (
        provName.toLowerCase().includes(q) ||
        (c.numero_factura || '').toLowerCase().includes(q) ||
        (c.concepto || '').toLowerCase().includes(q)
      );
    }).slice(0, 60);
  }, [cxpList, proveedoresMap, cxpSearch]);

  const openAbonoItem = (kind, data) => {
    const defaultSaldo = kind === 'cxc_group' || kind === 'empleado_group'
      ? Number(data.totalSaldo || 0)
      : Number(data.saldo_pendiente || 0);
    setSelectedAbonoItem({ kind, data });
    setAbonoForm({
      monto: defaultSaldo.toFixed(2),
      metodo_pago: 'Efectivo',
      destino_efectivo: '',
      id_turno: '',
      id_cuenta_bancaria: cuentasBancarias[0]?.id || '',
      referencia: '',
      observacion: ''
    });
  };

  const handleConfirmAbono = async (e) => {
    e.preventDefault();
    if (!selectedAbonoItem || submitting) return;
    const { kind, data } = selectedAbonoItem;
    const isGroup = kind === 'cxc_group' || kind === 'empleado_group';
    const maxSaldo = isGroup ? Number(data.totalSaldo || 0) : Number(data.saldo_pendiente || 0);
    const monto = Number(abonoForm.monto);
    const normMetodo = normalizePaymentMethod(abonoForm.metodo_pago);
    const esEfectivo = normMetodo === 'Efectivo';
    const esBancario = normMetodo === 'Transferencia' || normMetodo === 'Tarjeta' || normMetodo === 'Cheque';

    if (!monto || monto <= 0) return toast.error('El monto debe ser mayor a 0.');
    if (monto > maxSaldo + 0.009) {
      return toast.error('El monto no puede superar el saldo pendiente.');
    }
    if (esEfectivo && !abonoForm.destino_efectivo) {
      return toast.error('Selecciona obligatoriamente a dónde ingresa el efectivo.');
    }
    if (esEfectivo && abonoForm.destino_efectivo === 'caja_pos' && !abonoForm.id_turno) {
      return toast.error('Selecciona el turno de Caja POS donde ingresa el efectivo.');
    }
    if (esBancario && !abonoForm.id_cuenta_bancaria) {
      return toast.error('Selecciona la cuenta bancaria donde ingresó el pago.');
    }

    const turnoObj = esEfectivo && abonoForm.destino_efectivo === 'caja_pos'
      ? selectableTurnos.find((t) => t.id === abonoForm.id_turno) || (activeTurno?.id === abonoForm.id_turno ? activeTurno : null)
      : null;
    const cuentaObj = esBancario
      ? cuentasBancarias.find((c) => c.id === abonoForm.id_cuenta_bancaria) || null
      : null;

    setSubmitting(true);
    const toastId = toast.loading(
      kind.startsWith('empleado') ? 'Registrando devolución de empleado...' : 'Registrando abono de cliente...'
    );
    try {
      if (kind === 'empleado_group') {
        const res = await payEmployeeDebtGroup({
          deudaItems: data.items,
          empleadoNombre: data.empleadoNombre,
          monto,
          metodoPago: abonoForm.metodo_pago,
          destinoEfectivo: abonoForm.destino_efectivo,
          turnoObj,
          cuentaBancariaObj: cuentaObj,
          referencia: abonoForm.referencia,
          observacion: abonoForm.observacion,
          usuario: cajeroNombre,
          sucursal: data.sucursales?.[0] || sucursal
        });
        toast.success(
          res.saldoRestanteEmpleado <= 0.009
            ? `Cuenta de ${data.empleadoNombre} liquidada (${res.appliedList.length} mov.)`
            : `Abono aplicado a ${res.appliedList.length} mov. Saldo restante: C$ ${res.saldoRestanteEmpleado.toFixed(2)}`,
          { id: toastId }
        );
      } else if (kind === 'empleado') {
        const empName = data.nombre_empleado || empleadosMap[data.id_empleado] || 'Empleado';
        const res = await payEmployeeDebt({
          deuda: data,
          empleadoNombre: empName,
          monto,
          metodoPago: abonoForm.metodo_pago,
          destinoEfectivo: abonoForm.destino_efectivo,
          turnoObj,
          cuentaBancariaObj: cuentaObj,
          referencia: abonoForm.referencia,
          observacion: abonoForm.observacion,
          usuario: cajeroNombre,
          sucursal: data.sucursal || sucursal
        });
        toast.success(
          res.nuevoSaldo <= 0.009
            ? `Deuda de ${empName} liquidada`
            : `Abono registrado. Nuevo saldo: C$ ${res.nuevoSaldo.toFixed(2)}`,
          { id: toastId }
        );
      } else if (kind === 'cxc_group') {
        const res = await payCustomerCxCGroup({
          cxcItems: data.items,
          clienteNombre: data.clienteNombre,
          monto,
          metodoPago: abonoForm.metodo_pago,
          destinoEfectivo: abonoForm.destino_efectivo,
          turnoObj,
          cuentaBancariaObj: cuentaObj,
          referencia: abonoForm.referencia,
          observacion: abonoForm.observacion,
          usuario: cajeroNombre,
          sucursal: data.sucursales?.[0] || sucursal
        });
        toast.success(
          res.saldoRestanteCliente <= 0.009
            ? `Cuenta CxC de ${data.clienteNombre} liquidada (${res.appliedList.length} facturas)`
            : `Abono aplicado a ${res.appliedList.length} factura(s). Saldo restante: C$ ${res.saldoRestanteCliente.toFixed(2)}`,
          { id: toastId }
        );
      } else {
        const cliName = data.nombre_cliente || clientesMap[data.id_cliente] || 'Cliente';
        const res = await payCustomerCxC({
          cxc: data,
          clienteNombre: cliName,
          monto,
          metodoPago: abonoForm.metodo_pago,
          destinoEfectivo: abonoForm.destino_efectivo,
          turnoObj,
          cuentaBancariaObj: cuentaObj,
          referencia: abonoForm.referencia,
          observacion: abonoForm.observacion,
          usuario: cajeroNombre,
          sucursal: data.sucursal || sucursal
        });
        toast.success(
          res.nuevoSaldo <= 0.009
            ? `Cuenta CxC de ${cliName} liquidada`
            : `Abono CxC registrado. Nuevo saldo: C$ ${res.nuevoSaldo.toFixed(2)}`,
          { id: toastId }
        );
      }
      setSelectedAbonoItem(null);
    } catch (err) {
      toast.error('Error al registrar cobro: ' + err.message, { id: toastId });
    } finally {
      setSubmitting(false);
    }
  };

  const openCxpPayPanel = (cxp) => {
    setSelectedCxpItem(cxp);
    setCxpForm({
      monto: Number(cxp.saldo_pendiente || 0).toFixed(2),
      metodo_pago: 'Efectivo',
      origen_efectivo: '',
      id_turno: '',
      id_cuenta_bancaria: cuentasBancarias[0]?.id || '',
      comprobante: '',
      observacion: ''
    });
  };

  const handleConfirmCxpPay = (e) => {
    e.preventDefault();
    if (!selectedCxpItem || submitting) return;
    const monto = Number(cxpForm.monto);
    const normMetodo = normalizePaymentMethod(cxpForm.metodo_pago);
    const esEfectivo = normMetodo === 'Efectivo';
    const esBancario = normMetodo === 'Transferencia' || normMetodo === 'Tarjeta' || normMetodo === 'Cheque';

    if (!monto || monto <= 0) return toast.error('El pago debe ser mayor a 0.');
    if (monto > Number(selectedCxpItem.saldo_pendiente || 0) + 0.009) {
      return toast.error('El pago no puede superar el saldo pendiente.');
    }
    if (esEfectivo && !cxpForm.origen_efectivo) {
      return toast.error('Selecciona obligatoriamente de dónde sale el efectivo.');
    }
    if (esEfectivo && cxpForm.origen_efectivo === 'caja_pos' && !cxpForm.id_turno) {
      return toast.error('Selecciona el turno de Caja POS del cual sale el efectivo.');
    }
    if (esBancario && !cxpForm.id_cuenta_bancaria) {
      return toast.error('Selecciona la cuenta bancaria desde donde se pagó.');
    }

    const provName = selectedCxpItem.nombre_proveedor || proveedoresMap[selectedCxpItem.id_proveedor] || 'Proveedor';
    const numFac = selectedCxpItem.numero_factura || selectedCxpItem.id;
    const turnoObj = esEfectivo && cxpForm.origen_efectivo === 'caja_pos'
      ? selectableTurnos.find((t) => t.id === cxpForm.id_turno) || (activeTurno?.id === cxpForm.id_turno ? activeTurno : null)
      : null;
    const cuentaObj = esBancario
      ? cuentasBancarias.find((c) => c.id === cxpForm.id_cuenta_bancaria) || null
      : null;

    requireSupervisorAuth(
      'Autorizar Pago a Proveedor (CxP)',
      `Se pagarán C$ ${monto.toFixed(2)} a ${provName} (Factura ${numFac}) por ${normMetodo}${esEfectivo ? (cxpForm.origen_efectivo === 'caja_pos' ? ` descontando de ${turnoObj?.numero_turno || 'Caja POS'}` : ' desde Caja General / Gerencia') : ''}.`,
      async (authorizer) => {
        setSubmitting(true);
        const toastId = toast.loading('Registrando pago a proveedor...');
        try {
          const res = await paySupplierCxP({
            cxp: selectedCxpItem,
            proveedorNombre: provName,
            monto,
            metodoPago: cxpForm.metodo_pago,
            origenEfectivo: cxpForm.origen_efectivo,
            turnoObj,
            cuentaBancariaObj: cuentaObj,
            comprobante: cxpForm.comprobante,
            observacion: cxpForm.observacion,
            usuario: `${cajeroNombre} (Aut: ${authorizer.nombre_completo})`,
            sucursal: selectedCxpItem.sucursal || sucursal
          });
          toast.success(
            res.nuevoSaldo <= 0.009
              ? `Factura ${numFac} liquidada (Aut: ${authorizer.nombre_completo})`
              : `Pago registrado. Nuevo saldo: C$ ${res.nuevoSaldo.toFixed(2)}`,
            { id: toastId }
          );
          setSelectedCxpItem(null);
        } catch (err) {
          toast.error('Error al registrar pago: ' + err.message, { id: toastId });
        } finally {
          setSubmitting(false);
        }
      },
      ['cxp.abonar', 'pos.abonos_pos']
    );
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
      },
      'pos.devoluciones'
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
          toast.success(`Factura ${numFac} anulada y revertida (Aut: ${authorizer.nombre_completo})`, { id: toastId });
        } catch (err) {
          toast.error('Error al anular factura: ' + err.message, { id: toastId });
        } finally {
          setSubmitting(false);
        }
      },
      'pos.anular_factura'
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
      },
      'pos.deudas_manuales'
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
          <div className="px-4 pt-3 bg-gray-50 border-b border-gray-200 flex gap-1.5 overflow-x-auto shrink-0">
            <button
              type="button"
              onClick={() => { setActiveTab('abonos'); setSelectedAbonoItem(null); }}
              className={`px-3.5 py-2.5 rounded-t-xl text-xs sm:text-sm font-bold flex items-center gap-1.5 border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === 'abonos'
                  ? 'border-emerald-600 text-emerald-700 bg-white'
                  : 'border-transparent text-gray-500 hover:text-gray-800'
              }`}
            >
              <Banknote size={15} />
              Cobros / Abonos ({deudasEmp.length + cxcList.length})
            </button>
            <button
              type="button"
              onClick={() => { setActiveTab('cxp'); setSelectedCxpItem(null); }}
              className={`px-3.5 py-2.5 rounded-t-xl text-xs sm:text-sm font-bold flex items-center gap-1.5 border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === 'cxp'
                  ? 'border-sky-600 text-sky-700 bg-white'
                  : 'border-transparent text-gray-500 hover:text-gray-800'
              }`}
            >
              <CreditCard size={15} />
              Pagar Prov. ({cxpList.length})
            </button>
            <button
              type="button"
              onClick={() => { setActiveTab('facturas'); setReturningSale(null); }}
              className={`px-3.5 py-2.5 rounded-t-xl text-xs sm:text-sm font-bold flex items-center gap-1.5 border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === 'facturas'
                  ? 'border-blue-600 text-blue-700 bg-white'
                  : 'border-transparent text-gray-500 hover:text-gray-800'
              }`}
            >
              <RotateCcw size={15} />
              Facturas / Dev.
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('deudas')}
              className={`px-3.5 py-2.5 rounded-t-xl text-xs sm:text-sm font-bold flex items-center gap-1.5 border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === 'deudas'
                  ? 'border-purple-600 text-purple-700 bg-white'
                  : 'border-transparent text-gray-500 hover:text-gray-800'
              }`}
            >
              <HandCoins size={15} />
              Crear Deuda / Adelanto
            </button>
          </div>

          {/* CUERPO */}
          <div className="p-4 sm:p-5 overflow-y-auto flex-1 bg-gray-50/40">
            {activeTab === 'abonos' && (
              selectedAbonoItem ? (() => {
                const { kind, data } = selectedAbonoItem;
                const isGroup = kind === 'cxc_group' || kind === 'empleado_group';
                const isEmp = kind === 'empleado' || kind === 'empleado_group';
                const titular = isGroup
                  ? (isEmp ? data.empleadoNombre : data.clienteNombre)
                  : (isEmp
                      ? (data.nombre_empleado || empleadosMap[data.id_empleado] || 'Empleado')
                      : (data.nombre_cliente || clientesMap[data.id_cliente] || 'Cliente'));
                const saldoActual = isGroup ? Number(data.totalSaldo || 0) : Number(data.saldo_pendiente || 0);
                const normMetodo = normalizePaymentMethod(abonoForm.metodo_pago);
                const esEfectivo = normMetodo === 'Efectivo';
                const esBancario = normMetodo === 'Transferencia' || normMetodo === 'Tarjeta' || normMetodo === 'Cheque';

                // Vista previa FIFO para abono consolidado
                const fifoPreview = (() => {
                  if (!isGroup) return [];
                  let rem = Math.max(0, Number(abonoForm.monto) || 0);
                  const dateField = isEmp ? 'fecha_creacion' : 'fecha_emision';
                  const sorted = [...(data.items || [])].sort(
                    (a, b) => new Date(a[dateField] || 0) - new Date(b[dateField] || 0)
                  );
                  return sorted.map((it) => {
                    const s = Number(it.saldo_pendiente || 0);
                    const apl = Math.round(Math.min(rem, s) * 100) / 100;
                    rem = Math.max(0, Math.round((rem - apl) * 100) / 100);
                    return {
                      id: it.id,
                      label: isEmp ? `${it.tipo || 'Deuda'} (${it.motivo || 'Sin detalle'})` : (it.numero_factura || it.id),
                      fecha: it[dateField],
                      saldo: s,
                      aplica: apl,
                      queda: Math.max(0, Math.round((s - apl) * 100) / 100)
                    };
                  });
                })();

                return (
                  <form onSubmit={handleConfirmAbono} className="space-y-4 bg-white p-4 sm:p-5 rounded-2xl border border-emerald-200 shadow-sm max-w-2xl mx-auto">
                    <div className="flex items-start justify-between gap-3 border-b border-gray-100 pb-3">
                      <div>
                        <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full">
                          <Banknote size={11} />
                          {isGroup
                            ? `Abono Consolidado (${data.items.length} ${isEmp ? 'deudas' : 'facturas'})`
                            : (isEmp ? `Devolución / Abono ${data.tipo}` : 'Abono de Cliente (CxC)')}
                        </span>
                        <h3 className="font-black text-base text-gray-800 mt-1">{titular}</h3>
                        <p className="text-xs text-gray-500">
                          {isGroup
                            ? 'El monto se aplicará automáticamente de la deuda más antigua a la más reciente (FIFO).'
                            : (isEmp ? (data.motivo || 'Deuda de colaborador') : `Factura ${data.numero_factura || data.id} · ${getCxcConcepto(data) || ''}`)}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedAbonoItem(null)}
                        className="text-xs font-bold text-gray-500 hover:text-gray-800 px-3 py-1.5 rounded-lg bg-gray-100 hover:bg-gray-200 cursor-pointer"
                      >
                        ← Volver
                      </button>
                    </div>

                    <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 flex items-center justify-between gap-3">
                      <div>
                        <span className="text-[10px] font-bold uppercase text-slate-500 block">
                          {isGroup ? 'Deuda Total Consolidada' : 'Saldo Pendiente'}
                        </span>
                        <span className="text-xl font-black text-rose-600">C$ {saldoActual.toFixed(2)}</span>
                        {!isGroup && isEmp && data.desembolso_etiqueta && (
                          <span className="block text-[11px] text-slate-500">Origen: {data.desembolso_etiqueta}</span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => setAbonoForm((p) => ({ ...p, monto: saldoActual.toFixed(2) }))}
                        className="px-3 py-1.5 rounded-lg bg-emerald-100 hover:bg-emerald-200 text-emerald-800 text-xs font-black cursor-pointer"
                      >
                        Liquidar Total
                      </button>
                    </div>

                    {isGroup && fifoPreview.length > 0 && (
                      <div className="bg-emerald-50/50 border border-emerald-200 rounded-xl p-3 space-y-1.5">
                        <div className="text-[10px] font-black uppercase text-emerald-900">
                          Distribución automática (más antigua primero):
                        </div>
                        <div className="space-y-1 max-h-40 overflow-y-auto pr-1">
                          {fifoPreview.map((row) => (
                            <div key={row.id} className="flex items-center justify-between gap-2 text-xs bg-white/80 px-2.5 py-1.5 rounded-lg border border-emerald-100">
                              <div className="min-w-0 truncate">
                                <span className="font-mono font-bold text-blue-700 mr-1.5">{row.label}</span>
                                <span className="text-[10px] text-gray-400">{row.fecha ? formatDateNI(row.fecha) : ''}</span>
                              </div>
                              <div className="flex items-center gap-2 shrink-0 font-mono text-[11px]">
                                <span className="text-gray-500">C$ {row.saldo.toFixed(2)}</span>
                                <span className={`font-black ${row.aplica > 0 ? 'text-emerald-700' : 'text-gray-400'}`}>
                                  {row.aplica > 0 ? `→ -${row.aplica.toFixed(2)}` : 'Sin cambio'}
                                </span>
                                {row.aplica > 0 && (
                                  <span className={`text-[10px] px-1.5 py-0.5 rounded font-bold ${row.queda <= 0.009 ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                                    {row.queda <= 0.009 ? 'Paga' : `Queda ${row.queda.toFixed(2)}`}
                                  </span>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div>
                        <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Monto a Cobrar (C$) *</label>
                        <input
                          type="text"
                          inputMode="decimal"
                          lang="en-US"
                          autoComplete="off"
                          required
                          value={abonoForm.monto}
                          onChange={(e) => setAbonoForm((p) => ({ ...p, monto: sanitizeDecimalInput(e.target.value) }))}
                          className="w-full border border-emerald-300 bg-emerald-50/30 rounded-xl p-2.5 text-base font-black text-emerald-800 outline-none focus:ring-2 focus:ring-emerald-500 font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Método de Pago *</label>
                        <select
                          value={abonoForm.metodo_pago}
                          onChange={(e) => setAbonoForm((p) => ({
                            ...p,
                            metodo_pago: e.target.value,
                            destino_efectivo: '',
                            id_turno: ''
                          }))}
                          className="w-full border border-gray-300 rounded-xl p-2.5 text-sm font-bold bg-gray-50 outline-none focus:ring-2 focus:ring-emerald-500"
                        >
                          <option value="Efectivo">Efectivo</option>
                          <option value="Transferencia">Transferencia Bancaria</option>
                          <option value="Tarjeta">Tarjeta</option>
                          <option value="Cheque">Cheque</option>
                        </select>
                      </div>
                    </div>

                    {esEfectivo && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                        <div>
                          <label className="block text-xs font-bold text-gray-600 uppercase mb-1">¿A dónde ingresa el efectivo? *</label>
                          <select
                            required
                            value={abonoForm.destino_efectivo}
                            onChange={(e) => setAbonoForm((p) => ({
                              ...p,
                              destino_efectivo: e.target.value,
                              id_turno: e.target.value === 'caja_pos' ? (activeTurno?.id || '') : ''
                            }))}
                            className="w-full border border-amber-300 bg-amber-50/40 rounded-xl p-2.5 text-sm font-bold text-gray-800 outline-none focus:ring-2 focus:ring-emerald-500"
                          >
                            <option value="">— Seleccionar destino del efectivo —</option>
                            <option value="caja_pos">Turno de Caja POS</option>
                            <option value="caja_gerencia">Caja General / Gerencia</option>
                          </select>
                        </div>
                        {abonoForm.destino_efectivo === 'caja_pos' && (
                          <div>
                            <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Turno de Caja POS *</label>
                            <select
                              required
                              value={abonoForm.id_turno}
                              onChange={(e) => setAbonoForm((p) => ({ ...p, id_turno: e.target.value }))}
                              className="w-full border border-gray-300 rounded-xl p-2.5 text-xs font-bold bg-white outline-none focus:ring-2 focus:ring-emerald-500"
                            >
                              <option value="">— Seleccionar turno —</option>
                              {selectableTurnos.map((t) => (
                                <option key={t.id} value={t.id}>
                                  {t.numero_turno || t.id} · {formatSucursalShort(t.sucursal, sucursalesList)} · {t.estado === 'Abierta' ? '🟢 Abierta' : '⚪ Cerrada'}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                      </div>
                    )}

                    {esBancario && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                        <div>
                          <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Cuenta Bancaria Destino *</label>
                          <select
                            required
                            value={abonoForm.id_cuenta_bancaria}
                            onChange={(e) => setAbonoForm((p) => ({ ...p, id_cuenta_bancaria: e.target.value }))}
                            className="w-full border border-gray-300 rounded-xl p-2.5 text-sm font-bold bg-white outline-none focus:ring-2 focus:ring-emerald-500"
                          >
                            <option value="">— Seleccionar cuenta —</option>
                            {cuentasBancarias.map((c) => (
                              <option key={c.id} value={c.id}>{c.alias || c.banco} ({c.moneda || 'NIO'})</option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Referencia / Voucher</label>
                          <input
                            type="text"
                            value={abonoForm.referencia}
                            onChange={(e) => setAbonoForm((p) => ({ ...p, referencia: e.target.value }))}
                            placeholder="N° transferencia o recibo"
                            className="w-full border border-gray-300 rounded-xl p-2.5 text-sm outline-none focus:ring-2 focus:ring-emerald-500"
                          />
                        </div>
                      </div>
                    )}

                    <div>
                      <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Observación (opcional)</label>
                      <input
                        type="text"
                        value={abonoForm.observacion}
                        onChange={(e) => setAbonoForm((p) => ({ ...p, observacion: e.target.value }))}
                        placeholder="Ej. Devolución en efectivo / Abono recibido en caja"
                        className="w-full border border-gray-300 rounded-xl p-2.5 text-sm outline-none focus:ring-2 focus:ring-emerald-500"
                      />
                    </div>

                    <div className="flex justify-end pt-2 border-t border-gray-100">
                      <button
                        type="submit"
                        disabled={submitting}
                        className="bg-emerald-600 hover:bg-emerald-700 disabled:bg-gray-300 text-white px-5 py-2.5 rounded-xl text-sm font-black flex items-center gap-2 cursor-pointer"
                      >
                        <CheckCircle2 size={16} />
                        {submitting ? 'Registrando...' : 'Confirmar Cobro / Abono'}
                      </button>
                    </div>
                  </form>
                );
              })() : (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setAbonoSource('empleado')}
                        className={`px-3.5 py-2 rounded-xl text-xs font-black border-2 flex items-center gap-1.5 cursor-pointer ${
                          abonoSource === 'empleado'
                            ? 'border-purple-600 bg-purple-50 text-purple-800'
                            : 'border-gray-200 bg-white text-gray-600 hover:bg-gray-50'
                        }`}
                      >
                        <Users size={14} /> Deudas Empleados ({groupedDeudasEmp.length} · {filteredDeudasEmp.length} mov.)
                      </button>
                      <button
                        type="button"
                        onClick={() => setAbonoSource('cxc')}
                        className={`px-3.5 py-2 rounded-xl text-xs font-black border-2 flex items-center gap-1.5 cursor-pointer ${
                          abonoSource === 'cxc'
                            ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                            : 'border-gray-200 bg-white text-gray-600 hover:bg-gray-50'
                        }`}
                      >
                        <Wallet size={14} /> Clientes CxC ({groupedCxc.length} · {filteredCxc.length} fact.)
                      </button>
                    </div>
                    <div className="relative flex-1 min-w-[200px]">
                      <Search size={15} className="absolute left-3 top-2.5 text-gray-400" />
                      <input
                        type="text"
                        value={abonoSearch}
                        onChange={(e) => setAbonoSearch(e.target.value)}
                        placeholder={abonoSource === 'empleado' ? 'Buscar empleado o motivo...' : 'Buscar cliente, # factura o producto...'}
                        className="w-full pl-9 pr-3 py-2 border border-gray-200 rounded-xl text-xs sm:text-sm bg-white outline-none focus:ring-2 focus:ring-emerald-500"
                      />
                    </div>
                  </div>

                  {abonoSource === 'empleado' ? (
                    groupedDeudasEmp.length === 0 ? (
                      <div className="p-8 text-center text-gray-400 text-sm bg-white rounded-2xl border border-gray-100">
                        No hay deudas de empleados pendientes de cobro.
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {groupedDeudasEmp.map((g) => {
                          const isExpanded = Boolean(expandedAbonoKeys[g.key]) || (groupedDeudasEmp.length === 1 && abonoSearch.trim().length > 0);
                          return (
                            <div key={g.key} className="bg-white rounded-xl border border-gray-200 hover:border-purple-300 transition-colors overflow-hidden">
                              <div className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                                <div className="min-w-0 flex-1 space-y-1">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className="font-bold text-sm text-gray-900">{g.empleadoNombre}</span>
                                    <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-purple-100 text-purple-800 border border-purple-200">
                                      {g.items.length} {g.items.length === 1 ? 'deuda pendiente' : 'deudas pendientes'}
                                    </span>
                                    {g.sucursales.map((s) => (
                                      <span key={s} className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 uppercase">
                                        {formatSucursalShort(s, sucursalesList)}
                                      </span>
                                    ))}
                                  </div>
                                  <div className="text-[11px] text-gray-500 flex items-center gap-2 flex-wrap">
                                    <span>Último mov.: {g.latestFecha ? formatDateNI(g.latestFecha) : '-'}</span>
                                    <span>•</span>
                                    <span>Orig. total: C$ {g.totalOriginal.toFixed(2)}</span>
                                    {g.items.length === 1 && g.items[0].motivo && (
                                      <>
                                        <span>•</span>
                                        <span className="truncate max-w-md">{g.items[0].motivo}</span>
                                      </>
                                    )}
                                  </div>
                                </div>
                                <div className="flex items-center gap-2 shrink-0 flex-wrap justify-end">
                                  <div className="text-right mr-1">
                                    <div className="text-[10px] text-gray-400 font-bold uppercase">Deuda Total</div>
                                    <div className="font-black text-base text-rose-600">C$ {g.totalSaldo.toFixed(2)}</div>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => toggleAbonoExpand(g.key)}
                                    className="px-2.5 py-1.5 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-bold flex items-center gap-1 cursor-pointer"
                                  >
                                    {isExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                                    Detalle ({g.items.length})
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => openAbonoItem(g.items.length === 1 ? 'empleado' : 'empleado_group', g.items.length === 1 ? g.items[0] : g)}
                                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
                                  >
                                    <Banknote size={13} /> {g.items.length === 1 ? 'Abonar / Liquidar' : 'Abonar Cuenta'}
                                  </button>
                                </div>
                              </div>

                              {isExpanded && (
                                <div className="border-t border-gray-100 bg-purple-50/30 px-3 py-2.5 space-y-1.5">
                                  {g.items.map((d) => (
                                    <div key={d.id} className="bg-white rounded-lg border border-gray-200 px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                                      <div className="min-w-0 flex-1 space-y-0.5">
                                        <div className="flex items-center gap-1.5 flex-wrap">
                                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-purple-50 text-purple-700 border border-purple-200">{d.tipo}</span>
                                          <span className="text-gray-500 font-mono text-[11px]">{d.fecha_creacion ? formatDateNI(d.fecha_creacion) : '-'}</span>
                                          {d.desembolso_etiqueta && <span className="text-[10px] text-emerald-700 font-semibold">· {d.desembolso_etiqueta}</span>}
                                        </div>
                                        <div className="text-gray-700">{d.motivo || 'Sin detalle'}</div>
                                      </div>
                                      <div className="flex items-center gap-3 shrink-0">
                                        <div className="text-right font-mono">
                                          <div className="text-[10px] text-gray-400">Orig: C$ {Number(d.monto_total || 0).toFixed(2)}</div>
                                          <div className="font-black text-rose-600">Pend: C$ {Number(d.saldo_pendiente || 0).toFixed(2)}</div>
                                        </div>
                                        <button
                                          type="button"
                                          onClick={() => openAbonoItem('empleado', d)}
                                          className="px-2.5 py-1 rounded-lg bg-emerald-100 hover:bg-emerald-200 text-emerald-800 text-[11px] font-bold cursor-pointer whitespace-nowrap"
                                        >
                                          Abonar esta
                                        </button>
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )
                  ) : (
                    groupedCxc.length === 0 ? (
                      <div className="p-8 text-center text-gray-400 text-sm bg-white rounded-2xl border border-gray-100">
                        No hay cuentas por cobrar de clientes pendientes.
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {groupedCxc.map((g) => {
                          const isExpanded = Boolean(expandedAbonoKeys[g.key]) || (groupedCxc.length === 1 && abonoSearch.trim().length > 0);
                          return (
                            <div key={g.key} className="bg-white rounded-xl border border-gray-200 hover:border-emerald-300 transition-colors overflow-hidden">
                              <div className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                                <div className="min-w-0 flex-1 space-y-1">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className="font-bold text-sm text-gray-900">{g.clienteNombre}</span>
                                    <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200">
                                      {g.items.length} {g.items.length === 1 ? 'factura pendiente' : 'facturas pendientes'}
                                    </span>
                                    {g.sucursales.map((s) => (
                                      <span key={s} className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 uppercase">
                                        {formatSucursalShort(s, sucursalesList)}
                                      </span>
                                    ))}
                                  </div>
                                  <div className="text-[11px] text-gray-500 flex items-center gap-1.5 flex-wrap">
                                    {g.items.slice(0, 4).map((it) => (
                                      <span key={it.id} className="font-mono font-bold text-[10px] bg-blue-50 text-blue-700 border border-blue-100 px-1.5 py-0.5 rounded">
                                        {it.numero_factura || it.id}
                                      </span>
                                    ))}
                                    {g.items.length > 4 && (
                                      <span className="text-[10px] font-bold text-gray-400">+{g.items.length - 4} más</span>
                                    )}
                                    <span className="ml-1">• Orig.: C$ {g.totalOriginal.toFixed(2)}</span>
                                  </div>
                                </div>
                                <div className="flex items-center gap-2 shrink-0 flex-wrap justify-end">
                                  <div className="text-right mr-1">
                                    <div className="text-[10px] text-gray-400 font-bold uppercase">Deuda Total</div>
                                    <div className="font-black text-base text-rose-600">C$ {g.totalSaldo.toFixed(2)}</div>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => toggleAbonoExpand(g.key)}
                                    className="px-2.5 py-1.5 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-bold flex items-center gap-1 cursor-pointer"
                                  >
                                    {isExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                                    Detalle ({g.items.length})
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => openAbonoItem(g.items.length === 1 ? 'cxc' : 'cxc_group', g.items.length === 1 ? g.items[0] : g)}
                                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
                                  >
                                    <Banknote size={13} /> {g.items.length === 1 ? 'Abonar' : 'Abonar Cuenta'}
                                  </button>
                                </div>
                              </div>

                              {isExpanded && (
                                <div className="border-t border-gray-100 bg-emerald-50/30 px-3 py-2.5 space-y-1.5">
                                  {g.items.map((c) => {
                                    const det = getCxcConcepto(c);
                                    return (
                                      <div key={c.id} className="bg-white rounded-lg border border-gray-200 px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                                        <div className="min-w-0 flex-1 space-y-0.5">
                                          <div className="flex items-center gap-1.5 flex-wrap">
                                            <span className="font-mono font-black text-[11px] bg-blue-50 text-blue-700 border border-blue-100 px-1.5 py-0.5 rounded">
                                              {c.numero_factura || c.id}
                                            </span>
                                            <span className="text-gray-500 font-mono text-[11px]">{c.fecha_emision ? formatDateNI(c.fecha_emision) : '-'}</span>
                                            {(c.es_saldo_inicial || c.origen === 'saldo_inicial_cuaderno') && (
                                              <span className="text-[10px] font-bold bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded">Cuaderno</span>
                                            )}
                                          </div>
                                          {det && <div className="text-gray-700 leading-snug">{det}</div>}
                                        </div>
                                        <div className="flex items-center gap-3 shrink-0">
                                          <div className="text-right font-mono">
                                            <div className="text-[10px] text-gray-400">Orig: C$ {Number(c.monto_total || 0).toFixed(2)}</div>
                                            <div className="font-black text-rose-600">Pend: C$ {Number(c.saldo_pendiente || 0).toFixed(2)}</div>
                                          </div>
                                          <button
                                            type="button"
                                            onClick={() => openAbonoItem('cxc', c)}
                                            className="px-2.5 py-1 rounded-lg bg-emerald-100 hover:bg-emerald-200 text-emerald-800 text-[11px] font-bold cursor-pointer whitespace-nowrap"
                                          >
                                            Abonar esta
                                          </button>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )
                  )}
                </div>
              )
            )}

            {activeTab === 'cxp' && (
              selectedCxpItem ? (() => {
                const provName = selectedCxpItem.nombre_proveedor || proveedoresMap[selectedCxpItem.id_proveedor] || 'Proveedor';
                const numFac = selectedCxpItem.numero_factura || selectedCxpItem.id;
                const saldoActual = Number(selectedCxpItem.saldo_pendiente || 0);
                const normMetodo = normalizePaymentMethod(cxpForm.metodo_pago);
                const esEfectivo = normMetodo === 'Efectivo';
                const esBancario = normMetodo === 'Transferencia' || normMetodo === 'Tarjeta' || normMetodo === 'Cheque';

                return (
                  <form onSubmit={handleConfirmCxpPay} className="space-y-4 bg-white p-4 sm:p-5 rounded-2xl border border-sky-200 shadow-sm max-w-2xl mx-auto">
                    <div className="flex items-start justify-between gap-3 border-b border-gray-100 pb-3">
                      <div>
                        <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase bg-sky-100 text-sky-800 px-2 py-0.5 rounded-full">
                          <CreditCard size={11} /> Pago a Proveedor (CxP)
                        </span>
                        <h3 className="font-black text-base text-gray-800 mt-1">{provName}</h3>
                        <p className="text-xs text-gray-500">Factura {numFac} {selectedCxpItem.concepto ? `· ${selectedCxpItem.concepto}` : ''}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedCxpItem(null)}
                        className="text-xs font-bold text-gray-500 hover:text-gray-800 px-3 py-1.5 rounded-lg bg-gray-100 hover:bg-gray-200 cursor-pointer"
                      >
                        ← Volver
                      </button>
                    </div>

                    <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 flex items-center justify-between gap-3">
                      <div>
                        <span className="text-[10px] font-bold uppercase text-slate-500 block">Saldo Pendiente</span>
                        <span className="text-xl font-black text-rose-600">C$ {saldoActual.toFixed(2)}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setCxpForm((p) => ({ ...p, monto: saldoActual.toFixed(2) }))}
                        className="px-3 py-1.5 rounded-lg bg-sky-100 hover:bg-sky-200 text-sky-800 text-xs font-black cursor-pointer"
                      >
                        Liquidar Total
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div>
                        <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Monto a Pagar (C$) *</label>
                        <input
                          type="text"
                          inputMode="decimal"
                          lang="en-US"
                          autoComplete="off"
                          required
                          value={cxpForm.monto}
                          onChange={(e) => setCxpForm((p) => ({ ...p, monto: sanitizeDecimalInput(e.target.value) }))}
                          className="w-full border border-sky-300 bg-sky-50/30 rounded-xl p-2.5 text-base font-black text-sky-900 outline-none focus:ring-2 focus:ring-sky-500 font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Método de Pago *</label>
                        <select
                          value={cxpForm.metodo_pago}
                          onChange={(e) => setCxpForm((p) => ({
                            ...p,
                            metodo_pago: e.target.value,
                            origen_efectivo: '',
                            id_turno: ''
                          }))}
                          className="w-full border border-gray-300 rounded-xl p-2.5 text-sm font-bold bg-gray-50 outline-none focus:ring-2 focus:ring-sky-500"
                        >
                          <option value="Efectivo">Efectivo</option>
                          <option value="Transferencia">Transferencia Bancaria</option>
                          <option value="Tarjeta">Tarjeta</option>
                          <option value="Cheque">Cheque</option>
                        </select>
                      </div>
                    </div>

                    {esEfectivo && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                        <div>
                          <label className="block text-xs font-bold text-gray-600 uppercase mb-1">¿De dónde sale el efectivo? *</label>
                          <select
                            required
                            value={cxpForm.origen_efectivo}
                            onChange={(e) => setCxpForm((p) => ({
                              ...p,
                              origen_efectivo: e.target.value,
                              id_turno: e.target.value === 'caja_pos' ? (activeTurno?.id || '') : ''
                            }))}
                            className="w-full border border-amber-300 bg-amber-50/40 rounded-xl p-2.5 text-sm font-bold text-gray-800 outline-none focus:ring-2 focus:ring-sky-500"
                          >
                            <option value="">— Seleccionar origen del efectivo —</option>
                            <option value="caja_pos">Turno de Caja POS</option>
                            <option value="caja_gerencia">Caja General / Gerencia</option>
                          </select>
                        </div>
                        {cxpForm.origen_efectivo === 'caja_pos' && (
                          <div>
                            <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Turno de Caja POS *</label>
                            <select
                              required
                              value={cxpForm.id_turno}
                              onChange={(e) => setCxpForm((p) => ({ ...p, id_turno: e.target.value }))}
                              className="w-full border border-gray-300 rounded-xl p-2.5 text-xs font-bold bg-white outline-none focus:ring-2 focus:ring-sky-500"
                            >
                              <option value="">— Seleccionar turno —</option>
                              {selectableTurnos.map((t) => (
                                <option key={t.id} value={t.id}>
                                  {t.numero_turno || t.id} · {formatSucursalShort(t.sucursal, sucursalesList)} · {t.estado === 'Abierta' ? '🟢 Abierta' : '⚪ Cerrada'}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                      </div>
                    )}

                    {esBancario && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                        <div>
                          <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Cuenta Bancaria Origen *</label>
                          <select
                            required
                            value={cxpForm.id_cuenta_bancaria}
                            onChange={(e) => setCxpForm((p) => ({ ...p, id_cuenta_bancaria: e.target.value }))}
                            className="w-full border border-gray-300 rounded-xl p-2.5 text-sm font-bold bg-white outline-none focus:ring-2 focus:ring-sky-500"
                          >
                            <option value="">— Seleccionar cuenta —</option>
                            {cuentasBancarias.map((c) => (
                              <option key={c.id} value={c.id}>{c.alias || c.banco} ({c.moneda || 'NIO'})</option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Comprobante / Referencia</label>
                          <input
                            type="text"
                            value={cxpForm.comprobante}
                            onChange={(e) => setCxpForm((p) => ({ ...p, comprobante: e.target.value }))}
                            placeholder="N° recibo o transferencia"
                            className="w-full border border-gray-300 rounded-xl p-2.5 text-sm outline-none focus:ring-2 focus:ring-sky-500"
                          />
                        </div>
                      </div>
                    )}

                    <div>
                      <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Observación (opcional)</label>
                      <input
                        type="text"
                        value={cxpForm.observacion}
                        onChange={(e) => setCxpForm((p) => ({ ...p, observacion: e.target.value }))}
                        placeholder="Ej. Pago de factura a distribuidor"
                        className="w-full border border-gray-300 rounded-xl p-2.5 text-sm outline-none focus:ring-2 focus:ring-sky-500"
                      />
                    </div>

                    <div className="flex justify-end pt-2 border-t border-gray-100">
                      <button
                        type="submit"
                        disabled={submitting}
                        className="bg-sky-600 hover:bg-sky-700 disabled:bg-gray-300 text-white px-5 py-2.5 rounded-xl text-sm font-black flex items-center gap-2 cursor-pointer"
                      >
                        <ShieldCheck size={16} />
                        {submitting ? 'Procesando...' : isPrivilegedUser ? 'Confirmar Pago a Proveedor' : 'Autorizar y Pagar'}
                      </button>
                    </div>
                  </form>
                );
              })() : (
                <div className="space-y-3">
                  <div className="relative">
                    <Search size={15} className="absolute left-3 top-2.5 text-gray-400" />
                    <input
                      type="text"
                      value={cxpSearch}
                      onChange={(e) => setCxpSearch(e.target.value)}
                      placeholder="Buscar proveedor, # factura o concepto..."
                      className="w-full pl-9 pr-3 py-2 border border-gray-200 rounded-xl text-xs sm:text-sm bg-white outline-none focus:ring-2 focus:ring-sky-500"
                    />
                  </div>
                  {filteredCxp.length === 0 ? (
                    <div className="p-8 text-center text-gray-400 text-sm bg-white rounded-2xl border border-gray-100">
                      No hay facturas de proveedores pendientes de pago.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {filteredCxp.map((c) => {
                        const provName = c.nombre_proveedor || proveedoresMap[c.id_proveedor] || 'Proveedor';
                        return (
                          <div key={c.id} className="bg-white rounded-xl border border-gray-200 p-3 hover:border-sky-300 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-mono font-black text-xs bg-sky-50 text-sky-700 border border-sky-100 px-2 py-0.5 rounded">{c.numero_factura || c.id}</span>
                                <span className="font-bold text-sm text-gray-800">{provName}</span>
                                <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 uppercase">{formatSucursalShort(c.sucursal, sucursalesList)}</span>
                              </div>
                              <div className="text-[11px] text-gray-500">
                                {c.fecha_emision ? formatDateNI(c.fecha_emision) : '-'} {c.concepto ? `• ${c.concepto}` : ''}
                              </div>
                            </div>
                            <div className="flex items-center gap-3 shrink-0">
                              <div className="text-right">
                                <div className="text-[10px] text-gray-400 font-bold">Saldo</div>
                                <div className="font-black text-sm text-rose-600">C$ {Number(c.saldo_pendiente || 0).toFixed(2)}</div>
                              </div>
                              <button
                                type="button"
                                onClick={() => openCxpPayPanel(c)}
                                className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
                              >
                                <CreditCard size={13} /> Pagar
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
                              type="text"
                              inputMode="decimal"
                              lang="en-US"
                              autoComplete="off"
                              disabled={avail === 0}
                              value={returnQuantities[idx] ?? 0}
                              onChange={(e) => {
                                const cleaned = sanitizeDecimalInput(e.target.value);
                                const num = parseDecimalInput(cleaned);
                                const val = cleaned === '' || cleaned.endsWith('.')
                                  ? cleaned
                                  : Math.min(avail, Math.max(0, Number.isFinite(num) ? num : 0));
                                setReturnQuantities((prev) => ({ ...prev, [idx]: val }));
                              }}
                              onBlur={() => {
                                const num = parseDecimalInput(returnQuantities[idx]);
                                const clamped = Math.min(avail, Math.max(0, Number.isFinite(num) ? num : 0));
                                setReturnQuantities((prev) => ({ ...prev, [idx]: clamped }));
                              }}
                              className="w-20 border border-gray-300 rounded-lg px-2 py-1.5 text-sm font-black text-center outline-none focus:ring-2 focus:ring-amber-500 font-mono"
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
                          type="text"
                          inputMode="decimal"
                          lang="en-US"
                          autoComplete="off"
                          required
                          value={empDeudaForm.monto_total}
                          onChange={(e) => setEmpDeudaForm((p) => ({ ...p, monto_total: sanitizeDecimalInput(e.target.value) }))}
                          placeholder="0.00"
                          className="w-full border border-gray-300 rounded-xl p-2.5 text-sm font-black outline-none focus:ring-2 focus:ring-purple-500 font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Cuota por pago (opcional)</label>
                        <input
                          type="text"
                          inputMode="decimal"
                          lang="en-US"
                          autoComplete="off"
                          value={empDeudaForm.cuota_por_pago}
                          onChange={(e) => setEmpDeudaForm((p) => ({ ...p, cuota_por_pago: sanitizeDecimalInput(e.target.value) }))}
                          placeholder="Igual al total si se deja vacío"
                          className="w-full border border-gray-300 rounded-xl p-2.5 text-sm outline-none focus:ring-2 focus:ring-purple-500 font-mono"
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
                          type="text"
                          inputMode="decimal"
                          lang="en-US"
                          autoComplete="off"
                          required
                          value={cliDeudaForm.monto_total}
                          onChange={(e) => setCliDeudaForm((p) => ({ ...p, monto_total: sanitizeDecimalInput(e.target.value) }))}
                          placeholder="0.00"
                          className="w-full border border-gray-300 rounded-xl p-2.5 text-sm font-black outline-none focus:ring-2 focus:ring-blue-500 font-mono"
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
