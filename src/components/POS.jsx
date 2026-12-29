import React, { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { ShoppingCart, Trash2, Search, Save, Loader, Printer, Plus, X, UserPlus, Minus, Percent, FileDown, ShieldAlert, Sparkles, RefreshCw, Gift, Lock, Camera, Maximize2, Package, ScanBarcode, LockOpen, ArrowUpRight, Calculator, CheckCircle2, AlertTriangle, Coins, DollarSign, User, Wrench, Phone, CreditCard, MapPin, Building, Layers, Store, Clock, Edit3, RotateCcw, HandCoins, ChevronDown, SlidersHorizontal, Banknote, Eye } from 'lucide-react';
import { ref, onValue, push, set, update, remove, runTransaction, get } from 'firebase/database';
import { rtdb } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { useConfirm } from '../context/ConfirmContext';
import toast from 'react-hot-toast';
import { useReactToPrint } from 'react-to-print';
import Select from 'react-select';
import TicketPrinter from './TicketPrinter';
import BarcodeScannerModal from './BarcodeScannerModal';
import ImagePreviewModal from './ImagePreviewModal';
import PaymentCashModal from './PaymentCashModal';
import CashOpenModal from './CashOpenModal';
import CashCloseModal from './CashCloseModal';
import CashMovementModal from './CashMovementModal';
import MoneyCounterModal from './MoneyCounterModal';
import POSOperationsModal from './POSOperationsModal';
import POSClientDetailsModal from './POSClientDetailsModal';
import TokenizedSearchSelect from './TokenizedSearchSelect';
import ProductConfigModal from './ProductConfigModal';
import { canSellNegative, canApplyDiscount, getMaxAllowedDiscount } from '../pages/Inventario';
import { DEFAULT_SUCURSALES } from './catalogos/BranchManager';
import { DEFAULT_CONSECUTIVOS } from './catalogos/ConsecutivosManager';
import { subscribeProductImages, resolveProductImage } from '../utils/storageService';
import { consumeNextConsecutiveAtomic } from '../utils/consecutivosService';
import { notifyMovementByEmail } from '../utils/emailNotificationService';
import { stripControlChars, sanitizeBarcode, findItemByBarcode, matchesProductSearch } from '../utils/barcodeService';
import { findMatchingEmployeeForClient, resolveEmployeeForClientSelection } from '../utils/clientEmployeeMatch';
import { formatTimeNI, formatDateNI } from '../utils/dateUtils';
import { normalizePaymentMethod } from '../utils/cashTurnoService';
import { logSystemAudit } from '../utils/integrityService';
import { round2, sanitizeDecimalInput, parseDecimalInput, formatDecimalUS } from '../utils/numberUtils';
import { can, canAny } from '../utils/routePermissions';
import {
  resolveProductDiscountRule,
  calculateMaxDiscountAmount,
  clampDiscountValue,
  distributeInvoiceDiscount,
  getGlobalDiscountRule
} from '../utils/discountPolicy';

// Catálogo maestro de sucursales con nombres amigables (sincronizado reactivamente con RTDB)
export let SUCURSALES = DEFAULT_SUCURSALES;

export const getBranchName = (sucId, list = null) => {
  const branches = list || SUCURSALES || DEFAULT_SUCURSALES;
  const found = branches.find(s => s.id === sucId);
  return found ? (found.nombre || found.name) : `Sucursal ${sucId}`;
};

export const getBranchShort = (sucId, list = null) => {
  const branches = list || SUCURSALES || DEFAULT_SUCURSALES;
  const found = branches.find(s => s.id === sucId);
  return found ? (found.codigo_visible || found.short || found.nombre || sucId) : sucId;
};

export default function POS() {
  const { user, sucursalActiva } = useAuth();
  const { confirm } = useConfirm();
  const [savingTc, setSavingTc] = useState(false);
  const [deletingCotId, setDeletingCotId] = useState(null);
  const [currentUserRealtime, setCurrentUserRealtime] = useState(null);
  const [politicasInventario, setPoliticasInventario] = useState({});
  const [cuentasBancarias, setCuentasBancarias] = useState([]);
  const [sucursalesList, setSucursalesList] = useState(DEFAULT_SUCURSALES);
  const [consecutivosConfig, setConsecutivosConfig] = useState(DEFAULT_CONSECUTIVOS);

  useEffect(() => {
    const sucRef = ref(rtdb, 'configuracion/sucursales');
    const unsub = onValue(sucRef, (snap) => {
      if (snap.exists()) {
        const val = snap.val();
        const list = Object.keys(val).map(k => ({ id: k, ...val[k] })).filter(s => s.estado !== 'Inactiva');
        if (list.length > 0) {
          setSucursalesList(list);
          SUCURSALES = list;
        }
      }
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    const consRef = ref(rtdb, 'configuracion/consecutivos');
    const unsub = onValue(consRef, (snap) => {
      if (snap.exists()) {
        setConsecutivosConfig({ ...DEFAULT_CONSECUTIVOS, ...snap.val() });
      }
    });
    return () => unsub();
  }, []);

  const [sucursal, setSucursal] = useState(() => {
    return sucursalActiva || user?.id_sucursal || 'SUC-01';
  });

  // La sede de trabajo elegida al ingresar (o al cambiar de sede) manda sobre cualquier otra selección
  useEffect(() => {
    if (sucursalActiva) setSucursal(sucursalActiva);
  }, [sucursalActiva]);
  
  // ================= TAB SYSTEM =================
  const getDefaultTab = (num = 1) => ({
    id: Date.now().toString() + Math.random().toString(36).substring(2, 5),
    name: `Factura ${num}`,
    cart: [],
    selectedCliente: { value: 'MOSTRADOR', label: 'CLIENTE DE MOSTRADOR' },
    metodoPago: 'Efectivo',
    cuentaBancariaId: '',
    referenciaBancaria: '',
    selectedMecanico: null,
    mercanciaQuedaPendiente: false,
    custodiaModalidad: 'todo',
    custodiaCantidades: {}
  });

  const [tabs, setTabsState] = useState(() => {
    const saved = localStorage.getItem('pos_tabs');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed.map((t, i) => ({
            ...t,
            name: t.name?.startsWith('Borrador') ? t.name.replace('Borrador', 'Factura') : (t.name || `Factura ${i + 1}`)
          }));
        }
      } catch (e) {}
    }
    return [getDefaultTab(1)];
  });

  const [activeTabId, setActiveTabId] = useState(() => tabs[0]?.id || Date.now().toString());
  const [editingTabId, setEditingTabId] = useState(null);
  const [isTabsDropdownOpen, setIsTabsDropdownOpen] = useState(false);
  const [tabsDropdownSearch, setTabsDropdownSearch] = useState('');
  const [isPosMenuOpen, setIsPosMenuOpen] = useState(false);
  const [showTurnoInfo, setShowTurnoInfo] = useState(false);
  const [topbarSlot, setTopbarSlot] = useState(null);
  const [isClientDetailsOpen, setIsClientDetailsOpen] = useState(false);

  useEffect(() => {
    setTopbarSlot(document.getElementById('topbar-page-actions'));
  }, []);
  const [selectedCartItemKey, setSelectedCartItemKey] = useState(null);
  const [autoOpenClientDetails, setAutoOpenClientDetails] = useState(() => {
    try { return localStorage.getItem('pos_auto_open_client_details') === '1'; } catch { return false; }
  });

  const setTabs = (newTabs) => {
    setTabsState(newTabs);
    localStorage.setItem('pos_tabs', JSON.stringify(newTabs));
  };

  const activeTab = tabs.find(t => t.id === activeTabId) || tabs[0] || getDefaultTab(1);
  
  const updateActiveTab = (updates) => {
    const updatedTabs = tabs.map(t => t.id === activeTabId ? { ...t, ...updates } : t);
    setTabs(updatedTabs);
  };

  // State proxies
  const cart = activeTab.cart || [];
  const setCart = (newCartVal) => updateActiveTab({ cart: typeof newCartVal === 'function' ? newCartVal(cart) : newCartVal });

  const selectedCliente = activeTab.selectedCliente || { value: 'MOSTRADOR', label: 'CLIENTE DE MOSTRADOR' };
  const metodoPago = activeTab.metodoPago || 'Efectivo';
  const setMetodoPago = (val) => updateActiveTab({ metodoPago: val });
  const cuentaBancariaId = activeTab.cuentaBancariaId || '';
  const setCuentaBancariaId = (val) => updateActiveTab({ cuentaBancariaId: val });
  const referenciaBancaria = activeTab.referenciaBancaria || '';
  const setReferenciaBancaria = (val) => updateActiveTab({ referenciaBancaria: val });

  const selectedMecanico = activeTab.selectedMecanico;
  const setSelectedMecanico = (val) => updateActiveTab({ selectedMecanico: val });

  const mercanciaQuedaPendiente = activeTab.mercanciaQuedaPendiente || false;
  const setMercanciaQuedaPendiente = (val) => updateActiveTab({ mercanciaQuedaPendiente: val });
  const custodiaModalidad = activeTab.custodiaModalidad || 'todo';
  const setCustodiaModalidad = (val) => updateActiveTab({ custodiaModalidad: val });
  const custodiaCantidades = activeTab.custodiaCantidades || {};
  const setCustodiaCantidades = (val) => updateActiveTab({ custodiaCantidades: val });

  const addNewTab = () => {
    const usedNums = new Set(
      tabs.map((t) => Number((t.name || '').match(/^Factura\s+(\d+)$/i)?.[1] || 0))
    );
    let nextNum = 1;
    while (usedNums.has(nextNum)) nextNum += 1;
    const newTab = getDefaultTab(nextNum);
    const nextTabs = [...tabs, newTab];
    setTabs(nextTabs);
    setActiveTabId(newTab.id);
    setIsTabsDropdownOpen(false);
  };

  const closeTab = (idToClose, e) => {
    if (e && e.stopPropagation) e.stopPropagation();
    if (tabs.length === 1) {
      const freshTab = getDefaultTab(1);
      setTabs([freshTab]);
      setActiveTabId(freshTab.id);
    } else {
      const newTabs = tabs.filter(t => t.id !== idToClose);
      setTabs(newTabs);
      if (activeTabId === idToClose) {
        setActiveTabId(newTabs[0].id);
      }
    }
  };
  // ================= END TAB SYSTEM =================

  const [searchCode, setSearchCode] = useState('');
  const searchInputRef = React.useRef(null);
  const [rawProducts, setRawProducts] = useState([]);
  const [productImagesMap, setProductImagesMap] = useState({});
  const [servicios, setServicios] = useState([]);
  const [allInventory, setAllInventory] = useState({});
  const [inventory, setInventory] = useState({});
  const [loading, setLoading] = useState(true);
  const [clientes, setClientes] = useState([]);
  const [cxcList, setCxcList] = useState([]);
  const [cotizaciones, setCotizaciones] = useState([]);
  const [isCotizacionesModalOpen, setIsCotizacionesModalOpen] = useState(false);
  const [savingCotizacion, setSavingCotizacion] = useState(false);

  useEffect(() => {
    const unsubCot = onValue(ref(rtdb, 'cotizaciones'), (snap) => {
      if (snap.exists()) {
        const list = Object.entries(snap.val()).map(([id, v]) => ({ id, ...v }));
        list.sort((a, b) => new Date(b.fecha || 0) - new Date(a.fecha || 0));
        setCotizaciones(list);
      } else {
        setCotizaciones([]);
      }
    });
    return () => unsubCot();
  }, []);

  const handleSaveCotizacion = async () => {
    if (!canCotizacionesPos) {
      return toast.error('No tienes permiso para guardar cotizaciones.');
    }
    if (savingCotizacion) return;
    if (!cart || cart.length === 0) {
      return toast.error('Agrega al menos un artículo para guardar la cotización.');
    }
    setSavingCotizacion(true);
    try {
      const counterRes = await runTransaction(ref(rtdb, 'counters/cotizaciones'), (c) => (Number(c) || 0) + 1);
      const nextNum = Number(counterRes.snapshot.val() || 1);
      const folio = `COT-${String(nextNum).padStart(4, '0')}`;
      const cotRef = push(ref(rtdb, 'cotizaciones'));
      const fechaIso = new Date().toISOString();
      const venceIso = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
      await set(cotRef, {
        id: cotRef.key,
        folio,
        fecha: fechaIso,
        fecha_vencimiento: venceIso,
        sucursal,
        id_cliente: selectedCliente?.value || 'MOSTRADOR',
        nombre_cliente: selectedCliente?.label || 'CLIENTE DE MOSTRADOR',
        items: cart.map((it) => ({ ...it })),
        total: round2(Number(total || 0)),
        usuario: user?.nombre_completo || user?.usuario || 'Caja POS',
        estado: 'Vigente'
      });
      await logSystemAudit({
        modulo: 'Caja POS',
        accion: 'CREAR_COTIZACION',
        entidadId: cotRef.key,
        referencia: folio,
        sucursal,
        usuario: user?.nombre_completo || user?.usuario || 'Caja POS',
        monto: round2(Number(total || 0)),
        resumen: `Cotización ${folio} guardada para ${selectedCliente?.label || 'Mostrador'} (${cart.length} línea(s)).`
      }).catch(() => {});
      toast.success(`Cotización ${folio} guardada (no afecta inventario ni caja)`);
    } catch (err) {
      toast.error('Error al guardar cotización: ' + err.message);
    } finally {
      setSavingCotizacion(false);
    }
  };

  const handleLoadCotizacion = async (cot) => {
    if (!cot || !Array.isArray(cot.items)) return;
    if (cart.length > 0) {
      const ok = await confirm({
        title: `¿Reemplazar carrito actual?`,
        message: `El carrito actual tiene ${cart.length} línea(s). ¿Deseas reemplazarlo con la cotización ${cot.folio || ''}?`,
        confirmText: 'Sí, reemplazar',
        cancelText: 'Cancelar',
        isDanger: false
      });
      if (!ok) return;
    }
    const validItems = cot.items
      .filter((it) => {
        if (it.type === 'servicio') return true;
        const liveProd = rawProducts.find((p) => p.id === it.id);
        return !liveProd || liveProd.estado !== 'Inactivo';
      })
      .map((it) => ({ ...it }));
    if (validItems.length < cot.items.length) {
      toast('Aviso: algunos productos inactivos fueron omitidos al cargar la cotización.', { icon: '⚠️' });
    }
    updateActiveTab({
      cart: validItems,
      selectedCliente: {
        value: cot.id_cliente || 'MOSTRADOR',
        label: cot.nombre_cliente || 'CLIENTE DE MOSTRADOR'
      },
      name: cot.nombre_cliente && cot.nombre_cliente !== 'CLIENTE DE MOSTRADOR' ? cot.nombre_cliente : cot.folio
    });
    setIsCotizacionesModalOpen(false);
    toast.success(`Cotización ${cot.folio || ''} cargada al carrito`);
  };

  const handleDeleteCotizacion = async (cot) => {
    if (deletingCotId) return;
    const ok = await confirm({
      title: `¿Eliminar cotización ${cot.folio || ''}?`,
      message: `Se eliminará definitivamente la cotización ${cot.folio || ''} (${cot.nombre_cliente || 'Mostrador'}).`,
      confirmText: 'Sí, eliminar',
      cancelText: 'Cancelar',
      isDanger: true
    });
    if (!ok) return;
    setDeletingCotId(cot.id);
    try {
      await remove(ref(rtdb, `cotizaciones/${cot.id}`));
      await logSystemAudit({
        modulo: 'Caja POS',
        accion: 'ELIMINAR_COTIZACION',
        entidadId: cot.id,
        referencia: cot.folio || cot.id,
        sucursal: cot.sucursal || sucursal,
        usuario: user?.nombre_completo || user?.usuario || 'Caja POS',
        monto: round2(Number(cot.total || 0)),
        resumen: `Cotización ${cot.folio || cot.id} eliminada.`
      }).catch(() => {});
      toast.success(`Cotización ${cot.folio || ''} eliminada`);
    } catch (err) {
      toast.error('Error al eliminar cotización: ' + err.message);
    } finally {
      setDeletingCotId(null);
    }
  };
  const [mecanicos, setMecanicos] = useState([]);
  const [empleados, setEmpleados] = useState([]);

  const products = React.useMemo(() => {
    return rawProducts.map(p => ({
      ...p,
      image: resolveProductImage(p, productImagesMap)
    }));
  }, [rawProducts, productImagesMap]);

  // Consultar existencia de un producto en cualquier sucursal
  const getStock = (productId, sucId = sucursal) => {
    return allInventory[sucId]?.[productId]?.stock_actual || 0;
  };

  // Existencia total acumulada en todas las sucursales
  const getTotalStock = (productId) => {
    return SUCURSALES.reduce((sum, s) => sum + getStock(productId, s.id), 0);
  };

  // Clave única para item en carrito combinando producto y sucursal
  const getItemKey = (item) => item?.cartItemId || `${item?.id}__${item?.sucursal || sucursal}`;

  // Modal para creación rápida de clientes por cajero
  const [isNewClientModalOpen, setIsNewClientModalOpen] = useState(false);
  const [newClientForm, setNewClientForm] = useState({
    nombre: '',
    telefono1: '',
    cedula: '',
    direccion: ''
  });

  // Modal para escáner de código de barras por cámara y vista previa de imagen
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [previewProduct, setPreviewProduct] = useState(null);
  const [productConfigModal, setProductConfigModal] = useState(null);

  // Estados de Control de Caja (Apertura, Salidas a Gerencia, Cierre y Contador)
  const [activeTurno, setActiveTurno] = useState(null);
  const [turnosList, setTurnosList] = useState([]);
  const [cajasList, setCajasList] = useState([]);
  const [salesList, setSalesList] = useState([]);
  const [isCashOpenModalOpen, setIsCashOpenModalOpen] = useState(false);
  const [isCashCloseModalOpen, setIsCashCloseModalOpen] = useState(false);
  const [isCashMovementModalOpen, setIsCashMovementModalOpen] = useState(false);
  const [isMoneyCounterOpen, setIsMoneyCounterOpen] = useState(false);
  const [posOpsModal, setPosOpsModal] = useState({ open: false, tab: 'facturas' });
  const [isPaymentCashModalOpen, setIsPaymentCashModalOpen] = useState(false);
  const [tipoCambio, setTipoCambio] = useState(36.6240);
  const [monedaFactura, setMonedaFactura] = useState('NIO'); // 'NIO' | 'USD'
  const [generalDiscMode, setGeneralDiscMode] = useState('C$');
  const [generalDiscVal, setGeneralDiscVal] = useState('');
  const [isEditingExchangeRate, setIsEditingExchangeRate] = useState(false);
  const [tempTcInput, setTempTcInput] = useState('36.6240');

  // Sincronizar reactivamente Tasa de Cambio Oficial (USD/NIO) desde RTDB
  useEffect(() => {
    const tcRef = ref(rtdb, 'configuracion/tasa_cambio');
    const unsub = onValue(tcRef, (snap) => {
      if (snap.exists()) {
        const val = snap.val();
        const num = parseFloat(val?.valor || val);
        if (num > 0) {
          setTipoCambio(num);
          setTempTcInput(num.toString());
        }
      }
    });
    return () => unsub();
  }, []);

  // 1. Identificación del usuario y privilegios
  const currentUserId = currentUserRealtime?.id || user?.id;
  const userAssignedCajaId = currentUserRealtime?.id_caja_asignada;
  const isSuperAdmin = currentUserRealtime?.rol === 'SuperAdmin';

  // 2. Determinar la caja asignada directa a este usuario (por id_caja_asignada o por usuario_asignado_id)
  const userAssignedCaja = cajasList.find(c => 
    (userAssignedCajaId && c.id === userAssignedCajaId) || 
    (c.usuario_asignado_id && c.usuario_asignado_id === currentUserId)
  );

  // Quien tenga asignada una caja tiene autorización para facturar desde cualquier sucursal
  const tieneCajaAsignada = Boolean(
    userAssignedCaja || 
    userAssignedCajaId || 
    user?.id_caja_asignada
  );

  const effectivePosUser = currentUserRealtime || user;
  const canEditExchangeRate = canAny(effectivePosUser, ['pos.cambiar_tasa', 'config.moneda']);
  const canFacturarPos = can(effectivePosUser, 'pos.facturar');
  const canCotizacionesPos = can(effectivePosUser, 'pos.cotizaciones');
  const canAbrirCerrarCaja = can(effectivePosUser, 'pos.abrir_cerrar_caja');
  const canMovimientosCaja = can(effectivePosUser, 'pos.movimientos_caja');
  const canManualDiscountPerm = can(effectivePosUser, 'pos.descuento_manual') || can(effectivePosUser, 'pos.descuento_libre');

  const puedeFacturarMultisucursal = Boolean(
    can(currentUserRealtime, 'pos.multisucursal') ||
    can(user, 'pos.multisucursal') ||
    currentUserRealtime?.permite_multisucursal ||
    user?.permite_multisucursal ||
    tieneCajaAsignada
  );

  // 3. Cajas que este usuario tiene derecho a operar en la sucursal actual:
  // - Si el usuario (cajero o SuperAdmin) tiene una caja asignada a su nombre, SOLO opera su caja asignada.
  // - Si el usuario es SuperAdmin y NO tiene caja asignada a su nombre, SOLO puede operar cajas LIBRES
  //   (sin asignar a ningún otro empleado: usuario_asignado_id vacío o 'Sin Asignar').
  // - NUNCA jamás se permite operar o abrir una caja asignada a otro empleado, protegiendo la integridad del personal.
  const myOperableCajas = cajasList.filter(c => {
    if (c.estado === 'Inactiva') return false;

    // Caja asignada directamente a este usuario: puede facturar con ella desde cualquier sucursal
    if (userAssignedCaja && c.id === userAssignedCaja.id) return true;
    if (c.usuario_asignado_id && c.usuario_asignado_id === currentUserId) return true;

    if (c.sucursal && c.sucursal !== sucursal) return false;

    // Si es SuperAdmin y NO tiene caja asignada a su nombre: solo cajas LIBRES (sin asignar a otro colaborador)
    if (isSuperAdmin && !userAssignedCaja) {
      const assignedToOther = Boolean(
        c.usuario_asignado_id && 
        c.usuario_asignado_id !== '' && 
        c.usuario_asignado_id !== 'Sin Asignar' && 
        c.usuario_asignado_id !== currentUserId
      );
      return !assignedToOther;
    }

    return false;
  });

  // Solo puede operar POS si tiene una caja asignada a él o al menos una caja libre disponible
  const canOperatePOS = myOperableCajas.length > 0;

  // 4. Computación reactiva del turno abierto para este usuario, su caja operable Y la sucursal activa:
  // Cada combinación (caja + sucursal) mantiene su propio turno y arqueo independiente.
  useEffect(() => {
    if (!turnosList || turnosList.length === 0 || myOperableCajas.length === 0) {
      setActiveTurno(null);
      return;
    }
    const targetSuc = sucursal || 'SUC-01';
    const operableCajaIds = myOperableCajas.map(c => c.id);
    const abierto = turnosList.find(t => {
      if (t.estado !== 'Abierta') return false;
      const tCajaId = t.id_caja || t.caja_id;
      if (!operableCajaIds.includes(tCajaId)) return false;
      if ((t.sucursal || 'SUC-01') !== targetSuc) return false;

      // Si el usuario tiene caja asignada directa, el turno debe pertenecer a su caja
      if (userAssignedCaja) {
        return tCajaId === userAssignedCaja.id;
      }

      // Si es SuperAdmin en caja libre, el turno debe haber sido abierto por él mismo
      return t.cajero_id === currentUserId;
    });

    setActiveTurno(abierto || null);
  }, [turnosList, myOperableCajas, userAssignedCaja, currentUserId, sucursal]);

  // Turnos que el usuario tiene abiertos en OTRAS sucursales (aviso informativo en vista de Caja Cerrada)
  const otherBranchOpenTurnos = useMemo(() => {
    if (!turnosList || turnosList.length === 0 || myOperableCajas.length === 0) return [];
    const targetSuc = sucursal || 'SUC-01';
    const operableCajaIds = myOperableCajas.map(c => c.id);
    return turnosList.filter(t => {
      if (!t || t.estado !== 'Abierta') return false;
      const tCajaId = t.id_caja || t.caja_id;
      if (!operableCajaIds.includes(tCajaId)) return false;
      if ((t.sucursal || 'SUC-01') === targetSuc) return false;
      if (userAssignedCaja) return tCajaId === userAssignedCaja.id;
      return t.cajero_id === currentUserId;
    });
  }, [turnosList, myOperableCajas, userAssignedCaja, currentUserId, sucursal]);

  useEffect(() => {
    const prodRef = ref(rtdb, 'productos');
    const servRef = ref(rtdb, 'servicios');
    const invRef = ref(rtdb, 'inventario');
    const turnosRef = ref(rtdb, 'turnos_caja');
    const ventasRef = ref(rtdb, 'ventas');
    const cajasRef = ref(rtdb, 'configuracion/cajas');

    const unsubCajas = onValue(cajasRef, (snapshot) => {
      if (snapshot.exists()) {
        const val = snapshot.val();
        setCajasList(Object.keys(val).map(k => ({ id: k, ...val[k] })));
      } else {
        setCajasList([]);
      }
    });

    const unsubTurnos = onValue(turnosRef, (snapshot) => {
      if (snapshot.exists()) {
        const data = snapshot.val();
        const list = Object.keys(data).map(key => ({
          id: key,
          ...data[key]
        }));
        setTurnosList(list);
      } else {
        setTurnosList([]);
      }
    });

    const unsubVentas = onValue(ventasRef, (snapshot) => {
      if (snapshot.exists()) {
        const data = snapshot.val();
        const list = Object.keys(data).map(key => ({
          id: key,
          ...data[key]
        })).filter(v => v && v.estado !== 'Anulada');
        setSalesList(list);
      } else {
        setSalesList([]);
      }
    });

    const unsubProd = onValue(prodRef, (snapshot) => {
      const data = snapshot.val();
      if (data) {
        const prodList = Object.keys(data).map(key => ({
          id: key,
          type: 'producto',
          ...data[key]
        })).filter(p => p.estado !== 'Inactivo');
        setRawProducts(prodList);
      } else {
        setRawProducts([]);
      }
    });

    const unsubImgs = subscribeProductImages(setProductImagesMap);

    const cxcRef = ref(rtdb, 'cxc');
    const unsubCxc = onValue(cxcRef, (snapshot) => {
      if (snapshot.exists()) {
        const val = snapshot.val();
        setCxcList(Object.keys(val).map(k => ({ id: k, ...val[k] })));
      } else {
        setCxcList([]);
      }
    });

    const unsubServ = onValue(servRef, (snapshot) => {
      const data = snapshot.val();
      if (data) {
        const servList = Object.keys(data)
          .filter(key => data[key]?.estado !== 'Inactivo')
          .map(key => ({
            id: key,
            codigo_visible: data[key].codigo_visible || key,
            type: 'servicio',
            name: data[key].nombre,
            descripcion: data[key].descripcion || '',
            price: Number(data[key].precio) || 0,
            precio_sugerido: Number(data[key].precio) || 0,
            cat: 'Servicio',
            requiere_mecanico: data[key].requiere_mecanico !== false
          }));
        setServicios(servList);
      } else {
        setServicios([]);
      }
    });

    const unsubInv = onValue(invRef, (snapshot) => {
      const data = snapshot.val() || {};
      setAllInventory(data);
      setInventory(data[sucursal] || {});
      setLoading(false);
    });

    const cliRef = ref(rtdb, 'clientes');
    const unsubCli = onValue(cliRef, (snapshot) => {
      if (snapshot.exists()) {
        setClientes(Object.keys(snapshot.val()).map(key => ({
          id: key,
          ...snapshot.val()[key]
        })));
      } else {
        setClientes([]);
      }
    });

    const usrRef = ref(rtdb, 'usuarios');
    const unsubUsr = onValue(usrRef, (snapshot) => {
      if (snapshot.exists()) {
        const listMec = [];
        const listEmp = [];
        Object.keys(snapshot.val()).forEach(key => {
          const u = snapshot.val()[key];
          if (u.estado === 'Activo') {
            const empData = { id: key, ...u };
            listEmp.push(empData);
            if (u.funcion === 'Mecánico') {
              listMec.push(empData);
            }
          }
        });
        setMecanicos(listMec);
        setEmpleados(listEmp);
      } else {
        setMecanicos([]);
        setEmpleados([]);
      }
    });

    const politicasRef = ref(rtdb, 'configuracion/inventario');
    const unsubPoliticas = onValue(politicasRef, (snapshot) => {
      if (snapshot.exists()) {
        setPoliticasInventario(snapshot.val());
      } else {
        setPoliticasInventario({});
      }
    });

    let unsubCurrentUser = () => {};
    if (user?.id) {
      const curUserRef = ref(rtdb, `usuarios/${user.id}`);
      unsubCurrentUser = onValue(curUserRef, (snapshot) => {
        if (snapshot.exists()) {
          const uData = { id: user.id, ...snapshot.val() };
          setCurrentUserRealtime(uData);
          const isMulti = Boolean(
            uData.rol === 'SuperAdmin' ||
            uData.permite_multisucursal ||
            uData.permisos?.includes('FACTURAR_MULTISUCURSAL')
          );
          if (!sucursalActiva && !isMulti && uData.id_sucursal && uData.id_sucursal !== sucursal) {
            setSucursal(uData.id_sucursal);
          }
        }
      });
    }

    const bancRef = ref(rtdb, 'cuentas_bancarias');
    const unsubBanc = onValue(bancRef, (snapshot) => {
      if (snapshot.exists()) {
        setCuentasBancarias(Object.keys(snapshot.val()).map(k => ({ id: k, ...snapshot.val()[k] })));
      } else {
        setCuentasBancarias([]);
      }
    });

    return () => {
      unsubProd();
      unsubImgs();
      unsubCxc();
      unsubServ();
      unsubInv();
      unsubCli();
      unsubUsr();
      unsubTurnos();
      unsubVentas();
      unsubCajas();
      unsubPoliticas();
      unsubCurrentUser();
      unsubBanc();
    };
  }, [sucursal, user?.id]);

  const allItems = [...products, ...servicios];
  const filteredProducts = allItems.filter(p => matchesProductSearch(p, searchCode));

  const itemRequiresMechanic = (item) => item?.type === 'servicio' && item?.requiere_mecanico !== false;
  const hasMechanicServiceInCart = cart.some(itemRequiresMechanic);

  // Opciones con búsqueda tokenizada inteligente para Clientes (incluye empleados activos deduplicados)
  const matchedEmpIdsInClientes = new Set();
  const clientOptions = [
    {
      id: 'MOSTRADOR',
      value: 'MOSTRADOR',
      label: 'CLIENTE DE MOSTRADOR',
      sublabel: 'Venta rápida sin registro • Contado',
      badge: 'Mostrador',
      badgeColor: 'emerald',
      searchFields: ['cliente', 'mostrador', 'rapido', 'publico', 'anonimo', 'general']
    },
    ...clientes.map(c => {
      const matchedEmp = findMatchingEmployeeForClient(c, empleados);
      if (matchedEmp) matchedEmpIdsInClientes.add(matchedEmp.id);

      const parts = [];
      if (matchedEmp) parts.push(`Empleado: ${matchedEmp.funcion || 'Personal'}`);
      if (c.telefono1 || matchedEmp?.telefono) parts.push(`Tel: ${c.telefono1 || matchedEmp?.telefono}`);
      if (c.cedula || matchedEmp?.cedula) parts.push(`Céd: ${c.cedula || matchedEmp?.cedula}`);
      if (c.direccion) parts.push(c.direccion);

      let badge = null;
      let badgeColor = null;
      if ((c.descuento_fijo || 0) > 0) {
        badge = `${c.descuento_fijo}% VIP${matchedEmp ? ' • Empleado' : ''}`;
        badgeColor = 'amber';
      } else if (matchedEmp) {
        badge = 'Empleado';
        badgeColor = 'purple';
      } else if (c.credito_habilitado) {
        badge = `Crédito (C$ ${Number(c.limite_credito || 0).toFixed(0)})`;
        badgeColor = 'emerald';
      }

      return {
        id: c.id,
        value: c.id,
        label: c.nombre,
        sublabel: parts.join(' • '),
        badge,
        badgeColor,
        esEmpleado: !!matchedEmp,
        id_empleado: matchedEmp?.id || null,
        searchFields: [
          c.nombre,
          c.telefono1,
          c.telefono2,
          c.cedula,
          c.direccion,
          c.tipo_cliente,
          matchedEmp ? 'empleado' : '',
          matchedEmp ? 'personal' : '',
          matchedEmp?.funcion,
          matchedEmp?.usuario
        ].filter(Boolean)
      };
    }),
    ...empleados
      .filter(e => !matchedEmpIdsInClientes.has(e.id))
      .map(e => ({
        id: `EMP_${e.id}`,
        value: `EMP_${e.id}`,
        label: e.nombre_completo,
        sublabel: [e.funcion || 'Colaborador', e.telefono ? `Tel: ${e.telefono}` : '', e.cedula ? `Céd: ${e.cedula}` : ''].filter(Boolean).join(' • '),
        badge: 'Empleado',
        badgeColor: 'purple',
        esEmpleado: true,
        id_empleado: e.id,
        searchFields: [e.nombre_completo, e.usuario, e.funcion, e.cedula, e.telefono, 'empleado', 'personal', 'colaborador']
      }))
  ];

  // Opciones con búsqueda tokenizada inteligente para Mecánicos
  const mecanicoOptions = mecanicos.map(m => ({
    id: m.id,
    value: m.id,
    label: m.nombre_completo,
    sublabel: [m.telefono ? `Tel: ${m.telefono}` : '', `Comisión: ${m.porcentaje_comision || 50}%`].filter(Boolean).join(' • '),
    comision: m.porcentaje_comision || 50,
    searchFields: [m.nombre_completo, m.usuario, m.telefono, m.funcion]
  }));

  // Buscar objeto del cliente actual y empleado vinculado (unificado)
  const clienteActualObj = clientes.find(c => c.id === selectedCliente?.value) || null;
  const empleadoVinculadoAlCliente = resolveEmployeeForClientSelection(selectedCliente?.value, clientes, empleados);
  const isClienteEmpleado = !!empleadoVinculadoAlCliente;
  const isMostrador = !selectedCliente || selectedCliente.value === 'MOSTRADOR';
  const isClienteRegistrado = !isMostrador && !!clienteActualObj;
  const hasPrivilegios = isClienteRegistrado && (clienteActualObj.descuento_fijo || 0) > 0;

  // Función para evaluar si el descuento aplica según el método de pago configurado por gerencia
  const evalClienteDescuento = (cliente, metodo) => {
    if (!cliente || !(cliente.descuento_fijo > 0)) {
      return { aplica: false, porcentaje: 0, metodosPermitidos: [], regalia: cliente?.regalia_observacion || null };
    }
    const metodosConfig = cliente.descuento_metodos || { Efectivo: true, Transferencia: true, Tarjeta: false, 'Crédito': false };
    const metodoNorm = metodo?.includes('Tarjeta') ? 'Tarjeta' : (metodo?.includes('Crédito') ? 'Crédito' : metodo);
    const aplica = !!metodosConfig[metodoNorm];
    const metodosPermitidos = Object.keys(metodosConfig).filter(k => metodosConfig[k]);
    return {
      aplica,
      porcentaje: aplica ? cliente.descuento_fijo : 0,
      metodosPermitidos,
      regalia: cliente.regalia_observacion || null
    };
  };

  const descuentoEval = evalClienteDescuento(clienteActualObj, metodoPago);

  const getItemGrossSubtotal = (item) => {
    if (item?.es_venta_granel && item?.subtotal_granel !== undefined && item?.subtotal_granel !== null) {
      return Math.max(0, Number(Number(item.subtotal_granel).toFixed(2)));
    }
    return Number(((Number(item?.price || 0)) * (Number(item?.qty || 0))).toFixed(2));
  };

  const getTabTotal = (tab) =>
    (tab?.cart || []).reduce(
      (sum, item) => sum + Math.max(0, getItemGrossSubtotal(item) - Number(item.discount || 0)),
      0
    );

  // Determinación estricta y blindada del descuento de un ítem según políticas globales, de producto y nivel de cliente:
  const allowRegularClientDiscount = politicasInventario?.permitir_descuento_clientes_regulares !== false;
  const canManualDiscount = canManualDiscountPerm && (isMostrador || (!hasPrivilegios && allowRegularClientDiscount));

  const getItemDiscount = (item) => {
    const itemTotal = getItemGrossSubtotal(item);
    const rule = resolveProductDiscountRule(item, politicasInventario);
    const maxMoney = calculateMaxDiscountAmount(rule, itemTotal, item.qty);
    if (!rule.allowed || maxMoney <= 0) return 0;

    if (hasPrivilegios) {
      if (descuentoEval.aplica) {
        return Math.min(maxMoney, Number(((itemTotal * (clienteActualObj.descuento_fijo || 0)) / 100).toFixed(2)));
      }
      return 0;
    }
    if (!canManualDiscount) return 0;
    return Math.min(maxMoney, Math.min(itemTotal, Math.max(0, Number((item.discount || 0).toFixed(2)))));
  };

  const getItemDiscountPercent = (item) => {
    const itemTotal = getItemGrossSubtotal(item);
    if (itemTotal <= 0) return 0;
    const disc = getItemDiscount(item);
    return Number(((disc / itemTotal) * 100).toFixed(1));
  };

  const handleMetodoPagoChange = (newMetodo) => {
    if (newMetodo === 'Crédito Empleado' && !isClienteEmpleado) {
      toast.error('Para aplicar Crédito a Empleado, primero selecciona a un empleado en el campo Cliente.');
      return;
    }

    const prevEval = evalClienteDescuento(clienteActualObj, metodoPago);
    const newEval = evalClienteDescuento(clienteActualObj, newMetodo);

    let updatedCart = cart;
    if (clienteActualObj && (clienteActualObj.descuento_fijo || 0) > 0) {
      if (newEval.aplica) {
        // Se activa el descuento para este método (respetando tope de cada producto)
        updatedCart = cart.map(item => {
          const itemTotal = getItemGrossSubtotal(item);
          const rule = resolveProductDiscountRule(item, politicasInventario);
          const maxMoney = calculateMaxDiscountAmount(rule, itemTotal, item.qty);
          const autoDesc = Math.min(maxMoney, Number(((itemTotal * newEval.porcentaje) / 100).toFixed(2)));
          const autoPct = itemTotal > 0 ? Number(((autoDesc / itemTotal) * 100).toFixed(1)) : 0;
          return {
            ...item,
            discount: autoDesc,
            discountPercent: autoPct,
            discountMode: '%'
          };
        });
        if (!prevEval.aplica) {
          toast(`✨ Descuento VIP de ${newEval.porcentaje}% aplicado para pago con ${newMetodo}`, { icon: '✨' });
        }
      } else {
        // Se desactiva el descuento porque este método no califica
        updatedCart = cart.map(item => ({
          ...item,
          discount: 0,
          discountPercent: 0,
          discountMode: 'C$'
        }));
        if (prevEval.aplica) {
          toast(`ℹ️ El descuento preferencial no aplica para pago con ${newMetodo} (Solo en: ${newEval.metodosPermitidos.join(', ')})`, { icon: '⚠️' });
        }
        if (newEval.regalia) {
          toast(`🎁 Regalía aplicable con ${newMetodo}: ${newEval.regalia}`, { duration: 5000, icon: '🎁' });
        }
      }
    } else if (!isMostrador && !allowRegularClientDiscount) {
      // Cliente registrado sin privilegios cuando gerencia bloquea descuentos manuales
      updatedCart = cart.map(item => ({
        ...item,
        discount: 0,
        discountPercent: 0,
        discountMode: 'C$'
      }));
    }

    const getDefaultBankForMethod = (mp) => {
      if (mp !== 'Tarjeta' && mp !== 'Transferencia') return '';
      const activeBanks = cuentasBancarias.filter(c => c.estado !== 'Inactiva');
      const matched = activeBanks.find(c =>
        (mp === 'Tarjeta' ? c.recibir_tarjetas_pos : c.recibir_transferencias_pos) &&
        (c.sucursal === 'Todas' || c.sucursal === sucursal)
      ) || activeBanks.find(c =>
        mp === 'Tarjeta' ? c.recibir_tarjetas_pos : c.recibir_transferencias_pos
      ) || activeBanks[0];
      return matched?.id || '';
    };

    updateActiveTab({
      metodoPago: newMetodo,
      cuentaBancariaId: getDefaultBankForMethod(newMetodo),
      referenciaBancaria: (newMetodo === 'Tarjeta' || newMetodo === 'Transferencia') ? referenciaBancaria : '',
      cart: updatedCart
    });
  };

  const handleSelectCliente = (val) => {
    const isNewMostrador = !val || val.value === 'MOSTRADOR';
    const cid = isNewMostrador ? 'MOSTRADOR' : val.value;
    const clientData = clientes.find(c => c.id === cid) || null;
    const matchedEmp = resolveEmployeeForClientSelection(cid, clientes, empleados);
    const clientName = isNewMostrador
      ? 'CLIENTE DE MOSTRADOR'
      : (clientData?.nombre || matchedEmp?.nombre_completo || val.label);

    const clientSelection = { value: cid, label: clientName };

    let nextMetodoPago = metodoPago;
    if (metodoPago === 'Crédito Empleado' && !matchedEmp) {
      nextMetodoPago = 'Efectivo';
      toast('ℹ️ Método de pago cambiado a Efectivo porque el cliente seleccionado no es empleado.', { icon: 'ℹ️' });
    } else if (metodoPago === 'Crédito' && !clientData) {
      nextMetodoPago = matchedEmp ? 'Crédito Empleado' : 'Efectivo';
    }

    let newName = activeTab.name;
    const isGenericName = !activeTab.name || activeTab.name.startsWith('Factura') || activeTab.name.startsWith('Borrador');
    if (!isNewMostrador) {
      if (isGenericName) {
        newName = clientName;
      }
    } else if (isGenericName) {
      const idx = tabs.findIndex(t => t.id === activeTabId) + 1;
      newName = `Factura ${idx > 0 ? idx : 1}`;
    }

    // Comprobar privilegios y condiciones de método de pago
    let updatedCart = cart;

    if (!isNewMostrador) {
      const { aplica, porcentaje, metodosPermitidos, regalia } = evalClienteDescuento(clientData, nextMetodoPago);
      if (clientData && (clientData.descuento_fijo || 0) > 0) {
        if (aplica) {
          updatedCart = cart.map(item => {
            const itemTotal = getItemGrossSubtotal(item);
            const rule = resolveProductDiscountRule(item, politicasInventario);
            const maxMoney = calculateMaxDiscountAmount(rule, itemTotal, item.qty);
            const autoDesc = Math.min(maxMoney, Number(((itemTotal * porcentaje) / 100).toFixed(2)));
            const autoPct = itemTotal > 0 ? Number(((autoDesc / itemTotal) * 100).toFixed(1)) : 0;
            return {
              ...item,
              discount: autoDesc,
              discountPercent: autoPct,
              discountMode: '%'
            };
          });
          toast(`✨ Descuento VIP de ${porcentaje}% aplicado (${nextMetodoPago})`, { icon: '✨' });
        } else {
          // Método no califica
          updatedCart = cart.map(item => ({
            ...item,
            discount: 0,
            discountPercent: 0,
            discountMode: 'C$'
          }));
          toast(`ℹ️ ${clientName} tiene ${clientData.descuento_fijo}% VIP pero no aplica con ${nextMetodoPago} (Válido en: ${metodosPermitidos.join(', ')})`, { icon: '⚠️' });
          if (regalia) {
            toast(`🎁 Regalía registrada para este cliente: ${regalia}`, { duration: 5000, icon: '🎁' });
          }
        }
      } else {
        if (!allowRegularClientDiscount) {
          // Sin privilegios VIP y gerencia bloquea descuentos manuales a registrados
          updatedCart = cart.map(item => ({
            ...item,
            discount: 0,
            discountPercent: 0,
            discountMode: 'C$'
          }));
        }
        if (matchedEmp) {
          toast(`👤 Colaborador: ${clientName} (Elegible para Crédito a Empleado)`, { icon: '👤' });
        } else if (!allowRegularClientDiscount) {
          toast(`👤 ${clientName}: Cliente sin privilegios de descuento otorgados por gerencia.`, { icon: 'ℹ️' });
        } else {
          toast(`👤 Cliente seleccionado: ${clientName}`, { icon: 'ℹ️' });
        }
      }
    }

    updateActiveTab({ selectedCliente: clientSelection, metodoPago: nextMetodoPago, name: newName, cart: updatedCart });
    if (!isNewMostrador && autoOpenClientDetails && (clientData || matchedEmp)) {
      setIsClientDetailsOpen(true);
    }
  };

  // Abrir modal con detalles del producto para ingresar cantidad y sucursal
  const openProductModal = (product, preferredSucursal = null, existingCartItem = null) => {
    if (!product) return;

    let targetBranch = preferredSucursal || existingCartItem?.sucursal || sucursal;
    if (!preferredSucursal && !existingCartItem && product.type !== 'servicio') {
      const currentStock = getStock(product.id, sucursal);
      const allowsNeg = canSellNegative(product, politicasInventario);
      if (currentStock <= 0 && !allowsNeg && puedeFacturarMultisucursal) {
        const alt = SUCURSALES.find(s => s.id !== sucursal && getStock(product.id, s.id) > 0);
        if (alt) targetBranch = alt.id;
      }
    }

    const isEditing = !!existingCartItem;
    const initialQty = existingCartItem ? existingCartItem.qty : 1;
    const initialDiscount = existingCartItem ? (existingCartItem.discount || 0) : 0;
    const initialDiscountPercent = existingCartItem ? (existingCartItem.discountPercent || 0) : 0;
    const initialDiscountMode = existingCartItem ? (existingCartItem.discountMode || (isMostrador ? 'C$' : '%')) : (isMostrador ? 'C$' : '%');

    setProductConfigModal({
      product,
      sucursal: targetBranch,
      qty: initialQty,
      discount: initialDiscount,
      discountPercent: initialDiscountPercent,
      discountMode: initialDiscountMode,
      isEditing,
      existingCartItemId: existingCartItem ? getItemKey(existingCartItem) : null,
      customPrice: existingCartItem ? existingCartItem.price : undefined,
      detalle_servicio: existingCartItem?.detalle_servicio || '',
      subtotal_granel: existingCartItem?.subtotal_granel,
      ajuste_granel: existingCartItem?.ajuste_granel,
      es_venta_granel: existingCartItem?.es_venta_granel,
      unidad_granel: existingCartItem?.unidad_granel
    });

    setSearchCode('');
  };

  // Guardar o actualizar producto configurado desde el modal
  const handleSaveProductConfig = ({
    product,
    sucursal: chosenSucursal,
    qty,
    discount,
    discountPercent,
    discountMode,
    isEditing,
    existingCartItemId,
    customPrice = null,
    detalle_servicio = '',
    es_venta_granel = false,
    unidad_medida = '',
    unidad_granel = '',
    ajuste_granel = 0,
    subtotal_granel = null
  }) => {
    const finalSucursal = chosenSucursal || sucursal;
    const targetCartId = `${product.id}__${finalSucursal}`;
    const stockDisponible = product.type === 'servicio' ? 999999 : getStock(product.id, finalSucursal);
    const allowsNeg = canSellNegative(product, politicasInventario);
    const roundedQty = Math.round((Number(qty) || 0) * 1000) / 1000;
    const effectivePrice = (product.type === 'servicio' && customPrice !== null && !isNaN(Number(customPrice)))
      ? Math.max(0, Number(customPrice))
      : (Number(product.price) || 0);
    const suggestedCatalogPrice = product.precio_sugerido !== undefined
      ? product.precio_sugerido
      : (Number(product.price) || 0);
    const cleanServiceDetail = product.type === 'servicio' ? String(detalle_servicio || '').trim() : '';

    if (product.type !== 'servicio' && !allowsNeg && roundedQty > stockDisponible) {
      toast.error(`Stock insuficiente en ${getBranchName(finalSucursal)}. Solo quedan ${stockDisponible} unidades disponibles.`);
      return;
    }

    if (product.type !== 'servicio' && allowsNeg && (stockDisponible <= 0 || roundedQty > stockDisponible)) {
      toast(`⚡ "${product.name}" cargado en negativo (${roundedQty} uds vs ${stockDisponible} en sistema). Urgencia autorizada.`, { icon: '⚠️', duration: 4000 });
    }

    if (roundedQty <= 0) {
      if (isEditing && existingCartItemId) {
        setCart(cart.filter(c => getItemKey(c) !== existingCartItemId));
        toast.success('Producto removido de la factura');
      }
      setProductConfigModal(null);
      return;
    }

    const bulkFields = {
      unidad_medida: unidad_medida || product.unidad_medida || '',
      es_venta_granel: Boolean(es_venta_granel),
      unidad_granel: es_venta_granel ? (unidad_granel || unidad_medida || product.unidad_medida || 'Litro') : '',
      ajuste_granel: es_venta_granel ? Number(ajuste_granel || 0) : 0,
      subtotal_granel: es_venta_granel && subtotal_granel !== null ? Number(subtotal_granel) : null
    };

    if (isEditing && existingCartItemId) {
      if (existingCartItemId !== targetCartId) {
        // Cambió de sucursal
        const remaining = cart.filter(c => getItemKey(c) !== existingCartItemId);
        const alreadyInNew = remaining.find(c => getItemKey(c) === targetCartId);
        if (alreadyInNew && product.type !== 'servicio') {
          setCart(remaining.map(c => getItemKey(c) === targetCartId ? {
            ...c,
            qty: roundedQty,
            price: effectivePrice,
            precio_sugerido: suggestedCatalogPrice,
            detalle_servicio: cleanServiceDetail,
            discount,
            discountPercent,
            discountMode,
            ...bulkFields
          } : c));
        } else {
          setCart([...remaining, {
            ...product,
            cartItemId: alreadyInNew ? `${targetCartId}__${Date.now()}` : targetCartId,
            sucursal: finalSucursal,
            qty: roundedQty,
            price: effectivePrice,
            precio_sugerido: suggestedCatalogPrice,
            detalle_servicio: cleanServiceDetail,
            discount,
            discountPercent,
            discountMode,
            ...bulkFields
          }]);
        }
      } else {
        setCart(cart.map(c => getItemKey(c) === existingCartItemId ? {
          ...c,
          qty: roundedQty,
          price: effectivePrice,
          precio_sugerido: suggestedCatalogPrice,
          detalle_servicio: cleanServiceDetail,
          discount,
          discountPercent,
          discountMode,
          ...bulkFields
        } : c));
      }
      toast.success(`Artículo actualizado: ${product.name}`);
    } else {
      // Nuevo artículo agregado
      const existing = cart.find(item => getItemKey(item) === targetCartId);
      const isDifferentServicePrice = product.type === 'servicio' && existing && Number(existing.price) !== effectivePrice;
      const isDifferentServiceDetail = product.type === 'servicio' && existing && (existing.detalle_servicio || '') !== cleanServiceDetail;
      if (existing && !isDifferentServicePrice && !isDifferentServiceDetail) {
        const newTotal = Math.round(((Number(existing.qty) || 0) + roundedQty) * 1000) / 1000;
        if (product.type !== 'servicio' && !allowsNeg && newTotal > stockDisponible) {
          toast.error(`Supera el stock disponible en ${getBranchName(finalSucursal)} (${stockDisponible}).`);
          return;
        }
        const combinedBulkSubtotal = bulkFields.es_venta_granel
          ? Number(((Number(existing.subtotal_granel ?? (existing.price * existing.qty))) + (bulkFields.subtotal_granel ?? (effectivePrice * roundedQty))).toFixed(2))
          : null;
        const combinedBulkAjuste = bulkFields.es_venta_granel
          ? Number((combinedBulkSubtotal - (effectivePrice * newTotal)).toFixed(2))
          : 0;
        setCart(cart.map(item => getItemKey(item) === targetCartId ? {
          ...item,
          qty: newTotal,
          price: effectivePrice,
          precio_sugerido: suggestedCatalogPrice,
          detalle_servicio: cleanServiceDetail || item.detalle_servicio || '',
          discount: discount || item.discount,
          discountPercent: discountPercent || item.discountPercent,
          discountMode: discountMode || item.discountMode,
          ...(bulkFields.es_venta_granel ? {
            es_venta_granel: true,
            unidad_granel: bulkFields.unidad_granel,
            subtotal_granel: combinedBulkSubtotal,
            ajuste_granel: combinedBulkAjuste
          } : {})
        } : item));
        toast.success(`Se agregaron +${roundedQty} a ${product.name}`);
      } else {
        setCart([...cart, {
          ...product,
          cartItemId: (isDifferentServicePrice || isDifferentServiceDetail) ? `${targetCartId}__${Date.now()}` : targetCartId,
          sucursal: finalSucursal,
          qty: roundedQty,
          price: effectivePrice,
          precio_sugerido: suggestedCatalogPrice,
          detalle_servicio: cleanServiceDetail,
          discount,
          discountPercent,
          discountMode,
          ...bulkFields
        }]);
        toast.success(`Agregado a la factura: ${product.name}`);
      }
    }

    setProductConfigModal(null);
  };

  const handleAddLaborService = (productItem) => {
    const laborPrice = Number(productItem.precio_mano_obra || 0);
    const laborName = productItem.nombre_mano_obra || `Instalación de ${productItem.name}`;
    const serviceId = productItem.id_servicio_asociado || `SRV-${productItem.id}`;
    
    // Verificar si ya existe en el carrito
    const existing = cart.find(c => c.id === serviceId && c.type === 'servicio');
    if (existing) {
      toast('El servicio de instalación ya está agregado al carrito', { icon: 'ℹ️' });
      return;
    }

    const serviceItem = {
      id: serviceId,
      name: laborName,
      price: laborPrice,
      cost: 0,
      type: 'servicio',
      requiere_mecanico: true,
      qty: 1,
      sucursal: productItem.sucursal || sucursal,
      discount: 0,
      discountPercent: 0,
      discountMode: '$'
    };

    setCart([...cart, serviceItem]);
    toast.success(`Servicio "${laborName}" (C$ ${laborPrice.toFixed(2)}) agregado. Asigna el mecánico responsable abajo.`, { 
      icon: '🔧',
      duration: 3500 
    });
  };

  const addToCart = (product, explicitSucursal = null) => {
    // Abrir modal ergonómico para definir cantidad y sucursal
    openProductModal(product, explicitSucursal);
  };

  const handleBarcodeInput = (code) => {
    const cleaned = sanitizeBarcode(code);
    if (!cleaned) return;

    const match = findItemByBarcode(allItems, cleaned);
    if (match) {
      const existingInCart = cart.find(i => i.id === match.id);
      openProductModal(match, null, existingInCart);
      toast.success(`⚡ Escaneado: ${match.name}`, { icon: '📦' });
    } else {
      toast.error(`No se encontró ningún producto con código: "${cleaned}"`);
      if (searchInputRef.current) {
        searchInputRef.current.focus();
        searchInputRef.current.select();
      }
    }
  };

  const updateCartQty = (targetCartId, rawNewQty) => {
    const item = cart.find(c => getItemKey(c) === targetCartId);
    if (!item) return;

    const newQty = Math.round((Number(rawNewQty) || 0) * 1000) / 1000;
    if (newQty <= 0) {
      setCart(cart.filter(c => getItemKey(c) !== targetCartId));
      return;
    }

    const itemSuc = item.sucursal || sucursal;
    const allowsNeg = canSellNegative(item, politicasInventario);
    if (item.type !== 'servicio' && !allowsNeg) {
      const stockActual = getStock(item.id, itemSuc);
      if (newQty > stockActual) {
        toast.error(`Stock máximo disponible en ${getBranchName(itemSuc)}: ${stockActual}`);
        return;
      }
    }

    const updatedBulkSubtotal = item.es_venta_granel ? Number((Number(item.price || 0) * newQty).toFixed(2)) : null;
    const itemTotal = item.es_venta_granel ? updatedBulkSubtotal : Number((Number(item.price || 0) * newQty).toFixed(2));
    let finalDiscount = item.discount || 0;
    let finalPercent = item.discountPercent || 0;
    const rule = resolveProductDiscountRule(item, politicasInventario);

    if (hasPrivilegios) {
      if (descuentoEval.aplica) {
        const res = clampDiscountValue({
          rule,
          subtotalBruto: itemTotal,
          qty: newQty,
          mode: '%',
          value: clienteActualObj.descuento_fijo || 0
        });
        finalDiscount = res.discount;
        finalPercent = res.discountPercent;
      } else {
        finalPercent = 0;
        finalDiscount = 0;
      }
    } else if (canManualDiscount) {
      const res = clampDiscountValue({
        rule,
        subtotalBruto: itemTotal,
        qty: newQty,
        mode: item.discountMode || 'C$',
        value: item.discountMode === '%' ? (item.discountPercent || 0) : (item.discount || 0)
      });
      finalDiscount = res.discount;
      finalPercent = res.discountPercent;
    } else {
      finalPercent = 0;
      finalDiscount = 0;
    }

    setCart(cart.map(c => getItemKey(c) === targetCartId ? { 
      ...c, 
      qty: newQty, 
      discount: finalDiscount,
      discountPercent: finalPercent,
      ...(item.es_venta_granel ? { subtotal_granel: updatedBulkSubtotal, ajuste_granel: 0 } : {})
    } : c));
  };

  // Reasignar la sucursal de origen de un ítem en el carrito
  const handleChangeItemSucursal = (item, newSucursal) => {
    const currentSuc = item.sucursal || sucursal;
    if (currentSuc === newSucursal) return;

    if (!puedeFacturarMultisucursal) {
      toast.error(`🔒 Restringido: Tu usuario solo puede facturar en ${currentUserRealtime?.id_sucursal || user?.id_sucursal || 'SUC-01'}`);
      return;
    }

    const allowsNeg = canSellNegative(item, politicasInventario);
    if (item.type !== 'servicio' && !allowsNeg) {
      const stockInNew = getStock(item.id, newSucursal);
      if (item.qty > stockInNew) {
        toast.error(`⚠️ ${getBranchName(newSucursal)} solo tiene ${stockInNew} unidades disponibles (requieres ${item.qty}).`);
        return;
      }
    }

    const oldCartId = getItemKey(item);
    const newCartId = `${item.id}__${newSucursal}`;

    // Si ya existe otra fila del mismo producto en la nueva sucursal, combinarla
    const existingSame = cart.find(c => getItemKey(c) === newCartId);
    if (existingSame) {
      const totalCombinedQty = Math.round(((Number(existingSame.qty) || 0) + (Number(item.qty) || 0)) * 1000) / 1000;
      const stockInNew = getStock(item.id, newSucursal);
      if (item.type !== 'servicio' && !allowsNeg && totalCombinedQty > stockInNew) {
        toast.error(`⚠️ No se puede combinar: supera el stock disponible en ${getBranchName(newSucursal)} (${stockInNew}).`);
        return;
      }
      setCart(cart.filter(c => getItemKey(c) !== oldCartId).map(c => {
        if (getItemKey(c) === newCartId) {
          const updatedSub = c.es_venta_granel
            ? Number(((Number(c.subtotal_granel ?? (c.price * c.qty))) + getItemGrossSubtotal(item)).toFixed(2))
            : null;
          const itemTotal = c.es_venta_granel ? updatedSub : Number((c.price * totalCombinedQty).toFixed(2));
          const { aplica, porcentaje } = evalClienteDescuento(clienteActualObj, metodoPago);
          let newDesc = c.discount;
          let newPct = c.discountPercent;
          if (!isMostrador && hasPrivilegios && aplica) {
            newPct = porcentaje;
            newDesc = Number(((itemTotal * newPct) / 100).toFixed(2));
          } else if (c.discountMode === '%') {
            newDesc = Number(((itemTotal * (newPct || 0)) / 100).toFixed(2));
          }
          return {
            ...c,
            qty: totalCombinedQty,
            discount: newDesc,
            discountPercent: newPct,
            ...(c.es_venta_granel ? {
              subtotal_granel: updatedSub,
              ajuste_granel: Number((updatedSub - (Number(c.price || 0) * totalCombinedQty)).toFixed(2))
            } : {})
          };
        }
        return c;
      }));
    } else {
      setCart(cart.map(c => {
        if (getItemKey(c) === oldCartId) {
          return {
            ...c,
            sucursal: newSucursal,
            cartItemId: newCartId
          };
        }
        return c;
      }));
    }
    toast.success(`Producto reasignado a ${getBranchName(newSucursal)}`);
  };

  // Manejador inteligente de Descuentos (Conversión bidireccional C$ <-> %, respetando regla global/producto)
  const handleDiscountChange = (targetCartId, rawVal, currentMode) => {
    if (!canManualDiscount) return;
    setCart(cart.map(c => {
      if (getItemKey(c) === targetCartId) {
        const itemTotal = getItemGrossSubtotal(c);
        const rule = resolveProductDiscountRule(c, politicasInventario);
        const res = clampDiscountValue({
          rule,
          subtotalBruto: itemTotal,
          qty: c.qty,
          mode: currentMode,
          value: rawVal
        });

        return {
          ...c,
          discount: res.discount,
          discountPercent: res.discountPercent,
          discountMode: currentMode
        };
      }
      return c;
    }));
  };

  // Alternar entre modo Porcentaje (%) y Córdobas (C$)
  const toggleDiscountMode = (targetCartId) => {
    if (!canManualDiscount) return;
    setCart(cart.map(c => {
      if (getItemKey(c) === targetCartId) {
        const currentMode = c.discountMode || 'C$';
        const newMode = currentMode === '%' ? 'C$' : '%';
        const itemTotal = getItemGrossSubtotal(c);
        
        let finalPercent = c.discountPercent || 0;
        let finalDiscount = c.discount || 0;

        if (itemTotal > 0) {
          if (newMode === '%') {
            finalPercent = Number(((finalDiscount / itemTotal) * 100).toFixed(1));
          } else {
            finalDiscount = Number(((itemTotal * finalPercent) / 100).toFixed(2));
          }
        }

        return {
          ...c,
          discountMode: newMode,
          discount: finalDiscount,
          discountPercent: finalPercent
        };
      }
      return c;
    }));
  };

  const subtotalBruto = cart.reduce((sum, item) => sum + getItemGrossSubtotal(item), 0);
  const totalDescuentos = cart.reduce((sum, item) => sum + getItemDiscount(item), 0);
  const total = Math.max(0, subtotalBruto - totalDescuentos);

  const globalDiscRule = getGlobalDiscountRule(politicasInventario);
  const totalMaxDiscountAllowedInCart = cart.reduce((sum, item) => {
    const r = resolveProductDiscountRule(item, politicasInventario);
    return sum + calculateMaxDiscountAmount(r, getItemGrossSubtotal(item), item.qty);
  }, 0);

  const handleApplyGeneralDiscount = () => {
    if (!canManualDiscount || cart.length === 0) return;
    const raw = parseFloat(generalDiscVal);
    if (isNaN(raw) || raw < 0) {
      toast.error('Ingresa un valor de descuento válido.');
      return;
    }
    const result = distributeInvoiceDiscount({
      cart,
      getItemGrossSubtotal,
      globalPoliticas: politicasInventario,
      mode: generalDiscMode,
      value: raw
    });
    setCart(result.updatedCart);
    if (raw === 0) {
      setGeneralDiscVal('');
      toast.success('Descuento general removido.');
      return;
    }
    if (result.eligibleCount === 0) {
      toast.error('Ningún artículo en el carrito permite descuento según políticas de gerencia.');
      return;
    }
    let msg = `🏷️ Descuento general aplicado: -C$ ${result.appliedTotal.toFixed(2)}`;
    if (result.wasClamped) {
      msg += ` (ajustado al tope permitido)`;
    }
    if (result.blockedCount > 0) {
      msg += ` • ${result.blockedCount} artículo(s) sin descuento permitido`;
    }
    toast.success(msg, { duration: 4000 });
  };

  const handleClearGeneralDiscount = () => {
    setGeneralDiscVal('');
    setCart(cart.map(item => ({ ...item, discount: 0, discountPercent: 0 })));
    toast.success('Descuentos de la factura eliminados.');
  };

  // Análisis Multisucursal del carrito actual
  const uniqueSucursalesInCart = Array.from(new Set(cart.map(item => item.sucursal || sucursal)));
  const isMultiSucursal = uniqueSucursalesInCart.length > 1;

  const branchBreakdown = uniqueSucursalesInCart.map(sucId => {
    const sucItems = cart.filter(it => (it.sucursal || sucursal) === sucId);
    const subtotal = sucItems.reduce((sum, it) => sum + getItemGrossSubtotal(it), 0);
    const descuento = sucItems.reduce((sum, it) => sum + getItemDiscount(it), 0);
    const totalSuc = Math.max(0, subtotal - descuento);
    return {
      sucursalId: sucId,
      nombre: getBranchName(sucId),
      short: getBranchShort(sucId),
      itemsCount: sucItems.reduce((sum, it) => sum + it.qty, 0),
      subtotal,
      descuento,
      total: totalSuc
    };
  });
  
  // Variables para la impresión
  const [completedSale, setCompletedSale] = useState(null);
  const [completedSalesList, setCompletedSalesList] = useState([]);
  const printRef = React.useRef();
  const multiPrintRef = React.useRef();

  const handlePrint = useReactToPrint({
    contentRef: printRef,
    documentTitle: `Ticket_${completedSale?.numero_factura || 'POS'}`,
    pageStyle: `@page { size: 80mm auto; margin: 0; } @media print { body { -webkit-print-color-adjust: exact; } }`
  });

  const handlePrintAll = useReactToPrint({
    contentRef: multiPrintRef,
    documentTitle: `Tickets_Multisucursal_${completedSalesList[0]?.multisucursal_id || 'POS'}`,
    pageStyle: `@page { size: 80mm auto; margin: 0; } @media print { body { -webkit-print-color-adjust: exact; } }`
  });

  const handleCreateQuickClient = async (e) => {
    e.preventDefault();
    const cleanName = newClientForm.nombre.trim();
    if (!cleanName) return toast.error('El nombre del cliente es obligatorio');

    const dupCliente = clientes.find((c) => {
      const sameName = (c.nombre || '').trim().toLowerCase() === cleanName.toLowerCase();
      const sameCed = newClientForm.cedula.trim() && (c.cedula || '').trim().toLowerCase() === newClientForm.cedula.trim().toLowerCase();
      return sameName || sameCed;
    });
    if (dupCliente) {
      toast(`El cliente "${dupCliente.nombre}" ya existe; fue seleccionado.`, { icon: 'ℹ️' });
      handleSelectCliente({ value: dupCliente.id, label: dupCliente.nombre });
      setIsNewClientModalOpen(false);
      setNewClientForm({ nombre: '', telefono1: '', cedula: '', direccion: '' });
      return;
    }

    const matchedEmp = findMatchingEmployeeForClient(
      { nombre: newClientForm.nombre, cedula: newClientForm.cedula },
      empleados
    );
    if (matchedEmp) {
      const existingCli = clientes.find(c => findMatchingEmployeeForClient(c, [matchedEmp]));
      toast('👤 Esta persona ya está registrada como empleado en RRHH y aparece automáticamente en la lista de clientes.', { icon: 'ℹ️', duration: 5000 });
      handleSelectCliente({
        value: existingCli ? existingCli.id : `EMP_${matchedEmp.id}`,
        label: existingCli ? existingCli.nombre : matchedEmp.nombre_completo
      });
      setIsNewClientModalOpen(false);
      setNewClientForm({ nombre: '', telefono1: '', cedula: '', direccion: '' });
      return;
    }

    try {
      const cliRef = push(ref(rtdb, 'clientes'));
      const newCli = {
        nombre: cleanName,
        telefono1: newClientForm.telefono1.trim(),
        cedula: newClientForm.cedula.trim(),
        direccion: newClientForm.direccion.trim(),
        limite_credito: 0,
        credito_habilitado: false,
        descuento_fijo: 0,
        tipo_cliente: 'Regular',
        fecha_registro: new Date().toISOString()
      };
      await set(cliRef, newCli);
      await logSystemAudit({
        modulo: 'Clientes',
        accion: 'CREAR_CLIENTE_RAPIDO',
        entidadId: cliRef.key,
        referencia: cleanName,
        sucursal,
        usuario: user?.nombre_completo || user?.usuario || 'Caja POS',
        resumen: `Cliente registrado desde POS: ${cleanName}.`
      }).catch(() => {});
      toast.success('Cliente registrado (Sin crédito hasta aprobación de gerencia)');
      const option = { value: cliRef.key, label: newCli.nombre };
      handleSelectCliente(option);
      setIsNewClientModalOpen(false);
      setNewClientForm({ nombre: '', telefono1: '', cedula: '', direccion: '' });
    } catch (err) {
      toast.error('Error al guardar cliente: ' + err.message);
    }
  };

  const handleInitiateCheckout = () => {
    if (loading) return;

    // Validar asignación de caja por gerencia
    if (!canOperatePOS) {
      return toast.error('⛔ Acceso denegado: Tu usuario no tiene asignada una Caja Registradora por la administración. No puedes facturar en el POS.', { duration: 5500 });
    }

    // Validar que la caja esté abierta en ESTA sucursal para poder facturar
    if (!activeTurno || (activeTurno.sucursal || 'SUC-01') !== (sucursal || 'SUC-01')) {
      toast.error('⚠️ La caja está cerrada en esta sucursal. Debe abrir turno de caja para registrar el fondo inicial antes de facturar.', { duration: 4500 });
      setIsCashOpenModalOpen(true);
      return;
    }

    if (cart.length === 0) return toast.error('El carrito está vacío');
    if (!selectedCliente) return toast.error('Seleccione un cliente');
    if (hasMechanicServiceInCart && !selectedMecanico) {
      return toast.error('Debe asignar un mecánico para los servicios de taller');
    }

    // Si es crédito empleado
    if (metodoPago === 'Crédito Empleado' && !empleadoVinculadoAlCliente) {
      return toast.error('Para facturar con Crédito a Empleado, el Cliente seleccionado debe ser un empleado activo.');
    }

    // Si el cobro es en efectivo, abrir modal interactivo para ingresar lo recibido y calcular el vuelto
    if (metodoPago === 'Efectivo') {
      setIsPaymentCashModalOpen(true);
      return;
    }

    // Para tarjeta, transferencia o crédito procesar directamente
    processSale();
  };

  const processSale = async (cashPaymentDetails = null) => {
    if (loading) return;

    // Validar asignación de caja por gerencia
    if (!canOperatePOS) {
      return toast.error('⛔ Acceso denegado: Tu usuario no tiene asignada una Caja Registradora por la administración. No puedes facturar en el POS.', { duration: 5500 });
    }

    // Validar que la caja esté abierta en ESTA sucursal para poder facturar
    if (!activeTurno || (activeTurno.sucursal || 'SUC-01') !== (sucursal || 'SUC-01')) {
      toast.error('⚠️ La caja está cerrada en esta sucursal. Debe abrir turno de caja para registrar el fondo inicial antes de facturar.', { duration: 4500 });
      setIsCashOpenModalOpen(true);
      return;
    }

    if (cart.length === 0) return toast.error('El carrito está vacío');
    if (!selectedCliente) return toast.error('Seleccione un cliente');
    if (hasMechanicServiceInCart && !selectedMecanico) {
      return toast.error('Debe asignar un mecánico para los servicios de taller');
    }

    // Si es crédito empleado
    if (metodoPago === 'Crédito Empleado' && !empleadoVinculadoAlCliente) {
      return toast.error('Para facturar con Crédito a Empleado, el Cliente seleccionado debe ser un empleado activo.');
    }

    // Si es crédito a cliente, VALIDAR PRIVILEGIOS DE GERENCIA + DEUDA ACTIVA EN CXC
    const targetClienteId = selectedCliente.value || 'MOSTRADOR';
    const clienteDataObj = clientes.find(c => c.id === targetClienteId);

    if (metodoPago === 'Crédito' && targetClienteId !== 'MOSTRADOR') {
      if (!clienteDataObj) return toast.error('Cliente no encontrado');

      if (!clienteDataObj.credito_habilitado) {
        return toast.error('Este cliente NO tiene crédito autorizado por gerencia.');
      }

      const limite = Number(clienteDataObj.limite_credito) || 0;
      if (limite <= 0) {
        return toast.error('El cliente tiene un límite de crédito de C$ 0.00. Solicite autorización de gerencia.');
      }

      // Calcular saldo pendiente actual en CxC con lectura FRESCA de RTDB para evitar doble crédito concurrente
      const freshCxcSnap = await get(ref(rtdb, 'cxc'));
      const liveCxcRows = freshCxcSnap.exists() ? Object.values(freshCxcSnap.val()) : cxcList;
      const deudaActualCliente = round2(
        liveCxcRows
          .filter(c => c && c.id_cliente === targetClienteId && c.estado !== 'Pagado' && Number(c.saldo_pendiente || 0) > 0)
          .reduce((acc, c) => acc + (Number(c.saldo_pendiente) || 0), 0)
      );

      const disponibleReal = round2(Math.max(0, limite - deudaActualCliente));

      if (round2(deudaActualCliente + total) > limite + 0.009) {
        return toast.error(
          `Crédito insuficiente: El cliente ya debe C$ ${deudaActualCliente.toFixed(2)} de un límite de C$ ${limite.toFixed(2)} (Disponible: C$ ${disponibleReal.toFixed(2)}). La factura actual es de C$ ${total.toFixed(2)}.`,
          { duration: 6000 }
        );
      }
    }

    setLoading(true);

    try {
      // Agrupar items por sucursal de origen
      const groupedBySucursal = {};
      cart.forEach(item => {
        const itemSuc = item.sucursal || sucursal;
        if (!groupedBySucursal[itemSuc]) groupedBySucursal[itemSuc] = [];
        groupedBySucursal[itemSuc].push(item);
      });

      const branchIds = Object.keys(groupedBySucursal);
      const isMulti = branchIds.length > 1;
      const multiVentaId = isMulti ? `MS-${Date.now().toString(36).toUpperCase()}` : null;
      const createdSales = [];

      // Nombre exacto y limpio del cliente
      const nombreFinalCliente = (targetClienteId !== 'MOSTRADOR' && clienteDataObj)
        ? clienteDataObj.nombre
        : (empleadoVinculadoAlCliente
          ? empleadoVinculadoAlCliente.nombre_completo
          : (selectedCliente.label && targetClienteId !== 'MOSTRADOR' ? selectedCliente.label : 'CLIENTE DE MOSTRADOR'));

      const cajeroResponsable = currentUserRealtime?.nombre_completo || user?.nombre_completo || user?.nombre || 'Caja POS';

      for (const branchId of branchIds) {
        const branchItems = groupedBySucursal[branchId];
        const branchSubtotal = branchItems.reduce((sum, item) => sum + getItemGrossSubtotal(item), 0);
        const branchDescuento = branchItems.reduce((sum, item) => sum + getItemDiscount(item), 0);
        const branchTotal = Math.max(0, branchSubtotal - branchDescuento);

        const branchSubtotalProductos = branchItems
          .filter(i => i.type !== 'servicio')
          .reduce((sum, item) => sum + (getItemGrossSubtotal(item) - getItemDiscount(item)), 0);
        const branchSubtotalServicios = branchItems
          .filter(i => i.type === 'servicio')
          .reduce((sum, item) => sum + (getItemGrossSubtotal(item) - getItemDiscount(item)), 0);
        const serviciosConMecanico = branchItems.filter(itemRequiresMechanic);
        const branchSubtotalServiciosTaller = serviciosConMecanico
          .reduce((sum, item) => sum + (getItemGrossSubtotal(item) - getItemDiscount(item)), 0);

        // PASO 1: Descontar stock atómicamente verificando concurrencia y política de venta negativa ANTES de emitir factura
        const deductedItemsRollback = [];
        const stockResultsMap = {};

        try {
          for (const item of branchItems) {
            if (item.type !== 'servicio') {
              const prodCatalogObj = products.find(p => p.id === item.id) || item;
              const allowsNegative = canSellNegative(prodCatalogObj, politicasInventario);
              const qtyToDeduct = Math.round((Number(item.qty) || 0) * 1000) / 1000;
              const invProdRef = ref(rtdb, `inventario/${branchId}/${item.id}/stock_actual`);

              let stockBefore = 0;
              const txResult = await runTransaction(invProdRef, (currentStock) => {
                const cur = Number(currentStock) || 0;
                if (!allowsNegative && (cur - qtyToDeduct) < -0.0001) {
                  return; // Aborta la transacción si otro cajero agotó el stock un milisegundo antes
                }
                stockBefore = cur;
                return Math.round((cur - qtyToDeduct) * 1000) / 1000;
              });

              if (!txResult.committed) {
                throw new Error(`Stock insuficiente en tiempo real para "${item.name}". Otro usuario acaba de agotar las existencias disponibles.`);
              }

              const stockAfter = Math.round((Number(txResult.snapshot.val()) || 0) * 1000) / 1000;
              stockBefore = Math.round((stockAfter + qtyToDeduct) * 1000) / 1000;
              deductedItemsRollback.push({ branchId, prodId: item.id, qty: qtyToDeduct });
              stockResultsMap[item.id] = { stockBefore, stockAfter };
            }
          }
        } catch (stockErr) {
          // Si algún ítem falló por colisión de stock, revertir los ítems previos de este carrito
          for (const rb of deductedItemsRollback) {
            await runTransaction(ref(rtdb, `inventario/${rb.branchId}/${rb.prodId}/stock_actual`), (cur) => {
              return Math.round(((Number(cur) || 0) + rb.qty) * 1000) / 1000;
            });
          }
          throw stockErr;
        }

        // PASO 2: Obtener número secuencial atómico desde `configuracion/consecutivos/ventas`
        const branchObj = sucursalesList.find(s => s.id === branchId);
        const { codigoFormateado: humanId } = await consumeNextConsecutiveAtomic('ventas', branchObj);

        const saleId = push(ref(rtdb, 'ventas')).key;
        const fechaVentaIso = new Date().toISOString();
        const empleadoDeudorFinal = metodoPago === 'Crédito Empleado' ? empleadoVinculadoAlCliente : null;
        const nombreEmpleadoDeudor = empleadoDeudorFinal ? empleadoDeudorFinal.nombre_completo : null;
        const resolvedNombreCliente = empleadoDeudorFinal
          ? empleadoDeudorFinal.nombre_completo
          : nombreFinalCliente;

        const selectedBankObj = (metodoPago === 'Tarjeta' || metodoPago === 'Transferencia')
          ? (cuentasBancarias.find(c => c.estado !== 'Inactiva' && c.id === cuentaBancariaId) ||
              cuentasBancarias.find(c =>
                c.estado !== 'Inactiva' && (
                  (metodoPago === 'Tarjeta' && c.recibir_tarjetas_pos) ||
                  (metodoPago === 'Transferencia' && c.recibir_transferencias_pos)
                ) && (c.sucursal === 'Todas' || c.sucursal === branchId)
              ) ||
              cuentasBancarias.find(c =>
                c.estado !== 'Inactiva' && (
                  (metodoPago === 'Tarjeta' && c.recibir_tarjetas_pos) ||
                  (metodoPago === 'Transferencia' && c.recibir_transferencias_pos)
                )
              ) || null)
          : null;

        const newSale = {
          id: saleId,
          numero_factura: humanId,
          id_turno: activeTurno?.id || null,
          numero_turno: activeTurno?.numero_turno || null,
          id_caja: activeTurno?.id_caja || userAssignedCaja?.id || 'CAJA-01',
          codigo_caja: activeTurno?.codigo_caja || userAssignedCaja?.codigo || 'CAJA-01',
          nombre_caja: activeTurno?.nombre_caja || userAssignedCaja?.nombre || 'Caja Mostrador',
          fecha: fechaVentaIso,
          sucursal: branchId,
          sucursal_nombre: getBranchName(branchId, sucursalesList),
          id_sucursal_operativa: sucursal,
          sucursal_operativa_nombre: getBranchName(sucursal, sucursalesList),
          id_cliente: targetClienteId,
          nombre_cliente: resolvedNombreCliente,
          cajero: cajeroResponsable,
          metodo_pago: metodoPago,
          id_cuenta_bancaria: selectedBankObj ? selectedBankObj.id : null,
          nombre_cuenta_bancaria: selectedBankObj ? selectedBankObj.alias : null,
          referencia_bancaria: (metodoPago === 'Tarjeta' || metodoPago === 'Transferencia') ? (referenciaBancaria.trim() || null) : null,
          moneda: monedaFactura || 'NIO',
          tasa_cambio: tipoCambio,
          total_usd: Number((branchTotal / tipoCambio).toFixed(2)),
          monto_recibido: cashPaymentDetails ? cashPaymentDetails.montoRecibido : (metodoPago === 'Efectivo' ? branchTotal : null),
          cambio: cashPaymentDetails ? cashPaymentDetails.cambio : 0,
          pago_en_dolares: cashPaymentDetails ? Boolean(cashPaymentDetails.pagoEnDolares) : false,
          monto_recibido_usd: cashPaymentDetails ? cashPaymentDetails.montoRecibidoUsd : null,
          regimen_fiscal: 'Cuota Fija (Exento de IVA a consumidor final)',
          id_mecanico: serviciosConMecanico.length > 0 && selectedMecanico ? selectedMecanico.value : null,
          nombre_mecanico: serviciosConMecanico.length > 0 && selectedMecanico ? selectedMecanico.label : null,
          empleado_deudor: empleadoDeudorFinal ? empleadoDeudorFinal.id : null,
          nombre_empleado_deudor: nombreEmpleadoDeudor,
          subtotal_bruto: branchSubtotal,
          descuento_total: branchDescuento,
          total: branchTotal,
          total_productos: branchSubtotalProductos,
          total_servicios: branchSubtotalServicios,
          total_servicios_taller: branchSubtotalServiciosTaller,
          regalia: (!descuentoEval.aplica && descuentoEval.regalia) ? descuentoEval.regalia : null,
          multisucursal_id: multiVentaId,
          multisucursal_total_operacion: total,
          multisucursal_sucursales: branchIds,
          estado: 'Completado',
          mercancia_pendiente: Boolean(mercanciaQuedaPendiente),
          codigo_entrega: mercanciaQuedaPendiente ? `ENT-${humanId}` : null,
          items: branchItems.map(item => {
            const finalDesc = getItemDiscount(item);
            const finalPercent = getItemDiscountPercent(item);
            const grossItem = getItemGrossSubtotal(item);
            const isPhysical = item.type !== 'servicio';
            
            let qtyPendiente = 0;
            let qtyEntregadaInicial = item.qty;

            if (mercanciaQuedaPendiente && isPhysical) {
              if (custodiaModalidad === 'parcial') {
                const iKey = getItemKey(item);
                const rawVal = custodiaCantidades[iKey] !== undefined ? custodiaCantidades[iKey] : custodiaCantidades[item.id];
                const userPnd = rawVal !== undefined ? Number(rawVal) : item.qty;
                qtyPendiente = Math.min(item.qty, Math.max(0, userPnd));
                qtyEntregadaInicial = Math.max(0, Math.round((item.qty - qtyPendiente) * 1000) / 1000);
              } else {
                qtyPendiente = item.qty;
                qtyEntregadaInicial = 0;
              }
            }

            return {
              id_producto: item.id,
              type: item.type || 'producto',
              requiere_mecanico: item.type === 'servicio' ? item.requiere_mecanico !== false : false,
              name: item.name,
              detalle_servicio: item.type === 'servicio' ? (item.detalle_servicio || '') : '',
              codigo_visible: item.codigo_visible || item.sku || null,
              cantidad: item.qty,
              precio_unitario: (item.es_venta_granel && item.qty > 0)
                ? Number((grossItem / item.qty).toFixed(2))
                : item.price,
              precio_base_catalogo: Number(item.price || 0),
              cost: isPhysical ? Math.max(0, Number(item.cost ?? rawProducts.find(p => p.id === item.id)?.cost ?? 0)) : 0,
              unidad_medida: item.unidad_medida || (item.es_venta_granel ? (item.unidad_granel || 'Litro') : ''),
              es_venta_granel: Boolean(item.es_venta_granel),
              unidad_granel: item.es_venta_granel ? (item.unidad_granel || 'Litro') : '',
              ajuste_granel: item.es_venta_granel ? Number(item.ajuste_granel || 0) : 0,
              subtotal_bruto: grossItem,
              descuento: finalDesc,
              descuento_porcentaje: finalPercent,
              subtotal: Number((grossItem - finalDesc).toFixed(2)),
              sucursal: branchId,
              cantidad_pendiente: qtyPendiente,
              cantidad_entregada_inicial: qtyEntregadaInicial
            };
          })
        };

        // Preparar paquete Multi-Path Update para que todos los documentos vinculados se escriban de forma 100% ATÓMICA
        const atomicBatch = {
          [`ventas/${saleId}`]: newSale
        };

        let createdPendingPayload = null;
        if (mercanciaQuedaPendiente) {
          const pendingKey = push(ref(rtdb, 'pendientes_entrega')).key;
          const pendingItems = newSale.items
            .filter(it => it.type !== 'servicio')
            .map(it => ({
              id_producto: it.id_producto,
              codigo_visible: it.codigo_visible || it.id_producto,
              nombre: it.name,
              precio_unitario: it.precio_unitario,
              cantidad_total: it.cantidad,
              cantidad_entregada: it.cantidad_entregada_inicial || 0,
              cantidad_pendiente: it.cantidad_pendiente !== undefined ? it.cantidad_pendiente : it.cantidad
            }));

          const totalPendiente = pendingItems.reduce((acc, it) => acc + it.cantidad_pendiente, 0);
          const totalEntregadoInicial = pendingItems.reduce((acc, it) => acc + it.cantidad_entregada, 0);

          const initialDispatch = totalEntregadoInicial > 0 ? [{
            id_despacho: `DSP-ENT-${humanId}-0`,
            fecha: fechaVentaIso,
            despachado_por: cajeroResponsable,
            recibido_por: nombreFinalCliente,
            cedula_recibe: clienteDataObj?.cedula || clienteDataObj?.identificacion || empleadoVinculadoAlCliente?.cedula || '',
            observaciones: 'Entrega inicial en mostrador al momento de facturar',
            items_despachados: pendingItems.filter(it => it.cantidad_entregada > 0).map(it => ({
              id_producto: it.id_producto,
              codigo_visible: it.codigo_visible,
              nombre: it.nombre,
              cantidad_despachada: it.cantidad_entregada,
              saldo_pendiente: it.cantidad_pendiente
            }))
          }] : [];

          createdPendingPayload = {
            id: pendingKey,
            codigo_visible: `ENT-${humanId}`,
            fecha_creacion: fechaVentaIso,
            id_venta: saleId,
            id_venta_origen: humanId,
            numero_factura: humanId,
            id_cliente: targetClienteId,
            cliente_nombre: nombreFinalCliente,
            cliente_telefono: clienteDataObj?.telefono1 || empleadoVinculadoAlCliente?.telefono || '',
            cliente_identificacion: clienteDataObj?.cedula || clienteDataObj?.identificacion || empleadoVinculadoAlCliente?.cedula || '',
            sucursal: branchId,
            motivo: totalEntregadoInicial > 0 
              ? 'Entrega parcial en mostrador; saldo en custodia para retiro/montaje posterior'
              : 'Mercancía pagada en Caja POS en custodia para retiro/montaje posterior',
            estado: totalPendiente === 0 ? 'Entregado' : (totalEntregadoInicial > 0 ? 'Parcial' : 'Pendiente'),
            items: pendingItems,
            historial_despachos: initialDispatch,
            usuario_registro: cajeroResponsable
          };
          atomicBatch[`pendientes_entrega/${pendingKey}`] = createdPendingPayload;
        }

        // PASO 3: Si el cobro es con Tarjeta o Transferencia, acreditar en la cuenta bancaria seleccionada o vinculada
        let bankRollbackSale = null;
        if (metodoPago === 'Tarjeta' || metodoPago === 'Transferencia') {
          const cuentaDestino = selectedBankObj;

          if (cuentaDestino) {
            const bRef = ref(rtdb, `cuentas_bancarias/${cuentaDestino.id}/saldo_actual`);
            const txBank = await runTransaction(bRef, (cur) => {
              return round2((Number(cur) || 0) + branchTotal);
            });
            bankRollbackSale = { ref: bRef, amount: branchTotal };
            const saldoPost = round2(txBank.snapshot.val() || branchTotal);
            const saldoAnt = round2(saldoPost - branchTotal);

            const movBancKey = push(ref(rtdb, 'movimientos_bancarios')).key;
            atomicBatch[`movimientos_bancarios/${movBancKey}`] = {
              id_venta: saleId,
              id_cuenta: cuentaDestino.id,
              nombre_cuenta: cuentaDestino.alias,
              banco: cuentaDestino.banco,
              moneda: cuentaDestino.moneda,
              fecha: fechaVentaIso,
              tipo: 'Ingreso',
              razon_movimiento: metodoPago === 'Tarjeta' ? 'Venta POS (Tarjeta)' : 'Venta POS (Transferencia)',
              concepto: `Factura ${humanId} - ${nombreFinalCliente}`,
              monto: branchTotal,
              referencia_bancaria: referenciaBancaria.trim() || humanId,
              comprobante_relacionado: humanId,
              saldo_anterior: saldoAnt,
              saldo_posterior: saldoPost,
              beneficiario_o_depositante: nombreFinalCliente,
              usuario: cajeroResponsable,
              sucursal: branchId,
              notas: `Cobro procesado en Caja POS (${getBranchName(branchId)}) con método ${metodoPago}`
            };
          }
        }

        // PASO 4: Si es crédito a cliente, incluir Cuenta por Cobrar (CxC) en el paquete atómico
        if (metodoPago === 'Crédito' && targetClienteId !== 'MOSTRADOR') {
          const cxcKey = push(ref(rtdb, 'cxc')).key;
          const fechaVence = new Date();
          fechaVence.setDate(fechaVence.getDate() + 30);

          atomicBatch[`cxc/${cxcKey}`] = {
            id_cliente: targetClienteId,
            nombre_cliente: nombreFinalCliente,
            id_factura: saleId,
            numero_factura: humanId,
            concepto: branchItems.map(i => `${i.qty}x ${i.name}${i.detalle_servicio ? ` (${i.detalle_servicio})` : ''}`).join(', '),
            fecha_emision: fechaVentaIso,
            fecha_vencimiento: fechaVence.toISOString(),
            monto_total: branchTotal,
            saldo_pendiente: branchTotal,
            sucursal: branchId,
            multisucursal_id: multiVentaId,
            estado: 'Pendiente'
          };
        }

        // PASO 5: Si es crédito a empleado, incluir deuda en RRHH en el paquete atómico
        if (metodoPago === 'Crédito Empleado' && empleadoDeudorFinal) {
          const deudaKey = push(ref(rtdb, 'deudas_empleados')).key;
          atomicBatch[`deudas_empleados/${deudaKey}`] = {
            id_factura: saleId,
            numero_factura: humanId,
            id_empleado: empleadoDeudorFinal.id,
            nombre_empleado: empleadoDeudorFinal.nombre_completo,
            tipo: 'Crédito',
            motivo: `Compra interna - Factura ${humanId} (${getBranchName(branchId)})`,
            items_resumen: branchItems.map(i => `${i.qty}x ${i.name}${i.detalle_servicio ? ` (${i.detalle_servicio})` : ''}`).join(', '),
            monto_total: branchTotal,
            saldo_pendiente: branchTotal,
            cuota_por_pago: branchTotal,
            fecha_creacion: fechaVentaIso,
            sucursal: branchId,
            desembolso_origen: 'sin_desembolso',
            desembolso_etiqueta: `Crédito POS (${humanId})`,
            desembolso_registrado: false,
            estado: 'Activo'
          };
        }

        // PASO 6: Si hay servicios que requieren mecánico en esta sucursal, incluir Orden de Trabajo en el paquete atómico
        if (serviciosConMecanico.length > 0 && selectedMecanico) {
          const otKey = push(ref(rtdb, 'ordenes_trabajo')).key;
          const totalServicios = branchSubtotalServiciosTaller;
          const repuestosOT = isMulti
            ? cart.filter(item => item.type !== 'servicio').map(r => ({
                id_producto: r.id,
                codigo_visible: r.codigo_visible || r.sku || null,
                nombre: r.name + (r.sucursal && r.sucursal !== branchId ? ` [${getBranchShort(r.sucursal)}]` : ''),
                cantidad: r.qty,
                sucursal: r.sucursal || branchId
              }))
            : branchItems
                .filter(item => item.type !== 'servicio')
                .map(r => ({
                  id_producto: r.id,
                  codigo_visible: r.codigo_visible || r.sku || null,
                  nombre: r.name,
                  cantidad: r.qty
                }));

          atomicBatch[`ordenes_trabajo/${otKey}`] = {
            id_factura: saleId,
            numero_factura: humanId,
            fecha_creacion: fechaVentaIso,
            id_cliente: targetClienteId,
            nombre_cliente: nombreFinalCliente,
            id_mecanico: selectedMecanico.value,
            nombre_mecanico: selectedMecanico.label,
            sucursal: branchId,
            estado: 'Pendiente',
            servicios: serviciosConMecanico.map(s => ({
              id_servicio: s.id,
              nombre: s.name,
              detalle_servicio: s.detalle_servicio || '',
              cantidad: s.qty,
              subtotal: getItemGrossSubtotal(s) - getItemDiscount(s)
            })),
            total_servicios: totalServicios,
            comision_mecanico_porcentaje: selectedMecanico.comision || 50,
            comision_mecanico_monto: totalServicios * ((selectedMecanico.comision || 50) / 100),
            repuestos: repuestosOT,
            tiene_cambio_piezas: repuestosOT.length > 0,
            tipo_trabajo: repuestosOT.length > 0 ? 'Servicio con Cambio de Piezas' : 'Solo Revisión / Mano de Obra (Sin cambio de piezas)'
          };
        }

        // PASO 7: Incluir registros de Kardex con los saldos exactos retornados por la transacción
        for (const item of branchItems) {
          if (item.type !== 'servicio') {
            const kardexKey = push(ref(rtdb, 'kardex')).key;
            const { stockBefore, stockAfter } = stockResultsMap[item.id] || { stockBefore: 0, stockAfter: 0 };

            atomicBatch[`kardex/${kardexKey}`] = {
              fecha: fechaVentaIso,
              id_sucursal: branchId,
              id_producto: item.id,
              nombre_producto: item.name,
              tipo_movimiento: stockAfter < 0 ? 'Salida por Venta (En Negativo)' : 'Salida por Venta',
              cantidad: item.qty,
              id_referencia: humanId,
              stock_anterior: stockBefore,
              stock_nuevo: stockAfter,
              usuario: cajeroResponsable
            };
          }
        }

        // Ejecutar todas las escrituras de la factura en un solo bloque atómico (con rollback compensatorio si falla)
        try {
          await update(ref(rtdb), atomicBatch);
        } catch (batchErr) {
          for (const rb of deductedItemsRollback) {
            await runTransaction(ref(rtdb, `inventario/${rb.branchId}/${rb.prodId}/stock_actual`), (cur) => {
              return Math.round(((Number(cur) || 0) + rb.qty) * 1000) / 1000;
            }).catch(() => {});
          }
          if (bankRollbackSale) {
            await runTransaction(bankRollbackSale.ref, (cur) => {
              return round2((Number(cur) || 0) - bankRollbackSale.amount);
            }).catch(() => {});
          }
          throw batchErr;
        }

        if (createdPendingPayload) {
          notifyMovementByEmail({
            evento: 'ordenes_entrega',
            titulo: `Mercancía en Custodia / Pendiente de Retiro`,
            folio: createdPendingPayload.codigo_visible,
            sucursal: getBranchName(branchId, sucursalesList),
            usuario: cajeroResponsable,
            clienteOProveedor: nombreFinalCliente,
            resumen: `Factura ${humanId} emitida con ${createdPendingPayload.items.length} artículo(s) en custodia (${createdPendingPayload.estado}).`,
            items: createdPendingPayload.items.map((it) => ({
              nombre: `${it.codigo_visible || ''} ${it.nombre || ''}`.trim(),
              cantidad: it.cantidad_total
            }))
          });
        }

        // PASO 8: Actualizar atómicamente los acumuladores del turno de caja activo
        if (activeTurno?.id) {
          const mpNorm = normalizePaymentMethod(metodoPago);
          await runTransaction(ref(rtdb, `turnos_caja/${activeTurno.id}`), (turnoData) => {
            if (!turnoData) return turnoData;
            if (mpNorm === 'Efectivo') {
              turnoData.total_ventas_efectivo = round2((Number(turnoData.total_ventas_efectivo) || 0) + branchTotal);
            } else if (mpNorm === 'Tarjeta') {
              turnoData.total_ventas_tarjeta = round2((Number(turnoData.total_ventas_tarjeta) || 0) + branchTotal);
            } else if (mpNorm === 'Transferencia') {
              turnoData.total_ventas_transferencia = round2((Number(turnoData.total_ventas_transferencia) || 0) + branchTotal);
            } else if (mpNorm === 'Crédito' || mpNorm === 'Crédito Empleado') {
              turnoData.total_ventas_credito = round2((Number(turnoData.total_ventas_credito) || 0) + branchTotal);
            }
            turnoData.total_ventas_productos = round2((Number(turnoData.total_ventas_productos) || 0) + branchSubtotalProductos);
            turnoData.total_ventas_servicios = round2((Number(turnoData.total_ventas_servicios) || 0) + branchSubtotalServicios);
            return turnoData;
          });
        }

        createdSales.push(newSale);

        // Notificación por correo de venta/salida (no bloqueante)
        notifyMovementByEmail({
          evento: 'salidas',
          titulo: `Venta / Salida POS (${metodoPago})`,
          folio: humanId,
          sucursal: getBranchName(branchId, sucursalesList),
          usuario: cajeroResponsable,
          clienteOProveedor: nombreFinalCliente,
          monto: branchTotal,
          resumen: `Factura ${humanId} emitida desde ${getBranchName(sucursal, sucursalesList)} (${activeTurno?.codigo_caja || 'Caja'}). Método: ${metodoPago}.`,
          items: branchItems.map((it) => ({
            nombre: `${it.name}${it.detalle_servicio ? ` (${it.detalle_servicio})` : ''}`,
            cantidad: it.qty,
            subtotal: getItemGrossSubtotal(it) - getItemDiscount(it)
          }))
        });
      }

      if (isMulti) {
        toast.success(`✨ Venta multisucursal procesada: Se emitieron ${createdSales.length} facturas independientes (${createdSales.map(s => s.numero_factura).join(', ')})`, { duration: 6000 });
      } else {
        toast.success(`Factura ${createdSales[0].numero_factura} procesada exitosamente`);
      }

      setCompletedSalesList(createdSales);
      setCompletedSale(createdSales[0]);
      closeTab(activeTabId, { stopPropagation: () => {} });

    } catch (error) {
      toast.error('Error al procesar la venta: ' + error.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="w-full animate-in fade-in duration-300">
      
      {/* VISTA 1: CAJA SIN TURNO ACTIVO (BLOQUEADA O CERRADA) */}
      {!activeTurno ? (
        <div className="max-w-4xl mx-auto space-y-5">
          
          {/* BARRA SUPERIOR CAJA & SUCURSAL */}
          <div className="bg-white p-4 sm:p-5 rounded-2xl shadow-sm flex items-center justify-between border border-gray-100">
            <h1 className="text-xl font-black text-gray-800 flex items-center gap-2">
              <ShoppingCart className="text-blue-600" size={24} />
              Caja POS
            </h1>
            <div className="flex items-center gap-1.5 px-3 py-1.5 bg-gray-100 border border-gray-200 rounded-lg text-xs font-bold text-gray-700 shadow-inner" title="Para cambiar de sede use el botón 'Cambiar' del menú lateral">
              <span className="text-gray-400">📍 Sede de trabajo:</span>
              <span className="text-blue-700 font-extrabold">{getBranchName(sucursal, sucursalesList)}</span>
            </div>
          </div>

          {/* SUB-VISTA A: ACCESO BLOQUEADO (SIN CAJA ASIGNADA O DISPONIBLE) */}
          {!canOperatePOS ? (
            <div className="bg-white rounded-3xl p-6 sm:p-10 shadow-sm border border-red-100 text-center space-y-6 animate-in fade-in duration-300">
              <div className="w-16 h-16 sm:w-20 sm:h-20 bg-red-50 text-red-600 rounded-3xl flex items-center justify-center mx-auto border border-red-100 shadow-inner">
                <ShieldAlert size={40} />
              </div>

              <div className="space-y-2">
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-red-50 text-red-700 text-xs font-bold border border-red-200">
                  <span>🔒 Facturación Deshabilitada</span>
                  <span>•</span>
                  <span>Políticas de Empresa</span>
                </div>
                <h2 className="text-xl sm:text-2xl font-black text-gray-900">
                  Sin Caja Registradora Asignada o Disponible
                </h2>
                <p className="text-xs sm:text-sm text-gray-600 max-w-xl mx-auto leading-relaxed">
                  Por políticas de protección a la integridad del personal, <strong>no es posible facturar ni abrir turnos en cajas asignadas a otros colaboradores</strong> para evitar alteraciones en sus arqueos o descuadres de dinero.
                </p>
              </div>

              {/* Ficha Informativa del Usuario y Sucursal */}
              <div className="bg-gray-50 rounded-2xl p-4 text-xs text-gray-600 grid grid-cols-1 sm:grid-cols-3 gap-3 border border-gray-200/80 text-left">
                <div>
                  <span className="text-gray-400 block uppercase font-bold text-[10px]">Usuario Actual</span>
                  <span className="font-extrabold text-gray-800 text-sm truncate block">{currentUserRealtime?.nombre_completo || user?.nombre_completo || 'Usuario'}</span>
                </div>
                <div>
                  <span className="text-gray-400 block uppercase font-bold text-[10px]">Rol de Sistema</span>
                  <span className="font-bold text-gray-700 block">{currentUserRealtime?.rol || user?.rol || 'Empleado'}</span>
                </div>
                <div>
                  <span className="text-gray-400 block uppercase font-bold text-[10px]">Sede / Sucursal</span>
                  <span className="font-bold text-blue-700 block">{getBranchName(sucursal, sucursalesList)}</span>
                </div>
              </div>

              {otherBranchOpenTurnos.length > 0 && (
                <div className="max-w-lg mx-auto bg-blue-50 border border-blue-200 rounded-2xl p-3 text-left text-xs text-blue-900 flex items-start gap-2.5">
                  <Store size={16} className="text-blue-600 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="font-bold">
                      Tienes {otherBranchOpenTurnos.length === 1 ? 'otro turno abierto' : `${otherBranchOpenTurnos.length} turnos abiertos`} en otra sucursal:
                    </p>
                    <ul className="space-y-0.5 font-mono text-[11px] text-blue-800">
                      {otherBranchOpenTurnos.map((ot) => (
                        <li key={ot.id}>
                          • <strong>{ot.numero_turno || ot.id}</strong> — {getBranchName(ot.sucursal || 'SUC-01', sucursalesList)} ({ot.codigo_caja || ot.id_caja})
                        </li>
                      ))}
                    </ul>
                    <p className="text-[11px] text-blue-700">
                      Cada sucursal maneja su propio turno y arqueo independiente. Abrir aquí no afecta ni mezcla el efectivo de la otra sede.
                    </p>
                  </div>
                </div>
              )}

              {/* Instrucción clara según rol */}
              <div className="p-4 sm:p-5 rounded-2xl bg-amber-50/90 border border-amber-200 text-amber-900 text-xs sm:text-sm text-left leading-relaxed">
                {isSuperAdmin ? (
                  <div className="space-y-1.5">
                    <p className="font-black flex items-center gap-1.5 text-amber-950">
                      <span>⚙️ Indicación para SuperAdministrador:</span>
                    </p>
                    <p>
                      Todas las cajas registradoras de esta sucursal están asignadas a colaboradores específicos. Para que puedas facturar como administrador sin interferir en los arqueos del personal, debes <strong>asignarte una caja</strong> en el módulo de <strong>Personal (RRHH)</strong> o registrar una <strong>caja nueva e independiente</strong> para tu uso exclusivo en <strong>Catálogos &gt; Cajas</strong>.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <p className="font-black flex items-center gap-1.5 text-amber-950">
                      <span>ℹ️ Indicación para el Personal:</span>
                    </p>
                    <p>
                      Tu usuario no cuenta con una caja registradora asignada en esta sucursal. Comunícate con la administración o gerencia para que se te asigne un terminal de cobro en el sistema.
                    </p>
                  </div>
                )}
              </div>
            </div>
          ) : (
            /* SUB-VISTA B: CAJA ASIGNADA/DISPONIBLE PERO CERRADA (REQUISITO: ABRIR TURNO) */
            <div className="bg-white rounded-3xl p-6 sm:p-10 shadow-sm border border-amber-100 text-center space-y-6 animate-in fade-in duration-300">
              <div className="w-16 h-16 sm:w-20 sm:h-20 bg-amber-50 text-amber-600 rounded-3xl flex items-center justify-center mx-auto border border-amber-100 shadow-inner">
                <Store size={40} />
              </div>

              <div className="space-y-2">
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-50 text-amber-700 text-xs font-bold border border-amber-200">
                  <span>⚠️ Caja Cerrada</span>
                  <span>•</span>
                  <span>Apertura Requerida</span>
                </div>
                <h2 className="text-xl sm:text-2xl font-black text-gray-900">
                  Apertura de Turno Requerida para Facturar
                </h2>
                <p className="text-xs sm:text-sm text-gray-600 max-w-xl mx-auto leading-relaxed">
                  Para habilitar la selección de clientes, búsqueda de productos y emisión de facturas, debes registrar el fondo inicial e iniciar formalmente tu turno de caja.
                </p>
              </div>

              {/* Ficha de la Caja Operable */}
              <div className="bg-gray-50 rounded-2xl p-4 text-xs text-gray-600 grid grid-cols-1 sm:grid-cols-3 gap-3 border border-gray-200/80 text-left">
                <div>
                  <span className="text-gray-400 block uppercase font-bold text-[10px]">Caja Asignada / Operable</span>
                  <span className="font-extrabold text-gray-800 text-sm truncate block">
                    {userAssignedCaja 
                      ? `${userAssignedCaja.codigo} - ${userAssignedCaja.nombre}` 
                      : (myOperableCajas[0] ? `${myOperableCajas[0].codigo} - ${myOperableCajas[0].nombre} (Caja Libre)` : 'Caja Principal')}
                  </span>
                </div>
                <div>
                  <span className="text-gray-400 block uppercase font-bold text-[10px]">Cajero Responsable</span>
                  <span className="font-bold text-gray-700 truncate block">{currentUserRealtime?.nombre_completo || user?.nombre_completo || 'Cajero'}</span>
                </div>
                <div>
                  <span className="text-gray-400 block uppercase font-bold text-[10px]">Sede / Sucursal</span>
                  <span className="font-bold text-blue-700 block">{getBranchName(sucursal, sucursalesList)}</span>
                </div>
              </div>

              {otherBranchOpenTurnos.length > 0 && (
                <div className="max-w-lg mx-auto bg-blue-50 border border-blue-200 rounded-2xl p-3 text-left text-xs text-blue-900 flex items-start gap-2.5">
                  <Store size={16} className="text-blue-600 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="font-bold">
                      Tienes {otherBranchOpenTurnos.length === 1 ? 'otro turno abierto' : `${otherBranchOpenTurnos.length} turnos abiertos`} en otra sucursal:
                    </p>
                    <ul className="space-y-0.5 font-mono text-[11px] text-blue-800">
                      {otherBranchOpenTurnos.map((ot) => (
                        <li key={ot.id}>
                          • <strong>{ot.numero_turno || ot.id}</strong> — {getBranchName(ot.sucursal || 'SUC-01', sucursalesList)} ({ot.codigo_caja || ot.id_caja})
                        </li>
                      ))}
                    </ul>
                    <p className="text-[11px] text-blue-700">
                      Cada sucursal maneja su propio turno y arqueo independiente. Abrir aquí no afecta ni mezcla el efectivo de la otra sede.
                    </p>
                  </div>
                </div>
              )}

              {/* Botones de Apertura y Arqueo Previo */}
              <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setIsMoneyCounterOpen(true)}
                  className="w-full sm:w-auto px-5 py-3.5 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-2xl text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition-all active:scale-95"
                  title="Contador de billetes y monedas"
                >
                  <Calculator size={18} className="text-gray-500" />
                  Contador de Dinero
                </button>

                <button
                  type="button"
                  onClick={() => setIsCashOpenModalOpen(true)}
                  className="w-full sm:w-auto px-7 py-3.5 bg-amber-600 hover:bg-amber-700 text-white rounded-2xl text-xs sm:text-sm font-black flex items-center justify-center gap-2 shadow-lg shadow-amber-200 transition-all active:scale-95"
                >
                  <LockOpen size={20} />
                  Abrir Caja (Iniciar Turno)
                </button>
              </div>

              <p className="text-[11px] text-gray-400 italic">
                * El fondo inicial y todos los cobros de la jornada quedarán asentados bajo tu usuario para el arqueo y cuadre de cierre.
              </p>
            </div>
          )}

        </div>
      ) : (
        /* VISTA 2: CAJA ABIERTA CON TURNO ACTIVO (FACTURACIÓN HABILITADA) */
        <div className="w-full space-y-2">
          {/* CONTROLES DE CAJA PORTALADOS EN LA BARRA SUPERIOR FIJA (SIEMPRE VISIBLES AL HACER SCROLL) */}
          {topbarSlot && createPortal(
            <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
              {/* Pill Turno Activo */}
              <div className="relative shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setShowTurnoInfo((prev) => !prev);
                    setIsPosMenuOpen(false);
                  }}
                  className="inline-flex items-center gap-1.5 px-2 sm:px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-black transition-colors cursor-pointer whitespace-nowrap"
                  title="Ver detalles del turno activo"
                >
                  <span className="relative flex h-2 w-2 shrink-0">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-200 opacity-75"></span>
                    <span className="relative inline-flex rounded-full h-2 w-2 bg-white"></span>
                  </span>
                  <span>{activeTurno.codigo_caja || userAssignedCaja?.codigo || 'CAJA'}</span>
                  <span className="hidden sm:inline">· {activeTurno.numero_turno}</span>
                  <ChevronDown size={12} className="opacity-80" />
                </button>

                {showTurnoInfo && (
                  <>
                    <div className="fixed inset-0 z-40" onClick={() => setShowTurnoInfo(false)} />
                    <div className="absolute left-0 top-full mt-2 w-72 bg-white border border-gray-200 rounded-2xl shadow-2xl p-3.5 z-50 text-xs space-y-2">
                      <div className="flex items-center justify-between border-b border-gray-100 pb-2">
                        <span className="font-black text-emerald-700 flex items-center gap-1.5">
                          <Store size={14} /> Turno Activo
                        </span>
                        <span className="text-[10px] font-black bg-blue-50 text-blue-700 px-2 py-0.5 rounded-full border border-blue-200">
                          Cuota Fija · 0% IVA
                        </span>
                      </div>
                      <div className="space-y-1 text-gray-600">
                        <div className="flex justify-between gap-2"><span className="text-gray-400">Turno:</span><strong className="text-gray-800">{activeTurno.numero_turno}</strong></div>
                        <div className="flex justify-between gap-2"><span className="text-gray-400">Sede:</span><strong className="text-blue-700 text-right">{getBranchName(activeTurno.sucursal || sucursal, sucursalesList)}</strong></div>
                        <div className="flex justify-between gap-2"><span className="text-gray-400">Terminal:</span><strong className="text-gray-800 text-right">{activeTurno.nombre_caja || userAssignedCaja?.nombre || 'Caja Principal'}</strong></div>
                        <div className="flex justify-between gap-2"><span className="text-gray-400">Cajero:</span><strong className="text-gray-800 text-right">{activeTurno.cajero_nombre}</strong></div>
                        <div className="flex justify-between gap-2"><span className="text-gray-400">Apertura:</span><strong className="text-gray-800">{formatTimeNI(activeTurno.fecha_apertura)}</strong></div>
                        <div className="flex justify-between gap-2"><span className="text-gray-400">Fondo Inicial:</span><strong className="text-emerald-700 font-mono">C$ {Number(activeTurno.total_inicial_cordobas || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong></div>
                      </div>
                    </div>
                  </>
                )}
              </div>

              {/* Menú Desplegable Único de Operaciones de Caja */}
              <div className="relative shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setIsPosMenuOpen((prev) => !prev);
                    setShowTurnoInfo(false);
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-black text-white text-[11px] font-bold transition-all cursor-pointer whitespace-nowrap"
                  aria-expanded={isPosMenuOpen}
                  title="Abonos, Pagos a Proveedores, Devoluciones, Deudas, Contador, Salidas y Cierre de Caja"
                >
                  <SlidersHorizontal size={13} className="text-amber-300" />
                  <span className="hidden sm:inline">Operaciones</span>
                  <span className="sm:hidden">Más</span>
                  <ChevronDown size={12} className={`transition-transform ${isPosMenuOpen ? 'rotate-180' : ''}`} />
                </button>

                {isPosMenuOpen && (
                  <>
                    <div className="fixed inset-0 z-40" onClick={() => setIsPosMenuOpen(false)} />
                    <div className="absolute left-0 sm:left-0 top-full mt-2 w-72 sm:w-80 bg-white border border-gray-200 rounded-2xl shadow-2xl p-3 z-50 space-y-2.5">
                      {/* Controles de moneda, T.C. y sede */}
                      <div className="bg-gray-50 border border-gray-200 rounded-xl p-2.5 space-y-2 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-gray-500">Moneda / T.C.:</span>
                          <div className="flex items-center gap-1.5">
                            {isEditingExchangeRate && canEditExchangeRate ? (
                              <div className="flex items-center gap-1">
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  lang="en-US"
                                  autoComplete="off"
                                  value={tempTcInput}
                                  onChange={e => setTempTcInput(sanitizeDecimalInput(e.target.value, 4))}
                                  className="w-20 border rounded px-1 py-0.5 text-xs font-mono font-bold bg-white"
                                />
                                <button
                                  type="button"
                                  disabled={savingTc}
                                  onClick={async () => {
                                    if (savingTc || !canEditExchangeRate) return;
                                    const val = parseDecimalInput(tempTcInput);
                                    if (!Number.isFinite(val) || val <= 0) return toast.error('Tasa inválida');
                                    setSavingTc(true);
                                    try {
                                      const actor = user?.nombre_completo || user?.usuario || 'Caja POS';
                                      await update(ref(rtdb, 'configuracion/tasa_cambio'), {
                                        valor: val,
                                        fecha_actualizacion: new Date().toISOString(),
                                        actualizado_por: actor
                                      });
                                      await logSystemAudit({
                                        modulo: 'Configuración',
                                        accion: 'ACTUALIZAR_TASA_CAMBIO',
                                        referencia: 'USD/NIO',
                                        sucursal,
                                        usuario: actor,
                                        resumen: `Tasa oficial actualizada desde POS: ${formatDecimalUS(tipoCambio, 4)} → ${formatDecimalUS(val, 4)} C$/USD.`
                                      }).catch(() => {});
                                      setIsEditingExchangeRate(false);
                                      toast.success(`Tasa guardada: C$ ${formatDecimalUS(val, 4)}`);
                                    } catch (err) {
                                      toast.error('Error al actualizar tasa: ' + err.message);
                                    } finally {
                                      setSavingTc(false);
                                    }
                                  }}
                                  className="text-xs bg-blue-600 text-white px-1.5 py-0.5 rounded font-bold cursor-pointer disabled:opacity-50"
                                >
                                  ✓
                                </button>
                              </div>
                            ) : canEditExchangeRate ? (
                              <button
                                type="button"
                                onClick={() => setIsEditingExchangeRate(true)}
                                className="font-mono font-bold text-gray-700 hover:text-blue-600 flex items-center gap-1 cursor-pointer"
                                title="Editar tasa de cambio"
                              >
                                C$ {tipoCambio.toFixed(2)}
                                <Edit3 size={10} className="text-gray-400" />
                              </button>
                            ) : (
                              <span
                                className="font-mono font-bold text-gray-700 flex items-center gap-1"
                                title="Solo usuarios autorizados pueden modificar la tasa oficial"
                              >
                                C$ {tipoCambio.toFixed(2)}
                              </span>
                            )}
                            <div className="flex bg-gray-200 p-0.5 rounded-md font-bold">
                              <button
                                type="button"
                                onClick={() => setMonedaFactura('NIO')}
                                className={`px-1.5 py-0.5 rounded text-[11px] cursor-pointer ${monedaFactura === 'NIO' ? 'bg-white text-blue-700 shadow-xs' : 'text-gray-600'}`}
                              >
                                C$
                              </button>
                              <button
                                type="button"
                                onClick={() => setMonedaFactura('USD')}
                                className={`px-1.5 py-0.5 rounded text-[11px] cursor-pointer ${monedaFactura === 'USD' ? 'bg-emerald-600 text-white shadow-xs' : 'text-gray-600'}`}
                              >
                                $
                              </button>
                            </div>
                          </div>
                        </div>
                        {puedeFacturarMultisucursal ? (
                          <select
                            value={sucursal}
                            onChange={(e) => setSucursal(e.target.value)}
                            className="w-full border border-gray-200 px-2 py-1.5 rounded-lg bg-white font-bold text-xs text-gray-700 outline-none"
                          >
                            {sucursalesList.map(s => (
                              <option key={s.id} value={s.id}>{s.nombre || s.name} ({s.codigo_visible || s.id})</option>
                            ))}
                          </select>
                        ) : (
                          <div className="text-[11px] font-bold text-blue-700 truncate">
                            🔒 {getBranchName(sucursal, sucursalesList)}
                          </div>
                        )}
                      </div>

                      {/* Acciones */}
                      <div className="space-y-1">
                        <button
                          type="button"
                          onClick={() => { setIsPosMenuOpen(false); setPosOpsModal({ open: true, tab: 'abonos' }); }}
                          className="w-full px-3 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-xl text-xs font-bold flex items-center gap-2 cursor-pointer"
                        >
                          <Banknote size={15} className="text-emerald-600" /> Abonos / Cobros (Emp. / CxC)
                        </button>
                        <button
                          type="button"
                          onClick={() => { setIsPosMenuOpen(false); setPosOpsModal({ open: true, tab: 'cxp' }); }}
                          className="w-full px-3 py-2 bg-sky-50 hover:bg-sky-100 text-sky-800 border border-sky-200 rounded-xl text-xs font-bold flex items-center gap-2 cursor-pointer"
                        >
                          <CreditCard size={15} className="text-sky-600" /> Pagar Proveedor (CxP)
                        </button>
                        <button
                          type="button"
                          onClick={() => { setIsPosMenuOpen(false); setPosOpsModal({ open: true, tab: 'facturas' }); }}
                          className="w-full px-3 py-2 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 rounded-xl text-xs font-bold flex items-center gap-2 cursor-pointer"
                        >
                          <RotateCcw size={15} className="text-amber-700" /> Facturas / Devoluciones
                        </button>
                        <button
                          type="button"
                          onClick={() => { setIsPosMenuOpen(false); handleSaveCotizacion(); }}
                          className="w-full px-3 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 rounded-xl text-xs font-bold flex items-center gap-2 cursor-pointer"
                        >
                          <Save size={15} className="text-indigo-600" /> Guardar Cotización
                        </button>
                        <button
                          type="button"
                          onClick={() => { setIsPosMenuOpen(false); setIsCotizacionesModalOpen(true); }}
                          className="w-full px-3 py-2 bg-slate-50 hover:bg-slate-100 text-slate-800 border border-slate-200 rounded-xl text-xs font-bold flex items-center gap-2 cursor-pointer"
                        >
                          <FileDown size={15} className="text-slate-600" /> Ver Cotizaciones ({cotizaciones.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => { setIsPosMenuOpen(false); setPosOpsModal({ open: true, tab: 'deudas' }); }}
                          className="w-full px-3 py-2 bg-purple-50 hover:bg-purple-100 text-purple-800 border border-purple-200 rounded-xl text-xs font-bold flex items-center gap-2 cursor-pointer"
                        >
                          <HandCoins size={15} className="text-purple-600" /> Deuda / Adelanto Manual
                        </button>
                        <button
                          type="button"
                          onClick={() => { setIsPosMenuOpen(false); setIsMoneyCounterOpen(true); }}
                          className="w-full px-3 py-2 bg-gray-100 hover:bg-gray-200 text-gray-800 rounded-xl text-xs font-bold flex items-center gap-2 cursor-pointer"
                        >
                          <Calculator size={15} className="text-gray-600" /> Contador de Dinero
                        </button>
                        <button
                          type="button"
                          onClick={() => { setIsPosMenuOpen(false); setIsCashMovementModalOpen(true); }}
                          className="w-full px-3 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl text-xs font-bold flex items-center gap-2 cursor-pointer"
                        >
                          <ArrowUpRight size={15} className="text-rose-600" /> Salida / Entrega a Gerencia
                        </button>
                        <div className="pt-1 border-t border-gray-100">
                          <button
                            type="button"
                            onClick={() => { setIsPosMenuOpen(false); setIsCashCloseModalOpen(true); }}
                            className="w-full px-3 py-2 bg-gray-900 hover:bg-black text-amber-300 rounded-xl text-xs font-black flex items-center gap-2 cursor-pointer"
                          >
                            <Lock size={15} className="text-amber-400" /> Cerrar Caja
                          </button>
                        </div>
                      </div>
                    </div>
                  </>
                )}
              </div>

              {/* Atajos inline de T.C. y Moneda en pantallas amplias (xl+) */}
              <div className="hidden xl:flex items-center gap-1 px-2 py-1 bg-gray-50 border border-gray-200 rounded-lg text-[11px] shrink-0">
                <span className="text-[10px] font-bold text-gray-400 uppercase">T.C.:</span>
                <button
                  type="button"
                  onClick={() => { setIsPosMenuOpen(true); setIsEditingExchangeRate(true); }}
                  className="font-mono font-bold text-gray-800 hover:text-blue-600 cursor-pointer whitespace-nowrap"
                  title="Cambiar tasa de cambio"
                >
                  C$ {tipoCambio.toFixed(2)}
                </button>
              </div>
              <div className="hidden xl:flex items-center bg-gray-100 p-0.5 rounded-lg border border-gray-200 text-[10px] font-bold shrink-0">
                <button
                  type="button"
                  onClick={() => setMonedaFactura('NIO')}
                  className={`px-1.5 py-0.5 rounded transition-all cursor-pointer ${monedaFactura === 'NIO' ? 'bg-white text-blue-700 shadow-xs' : 'text-gray-500 hover:text-gray-800'}`}
                >
                  C$
                </button>
                <button
                  type="button"
                  onClick={() => setMonedaFactura('USD')}
                  className={`px-1.5 py-0.5 rounded transition-all cursor-pointer ${monedaFactura === 'USD' ? 'bg-emerald-600 text-white shadow-xs' : 'text-gray-500 hover:text-gray-800'}`}
                >
                  $
                </button>
              </div>
            </div>,
            topbarSlot
          )}

          {/* BARRA MULTI-FACTURA DE ANCHO COMPLETO (FIJA AL DESPLAZAR) */}
          <div className="sticky top-0 z-20 bg-white/95 backdrop-blur-sm border border-gray-200 rounded-xl p-1.5 shadow-xs flex items-start justify-between gap-2 mb-2">
            <div className="flex flex-wrap items-center gap-1.5 flex-1 min-w-0">
              {tabs.map((t) => {
                const isActive = activeTabId === t.id;
                const isCredit = t.metodoPago === 'Crédito' || t.metodoPago === 'Crédito Empleado';
                const isEmpCredit = t.metodoPago === 'Crédito Empleado';
                const itemCount = t.cart?.length || 0;
                const tabTotal = getTabTotal(t);
                const clientLabel = t.selectedCliente?.label || 'CLIENTE DE MOSTRADOR';
                const mechLabel = t.selectedMecanico?.label || '';
                const tooltipParts = [
                  t.name,
                  `Cliente: ${clientLabel}`,
                  mechLabel ? `Mecánico: ${mechLabel}` : null,
                  `Pago: ${t.metodoPago || 'Efectivo'}`,
                  `${itemCount} art. · C$ ${tabTotal.toFixed(2)}`
                ].filter(Boolean).join(' | ');

                return (
                  <div
                    key={t.id}
                    onClick={() => setActiveTabId(t.id)}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      setActiveTabId(t.id);
                      setEditingTabId(t.id);
                    }}
                    title={tooltipParts}
                    className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs cursor-pointer transition-all max-w-[205px] ${
                      isActive
                        ? 'bg-gradient-to-r from-amber-500 to-orange-600 text-white shadow-md shadow-orange-500/35 font-black ring-2 ring-orange-400 ring-offset-1 scale-[1.03]'
                        : 'bg-slate-100 hover:bg-slate-200 text-slate-600 border border-slate-200 font-semibold opacity-85 hover:opacity-100'
                    }`}
                  >
                    {isActive && (
                      <span
                        className="w-2 h-2 rounded-full bg-white animate-pulse shrink-0"
                        title="Factura activa"
                      />
                    )}
                    {isCredit && (
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          isEmpCredit
                            ? (isActive ? 'bg-purple-200 ring-1 ring-white/70' : 'bg-purple-500')
                            : (isActive ? 'bg-yellow-200 ring-1 ring-white/70' : 'bg-amber-500')
                        }`}
                        title={t.metodoPago}
                      />
                    )}
                    {mechLabel && (
                      <Wrench
                        size={11}
                        className={`shrink-0 ${isActive ? 'text-white' : 'text-indigo-600'}`}
                      />
                    )}
                    {editingTabId === t.id ? (
                      <input
                        type="text"
                        autoFocus
                        value={t.name}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => {
                          const val = e.target.value;
                          setTabs(tabs.map(tab => tab.id === t.id ? { ...tab, name: val } : tab));
                        }}
                        onBlur={() => setEditingTabId(null)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === 'Escape') {
                            e.stopPropagation();
                            setEditingTabId(null);
                          }
                        }}
                        className="border rounded px-1 py-0 text-xs outline-none w-24 bg-white text-gray-900 border-orange-200"
                        placeholder="Nombre..."
                      />
                    ) : (
                      <span className="truncate max-w-[115px]">{t.name}</span>
                    )}
                    {itemCount > 0 && (
                      <span
                        className={`px-1 py-0 rounded-full text-[10px] font-black leading-4 shrink-0 ${
                          isActive ? 'bg-white/30 text-white' : 'bg-blue-100 text-blue-700'
                        }`}
                      >
                        {itemCount}
                      </span>
                    )}
                    {isActive && editingTabId !== t.id && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditingTabId(t.id);
                        }}
                        className="p-0.5 rounded hover:bg-white/25 text-orange-100 hover:text-white transition-colors shrink-0 cursor-pointer"
                        title="Renombrar pestaña (o doble clic)"
                      >
                        <Edit3 size={10} />
                      </button>
                    )}
                    {tabs.length > 1 && (
                      <button
                        type="button"
                        onClick={(e) => closeTab(t.id, e)}
                        className={`p-0.5 rounded-full transition-colors shrink-0 cursor-pointer ${
                          isActive
                            ? 'hover:bg-white/25 text-orange-100 hover:text-white'
                            : 'hover:bg-red-100 text-gray-400 hover:text-red-500'
                        }`}
                        title="Cerrar pestaña"
                      >
                        <X size={12} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={addNewTab}
                className="bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 px-2.5 py-1 rounded-lg text-xs font-bold flex items-center gap-1 cursor-pointer whitespace-nowrap transition-colors"
                title="Abrir nueva factura en paralelo"
              >
                <Plus size={13} />
                <span>Nueva</span>
              </button>

              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setIsTabsDropdownOpen((prev) => !prev);
                    setTabsDropdownSearch('');
                  }}
                  className="bg-gray-900 hover:bg-black text-white px-2.5 py-1 rounded-lg text-xs font-bold flex items-center gap-1 cursor-pointer whitespace-nowrap transition-colors"
                  title="Ver lista completa de facturas abiertas"
                >
                  <span>Abiertas ({tabs.length})</span>
                  <ChevronDown size={13} className={`transition-transform ${isTabsDropdownOpen ? 'rotate-180' : ''}`} />
                </button>

                {isTabsDropdownOpen && (
                  <>
                    <div
                      className="fixed inset-0 z-30"
                      onClick={() => setIsTabsDropdownOpen(false)}
                    />
                    <div className="absolute right-0 top-full mt-1.5 w-80 sm:w-96 bg-white border border-gray-200 rounded-2xl shadow-2xl z-40 overflow-hidden">
                      <div className="p-2.5 bg-gray-50 border-b border-gray-200 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-black text-gray-800">
                            Facturas abiertas ({tabs.length})
                          </span>
                          <button
                            type="button"
                            onClick={() => setIsTabsDropdownOpen(false)}
                            className="text-gray-400 hover:text-gray-700 p-0.5 cursor-pointer"
                          >
                            <X size={14} />
                          </button>
                        </div>
                        {tabs.length >= 4 && (
                          <div className="relative">
                            <Search size={13} className="absolute left-2.5 top-2 text-gray-400" />
                            <input
                              type="text"
                              autoFocus
                              value={tabsDropdownSearch}
                              onChange={(e) => setTabsDropdownSearch(e.target.value)}
                              placeholder="Filtrar por nombre, cliente, mecánico..."
                              className="w-full pl-8 pr-2.5 py-1.5 border border-gray-200 rounded-lg text-xs bg-white outline-none focus:ring-2 focus:ring-blue-500"
                            />
                          </div>
                        )}
                      </div>

                      <div className="max-h-72 overflow-y-auto divide-y divide-gray-100">
                        {(() => {
                          const q = tabsDropdownSearch.trim().toLowerCase();
                          const list = tabs.filter((t) => {
                            if (!q) return true;
                            return (
                              (t.name || '').toLowerCase().includes(q) ||
                              (t.selectedCliente?.label || '').toLowerCase().includes(q) ||
                              (t.selectedMecanico?.label || '').toLowerCase().includes(q) ||
                              (t.metodoPago || '').toLowerCase().includes(q)
                            );
                          });
                          if (list.length === 0) {
                            return (
                              <div className="p-5 text-center text-xs text-gray-400">
                                Sin coincidencias para "{tabsDropdownSearch}".
                              </div>
                            );
                          }
                          return list.map((t) => {
                            const isActive = activeTabId === t.id;
                            const isCredit = t.metodoPago === 'Crédito' || t.metodoPago === 'Crédito Empleado';
                            const tabTotal = getTabTotal(t);
                            const count = t.cart?.length || 0;
                            return (
                              <div
                                key={t.id}
                                onClick={() => {
                                  setActiveTabId(t.id);
                                  setIsTabsDropdownOpen(false);
                                }}
                                className={`px-3 py-2.5 flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                                  isActive ? 'bg-orange-50 border-l-4 border-l-orange-500' : 'hover:bg-gray-50'
                                }`}
                              >
                                <div className="min-w-0 flex-1 space-y-0.5">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className={`text-xs font-black truncate ${isActive ? 'text-orange-700' : 'text-gray-800'}`}>
                                      {t.name}
                                    </span>
                                    <span
                                      className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${
                                        t.metodoPago === 'Crédito Empleado'
                                          ? 'bg-purple-100 text-purple-700'
                                          : isCredit
                                            ? 'bg-amber-100 text-amber-800'
                                            : 'bg-emerald-50 text-emerald-700'
                                      }`}
                                    >
                                      {t.metodoPago || 'Efectivo'}
                                    </span>
                                  </div>
                                  <div className="text-[11px] text-gray-500 flex items-center gap-1.5 flex-wrap">
                                    <span className="truncate max-w-[160px]">{t.selectedCliente?.label || 'MOSTRADOR'}</span>
                                    {t.selectedMecanico?.label && (
                                      <span className="inline-flex items-center gap-0.5 text-indigo-600 font-semibold">
                                        · <Wrench size={10} /> {t.selectedMecanico.label}
                                      </span>
                                    )}
                                  </div>
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                  <div className="text-right font-mono">
                                    <div className="text-[10px] text-gray-400">{count} art.</div>
                                    <div className="text-xs font-black text-gray-900">C$ {tabTotal.toFixed(2)}</div>
                                  </div>
                                  {tabs.length > 1 && (
                                    <button
                                      type="button"
                                      onClick={(e) => closeTab(t.id, e)}
                                      className="p-1 rounded-lg hover:bg-red-100 text-gray-400 hover:text-red-600 cursor-pointer"
                                      title="Cerrar pestaña"
                                    >
                                      <X size={13} />
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          });
                        })()}
                      </div>

                      <div className="p-2 bg-gray-50 border-t border-gray-200">
                        <button
                          type="button"
                          onClick={addNewTab}
                          className="w-full py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                        >
                          <Plus size={14} /> Abrir Nueva Factura
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_245px] xl:grid-cols-[minmax(0,1fr)_265px] gap-3">
            {/* Lado Izquierdo (Operativo de Caja) */}
            <div className="space-y-3 min-w-0">

              {/* DATOS DE LA VENTA (CLIENTE, PAGO, BUSCADOR) */}
              <div className="bg-white p-3.5 sm:p-4 rounded-xl shadow-sm border border-gray-100 border-t-4 border-t-orange-500 space-y-3">
            
            {/* Cliente y Método de Pago */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              <div className="min-w-0">
                <div className="flex justify-between items-center mb-1 flex-wrap gap-1">
                  <label className="block text-xs font-bold text-gray-500 uppercase">Cliente</label>
                  {(clienteActualObj || isClienteEmpleado) && (
                    <div className="flex items-center gap-1 flex-wrap">
                      {isClienteEmpleado && (
                        <span className="text-[10px] font-black text-purple-700 bg-purple-50 px-1.5 py-0.5 rounded-full border border-purple-200">
                          RRHH
                        </span>
                      )}
                      {clienteActualObj && ((clienteActualObj.descuento_fijo || 0) > 0 ? (
                        <>
                          {descuentoEval.aplica ? (
                            <span className="text-[10px] font-black text-amber-700 flex items-center gap-0.5 bg-amber-50 px-1.5 py-0.5 rounded-full border border-amber-200">
                              <Sparkles size={10} /> {clienteActualObj.descuento_fijo}% VIP
                            </span>
                          ) : (
                            <span className="text-[10px] font-semibold text-gray-600 bg-gray-100 px-1.5 py-0.5 rounded-full" title={`Válido solo en: ${descuentoEval.metodosPermitidos.join(', ')}`}>
                              Sin desc. ({metodoPago})
                            </span>
                          )}
                          {!descuentoEval.aplica && descuentoEval.regalia && (
                            <span className="text-[10px] font-bold text-purple-700 bg-purple-50 px-1.5 py-0.5 rounded-full border border-purple-200 flex items-center gap-0.5" title={`Regalía: ${descuentoEval.regalia}`}>
                              <Gift size={10} /> Regalía
                            </span>
                          )}
                        </>
                      ) : (!isClienteEmpleado && !allowRegularClientDiscount) ? (
                        <span className="text-[10px] font-semibold text-gray-500 bg-gray-100 px-1.5 py-0.5 rounded-full flex items-center gap-0.5" title="Cliente registrado sin privilegios de descuento otorgados por gerencia">
                          <Lock size={9} /> Sin desc.
                        </span>
                      ) : null)}
                    </div>
                  )}
                </div>
                <div className="flex gap-1.5 items-center min-w-0">
                  <div className="flex-1 min-w-0">
                    <TokenizedSearchSelect
                      options={clientOptions}
                      value={selectedCliente?.value || 'MOSTRADOR'}
                      onChange={handleSelectCliente}
                      placeholder="Buscar por nombre, teléfono, cédula..."
                      icon={User}
                    />
                  </div>
                  {(clienteActualObj || empleadoVinculadoAlCliente) && (
                    <button
                      type="button"
                      onClick={() => setIsClientDetailsOpen(true)}
                      className="bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 px-2.5 rounded-xl flex items-center justify-center gap-1 h-[42px] text-xs font-bold transition-colors shrink-0 cursor-pointer"
                      title="Ver saldo, contacto y editar detalles del cliente"
                    >
                      <Eye size={16} />
                      <span className="hidden sm:inline">Ficha</span>
                    </button>
                  )}
                  <button 
                    type="button"
                    onClick={() => setIsNewClientModalOpen(true)}
                    className="bg-blue-600 hover:bg-blue-700 text-white p-2 rounded-xl flex items-center justify-center shadow-sm h-[42px] w-[42px] transition-colors shrink-0 cursor-pointer"
                    title="Crear Nuevo Cliente Rápido"
                  >
                    <Plus size={20} />
                  </button>
                </div>
              </div>

              <div className="min-w-0">
                <label className="block text-xs font-bold text-gray-500 mb-1 uppercase">Método de Pago</label>
                <select 
                  value={metodoPago} 
                  onChange={e => handleMetodoPagoChange(e.target.value)}
                  className="w-full border border-gray-200 p-2.5 rounded-xl bg-gray-50 focus:ring-2 focus:ring-blue-500 outline-none text-sm h-[42px] font-bold text-gray-700"
                >
                  <option value="Efectivo">Efectivo</option>
                  <option value="Tarjeta">Tarjeta / POS</option>
                  <option value="Transferencia">Transferencia</option>
                  {isClienteRegistrado && (
                    <option value="Crédito">
                      Crédito (CxC) {clienteActualObj?.credito_habilitado ? '✅ Autorizado' : '⚠️ Sin autorizar'}
                    </option>
                  )}
                  <option value="Crédito Empleado" disabled={!isClienteEmpleado}>
                    {isClienteEmpleado
                      ? 'Crédito a Empleado (Deducción RRHH)'
                      : 'Crédito a Empleado (Seleccione un empleado en Cliente)'}
                  </option>
                </select>
              </div>

              {(metodoPago === 'Transferencia' || metodoPago === 'Tarjeta') && (() => {
                const activeBanks = cuentasBancarias.filter(c => c.estado !== 'Inactiva');
                const autoBank = activeBanks.find(c =>
                  (metodoPago === 'Tarjeta' ? c.recibir_tarjetas_pos : c.recibir_transferencias_pos) &&
                  (c.sucursal === 'Todas' || c.sucursal === sucursal)
                ) || activeBanks.find(c =>
                  metodoPago === 'Tarjeta' ? c.recibir_tarjetas_pos : c.recibir_transferencias_pos
                ) || activeBanks[0];
                const effectiveBankId = cuentaBancariaId || autoBank?.id || '';
                return (
                  <div className="col-span-1 md:col-span-2 p-3 rounded-xl bg-blue-50/80 border border-blue-200 grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                    <div>
                      <label className="block text-[10px] font-black text-blue-900 uppercase mb-1">
                        Cuenta Bancaria Destino ({metodoPago})
                      </label>
                      {activeBanks.length === 0 ? (
                        <p className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2 py-1.5 font-semibold">
                          ⚠️ No hay cuentas bancarias activas en Contabilidad → Bancos.
                        </p>
                      ) : (
                        <select
                          value={effectiveBankId}
                          onChange={e => setCuentaBancariaId(e.target.value)}
                          className="w-full border border-blue-300 bg-white p-2 rounded-lg text-xs font-bold text-gray-800 outline-none focus:ring-2 focus:ring-blue-400"
                        >
                          {activeBanks.map(c => (
                            <option key={c.id} value={c.id}>
                              {c.alias} ({c.banco} - {c.moneda})
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                    <div>
                      <label className="block text-[10px] font-black text-blue-900 uppercase mb-1">
                        Ref. / Minuta / Voucher (Opcional)
                      </label>
                      <input
                        type="text"
                        value={referenciaBancaria}
                        onChange={e => setReferenciaBancaria(e.target.value)}
                        placeholder={metodoPago === 'Transferencia' ? 'Ej: # de transferencia' : 'Ej: # de voucher POS'}
                        className="w-full border border-blue-200 bg-white p-2 rounded-lg text-xs font-mono outline-none focus:ring-2 focus:ring-blue-400"
                      />
                    </div>
                    <p className="sm:col-span-2 text-[11px] text-blue-800 font-medium">
                      ✓ Este cobro se registrará como <strong>{metodoPago}</strong> y <strong>NO</strong> sumará al efectivo físico de gaveta.
                    </p>
                  </div>
                );
              })()}

              {metodoPago === 'Crédito' && isClienteRegistrado && (
                <div className="col-span-1 md:col-span-2">
                  <div className={`p-3 rounded-xl border text-xs flex items-center justify-between ${clienteActualObj?.credito_habilitado && (clienteActualObj?.limite_credito || 0) > 0 ? 'bg-green-50 border-green-200 text-green-800' : 'bg-red-50 border-red-200 text-red-800'}`}>
                    <div className="flex items-center gap-2">
                      <ShieldAlert size={16} />
                      {clienteActualObj?.credito_habilitado ? (
                        <span>Línea de crédito autorizada por gerencia: <strong>C$ {Number(clienteActualObj.limite_credito).toFixed(2)}</strong></span>
                      ) : (
                        <span>Este cliente <strong>NO tiene crédito autorizado</strong> por gerencia. Requiere aprobación antes de facturar.</span>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {metodoPago === 'Crédito Empleado' && (
                <div className="col-span-1 md:col-span-2">
                  {empleadoVinculadoAlCliente ? (
                    <div className="p-3 rounded-xl border border-purple-200 bg-purple-50 text-xs text-purple-900 flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2">
                        <CheckCircle2 size={16} className="text-purple-600 shrink-0" />
                        <span>
                          Crédito a Empleado aplicado automáticamente a <strong>{empleadoVinculadoAlCliente.nombre_completo}</strong> ({empleadoVinculadoAlCliente.funcion || 'Personal'}). Al facturar se registrará la deuda en Deducciones RRHH.
                        </span>
                      </div>
                    </div>
                  ) : (
                    <div className="p-3 rounded-xl border border-red-200 bg-red-50 text-xs text-red-800 flex items-center gap-2">
                      <ShieldAlert size={16} className="shrink-0" />
                      <span>El cliente seleccionado no corresponde a un empleado activo. Selecciona al empleado directamente en el campo <strong>Cliente</strong>.</span>
                    </div>
                  )}
                </div>
              )}

              {hasMechanicServiceInCart && (
                <div className="col-span-1 md:col-span-2">
                  <label className="block text-xs font-bold text-gray-500 mb-1 uppercase">Mecánico Asignado a los Servicios de Taller</label>
                  <TokenizedSearchSelect
                    options={mecanicoOptions}
                    value={selectedMecanico?.value || selectedMecanico?.id}
                    onChange={(sel) => setSelectedMecanico(sel ? { value: sel.id, label: sel.label, comision: sel.comision } : null)}
                    placeholder="Buscar mecánico por nombre o teléfono..."
                    icon={Wrench}
                    showDetailsBelow={true}
                  />
                </div>
              )}
            </div>

            {/* BUSCADOR INTELIGENTE CON LECTOR DE BARRAS Y CÁMARA */}
            <div className="relative pt-1">
              <label className="block text-xs font-bold text-gray-500 mb-1 uppercase">Buscar y Agregar Productos o Servicios</label>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <input 
                    ref={searchInputRef}
                    type="text" 
                    autoComplete="off"
                    autoCorrect="off"
                    spellCheck={false}
                    value={searchCode}
                    onChange={(e) => setSearchCode(stripControlChars(e.target.value))}
                    onKeyDown={(e) => {
                      const liveVal = e.currentTarget.value;
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        const cleaned = sanitizeBarcode(liveVal);
                        if (cleaned) {
                          setSearchCode(cleaned);
                          handleBarcodeInput(cleaned);
                        }
                      } else if (e.key === 'Tab') {
                        const cleaned = sanitizeBarcode(liveVal);
                        if (cleaned.length >= 4) {
                          const exactMatch = findItemByBarcode(allItems, cleaned, { exactOnly: true });
                          if (exactMatch) {
                            e.preventDefault();
                            setSearchCode(cleaned);
                            handleBarcodeInput(cleaned);
                          }
                        }
                      }
                    }}
                    placeholder="Escribe o escanea código con lector USB/Bluetooth..." 
                    className="w-full border border-gray-200 p-3 pl-10 pr-10 rounded-xl text-sm focus:ring-2 focus:ring-blue-500 outline-none shadow-inner"
                  />
                  <Search className="absolute left-3 top-3.5 text-gray-400" size={18} />
                  {searchCode && (
                    <button 
                      onClick={() => setSearchCode('')} 
                      className="absolute right-3 top-3 text-gray-400 hover:text-gray-600 text-sm font-bold"
                    >
                      &times;
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setIsScannerOpen(true)}
                  className="bg-indigo-600 hover:bg-indigo-700 text-white px-3 sm:px-4 rounded-xl font-bold text-xs flex items-center gap-1.5 shadow-md shadow-indigo-100 transition-all active:scale-95 whitespace-nowrap"
                  title="Abrir cámara del celular para escanear código de barras"
                >
                  <ScanBarcode size={18} />
                  <span className="hidden sm:inline">Cámara</span>
                </button>
              </div>

              {/* LISTA DESPLEGABLE DE RESULTADOS FILTRADOS */}
              {searchCode.trim().length > 0 && (
                <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-blue-200 rounded-xl shadow-2xl z-30 max-h-80 overflow-y-auto divide-y divide-gray-100 animate-in fade-in">
                  {loading && <div className="p-4 text-center text-gray-400 text-sm">Buscando...</div>}
                  {!loading && filteredProducts.length === 0 && (
                    <div className="p-4 text-center text-gray-400 text-sm">
                      No se encontraron resultados para "{searchCode}"
                    </div>
                  )}
                  {!loading && filteredProducts.map(p => {
                    const isService = p.type === 'servicio';
                    const stockCurrent = isService ? '∞' : getStock(p.id, sucursal);
                    const totalStock = isService ? '∞' : getTotalStock(p.id);
                    const hasStockInCurrent = isService || stockCurrent > 0;
                    const hasStockAnywhere = isService || totalStock > 0;
                    const allowsNeg = isService || canSellNegative(p, politicasInventario);

                    // Sucursal alternativa con stock si en la actual no hay
                    const otherSucWithStock = !isService && !hasStockInCurrent
                      ? sucursalesList.find(s => s.id !== sucursal && getStock(p.id, s.id) > 0)
                      : null;

                    return (
                      <div 
                        key={p.id} 
                        className={`p-3 flex items-center justify-between gap-3 hover:bg-blue-50/70 transition-colors ${
                          !hasStockAnywhere && !allowsNeg ? 'opacity-50 bg-gray-50' : ''
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          {/* Miniatura con visualizador */}
                          {p.image ? (
                            <div 
                              className="relative group shrink-0"
                              onClick={(e) => {
                                e.stopPropagation();
                                setPreviewProduct(p);
                              }}
                              title="Click para ver foto en grande"
                            >
                              <img 
                                src={p.image} 
                                alt={p.name} 
                                className="w-11 h-11 rounded-lg object-cover border border-gray-200 shadow-xs cursor-zoom-in group-hover:opacity-85 transition-opacity" 
                              />
                              <div className="absolute inset-0 bg-black/30 rounded-lg flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                                <Maximize2 size={14} className="text-white" />
                              </div>
                            </div>
                          ) : (
                            <div className="w-11 h-11 rounded-lg bg-gray-100 border border-gray-200 flex items-center justify-center text-gray-400 shrink-0">
                              <Package size={18} />
                            </div>
                          )}

                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-mono text-xs font-bold text-gray-600 bg-gray-100 px-1.5 py-0.5 rounded shrink-0">
                                {p.codigo_visible || p.id}
                              </span>
                              <p className="font-bold text-gray-800 text-sm break-words">
                                {isService ? '🔧 ' : ''}{p.name}
                              </p>
                              {!isService && p.unidad_medida && (
                                <span className="text-[10px] font-bold bg-teal-50 text-teal-800 border border-teal-200 px-1.5 py-0.5 rounded">
                                  📏 {p.unidad_medida}
                                </span>
                              )}
                              {!isService && p.venta_granel && (
                                <span className="text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200 px-1.5 py-0.5 rounded">
                                  🧪 Granel
                                </span>
                              )}
                            </div>

                            {p.compatibilidad && p.compatibilidad.length > 0 && (
                              <p className="text-[11px] text-blue-600 font-medium break-words mt-0.5">
                                Compat: {p.compatibilidad.join(', ')}
                              </p>
                            )}

                            {/* EXISTENCIA POR SUCURSAL */}
                            {!isService ? (
                              <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                                {sucursalesList.map(sucItem => {
                                  const stSuc = getStock(p.id, sucItem.id);
                                  const isCur = sucItem.id === sucursal;
                                  const labelSuc = sucItem.codigo_visible || sucItem.short || sucItem.nombre || sucItem.id;
                                  return (
                                    <span
                                      key={sucItem.id}
                                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                                        stSuc > 0
                                          ? (isCur ? 'bg-blue-100 text-blue-800 border-blue-300 font-black ring-1 ring-blue-300' : 'bg-blue-50 text-blue-700 border-blue-200')
                                          : 'bg-gray-100 text-gray-500 border-gray-200'
                                      }`}
                                    >
                                      {labelSuc}: {stSuc} {isCur ? '📍' : ''}
                                    </span>
                                  );
                                })}
                                {!hasStockInCurrent && hasStockAnywhere && otherSucWithStock && puedeFacturarMultisucursal && (
                                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200 animate-pulse flex items-center gap-1">
                                    <Sparkles size={10} /> Facturable desde {otherSucWithStock.codigo_visible || otherSucWithStock.short || otherSucWithStock.id}
                                  </span>
                                )}
                              </div>
                            ) : p.requiere_mecanico === false ? (
                              <span className="text-[10px] font-bold text-sky-700 bg-sky-50 border border-sky-200 px-2 py-0.5 rounded-full inline-block mt-0.5">
                                ⚡ Servicio General • Sin Mecánico / Sin Comisión
                              </span>
                            ) : (
                              <span className="text-[10px] font-bold text-purple-600 bg-purple-50 px-2 py-0.5 rounded-full inline-block mt-0.5">
                                Servicio de Taller • Mano de obra
                              </span>
                            )}
                          </div>
                        </div>

                        {/* PRECIO Y BOTONES DE ACCIÓN */}
                        <div className="flex items-center gap-2 shrink-0 flex-wrap justify-end">
                          <div className="text-right min-w-[70px]">
                            <span className="font-black text-blue-700 text-base block leading-tight">
                              C$ {p.price}
                            </span>
                            {isService && Number(p.price || 0) === 0 ? (
                              <span className="text-[10px] text-sky-700 font-bold block">
                                Monto variable
                              </span>
                            ) : !isService && p.unidad_medida ? (
                              <span className="text-[10px] text-gray-400 font-semibold block">
                                / {p.unidad_medida}
                              </span>
                            ) : null}
                          </div>

                          {isService ? (
                            <button 
                              type="button"
                              onClick={() => openProductModal(p, sucursal)}
                              className="bg-blue-600 hover:bg-blue-700 text-white px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1 shadow-sm active:scale-95 transition-all"
                            >
                              <Plus size={14} /> Configurar
                            </button>
                          ) : hasStockInCurrent ? (
                            <div className="flex items-center gap-1">
                              <button 
                                type="button"
                                onClick={() => openProductModal(p, sucursal)}
                                className="bg-blue-600 hover:bg-blue-700 text-white px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1 shadow-sm active:scale-95 transition-all"
                                title={`Agregar desde ${getBranchName(sucursal)}`}
                              >
                                <Plus size={14} /> Agregar ({getBranchShort(sucursal)})
                              </button>
                              {/* Botón rápido opcional para agregar desde la otra sucursal si tiene existencia */}
                              {puedeFacturarMultisucursal && sucursalesList.filter(s => s.id !== sucursal && getStock(p.id, s.id) > 0).map(otherSuc => (
                                <button
                                  key={otherSuc.id}
                                  type="button"
                                  onClick={() => openProductModal(p, otherSuc.id)}
                                  className="bg-purple-50 hover:bg-purple-100 text-purple-700 border border-purple-200 px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1 transition-all active:scale-95"
                                  title={`Facturar desde ${otherSuc.nombre} (${getStock(p.id, otherSuc.id)} disp.)`}
                                >
                                  <Plus size={12} /> {otherSuc.codigo_visible || otherSuc.short || otherSuc.id}
                                </button>
                              ))}
                            </div>
                          ) : allowsNeg ? (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => openProductModal(p, sucursal)}
                                className="bg-amber-500 hover:bg-amber-600 text-white px-3 py-1.5 rounded-lg text-xs font-black flex items-center gap-1 shadow-sm active:scale-95 transition-all cursor-pointer"
                                title={`Facturar en negativo desde ${getBranchName(sucursal)} (Autorizado por Gerencia)`}
                              >
                                <Plus size={14} /> ⚡ Negativo ({getBranchShort(sucursal)})
                              </button>
                              {hasStockAnywhere && otherSucWithStock && puedeFacturarMultisucursal && (
                                <button 
                                  type="button"
                                  onClick={() => openProductModal(p, otherSucWithStock.id)}
                                  className="bg-purple-600 hover:bg-purple-700 text-white px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1 shadow-sm active:scale-95 transition-all cursor-pointer"
                                  title={`O facturar con existencia desde ${otherSucWithStock.nombre}`}
                                >
                                  <Plus size={12} /> {otherSucWithStock.codigo_visible || otherSucWithStock.short || otherSucWithStock.id} ({getStock(p.id, otherSucWithStock.id)})
                                </button>
                              )}
                            </div>
                          ) : hasStockAnywhere && otherSucWithStock && puedeFacturarMultisucursal ? (
                            <button 
                              type="button"
                              onClick={() => openProductModal(p, otherSucWithStock.id)}
                              className="bg-purple-600 hover:bg-purple-700 text-white px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1 shadow-sm active:scale-95 transition-all"
                              title={`Agotado en ${getBranchShort(sucursal)}. Facturar desde ${otherSucWithStock.nombre}`}
                            >
                              <Plus size={14} /> Facturar de {otherSucWithStock.codigo_visible || otherSucWithStock.short || otherSucWithStock.id} ({getStock(p.id, otherSucWithStock.id)})
                            </button>
                          ) : (
                            <span className="text-xs font-bold text-red-500 bg-red-50 px-2 py-1 rounded-lg border border-red-200">
                              Sin existencia
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

          </div>

          {/* LISTA DE PRODUCTOS QUE SE ESTÁN FACTURANDO (TABLA COMPACTA DE UNA LÍNEA) */}
          {(() => {
            const selectedCartItem = cart.find((c) => getItemKey(c) === selectedCartItemKey)
              || (cart.length === 1 ? cart[0] : null);
            const activeActionItem = selectedCartItem;

            return (
              <div id="lista-carrito-pos" className="bg-white p-3 sm:p-4 rounded-2xl shadow-sm border border-gray-100 space-y-2">
                <div className="flex flex-wrap justify-between items-center gap-2 pb-2 border-b border-gray-100">
                  <div className="flex items-center gap-2 min-w-0">
                    <h2 className="font-black text-sm text-gray-800 flex items-center gap-1.5 whitespace-nowrap">
                      <ShoppingCart className="text-green-600 shrink-0" size={16} />
                      Lista de Artículos ({cart.length})
                    </h2>
                    {cart.length > 0 && (
                      <span className="hidden sm:inline text-[10px] font-medium text-gray-400">
                        · Doble clic para editar
                      </span>
                    )}
                  </div>

                  {cart.length > 0 && (
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {activeActionItem && (
                        <>
                          {activeActionItem.type !== 'servicio' && activeActionItem.aplica_mano_obra && (
                            <button
                              type="button"
                              onClick={() => handleAddLaborService(activeActionItem)}
                              className="bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 px-2 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                              title={`Agregar mano de obra (+C$ ${Number(activeActionItem.precio_mano_obra || 0).toFixed(2)})`}
                            >
                              <Wrench size={12} className="text-amber-700" />
                              + M.O.
                            </button>
                          )}
                          {activeActionItem.image && (
                            <button
                              type="button"
                              onClick={() => setPreviewProduct(activeActionItem)}
                              className="bg-gray-100 hover:bg-gray-200 text-gray-700 border border-gray-200 p-1 rounded-lg cursor-pointer"
                              title="Ver foto ampliada del artículo seleccionado"
                            >
                              <Maximize2 size={13} />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openProductModal(activeActionItem, activeActionItem.sucursal, activeActionItem)}
                            className="bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 px-2.5 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                            title="Ver y editar detalles de la línea seleccionada (o doble clic)"
                          >
                            <Eye size={13} />
                            Ver / Editar
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setCart([]);
                          setSelectedCartItemKey(null);
                        }}
                        className="text-[11px] text-red-500 hover:text-red-700 font-bold px-2 py-1 rounded-lg hover:bg-red-50 transition-colors cursor-pointer"
                      >
                        Vaciar
                      </button>
                    </div>
                  )}
                </div>

                {cart.length === 0 ? (
                  <div className="py-8 px-4 text-center border-2 border-dashed border-gray-100 rounded-xl bg-gray-50/50">
                    <ShoppingCart className="mx-auto text-gray-300 mb-1.5" size={32} />
                    <p className="font-bold text-gray-700 text-sm">Esta factura está vacía</p>
                    <p className="text-xs text-gray-400 mt-0.5 max-w-xs mx-auto">
                      Busca un producto o escanea su código para agregarlo a la tabla.
                    </p>
                  </div>
                ) : (
                  <div className="overflow-x-auto border border-gray-100 rounded-xl">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead className="bg-gray-50 text-gray-500 font-bold uppercase text-[10px] border-b border-gray-100">
                        <tr>
                          <th className="px-2.5 py-2 whitespace-nowrap">Cód.</th>
                          <th className="px-2.5 py-2">Artículo / Servicio</th>
                          <th className="px-2 py-2 text-center whitespace-nowrap">Cant.</th>
                          <th className="px-2.5 py-2 text-right whitespace-nowrap">P. Unit.</th>
                          <th className="px-2.5 py-2 text-right whitespace-nowrap">Total</th>
                          <th className="px-1.5 py-2 w-8"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {cart.map((item) => {
                          const itemKey = getItemKey(item);
                          const isSelected = activeActionItem && getItemKey(activeActionItem) === itemKey;
                          const effectiveDiscount = getItemDiscount(item);
                          const grossSubtotal = getItemGrossSubtotal(item);
                          const itemSubtotal = grossSubtotal - effectiveDiscount;
                          const itemBranch = item.sucursal || sucursal;
                          const stockInBranch = item.type === 'servicio' ? '∞' : getStock(item.id, itemBranch);
                          const stepQty = item.es_venta_granel ? 0.25 : 1;
                          const codeTxt = item.codigo_visible || item.sku || (item.id && !item.id.startsWith('-') ? item.id : 'PROD');
                          const tooltip = [
                            item.name,
                            item.detalle_servicio ? `Detalle: ${item.detalle_servicio}` : null,
                            `Sede: ${getBranchShort(itemBranch)} (${stockInBranch} disp.)`,
                            item.unidad_medida ? `Unidad: ${item.unidad_medida}` : null,
                            effectiveDiscount > 0 ? `Descuento: -C$ ${effectiveDiscount.toFixed(2)}` : null,
                            'Doble clic para ver/editar'
                          ].filter(Boolean).join(' | ');

                          return (
                            <tr
                              key={itemKey}
                              onClick={() => setSelectedCartItemKey(itemKey)}
                              onDoubleClick={() => openProductModal(item, item.sucursal, item)}
                              title={tooltip}
                              className={`cursor-pointer transition-colors ${
                                isSelected
                                  ? 'bg-blue-50/90 border-l-4 border-l-blue-600'
                                  : 'hover:bg-gray-50/80'
                              }`}
                            >
                              <td className="px-2.5 py-1.5 font-mono text-[11px] font-bold text-gray-500 whitespace-nowrap">
                                {codeTxt}
                              </td>
                              <td className="px-2.5 py-1.5 min-w-[160px] max-w-[290px]">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  {item.type === 'servicio' && (
                                    <Wrench size={12} className={`shrink-0 ${item.requiere_mecanico === false ? 'text-sky-600' : 'text-purple-600'}`} />
                                  )}
                                  <span className="font-bold text-gray-900 truncate">
                                    {item.name}
                                    {item.detalle_servicio ? ` · ${item.detalle_servicio}` : ''}
                                  </span>
                                  {item.type !== 'servicio' && (
                                    <span className="text-[9px] font-extrabold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 shrink-0 uppercase">
                                      {getBranchShort(itemBranch)}
                                    </span>
                                  )}
                                  {item.es_venta_granel && (
                                    <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-700 shrink-0">
                                      Granel
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="px-2 py-1.5 text-center whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                                <div className="inline-flex items-center bg-white border border-gray-200 rounded-lg overflow-hidden shadow-2xs">
                                  <button
                                    type="button"
                                    onClick={() => updateCartQty(itemKey, Math.round((item.qty - stepQty) * 1000) / 1000)}
                                    className="w-6 h-6 flex items-center justify-center text-gray-600 hover:bg-gray-100 font-bold active:scale-95 cursor-pointer"
                                    title={`Restar ${stepQty}`}
                                  >
                                    <Minus size={11} />
                                  </button>
                                  <span className="min-w-7 px-1 text-center font-black text-gray-800 text-xs">
                                    {item.qty}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => updateCartQty(itemKey, Math.round((item.qty + stepQty) * 1000) / 1000)}
                                    className="w-6 h-6 flex items-center justify-center text-gray-600 hover:bg-gray-100 font-bold active:scale-95 cursor-pointer"
                                    title={`Sumar ${stepQty}`}
                                  >
                                    <Plus size={11} />
                                  </button>
                                </div>
                              </td>
                              <td className="px-2.5 py-1.5 text-right font-mono text-gray-600 whitespace-nowrap">
                                C$ {Number(item.price || 0).toFixed(2)}
                              </td>
                              <td className="px-2.5 py-1.5 text-right font-mono font-black text-blue-900 whitespace-nowrap">
                                C$ {itemSubtotal.toFixed(2)}
                                {effectiveDiscount > 0 && (
                                  <span className="ml-1 text-[10px] font-bold text-rose-600">
                                    (-{effectiveDiscount.toFixed(0)})
                                  </span>
                                )}
                              </td>
                              <td className="px-1.5 py-1.5 text-center whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setCart(cart.filter(c => getItemKey(c) !== itemKey));
                                    if (selectedCartItemKey === itemKey) setSelectedCartItemKey(null);
                                  }}
                                  className="text-gray-400 hover:text-red-500 hover:bg-red-50 p-1 rounded-lg transition-colors cursor-pointer"
                                  title="Eliminar línea"
                                >
                                  <Trash2 size={14} />
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })()}
        </div>

        {/* Lado Derecho (Resumen y Cobro) */}
        <div id="resumen-cobro-pos" className="space-y-2 lg:sticky lg:top-[48px] h-fit">
          <div className="bg-white p-3 rounded-xl shadow-sm border border-gray-100 border-t-4 border-t-blue-600 space-y-2">
            <div className="flex items-center justify-between gap-1.5 border-b border-gray-100 pb-1.5">
              <h2 className="font-black text-gray-400 uppercase tracking-wider text-[10px] shrink-0">Resumen</h2>
              <div className="flex items-center gap-1.5 min-w-0">
                <span className={`font-black text-[11px] px-2 py-0.5 rounded-full border truncate ${
                  metodoPago === 'Efectivo'
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : metodoPago === 'Transferencia'
                      ? 'bg-blue-50 text-blue-800 border-blue-200'
                      : metodoPago === 'Tarjeta'
                        ? 'bg-purple-50 text-purple-800 border-purple-200'
                        : metodoPago === 'Crédito Empleado'
                          ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                          : 'bg-amber-50 text-amber-800 border-amber-200'
                }`}>
                  {metodoPago}
                </span>
                <span className="text-[11px] text-gray-500 shrink-0">
                  Arts: <strong className="text-gray-900">{cart.reduce((sum, i) => sum + i.qty, 0)}</strong>
                </span>
              </div>
            </div>

            <div className="space-y-1 text-xs">
              <div className="flex justify-between text-gray-500 gap-2">
                <span>Subtotal Bruto:</span>
                <span className="font-semibold text-gray-700 font-mono">C$ {subtotalBruto.toFixed(2)}</span>
              </div>
              {totalDescuentos > 0 && (
                <div className="flex justify-between text-red-600 font-bold gap-2">
                  <span>Descuentos:</span>
                  <span className="font-mono">- C$ {totalDescuentos.toFixed(2)}</span>
                </div>
              )}
            </div>

            {/* Descuento General a la Factura */}
            {cart.length > 0 && canManualDiscount && (
              <div className="bg-emerald-50/60 border border-emerald-200/80 rounded-lg p-2 space-y-1.5">
                <div className="flex items-center justify-between gap-1.5 flex-wrap">
                  <span className="text-[10px] font-black uppercase text-emerald-900 flex items-center gap-1">
                    <Percent size={11} className="text-emerald-700" />
                    Desc. General
                  </span>
                  <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full ${
                    globalDiscRule.mode === 'libre'
                      ? 'bg-emerald-100 text-emerald-800'
                      : globalDiscRule.mode === 'bloqueado'
                        ? 'bg-rose-100 text-rose-700'
                        : 'bg-white text-gray-700 border border-emerald-200'
                  }`}>
                    {globalDiscRule.shortLabel}
                  </span>
                </div>

                {totalMaxDiscountAllowedInCart <= 0 ? (
                  <p className="text-[10px] text-rose-700 font-medium leading-tight">
                    Los artículos en carrito no permiten descuento.
                  </p>
                ) : (
                  <div className="flex items-center gap-1">
                    <div className="flex-1 min-w-0 flex items-center bg-white border border-emerald-200 rounded-lg overflow-hidden focus-within:ring-2 focus-within:ring-emerald-400">
                      <input
                        type="text"
                        inputMode="decimal"
                        lang="en-US"
                        autoComplete="off"
                        value={generalDiscVal}
                        onChange={(e) => setGeneralDiscVal(sanitizeDecimalInput(e.target.value))}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleApplyGeneralDiscount();
                          }
                        }}
                        placeholder="0"
                        className="w-full min-w-0 px-1.5 py-1 text-center text-xs font-bold text-red-600 outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setGeneralDiscMode(prev => prev === 'C$' ? '%' : 'C$')}
                        className="px-2 py-1 bg-gray-100 hover:bg-gray-200 text-gray-700 border-l text-[10px] font-black cursor-pointer shrink-0"
                        title="Alternar entre C$ y %"
                      >
                        {generalDiscMode}
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={handleApplyGeneralDiscount}
                      className="px-2 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[10px] font-black cursor-pointer shrink-0"
                    >
                      Aplicar
                    </button>
                    {totalDescuentos > 0 && (
                      <button
                        type="button"
                        onClick={handleClearGeneralDiscount}
                        className="px-1.5 py-1 bg-white hover:bg-rose-50 text-rose-600 border border-rose-200 rounded-lg text-[10px] font-bold cursor-pointer shrink-0"
                        title="Quitar todos los descuentos"
                      >
                        Quitar
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Desglose Multisucursal cuando hay productos de distintas sucursales */}
            {isMultiSucursal && (
              <div className="p-2 bg-purple-50 rounded-lg border border-purple-200 text-[11px] space-y-1 mt-1">
                <div className="font-bold text-purple-900 flex items-center justify-between gap-1">
                  <span className="flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-purple-600 animate-pulse"></span>
                    Multisucursal
                  </span>
                  <span className="text-[9px] bg-purple-200 text-purple-800 px-1.5 py-0.5 rounded font-black">
                    {uniqueSucursalesInCart.length} FACTURAS
                  </span>
                </div>
                <div className="space-y-0.5 divide-y divide-purple-100">
                  {branchBreakdown.map((b) => (
                    <div key={b.sucursalId} className="flex justify-between items-center pt-0.5 text-purple-800">
                      <div className="truncate">
                        <span className="font-bold">{b.short}</span>
                        <span className="text-gray-500 text-[10px] ml-1">({b.itemsCount})</span>
                      </div>
                      <span className="font-black font-mono shrink-0">C$ {b.total.toFixed(2)}</span>
                    </div>
                  ))}
                </div>
                <div className="text-[9px] text-purple-700 italic border-t border-purple-100 pt-0.5 leading-tight">
                  * 1 factura y Kardex separado por sucursal.
                </div>
              </div>
            )}

            {/* Opción: Dejar mercancía en custodia / pendiente de retiro */}
            <div className="bg-amber-50/70 border border-amber-200/90 rounded-lg p-2">
              <label className="flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={mercanciaQuedaPendiente}
                  onChange={(e) => setMercanciaQuedaPendiente(e.target.checked)}
                  className="w-3.5 h-3.5 rounded text-blue-600 accent-blue-600 cursor-pointer shrink-0"
                />
                <Clock size={13} className="text-amber-700 shrink-0" />
                <span className="text-[11px] font-bold text-amber-950 leading-tight">
                  Mercancía en custodia / pendiente
                </span>
              </label>
              {mercanciaQuedaPendiente && (
                <div className="mt-1.5 pl-4 space-y-1.5">
                  <p className="text-[10px] text-amber-800 leading-tight">
                    Se generará un expediente en <strong>Pendientes de Entrega</strong> para emitir la Orden de Entrega cuando el cliente retire sus piezas.
                  </p>

                  {/* Selector de Modalidad: Todo vs Parcial */}
                  <div className="flex items-center gap-1 p-0.5 bg-amber-100/70 rounded-md text-[10px] font-bold">
                    <button
                      type="button"
                      onClick={() => setCustodiaModalidad('todo')}
                      className={`flex-1 py-1 px-1.5 rounded transition-all text-[10px] leading-tight ${
                        custodiaModalidad === 'todo'
                          ? 'bg-amber-700 text-white shadow-xs'
                          : 'text-amber-900 hover:bg-amber-200/60'
                      }`}
                    >
                      Toda ({cart.filter(i => i.type !== 'servicio').reduce((s, i) => s + (Number(i.qty) || 1), 0)} pzs)
                    </button>
                    <button
                      type="button"
                      onClick={() => setCustodiaModalidad('parcial')}
                      className={`flex-1 py-1 px-1.5 rounded transition-all text-[10px] leading-tight ${
                        custodiaModalidad === 'parcial'
                          ? 'bg-amber-700 text-white shadow-xs'
                          : 'text-amber-900 hover:bg-amber-200/60'
                      }`}
                    >
                      Parcial
                    </button>
                  </div>

                  {/* Detalle por producto si es Retiro Parcial */}
                  {custodiaModalidad === 'parcial' && (
                    <div className="space-y-1 pt-1 border-t border-amber-200/60 max-h-44 overflow-y-auto pr-0.5">
                      <p className="text-[9px] font-bold text-amber-950 uppercase">
                        Unidades en custodia:
                      </p>
                      {cart.filter(item => item.type !== 'servicio').map(item => {
                        const iKey = getItemKey(item);
                        const maxQty = Number(item.qty || 1);
                        const rawPnd = custodiaCantidades[iKey] !== undefined ? custodiaCantidades[iKey] : custodiaCantidades[item.id];
                        const currentPnd = rawPnd !== undefined
                          ? Number(rawPnd)
                          : maxQty;
                        const seLlevaAhora = Math.max(0, maxQty - currentPnd);

                        return (
                          <div key={iKey} className="bg-white/90 p-1.5 rounded-md border border-amber-200 flex items-center justify-between gap-1.5 text-[11px]">
                            <div className="min-w-0 flex-1">
                              <p className="font-bold text-gray-900 truncate leading-tight">{item.name}</p>
                              <p className="text-[9px] text-gray-500 font-mono">
                                Tot: {maxQty} | <span className="text-emerald-700 font-bold">Hoy: {seLlevaAhora}</span>
                              </p>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <div className="flex items-center border border-gray-300 rounded bg-white">
                                <button
                                  type="button"
                                  onClick={() => {
                                    const next = Math.max(0, currentPnd - 1);
                                    setCustodiaCantidades({ ...custodiaCantidades, [iKey]: next });
                                  }}
                                  className="w-5 h-5 flex items-center justify-center font-bold text-gray-600 hover:bg-gray-100"
                                >
                                  -
                                </button>
                                <span className="w-5 text-center font-bold font-mono text-[11px]">
                                  {currentPnd}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const next = Math.min(maxQty, currentPnd + 1);
                                    setCustodiaCantidades({ ...custodiaCantidades, [iKey]: next });
                                  }}
                                  className="w-5 h-5 flex items-center justify-center font-bold text-gray-600 hover:bg-gray-100"
                                >
                                  +
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="pt-2 border-t border-gray-100 space-y-0.5">
              <div className="flex items-baseline justify-between gap-1">
                <span className="text-xs font-black text-blue-900 uppercase">TOTAL</span>
                <span className="text-[9px] font-semibold text-gray-400">
                  Cuota Fija · 0% IVA
                </span>
              </div>
              <div className="text-right">
                <span className="block text-xl sm:text-2xl font-black text-blue-900 leading-tight font-mono break-words">
                  {monedaFactura === 'USD'
                    ? `$ ${(total / tipoCambio).toFixed(2)} USD`
                    : `C$ ${total.toFixed(2)}`}
                </span>
                {monedaFactura === 'USD' ? (
                  <span className="block text-[10px] font-semibold text-gray-500 font-mono">
                    (C$ {total.toFixed(2)} • T.C. {tipoCambio.toFixed(2)})
                  </span>
                ) : (
                  <span className="block text-[10px] font-semibold text-emerald-700 font-mono">
                    ≈ ${(total / tipoCambio).toFixed(2)} USD (T.C. {tipoCambio.toFixed(2)})
                  </span>
                )}
              </div>
            </div>
          </div>

          <button 
            onClick={handleInitiateCheckout}
            disabled={loading || cart.length === 0}
            className="w-full bg-green-600 hover:bg-green-700 disabled:bg-gray-300 disabled:cursor-not-allowed text-white font-black text-sm py-2.5 px-4 rounded-xl flex items-center justify-center gap-2 shadow-lg shadow-green-100 transition-all active:scale-95 cursor-pointer"
          >
            {loading ? <Loader className="animate-spin" size={18} /> : <Save size={18} />}
            {isMultiSucursal ? `PROCESAR (${uniqueSucursalesInCart.length} FACTURAS)` : 'PROCESAR FACTURA'}
          </button>
        </div>

          </div>
        </div>
      )}

      {/* Modal Creación Rápida de Cliente por Cajero */}
      {isNewClientModalOpen && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-2 sm:p-4 backdrop-blur-sm animate-in fade-in duration-200 overflow-hidden">
          <div className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-md shadow-2xl overflow-hidden flex flex-col max-h-[92vh] animate-in zoom-in-95 duration-200">
            <div className="p-4 sm:p-5 border-b border-gray-100 flex justify-between items-center bg-gray-50/80 shrink-0">
              <div>
                <h2 className="text-base sm:text-lg font-black text-gray-800 flex items-center gap-2">
                  <UserPlus className="text-blue-600" size={20} />
                  Nuevo Cliente Rápido
                </h2>
                <p className="text-[11px] text-gray-400">Datos básicos. Privilegios de crédito son otorgados por gerencia.</p>
              </div>
              <button onClick={() => setIsNewClientModalOpen(false)} className="text-gray-400 hover:text-gray-600 font-bold text-xl leading-none">&times;</button>
            </div>
            
            <form onSubmit={handleCreateQuickClient} className="flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="p-4 sm:p-5 space-y-4 overflow-y-auto flex-1">
                <div>
                  <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Nombre Completo *</label>
                  <input 
                    required 
                    type="text" 
                    value={newClientForm.nombre} 
                    onChange={e => setNewClientForm({...newClientForm, nombre: e.target.value})} 
                    placeholder="Ej: Santos Gómez" 
                    className="w-full border p-2.5 rounded-lg outline-none focus:ring-2 focus:ring-blue-500 text-sm" 
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Teléfono</label>
                    <input 
                      type="text" 
                      value={newClientForm.telefono1} 
                      onChange={e => setNewClientForm({...newClientForm, telefono1: e.target.value})} 
                      placeholder="Ej: 8888-8888" 
                      className="w-full border p-2.5 rounded-lg outline-none focus:ring-2 focus:ring-blue-500 text-sm" 
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Cédula / RUC</label>
                    <input 
                      type="text" 
                      value={newClientForm.cedula} 
                      onChange={e => setNewClientForm({...newClientForm, cedula: e.target.value})} 
                      placeholder="Ej: 001-..." 
                      className="w-full border p-2.5 rounded-lg outline-none focus:ring-2 focus:ring-blue-500 text-sm" 
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Dirección</label>
                  <input 
                    type="text" 
                    value={newClientForm.direccion} 
                    onChange={e => setNewClientForm({...newClientForm, direccion: e.target.value})} 
                    placeholder="Ej: Barrio Central..." 
                    className="w-full border p-2.5 rounded-lg outline-none focus:ring-2 focus:ring-blue-500 text-sm" 
                  />
                </div>
              </div>

              <div className="p-3 sm:p-4 bg-gray-50 border-t border-gray-100 flex justify-end gap-3 shrink-0">
                <button 
                  type="button" 
                  onClick={() => setIsNewClientModalOpen(false)} 
                  className="px-4 py-2 rounded-xl text-gray-600 font-bold hover:bg-gray-100 text-sm transition-colors"
                >
                  Cancelar
                </button>
                <button 
                  type="submit" 
                  className="bg-blue-600 hover:bg-blue-700 text-white px-5 py-2 rounded-xl font-bold text-sm shadow-md shadow-blue-200 transition-colors"
                >
                  Guardar y Seleccionar
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL DE FINALIZACIÓN CON TICKET TÉRMICO POS-80 Y PDF */}
      {completedSale && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-2 sm:p-4 backdrop-blur-sm animate-in fade-in duration-200 overflow-hidden">
          <div className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-md shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
            <div className="p-3 sm:p-4 text-center border-b border-gray-100 bg-gray-50/80 flex justify-between items-center shrink-0 no-print print:hidden">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-bold text-green-700 bg-green-50 px-2.5 py-1 rounded-full border border-green-200">
                  {completedSalesList.length > 1 
                    ? `✓ Multisucursal (${completedSalesList.length} Facturas)`
                    : `✓ Factura: ${completedSale.numero_factura}`}
                </span>
                {completedSalesList.length > 1 && (
                  <span className="text-xs font-bold text-purple-700 bg-purple-50 px-2 py-0.5 rounded-full border border-purple-200">
                    {getBranchShort(completedSale.sucursal)}
                  </span>
                )}
              </div>
              <button onClick={() => { setCompletedSale(null); setCompletedSalesList([]); }} className="text-gray-400 hover:text-gray-600 font-bold text-xl">&times;</button>
            </div>

            {/* PESTAÑAS SELECTORAS SI HAY MÚLTIPLES FACTURAS EMITIDAS */}
            {completedSalesList.length > 1 && (
              <div className="flex items-center gap-1.5 p-2 bg-purple-50 border-b border-purple-100 overflow-x-auto shrink-0 no-print print:hidden">
                <span className="text-[11px] font-bold text-purple-900 uppercase shrink-0 pl-1">
                  Ver Factura:
                </span>
                {completedSalesList.map((s, idx) => {
                  const isSel = completedSale?.id === s.id;
                  return (
                    <button
                      key={s.id || idx}
                      type="button"
                      onClick={() => setCompletedSale(s)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all shrink-0 ${
                        isSel
                          ? 'bg-purple-600 text-white shadow-sm'
                          : 'bg-white text-purple-800 hover:bg-purple-100 border border-purple-200'
                      }`}
                    >
                      {s.numero_factura} ({getBranchShort(s.sucursal)})
                    </button>
                  );
                })}
              </div>
            )}
            
            {/* VISTA PREVIA DEL TICKET EN PANTALLA */}
            <div className="p-4 overflow-y-auto bg-gray-100 flex-1 flex justify-center">
              <TicketPrinter sale={completedSale} isPreview={true} />
            </div>

            {/* BOTONES DE IMPRESIÓN Y ACCIONES */}
            <div className="p-3 sm:p-4 bg-white border-t border-gray-100 space-y-2 shrink-0 no-print print:hidden">
              {completedSalesList.length > 1 ? (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-2">
                    <button 
                      onClick={handlePrint}
                      className="bg-blue-600 hover:bg-blue-700 text-white py-2.5 px-3 rounded-xl font-bold text-xs shadow-md shadow-blue-200 transition-all flex items-center justify-center gap-1.5 active:scale-95"
                      title={`Imprimir ticket de ${completedSale.numero_factura}`}
                    >
                      <Printer size={16} />
                      Imprimir Actual
                    </button>
                    <button 
                      onClick={handlePrintAll}
                      className="bg-purple-600 hover:bg-purple-700 text-white py-2.5 px-3 rounded-xl font-bold text-xs shadow-md shadow-purple-200 transition-all flex items-center justify-center gap-1.5 active:scale-95"
                      title="Imprimir todos los tickets secuencialmente"
                    >
                      <Printer size={16} />
                      Imprimir Todas ({completedSalesList.length})
                    </button>
                  </div>
                  <button 
                    onClick={handlePrint}
                    className="w-full bg-gray-800 hover:bg-gray-900 text-white py-2.5 px-4 rounded-xl font-bold text-xs shadow-sm transition-all flex items-center justify-center gap-2 active:scale-95"
                  >
                    <FileDown size={16} />
                    Descargar PDF ({completedSale.numero_factura})
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  <button 
                    onClick={handlePrint}
                    className="bg-blue-600 hover:bg-blue-700 text-white py-3 px-4 rounded-xl font-bold text-sm shadow-lg shadow-blue-200 transition-all flex items-center justify-center gap-2 active:scale-95"
                  >
                    <Printer size={18} />
                    Imprimir POS-80
                  </button>
                  <button 
                    onClick={handlePrint}
                    className="bg-gray-800 hover:bg-gray-900 text-white py-3 px-4 rounded-xl font-bold text-sm shadow-lg shadow-gray-200 transition-all flex items-center justify-center gap-2 active:scale-95"
                  >
                    <FileDown size={18} />
                    Descargar PDF
                  </button>
                </div>
              )}
              <button 
                onClick={() => { setCompletedSale(null); setCompletedSalesList([]); }}
                className="w-full text-gray-500 font-bold hover:bg-gray-100 py-2.5 rounded-xl text-sm transition-colors"
              >
                Cerrar y Nueva Factura
              </button>
            </div>
            
            {/* ELEMENTO OCULTO PARA LA IMPRESORA REAL */}
            <div className="hidden">
              <TicketPrinter ref={printRef} sale={completedSale} isPreview={false} />
              <div ref={multiPrintRef}>
                {completedSalesList.map((sItem) => (
                  <div key={sItem.id} style={{ pageBreakAfter: 'always', paddingBottom: '20px' }}>
                    <TicketPrinter sale={sItem} isPreview={false} />
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* BARRA FLOTANTE FIJA INFERIOR PARA MÓVIL */}
      {cart.length > 0 && (
        <div className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-gray-200 p-3 shadow-2xl flex items-center justify-between animate-in slide-in-from-bottom duration-200">
          <div>
            <span className="text-[10px] uppercase font-bold text-gray-400 block leading-tight">
              {cart.reduce((s, i) => s + i.qty, 0)} arts. en Factura
            </span>
            <span className="text-base font-black text-blue-900 leading-tight">
              Total: C$ {total.toFixed(2)}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                document.getElementById('lista-carrito-pos')?.scrollIntoView({ behavior: 'smooth' });
              }}
              className="px-3 py-2 rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold text-xs"
            >
              Ver Carrito
            </button>
            <button
              type="button"
              onClick={() => {
                document.getElementById('resumen-cobro-pos')?.scrollIntoView({ behavior: 'smooth' });
              }}
              className="px-4 py-2 rounded-xl bg-green-600 hover:bg-green-700 text-white font-black text-xs shadow-md shadow-green-200 flex items-center gap-1 active:scale-95"
            >
              <Save size={16} />
              Cobrar
            </button>
          </div>
        </div>
      )}

      {/* MODAL ERGONÓMICO DE CONFIGURACIÓN Y CANTIDAD DE PRODUCTO */}
      <ProductConfigModal
        isOpen={!!productConfigModal}
        onClose={() => setProductConfigModal(null)}
        config={productConfigModal}
        onSave={handleSaveProductConfig}
        SUCURSALES={SUCURSALES}
        getStock={getStock}
        clienteActualObj={clienteActualObj}
        isMostrador={isMostrador}
        hasPrivilegios={hasPrivilegios}
        descuentoEval={descuentoEval}
        metodoPago={metodoPago}
        politicasInventario={politicasInventario}
        puedeFacturarMultisucursal={puedeFacturarMultisucursal}
        usuarioSucursal={sucursalActiva || currentUserRealtime?.id_sucursal || user?.id_sucursal || 'SUC-01'}
      />

      {/* MODAL ESCÁNER DE CÓDIGO DE BARRAS POR CÁMARA */}
      <BarcodeScannerModal 
        isOpen={isScannerOpen} 
        onClose={() => setIsScannerOpen(false)} 
        onScanSuccess={(code) => handleBarcodeInput(code)} 
      />

      {/* MODAL VISUALIZADOR DE FOTO DE PRODUCTO */}
      <ImagePreviewModal 
        isOpen={!!previewProduct} 
        onClose={() => setPreviewProduct(null)} 
        product={previewProduct} 
      />

      {/* MODAL APERTURA DE CAJA (INICIAR TURNO) */}
      <CashOpenModal
        isOpen={isCashOpenModalOpen}
        onClose={() => setIsCashOpenModalOpen(false)}
        sucursal={sucursal}
        currentUser={currentUserRealtime || user}
        assignedCaja={userAssignedCaja}
        availableCajas={myOperableCajas}
        onOpenSuccess={(newT) => setActiveTurno(newT)}
      />

      {/* MODAL SALIDAS Y ENTREGAS DE EFECTIVO A GERENCIA */}
      <CashMovementModal
        isOpen={isCashMovementModalOpen}
        onClose={() => setIsCashMovementModalOpen(false)}
        activeTurno={activeTurno}
        currentUser={currentUserRealtime || user}
        onMovementAdded={() => {}}
      />

      {/* MODAL CIERRE Y ARQUEO FINAL DE CAJA */}
      <CashCloseModal
        isOpen={isCashCloseModalOpen}
        onClose={() => setIsCashCloseModalOpen(false)}
        activeTurno={activeTurno}
        currentUser={currentUserRealtime || user}
        salesList={salesList}
        onCloseSuccess={() => setActiveTurno(null)}
      />

      {/* MODAL CONTADOR INDEPENDIENTE DE BILLETES Y MONEDAS */}
      <MoneyCounterModal
        isOpen={isMoneyCounterOpen}
        onClose={() => setIsMoneyCounterOpen(false)}
      />

      {/* MODAL COBRO EN EFECTIVO Y CÁLCULO DE VUELTO INTERACTIVO */}
      <PaymentCashModal
        isOpen={isPaymentCashModalOpen}
        onClose={() => setIsPaymentCashModalOpen(false)}
        total={total}
        tipoCambio={tipoCambio}
        monedaFactura={monedaFactura}
        currentUser={effectivePosUser}
        onConfirm={(cashDetails) => {
          if (!canFacturarPos) {
            toast.error('No tienes permiso para emitir facturas.');
            return;
          }
          setIsPaymentCashModalOpen(false);
          processSale(cashDetails);
        }}
      />

      {/* MODAL FICHA Y EDICIÓN RÁPIDA DE CLIENTE DESDE POS */}
      <POSClientDetailsModal
        isOpen={isClientDetailsOpen}
        onClose={() => setIsClientDetailsOpen(false)}
        clienteObj={clienteActualObj}
        empleadoObj={empleadoVinculadoAlCliente}
        isAdminOrSuper={user?.rol === 'SuperAdmin' || user?.rol === 'Administrador'}
        autoOpen={autoOpenClientDetails}
        onToggleAutoOpen={(val) => {
          setAutoOpenClientDetails(val);
          try { localStorage.setItem('pos_auto_open_client_details', val ? '1' : '0'); } catch {}
        }}
        onClientUpdated={(updatedCli, prevName) => {
          if (updatedCli?.nombre && updatedCli.nombre !== prevName) {
            const nextName = updatedCli.nombre;
            const patch = { selectedCliente: { value: updatedCli.id, label: nextName } };
            if (activeTab.name === prevName) patch.name = nextName;
            updateActiveTab(patch);
          }
        }}
      />

      {/* CENTRO DE OPERACIONES DIRECTAS DESDE POS (FACTURAS, DEVOLUCIONES, ANULACIONES Y DEUDAS) */}
      <POSOperationsModal
        isOpen={posOpsModal.open}
        initialTab={posOpsModal.tab}
        onClose={() => setPosOpsModal((prev) => ({ ...prev, open: false }))}
        activeTurno={activeTurno}
        sucursal={sucursal}
        sucursalesList={sucursalesList}
        user={currentUserRealtime || user}
        clientes={clientes}
        empleados={empleados}
        onReprintSale={(sale) => {
          setCompletedSalesList([sale]);
          setCompletedSale(sale);
          setPosOpsModal({ open: false, tab: 'facturas' });
        }}
      />

      {/* MODAL COTIZACIONES / PROFORMAS */}
      {isCotizacionesModalOpen && (
        <div className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-2 sm:p-4 backdrop-blur-sm" onClick={() => setIsCotizacionesModalOpen(false)}>
          <div className="bg-white rounded-2xl w-full max-w-[95vw] sm:max-w-3xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]" onClick={(e) => e.stopPropagation()}>
            <div className="bg-slate-900 text-white px-4 py-3 flex items-center justify-between shrink-0">
              <div>
                <h3 className="font-black text-sm sm:text-base">Cotizaciones / Proformas ({cotizaciones.length})</h3>
                <p className="text-[11px] text-slate-300">Presupuestos guardados sin descontar stock ni afectar caja</p>
              </div>
              <button type="button" onClick={() => setIsCotizacionesModalOpen(false)} className="text-slate-400 hover:text-white cursor-pointer">
                <X size={18} />
              </button>
            </div>
            <div className="p-3 overflow-y-auto flex-1">
              {cotizaciones.length === 0 ? (
                <div className="p-8 text-center text-gray-400 text-xs">
                  No hay cotizaciones guardadas. Usa "Operaciones → Guardar Cotización" desde el carrito.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-800 text-white text-[10px] uppercase">
                      <tr>
                        <th className="px-2.5 py-2">Folio / Fecha</th>
                        <th className="px-2.5 py-2">Cliente</th>
                        <th className="px-2.5 py-2 text-center">Ítems</th>
                        <th className="px-2.5 py-2 text-right">Total</th>
                        <th className="px-2.5 py-2 text-center">Estado</th>
                        <th className="px-2.5 py-2 text-center">Acciones</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {cotizaciones.map((cot) => {
                        const isVencida = cot.fecha_vencimiento && new Date(cot.fecha_vencimiento) < new Date();
                        return (
                          <tr key={cot.id} className="hover:bg-slate-50">
                            <td className="px-2.5 py-2 whitespace-nowrap">
                              <span className="font-mono font-bold text-gray-900">{cot.folio || cot.id}</span>
                              <div className="text-[10px] text-gray-500">{cot.fecha ? formatDateNI(cot.fecha) : '-'}</div>
                            </td>
                            <td className="px-2.5 py-2 font-semibold text-gray-800 truncate max-w-[180px]">{cot.nombre_cliente || 'CLIENTE DE MOSTRADOR'}</td>
                            <td className="px-2.5 py-2 text-center font-mono">{Array.isArray(cot.items) ? cot.items.length : 0}</td>
                            <td className="px-2.5 py-2 text-right font-mono font-black text-blue-700 whitespace-nowrap">C$ {Number(cot.total || 0).toFixed(2)}</td>
                            <td className="px-2.5 py-2 text-center">
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${isVencida ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'}`}>
                                {isVencida ? 'Vencida' : (cot.estado || 'Vigente')}
                              </span>
                            </td>
                            <td className="px-2.5 py-2 text-center whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleLoadCotizacion(cot)}
                                  className="px-2 py-1 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 rounded-lg text-[11px] font-bold cursor-pointer"
                                >
                                  Cargar al POS
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteCotizacion(cot)}
                                  className="p-1 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg cursor-pointer"
                                  title="Eliminar cotización"
                                >
                                  <Trash2 size={14} />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            <div className="px-4 py-2.5 bg-gray-50 border-t border-gray-200 flex justify-end shrink-0">
              <button type="button" onClick={() => setIsCotizacionesModalOpen(false)} className="px-4 py-1.5 bg-slate-800 text-white rounded-lg text-xs font-bold cursor-pointer">
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
