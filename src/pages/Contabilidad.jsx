import React, { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ref, onValue, push, set, update, remove, runTransaction, get } from 'firebase/database';
import { rtdb } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { 
  Landmark, DollarSign, TrendingUp, TrendingDown, Plus, Minus, Search, 
  Calendar, CreditCard, Filter, ArrowUpRight, ArrowDownRight, FileText, 
  Printer, CheckCircle2, AlertCircle, Clock, Trash2, Tag, ShieldAlert,
  Wallet, Building, PieChart, Scale, ArrowRightLeft, Building2, BookOpen, Edit2, Eye, EyeOff, Check, X, Download
} from 'lucide-react';
import { exportToCSV, computeAgingSummary, getAgingBucketKey, AGING_BUCKETS_META } from '../utils/exportUtils';
import toast from 'react-hot-toast';
import { useConfirm } from '../context/ConfirmContext';
import Select from 'react-select';
import TokenizedSearchSelect from '../components/TokenizedSearchSelect';
import BancosManager from '../components/contabilidad/BancosManager';
import AsientoApertura from '../components/contabilidad/AsientoApertura';
import CategoryQuickSelector from '../components/contabilidad/CategoryQuickSelector';
import ModuleStatusBar from '../components/ui/ModuleStatusBar';
import { reverseAndDeleteSale, reverseAndDeletePurchase, reverseAndDeleteContableMov, reverseAndDeleteCashMov, reassignSaleClientReferences, logSystemAudit } from '../utils/integrityService';
import { findMatchingEmployeeForClient } from '../utils/clientEmployeeMatch';
import { getLocalDateKey, getOffsetDateKey, getDocBranch, matchesDateFilter, getPeriodLabel, getSaleBreakdown, formatSucursalLabel, formatSucursalShort, formatDateNI, formatTimeNI, toNicaraguaDateTimeInput } from '../utils/dateUtils';
import { isCashInflowMovement, recalculateTurnoTotals, getSelectableTurnos, paySupplierCxP } from '../utils/cashTurnoService';
import { round2, sanitizeDecimalInput, parseDecimalInput } from '../utils/numberUtils';
import { can } from '../utils/routePermissions';
import {
  getDefaultCategoriesState,
  subscribeAccountingCategories,
  addAccountingCategory,
  renameAccountingCategory,
  toggleAccountingCategory,
  deleteAccountingCategory,
  getActiveCategoryNames
} from '../utils/accountingCategoriesService';

const VALID_CONTAB_TABS = ['flujo', 'bancos', 'apertura', 'cxp', 'resultados', 'categorias'];

export default function Contabilidad() {
  const { confirm, confirmWithReason } = useConfirm();
  const { user, sucursalActiva } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const canFlujo = can(user, 'contabilidad.ver');
  const canBancos = can(user, 'contabilidad.bancos');
  const canApertura = can(user, 'contabilidad.asiento_apertura');
  const canResultados = can(user, 'contabilidad.estado_resultados');
  const canCategorias = can(user, 'contabilidad.categorias');
  const canCxp = can(user, 'cxp.ver');
  const canCrearMov = can(user, 'contabilidad.crear_movimiento');
  const canEditDelMov = can(user, 'contabilidad.editar_eliminar_movimiento');
  const canAbonarCxp = can(user, 'cxp.abonar');
  const canCrearCxp = can(user, 'cxp.crear_manual');

  const allowedContabTabs = React.useMemo(() => {
    const t = [];
    if (canFlujo) t.push('flujo');
    if (canBancos) t.push('bancos');
    if (canApertura) t.push('apertura');
    if (canResultados) t.push('resultados');
    if (canCategorias) t.push('categorias');
    if (canCxp) t.push('cxp');
    return t;
  }, [canFlujo, canBancos, canApertura, canResultados, canCategorias, canCxp]);

  const urlTab = searchParams.get('tab');
  const [activeTab, setActiveTabState] = useState(() => {
    if (VALID_CONTAB_TABS.includes(urlTab) && allowedContabTabs.includes(urlTab)) return urlTab;
    return allowedContabTabs[0] || (canCxp ? 'cxp' : 'flujo');
  });
  const setActiveTab = (tab) => {
    if (!allowedContabTabs.includes(tab)) return;
    setActiveTabState(tab);
    setSearchParams(tab === 'flujo' ? {} : { tab }, { replace: true });
  };
  useEffect(() => {
    if (urlTab && VALID_CONTAB_TABS.includes(urlTab) && allowedContabTabs.includes(urlTab)) {
      if (urlTab !== activeTab) setActiveTabState(urlTab);
    } else if (allowedContabTabs.length > 0 && !allowedContabTabs.includes(activeTab)) {
      setActiveTabState(allowedContabTabs[0]);
    }
  }, [urlTab, allowedContabTabs, activeTab]);
  
  // Datos desde Firebase
  const [movimientos, setMovimientos] = useState([]);
  const [ventas, setVentas] = useState([]);
  const [compras, setCompras] = useState([]);
  const [cxpList, setCxpList] = useState([]);
  const [cxcList, setCxcList] = useState([]);
  const [cuentasBancarias, setCuentasBancarias] = useState([]);
  const [movimientosBancarios, setMovimientosBancarios] = useState([]);
  const [asientoApertura, setAsientoApertura] = useState(null);
  const [allInventory, setAllInventory] = useState({});
  const [productos, setProductos] = useState({});
  const [proveedoresMap, setProveedoresMap] = useState({});
  const [proveedoresList, setProveedoresList] = useState([]);
  const [sucursalesList, setSucursalesList] = useState([]);
  const [turnosCaja, setTurnosCaja] = useState([]);
  const [movimientosCaja, setMovimientosCaja] = useState([]);
  const [usuariosList, setUsuariosList] = useState([]);
  const [usuariosMap, setUsuariosMap] = useState({});
  const [clientesList, setClientesList] = useState([]);
  const [loading, setLoading] = useState(true);

  const isSuperAdmin = user?.rol === 'SuperAdmin';
  const isAdminOrSuper = user?.rol === 'SuperAdmin' || user?.rol === 'Administrador';
  const [categoriesState, setCategoriesState] = useState(() => getDefaultCategoriesState());
  const [catNewEgreso, setCatNewEgreso] = useState('');
  const [catNewIngreso, setCatNewIngreso] = useState('');
  const [catEditing, setCatEditing] = useState(null); // { tipo, id, nombre }
  const [catBusy, setCatBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editMovModal, setEditMovModal] = useState(null);
  const [editMovForm, setEditMovForm] = useState({
    tipo: 'Egreso',
    categoria: '',
    concepto: '',
    monto: '',
    metodo_pago: 'Efectivo',
    origen_efectivo: 'caja_gerencia',
    id_turno: '',
    id_cuenta_bancaria: '',
    sucursal: 'SUC-01',
    beneficiario: '',
    numero_comprobante: '',
    fechaLocal: '',
    motivo_edicion: ''
  });
  const [editVentaModal, setEditVentaModal] = useState(null);
  const [editVentaForm, setEditVentaForm] = useState({
    metodo_pago: 'Efectivo',
    origen_efectivo: 'caja_gerencia',
    id_turno: '',
    id_cuenta_bancaria: '',
    sucursal: 'SUC-01',
    nombre_cliente: '',
    empleado_deudor: '',
    fechaLocal: '',
    motivo_edicion: ''
  });

  // Filtros
  const [filtroSucursal, setFiltroSucursal] = useState('Todas');
  const [filtroPeriodo, setFiltroPeriodo] = useState('mes'); // 'hoy' | 'ayer' | 'fecha' | 'rango' | 'semana' | 'mes' | 'año' | 'todo'
  const [fechaEspecifica, setFechaEspecifica] = useState(() => getLocalDateKey());
  const [fechaDesde, setFechaDesde] = useState(() => getOffsetDateKey(-6));
  const [fechaHasta, setFechaHasta] = useState(() => getLocalDateKey());
  const [filtroTipo, setFiltroTipo] = useState('Todos'); // 'Todos' | 'Ingreso' | 'Egreso'
  const [filtroMetodo, setFiltroMetodo] = useState('Todos');
  const [searchTerm, setSearchTerm] = useState('');

  // Modal para Nuevo Movimiento Manual (Ingreso o Gasto)
  const [isMovModalOpen, setIsMovModalOpen] = useState(false);
  const [movTipo, setMovTipo] = useState('Egreso'); // 'Ingreso' | 'Egreso'
  const [movForm, setMovForm] = useState(() => ({
    categoria: getActiveCategoryNames(getDefaultCategoriesState(), 'Egreso')[0] || 'Servicios Básicos (Luz, Agua, Internet)',
    concepto: '',
    monto: '',
    metodo_pago: 'Efectivo',
    origen_efectivo: '',
    id_turno: '',
    id_cuenta_bancaria: '',
    referencia_bancaria: '',
    numero_comprobante: '',
    beneficiario: '',
    sucursal: 'SUC-01',
    notas: ''
  }));

  // Modal para Abono CxP
  const [abonoModal, setAbonoModal] = useState(null);
  const [abonoForm, setAbonoForm] = useState({
    monto: '',
    metodo_pago: 'Efectivo',
    origen_efectivo: '',
    id_turno: '',
    id_cuenta_bancaria: '',
    comprobante: '',
    observacion: ''
  });

  // Modal para Nueva / Editar Factura o Saldo Inicial (Cuaderno) CxP
  const [isNewCxpModalOpen, setIsNewCxpModalOpen] = useState(false);
  const [editingCxp, setEditingCxp] = useState(null);
  const [cxpSaldoMirror, setCxpSaldoMirror] = useState(true);
  const [showQuickProvCxp, setShowQuickProvCxp] = useState(false);
  const [quickProvCxpForm, setQuickProvCxpForm] = useState({ nombre: '', telefono: '' });
  const [cxpMostrarTodasPendientes, setCxpMostrarTodasPendientes] = useState(true);
  const [cxpAgingFilter, setCxpAgingFilter] = useState('todos');
  const [newCxpForm, setNewCxpForm] = useState({
    origen: 'saldo_inicial_cuaderno',
    id_proveedor: '',
    numero_factura: '',
    concepto: '',
    monto_total: '',
    saldo_pendiente: '',
    fecha_emision: getLocalDateKey(),
    fecha_vencimiento: '',
    sucursal: sucursalActiva || 'SUC-01'
  });

  useEffect(() => {
    // 1. Proveedores
    const provRef = ref(rtdb, 'proveedores');
    const unsubProv = onValue(provRef, (snap) => {
      if (snap.exists()) {
        const map = {};
        const list = [];
        Object.keys(snap.val()).forEach(k => {
          map[k] = snap.val()[k].nombre;
          list.push({ id: k, ...snap.val()[k] });
        });
        setProveedoresMap(map);
        setProveedoresList(list);
      } else {
        setProveedoresMap({});
        setProveedoresList([]);
      }
    });

    // 2. Movimientos Contables Manuales
    const movRef = ref(rtdb, 'movimientos_contables');
    const unsubMov = onValue(movRef, (snap) => {
      if (snap.exists()) {
        const list = Object.keys(snap.val()).map(k => ({
          id: k,
          origen: 'manual',
          ...snap.val()[k]
        }));
        setMovimientos(list);
      } else {
        setMovimientos([]);
      }
    });

    // 3. Ventas
    const venRef = ref(rtdb, 'ventas');
    const unsubVen = onValue(venRef, (snap) => {
      if (snap.exists()) {
        const list = Object.keys(snap.val()).map(k => ({
          id: k,
          ...snap.val()[k]
        }));
        setVentas(list);
      } else {
        setVentas([]);
      }
    });

    // 4. Compras
    const compRef = ref(rtdb, 'compras');
    const unsubComp = onValue(compRef, (snap) => {
      if (snap.exists()) {
        const list = Object.keys(snap.val()).map(k => ({
          id: k,
          ...snap.val()[k]
        }));
        setCompras(list);
      } else {
        setCompras([]);
      }
    });

    // 5. CxP
    const cxpRef = ref(rtdb, 'cxp');
    const unsubCxp = onValue(cxpRef, (snap) => {
      if (snap.exists()) {
        const list = Object.keys(snap.val()).map(k => ({
          id: k,
          ...snap.val()[k]
        }));
        setCxpList(list);
      } else {
        setCxpList([]);
      }
    });

    // 6. CxC
    const cxcRef = ref(rtdb, 'cxc');
    const unsubCxc = onValue(cxcRef, (snap) => {
      if (snap.exists()) {
        const list = Object.keys(snap.val()).map(k => ({
          id: k,
          ...snap.val()[k]
        }));
        setCxcList(list);
      } else {
        setCxcList([]);
      }
      setLoading(false);
    });

    // 7. Cuentas Bancarias
    const bancRef = ref(rtdb, 'cuentas_bancarias');
    const unsubBanc = onValue(bancRef, (snap) => {
      if (snap.exists()) {
        const list = Object.keys(snap.val()).map(k => ({
          id: k,
          ...snap.val()[k]
        }));
        setCuentasBancarias(list);
      } else {
        setCuentasBancarias([]);
      }
    });

    // 8. Movimientos Bancarios
    const movBancRef = ref(rtdb, 'movimientos_bancarios');
    const unsubMovBanc = onValue(movBancRef, (snap) => {
      if (snap.exists()) {
        const list = Object.keys(snap.val()).map(k => ({
          id: k,
          ...snap.val()[k]
        }));
        setMovimientosBancarios(list);
      } else {
        setMovimientosBancarios([]);
      }
    });

    // 9. Asiento Inicial de Apertura
    const aperturaRef = ref(rtdb, 'asiento_apertura/general');
    const unsubApertura = onValue(aperturaRef, (snap) => {
      if (snap.exists()) {
        setAsientoApertura(snap.val());
      } else {
        setAsientoApertura(null);
      }
    });

    // 10. Inventario para autocalcular balance inicial
    const invRef = ref(rtdb, 'inventario');
    const unsubInv = onValue(invRef, (snap) => {
      if (snap.exists()) {
        setAllInventory(snap.val());
      } else {
        setAllInventory({});
      }
    });

    // 11. Catálogo de productos para valorizar costos de inventario
    const prodRef = ref(rtdb, 'productos');
    const unsubProd = onValue(prodRef, (snap) => {
      if (snap.exists()) {
        setProductos(snap.val() || {});
      } else {
        setProductos({});
      }
    });

    // 12. Sucursales activas y Turnos de Caja (para fondos iniciales por sede)
    const sucRef = ref(rtdb, 'configuracion/sucursales');
    const unsubSuc = onValue(sucRef, (snap) => {
      if (snap.exists()) {
        setSucursalesList(Object.entries(snap.val()).map(([id, v]) => ({ id, ...v })).filter(s => s.estado !== 'Inactiva'));
      } else {
        setSucursalesList([]);
      }
    });

    const turnosRef = ref(rtdb, 'turnos_caja');
    const unsubTurnos = onValue(turnosRef, (snap) => {
      if (snap.exists()) {
        setTurnosCaja(Object.entries(snap.val()).map(([id, v]) => ({ id, ...v })));
      } else {
        setTurnosCaja([]);
      }
    });

    const movCajaRef = ref(rtdb, 'movimientos_caja');
    const unsubMovCaja = onValue(movCajaRef, (snap) => {
      if (snap.exists()) {
        setMovimientosCaja(Object.entries(snap.val()).map(([id, v]) => ({ id, ...v })));
      } else {
        setMovimientosCaja([]);
      }
    });

    const usrRef = ref(rtdb, 'usuarios');
    const unsubUsr = onValue(usrRef, (snap) => {
      if (snap.exists()) {
        const val = snap.val();
        const uList = Object.entries(val).map(([id, v]) => ({ id, ...v }));
        const uMap = {};
        uList.forEach(u => { uMap[u.id] = u.nombre_completo || u.usuario || u.id; });
        setUsuariosList(uList);
        setUsuariosMap(uMap);
      } else {
        setUsuariosList([]);
        setUsuariosMap({});
      }
    });

    const unsubCli = onValue(ref(rtdb, 'clientes'), (snap) => {
      setClientesList(snap.exists() ? Object.entries(snap.val()).map(([id, v]) => ({ id, ...v })) : []);
    });

    const unsubCats = subscribeAccountingCategories(setCategoriesState);

    return () => {
      unsubCli();
      unsubCats();
      unsubProv(); unsubMov(); unsubVen(); unsubComp(); unsubCxp(); unsubCxc();
      unsubBanc(); unsubMovBanc(); unsubApertura(); unsubInv(); unsubProd();
      unsubSuc(); unsubTurnos(); unsubMovCaja(); unsubUsr();
    };
  }, []);

  // Consolidar Libro Diario en un solo historial ordenado y sin duplicados
  const getConsolidatedTransactions = () => {
    const list = [];
    const registeredRefs = new Set();
    const registeredMovsByRef = new Map();

    // 1. Movimientos contables directos
    movimientos.forEach(m => {
      list.push({
        id: m.id,
        fecha: m.fecha,
        tipo: m.tipo, // 'Ingreso' | 'Egreso'
        categoria: m.categoria || (m.tipo === 'Ingreso' ? 'Ingreso General' : 'Gasto General'),
        concepto: m.concepto || m.descripcion || 'Movimiento contable manual',
        monto: Number(m.monto || 0),
        metodo_pago: m.metodo_pago || 'Efectivo',
        comprobante: m.numero_comprobante || '-',
        beneficiario: m.beneficiario || '-',
        sucursal: m.sucursal || 'SUC-01',
        usuario: m.usuario || 'Sistema',
        esManual: true,
        rawMov: m
      });
      if (m.id_referencia) {
        registeredRefs.add(m.id_referencia);
        if (!registeredMovsByRef.has(m.id_referencia)) {
          registeredMovsByRef.set(m.id_referencia, []);
        }
        registeredMovsByRef.get(m.id_referencia).push({
          id: m.id,
          fecha: m.fecha || '',
          fechaMs: new Date(m.fecha || 0).getTime(),
          monto: Number(m.monto || 0),
          editado: Boolean(m.fecha_edicion)
        });
      }
      if (m.id_movimiento_caja) registeredRefs.add(m.id_movimiento_caja);
    });

    const matchedMovIdsForAbonos = new Set();

    const isAbonoAlreadyInContables = (parentId, abFecha, abMonto) => {
      const entries = registeredMovsByRef.get(parentId);
      if (!entries || entries.length === 0) return false;
      const tMs = new Date(abFecha || 0).getTime();
      const abDay = getLocalDateKey(abFecha);
      const mVal = Number(abMonto || 0);

      // Prioridad 1: mismo monto y diferencia <= 5 min (tolera truncado de segundos de datetime-local)
      const byTime = entries.find(
        (en) =>
          !matchedMovIdsForAbonos.has(en.id) &&
          Math.abs(en.monto - mVal) < 0.01 &&
          Math.abs(en.fechaMs - tMs) <= 300000
      );
      if (byTime) {
        matchedMovIdsForAbonos.add(byTime.id);
        return true;
      }

      // Prioridad 2: mismo monto y mismo día local o asiento editado (emparejamiento 1-a-1)
      const byDayOrEdited = entries.find(
        (en) =>
          !matchedMovIdsForAbonos.has(en.id) &&
          Math.abs(en.monto - mVal) < 0.01 &&
          (en.editado || (abDay && getLocalDateKey(en.fecha) === abDay))
      );
      if (byDayOrEdited) {
        matchedMovIdsForAbonos.add(byDayOrEdited.id);
        return true;
      }

      return false;
    };

    // 1b. Respaldo de movimientos_caja si alguno no tuviera asiento en movimientos_contables
    movimientosCaja.forEach(mc => {
      if (!mc || registeredRefs.has(mc.id) || (mc.id_deuda_empleado && registeredRefs.has(mc.id_deuda_empleado))) return;
      const montoMc = Number(mc.monto_cordobas ?? mc.monto ?? 0);
      const isInflowMc = isCashInflowMovement(mc);
      const isAdelantoMc = (mc.tipo || '').toLowerCase().includes('adelanto') || (mc.tipo || '').toLowerCase().includes('préstamo');
      list.push({
        id: `mcaja-${mc.id}`,
        fecha: mc.fecha,
        tipo: isInflowMc ? 'Ingreso' : 'Egreso',
        categoria: isInflowMc
          ? (mc.tipo || 'Cobro Cliente (CxC)')
          : (isAdelantoMc
            ? 'Nómina y Adelantos de Salario'
            : (mc.tipo === 'Entrega a Gerencia' ? 'Retiro a Gerencia' : 'Caja Chica')),
        concepto: `${mc.tipo || (isInflowMc ? 'Entrada Caja' : 'Salida Caja')} - ${mc.motivo || 'Movimiento de caja'}${mc.recibido_por ? ` (${mc.recibido_por})` : ''}`,
        monto: montoMc,
        metodo_pago: 'Efectivo',
        comprobante: mc.numero_turno || mc.id,
        beneficiario: mc.pagado_por || mc.recibido_por || '-',
        sucursal: mc.sucursal || 'SUC-01',
        usuario: mc.cajero || 'Cajero',
        esManual: false,
        esMovimientoCaja: true,
        rawMovCaja: mc
      });
    });

    // 2. Ventas POS: contado/banco entran como Ingreso; crédito/crédito empleado se muestran como Créditos (no afectan caja hasta cobro/deducción)
    ventas.forEach(v => {
      if (!v || v.estado === 'Anulada' || registeredRefs.has(v.id)) return;
      const isEmpCredit = v.metodo_pago === 'Crédito Empleado';
      const isClientCredit = v.metodo_pago === 'Crédito';
      const cliNombre = isEmpCredit
        ? (v.nombre_empleado_deudor || usuariosMap[v.empleado_deudor] || v.nombre_cliente || 'Empleado')
        : (v.nombre_cliente || v.cliente?.nombre || 'Cliente de Mostrador');
      const breakdown = getSaleBreakdown(v);
      const detallesServicio = Array.isArray(v.items)
        ? v.items
            .filter((it) => it?.detalle_servicio && String(it.detalle_servicio).trim() !== '')
            .map((it) => `${it.name || it.nombre || 'Servicio'}: ${String(it.detalle_servicio).trim()}`)
        : [];

      if (isClientCredit || isEmpCredit) {
        list.push({
          id: `ven-${v.id}`,
          ventaId: v.id,
          fecha: v.fecha,
          tipo: 'Crédito',
          afectaCaja: false,
          esCredito: true,
          categoria: isEmpCredit ? 'Crédito a Empleado (Deducción RRHH)' : 'Venta a Crédito Cliente (CxC)',
          concepto: `Factura ${v.numero_factura || v.id} - ${cliNombre} (${isEmpCredit ? 'Cargo a Nómina' : 'CxC'})`,
          detallesServicio,
          monto: Number(v.total || 0),
          metodo_pago: v.metodo_pago,
          comprobante: v.numero_factura || v.id,
          beneficiario: cliNombre,
          sucursal: v.sucursal || 'SUC-01',
          usuario: v.cajero || 'Cajero POS',
          cajero: v.cajero || 'Cajero POS',
          esVentaPOS: true,
          breakdown,
          esManual: false,
          rawVenta: v
        });
      } else {
        list.push({
          id: `ven-${v.id}`,
          ventaId: v.id,
          fecha: v.fecha,
          tipo: 'Ingreso',
          categoria: 'Ventas Mostrador y Taller (POS)',
          concepto: `Factura ${v.numero_factura || v.id} - ${cliNombre}`,
          detallesServicio,
          monto: Number(v.total || 0),
          metodo_pago: v.metodo_pago || 'Efectivo',
          comprobante: v.numero_factura || v.id,
          beneficiario: cliNombre,
          sucursal: v.sucursal || 'SUC-01',
          usuario: v.cajero || 'Cajero POS',
          cajero: v.cajero || 'Cajero POS',
          esVentaPOS: true,
          breakdown,
          esManual: false,
          rawVenta: v
        });
      }
    });

    // 3. Compras al contado (las de crédito se contabilizan en el abono a CxP; omitir anuladas y evitar duplicar si ya existe en movimientos_contables)
    compras.forEach(c => {
      if (c && c.estado !== 'Anulada' && c.metodo_pago !== 'Crédito' && !registeredRefs.has(c.id)) {
        list.push({
          id: `comp-${c.id}`,
          compraId: c.id,
          fecha: c.fecha,
          tipo: 'Egreso',
          categoria: 'Compra de Repuestos (Contado)',
          concepto: `Compra ${c.numero_factura || ''} - ${c.nombre_proveedor || 'Proveedor'}`,
          monto: Number(c.total || 0),
          metodo_pago: c.metodo_pago || 'Efectivo',
          comprobante: c.numero_factura || c.id,
          beneficiario: c.nombre_proveedor || 'Proveedor',
          sucursal: c.sucursal || 'SUC-01',
          usuario: c.usuario_registro || 'Compras',
          esManual: false,
          esCompra: true,
          rawCompra: c
        });
      }
    });

    // 4. Abonos de CxP si no están ya en movimientos_contables (evaluado por abono individual)
    cxpList.forEach(cxp => {
      if (cxp.historial_abonos && Array.isArray(cxp.historial_abonos)) {
        cxp.historial_abonos.forEach((ab, idx) => {
          const abId = `cxp-abono-${cxp.id}-${idx}`;
          if (!isAbonoAlreadyInContables(cxp.id, ab.fecha, ab.monto) && !registeredRefs.has(abId)) {
            list.push({
              id: abId,
              fecha: ab.fecha,
              tipo: 'Egreso',
              categoria: 'Pago a Proveedor (CxP)',
              concepto: `Abono a Factura ${cxp.numero_factura || ''} (${proveedoresMap[cxp.id_proveedor] || 'Proveedor'})`,
              monto: Number(ab.monto || 0),
              metodo_pago: ab.metodo_pago || 'Efectivo',
              comprobante: cxp.numero_factura || '-',
              beneficiario: proveedoresMap[cxp.id_proveedor] || 'Proveedor',
              sucursal: cxp.sucursal || 'SUC-01',
              usuario: 'Administración',
              esManual: false
            });
          }
        });
      }
    });

    // 5. Abonos de CxC si no están ya en movimientos_contables (evaluado por abono individual)
    cxcList.forEach(cxc => {
      if (cxc.historial_abonos && Array.isArray(cxc.historial_abonos)) {
        cxc.historial_abonos.forEach((ab, idx) => {
          const abId = `cxc-abono-${cxc.id}-${idx}`;
          if (!isAbonoAlreadyInContables(cxc.id, ab.fecha, ab.monto) && !registeredRefs.has(abId)) {
            list.push({
              id: abId,
              fecha: ab.fecha,
              tipo: 'Ingreso',
              categoria: 'Cobro de Crédito (CxC)',
              concepto: `Abono a Factura ${cxc.numero_factura || ''}`,
              monto: Number(ab.monto || 0),
              metodo_pago: ab.metodo_pago || 'Efectivo',
              comprobante: cxc.numero_factura || '-',
              beneficiario: 'Cliente',
              sucursal: cxc.sucursal || 'SUC-01',
              usuario: 'Caja',
              esManual: false
            });
          }
        });
      }
    });

    return list.sort((a, b) => new Date(b.fecha || 0) - new Date(a.fecha || 0));
  };

  const allTransactions = getConsolidatedTransactions();

  // Filtrado por fecha (local, sin desfase UTC)
  const matchesPeriod = (isoString) => {
    if (!isoString) return true;
    return matchesDateFilter(isoString, {
      periodo: filtroPeriodo,
      fechaEspecifica,
      fechaDesde,
      fechaHasta
    });
  };

  const transactionsInScope = allTransactions.filter(item => {
    if (filtroSucursal !== 'Todas' && item.sucursal !== filtroSucursal) return false;
    return matchesPeriod(item.fecha);
  });

  const filteredTransactions = transactionsInScope.filter(item => {
    if (filtroTipo !== 'Todos' && item.tipo !== filtroTipo) return false;
    if (filtroMetodo !== 'Todos' && item.metodo_pago !== filtroMetodo) return false;

    if (searchTerm.trim() !== '') {
      const t = searchTerm.toLowerCase();
      const match = (item.concepto || '').toLowerCase().includes(t) ||
                    (item.categoria || '').toLowerCase().includes(t) ||
                    (item.comprobante || '').toLowerCase().includes(t) ||
                    (item.beneficiario || '').toLowerCase().includes(t) ||
                    (item.usuario || '').toLowerCase().includes(t) ||
                    (item.detallesServicio || []).join(' ').toLowerCase().includes(t);
      if (!match) return false;
    }

    return true;
  });

  // Total Deuda en CxP activa (respeta filtro de sucursal)
  const totalDeudaCxP = cxpList
    .filter(c => c.estado === 'Pendiente' && (filtroSucursal === 'Todas' || (c.sucursal || 'SUC-01') === filtroSucursal))
    .reduce((sum, c) => sum + (c.saldo_pendiente || 0), 0);

  // Cajas iniciales del período filtrado
  const turnosEnScope = turnosCaja.filter(t => {
    if (filtroSucursal !== 'Todas' && (t.sucursal || 'SUC-01') !== filtroSucursal) return false;
    return matchesPeriod(t.fecha_apertura);
  });
  const totalFondosInicialesScope = turnosEnScope.reduce((sum, t) => sum + Number(t.total_inicial_cordobas || 0), 0);

  // Cálculos de Totales y KPIs
  const totalIngresos = filteredTransactions
    .filter(t => t.tipo === 'Ingreso')
    .reduce((sum, t) => sum + t.monto, 0);

  const totalEgresos = filteredTransactions
    .filter(t => t.tipo === 'Egreso')
    .reduce((sum, t) => sum + t.monto, 0);

  const totalCreditosEmitidos = filteredTransactions
    .filter(t => t.tipo === 'Crédito')
    .reduce((sum, t) => sum + t.monto, 0);

  const flujoNeto = totalIngresos - totalEgresos;

  const toLocalDateTimeInput = (iso) => toNicaraguaDateTimeInput(iso || new Date());

  const turnosAbiertos = turnosCaja.filter(t => t && t.estado === 'Abierta');

  const handleOpenEditMov = (tx) => {
    const m = tx.rawMov || {};
    const linkedMc = movimientosCaja.find((mc) =>
      mc && (
        (m.id_movimiento_caja && mc.id === m.id_movimiento_caja) ||
        (m.id_referencia && mc.id === m.id_referencia) ||
        (m.id_referencia && mc.id_deuda_empleado === m.id_referencia && (!m.id_turno || mc.id_turno === m.id_turno))
      )
    );
    const existingTurnoId = linkedMc?.id_turno || m.id_turno || '';
    setEditMovModal(tx);
    setEditMovForm({
      tipo: m.tipo || tx.tipo || 'Egreso',
      categoria: m.categoria || tx.categoria || '',
      concepto: m.concepto || m.descripcion || tx.concepto || '',
      monto: String(m.monto ?? tx.monto ?? ''),
      metodo_pago: m.metodo_pago || tx.metodo_pago || 'Efectivo',
      origen_efectivo: existingTurnoId ? 'caja_pos' : 'caja_gerencia',
      id_turno: existingTurnoId,
      id_cuenta_bancaria: m.id_cuenta_bancaria || '',
      sucursal: m.sucursal || tx.sucursal || 'SUC-01',
      beneficiario: m.beneficiario || tx.beneficiario || '',
      numero_comprobante: m.numero_comprobante || tx.comprobante || '',
      fechaLocal: toLocalDateTimeInput(m.fecha || tx.fecha),
      motivo_edicion: ''
    });
  };

  const handleSaveEditMov = async (e) => {
    e.preventDefault();
    if (saving || !editMovModal || !isSuperAdmin) return;
    const newMonto = round2(parseDecimalInput(editMovForm.monto));
    if (!Number.isFinite(newMonto) || newMonto <= 0) return toast.error('El monto debe ser mayor a 0');

    const m = editMovModal.rawMov || {};
    const oldMonto = round2(Number(m.monto ?? editMovModal.monto ?? 0));
    const oldTipo = m.tipo || editMovModal.tipo;
    const linkedCategory = String(m.categoria || '').toLowerCase();
    const isLinkedDocPayment = Boolean(
      m.id_referencia && (
        linkedCategory.includes('cxc') ||
        linkedCategory.includes('cxp') ||
        linkedCategory.includes('nómina') ||
        linkedCategory.includes('nomina') ||
        linkedCategory.includes('abono') ||
        linkedCategory.includes('crédito') ||
        linkedCategory.includes('credito')
      )
    );
    if (isLinkedDocPayment && (Math.abs(newMonto - oldMonto) > 0.009 || editMovForm.tipo !== oldTipo)) {
      return toast.error('Este asiento está vinculado a CxC, CxP, deuda o nómina. Revierte la operación desde su módulo origen antes de cambiar monto o tipo.');
    }

    const wantsCajaPos = editMovForm.metodo_pago === 'Efectivo' && editMovForm.origen_efectivo === 'caja_pos';
    const wantsBank = editMovForm.metodo_pago === 'Transferencia' || editMovForm.metodo_pago === 'Tarjeta' || editMovForm.metodo_pago === 'Cheque';
    if (wantsCajaPos && !editMovForm.id_turno) {
      return toast.error('Selecciona el turno de Caja POS vinculado.');
    }
    if (wantsBank && cuentasBancarias.length > 0 && !editMovForm.id_cuenta_bancaria) {
      return toast.error('Selecciona la cuenta bancaria afectada.');
    }

    setSaving(true);
    try {
      const oldBankId = m.id_cuenta_bancaria || '';
      const newBankId = wantsBank ? (editMovForm.id_cuenta_bancaria || '') : '';
      const newSentido = editMovForm.tipo === 'Ingreso' ? 'ingreso' : 'egreso';
      const origLocal = toLocalDateTimeInput(m.fecha || editMovModal.fecha);
      const newFechaIso = (editMovForm.fechaLocal && editMovForm.fechaLocal !== origLocal)
        ? new Date(editMovForm.fechaLocal.includes('Z') || /[+-]\d{2}:\d{2}$/.test(editMovForm.fechaLocal) ? editMovForm.fechaLocal : `${editMovForm.fechaLocal}-06:00`).toISOString()
        : (m.fecha || new Date().toISOString());

      // Identificar vínculo previo con movimientos_caja / turnos_caja
      const linkedMc = movimientosCaja.find((mc) =>
        mc && (
          (m.id_movimiento_caja && mc.id === m.id_movimiento_caja) ||
          (m.id_referencia && mc.id === m.id_referencia) ||
          (m.id_referencia && mc.id_deuda_empleado === m.id_referencia && (!m.id_turno || mc.id_turno === m.id_turno))
        )
      );
      const oldMcId = linkedMc?.id || m.id_movimiento_caja || (m.id_turno && m.id_referencia ? m.id_referencia : null);
      const oldTurnoId = linkedMc?.id_turno || m.id_turno || '';
      const targetTurnoId = wantsCajaPos ? editMovForm.id_turno : '';
      const targetTurnoObj = targetTurnoId ? turnosCaja.find(t => t.id === targetTurnoId) : null;
      const newBankObj = newBankId ? cuentasBancarias.find(c => c.id === newBankId) : null;

      let finalMcId = oldMcId || null;
      let finalTurnoId = targetTurnoId || null;
      let finalCajaId = targetTurnoObj?.id_caja || (targetTurnoId === oldTurnoId ? (m.id_caja || null) : null);

      const movContUpdate = {
        tipo: editMovForm.tipo,
        categoria: editMovForm.categoria.trim() || 'General',
        concepto: editMovForm.concepto.trim(),
        monto: newMonto,
        metodo_pago: editMovForm.metodo_pago,
        sucursal: editMovForm.sucursal,
        beneficiario: editMovForm.beneficiario.trim() || 'N/A',
        numero_comprobante: editMovForm.numero_comprobante.trim() || 'N/A',
        fecha: newFechaIso,
        editado_por: user?.nombre_completo || 'SuperAdmin',
        fecha_edicion: new Date().toISOString(),
        motivo_edicion: editMovForm.motivo_edicion.trim() || 'Corrección administrativa',
        origen_efectivo: wantsCajaPos ? 'caja_pos' : (editMovForm.metodo_pago === 'Efectivo' ? 'caja_gerencia' : null),
        id_cuenta_bancaria: newBankObj ? newBankObj.id : null,
        nombre_cuenta_bancaria: newBankObj ? newBankObj.alias : null
      };

      // Manejar los 4 casos de vínculo con turno POS sin duplicar asientos contables
      if (!oldTurnoId && targetTurnoId) {
        const mcKey = push(ref(rtdb, `turnos_caja/${targetTurnoId}/movimientos`)).key;
        const mcData = {
          id: mcKey,
          id_turno: targetTurnoId,
          numero_turno: targetTurnoObj?.numero_turno || '',
          sucursal: targetTurnoObj?.sucursal || editMovForm.sucursal,
          fecha: newFechaIso,
          sentido: newSentido,
          tipo: editMovForm.categoria.trim() || (newSentido === 'ingreso' ? 'Entrada de Caja' : 'Gasto / Salida de Caja'),
          moneda: 'NIO',
          monto: newMonto,
          tipo_cambio: 1,
          monto_cordobas: newMonto,
          cajero: m.usuario || user?.nombre_completo || 'SuperAdmin',
          autorizado_por: user?.nombre_completo || 'SuperAdmin',
          recibido_por: editMovForm.beneficiario.trim() || 'N/A',
          motivo: editMovForm.concepto.trim(),
          id_movimiento_contable: editMovModal.id
        };
        await set(ref(rtdb, `turnos_caja/${targetTurnoId}/movimientos/${mcKey}`), mcData);
        await set(ref(rtdb, `movimientos_caja/${mcKey}`), mcData);
        finalMcId = mcKey;
        finalTurnoId = targetTurnoId;
        finalCajaId = targetTurnoObj?.id_caja || null;
      } else if (oldTurnoId && !targetTurnoId) {
        if (oldMcId) {
          await set(ref(rtdb, `movimientos_caja/${oldMcId}`), null).catch(() => {});
          await set(ref(rtdb, `turnos_caja/${oldTurnoId}/movimientos/${oldMcId}`), null).catch(() => {});
        }
        finalMcId = null;
        finalTurnoId = null;
        finalCajaId = null;
      } else if (oldTurnoId && targetTurnoId && oldTurnoId !== targetTurnoId) {
        if (oldMcId) {
          await set(ref(rtdb, `movimientos_caja/${oldMcId}`), null).catch(() => {});
          await set(ref(rtdb, `turnos_caja/${oldTurnoId}/movimientos/${oldMcId}`), null).catch(() => {});
        }
        const mcKey = push(ref(rtdb, `turnos_caja/${targetTurnoId}/movimientos`)).key;
        const mcData = {
          id: mcKey,
          id_turno: targetTurnoId,
          numero_turno: targetTurnoObj?.numero_turno || '',
          sucursal: targetTurnoObj?.sucursal || editMovForm.sucursal,
          fecha: newFechaIso,
          sentido: newSentido,
          tipo: editMovForm.categoria.trim() || (newSentido === 'ingreso' ? 'Entrada de Caja' : 'Gasto / Salida de Caja'),
          moneda: 'NIO',
          monto: newMonto,
          tipo_cambio: 1,
          monto_cordobas: newMonto,
          cajero: m.usuario || user?.nombre_completo || 'SuperAdmin',
          autorizado_por: user?.nombre_completo || 'SuperAdmin',
          recibido_por: editMovForm.beneficiario.trim() || 'N/A',
          motivo: editMovForm.concepto.trim(),
          id_movimiento_contable: editMovModal.id
        };
        await set(ref(rtdb, `turnos_caja/${targetTurnoId}/movimientos/${mcKey}`), mcData);
        await set(ref(rtdb, `movimientos_caja/${mcKey}`), mcData);
        finalMcId = mcKey;
        finalTurnoId = targetTurnoId;
        finalCajaId = targetTurnoObj?.id_caja || null;
      } else if (oldTurnoId && targetTurnoId && oldTurnoId === targetTurnoId) {
        if (oldMcId) {
          const mcPayload = {
            sentido: newSentido,
            monto: newMonto,
            monto_cordobas: newMonto,
            sucursal: editMovForm.sucursal,
            motivo: editMovForm.concepto.trim(),
            recibido_por: editMovForm.beneficiario.trim() || 'N/A',
            fecha: newFechaIso
          };
          await update(ref(rtdb, `movimientos_caja/${oldMcId}`), mcPayload).catch(() => {});
          await update(ref(rtdb, `turnos_caja/${oldTurnoId}/movimientos/${oldMcId}`), mcPayload).catch(() => {});
        }
      }

      movContUpdate.id_movimiento_caja = finalMcId;
      movContUpdate.id_turno = finalTurnoId;
      movContUpdate.id_caja = finalCajaId;

      await update(ref(rtdb, `movimientos_contables/${editMovModal.id}`), movContUpdate);

      // Recalcular turnos afectados (abiertos o cerrados, incluyendo diferencia_cordobas)
      if (oldTurnoId) await recalculateTurnoTotals(oldTurnoId);
      if (targetTurnoId && targetTurnoId !== oldTurnoId) await recalculateTurnoTotals(targetTurnoId);

      // Sincronizar saldos bancarios (mismo banco, cambio de banco, entrar/salir de banco)
      const oldSigned = oldTipo === 'Ingreso' ? oldMonto : -oldMonto;
      const newSigned = editMovForm.tipo === 'Ingreso' ? newMonto : -newMonto;
      let nextMovBancarioId = m.id_movimiento_bancario || null;
      if (oldBankId && oldBankId === newBankId) {
        const deltaSigned = round2(newSigned - oldSigned);
        if (Math.abs(deltaSigned) > 0.001) {
          const txBank = await runTransaction(ref(rtdb, `cuentas_bancarias/${oldBankId}/saldo_actual`), (cur) => {
            return round2((Number(cur) || 0) + deltaSigned);
          });
          if (m.id_movimiento_bancario) {
            const newPost = round2(txBank.snapshot.val());
            await update(ref(rtdb, `movimientos_bancarios/${m.id_movimiento_bancario}`), {
              tipo: editMovForm.tipo,
              monto: newMonto,
              saldo_posterior: newPost,
              concepto: editMovForm.concepto.trim(),
              fecha: newFechaIso,
              sucursal: editMovForm.sucursal
            }).catch(() => {});
          }
        }
      } else {
        if (oldBankId) {
          await runTransaction(ref(rtdb, `cuentas_bancarias/${oldBankId}/saldo_actual`), (cur) => {
            return round2((Number(cur) || 0) - oldSigned);
          });
          if (m.id_movimiento_bancario) {
            await remove(ref(rtdb, `movimientos_bancarios/${m.id_movimiento_bancario}`)).catch(() => {});
          }
          nextMovBancarioId = null;
        }
        if (newBankId && newBankObj) {
          const txBank = await runTransaction(ref(rtdb, `cuentas_bancarias/${newBankId}/saldo_actual`), (cur) => {
            return round2((Number(cur) || 0) + newSigned);
          });
          const saldoPost = round2(txBank.snapshot.val());
          const saldoAnt = round2(saldoPost - newSigned);
          const newMbRef = push(ref(rtdb, 'movimientos_bancarios'));
          nextMovBancarioId = newMbRef.key;
          await set(newMbRef, {
            id_cuenta: newBankObj.id,
            nombre_cuenta: newBankObj.alias,
            banco: newBankObj.banco,
            moneda: newBankObj.moneda,
            fecha: newFechaIso,
            tipo: editMovForm.tipo,
            razon_movimiento: editMovForm.categoria.trim() || 'Corrección Contable',
            concepto: editMovForm.concepto.trim(),
            monto: newMonto,
            referencia_bancaria: editMovForm.numero_comprobante.trim() || 'N/A',
            comprobante_relacionado: editMovModal.id,
            saldo_anterior: saldoAnt,
            saldo_posterior: saldoPost,
            beneficiario_o_depositante: editMovForm.beneficiario.trim() || 'N/A',
            usuario: user?.nombre_completo || 'SuperAdmin',
            sucursal: editMovForm.sucursal,
            notas: `Ajustado desde edición contable (${editMovForm.motivo_edicion.trim() || 'Corrección'})`
          });
        }
      }
      if (nextMovBancarioId !== (m.id_movimiento_bancario || null)) {
        await update(ref(rtdb, `movimientos_contables/${editMovModal.id}`), {
          id_movimiento_bancario: nextMovBancarioId
        }).catch(() => {});
      }

      await logSystemAudit({
        modulo: 'Contabilidad',
        accion: 'EDITAR_ASIENTO_CONTABLE',
        entidadId: editMovModal.id,
        referencia: editMovForm.numero_comprobante.trim() || editMovModal.id,
        sucursal: editMovForm.sucursal,
        usuario: user?.nombre_completo || 'SuperAdmin',
        motivo: editMovForm.motivo_edicion.trim() || 'Corrección administrativa',
        monto: newMonto,
        resumen: `Asiento editado: ${oldTipo} C$ ${oldMonto.toFixed(2)} → ${editMovForm.tipo} C$ ${newMonto.toFixed(2)} (${editMovForm.concepto.trim()}).`
      }).catch(() => {});

      toast.success(
        targetTurnoId
          ? `Movimiento vinculado y recalculado en turno ${targetTurnoObj?.numero_turno || targetTurnoId}`
          : 'Movimiento contable corregido y sincronizado'
      );
      setEditMovModal(null);
    } catch (err) {
      toast.error('Error al corregir movimiento: ' + err.message);
    } finally {
      setSaving(false);
    }
  };

  const ventaClienteOptions = (() => {
    const matchedEmpIds = new Set();
    const activos = usuariosList.filter(u => u.estado === 'Activo');
    const opts = [
      { id: 'MOSTRADOR', value: 'MOSTRADOR', label: 'CLIENTE DE MOSTRADOR', sublabel: 'Venta rápida sin registro' },
      ...clientesList.map(c => {
        const emp = findMatchingEmployeeForClient(c, activos);
        if (emp) matchedEmpIds.add(emp.id);
        return {
          id: c.id,
          value: c.id,
          label: c.nombre,
          sublabel: [emp ? 'Empleado' : '', c.cedula ? `Céd: ${c.cedula}` : '', c.telefono1 ? `Tel: ${c.telefono1}` : ''].filter(Boolean).join(' • '),
          badge: emp ? 'Empleado' : null,
          badgeColor: 'purple',
          searchFields: [c.nombre, c.cedula, c.telefono1, emp ? 'empleado' : '']
        };
      })
    ];
    activos.filter(u => !matchedEmpIds.has(u.id)).forEach(u => {
      opts.push({
        id: `EMP_${u.id}`,
        value: `EMP_${u.id}`,
        label: u.nombre_completo,
        sublabel: [u.funcion || 'Colaborador', u.cedula ? `Céd: ${u.cedula}` : ''].filter(Boolean).join(' • '),
        badge: 'Empleado',
        badgeColor: 'purple',
        searchFields: [u.nombre_completo, u.cedula, 'empleado']
      });
    });
    return opts;
  })();

  const handleOpenEditVenta = (tx) => {
    const v = tx.rawVenta || {};
    const mp = v.metodo_pago || 'Efectivo';
    const defBank = (mp === 'Transferencia' || mp === 'Tarjeta')
      ? (v.id_cuenta_bancaria || cuentasBancarias.find(c => mp === 'Tarjeta' ? c.recibir_tarjetas_pos : c.recibir_transferencias_pos)?.id || cuentasBancarias[0]?.id || '')
      : '';
    setEditVentaModal(tx);
    setEditVentaForm({
      metodo_pago: mp,
      id_cuenta_bancaria: defBank,
      sucursal: v.sucursal || 'SUC-01',
      nombre_cliente: v.nombre_cliente || '',
      id_cliente: v.id_cliente || 'MOSTRADOR',
      empleado_deudor: v.empleado_deudor || '',
      fechaLocal: toLocalDateTimeInput(v.fecha || tx.fecha),
      motivo_edicion: ''
    });
  };

  const handleSaveEditVenta = async (e) => {
    e.preventDefault();
    if (saving || !editVentaModal || !isSuperAdmin) return;
    if (editVentaForm.metodo_pago === 'Crédito Empleado' && !editVentaForm.empleado_deudor) {
      return toast.error('Selecciona el empleado deudor para Crédito Empleado');
    }
    if (editVentaForm.metodo_pago === 'Crédito' && (!editVentaForm.id_cliente || editVentaForm.id_cliente === 'MOSTRADOR')) {
      return toast.error('Selecciona un cliente registrado (no Mostrador) para asignar una factura a Crédito.');
    }

    setSaving(true);
    try {
      const v = editVentaModal.rawVenta || {};
      const ventaId = editVentaModal.ventaId || v.id;
      const netoVenta = Math.max(0, round2(Number(v.total || editVentaModal.monto || 0) - Number(v.total_devuelto || 0)));

      if (v.metodo_pago === 'Crédito' && editVentaForm.metodo_pago !== 'Crédito') {
        const cxcSnapCheck = await get(ref(rtdb, 'cxc'));
        if (cxcSnapCheck.exists()) {
          for (const [k, c] of Object.entries(cxcSnapCheck.val())) {
            if (c && (c.id_factura === ventaId || (v.numero_factura && c.numero_factura === v.numero_factura))) {
              const hist = Array.isArray(c.historial_abonos) ? c.historial_abonos : (c.historial_abonos ? Object.values(c.historial_abonos) : []);
              if (hist.length > 0 || Number(c.saldo_pendiente) < Number(c.monto_total) - 0.01) {
                toast.error(`No se puede cambiar el método: la CxC (${k}) ya tiene abonos registrados.`);
                return;
              }
            }
          }
        }
      }
      if (v.metodo_pago === 'Crédito Empleado' && editVentaForm.metodo_pago !== 'Crédito Empleado') {
        const deudasSnapCheck = await get(ref(rtdb, 'deudas_empleados'));
        if (deudasSnapCheck.exists()) {
          for (const [k, d] of Object.entries(deudasSnapCheck.val())) {
            if (d && (d.id_factura === ventaId || (v.numero_factura && d.numero_factura === v.numero_factura))) {
              const hist = Array.isArray(d.historial_abonos) ? d.historial_abonos : (d.historial_abonos ? Object.values(d.historial_abonos) : []);
              if (hist.length > 0 || Number(d.saldo_pendiente) < Number(d.monto_total) - 0.01) {
                toast.error(`No se puede cambiar el método: la deuda de empleado (${k}) ya tiene abonos o deducciones.`);
                return;
              }
            }
          }
        }
      }

      const empNombre = editVentaForm.metodo_pago === 'Crédito Empleado'
        ? (usuariosMap[editVentaForm.empleado_deudor] || 'Empleado')
        : null;
      const finalClienteName = (editVentaForm.metodo_pago === 'Crédito Empleado' && empNombre && (!editVentaForm.nombre_cliente || editVentaForm.nombre_cliente === 'CLIENTE DE MOSTRADOR'))
        ? `${empNombre} (Empleado)`
        : editVentaForm.nombre_cliente.trim();
      const newFechaIso = editVentaForm.fechaLocal
        ? new Date(editVentaForm.fechaLocal.includes('Z') || /[+-]\d{2}:\d{2}$/.test(editVentaForm.fechaLocal) ? editVentaForm.fechaLocal : `${editVentaForm.fechaLocal}-06:00`).toISOString()
        : (v.fecha || new Date().toISOString());

      const newIsBank = editVentaForm.metodo_pago === 'Transferencia' || editVentaForm.metodo_pago === 'Tarjeta';
      const oldIsBank = v.metodo_pago === 'Transferencia' || v.metodo_pago === 'Tarjeta';
      const montoVenta = netoVenta;
      const selectedBank = newIsBank
        ? (cuentasBancarias.find(c => c.id === editVentaForm.id_cuenta_bancaria) ||
            cuentasBancarias.find(c => editVentaForm.metodo_pago === 'Tarjeta' ? c.recibir_tarjetas_pos : c.recibir_transferencias_pos) ||
            cuentasBancarias[0] || null)
        : null;

      await update(ref(rtdb, `ventas/${ventaId}`), {
        metodo_pago: editVentaForm.metodo_pago,
        id_cuenta_bancaria: selectedBank ? selectedBank.id : null,
        nombre_cuenta_bancaria: selectedBank ? selectedBank.alias : null,
        sucursal: editVentaForm.sucursal,
        sucursal_nombre: formatSucursalLabel(editVentaForm.sucursal, sucursalesList),
        id_cliente: editVentaForm.id_cliente || 'MOSTRADOR',
        nombre_cliente: finalClienteName || 'CLIENTE DE MOSTRADOR',
        empleado_deudor: editVentaForm.metodo_pago === 'Crédito Empleado' ? editVentaForm.empleado_deudor : null,
        nombre_empleado_deudor: empNombre,
        fecha: newFechaIso,
        editado_por: user?.nombre_completo || 'SuperAdmin',
        fecha_edicion: new Date().toISOString(),
        motivo_edicion: editVentaForm.motivo_edicion.trim() || 'Corrección administrativa de factura'
      });

      if ((editVentaForm.id_cliente || 'MOSTRADOR') !== (v.id_cliente || 'MOSTRADOR') || finalClienteName !== v.nombre_cliente) {
        await reassignSaleClientReferences({
          venta: { ...v, id: ventaId },
          newClienteId: editVentaForm.id_cliente || 'MOSTRADOR',
          newClienteNombre: finalClienteName || 'CLIENTE DE MOSTRADOR'
        });
      }

      // Sincronizar movimientos bancarios si entra, sale o cambia cuenta bancaria
      if (oldIsBank || newIsBank) {
        const mbSnap = await get(ref(rtdb, 'movimientos_bancarios'));
        const existingMbs = mbSnap.exists()
          ? Object.entries(mbSnap.val())
              .map(([id, mb]) => ({ id, ...mb }))
              .filter(mb => mb && (mb.id_venta === ventaId || (v.numero_factura && mb.comprobante_relacionado === v.numero_factura && mb.razon_movimiento?.startsWith('Venta POS'))))
          : [];

        if (!newIsBank && existingMbs.length > 0) {
          for (const mb of existingMbs) {
            if (mb.id_cuenta && Number(mb.monto || 0) > 0) {
              await runTransaction(ref(rtdb, `cuentas_bancarias/${mb.id_cuenta}/saldo_actual`), (cur) => {
                return Number(((Number(cur) || 0) - Number(mb.monto)).toFixed(2));
              });
            }
            await remove(ref(rtdb, `movimientos_bancarios/${mb.id}`));
          }
        } else if (newIsBank && selectedBank) {
          const sameAccount = existingMbs.length === 1 && existingMbs[0].id_cuenta === selectedBank.id;
          if (!sameAccount) {
            for (const mb of existingMbs) {
              if (mb.id_cuenta && Number(mb.monto || 0) > 0) {
                await runTransaction(ref(rtdb, `cuentas_bancarias/${mb.id_cuenta}/saldo_actual`), (cur) => {
                  return Number(((Number(cur) || 0) - Number(mb.monto)).toFixed(2));
                });
              }
              await remove(ref(rtdb, `movimientos_bancarios/${mb.id}`));
            }
            const txBank = await runTransaction(ref(rtdb, `cuentas_bancarias/${selectedBank.id}/saldo_actual`), (cur) => {
              return Number(((Number(cur) || 0) + montoVenta).toFixed(2));
            });
            const saldoPost = Number(txBank.snapshot.val()) || montoVenta;
            const saldoAnt = Number((saldoPost - montoVenta).toFixed(2));
            await set(push(ref(rtdb, 'movimientos_bancarios')), {
              id_venta: ventaId,
              id_cuenta: selectedBank.id,
              nombre_cuenta: selectedBank.alias,
              banco: selectedBank.banco,
              moneda: selectedBank.moneda,
              fecha: newFechaIso,
              tipo: 'Ingreso',
              razon_movimiento: editVentaForm.metodo_pago === 'Tarjeta' ? 'Venta POS (Tarjeta)' : 'Venta POS (Transferencia)',
              concepto: `Factura ${v.numero_factura || editVentaModal.comprobante || ventaId} - ${finalClienteName || 'Cliente'}`,
              monto: montoVenta,
              referencia_bancaria: v.numero_factura || editVentaModal.comprobante || ventaId,
              comprobante_relacionado: v.numero_factura || editVentaModal.comprobante || ventaId,
              saldo_anterior: saldoAnt,
              saldo_posterior: saldoPost,
              beneficiario_o_depositante: finalClienteName || 'Cliente',
              usuario: user?.nombre_completo || 'SuperAdmin',
              sucursal: editVentaForm.sucursal,
              notas: `Ajuste administrativo de método de pago (${v.metodo_pago} → ${editVentaForm.metodo_pago})`
            });
          } else {
            await update(ref(rtdb, `movimientos_bancarios/${existingMbs[0].id}`), {
              razon_movimiento: editVentaForm.metodo_pago === 'Tarjeta' ? 'Venta POS (Tarjeta)' : 'Venta POS (Transferencia)',
              sucursal: editVentaForm.sucursal
            });
          }
        }
      }

      // Recalcular completamente el turno asociado (abierto o cerrado, incluyendo diferencia_cordobas)
      if (v.id_turno) {
        await recalculateTurnoTotals(v.id_turno);
      }

      if (editVentaForm.metodo_pago === 'Crédito Empleado' && editVentaForm.empleado_deudor) {
        const deudasSnap = await get(ref(rtdb, 'deudas_empleados'));
        let foundKey = null;
        if (deudasSnap.exists()) {
          const val = deudasSnap.val();
          foundKey = Object.keys(val).find(k => val[k]?.id_factura === ventaId);
        }
        if (foundKey) {
          await update(ref(rtdb, `deudas_empleados/${foundKey}`), {
            id_empleado: editVentaForm.empleado_deudor,
            nombre_empleado: empNombre,
            sucursal: editVentaForm.sucursal
          });
        } else {
          const deudaRef = push(ref(rtdb, 'deudas_empleados'));
          await set(deudaRef, {
            id_factura: ventaId,
            numero_factura: v.numero_factura || editVentaModal.comprobante || '',
            id_empleado: editVentaForm.empleado_deudor,
            nombre_empleado: empNombre,
            tipo: 'Crédito',
            motivo: `Compra interna - Factura ${v.numero_factura || ventaId} (${formatSucursalLabel(editVentaForm.sucursal, sucursalesList)})`,
            items_resumen: Array.isArray(v.items)
              ? v.items.map(i => `${i.cantidad ?? i.qty ?? 1}x ${i.name || i.nombre || 'Art.'}${i.detalle_servicio ? ` (${i.detalle_servicio})` : ''}`).join(', ')
              : '',
            monto_total: montoVenta,
            saldo_pendiente: montoVenta,
            cuota_por_pago: montoVenta,
            fecha_creacion: newFechaIso,
            sucursal: editVentaForm.sucursal,
            desembolso_origen: 'sin_desembolso',
            desembolso_etiqueta: `Crédito POS (${v.numero_factura || ventaId})`,
            desembolso_registrado: false,
            estado: 'Activo'
          });
        }
      } else if (v.metodo_pago === 'Crédito Empleado' && editVentaForm.metodo_pago !== 'Crédito Empleado') {
        const deudasSnap = await get(ref(rtdb, 'deudas_empleados'));
        if (deudasSnap.exists()) {
          const val = deudasSnap.val();
          for (const k of Object.keys(val)) {
            if (val[k]?.id_factura === ventaId || (v.numero_factura && val[k]?.numero_factura === v.numero_factura)) {
              await remove(ref(rtdb, `deudas_empleados/${k}`));
            }
          }
        }
      }

      if (editVentaForm.metodo_pago === 'Crédito' && editVentaForm.id_cliente && editVentaForm.id_cliente !== 'MOSTRADOR') {
        const cxcSnap = await get(ref(rtdb, 'cxc'));
        let foundCxcKey = null;
        if (cxcSnap.exists()) {
          const val = cxcSnap.val();
          foundCxcKey = Object.keys(val).find(k => val[k]?.id_factura === ventaId || (v.numero_factura && val[k]?.numero_factura === v.numero_factura));
        }
        if (foundCxcKey) {
          await update(ref(rtdb, `cxc/${foundCxcKey}`), {
            id_cliente: editVentaForm.id_cliente,
            nombre_cliente: finalClienteName || 'Cliente',
            sucursal: editVentaForm.sucursal,
            id_sucursal: editVentaForm.sucursal
          });
        } else if (montoVenta > 0) {
          await set(push(ref(rtdb, 'cxc')), {
            id_factura: ventaId,
            numero_factura: v.numero_factura || editVentaModal.comprobante || ventaId,
            id_cliente: editVentaForm.id_cliente,
            nombre_cliente: finalClienteName || 'Cliente',
            fecha_emision: newFechaIso,
            monto_total: montoVenta,
            saldo_pendiente: montoVenta,
            estado: 'Pendiente',
            sucursal: editVentaForm.sucursal,
            id_sucursal: editVentaForm.sucursal,
            concepto: `Factura ${v.numero_factura || ventaId} (ajuste a Crédito)`
          });
        }
      } else if (v.metodo_pago === 'Crédito' && editVentaForm.metodo_pago !== 'Crédito') {
        const cxcSnap = await get(ref(rtdb, 'cxc'));
        if (cxcSnap.exists()) {
          const val = cxcSnap.val();
          for (const k of Object.keys(val)) {
            if (val[k]?.id_factura === ventaId || (v.numero_factura && val[k]?.numero_factura === v.numero_factura)) {
              await remove(ref(rtdb, `cxc/${k}`));
            }
          }
        }
      }

      await logSystemAudit({
        modulo: 'Contabilidad',
        accion: 'EDITAR_VENTA_POS',
        entidadId: ventaId,
        referencia: v.numero_factura || ventaId,
        sucursal: editVentaForm.sucursal,
        usuario: user?.nombre_completo || 'SuperAdmin',
        motivo: editVentaForm.motivo_edicion.trim() || 'Corrección administrativa de factura',
        monto: montoVenta,
        resumen: `Factura ${v.numero_factura || ventaId} editada: método "${v.metodo_pago}" → "${editVentaForm.metodo_pago}", cliente "${v.nombre_cliente || 'Mostrador'}" → "${finalClienteName || 'Mostrador'}".`
      }).catch(() => {});

      toast.success('Factura POS corregida correctamente');
      setEditVentaModal(null);
    } catch (err) {
      toast.error('Error al corregir factura: ' + err.message);
    } finally {
      setSaving(false);
    }
  };

  // Desglose por método de pago en el período (sin contar ventas a Crédito como egresos)
  const desgloseMetodos = filteredTransactions.reduce((acc, t) => {
    const met = t.metodo_pago || 'Efectivo';
    if (!acc[met]) acc[met] = { ingresos: 0, egresos: 0, creditos: 0 };
    if (t.tipo === 'Ingreso') acc[met].ingresos = round2(acc[met].ingresos + t.monto);
    else if (t.tipo === 'Egreso') acc[met].egresos = round2(acc[met].egresos + t.monto);
    else if (t.tipo === 'Crédito') acc[met].creditos = round2(acc[met].creditos + t.monto);
    return acc;
  }, {});

  // Guardar Nuevo Movimiento Manual (Entrada / Salida)
  const handleSaveMovimiento = async (e) => {
    e.preventDefault();
    if (saving) return;
    const montoNum = round2(parseDecimalInput(movForm.monto));
    if (!Number.isFinite(montoNum) || montoNum <= 0) {
      return toast.error('El monto debe ser mayor a 0');
    }
    if (!movForm.concepto.trim()) {
      return toast.error('Debe ingresar un concepto o motivo');
    }

    const esMetodoBancario = movForm.metodo_pago === 'Transferencia' || movForm.metodo_pago === 'Tarjeta' || movForm.metodo_pago === 'Cheque';
    if (esMetodoBancario && !movForm.id_cuenta_bancaria && cuentasBancarias.length > 0) {
      return toast.error('Seleccione la cuenta bancaria afectada para este pago');
    }

    const esEfectivo = movForm.metodo_pago === 'Efectivo';
    if (esEfectivo && !movForm.origen_efectivo) {
      return toast.error(
        movTipo === 'Ingreso'
          ? 'Selecciona obligatoriamente a dónde ingresa el efectivo.'
          : 'Selecciona obligatoriamente el origen del efectivo antes de guardar.'
      );
    }
    if (esEfectivo && movForm.origen_efectivo === 'caja_pos' && !movForm.id_turno) {
      return toast.error(
        movTipo === 'Ingreso'
          ? 'Selecciona el turno de Caja POS donde ingresa el efectivo.'
          : 'Selecciona el turno de Caja POS abierto de donde sale el efectivo.'
      );
    }

    setSaving(true);
    try {
      const nowIso = new Date().toISOString();
      const cuentaAfectada = cuentasBancarias.find(c => c.id === movForm.id_cuenta_bancaria);
      const turnoAfectado = esEfectivo && movForm.origen_efectivo === 'caja_pos'
        ? turnosCaja.find(t => t.id === movForm.id_turno)
        : null;

      // Si afecta banco, actualizar saldo bancario y registrar movimiento bancario
      let movBancarioId = null;
      if (cuentaAfectada && esMetodoBancario) {
        const bankTx = await runTransaction(ref(rtdb, `cuentas_bancarias/${cuentaAfectada.id}/saldo_actual`), (cur) => {
          const base = Number(cur) || 0;
          return Number((movTipo === 'Ingreso' ? (base + montoNum) : (base - montoNum)).toFixed(2));
        });
        const saldoPost = Number(bankTx.snapshot.val() || 0);
        const saldoAnt = Number((movTipo === 'Ingreso' ? (saldoPost - montoNum) : (saldoPost + montoNum)).toFixed(2));

        const movBancarioRef = push(ref(rtdb, 'movimientos_bancarios'));
        movBancarioId = movBancarioRef.key;
        await set(movBancarioRef, {
          id_cuenta: cuentaAfectada.id,
          nombre_cuenta: cuentaAfectada.alias,
          banco: cuentaAfectada.banco,
          moneda: cuentaAfectada.moneda,
          fecha: nowIso,
          tipo: movTipo,
          razon_movimiento: movTipo === 'Ingreso' ? 'Ingreso General' : 'Gasto Operativo Bancario',
          concepto: movForm.concepto.trim(),
          monto: montoNum,
          referencia_bancaria: movForm.referencia_bancaria?.trim() || movForm.numero_comprobante?.trim() || 'N/A',
          comprobante_relacionado: movForm.numero_comprobante?.trim() || 'N/A',
          saldo_anterior: saldoAnt,
          saldo_posterior: saldoPost,
          beneficiario_o_depositante: movForm.beneficiario?.trim() || 'N/A',
          usuario: user?.nombre_completo || 'Administración',
          sucursal: movForm.sucursal,
          notas: movForm.notas.trim() || ''
        });
      }

      // Registrar en el Libro Diario
      const movRef = push(ref(rtdb, 'movimientos_contables'));
      let movCajaKey = null;

      if (turnoAfectado) {
        movCajaKey = push(ref(rtdb, `turnos_caja/${turnoAfectado.id}/movimientos`)).key;
        const mcData = {
          id: movCajaKey,
          id_turno: turnoAfectado.id,
          numero_turno: turnoAfectado.numero_turno || '',
          sucursal: turnoAfectado.sucursal || movForm.sucursal,
          fecha: nowIso,
          sentido: movTipo === 'Ingreso' ? 'ingreso' : 'egreso',
          tipo: movForm.categoria || (movTipo === 'Ingreso' ? 'Entrada de Caja' : 'Gasto / Salida de Caja'),
          moneda: 'NIO',
          monto: montoNum,
          tipo_cambio: 1,
          monto_cordobas: montoNum,
          cajero: user?.nombre_completo || 'Administración',
          autorizado_por: user?.nombre_completo || 'Administración',
          recibido_por: movForm.beneficiario.trim() || 'N/A',
          motivo: movForm.concepto.trim(),
          id_movimiento_contable: movRef.key
        };
        await set(ref(rtdb, `turnos_caja/${turnoAfectado.id}/movimientos/${movCajaKey}`), mcData);
        await set(ref(rtdb, `movimientos_caja/${movCajaKey}`), mcData);
        await recalculateTurnoTotals(turnoAfectado.id);
      }

      await set(movRef, {
        fecha: nowIso,
        tipo: movTipo,
        categoria: movForm.categoria,
        concepto: movForm.concepto.trim(),
        monto: montoNum,
        metodo_pago: movForm.metodo_pago,
        origen_efectivo: esEfectivo ? movForm.origen_efectivo : null,
        id_turno: turnoAfectado ? turnoAfectado.id : null,
        id_caja: turnoAfectado ? (turnoAfectado.id_caja || null) : null,
        id_movimiento_caja: movCajaKey,
        id_movimiento_bancario: movBancarioId,
        id_cuenta_bancaria: cuentaAfectada ? cuentaAfectada.id : null,
        nombre_cuenta_bancaria: cuentaAfectada ? cuentaAfectada.alias : null,
        referencia_bancaria: movForm.referencia_bancaria?.trim() || null,
        numero_comprobante: movForm.numero_comprobante.trim() || 'N/A',
        beneficiario: movForm.beneficiario.trim() || 'N/A',
        sucursal: movForm.sucursal,
        notas: movForm.notas.trim() || '',
        usuario: user?.nombre_completo || 'Administración'
      });

      await logSystemAudit({
        modulo: 'Contabilidad',
        accion: movTipo === 'Ingreso' ? 'CREAR_INGRESO_MANUAL' : 'CREAR_EGRESO_MANUAL',
        entidadId: movRef.key,
        referencia: movForm.numero_comprobante.trim() || movRef.key,
        sucursal: movForm.sucursal,
        usuario: user?.nombre_completo || 'Administración',
        monto: montoNum,
        resumen: `${movTipo} manual (${movForm.categoria}, ${movForm.metodo_pago}): ${movForm.concepto.trim()}.`
      }).catch(() => {});

      toast.success(
        turnoAfectado
          ? `💸 Egreso registrado y descontado de ${turnoAfectado.numero_turno || turnoAfectado.codigo_caja}`
          : `${movTipo === 'Ingreso' ? '✅ Ingreso' : '💸 Egreso'} registrado exitosamente`
      );
      setIsMovModalOpen(false);
      setMovForm({
        categoria: getActiveCategoryNames(categoriesState, movTipo)[0] || '',
        concepto: '',
        monto: '',
        metodo_pago: 'Efectivo',
        origen_efectivo: '',
        id_turno: '',
        id_cuenta_bancaria: '',
        referencia_bancaria: '',
        numero_comprobante: '',
        beneficiario: '',
        sucursal: 'SUC-01',
        notas: ''
      });
    } catch (err) {
      toast.error('Error al guardar movimiento: ' + err.message);
    } finally {
      setSaving(false);
    }
  };

  // Anular / Eliminar Movimiento Manual (Solo SuperAdmin, revierte caja/banco/RRHH si aplica)
  const handleDeleteManualMov = async (tx) => {
    if (!isSuperAdmin) {
      return toast.error('Solo el SuperAdministrador puede eliminar movimientos contables.');
    }
    const rawMov = tx.rawMov || {};
    const motivo = await confirmWithReason({
      title: '¿Anular y eliminar movimiento contable?',
      message: `¿Está seguro de eliminar "${tx.concepto}" por C$ ${Number(tx.monto || 0).toFixed(2)}?\n\nSi este movimiento descontó efectivo de Caja POS, afectó una cuenta bancaria o estuvo vinculado a un adelanto RRHH, también se revertirá automáticamente y quedará registrado en Auditoría.`,
      confirmText: 'Sí, Eliminar Movimiento',
      cancelText: 'Cancelar',
      isDanger: true,
      reasonLabel: 'Motivo obligatorio de eliminación'
    });
    if (!motivo) return;
    const toastId = toast.loading('Eliminando asiento y revirtiendo saldos...');
    try {
      await reverseAndDeleteContableMov(rawMov, tx.id, movimientosCaja, user?.nombre_completo || 'SuperAdmin', motivo);
      toast.success('Movimiento contable eliminado y saldos actualizados', { id: toastId });
    } catch (err) {
      toast.error('Error al anular: ' + err.message, { id: toastId });
    }
  };

  // Anular Venta / Factura POS (incluyendo Crédito Empleado / CxC) desde Contabilidad (Solo SuperAdmin)
  const handleDeleteVentaPOS = async (tx) => {
    if (!isSuperAdmin || !tx.rawVenta) return;
    const num = tx.rawVenta.numero_factura || tx.comprobante || tx.ventaId;
    const motivo = await confirmWithReason({
      title: `¿Anular Factura ${num}?`,
      message: `La factura "${tx.concepto}" por C$ ${Number(tx.monto || 0).toFixed(2)} (registrado por ${tx.usuario}) quedará marcada como ANULADA y se revertirán sus efectos:\n• Devolverá únicamente el stock no devuelto previamente y registrará Kardex\n• Eliminará la Deuda de Empleado (RRHH), CxC o Custodia y cancelará la OT\n• Revertirá el monto neto del turno de caja o cuenta bancaria.`,
      confirmText: 'Sí, Anular Factura',
      cancelText: 'Cancelar',
      isDanger: true,
      reasonLabel: 'Motivo obligatorio de anulación'
    });
    if (!motivo) return;
    const toastId = toast.loading(`Anulando ${num} y revirtiendo registros...`);
    try {
      await reverseAndDeleteSale(tx.rawVenta, user?.nombre_completo || 'SuperAdmin', motivo);
      toast.success(`Factura ${num} anulada y saldos/inventario revertidos`, { id: toastId });
    } catch (err) {
      toast.error('Error al anular factura: ' + err.message, { id: toastId });
    }
  };

  // Eliminar Movimiento de Caja POS huérfano (Solo SuperAdmin)
  const handleDeleteMovCaja = async (tx) => {
    if (!isSuperAdmin || !tx.rawMovCaja) return;
    const motivo = await confirmWithReason({
      title: '¿Eliminar salida de Caja POS?',
      message: `¿Estás seguro de eliminar "${tx.concepto}" por C$ ${Number(tx.monto || 0).toFixed(2)}?\n\nSe descontará de las salidas del turno de caja correspondiente y quedará en Auditoría.`,
      confirmText: 'Sí, Eliminar Salida',
      cancelText: 'Cancelar',
      isDanger: true,
      reasonLabel: 'Motivo obligatorio de eliminación'
    });
    if (!motivo) return;
    const toastId = toast.loading('Eliminando movimiento de caja...');
    try {
      await reverseAndDeleteCashMov(tx.rawMovCaja, user?.nombre_completo || 'SuperAdmin', motivo);
      toast.success('Salida de caja eliminada y turno ajustado', { id: toastId });
    } catch (err) {
      toast.error('Error al eliminar salida de caja: ' + err.message, { id: toastId });
    }
  };

  // Anular Compra al Contado (Solo SuperAdmin)
  const handleDeleteCompraContado = async (tx) => {
    if (!isSuperAdmin || !tx.rawCompra) return;
    const num = tx.rawCompra.numero_factura || tx.comprobante || tx.compraId;
    const motivo = await confirmWithReason({
      title: `¿Anular Compra ${num}?`,
      message: `La compra "${tx.concepto}" por C$ ${Number(tx.monto || 0).toFixed(2)} quedará marcada como ANULADA.\n\nSe restará el stock ingresado en inventario, se registrará en Kardex y se revertirá CxP/banco.`,
      confirmText: 'Sí, Anular Compra',
      cancelText: 'Cancelar',
      isDanger: true,
      reasonLabel: 'Motivo obligatorio de anulación'
    });
    if (!motivo) return;
    const toastId = toast.loading(`Anulando compra ${num}...`);
    try {
      await reverseAndDeletePurchase(tx.rawCompra, user?.nombre_completo || 'SuperAdmin', motivo);
      toast.success(`Compra ${num} anulada y saldos revertidos`, { id: toastId });
    } catch (err) {
      toast.error('Error al anular compra: ' + err.message, { id: toastId });
    }
  };

  // Guardar Abono CxP (delegado al servicio atómico paySupplierCxP)
  const handleAbonarCxP = async (e) => {
    e.preventDefault();
    if (saving || !abonoModal) return;
    const monto = round2(parseDecimalInput(abonoForm.monto));
    if (!Number.isFinite(monto) || monto <= 0) return toast.error('El monto debe ser mayor a 0');
    if (monto > Number(abonoModal.saldo_pendiente || 0) + 0.009) return toast.error('El abono no puede superar el saldo pendiente');

    const esMetodoBancario = abonoForm.metodo_pago === 'Transferencia' || abonoForm.metodo_pago === 'Cheque' || abonoForm.metodo_pago === 'Tarjeta';
    if (esMetodoBancario && !abonoForm.id_cuenta_bancaria && cuentasBancarias.length > 0) {
      return toast.error('Seleccione la cuenta bancaria de origen para el pago');
    }
    const esEfectivo = abonoForm.metodo_pago === 'Efectivo';
    if (esEfectivo && !abonoForm.origen_efectivo) {
      return toast.error('Selecciona obligatoriamente el origen del efectivo antes de registrar el abono.');
    }
    if (esEfectivo && abonoForm.origen_efectivo === 'caja_pos' && !abonoForm.id_turno) {
      return toast.error('Selecciona el turno de Caja POS abierto de donde sale el efectivo.');
    }

    setSaving(true);
    try {
      const cuentaAfectada = cuentasBancarias.find(c => c.id === abonoForm.id_cuenta_bancaria) || null;
      const turnoAfectado = esEfectivo && abonoForm.origen_efectivo === 'caja_pos'
        ? (turnosCaja.find(t => t.id === abonoForm.id_turno) || null)
        : null;

      await paySupplierCxP({
        cxp: abonoModal,
        proveedorNombre: proveedoresMap[abonoModal.id_proveedor] || 'Proveedor',
        monto,
        metodoPago: abonoForm.metodo_pago,
        origenEfectivo: esEfectivo ? abonoForm.origen_efectivo : '',
        turnoObj: turnoAfectado,
        cuentaBancariaObj: esMetodoBancario ? cuentaAfectada : null,
        comprobante: abonoForm.comprobante || '',
        observacion: abonoForm.observacion || '',
        usuario: user?.nombre_completo || 'Administración',
        sucursal: abonoModal.sucursal || 'SUC-01'
      });

      toast.success(
        turnoAfectado
          ? `Pago registrado y descontado de ${turnoAfectado.numero_turno || turnoAfectado.codigo_caja}`
          : 'Pago a proveedor registrado y asentado en contabilidad'
      );
      setAbonoModal(null);
      setAbonoForm({ monto: '', metodo_pago: 'Efectivo', origen_efectivo: '', id_turno: '', id_cuenta_bancaria: '', comprobante: '', observacion: '' });
    } catch (err) {
      toast.error('Error al registrar pago: ' + err.message);
    } finally {
      setSaving(false);
    }
  };

  const openCreateNewCxp = () => {
    setEditingCxp(null);
    setCxpSaldoMirror(true);
    setShowQuickProvCxp(false);
    setQuickProvCxpForm({ nombre: '', telefono: '' });
    setNewCxpForm({
      origen: 'saldo_inicial_cuaderno',
      id_proveedor: '',
      numero_factura: '',
      concepto: '',
      monto_total: '',
      saldo_pendiente: '',
      fecha_emision: getLocalDateKey(),
      fecha_vencimiento: '',
      sucursal: (filtroSucursal !== 'Todas' ? filtroSucursal : sucursalActiva) || 'SUC-01'
    });
    setIsNewCxpModalOpen(true);
  };

  const openEditCxpModal = (item) => {
    setEditingCxp(item);
    setCxpSaldoMirror(false);
    setShowQuickProvCxp(false);
    setQuickProvCxpForm({ nombre: '', telefono: '' });
    setNewCxpForm({
      origen: item.es_saldo_inicial || item.origen === 'saldo_inicial_cuaderno' ? 'saldo_inicial_cuaderno' : 'manual',
      id_proveedor: item.id_proveedor || '',
      numero_factura: item.numero_factura || '',
      concepto: item.concepto || '',
      monto_total: String(item.monto_total ?? ''),
      saldo_pendiente: String(item.saldo_pendiente ?? ''),
      fecha_emision: item.fecha_emision ? getLocalDateKey(item.fecha_emision) : getLocalDateKey(),
      fecha_vencimiento: item.fecha_vencimiento ? getLocalDateKey(item.fecha_vencimiento) : '',
      sucursal: getDocBranch(item)
    });
    setIsNewCxpModalOpen(true);
  };

  const handleQuickCreateProvCxp = async () => {
    if (saving) return;
    const cleanName = quickProvCxpForm.nombre.trim();
    if (!cleanName) {
      return toast.error('Ingresa el nombre del proveedor');
    }
    const dup = proveedoresList.find(p => (p.nombre || '').trim().toLowerCase() === cleanName.toLowerCase());
    if (dup) {
      setNewCxpForm(prev => ({ ...prev, id_proveedor: dup.id }));
      setShowQuickProvCxp(false);
      return toast.error(`El proveedor "${dup.nombre}" ya existe; fue seleccionado.`);
    }
    setSaving(true);
    try {
      const provRef = push(ref(rtdb, 'proveedores'));
      await set(provRef, {
        nombre: cleanName,
        telefono: quickProvCxpForm.telefono.trim(),
        ruc: '',
        direccion: '',
        contacto: '',
        email: '',
        fecha_registro: new Date().toISOString()
      });
      await logSystemAudit({
        modulo: 'Proveedores',
        accion: 'CREAR_PROVEEDOR_RAPIDO',
        entidadId: provRef.key,
        referencia: cleanName,
        sucursal: sucursalActiva || 'GLOBAL',
        usuario: user?.nombre_completo || 'Administración',
        resumen: `Proveedor creado desde CxP: ${cleanName}.`
      }).catch(() => {});
      setNewCxpForm(prev => ({ ...prev, id_proveedor: provRef.key }));
      setQuickProvCxpForm({ nombre: '', telefono: '' });
      setShowQuickProvCxp(false);
      toast.success('Proveedor creado y seleccionado');
    } catch (err) {
      toast.error('Error al crear proveedor: ' + err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteManualCxp = async (item) => {
    if (!(isSuperAdmin || user?.rol === 'Administrador')) {
      return toast.error('Solo un Administrador o SuperAdmin puede eliminar cuentas por pagar manuales.');
    }
    const hasAbonos =
      (Array.isArray(item.historial_abonos) && item.historial_abonos.length > 0) ||
      Number(item.saldo_pendiente) < Number(item.monto_total) - 0.01;
    if (hasAbonos) {
      return toast.error('No se puede eliminar esta CxP porque ya tiene abonos registrados.', { duration: 5000 });
    }
    const motivo = await confirmWithReason({
      title: '¿Eliminar Cuenta por Pagar?',
      message: `¿Seguro que deseas eliminar "${item.numero_factura}" (${proveedoresMap[item.id_proveedor] || 'Proveedor'}) por C$ ${Number(item.saldo_pendiente || 0).toFixed(2)}? Quedará registrado en Auditoría.`,
      confirmText: 'Sí, Eliminar',
      cancelText: 'Cancelar',
      isDanger: true,
      reasonLabel: 'Motivo obligatorio de eliminación'
    });
    if (!motivo) return;
    try {
      await remove(ref(rtdb, `cxp/${item.id}`));
      await logSystemAudit({
        modulo: 'CxP',
        accion: 'ELIMINAR_CXP_MANUAL',
        entidadId: item.id,
        referencia: item.numero_factura || item.id,
        sucursal: getDocBranch(item),
        usuario: user?.nombre_completo || 'Administrador',
        motivo,
        monto: Number(item.saldo_pendiente || 0),
        resumen: `CxP manual eliminada (${proveedoresMap[item.id_proveedor] || 'Proveedor'}).`
      });
      toast.success('Cuenta por pagar eliminada y auditada');
    } catch (err) {
      toast.error('Error al eliminar CxP: ' + err.message);
    }
  };

  // Crear / Editar Factura o Saldo Inicial (Cuaderno) CxP
  const handleSaveNewCxp = async (e) => {
    e.preventDefault();
    if (saving) return;
    if (!newCxpForm.id_proveedor) {
      return toast.error('Selecciona o crea un proveedor');
    }
    const montoTotal = round2(parseDecimalInput(newCxpForm.monto_total));
    const saldoPend = round2(parseDecimalInput(newCxpForm.saldo_pendiente));
    if (!Number.isFinite(montoTotal) || montoTotal <= 0) {
      return toast.error('El monto original debe ser mayor a 0');
    }
    if (!Number.isFinite(saldoPend) || saldoPend < 0 || saldoPend > montoTotal + 0.009) {
      return toast.error('El saldo pendiente debe estar entre 0 y el monto original');
    }

    setSaving(true);
    try {
      const esSaldoInicial = newCxpForm.origen === 'saldo_inicial_cuaderno';
      const folio = newCxpForm.numero_factura.trim()
        || (esSaldoInicial
          ? `CUAD-CXP-${Date.now().toString().slice(-4)}`
          : `MAN-CXP-${Date.now().toString().slice(-4)}`);
      const fechaEmis = newCxpForm.fecha_emision || getLocalDateKey();

      const payload = {
        id_proveedor: newCxpForm.id_proveedor,
        numero_factura: folio,
        concepto: newCxpForm.concepto.trim() || (esSaldoInicial ? 'Saldo inicial trasladado de cuaderno' : 'Cuenta por pagar manual'),
        fecha_emision: new Date(`${fechaEmis}T12:00:00-06:00`).toISOString(),
        fecha_vencimiento: newCxpForm.fecha_vencimiento ? new Date(`${newCxpForm.fecha_vencimiento}T12:00:00-06:00`).toISOString() : '',
        monto_total: montoTotal,
        saldo_pendiente: saldoPend,
        estado: saldoPend <= 0 ? 'Pagado' : 'Pendiente',
        sucursal: newCxpForm.sucursal || sucursalActiva || 'SUC-01',
        origen: newCxpForm.origen,
        es_saldo_inicial: esSaldoInicial,
        es_manual: true
      };

      if (editingCxp) {
        await update(ref(rtdb, `cxp/${editingCxp.id}`), {
          ...payload,
          actualizado_por: user?.nombre_completo || 'Administración',
          fecha_actualizacion: new Date().toISOString()
        });
        await logSystemAudit({
          modulo: 'CxP',
          accion: 'EDITAR_CXP_MANUAL',
          entidadId: editingCxp.id,
          referencia: folio,
          sucursal: payload.sucursal,
          usuario: user?.nombre_completo || 'Administración',
          monto: saldoPend,
          resumen: `CxP manual editada (${proveedoresMap[payload.id_proveedor] || 'Proveedor'}): total=${montoTotal.toFixed(2)}, saldo=${saldoPend.toFixed(2)}.`
        }).catch(() => {});
        toast.success('Cuenta por pagar actualizada');
      } else {
        const cxpRef = push(ref(rtdb, 'cxp'));
        await set(cxpRef, {
          ...payload,
          creado_por: user?.nombre_completo || 'Administración',
          fecha_registro: new Date().toISOString()
        });
        await logSystemAudit({
          modulo: 'CxP',
          accion: 'CREAR_CXP_MANUAL',
          entidadId: cxpRef.key,
          referencia: folio,
          sucursal: payload.sucursal,
          usuario: user?.nombre_completo || 'Administración',
          monto: saldoPend,
          resumen: `CxP manual registrada (${proveedoresMap[payload.id_proveedor] || 'Proveedor'}): total=${montoTotal.toFixed(2)}, saldo=${saldoPend.toFixed(2)}.`
        }).catch(() => {});
        toast.success('Deuda / saldo inicial registrado sin alterar inventario');
      }

      setIsNewCxpModalOpen(false);
      setEditingCxp(null);
    } catch (err) {
      toast.error('Error al guardar CxP: ' + err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-2.5 animate-in fade-in duration-300 pb-10">

      {/* BARRA SUPERIOR UNIFICADA: ALCANCE CONTABLE + ACCIONES RÁPIDAS */}
      <div className="bg-white px-3 py-2 rounded-xl border border-blue-100 shadow-xs flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <Building2 size={15} className="text-blue-600 shrink-0" />
          <select
            value={filtroSucursal}
            onChange={e => setFiltroSucursal(e.target.value)}
            aria-label="Sucursal contable"
            className="border border-blue-200 bg-blue-50/60 px-2 py-1.5 rounded-lg text-xs font-bold text-blue-950 outline-none focus:ring-2 focus:ring-blue-500 cursor-pointer"
          >
            <option value="Todas">Todas las Sucursales</option>
            {sucursalesList.length > 0 ? (
              sucursalesList.map(s => (
                <option key={s.id} value={s.id}>{formatSucursalLabel(s.id, sucursalesList)}</option>
              ))
            ) : (
              <>
                <option value="SUC-01">Taller y Repuestos El Mingo (CENTRAL)</option>
                <option value="SUC-02">Repuestos El Mingo (SUR)</option>
              </>
            )}
          </select>

          <select
            value={filtroPeriodo}
            onChange={e => setFiltroPeriodo(e.target.value)}
            aria-label="Período contable"
            className="border border-gray-200 bg-gray-50 px-2 py-1.5 rounded-lg text-xs font-bold text-gray-700 outline-none cursor-pointer"
          >
            <option value="hoy">Hoy ({formatDateNI(getLocalDateKey())})</option>
            <option value="ayer">Ayer ({formatDateNI(getOffsetDateKey(-1))})</option>
            <option value="fecha">Fecha Específica</option>
            <option value="rango">Rango Desde - Hasta</option>
            <option value="semana">Últimos 7 días</option>
            <option value="mes">Este Mes</option>
            <option value="año">Este Año</option>
            <option value="todo">Todo el Histórico</option>
          </select>

          {filtroPeriodo === 'fecha' && (
            <input
              type="date"
              value={fechaEspecifica}
              onChange={e => setFechaEspecifica(e.target.value)}
              className="border border-gray-200 bg-gray-50 px-2 py-1.5 rounded-lg text-xs font-bold text-gray-700 outline-none"
            />
          )}

          {filtroPeriodo === 'rango' && (
            <div className="flex items-center gap-1">
              <input
                type="date"
                value={fechaDesde}
                onChange={e => setFechaDesde(e.target.value)}
                className="border border-gray-200 bg-gray-50 px-2 py-1.5 rounded-lg text-xs font-bold text-gray-700 outline-none"
              />
              <span className="text-xs font-bold text-gray-400">a</span>
              <input
                type="date"
                value={fechaHasta}
                onChange={e => setFechaHasta(e.target.value)}
                className="border border-gray-200 bg-gray-50 px-2 py-1.5 rounded-lg text-xs font-bold text-gray-700 outline-none"
              />
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {canCrearMov && (
            <>
              <button
                onClick={() => {
                  setMovTipo('Ingreso');
                  setMovForm(prev => ({ ...prev, categoria: getActiveCategoryNames(categoriesState, 'Ingreso')[0] || '', origen_efectivo: '', id_turno: '' }));
                  setIsMovModalOpen(true);
                }}
                className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs px-3 py-1.5 rounded-lg shadow-xs flex items-center gap-1 transition-all active:scale-95 cursor-pointer"
              >
                <Plus size={14} />
                Entrada
              </button>

              <button
                onClick={() => {
                  setMovTipo('Egreso');
                  setMovForm(prev => ({ ...prev, categoria: getActiveCategoryNames(categoriesState, 'Egreso')[0] || '', origen_efectivo: '', id_turno: '' }));
                  setIsMovModalOpen(true);
                }}
                className="bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs px-3 py-1.5 rounded-lg shadow-xs flex items-center gap-1 transition-all active:scale-95 cursor-pointer"
              >
                <Minus size={14} />
                Salida / Gasto
              </button>
            </>
          )}
        </div>
      </div>

      {/* PESTAÑAS COMPACTAS SIN SCROLLBAR HORIZONTAL */}
      {activeTab !== 'cxp' && (
        <div className="flex flex-wrap gap-1 border-b border-gray-200 pb-1.5">
          {canFlujo && (
            <button
              onClick={() => setActiveTab('flujo')}
              className={`px-3 py-1.5 rounded-lg font-bold text-xs flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${activeTab === 'flujo' ? 'bg-blue-600 text-white shadow-xs' : 'bg-white text-gray-600 border border-gray-200 hover:bg-gray-100'}`}
            >
              <FileText size={14} />
              Libro Diario
            </button>
          )}

          {canBancos && (
            <button
              onClick={() => setActiveTab('bancos')}
              className={`px-3 py-1.5 rounded-lg font-bold text-xs flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${activeTab === 'bancos' ? 'bg-blue-600 text-white shadow-xs' : 'bg-white text-gray-600 border border-gray-200 hover:bg-gray-100'}`}
            >
              <Landmark size={14} />
              Bancos
              {cuentasBancarias.length > 0 && (
                <span className={`text-[10px] px-1.5 py-0 rounded-full font-bold ${activeTab === 'bancos' ? 'bg-white/25 text-white' : 'bg-blue-100 text-blue-700'}`}>
                  {cuentasBancarias.length}
                </span>
              )}
            </button>
          )}

          {canApertura && (
            <button
              onClick={() => setActiveTab('apertura')}
              className={`px-3 py-1.5 rounded-lg font-bold text-xs flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${activeTab === 'apertura' ? 'bg-blue-600 text-white shadow-xs' : 'bg-white text-gray-600 border border-gray-200 hover:bg-gray-100'}`}
            >
              <Scale size={14} />
              Apertura
              {asientoApertura ? (
                <span className={`text-[10px] px-1.5 py-0 rounded-full font-bold ${activeTab === 'apertura' ? 'bg-white/25 text-white' : 'bg-emerald-100 text-emerald-700'}`}>
                  ✓
                </span>
              ) : (
                <span className={`text-[10px] px-1.5 py-0 rounded-full font-bold ${activeTab === 'apertura' ? 'bg-white/25 text-white' : 'bg-amber-100 text-amber-700'}`}>
                  !
                </span>
              )}
            </button>
          )}

          {canResultados && (
            <button
              onClick={() => setActiveTab('resultados')}
              className={`px-3 py-1.5 rounded-lg font-bold text-xs flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${activeTab === 'resultados' ? 'bg-blue-600 text-white shadow-xs' : 'bg-white text-gray-600 border border-gray-200 hover:bg-gray-100'}`}
            >
              <PieChart size={14} />
              Resultados
            </button>
          )}

          {canCategorias && (
            <button
              onClick={() => setActiveTab('categorias')}
              className={`px-3 py-1.5 rounded-lg font-bold text-xs flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${activeTab === 'categorias' ? 'bg-blue-600 text-white shadow-xs' : 'bg-white text-gray-600 border border-gray-200 hover:bg-gray-100'}`}
            >
              <Tag size={14} />
              Categorías
            </button>
          )}
        </div>
      )}

      {/* ================= TAB 1: LIBRO DIARIO & FLUJO DE CAJA ================= */}
      {activeTab === 'flujo' && (
        <div className="space-y-2.5">
          
          {/* BARRA DE FILTROS EN 1 SOLA FILA (SUCURSAL Y PERÍODO YA ESTÁN ARRIBA) */}
          <div className="bg-white p-2.5 rounded-xl border border-gray-200 shadow-xs flex flex-wrap gap-2 items-center justify-between">
            <div className="flex flex-wrap items-center gap-1.5 flex-1 min-w-[220px]">
              <div className="relative flex-1 min-w-[180px]">
                <input
                  type="text"
                  placeholder="Buscar concepto, factura, beneficiario..."
                  value={searchTerm}
                  onChange={e => setSearchTerm(e.target.value)}
                  className="w-full pl-8 pr-3 py-1.5 text-xs border border-gray-200 rounded-lg outline-none focus:ring-2 focus:ring-blue-500"
                />
                <Search size={14} className="absolute left-2.5 top-2 text-gray-400" />
              </div>

              <select
                value={filtroTipo}
                onChange={e => setFiltroTipo(e.target.value)}
                className="border border-gray-200 bg-gray-50 py-1.5 px-2 rounded-lg text-xs font-bold text-gray-700 outline-none cursor-pointer"
              >
                <option value="Todos">Todos los Tipos</option>
                <option value="Ingreso">Solo Entradas (+)</option>
                <option value="Egreso">Solo Salidas (-)</option>
                <option value="Crédito">Solo Créditos</option>
              </select>

              <select
                value={filtroMetodo}
                onChange={e => setFiltroMetodo(e.target.value)}
                className="border border-gray-200 bg-gray-50 py-1.5 px-2 rounded-lg text-xs font-bold text-gray-700 outline-none cursor-pointer"
              >
                <option value="Todos">Todos los Métodos</option>
                <option value="Efectivo">Efectivo</option>
                <option value="Transferencia">Transferencia</option>
                <option value="Tarjeta">Tarjeta / POS</option>
                <option value="Cheque">Cheque</option>
                <option value="Crédito">Crédito Cliente (CxC)</option>
                <option value="Crédito Empleado">Crédito Empleado (RRHH)</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold whitespace-nowrap">
              {totalCreditosEmitidos > 0 && (
                <span className="bg-purple-50 text-purple-800 border border-purple-200 px-2 py-0.5 rounded-lg">
                  Créditos: C$ {totalCreditosEmitidos.toLocaleString('es-NI', { minimumFractionDigits: 2 })}
                </span>
              )}
              <span className="text-gray-400">
                {filteredTransactions.length} asientos
              </span>
              <button
                type="button"
                onClick={() => {
                  exportToCSV(
                    'libro_diario_contabilidad',
                    ['Fecha', 'Hora', 'Tipo', 'Categoria', 'Concepto', 'Comprobante', 'Metodo Pago', 'Beneficiario', 'Sucursal', 'Usuario', 'Monto'],
                    filteredTransactions.map((t) => [
                      formatDateNI(t.fecha, ''),
                      formatTimeNI(t.fecha),
                      t.tipo || '',
                      t.categoria || '',
                      t.concepto || '',
                      t.comprobante || '',
                      t.metodo_pago || '',
                      t.beneficiario || '',
                      formatSucursalShort(t.sucursal, sucursalesList),
                      t.usuario || '',
                      Number(t.monto || 0).toFixed(2)
                    ])
                  );
                }}
                className="inline-flex items-center gap-1 px-2 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 rounded-lg text-[11px] font-bold cursor-pointer"
                title="Exportar Libro Diario filtrado a Excel / CSV"
              >
                <Download size={12} /> CSV
              </button>
            </div>
          </div>

          {/* TABLA DEL LIBRO DIARIO (COMPACTA Y RESPONSIVA) */}
          <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
            <div className="overflow-x-auto custom-scrollbar">
              <table className="w-full text-left text-xs sm:text-sm">
                <thead className="bg-gray-50 text-gray-500 font-bold border-b border-gray-100 text-[11px] uppercase">
                  <tr>
                    <th className="px-3 py-3">Fecha / Usuario</th>
                    <th className="px-3 py-3">Tipo / Categoría</th>
                    <th className="px-3 py-3">Concepto / Comprobante</th>
                    <th className="px-3 py-3">Método / Sede</th>
                    <th className="px-3 py-3 text-right">Monto</th>
                    <th className="px-3 py-3 text-center sticky right-0 bg-gray-50 z-20 shadow-[-4px_0_8px_-4px_rgba(0,0,0,0.08)]">Acción</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {loading ? (
                    <tr>
                      <td colSpan="6" className="p-8 text-center text-gray-400 font-medium">
                        Cargando libro diario contable...
                      </td>
                    </tr>
                  ) : filteredTransactions.length === 0 ? (
                    <tr>
                      <td colSpan="6" className="p-8 text-center text-gray-400 font-medium">
                        No hay movimientos registrados para los filtros seleccionados.
                      </td>
                    </tr>
                  ) : (
                    filteredTransactions.map((t) => {
                      const isIngreso = t.tipo === 'Ingreso';
                      const isCredito = t.tipo === 'Crédito';
                      const fechaDia = formatDateNI(t.fecha, t.fecha || '-');
                      const fechaHora = formatTimeNI(t.fecha);

                      return (
                        <tr key={t.id} className="group hover:bg-gray-50 transition-colors">
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <div className="text-xs text-gray-700 font-mono font-bold">{fechaDia} <span className="font-normal text-gray-400">{fechaHora}</span></div>
                            <div className="text-[11px] text-gray-500 mt-0.5 truncate max-w-[145px]" title={t.usuario}>{t.usuario}</div>
                          </td>
                          <td className="px-3 py-2.5 whitespace-normal max-w-[175px]">
                            <span className={`inline-flex items-center gap-1 text-[10px] font-black px-2 py-0.5 rounded-full ${
                              isCredito
                                ? 'bg-purple-50 text-purple-800 border border-purple-200'
                                : isIngreso
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : 'bg-rose-50 text-rose-700 border border-rose-200'
                            }`}>
                              {isCredito ? <CreditCard size={11} /> : isIngreso ? <ArrowUpRight size={11} /> : <ArrowDownRight size={11} />}
                              {isCredito ? 'Crédito' : isIngreso ? 'Entrada' : 'Salida'}
                            </span>
                            <div className="mt-1">
                              <span className="inline-block text-[11px] font-bold text-gray-700 bg-gray-100 px-1.5 py-0.5 rounded leading-snug">
                                {t.categoria}
                              </span>
                            </div>
                          </td>
                          <td className="px-3 py-2.5 whitespace-normal min-w-[200px] max-w-[330px] break-words leading-snug" title={t.concepto}>
                            <div className="font-medium text-gray-800 text-xs sm:text-sm">{t.concepto}</div>
                            {Array.isArray(t.detallesServicio) && t.detallesServicio.length > 0 && (
                              <div className="text-[11px] text-indigo-700 italic mt-0.5 leading-snug">
                                🔧 {t.detallesServicio.join(' • ')}
                              </div>
                            )}
                            {t.comprobante && t.comprobante !== '-' && t.comprobante !== 'N/A' && (
                              <span className="inline-block mt-1 font-mono text-[10px] text-blue-700 bg-blue-50 border border-blue-100 px-1.5 py-0.5 rounded font-bold">
                                {t.comprobante}
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <div className="text-xs font-bold text-gray-700">{t.metodo_pago}</div>
                            <span
                              className="inline-block mt-1 bg-slate-100 text-slate-700 border border-slate-200 px-1.5 py-0.5 rounded text-[10px] font-extrabold uppercase"
                              title={formatSucursalLabel(t.sucursal, sucursalesList)}
                            >
                              {formatSucursalShort(t.sucursal, sucursalesList)}
                            </span>
                          </td>
                          <td className={`px-3 py-2.5 text-right font-black text-sm whitespace-nowrap ${
                            isCredito ? 'text-purple-700' : isIngreso ? 'text-emerald-600' : 'text-rose-600'
                          }`}>
                            <div>
                              {isCredito ? '' : isIngreso ? '+ ' : '- '}C$ {t.monto.toLocaleString('es-NI', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </div>
                            {isCredito && (
                              <span className="block text-[10px] font-semibold text-gray-400">No afecta caja hoy</span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-center sticky right-0 bg-white group-hover:bg-gray-50 z-10 shadow-[-4px_0_8px_-4px_rgba(0,0,0,0.06)] whitespace-nowrap">
                            {canEditDelMov ? (
                              <div className="inline-flex items-center gap-1">
                                {t.esManual && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => handleOpenEditMov(t)}
                                      className="text-gray-400 hover:text-blue-600 p-1 rounded transition-colors cursor-pointer"
                                      title="Corregir asiento contable (SuperAdmin)"
                                    >
                                      <Edit2 size={14} />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteManualMov(t)}
                                      className="text-gray-400 hover:text-rose-600 p-1 rounded transition-colors cursor-pointer"
                                      title="Anular y eliminar asiento contable (SuperAdmin)"
                                    >
                                      <Trash2 size={15} />
                                    </button>
                                  </>
                                )}
                                {t.esVentaPOS && t.ventaId && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => handleOpenEditVenta(t)}
                                      className="text-gray-400 hover:text-indigo-600 p-1 rounded transition-colors cursor-pointer"
                                      title="Corregir sucursal, método o empleado deudor de factura (SuperAdmin)"
                                    >
                                      <Edit2 size={14} />
                                    </button>
                                    {t.rawVenta && (
                                      <button
                                        type="button"
                                        onClick={() => handleDeleteVentaPOS(t)}
                                        className="text-gray-400 hover:text-rose-600 p-1 rounded transition-colors cursor-pointer"
                                        title="Anular y eliminar factura POS + revertir inventario/deuda (SuperAdmin)"
                                      >
                                        <Trash2 size={15} />
                                      </button>
                                    )}
                                  </>
                                )}
                                {t.esMovimientoCaja && t.rawMovCaja && (
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteMovCaja(t)}
                                    className="text-gray-400 hover:text-rose-600 p-1 rounded transition-colors cursor-pointer"
                                    title="Eliminar salida de caja y ajustar turno (SuperAdmin)"
                                  >
                                    <Trash2 size={15} />
                                  </button>
                                )}
                                {t.esCompra && t.rawCompra && (
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteCompraContado(t)}
                                    className="text-gray-400 hover:text-rose-600 p-1 rounded transition-colors cursor-pointer"
                                    title="Anular compra y revertir inventario/banco (SuperAdmin)"
                                  >
                                    <Trash2 size={15} />
                                  </button>
                                )}
                                {!t.esManual && !t.esVentaPOS && !t.esMovimientoCaja && !t.esCompra && (
                                  <span className="text-[10px] text-gray-300 font-mono" title="Registro derivado de abono CxC/CxP">Abono</span>
                                )}
                              </div>
                            ) : (
                              <span className="text-[10px] text-gray-300 font-mono" title="Solo lectura (requiere SuperAdmin para modificar o eliminar)">
                                {t.esManual ? 'Manual' : 'Auto'}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================= TAB 2: CUENTAS POR PAGAR (CxP) ================= */}
      {activeTab === 'cxp' && (() => {
        const cxpScopeBase = cxpList.filter(item => {
          if (filtroSucursal !== 'Todas' && getDocBranch(item) !== filtroSucursal) return false;
          if (cxpMostrarTodasPendientes && item.estado === 'Pendiente') return true;
          if (filtroPeriodo !== 'todo' && !matchesPeriod(item.fecha_emision)) return false;
          return true;
        });
        const cxpAging = computeAgingSummary(
          cxpScopeBase.filter(c => c.estado !== 'Pagado' && Number(c.saldo_pendiente || 0) > 0),
          (c) => c.fecha_vencimiento || c.fecha_emision,
          (c) => c.saldo_pendiente
        );
        const cxpTabList = cxpAgingFilter === 'todos'
          ? cxpScopeBase
          : cxpScopeBase.filter(c => c.estado !== 'Pagado' && Number(c.saldo_pendiente || 0) > 0 && getAgingBucketKey(c.fecha_vencimiento || c.fecha_emision) === cxpAgingFilter);

        return (
        <div className="space-y-3">
          <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-2.5 bg-white p-3 rounded-xl border border-gray-200 shadow-xs">
            <div>
              <h2 className="text-sm sm:text-base font-black text-gray-800 flex items-center gap-2">
                <CreditCard className="text-rose-500" size={18} />
                Cuentas por Pagar a Proveedores
              </h2>
              <p className="text-[11px] text-gray-500">
                {cxpTabList.length} factura(s) • <strong className="text-blue-700">{formatSucursalLabel(filtroSucursal, sucursalesList)}</strong> • {cxpMostrarTodasPendientes ? 'Todas las pendientes + período' : getPeriodLabel({ periodo: filtroPeriodo, fechaEspecifica, fechaDesde, fechaHasta })}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  exportToCSV(
                    'cuentas_por_pagar_cxp',
                    ['Proveedor', 'Sucursal', 'Factura', 'Emision', 'Vencimiento', 'Monto Total', 'Saldo Pendiente', 'Estado'],
                    cxpTabList.map((c) => [
                      proveedoresMap[c.id_proveedor] || c.nombre_proveedor || 'Proveedor',
                      formatSucursalShort(getDocBranch(c), sucursalesList),
                      c.numero_factura || '',
                      c.fecha_emision ? formatDateNI(c.fecha_emision) : '',
                      c.fecha_vencimiento ? formatDateNI(c.fecha_vencimiento) : '',
                      Number(c.monto_total || 0).toFixed(2),
                      Number(c.saldo_pendiente || 0).toFixed(2),
                      c.estado || 'Pendiente'
                    ])
                  );
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 rounded-lg text-xs font-bold cursor-pointer"
                title="Exportar CxP a Excel / CSV"
              >
                <Download size={13} /> CSV
              </button>
              <button
                type="button"
                onClick={() => setCxpMostrarTodasPendientes(v => !v)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                  cxpMostrarTodasPendientes
                    ? 'bg-amber-50 border-amber-300 text-amber-800'
                    : 'bg-gray-50 border-gray-200 text-gray-600 hover:bg-gray-100'
                }`}
              >
                {cxpMostrarTodasPendientes ? 'Pendientes + período' : 'Solo período'}
              </button>
              {canCrearCxp && (
                <button
                  type="button"
                  onClick={openCreateNewCxp}
                  className="bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs px-3 py-1.5 rounded-lg shadow-xs flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <BookOpen size={14} /> + Deuda / Cuaderno
                </button>
              )}
            </div>
          </div>

          {/* Barra de Antigüedad de Saldos (Aging CxP) */}
          <div className="flex flex-wrap items-center gap-1.5 bg-white px-3 py-2 rounded-xl border border-gray-200">
            <span className="text-[10px] font-black uppercase text-gray-500 mr-1">Antigüedad:</span>
            <button
              type="button"
              onClick={() => setCxpAgingFilter('todos')}
              className={`px-2 py-0.5 rounded-lg text-[11px] font-bold border cursor-pointer ${
                cxpAgingFilter === 'todos' ? 'bg-slate-800 text-white border-slate-800' : 'bg-gray-50 text-gray-700 border-gray-200'
              }`}
            >
              Todos ({cxpAging.totalCount})
            </button>
            {AGING_BUCKETS_META.map((b) => (
              <button
                key={b.key}
                type="button"
                onClick={() => setCxpAgingFilter(prev => prev === b.key ? 'todos' : b.key)}
                className={`px-2 py-0.5 rounded-lg text-[11px] font-bold border cursor-pointer font-mono ${
                  cxpAgingFilter === b.key ? b.activeCls : b.cls
                }`}
                title={`Filtrar tramo ${b.label}`}
              >
                {b.label}: C$ {cxpAging[b.key].amount.toFixed(2)} ({cxpAging[b.key].count})
              </button>
            ))}
          </div>

          {/* TABLA DE CxP */}
          <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
            <div className="overflow-x-auto custom-scrollbar">
              <table className="w-full text-left text-xs sm:text-sm">
                <thead className="bg-gray-50 text-gray-500 font-bold border-b border-gray-100 text-[11px] uppercase">
                  <tr>
                    <th className="px-2.5 py-3">Proveedor</th>
                    <th className="px-2.5 py-3">Sede</th>
                    <th className="px-2.5 py-3">Factura / Folio</th>
                    <th className="px-2.5 py-3">Emisión / Vence</th>
                    <th className="px-2.5 py-3 text-right">Original</th>
                    <th className="px-2.5 py-3 text-right">Saldo Pendiente</th>
                    <th className="px-2.5 py-3 text-center">Estado</th>
                    <th className="px-2.5 py-3 text-center sticky right-0 bg-gray-50 z-20 shadow-[-4px_0_8px_-4px_rgba(0,0,0,0.08)]">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {cxpTabList.length === 0 ? (
                    <tr>
                      <td colSpan="8" className="p-8 text-center text-gray-400">
                        No hay cuentas por pagar registradas para esta sucursal y período.
                      </td>
                    </tr>
                  ) : (
                    cxpTabList.map(item => {
                      const nombreProv = proveedoresMap[item.id_proveedor] || 'Proveedor Desconocido';
                      const isPendiente = item.estado === 'Pendiente';
                      const fechaVenc = item.fecha_vencimiento ? new Date(item.fecha_vencimiento) : null;
                      const isVencida = isPendiente && fechaVenc && fechaVenc < new Date();
                      const branchId = getDocBranch(item);
                      const isManual = Boolean(item.es_manual || item.es_saldo_inicial || item.origen === 'saldo_inicial_cuaderno' || item.origen === 'manual');
                      const isCuaderno = Boolean(item.es_saldo_inicial || item.origen === 'saldo_inicial_cuaderno');

                      return (
                        <tr key={item.id} className="group hover:bg-gray-50 transition-colors">
                          <td className="px-2.5 py-2.5 whitespace-normal min-w-[160px] max-w-[240px]">
                            <div className="font-bold text-gray-800">{nombreProv}</div>
                            {item.concepto && (
                              <div className="text-[11px] text-gray-500 mt-0.5 leading-snug">{item.concepto}</div>
                            )}
                          </td>
                          <td className="px-2.5 py-2.5 whitespace-nowrap">
                            <span
                              className="bg-slate-100 text-slate-700 border border-slate-200 font-bold px-2 py-0.5 rounded text-[11px] uppercase"
                              title={formatSucursalLabel(branchId, sucursalesList)}
                            >
                              {formatSucursalShort(branchId, sucursalesList)}
                            </span>
                          </td>
                          <td className="px-2.5 py-2.5 whitespace-nowrap">
                            <div className="font-mono text-xs text-blue-600 font-bold">{item.numero_factura}</div>
                            {isCuaderno ? (
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200 px-1.5 py-0.5 rounded mt-0.5">
                                <BookOpen size={10} /> Cuaderno / Inicial
                              </span>
                            ) : isManual ? (
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold bg-indigo-100 text-indigo-800 px-1.5 py-0.5 rounded mt-0.5">
                                Manual
                              </span>
                            ) : null}
                          </td>
                          <td className="px-2.5 py-2.5 text-xs whitespace-nowrap">
                            <div className="text-gray-600 font-medium">
                              {item.fecha_emision ? formatDateNI(item.fecha_emision) : '-'}
                            </div>
                            <div className={isVencida ? 'text-rose-600 font-bold flex items-center gap-1 mt-0.5 text-[11px]' : 'text-gray-400 text-[11px] mt-0.5'}>
                              {isVencida && <AlertCircle size={11} />}
                              {fechaVenc ? `Vence: ${formatDateNI(item.fecha_vencimiento)}` : 'Sin vencimiento'}
                            </div>
                          </td>
                          <td className="px-2.5 py-2.5 text-right font-medium text-gray-600 whitespace-nowrap">
                            C$ {Number(item.monto_total || 0).toLocaleString('es-NI', { minimumFractionDigits: 2 })}
                          </td>
                          <td className="px-2.5 py-2.5 text-right font-black text-rose-600 whitespace-nowrap">
                            C$ {Number(item.saldo_pendiente || 0).toLocaleString('es-NI', { minimumFractionDigits: 2 })}
                          </td>
                          <td className="px-2.5 py-2.5 text-center whitespace-nowrap">
                            <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${isPendiente ? (isVencida ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-800') : 'bg-green-100 text-green-800'}`}>
                              {isPendiente ? (isVencida ? 'Vencida' : 'Pendiente') : 'Pagada'}
                            </span>
                          </td>
                          <td className="px-2.5 py-2.5 text-center sticky right-0 bg-white group-hover:bg-gray-50 z-10 shadow-[-4px_0_8px_-4px_rgba(0,0,0,0.06)] whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              {isPendiente && canAbonarCxp && (
                                <button
                                  onClick={() => {
                                    setAbonoModal(item);
                                    setAbonoForm({
                                      monto: item.saldo_pendiente,
                                      metodo_pago: 'Efectivo',
                                      origen_efectivo: '',
                                      id_turno: '',
                                      id_cuenta_bancaria: '',
                                      comprobante: '',
                                      observacion: ''
                                    });
                                  }}
                                  className="bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer"
                                >
                                  Abonar
                                </button>
                              )}
                              {isManual && canCrearCxp && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => openEditCxpModal(item)}
                                    className="p-1.5 text-gray-500 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors cursor-pointer"
                                    title="Editar registro de cuaderno / manual"
                                  >
                                    <Edit2 size={14} />
                                  </button>
                                  {(isSuperAdmin || canEditDelMov) && (
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteManualCxp(item)}
                                      className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                                      title="Eliminar registro manual (Admin/SuperAdmin)"
                                    >
                                      <Trash2 size={14} />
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
            </div>
          </div>
        </div>
        );
      })()}

      {/* ================= TAB 3: ESTADO DE RESULTADOS ================= */}
      {activeTab === 'resultados' && (() => {
        // Usar transactionsInScope excluyendo Asiento Inicial de Apertura para no inflar el P&L
        const isOpeningEntry = (t) =>
          t.id === 'asiento_apertura_001' ||
          t.comprobante === 'ASIENTO-APERTURA-001' ||
          (t.categoria || '').toLowerCase().includes('apertura');
        const resTx = transactionsInScope.filter(t => !isOpeningEntry(t));
        const posSales = resTx.filter(t => t.esVentaPOS);
        const posRepuestos = posSales.reduce((s, t) => s + (t.breakdown?.productos || 0), 0);
        const posServTaller = posSales.reduce((s, t) => s + (t.breakdown?.serviciosTaller || 0), 0);
        const posServOtros = posSales.reduce((s, t) => s + (t.breakdown?.serviciosGenerales || 0), 0);
        const ingManualesPosCat = resTx
          .filter(t => t.tipo === 'Ingreso' && !t.esVentaPOS && (t.categoria || '').includes('POS'))
          .reduce((s, t) => s + t.monto, 0);
        const cobrosCxC = resTx
          .filter(t => t.tipo === 'Ingreso' && (t.categoria || '').includes('CxC'))
          .reduce((s, t) => s + t.monto, 0);
        const otrosIngresos = resTx
          .filter(t => t.tipo === 'Ingreso' && !t.esVentaPOS && !(t.categoria || '').includes('POS') && !(t.categoria || '').includes('CxC'))
          .reduce((s, t) => s + t.monto, 0);

        const ingVentasOperativo = posRepuestos + posServTaller + posServOtros + ingManualesPosCat + otrosIngresos;

        // Costo de Repuestos Vendidos (COGS estimado a partir de costo unitario del ítem o catálogo)
        const cogsEstimado = posSales.reduce((sumSales, t) => {
          const items = Array.isArray(t.rawVenta?.items) ? t.rawVenta.items : [];
          return sumSales + items.reduce((sItem, it) => {
            if (!it || it.type === 'servicio') return sItem;
            const qtyNet = Math.max(0, Number(it.cantidad ?? it.qty ?? 1) - Number(it.cantidad_devuelta || 0));
            const pid = it.id_producto || it.id;
            const unitCost = Number(it.cost ?? it.costo_compra ?? productos?.[pid]?.cost ?? 0);
            return sItem + (qtyNet * Math.max(0, unitCost));
          }, 0);
        }, 0);

        const utilidadBruta = ingVentasOperativo - cogsEstimado;
        const margenBrutoPct = ingVentasOperativo > 0 ? (utilidadBruta / ingVentasOperativo) * 100 : 0;

        const egrProveedores = resTx
          .filter(t => t.tipo === 'Egreso' && ((t.categoria || '').includes('Proveedor') || (t.categoria || '').includes('Compra')))
          .reduce((s, t) => s + t.monto, 0);
        const egrRetirosGerencia = resTx
          .filter(t => t.tipo === 'Egreso' && (t.categoria || '').includes('Gerencia'))
          .reduce((s, t) => s + t.monto, 0);
        const egrOperativos = resTx
          .filter(t => {
            if (t.tipo !== 'Egreso') return false;
            const cat = t.categoria || '';
            return !(
              cat.includes('Proveedor') ||
              cat.includes('Compra') ||
              cat.includes('Gerencia') ||
              cat.includes('Remesa') ||
              cat.includes('Depósito') ||
              cat.includes('Transferencia entre Cuentas') ||
              cat.includes('Apertura') ||
              cat.includes('Devoluciones de Clientes')
            );
          })
          .reduce((s, t) => s + t.monto, 0);

        const utilidadOperativa = utilidadBruta - egrOperativos;
        const ingresosTotalesScope = resTx.filter(t => t.tipo === 'Ingreso').reduce((s, t) => s + t.monto, 0);
        const egresosTotalesScope = resTx.filter(t => t.tipo === 'Egreso').reduce((s, t) => s + t.monto, 0);
        const flujoNetoScope = ingresosTotalesScope - egresosTotalesScope;

        const periodLabelText = getPeriodLabel({ periodo: filtroPeriodo, fechaEspecifica, fechaDesde, fechaHasta });

        const branchIdsRes = Array.from(new Set([
          ...sucursalesList.map(s => s.id),
          ...allTransactions.filter(t => matchesPeriod(t.fecha)).map(t => t.sucursal || 'SUC-01'),
          ...turnosCaja.filter(t => matchesPeriod(t.fecha_apertura)).map(t => t.sucursal || 'SUC-01')
        ]));

        return (
        <div className="space-y-4">
          <div className="bg-white p-5 rounded-2xl border border-gray-100 shadow-sm max-w-4xl mx-auto space-y-5">
            <div className="border-b pb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-black text-gray-900 flex items-center gap-2">
                  <PieChart className="text-blue-600" size={22} />
                  Estado de Resultados y Rendimiento Operativo
                </h2>
                <p className="text-xs text-gray-500 mt-0.5">
                  Período: <span className="font-bold text-gray-700">{periodLabelText}</span> • Sucursal: <span className="font-bold text-blue-700">{formatSucursalLabel(filtroSucursal, sucursalesList)}</span>
                </p>
              </div>
              {filtroSucursal !== 'Todas' && (
                <button
                  type="button"
                  onClick={() => setFiltroSucursal('Todas')}
                  className="text-xs font-bold text-blue-700 bg-blue-50 hover:bg-blue-100 px-3 py-1.5 rounded-xl border border-blue-200 cursor-pointer"
                >
                  Ver Consolidado Global
                </button>
              )}
            </div>

            {/* 1. INGRESOS OPERATIVOS (SIN MEZCLAR CXC) */}
            <div className="space-y-1.5">
              <div className="flex justify-between items-center text-sm font-bold text-emerald-800 bg-emerald-50 px-3 py-2 rounded-xl">
                <span>(+) Ingresos Operativos (Ventas y Servicios)</span>
                <span className="font-mono">C$ {ingVentasOperativo.toLocaleString('es-NI', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
              </div>
              <div className="pl-4 pr-2 space-y-1 text-xs text-gray-600">
                <div className="flex justify-between">
                  <span>• Ventas POS — Repuestos y Productos</span>
                  <span className="font-mono font-bold text-amber-800">C$ {posRepuestos.toFixed(2)}</span>
                </div>
                <div className="flex justify-between">
                  <span>• Ventas POS — Servicios de Taller (Mano de Obra)</span>
                  <span className="font-mono font-bold text-indigo-700">C$ {posServTaller.toFixed(2)}</span>
                </div>
                <div className="flex justify-between">
                  <span>• Ventas POS — Otros Servicios (Recargas, Agua, Luz, etc.)</span>
                  <span className="font-mono font-bold text-sky-700">C$ {posServOtros.toFixed(2)}</span>
                </div>
                <div className="flex justify-between">
                  <span>• Ingresos Manuales de Taller / Mostrador</span>
                  <span className="font-mono font-bold text-emerald-700">C$ {ingManualesPosCat.toFixed(2)}</span>
                </div>
                <div className="flex justify-between">
                  <span>• Otros Ingresos Operativos</span>
                  <span className="font-mono">C$ {otrosIngresos.toFixed(2)}</span>
                </div>
              </div>
            </div>

            {/* 2. COSTO DE VENTAS (COGS) Y UTILIDAD BRUTA */}
            <div className="space-y-1.5">
              <div className="flex justify-between items-center text-xs sm:text-sm font-bold text-amber-900 bg-amber-50 px-3 py-2 rounded-xl border border-amber-200/70">
                <span>(-) Costo Estimado de Repuestos Vendidos (COGS)</span>
                <span className="font-mono">C$ {cogsEstimado.toLocaleString('es-NI', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
              </div>
              <div className="flex justify-between items-center text-sm font-black text-slate-900 bg-slate-100 px-3 py-2 rounded-xl border border-slate-200">
                <span>(=) Utilidad Bruta Estimada</span>
                <div className="text-right">
                  <span className={`font-mono ${utilidadBruta >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                    C$ {utilidadBruta.toLocaleString('es-NI', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                  <span className="ml-2 text-[11px] font-bold text-slate-500">({margenBrutoPct.toFixed(1)}%)</span>
                </div>
              </div>
            </div>

            {/* 3. GASTOS OPERATIVOS (SIN COMPRAS NI RETIROS A GERENCIA) */}
            <div className="space-y-1.5">
              <div className="flex justify-between items-center text-sm font-bold text-rose-800 bg-rose-50 px-3 py-2 rounded-xl">
                <span>(-) Gastos Operativos del Período</span>
                <span className="font-mono">C$ {egrOperativos.toLocaleString('es-NI', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
              </div>
              <p className="pl-4 text-[11px] text-gray-500">
                Excluye compras de inventario/CxP y retiros de caja a gerencia (se muestran aparte en Flujo de Caja).
              </p>
            </div>

            {/* 4. UTILIDAD OPERATIVA ESTIMADA */}
            <div className={`p-3.5 rounded-xl border flex justify-between items-center ${utilidadOperativa >= 0 ? 'bg-emerald-50 border-emerald-200' : 'bg-rose-50 border-rose-200'}`}>
              <div>
                <h3 className="font-black text-base text-gray-900">(=) Utilidad Operativa Estimada</h3>
                <p className="text-xs text-gray-500">Utilidad Bruta menos gastos operativos del período</p>
              </div>
              <div className="text-right">
                <span className={`text-2xl font-black font-mono ${utilidadOperativa >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                  C$ {utilidadOperativa.toLocaleString('es-NI', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
                {ingVentasOperativo > 0 && (
                  <p className="text-[11px] font-bold text-gray-500">
                    Margen operativo: {((utilidadOperativa / ingVentasOperativo) * 100).toFixed(1)}%
                  </p>
                )}
              </div>
            </div>

            {/* 5. BLOQUE INFORMATIVO: FLUJO DE CAJA Y TESORERÍA */}
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2 text-xs">
              <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
                <span className="font-black text-slate-800 uppercase tracking-wide text-[11px]">
                  Flujo de Caja y Tesorería del Período (Informativo)
                </span>
                <span className={`font-mono font-black ${flujoNetoScope >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                  Flujo Neto: C$ {flujoNetoScope.toLocaleString('es-NI', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div className="bg-white border border-slate-200 rounded-lg p-2">
                  <span className="text-[10px] font-bold text-slate-500 uppercase block">Cobros CxC</span>
                  <span className="font-mono font-black text-emerald-700">C$ {cobrosCxC.toFixed(2)}</span>
                </div>
                <div className="bg-white border border-slate-200 rounded-lg p-2">
                  <span className="text-[10px] font-bold text-slate-500 uppercase block">Compras / Pagos CxP</span>
                  <span className="font-mono font-black text-rose-700">C$ {egrProveedores.toFixed(2)}</span>
                </div>
                <div className="bg-white border border-slate-200 rounded-lg p-2">
                  <span className="text-[10px] font-bold text-slate-500 uppercase block">Retiros a Gerencia</span>
                  <span className="font-mono font-black text-indigo-700">C$ {egrRetirosGerencia.toFixed(2)}</span>
                </div>
                <div className="bg-white border border-slate-200 rounded-lg p-2">
                  <span className="text-[10px] font-bold text-slate-500 uppercase block">Fondos Iniciales ({turnosEnScope.length})</span>
                  <span className="font-mono font-black text-blue-800">C$ {totalFondosInicialesScope.toFixed(2)}</span>
                </div>
              </div>
            </div>
          </div>

          {/* COMPARATIVO POR SUCURSAL EN CONTABILIDAD */}
          {filtroSucursal === 'Todas' && branchIdsRes.length > 0 && (
            <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden max-w-5xl mx-auto">
              <div className="p-3 border-b border-gray-100 bg-gray-50/60 flex items-center justify-between">
                <h3 className="font-black text-xs sm:text-sm text-gray-800 flex items-center gap-2">
                  <Building2 size={16} className="text-blue-600" />
                  Desglose Comparativo por Sucursal ({periodLabelText})
                </h3>
                <span className="text-[11px] text-gray-500">Haz clic en una sede para filtrar</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-gray-50 text-gray-600 uppercase font-bold border-b border-gray-200">
                    <tr>
                      <th className="p-3">Sucursal</th>
                      <th className="p-3 text-right">Caja Inicial</th>
                      <th className="p-3 text-right">Repuestos</th>
                      <th className="p-3 text-right">Serv. Taller</th>
                      <th className="p-3 text-right">Otros Serv.</th>
                      <th className="p-3 text-right">Ingr. Manuales</th>
                      <th className="p-3 text-right">Egresos</th>
                      <th className="p-3 text-right">Balance Neto</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {branchIdsRes.map(bId => {
                      const bTx = allTransactions.filter(t => (t.sucursal || 'SUC-01') === bId && matchesPeriod(t.fecha));
                      const bPos = bTx.filter(t => t.esVentaPOS);
                      const bRep = bPos.reduce((s, t) => s + (t.breakdown?.productos || 0), 0);
                      const bTal = bPos.reduce((s, t) => s + (t.breakdown?.serviciosTaller || 0), 0);
                      const bOtr = bPos.reduce((s, t) => s + (t.breakdown?.serviciosGenerales || 0), 0);
                      const bMan = bTx.filter(t => t.tipo === 'Ingreso' && !t.esVentaPOS).reduce((s, t) => s + t.monto, 0);
                      const bIng = bTx.filter(t => t.tipo === 'Ingreso').reduce((s, t) => s + t.monto, 0);
                      const bEgr = bTx.filter(t => t.tipo === 'Egreso').reduce((s, t) => s + t.monto, 0);
                      const bInit = turnosCaja
                        .filter(t => (t.sucursal || 'SUC-01') === bId && matchesPeriod(t.fecha_apertura))
                        .reduce((s, t) => s + Number(t.total_inicial_cordobas || 0), 0);

                      return (
                        <tr
                          key={bId}
                          onClick={() => setFiltroSucursal(bId)}
                          className="hover:bg-blue-50/50 cursor-pointer transition-colors"
                          title="Clic para filtrar por esta sucursal"
                        >
                          <td className="p-3 font-bold text-blue-900">{formatSucursalLabel(bId, sucursalesList)}</td>
                          <td className="p-3 text-right font-mono text-blue-800 font-bold">C$ {bInit.toFixed(2)}</td>
                          <td className="p-3 text-right font-mono text-amber-800">C$ {bRep.toFixed(2)}</td>
                          <td className="p-3 text-right font-mono text-indigo-800">C$ {bTal.toFixed(2)}</td>
                          <td className="p-3 text-right font-mono text-sky-800">C$ {bOtr.toFixed(2)}</td>
                          <td className="p-3 text-right font-mono text-emerald-700">C$ {bMan.toFixed(2)}</td>
                          <td className="p-3 text-right font-mono text-rose-700">C$ {bEgr.toFixed(2)}</td>
                          <td className={`p-3 text-right font-mono font-black ${(bIng - bEgr) >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                            C$ {(bIng - bEgr).toFixed(2)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
        );
      })()}

      {/* ================= TAB 4: CATEGORÍAS DE GASTOS ================= */}
      {activeTab === 'categorias' && (
        <div className="bg-white p-6 rounded-2xl border border-gray-100 shadow-sm max-w-4xl mx-auto space-y-4">
          <div>
            <h2 className="text-lg font-black text-gray-800 flex items-center gap-2">
              <Tag className="text-blue-600" size={20} />
              Catálogo de Cuentas y Categorías Contables
            </h2>
            <p className="text-xs text-gray-500">
              {isAdminOrSuper
                ? 'Agrega, renombra, oculta o elimina categorías. Los cambios se reflejan de inmediato en Contabilidad y Salidas de Caja POS.'
                : 'Clasificación estructurada para control analítico de las entradas y salidas de capital.'}
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-2">
            {[
              {
                tipo: 'Egreso',
                title: 'Categorías de Egresos y Salidas',
                items: categoriesState.egresos || [],
                newVal: catNewEgreso,
                setNewVal: setCatNewEgreso,
                placeholder: 'Ej: Agente BAC — Retiro sin tarjeta',
                titleColor: 'text-rose-700',
                btnBg: 'bg-rose-600 hover:bg-rose-700',
                prefix: 'G'
              },
              {
                tipo: 'Ingreso',
                title: 'Categorías de Ingresos y Entradas',
                items: categoriesState.ingresos || [],
                newVal: catNewIngreso,
                setNewVal: setCatNewIngreso,
                placeholder: 'Ej: Agente BAC — Comisión depósito',
                titleColor: 'text-emerald-700',
                btnBg: 'bg-emerald-600 hover:bg-emerald-700',
                prefix: 'I'
              }
            ].map((col) => (
              <div key={col.tipo} className="space-y-3">
                <h3 className={`font-bold ${col.titleColor} text-sm flex items-center gap-1.5 border-b pb-2`}>
                  {col.tipo === 'Egreso' ? <Minus size={16} /> : <Plus size={16} />}
                  {col.title} ({col.items.length})
                </h3>

                {isAdminOrSuper && (
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={col.newVal}
                      onChange={(e) => col.setNewVal(e.target.value)}
                      onKeyDown={async (e) => {
                        if (e.key !== 'Enter') return;
                        e.preventDefault();
                        if (!col.newVal.trim() || catBusy) return;
                        setCatBusy(true);
                        try {
                          const created = await addAccountingCategory(col.tipo, col.newVal, categoriesState);
                          toast.success(`Categoría "${created}" agregada`);
                          col.setNewVal('');
                        } catch (err) {
                          toast.error(err.message);
                        } finally {
                          setCatBusy(false);
                        }
                      }}
                      placeholder={col.placeholder}
                      className="flex-1 min-w-0 border border-gray-200 rounded-xl px-3 py-2 text-xs font-medium bg-gray-50 focus:bg-white outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    <button
                      type="button"
                      disabled={catBusy}
                      onClick={async () => {
                        if (!col.newVal.trim() || catBusy) return toast.error('Escribe el nombre de la categoría.');
                        setCatBusy(true);
                        try {
                          const created = await addAccountingCategory(col.tipo, col.newVal, categoriesState);
                          toast.success(`Categoría "${created}" agregada`);
                          col.setNewVal('');
                        } catch (err) {
                          toast.error(err.message);
                        } finally {
                          setCatBusy(false);
                        }
                      }}
                      className={`${col.btnBg} disabled:opacity-50 text-white px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-1 cursor-pointer shrink-0`}
                    >
                      <Plus size={14} /> Agregar
                    </button>
                  </div>
                )}

                <ul className="space-y-2">
                  {col.items.map((cat, idx) => {
                    const isEditingThis = catEditing?.tipo === col.tipo && catEditing?.id === cat.id;
                    const isHidden = cat.activa === false;
                    return (
                      <li
                        key={cat.id || idx}
                        className={`p-2.5 rounded-xl text-xs flex items-center justify-between gap-2 border ${
                          isHidden ? 'bg-gray-100 border-gray-200 text-gray-400' : 'bg-gray-50 border-gray-100 text-gray-700'
                        }`}
                      >
                        {isEditingThis ? (
                          <div className="flex items-center gap-1.5 flex-1">
                            <input
                              type="text"
                              autoFocus
                              value={catEditing.nombre}
                              onChange={(e) => setCatEditing(p => ({ ...p, nombre: e.target.value }))}
                              onKeyDown={async (e) => {
                                if (e.key === 'Escape') {
                                  setCatEditing(null);
                                } else if (e.key === 'Enter') {
                                  e.preventDefault();
                                  if (!catEditing.nombre.trim() || catBusy) return;
                                  setCatBusy(true);
                                  try {
                                    const res = await renameAccountingCategory(col.tipo, cat.id, catEditing.nombre, categoriesState);
                                    toast.success(`Renombrada a "${res.newName}"`);
                                    setCatEditing(null);
                                  } catch (err) {
                                    toast.error(err.message);
                                  } finally {
                                    setCatBusy(false);
                                  }
                                }
                              }}
                              className="flex-1 min-w-0 border border-indigo-300 bg-white px-2.5 py-1 rounded-lg text-xs text-gray-900 outline-none"
                            />
                            <button
                              type="button"
                              disabled={catBusy}
                              onClick={async () => {
                                if (!catEditing.nombre.trim() || catBusy) return;
                                setCatBusy(true);
                                try {
                                  const res = await renameAccountingCategory(col.tipo, cat.id, catEditing.nombre, categoriesState);
                                  toast.success(`Renombrada a "${res.newName}"`);
                                  setCatEditing(null);
                                } catch (err) {
                                  toast.error(err.message);
                                } finally {
                                  setCatBusy(false);
                                }
                              }}
                              className="p-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer"
                              title="Guardar nombre"
                            >
                              <Check size={13} />
                            </button>
                            <button
                              type="button"
                              onClick={() => setCatEditing(null)}
                              className="p-1.5 rounded-lg bg-gray-200 hover:bg-gray-300 text-gray-600 cursor-pointer"
                              title="Cancelar"
                            >
                              <X size={13} />
                            </button>
                          </div>
                        ) : (
                          <>
                            <div className="flex items-center gap-2 min-w-0 flex-1">
                              <span className={`truncate font-medium ${isHidden ? 'line-through' : ''}`}>{cat.nombre}</span>
                              <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full shrink-0 ${
                                isHidden ? 'bg-gray-200 text-gray-500' : 'bg-emerald-100 text-emerald-700'
                              }`}>
                                {isHidden ? 'Oculta' : 'Activa'}
                              </span>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              {isAdminOrSuper ? (
                                <>
                                  <button
                                    type="button"
                                    disabled={catBusy}
                                    onClick={() => setCatEditing({ tipo: col.tipo, id: cat.id, nombre: cat.nombre })}
                                    className="p-1.5 rounded-lg hover:bg-indigo-50 text-gray-500 hover:text-indigo-600 cursor-pointer"
                                    title="Renombrar categoría"
                                  >
                                    <Edit2 size={13} />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={catBusy}
                                    onClick={async () => {
                                      setCatBusy(true);
                                      try {
                                        const res = await toggleAccountingCategory(col.tipo, cat.id, categoriesState);
                                        toast.success(res.activa ? `"${res.nombre}" activada` : `"${res.nombre}" ocultada de selectores`);
                                      } catch (err) {
                                        toast.error(err.message);
                                      } finally {
                                        setCatBusy(false);
                                      }
                                    }}
                                    className="p-1.5 rounded-lg hover:bg-amber-50 text-gray-500 hover:text-amber-700 cursor-pointer"
                                    title={isHidden ? 'Activar categoría' : 'Ocultar de los selectores'}
                                  >
                                    {isHidden ? <Eye size={13} /> : <EyeOff size={13} />}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={catBusy}
                                    onClick={async () => {
                                      const ok = await confirm({
                                        title: '¿Eliminar categoría?',
                                        message: `Se quitará "${cat.nombre}" de la lista de selectores. Los movimientos históricos que ya la usaron conservarán su nombre.`,
                                        confirmText: 'Sí, Eliminar',
                                        cancelText: 'Cancelar',
                                        isDanger: true
                                      });
                                      if (!ok) return;
                                      setCatBusy(true);
                                      try {
                                        await deleteAccountingCategory(col.tipo, cat.id, categoriesState);
                                        toast.success(`"${cat.nombre}" eliminada`);
                                      } catch (err) {
                                        toast.error(err.message);
                                      } finally {
                                        setCatBusy(false);
                                      }
                                    }}
                                    className="p-1.5 rounded-lg hover:bg-rose-50 text-gray-400 hover:text-rose-600 cursor-pointer"
                                    title="Eliminar categoría"
                                  >
                                    <Trash2 size={13} />
                                  </button>
                                </>
                              ) : (
                                <span className="text-[10px] text-gray-400 font-mono">{col.prefix}-{idx + 1}</span>
                              )}
                            </div>
                          </>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ================= TAB 3: CUENTAS BANCARIAS Y TESORERÍA ================= */}
      {activeTab === 'bancos' && (
        <BancosManager
          cuentasBancarias={cuentasBancarias}
          movimientosBancarios={movimientosBancarios}
          sucursalesList={sucursalesList}
          user={user}
        />
      )}

      {/* ================= TAB 4: ASIENTO INICIAL DE APERTURA ================= */}
      {activeTab === 'apertura' && (
        <AsientoApertura
          asientoApertura={asientoApertura}
          cuentasBancarias={cuentasBancarias}
          inventario={allInventory['SUC-01'] || {}}
          allInventory={allInventory}
          cxpList={cxpList}
          cxcList={cxcList}
          productos={productos}
          sucursalesList={sucursalesList}
          user={user}
        />
      )}

      {activeTab !== 'bancos' && (
        <ModuleStatusBar
          variant="sticky"
          items={[
            {
              icon: ArrowUpRight,
              iconClass: 'text-emerald-400 shrink-0',
              label: 'Ingresos',
              value: `C$ ${totalIngresos.toLocaleString('es-NI', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
              valueClass: 'font-black text-emerald-300'
            },
            {
              icon: ArrowDownRight,
              iconClass: 'text-rose-400 shrink-0',
              label: 'Egresos',
              value: `C$ ${totalEgresos.toLocaleString('es-NI', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
              valueClass: 'font-black text-rose-300'
            },
            {
              icon: DollarSign,
              iconClass: flujoNeto >= 0 ? 'text-emerald-400 shrink-0' : 'text-rose-400 shrink-0',
              label: 'Flujo Neto',
              value: `C$ ${flujoNeto.toLocaleString('es-NI', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
              valueClass: flujoNeto >= 0 ? 'font-black text-emerald-300' : 'font-black text-rose-300',
              sub: flujoNeto >= 0 ? 'Superávit' : 'Déficit'
            },
            {
              icon: CreditCard,
              iconClass: 'text-amber-400 shrink-0',
              label: 'CxP Pendiente',
              value: `C$ ${totalDeudaCxP.toLocaleString('es-NI', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
              valueClass: 'font-black text-amber-300'
            }
          ]}
          rightText={`Período: ${getPeriodLabel({ periodo: filtroPeriodo, fechaEspecifica, fechaDesde, fechaHasta })}`}
        />
      )}

      {/* ================= MODAL NUEVO MOVIMIENTO (ENTRADA / SALIDA) ================= */}
      {isMovModalOpen && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-2 sm:p-4 backdrop-blur-sm animate-in fade-in overflow-hidden">
          <div className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-lg shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
            <div className={`p-4 sm:p-5 border-b flex justify-between items-center shrink-0 ${movTipo === 'Ingreso' ? 'bg-emerald-50 border-emerald-100 text-emerald-900' : 'bg-rose-50 border-rose-100 text-rose-900'}`}>
              <div className="flex items-center gap-2">
                <div className={`p-2 rounded-xl text-white ${movTipo === 'Ingreso' ? 'bg-emerald-600' : 'bg-rose-600'}`}>
                  {movTipo === 'Ingreso' ? <Plus size={20} /> : <Minus size={20} />}
                </div>
                <div>
                  <h2 className="text-base sm:text-lg font-black">
                    {movTipo === 'Ingreso' ? 'Registrar Entrada / Ingreso' : 'Registrar Salida / Gasto'}
                  </h2>
                  <p className="text-xs opacity-75">Asiento directo en el libro diario contable</p>
                </div>
              </div>
              <button 
                type="button" 
                onClick={() => setIsMovModalOpen(false)} 
                className="w-8 h-8 rounded-full flex items-center justify-center text-gray-400 hover:text-gray-700 hover:bg-white/50 transition-colors font-bold text-xl"
              >
                &times;
              </button>
            </div>

            <form onSubmit={handleSaveMovimiento} className="flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="p-4 sm:p-5 space-y-4 overflow-y-auto flex-1">
                <CategoryQuickSelector
                  tipo={movTipo}
                  value={movForm.categoria}
                  onChange={(val) => setMovForm({ ...movForm, categoria: val })}
                  categoriesState={categoriesState}
                  canManage={isAdminOrSuper}
                  label="Categoría *"
                  required
                />

                <div>
                  <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Concepto / Motivo *</label>
                  <input
                    required
                    type="text"
                    placeholder="Ej: Pago de recibo de luz comercial, Compra de café, etc."
                    value={movForm.concepto}
                    onChange={e => setMovForm({ ...movForm, concepto: e.target.value })}
                    className="w-full border border-gray-200 p-2.5 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Monto (C$) *</label>
                    <input
                      required
                      type="text"
                      inputMode="decimal"
                      lang="en-US"
                      autoComplete="off"
                      placeholder="0.00"
                      value={movForm.monto}
                      onChange={e => setMovForm({ ...movForm, monto: sanitizeDecimalInput(e.target.value) })}
                      className="w-full border border-gray-200 p-2.5 rounded-xl text-lg font-black text-gray-900 outline-none focus:ring-2 focus:ring-blue-500 font-mono"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Método de Pago</label>
                    <select
                      value={movForm.metodo_pago}
                      onChange={e => setMovForm({ ...movForm, metodo_pago: e.target.value })}
                      className="w-full border border-gray-200 p-2.5 rounded-xl bg-gray-50 text-sm font-medium outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="Efectivo">Efectivo</option>
                      <option value="Transferencia">Transferencia Bancaria</option>
                      <option value="Tarjeta">Tarjeta / POS</option>
                      <option value="Cheque">Cheque</option>
                    </select>
                  </div>
                </div>

                {/* VINCULACIÓN CON CUENTA BANCARIA */}
                {(movForm.metodo_pago === 'Transferencia' || movForm.metodo_pago === 'Tarjeta' || movForm.metodo_pago === 'Cheque') && (
                  <div className="p-3 bg-blue-50/70 rounded-xl border border-blue-100 space-y-2.5 animate-in fade-in">
                    <span className="text-xs font-black text-blue-900 flex items-center gap-1.5">
                      <Landmark size={14} /> Control Bancario Afectado:
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[10px] font-bold text-gray-600 uppercase mb-1">Cuenta Bancaria *</label>
                        <select
                          required
                          value={movForm.id_cuenta_bancaria}
                          onChange={e => setMovForm({ ...movForm, id_cuenta_bancaria: e.target.value })}
                          className="w-full border border-gray-200 p-2 rounded-lg bg-white text-xs font-bold text-gray-800 outline-none focus:ring-2 focus:ring-blue-500"
                        >
                          <option value="">-- Seleccionar Banco --</option>
                          {cuentasBancarias.map(c => (
                            <option key={c.id} value={c.id}>{c.alias} ({c.banco} - {c.moneda})</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-gray-600 uppercase mb-1">Referencia / Minuta / Voucher *</label>
                        <input
                          required
                          type="text"
                          placeholder="Ej: REF-9921 / VOUCHER-4"
                          value={movForm.referencia_bancaria}
                          onChange={e => setMovForm({ ...movForm, referencia_bancaria: e.target.value })}
                          className="w-full border border-gray-200 p-2 rounded-lg bg-white text-xs font-mono outline-none focus:ring-2 focus:ring-blue-500"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {movForm.metodo_pago === 'Efectivo' && (() => {
                  const openInBranch = turnosAbiertos.find(t => (t.sucursal || 'SUC-01') === movForm.sucursal);
                  const selectableTurnos = getSelectableTurnos(turnosCaja, {
                    includeClosedDays: isSuperAdmin ? 14 : 0
                  });
                  return (
                    <div className="p-3 bg-amber-50/80 rounded-xl border border-amber-300 space-y-2 animate-in fade-in">
                      <label className="block text-[10px] font-black text-amber-900 uppercase">
                        {movTipo === 'Ingreso' ? 'Destino del Efectivo (Obligatorio) *' : 'Origen del Efectivo (Obligatorio) *'}
                      </label>
                      {openInBranch && !movForm.origen_efectivo && (
                        <p className="text-[11px] text-amber-900 bg-white/80 border border-amber-200 rounded-lg px-2 py-1 leading-snug">
                          Turno abierto en esta sede: <strong>{openInBranch.numero_turno || openInBranch.codigo_caja}</strong>. Si el efectivo {movTipo === 'Ingreso' ? 'entró a' : 'salió de'} la gaveta, elige <strong>Turno Caja POS</strong>.
                        </p>
                      )}
                      <select
                        required
                        value={movForm.origen_efectivo}
                        onChange={e => setMovForm({ ...movForm, origen_efectivo: e.target.value, id_turno: e.target.value === 'caja_pos' ? movForm.id_turno : '' })}
                        className={`w-full border p-2 rounded-lg bg-white text-xs font-bold text-gray-800 outline-none focus:ring-2 ${!movForm.origen_efectivo ? 'border-amber-400 ring-1 ring-amber-300 focus:ring-amber-400' : 'border-emerald-300 focus:ring-emerald-400'}`}
                      >
                        <option value="">{movTipo === 'Ingreso' ? '— Seleccione a dónde entra el efectivo —' : '— Seleccione de dónde sale el efectivo —'}</option>
                        <option value="caja_pos">
                          {movTipo === 'Ingreso' ? '🧾 Turno Caja POS (Suma a gaveta)' : '🧾 Turno Caja POS (Descuenta de gaveta)'}
                        </option>
                        <option value="caja_gerencia">
                          {movTipo === 'Ingreso' ? '💵 Caja General / Gerencia (No suma a POS)' : '💵 Caja General / Gerencia (No descuenta de POS)'}
                        </option>
                      </select>
                      {movForm.origen_efectivo === 'caja_pos' && (
                        selectableTurnos.length === 0 ? (
                          <p className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2 py-1.5 font-medium">
                            No hay turnos de Caja POS abiertos en este momento.
                          </p>
                        ) : (
                          <select
                            required
                            value={movForm.id_turno}
                            onChange={e => setMovForm({ ...movForm, id_turno: e.target.value })}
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

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Comprobante / Recibo #</label>
                    <input
                      type="text"
                      placeholder="Ej: REC-1029 / FACT-88"
                      value={movForm.numero_comprobante}
                      onChange={e => setMovForm({ ...movForm, numero_comprobante: e.target.value })}
                      className="w-full border border-gray-200 p-2.5 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500 font-mono"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Sucursal</label>
                    <select
                      value={movForm.sucursal}
                      onChange={e => setMovForm({ ...movForm, sucursal: e.target.value })}
                      className="w-full border border-gray-200 p-2.5 rounded-xl bg-gray-50 text-sm font-medium outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      {sucursalesList.length > 0 ? (
                        sucursalesList.map(s => (
                          <option key={s.id} value={s.id}>{formatSucursalLabel(s.id, sucursalesList)}</option>
                        ))
                      ) : (
                        <>
                          <option value="SUC-01">Taller y Repuestos El Mingo (CENTRAL)</option>
                          <option value="SUC-02">Repuestos El Mingo (SUR)</option>
                        </>
                      )}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Beneficiario / Proveedor / Persona</label>
                  <input
                    type="text"
                    placeholder="Ej: Disnorte-Dissur, Enacal, Don Juan..."
                    value={movForm.beneficiario}
                    onChange={e => setMovForm({ ...movForm, beneficiario: e.target.value })}
                    className="w-full border border-gray-200 p-2.5 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              <div className="p-3 sm:p-4 bg-gray-50 border-t border-gray-100 rounded-b-2xl sm:rounded-b-3xl flex justify-end gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsMovModalOpen(false)}
                  className="px-4 py-2.5 rounded-xl text-gray-600 font-bold hover:bg-gray-100 text-xs sm:text-sm"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className={`px-5 sm:px-6 py-2.5 rounded-xl font-bold text-xs sm:text-sm text-white shadow-md transition-all active:scale-95 disabled:opacity-50 ${movTipo === 'Ingreso' ? 'bg-emerald-600 hover:bg-emerald-700 shadow-emerald-200' : 'bg-rose-600 hover:bg-rose-700 shadow-rose-200'}`}
                >
                  {saving ? 'Guardando...' : 'Guardar Asiento Contable'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================= MODAL ABONAR A FACTURA CxP ================= */}
      {abonoModal && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-2 sm:p-4 backdrop-blur-sm animate-in fade-in overflow-hidden">
          <div className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-md shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
            <div className="p-4 sm:p-5 border-b border-gray-100 bg-rose-50/50 flex justify-between items-center shrink-0">
              <div>
                <h3 className="text-base font-bold text-gray-800">Abonar a Factura de Proveedor</h3>
                <p className="text-xs text-gray-500">
                  {proveedoresMap[abonoModal.id_proveedor] || 'Proveedor'} • Factura {abonoModal.numero_factura}
                </p>
              </div>
              <button 
                type="button" 
                onClick={() => setAbonoModal(null)} 
                className="w-8 h-8 rounded-full flex items-center justify-center text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors font-bold text-xl"
              >
                &times;
              </button>
            </div>

            <form onSubmit={handleAbonarCxP} className="flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="p-4 sm:p-5 space-y-4 overflow-y-auto flex-1">
                <div className="p-3 bg-gray-50 rounded-xl border border-gray-100 flex justify-between items-center">
                  <span className="text-xs font-bold text-gray-500 uppercase">Saldo Pendiente:</span>
                  <span className="text-lg font-black text-rose-600 font-mono">
                    C$ {Number(abonoModal.saldo_pendiente).toLocaleString('es-NI', { minimumFractionDigits: 2 })}
                  </span>
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Monto a Pagar (C$) *</label>
                  <input
                    required
                    type="text"
                    inputMode="decimal"
                    lang="en-US"
                    autoComplete="off"
                    value={abonoForm.monto}
                    onChange={e => setAbonoForm({ ...abonoForm, monto: sanitizeDecimalInput(e.target.value) })}
                    className="w-full border p-2.5 rounded-xl font-black text-xl text-gray-800 outline-none focus:ring-2 focus:ring-rose-500 font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Método de Pago</label>
                  <select
                    value={abonoForm.metodo_pago}
                    onChange={e => setAbonoForm({ ...abonoForm, metodo_pago: e.target.value })}
                    className="w-full border p-2.5 rounded-xl bg-gray-50 text-sm font-medium outline-none focus:ring-2 focus:ring-rose-500"
                  >
                    <option value="Efectivo">Efectivo</option>
                    <option value="Transferencia">Transferencia Bancaria</option>
                    <option value="Cheque">Cheque</option>
                  </select>
                </div>

                {(abonoForm.metodo_pago === 'Transferencia' || abonoForm.metodo_pago === 'Cheque') && (
                  <div className="p-3 bg-rose-50/70 rounded-xl border border-rose-100 space-y-2 animate-in fade-in">
                    <label className="block text-[10px] font-bold text-gray-600 uppercase mb-1">
                      Cuenta Bancaria de Origen (Sale el dinero) *
                    </label>
                    <select
                      required
                      value={abonoForm.id_cuenta_bancaria}
                      onChange={e => setAbonoForm({ ...abonoForm, id_cuenta_bancaria: e.target.value })}
                      className="w-full border border-gray-200 p-2 rounded-lg bg-white text-xs font-bold text-gray-800 outline-none focus:ring-2 focus:ring-rose-500"
                    >
                      <option value="">-- Seleccionar Banco de Origen --</option>
                      {cuentasBancarias.map(c => (
                        <option key={c.id} value={c.id}>
                          {c.alias} ({c.banco} - Saldo: {c.moneda} {Number(c.saldo_actual || 0).toFixed(2)})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {abonoForm.metodo_pago === 'Efectivo' && (() => {
                  const openInBranch = turnosAbiertos.find(t => (t.sucursal || 'SUC-01') === (abonoModal.sucursal || 'SUC-01'));
                  const selectableTurnos = getSelectableTurnos(turnosCaja, {
                    includeClosedDays: isSuperAdmin ? 14 : 0
                  });
                  return (
                    <div className="p-3 bg-amber-50/80 rounded-xl border border-amber-300 space-y-2 animate-in fade-in">
                      <label className="block text-[10px] font-black text-amber-900 uppercase">
                        Origen del Efectivo (Obligatorio) *
                      </label>
                      {openInBranch && !abonoForm.origen_efectivo && (
                        <p className="text-[11px] text-amber-900 bg-white/80 border border-amber-200 rounded-lg px-2 py-1 leading-snug">
                          Turno abierto en esta sede: <strong>{openInBranch.numero_turno || openInBranch.codigo_caja}</strong>. Si el dinero salió de la gaveta, selecciona <strong>Turno Caja POS</strong>.
                        </p>
                      )}
                      <select
                        required
                        value={abonoForm.origen_efectivo}
                        onChange={e => setAbonoForm({ ...abonoForm, origen_efectivo: e.target.value, id_turno: e.target.value === 'caja_pos' ? abonoForm.id_turno : '' })}
                        className={`w-full border p-2 rounded-lg bg-white text-xs font-bold text-gray-800 outline-none focus:ring-2 ${!abonoForm.origen_efectivo ? 'border-amber-400 ring-1 ring-amber-300 focus:ring-amber-400' : 'border-emerald-300 focus:ring-emerald-400'}`}
                      >
                        <option value="">— Seleccione de dónde sale el efectivo —</option>
                        <option value="caja_pos">🧾 Turno Caja POS (Descuenta de gaveta)</option>
                        <option value="caja_gerencia">💵 Caja General / Gerencia (No descuenta de POS)</option>
                      </select>
                      {abonoForm.origen_efectivo === 'caja_pos' && (
                        selectableTurnos.length === 0 ? (
                          <p className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2 py-1.5 font-medium">
                            No hay turnos de Caja POS abiertos en este momento.
                          </p>
                        ) : (
                          <select
                            required
                            value={abonoForm.id_turno}
                            onChange={e => setAbonoForm({ ...abonoForm, id_turno: e.target.value })}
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

                <div>
                  <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Recibo de Caja / Minuta #</label>
                  <input
                    type="text"
                    placeholder="Ej: REC-9923"
                    value={abonoForm.comprobante}
                    onChange={e => setAbonoForm({ ...abonoForm, comprobante: e.target.value })}
                    className="w-full border p-2.5 rounded-xl text-sm outline-none focus:ring-2 focus:ring-rose-500 font-mono"
                  />
                </div>
              </div>

              <div className="p-3 sm:p-4 bg-gray-50 border-t border-gray-100 rounded-b-2xl sm:rounded-b-3xl flex justify-end gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => setAbonoModal(null)}
                  className="px-4 py-2.5 rounded-xl text-gray-600 font-bold hover:bg-gray-100 text-xs sm:text-sm"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white px-5 sm:px-6 py-2.5 rounded-xl font-bold text-xs sm:text-sm shadow-md shadow-rose-200 transition-all active:scale-95"
                >
                  {saving ? 'Registrando...' : 'Confirmar Pago'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================= MODAL NUEVA / EDITAR FACTURA O SALDO INICIAL (CUADERNO) CxP ================= */}
      {isNewCxpModalOpen && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-2 sm:p-4 backdrop-blur-sm animate-in fade-in overflow-hidden">
          <div className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-lg shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
            <div className="p-4 sm:p-5 border-b border-gray-100 bg-blue-50/70 flex justify-between items-center shrink-0">
              <div className="flex items-center gap-2">
                <BookOpen className="text-blue-600" size={20} />
                <h3 className="text-base font-black text-gray-800">
                  {editingCxp ? 'Editar Cuenta por Pagar' : 'Registrar Deuda / Saldo Inicial (Cuaderno)'}
                </h3>
              </div>
              <button 
                type="button" 
                onClick={() => setIsNewCxpModalOpen(false)} 
                className="w-8 h-8 rounded-full flex items-center justify-center text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors font-bold text-xl"
              >
                &times;
              </button>
            </div>

            <form onSubmit={handleSaveNewCxp} className="flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="p-4 sm:p-5 space-y-4 overflow-y-auto flex-1">
                <div className="bg-blue-50 border border-blue-200 text-blue-900 rounded-xl p-3 text-xs leading-relaxed">
                  <strong>Para saldos viejos o de cuaderno:</strong> registra directamente la deuda con el proveedor <strong>sin ingresar productos al inventario ni crear compras nuevas</strong>. Sus futuros abonos saldrán de Contabilidad al pagarse.
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-600 uppercase mb-1.5">Tipo de Registro</label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setNewCxpForm(prev => ({ ...prev, origen: 'saldo_inicial_cuaderno' }))}
                      className={`p-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                        newCxpForm.origen === 'saldo_inicial_cuaderno'
                          ? 'bg-amber-100 border-amber-400 text-amber-900'
                          : 'bg-gray-50 border-gray-200 text-gray-600 hover:bg-gray-100'
                      }`}
                    >
                      <BookOpen size={14} /> Saldo Inicial / Cuaderno
                    </button>
                    <button
                      type="button"
                      onClick={() => setNewCxpForm(prev => ({ ...prev, origen: 'manual' }))}
                      className={`p-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                        newCxpForm.origen === 'manual'
                          ? 'bg-blue-100 border-blue-400 text-blue-900'
                          : 'bg-gray-50 border-gray-200 text-gray-600 hover:bg-gray-100'
                      }`}
                    >
                      <Plus size={14} /> Factura Manual Directa
                    </button>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-bold text-gray-600 uppercase">Proveedor *</label>
                    <button
                      type="button"
                      onClick={() => setShowQuickProvCxp(v => !v)}
                      className="text-xs font-bold text-blue-600 hover:text-blue-800 flex items-center gap-1 cursor-pointer"
                    >
                      <Plus size={13} /> {showQuickProvCxp ? 'Cancelar nuevo proveedor' : '+ Nuevo Proveedor'}
                    </button>
                  </div>

                  {showQuickProvCxp ? (
                    <div className="bg-blue-50/70 border border-blue-200 rounded-xl p-3 space-y-2.5">
                      <p className="text-[11px] font-bold text-blue-900">Crear proveedor rápido (se guardará en el catálogo):</p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input
                          type="text"
                          placeholder="Nombre del proveedor *"
                          value={quickProvCxpForm.nombre}
                          onChange={e => setQuickProvCxpForm(prev => ({ ...prev, nombre: e.target.value }))}
                          className="border border-blue-200 bg-white p-2 rounded-lg text-xs font-semibold outline-none focus:border-blue-500"
                        />
                        <input
                          type="text"
                          placeholder="Teléfono (opcional)"
                          value={quickProvCxpForm.telefono}
                          onChange={e => setQuickProvCxpForm(prev => ({ ...prev, telefono: e.target.value }))}
                          className="border border-blue-200 bg-white p-2 rounded-lg text-xs font-semibold outline-none focus:border-blue-500"
                        />
                      </div>
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={handleQuickCreateProvCxp}
                          className="bg-blue-600 hover:bg-blue-700 text-white px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer"
                        >
                          Guardar y Seleccionar Proveedor
                        </button>
                      </div>
                    </div>
                  ) : (
                    <TokenizedSearchSelect
                      options={proveedoresList.map(p => ({
                        id: p.id,
                        value: p.id,
                        label: p.nombre,
                        sublabel: [p.telefono1 || p.telefono, p.contacto ? `Contacto: ${p.contacto}` : '', p.ruc ? `RUC: ${p.ruc}` : ''].filter(Boolean).join(' • '),
                        searchFields: [p.nombre, p.telefono1, p.telefono2, p.telefono, p.contacto, p.ruc, p.direccion]
                      }))}
                      value={newCxpForm.id_proveedor}
                      onChange={sel => setNewCxpForm({ ...newCxpForm, id_proveedor: sel ? (sel.id || sel.value) : '' })}
                      placeholder="Buscar proveedor por nombre, RUC o teléfono..."
                      icon={Building}
                    />
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-gray-600 uppercase mb-1">No. Factura / Ref. Cuaderno</label>
                    <input
                      type="text"
                      placeholder="Opcional (ej: CUAD-01)"
                      value={newCxpForm.numero_factura}
                      onChange={e => setNewCxpForm({ ...newCxpForm, numero_factura: e.target.value })}
                      className="w-full border p-2.5 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Concepto / Detalle</label>
                    <input
                      type="text"
                      placeholder="Ej: Saldo viejo anotado en cuaderno"
                      value={newCxpForm.concepto}
                      onChange={e => setNewCxpForm({ ...newCxpForm, concepto: e.target.value })}
                      className="w-full border p-2.5 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Monto Original (C$) *</label>
                    <input
                      required
                      type="text"
                      inputMode="decimal"
                      lang="en-US"
                      autoComplete="off"
                      placeholder="0.00"
                      value={newCxpForm.monto_total}
                      onChange={e => {
                        const val = sanitizeDecimalInput(e.target.value);
                        setNewCxpForm(prev => ({
                          ...prev,
                          monto_total: val,
                          saldo_pendiente: cxpSaldoMirror ? val : prev.saldo_pendiente
                        }));
                      }}
                      className="w-full border p-2.5 rounded-xl font-black text-lg text-gray-900 outline-none focus:ring-2 focus:ring-blue-500 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Saldo Pendiente Actual (C$) *</label>
                    <input
                      required
                      type="text"
                      inputMode="decimal"
                      lang="en-US"
                      autoComplete="off"
                      placeholder="Lo que se debe hoy"
                      value={newCxpForm.saldo_pendiente}
                      onChange={e => {
                        setCxpSaldoMirror(false);
                        setNewCxpForm(prev => ({ ...prev, saldo_pendiente: sanitizeDecimalInput(e.target.value) }));
                      }}
                      className="w-full border border-rose-300 bg-rose-50/40 p-2.5 rounded-xl font-black text-lg text-rose-700 outline-none focus:ring-2 focus:ring-rose-500 font-mono"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Fecha Emisión</label>
                    <input
                      type="date"
                      value={newCxpForm.fecha_emision}
                      onChange={e => setNewCxpForm({ ...newCxpForm, fecha_emision: e.target.value })}
                      className="w-full border p-2 rounded-xl text-xs outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Vencimiento (Opc.)</label>
                    <input
                      type="date"
                      value={newCxpForm.fecha_vencimiento}
                      onChange={e => setNewCxpForm({ ...newCxpForm, fecha_vencimiento: e.target.value })}
                      className="w-full border p-2 rounded-xl text-xs outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Sucursal</label>
                    <select
                      value={newCxpForm.sucursal}
                      onChange={e => setNewCxpForm({ ...newCxpForm, sucursal: e.target.value })}
                      className="w-full border border-gray-200 p-2 rounded-xl bg-gray-50 text-xs font-bold outline-none"
                    >
                      {sucursalesList.length > 0 ? (
                        sucursalesList.map(s => (
                          <option key={s.id} value={s.id}>{formatSucursalLabel(s.id, sucursalesList)}</option>
                        ))
                      ) : (
                        <>
                          <option value="SUC-01">Taller y Repuestos El Mingo (CENTRAL)</option>
                          <option value="SUC-02">Repuestos El Mingo (SUR)</option>
                        </>
                      )}
                    </select>
                  </div>
                </div>
              </div>

              <div className="p-3 sm:p-4 bg-gray-50 border-t border-gray-100 rounded-b-2xl sm:rounded-b-3xl flex justify-end gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsNewCxpModalOpen(false)}
                  className="px-4 py-2.5 rounded-xl text-gray-600 font-bold hover:bg-gray-100 text-xs sm:text-sm"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white px-5 sm:px-6 py-2.5 rounded-xl font-bold text-xs sm:text-sm shadow-md shadow-blue-200 transition-all active:scale-95"
                >
                  {saving ? 'Guardando...' : (editingCxp ? 'Guardar Cambios' : 'Registrar Deuda')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================= MODAL CORREGIR MOVIMIENTO CONTABLE (SUPERADMIN) ================= */}
      {editMovModal && isSuperAdmin && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-2 sm:p-4 backdrop-blur-sm animate-in fade-in overflow-hidden">
          <div className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-lg shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
            <div className="p-4 sm:p-5 border-b border-gray-100 bg-blue-50/70 flex justify-between items-center shrink-0">
              <div className="flex items-center gap-2">
                <Edit2 className="text-blue-600" size={18} />
                <h3 className="text-base font-black text-gray-800">Corregir Movimiento Contable (SuperAdmin)</h3>
              </div>
              <button type="button" onClick={() => setEditMovModal(null)} className="text-gray-400 hover:text-gray-700 font-bold text-xl">&times;</button>
            </div>
            <form onSubmit={handleSaveEditMov} className="flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="p-4 sm:p-5 space-y-3.5 overflow-y-auto flex-1">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Tipo</label>
                    <select
                      value={editMovForm.tipo}
                      onChange={e => setEditMovForm(p => ({ ...p, tipo: e.target.value }))}
                      className="w-full border border-gray-200 p-2.5 rounded-xl text-sm font-bold bg-white"
                    >
                      <option value="Ingreso">Ingreso (+)</option>
                      <option value="Egreso">Egreso (-)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Monto (C$) *</label>
                    <input
                      required
                      type="text"
                      inputMode="decimal"
                      lang="en-US"
                      autoComplete="off"
                      value={editMovForm.monto}
                      onChange={e => setEditMovForm(p => ({ ...p, monto: sanitizeDecimalInput(e.target.value) }))}
                      className="w-full border border-gray-200 p-2.5 rounded-xl text-sm font-black font-mono"
                    />
                  </div>
                </div>
                <CategoryQuickSelector
                  tipo={editMovForm.tipo}
                  value={editMovForm.categoria}
                  onChange={(val) => setEditMovForm(p => ({ ...p, categoria: val }))}
                  categoriesState={categoriesState}
                  canManage={isAdminOrSuper}
                  label="Categoría"
                />
                <div>
                  <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Concepto / Descripción *</label>
                  <input
                    required
                    type="text"
                    value={editMovForm.concepto}
                    onChange={e => setEditMovForm(p => ({ ...p, concepto: e.target.value }))}
                    className="w-full border border-gray-200 p-2.5 rounded-xl text-sm"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Sucursal</label>
                    <select
                      value={editMovForm.sucursal}
                      onChange={e => setEditMovForm(p => ({ ...p, sucursal: e.target.value }))}
                      className="w-full border border-gray-200 p-2.5 rounded-xl text-xs font-bold bg-white"
                    >
                      {sucursalesList.map(s => (
                        <option key={s.id} value={s.id}>{formatSucursalLabel(s.id, sucursalesList)}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Método</label>
                    <select
                      value={editMovForm.metodo_pago}
                      onChange={e => setEditMovForm(p => ({ ...p, metodo_pago: e.target.value }))}
                      className="w-full border border-gray-200 p-2.5 rounded-xl text-xs font-bold bg-white"
                    >
                      <option value="Efectivo">Efectivo</option>
                      <option value="Transferencia">Transferencia</option>
                      <option value="Tarjeta">Tarjeta</option>
                      <option value="Cheque">Cheque</option>
                    </select>
                  </div>
                </div>
                {editMovForm.metodo_pago === 'Efectivo' && (
                  <div className="p-3 bg-emerald-50/70 rounded-xl border border-emerald-200 space-y-2">
                    <label className="block text-[10px] font-black text-emerald-900 uppercase">
                      {editMovForm.tipo === 'Ingreso'
                        ? 'Sumar a Turno Caja POS (sin duplicar asiento)'
                        : 'Descontar de Turno Caja POS (sin duplicar asiento)'}
                    </label>
                    <select
                      value={editMovForm.origen_efectivo}
                      onChange={e => setEditMovForm(p => ({ ...p, origen_efectivo: e.target.value, id_turno: e.target.value === 'caja_pos' ? p.id_turno : '' }))}
                      className="w-full border border-emerald-300 p-2 rounded-lg text-xs font-bold bg-white"
                    >
                      <option value="caja_gerencia">💵 Caja General / Gerencia (No afecta gaveta POS)</option>
                      <option value="caja_pos">
                        {editMovForm.tipo === 'Ingreso'
                          ? '🧾 Turno Caja POS (Suma al cierre y recalcula)'
                          : '🧾 Turno Caja POS (Descuenta del cierre y recalcula)'}
                      </option>
                    </select>
                    {editMovForm.origen_efectivo === 'caja_pos' && (
                      <select
                        required
                        value={editMovForm.id_turno}
                        onChange={e => setEditMovForm(p => ({ ...p, id_turno: e.target.value }))}
                        className="w-full border border-emerald-300 p-2 rounded-lg text-xs font-bold bg-white"
                      >
                        <option value="">— Seleccione turno POS —</option>
                        {getSelectableTurnos(turnosCaja, { includeClosedDays: 14, includeId: editMovForm.id_turno })
                          .map(t => (
                            <option key={t.id} value={t.id}>
                              {t.codigo_caja || t.id_caja} ({t.numero_turno || t.id}) — {t.cajero_nombre || 'Cajero'} [{t.sucursal || 'SUC-01'}] {t.estado !== 'Abierta' ? '(Cerrada — Recalcula cierre)' : '(Abierta)'}
                            </option>
                          ))}
                      </select>
                    )}
                  </div>
                )}
                {(editMovForm.metodo_pago === 'Transferencia' || editMovForm.metodo_pago === 'Tarjeta' || editMovForm.metodo_pago === 'Cheque') && cuentasBancarias.length > 0 && (
                  <div className="p-3 bg-blue-50/70 rounded-xl border border-blue-200 space-y-1.5">
                    <label className="block text-[10px] font-black text-blue-900 uppercase">
                      Cuenta Bancaria Afectada *
                    </label>
                    <select
                      required
                      value={editMovForm.id_cuenta_bancaria}
                      onChange={e => setEditMovForm(p => ({ ...p, id_cuenta_bancaria: e.target.value }))}
                      className="w-full border border-blue-300 p-2 rounded-lg text-xs font-bold bg-white"
                    >
                      <option value="">— Seleccionar cuenta bancaria —</option>
                      {cuentasBancarias.map(c => (
                        <option key={c.id} value={c.id}>{c.alias} ({c.banco} - {c.moneda})</option>
                      ))}
                    </select>
                  </div>
                )}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Beneficiario</label>
                    <input
                      type="text"
                      value={editMovForm.beneficiario}
                      onChange={e => setEditMovForm(p => ({ ...p, beneficiario: e.target.value }))}
                      className="w-full border border-gray-200 p-2.5 rounded-xl text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Comprobante</label>
                    <input
                      type="text"
                      value={editMovForm.numero_comprobante}
                      onChange={e => setEditMovForm(p => ({ ...p, numero_comprobante: e.target.value }))}
                      className="w-full border border-gray-200 p-2.5 rounded-xl text-sm font-mono"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Fecha y Hora</label>
                    <input
                      type="datetime-local"
                      value={editMovForm.fechaLocal}
                      onChange={e => setEditMovForm(p => ({ ...p, fechaLocal: e.target.value }))}
                      className="w-full border border-gray-200 p-2.5 rounded-xl text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Motivo de Corrección</label>
                    <input
                      type="text"
                      placeholder="Ej: Categoría incorrecta"
                      value={editMovForm.motivo_edicion}
                      onChange={e => setEditMovForm(p => ({ ...p, motivo_edicion: e.target.value }))}
                      className="w-full border border-gray-200 p-2.5 rounded-xl text-sm"
                    />
                  </div>
                </div>
              </div>
              <div className="p-3 sm:p-4 bg-gray-50 border-t border-gray-100 rounded-b-2xl sm:rounded-b-3xl flex justify-end gap-3 shrink-0">
                <button type="button" onClick={() => setEditMovModal(null)} className="px-4 py-2 rounded-xl text-gray-600 font-bold text-sm hover:bg-gray-100">Cancelar</button>
                <button type="submit" disabled={saving} className="bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white px-5 py-2 rounded-xl font-bold text-sm shadow-sm cursor-pointer">{saving ? 'Guardando...' : 'Guardar Corrección'}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================= MODAL CORREGIR FACTURA POS (SUPERADMIN) ================= */}
      {editVentaModal && isSuperAdmin && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-2 sm:p-4 backdrop-blur-sm animate-in fade-in">
          <div className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-lg shadow-2xl overflow-visible flex flex-col max-h-[92vh]">
            <div className="p-4 sm:p-5 border-b border-gray-100 bg-indigo-50/70 rounded-t-2xl sm:rounded-t-3xl flex justify-between items-center shrink-0">
              <div className="flex items-center gap-2">
                <Edit2 className="text-indigo-600" size={18} />
                <h3 className="text-base font-black text-gray-800">
                  Corregir Factura POS ({editVentaModal.comprobante})
                </h3>
              </div>
              <button type="button" onClick={() => setEditVentaModal(null)} className="text-gray-400 hover:text-gray-700 font-bold text-xl">&times;</button>
            </div>
            <form onSubmit={handleSaveEditVenta} className="flex flex-col flex-1 min-h-0 overflow-visible">
              <div className="p-4 sm:p-5 space-y-3.5 overflow-visible flex-1">
                <div className="bg-amber-50 border border-amber-200 text-amber-900 text-xs rounded-xl p-3">
                  Corrige la sucursal, fecha, método de pago o asigna el empleado deudor sin tener que eliminar y refacturar toda la venta.
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Método de Pago</label>
                    <select
                      value={editVentaForm.metodo_pago}
                      onChange={e => setEditVentaForm(p => ({ ...p, metodo_pago: e.target.value }))}
                      className="w-full border border-gray-200 p-2.5 rounded-xl text-sm font-bold bg-white"
                    >
                      <option value="Efectivo">Efectivo</option>
                      <option value="Transferencia">Transferencia</option>
                      <option value="Tarjeta">Tarjeta</option>
                      <option value="Crédito">Crédito (CxC)</option>
                      <option value="Crédito Empleado">Crédito Empleado (RRHH)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Sucursal</label>
                    <select
                      value={editVentaForm.sucursal}
                      onChange={e => setEditVentaForm(p => ({ ...p, sucursal: e.target.value }))}
                      className="w-full border border-gray-200 p-2.5 rounded-xl text-xs font-bold bg-white"
                    >
                      {sucursalesList.map(s => (
                        <option key={s.id} value={s.id}>{formatSucursalLabel(s.id, sucursalesList)}</option>
                      ))}
                    </select>
                  </div>
                </div>
                {(editVentaForm.metodo_pago === 'Transferencia' || editVentaForm.metodo_pago === 'Tarjeta') && cuentasBancarias.length > 0 && (
                  <div className="p-3 bg-blue-50/70 rounded-xl border border-blue-200 space-y-1.5">
                    <label className="block text-[10px] font-black text-blue-900 uppercase">
                      Cuenta Bancaria Destino ({editVentaForm.metodo_pago})
                    </label>
                    <select
                      value={editVentaForm.id_cuenta_bancaria}
                      onChange={e => setEditVentaForm(p => ({ ...p, id_cuenta_bancaria: e.target.value }))}
                      className="w-full border border-blue-300 p-2 rounded-lg text-xs font-bold bg-white"
                    >
                      {cuentasBancarias.map(c => (
                        <option key={c.id} value={c.id}>{c.alias} ({c.banco} - {c.moneda})</option>
                      ))}
                    </select>
                    <p className="text-[10px] text-blue-800">
                      Se acreditará en esta cuenta y se recalculará el cierre de caja del turno (no sumará como efectivo).
                    </p>
                  </div>
                )}
                {editVentaForm.metodo_pago === 'Crédito Empleado' && (
                  <div>
                    <label className="block text-xs font-bold text-purple-700 uppercase mb-1">Empleado Deudor (RRHH) *</label>
                    <select
                      required
                      value={editVentaForm.empleado_deudor}
                      onChange={e => setEditVentaForm(p => ({ ...p, empleado_deudor: e.target.value }))}
                      className="w-full border border-purple-300 bg-purple-50/40 p-2.5 rounded-xl text-sm font-bold"
                    >
                      <option value="">-- Seleccionar empleado --</option>
                      {usuariosList.map(u => (
                        <option key={u.id} value={u.id}>{u.nombre_completo}</option>
                      ))}
                    </select>
                  </div>
                )}
                <div>
                  <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Cliente de la Factura</label>
                  <TokenizedSearchSelect
                    options={ventaClienteOptions}
                    value={editVentaForm.id_cliente}
                    onChange={(opt) => {
                      const nextId = opt ? (opt.id || opt.value) : 'MOSTRADOR';
                      const nextLabel = opt ? opt.label : 'CLIENTE DE MOSTRADOR';
                      let linkedEmpId = '';
                      if (String(nextId).startsWith('EMP_')) {
                        linkedEmpId = String(nextId).slice(4);
                      } else {
                        const cliObj = clientesList.find(c => c.id === nextId);
                        const empObj = cliObj ? findMatchingEmployeeForClient(cliObj, usuariosList.filter(u => u.estado === 'Activo')) : null;
                        if (empObj) linkedEmpId = empObj.id;
                      }
                      setEditVentaForm(p => ({
                        ...p,
                        id_cliente: nextId,
                        nombre_cliente: nextLabel,
                        ...(linkedEmpId ? { empleado_deudor: linkedEmpId } : {})
                      }));
                    }}
                    defaultOption={{ id: editVentaForm.id_cliente, label: editVentaForm.nombre_cliente }}
                    placeholder="Buscar cliente o empleado por nombre, cédula o teléfono..."
                    showDetailsBelow={true}
                  />
                  <p className="text-[10px] text-gray-400 mt-1">Cambia el cliente de esta factura y de sus registros vinculados (CxC, Orden de Trabajo, Entrega).</p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Fecha y Hora</label>
                    <input
                      type="datetime-local"
                      value={editVentaForm.fechaLocal}
                      onChange={e => setEditVentaForm(p => ({ ...p, fechaLocal: e.target.value }))}
                      className="w-full border border-gray-200 p-2.5 rounded-xl text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Motivo de Corrección</label>
                    <input
                      type="text"
                      placeholder="Ej: Sucursal o método equivocado"
                      value={editVentaForm.motivo_edicion}
                      onChange={e => setEditVentaForm(p => ({ ...p, motivo_edicion: e.target.value }))}
                      className="w-full border border-gray-200 p-2.5 rounded-xl text-sm"
                    />
                  </div>
                </div>
              </div>
              <div className="p-3 sm:p-4 bg-gray-50 border-t border-gray-100 rounded-b-2xl sm:rounded-b-3xl flex justify-end gap-3 shrink-0">
                <button type="button" onClick={() => setEditVentaModal(null)} className="px-4 py-2 rounded-xl text-gray-600 font-bold text-sm hover:bg-gray-100">Cancelar</button>
                <button type="submit" disabled={saving} className="bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white px-5 py-2 rounded-xl font-bold text-sm shadow-sm cursor-pointer">{saving ? 'Guardando...' : 'Guardar Corrección'}</button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
}
