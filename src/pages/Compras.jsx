import React, { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useSearchParams } from 'react-router-dom';
import { ref, onValue, push, set, update, remove, runTransaction, get } from 'firebase/database';
import { rtdb } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { 
  ShoppingBag, Search, Plus, Trash2, AlertCircle, TrendingDown, CheckCircle2,
  ScanBarcode, Package, PackagePlus, Maximize2, X, Minus, Truck, Building, FileText,
  Edit2, Percent, DollarSign, Gift, Sparkles, ChevronDown, ChevronUp, Calculator,
  ArrowDownLeft, ArrowRightLeft, RefreshCw, GitMerge
} from 'lucide-react';
import toast from 'react-hot-toast';
import Select from 'react-select';
import ConfirmModal from '../components/ConfirmModal';
import BarcodeScannerModal from '../components/BarcodeScannerModal';
import ImagePreviewModal from '../components/ImagePreviewModal';
import TokenizedSearchSelect from '../components/TokenizedSearchSelect';
import TraspasosManager from '../components/inventario/TraspasosManager';
import SalidasManager from '../components/inventario/SalidasManager';
import AjusteCruceManager from '../components/inventario/AjusteCruceManager';
import UnificacionCodigosManager from '../components/inventario/UnificacionCodigosManager';
import ModuleStatusBar from '../components/ui/ModuleStatusBar';
import { notifyMovementByEmail } from '../utils/emailNotificationService';
import { subscribeProductImages, resolveProductImage } from '../utils/storageService';
import { consumeNextConsecutiveAtomic, checkDuplicateCodigoVisible } from '../utils/consecutivosService';
import { reverseAndDeletePurchase, logSystemAudit } from '../utils/integrityService';
import { recalculateTurnoTotals } from '../utils/cashTurnoService';
import { round2, round3, sanitizeDecimalInput, parseDecimalInput } from '../utils/numberUtils';
import { useConfirm } from '../context/ConfirmContext';
import { can } from '../utils/routePermissions';
import { DEFAULT_UNIDADES_CATALOG, DEFAULT_UNIDADES_MEDIDA } from '../config/appConfig';
import { stripControlChars, sanitizeBarcode, findItemByBarcode, matchesProductSearch } from '../utils/barcodeService';
import {
  getLocalDateKey, getOffsetDateKey, getDocBranch, matchesDateFilter, formatSucursalLabel, formatDateNI
} from '../utils/dateUtils';

const getProductCode = (p) => p?.codigo_visible || p?.sku || p?.codigo || p?.id || '';

const MOVEMENT_TYPES = [
  {
    id: 'entrada',
    label: 'Entrada (Compras / Facturas)',
    shortLabel: 'Entrada',
    desc: 'Ingreso de facturas de proveedor, costo con IVA, descuentos, regalías y margen.',
    ribbonClass: 'bg-gradient-to-r from-emerald-600 to-teal-600 text-white shadow-emerald-600/20',
    badgeClass: 'bg-white/20 text-white',
    selectClass: 'bg-white text-emerald-900 border-emerald-200 focus:ring-emerald-300',
    topbarPillClass: 'bg-emerald-50 text-emerald-900 border-emerald-300 focus:ring-emerald-400',
    accentBorderClass: 'border-t-emerald-600'
  },
  {
    id: 'salida',
    label: 'Salida de Inventario',
    shortLabel: 'Salida',
    desc: 'Bajas por merma, producto dañado, consumo interno, garantía o extravío.',
    ribbonClass: 'bg-gradient-to-r from-rose-600 to-red-600 text-white shadow-rose-600/20',
    badgeClass: 'bg-white/20 text-white',
    selectClass: 'bg-white text-rose-900 border-rose-200 focus:ring-rose-300',
    topbarPillClass: 'bg-rose-50 text-rose-900 border-rose-300 focus:ring-rose-400',
    accentBorderClass: 'border-t-rose-600'
  },
  {
    id: 'traspaso',
    label: 'Traspaso entre Sucursales',
    shortLabel: 'Traspaso',
    desc: 'Traslado de repuestos entre sedes con Kardex atómico y hoja de remisión.',
    ribbonClass: 'bg-gradient-to-r from-orange-500 to-amber-500 text-white shadow-orange-500/20',
    badgeClass: 'bg-white/20 text-white',
    selectClass: 'bg-white text-orange-900 border-orange-200 focus:ring-orange-300',
    topbarPillClass: 'bg-orange-50 text-orange-900 border-orange-300 focus:ring-orange-400',
    accentBorderClass: 'border-t-orange-500'
  },
  {
    id: 'cruce',
    label: 'Ajuste por Cruce',
    shortLabel: 'Ajuste por Cruce',
    desc: 'Rebaja un código sobrante y suma el código faltante para corregir errores de despacho.',
    ribbonClass: 'bg-gradient-to-r from-purple-600 to-violet-600 text-white shadow-purple-600/20',
    badgeClass: 'bg-white/20 text-white',
    selectClass: 'bg-white text-purple-900 border-purple-200 focus:ring-purple-300',
    topbarPillClass: 'bg-purple-50 text-purple-900 border-purple-300 focus:ring-purple-400',
    accentBorderClass: 'border-t-purple-600'
  },
  {
    id: 'unificacion',
    label: 'Unificación de Códigos',
    shortLabel: 'Unificación',
    desc: 'Fusiona existencias e historial de dos códigos duplicados y libera el código sobrante.',
    ribbonClass: 'bg-gradient-to-r from-amber-400 to-yellow-400 text-amber-950 shadow-amber-400/25',
    badgeClass: 'bg-amber-950/10 text-amber-950',
    selectClass: 'bg-white text-amber-950 border-amber-300 focus:ring-amber-500',
    topbarPillClass: 'bg-amber-50 text-amber-950 border-amber-400 focus:ring-amber-500',
    accentBorderClass: 'border-t-amber-400',
    adminOnly: true
  }
];

export default function Compras() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [activeTab, setActiveTab] = useState('nueva'); // 'nueva' | 'historial' | 'sugerencias'
  const [isMovMenuOpen, setIsMovMenuOpen] = useState(false);
  const [topbarSlot, setTopbarSlot] = useState(null);
  const [allInventory, setAllInventory] = useState({});

  useEffect(() => {
    setTopbarSlot(document.getElementById('topbar-page-actions'));
  }, []);
  const { user, sucursalActiva } = useAuth();
  const visibleMovementTypes = useMemo(() => {
    const map = {
      entrada: 'movimientos.entrada',
      salida: 'movimientos.salida',
      traspaso: 'movimientos.traspaso',
      cruce: 'movimientos.cruce',
      unificacion: 'movimientos.unificar_codigos'
    };
    const filtered = MOVEMENT_TYPES.filter((m) => can(user, map[m.id]));
    return filtered.length > 0 ? filtered : MOVEMENT_TYPES.filter((m) => m.id === 'entrada' && can(user, 'movimientos.ver'));
  }, [user]);
  const validTipoIds = useMemo(() => visibleMovementTypes.map((m) => m.id), [visibleMovementTypes]);
  const [tipoMovimiento, setTipoMovimiento] = useState(() => {
    const t = searchParams.get('tipo');
    if (t && validTipoIds.includes(t)) return t;
    return validTipoIds[0] || 'entrada';
  });

  useEffect(() => {
    const t = searchParams.get('tipo');
    const resolved = (t && validTipoIds.includes(t)) ? t : (validTipoIds[0] || 'entrada');
    if (resolved !== tipoMovimiento) setTipoMovimiento(resolved);
  }, [searchParams, validTipoIds, tipoMovimiento]);

  const handleChangeTipoMovimiento = (nextTipo) => {
    setTipoMovimiento(nextTipo);
    if (nextTipo === 'entrada') {
      setSearchParams({}, { replace: true });
    } else {
      setSearchParams({ tipo: nextTipo }, { replace: true });
    }
  };

  useEffect(() => {
    const unsubAllInv = onValue(ref(rtdb, 'inventario'), (snap) => {
      setAllInventory(snap.exists() ? snap.val() : {});
    });
    return () => unsubAllInv();
  }, []);
  
  const [compras, setCompras] = useState([]);
  const [sugerencias, setSugerencias] = useState([]);
  const [sucursalesList, setSucursalesList] = useState([]);

  // Filtros de Historial de Compras
  const [histSearch, setHistSearch] = useState('');
  const [histSucursal, setHistSucursal] = useState('Todas');
  const [histMetodo, setHistMetodo] = useState('Todos');
  const [histPeriodo, setHistPeriodo] = useState('todo');
  const [histFechaEspecifica, setHistFechaEspecifica] = useState(() => getLocalDateKey());
  const [histFechaDesde, setHistFechaDesde] = useState(() => getOffsetDateKey(-6));
  const [histFechaHasta, setHistFechaHasta] = useState(() => getLocalDateKey());
  
  const [proveedores, setProveedores] = useState([]);
  const [cuentasBancarias, setCuentasBancarias] = useState([]);
  const [turnosAbiertos, setTurnosAbiertos] = useState([]);
  const [origenPagoContado, setOrigenPagoContado] = useState(''); // '' (obligatorio) | 'caja_gerencia' | 'caja_pos' | 'banco'
  const [cuentaBancariaId, setCuentaBancariaId] = useState('');
  const [turnoCajaId, setTurnoCajaId] = useState('');
  const [rawProductos, setRawProductos] = useState([]);
  const [imagesMap, setImagesMap] = useState({});
  const [inventario, setInventario] = useState({});
  const [categorias, setCategorias] = useState([]);
  const [ubicaciones, setUbicaciones] = useState([]);
  const [unidadesMedidaDb, setUnidadesMedidaDb] = useState([]);
  const { confirmWithReason } = useConfirm();
  const isAdminOrSuper = user?.rol === 'SuperAdmin' || user?.rol === 'Administrador';
  const [showAnuladas, setShowAnuladas] = useState(false);
  const [sucursal, setSucursal] = useState(sucursalActiva || 'SUC-01');

  useEffect(() => {
    if (sucursalActiva) setSucursal(sucursalActiva);
  }, [sucursalActiva]);
  
  const [loading, setLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Hidratar productos con imágenes desde productos_imagenes o Cloudflare R2
  const productos = useMemo(() => {
    return rawProductos.map(p => ({
      ...p,
      image: resolveProductImage(p, imagesMap)
    }));
  }, [rawProductos, imagesMap]);

  // ================= ESTADO DE NUEVA COMPRA / FACTURA DE PROVEEDOR =================
  const [cart, setCart] = useState([]);
  const [selectedProveedor, setSelectedProveedor] = useState(null);
  const [numeroFactura, setNumeroFactura] = useState('');
  const [fechaFactura, setFechaFactura] = useState(() => getLocalDateKey());
  const [metodoPago, setMetodoPago] = useState('Crédito'); // 'Crédito' | 'Contado'
  const [diasCredito, setDiasCredito] = useState(30);
  const [regimenIva, setRegimenIva] = useState('exento'); // 'exento' | 'mas_iva' | 'incluido'
  const [descuentoGlobalValor, setDescuentoGlobalValor] = useState(0);
  const [descuentoGlobalTipo, setDescuentoGlobalTipo] = useState('C$'); // 'C$' | '%'
  const [fleteTransporte, setFleteTransporte] = useState(0);
  
  const [searchProd, setSearchProd] = useState('');
  
  // Modales
  const [confirmModal, setConfirmModal] = useState({ isOpen: false, title: '', message: '', onConfirm: null });
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [previewProduct, setPreviewProduct] = useState(null);
  
  // Modal Crear Nuevo Producto
  const [isNewProductModalOpen, setIsNewProductModalOpen] = useState(false);
  const [newProductForm, setNewProductForm] = useState({
    name: '',
    id: '',
    price: '',
    cost: '',
    cat: '',
    unidad_medida: 'Unidad',
    stock_minimo: 5,
    ubicacion: '',
    image: '',
    compatibilidad: []
  });

  // Modal Editar Producto Existente
  const [isEditProductModalOpen, setIsEditProductModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState(null);
  const [editProductForm, setEditProductForm] = useState({
    name: '',
    cat: '',
    unidad_medida: 'Unidad',
    ubicacion: '',
    compatibilidadText: '',
    image: ''
  });

  // Modal rápido para agregar Unidad de Medida desde Compras
  const [quickUnitModal, setQuickUnitModal] = useState({ isOpen: false, target: 'new', value: '', desc: '' });

  const unidadesMedida = useMemo(() => {
    const base = unidadesMedidaDb.length > 0 ? unidadesMedidaDb : DEFAULT_UNIDADES_MEDIDA;
    const extras = [newProductForm.unidad_medida, editProductForm.unidad_medida]
      .filter(u => u && !base.some(b => b.toLowerCase() === u.toLowerCase()));
    return [...base, ...extras];
  }, [unidadesMedidaDb, newProductForm.unidad_medida, editProductForm.unidad_medida]);

  const handleSaveQuickUnit = async (e) => {
    e?.preventDefault();
    if (isSubmitting) return;
    const name = quickUnitModal.value.trim();
    if (!name) return toast.error('El nombre de la unidad es requerido');
    const desc = quickUnitModal.desc?.trim() || '';

    setIsSubmitting(true);
    try {
      const existingMatch = unidadesMedida.find(u => u.toLowerCase() === name.toLowerCase());
      const finalUnit = existingMatch || name;
      if (!existingMatch) {
        if (unidadesMedidaDb.length === 0) {
          const newKey = push(ref(rtdb, 'catalogos/unidades_medida')).key;
          await update(ref(rtdb, 'catalogos/unidades_medida'), {
            ...DEFAULT_UNIDADES_CATALOG,
            [newKey]: { nombre: name, descripcion: desc }
          });
        } else {
          await push(ref(rtdb, 'catalogos/unidades_medida'), { nombre: name, descripcion: desc });
        }
        await logSystemAudit({
          modulo: 'Inventario',
          accion: 'CREAR_UNIDAD_RAPIDA',
          referencia: name,
          sucursal: sucursal || 'GLOBAL',
          usuario: user?.nombre_completo || user?.usuario || 'Compras',
          resumen: `Unidad de medida rápida agregada: ${name}.`
        }).catch(() => {});
        toast.success(`Unidad "${name}" agregada y seleccionada`);
      } else {
        toast(`La unidad "${existingMatch}" ya existe; seleccionada.`, { icon: 'ℹ️' });
      }

      if (quickUnitModal.target === 'edit') {
        setEditProductForm(prev => ({ ...prev, unidad_medida: finalUnit }));
      } else {
        setNewProductForm(prev => ({ ...prev, unidad_medida: finalUnit }));
      }
      setQuickUnitModal({ isOpen: false, target: 'new', value: '', desc: '' });
    } catch (err) {
      toast.error('Error al registrar unidad: ' + err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  // Modal Crear Nuevo Proveedor
  const [isNewProvModalOpen, setIsNewProvModalOpen] = useState(false);
  const [pendientesEntrega, setPendientesEntrega] = useState([]);
  const [newProvForm, setNewProvForm] = useState({
    nombre: '',
    ruc: '',
    telefono: '',
    direccion: '',
    contacto: ''
  });

  useEffect(() => {
    const provRef = ref(rtdb, 'proveedores');
    const prodRef = ref(rtdb, 'productos');
    const invRef = ref(rtdb, `inventario/${sucursal}`);
    const compRef = ref(rtdb, 'compras');
    const catRef = ref(rtdb, 'catalogos/categorias');
    const ubiRef = ref(rtdb, 'catalogos/ubicaciones');
    const uniRef = ref(rtdb, 'catalogos/unidades_medida');
    const pendientesRef = ref(rtdb, 'pendientes_entrega');
    const sucRef = ref(rtdb, 'configuracion/sucursales');

    const unsubSuc = onValue(sucRef, (snapshot) => {
      if (snapshot.exists()) {
        const val = snapshot.val();
        setSucursalesList(Object.keys(val).map(key => ({ id: key, ...val[key] })).filter(s => s.estado !== 'Inactiva'));
      } else {
        setSucursalesList([]);
      }
    });

    const unsubPendientes = onValue(pendientesRef, (snapshot) => {
      if (snapshot.exists()) {
        const val = snapshot.val();
        setPendientesEntrega(Object.keys(val).map(key => ({ id: key, ...val[key] })));
      } else {
        setPendientesEntrega([]);
      }
    });

    const unsubProv = onValue(provRef, (snapshot) => {
      if (snapshot.exists()) {
        setProveedores(Object.keys(snapshot.val()).map(key => ({ id: key, ...snapshot.val()[key] })));
      } else setProveedores([]);
    });

    const unsubProd = onValue(prodRef, (snapshot) => {
      if (snapshot.exists()) {
        setRawProductos(Object.keys(snapshot.val()).map(key => ({ id: key, ...snapshot.val()[key] })));
      } else setRawProductos([]);
    });

    const unsubImages = subscribeProductImages((map) => {
      setImagesMap(map);
    });

    const unsubInv = onValue(invRef, (snapshot) => {
      if (snapshot.exists()) {
        setInventario(snapshot.val());
      } else setInventario({});
    });

    const safetyTimer = setTimeout(() => setLoading(false), 3000);

    const unsubComp = onValue(compRef, (snapshot) => {
      if (snapshot.exists()) {
        const val = snapshot.val();
        const parsed = Object.keys(val).map(key => ({ id: key, ...val[key] }));
        parsed.sort((a, b) => new Date(b.fecha || 0) - new Date(a.fecha || 0));
        setCompras(parsed);
      } else setCompras([]);
      setLoading(false);
    }, () => setLoading(false));

    const unsubCat = onValue(catRef, (snapshot) => {
      if (snapshot.exists()) {
        setCategorias(Object.values(snapshot.val()).map(c => c.nombre));
      }
    });

    const unsubUbi = onValue(ubiRef, (snapshot) => {
      if (snapshot.exists()) {
        setUbicaciones(Object.values(snapshot.val()).map(u => u.nombre));
      }
    });

    const unsubUni = onValue(uniRef, (snapshot) => {
      if (snapshot.exists()) {
        setUnidadesMedidaDb(Object.values(snapshot.val()).map(u => u.nombre).filter(Boolean));
      } else {
        setUnidadesMedidaDb([]);
      }
    });

    const unsubBanc = onValue(ref(rtdb, 'cuentas_bancarias'), (snapshot) => {
      if (snapshot.exists()) {
        const list = Object.entries(snapshot.val())
          .map(([id, v]) => ({ id, ...v }))
          .filter(c => c && c.estado !== 'Inactiva');
        setCuentasBancarias(list);
      } else {
        setCuentasBancarias([]);
      }
    });

    const unsubTurnos = onValue(ref(rtdb, 'turnos_caja'), (snapshot) => {
      if (snapshot.exists()) {
        const list = Object.entries(snapshot.val())
          .map(([id, v]) => ({ id, ...v }))
          .filter(t => t && t.estado === 'Abierta');
        setTurnosAbiertos(list);
      } else {
        setTurnosAbiertos([]);
      }
    });

    return () => { 
      clearTimeout(safetyTimer);
      unsubProv(); unsubProd(); unsubImages(); unsubInv(); unsubComp(); unsubCat(); unsubUbi(); unsubUni(); unsubPendientes(); unsubSuc(); unsubBanc(); unsubTurnos();
    };
  }, [sucursal]);

  // Mapeo reactivo de mercancía en custodia pendiente por producto
  const custodiaPorProducto = useMemo(() => {
    const map = {};
    (pendientesEntrega || []).forEach(record => {
      if ((!record.sucursal || record.sucursal === sucursal) && record.estado !== 'Entregado') {
        (record.items || []).forEach(it => {
          const qtyPend = Number(it.cantidad_pendiente || 0);
          if (qtyPend > 0) {
            const pId = it.id_producto || it.id;
            if (pId) {
              map[pId] = (map[pId] || 0) + qtyPend;
            }
          }
        });
      }
    });
    return map;
  }, [pendientesEntrega, sucursal]);

  // Alertas de inventario mínimo sugerido y compensación de mercancía en custodia
  useEffect(() => {
    if (productos.length > 0 && Object.keys(inventario).length > 0) {
      const sugeridas = [];
      productos.forEach(prod => {
        const inv = inventario[prod.id];
        if (inv) {
          const stockActual = Number(inv.stock_actual) || 0;
          const stockMinimo = Number(inv.stock_minimo) || 0;
          const enCustodia = Number(custodiaPorProducto[prod.id]) || 0;
          const deficit = stockActual < 0 ? Math.abs(stockActual) : 0;

          if (stockActual <= stockMinimo || deficit > 0 || enCustodia > 0) {
            const faltanteBase = stockMinimo - stockActual > 0 ? (stockMinimo - stockActual) : 5;
            sugeridas.push({
              ...prod,
              stock_actual: stockActual,
              stock_minimo: stockMinimo,
              en_custodia: enCustodia,
              deficit,
              faltante: faltanteBase
            });
          }
        }
      });
      setSugerencias(sugeridas);
    }
  }, [productos, inventario, custodiaPorProducto]);

  // Búsqueda inteligente
  const filteredSearch = productos.filter(p => matchesProductSearch(p, searchProd));

  // ================= CÁLCULOS MATEMÁTICOS DE FACTURA Y COSTOS =================
  // Precalcular subtotales netos por línea para prorratear descuento global y flete
  const lineRawMap = cart.map((item) => {
    const qtyComprada = Math.max(0, round3(parseDecimalInput(item.qty) || 0));
    const bonifQty = Math.max(0, round3(parseDecimalInput(item.bonifQty) || 0));
    const totalUnidadesFisicas = round3(qtyComprada + bonifQty);
    const costoLista = Math.max(0, parseDecimalInput(item.costoLista) || 0);
    const subtotalBruto = round2(qtyComprada * costoLista);
    let descuentoMonto = 0;
    const descVal = parseDecimalInput(item.descuentoValor) || 0;
    if (item.descuentoTipo === '%') {
      descuentoMonto = round2((subtotalBruto * descVal) / 100);
    } else {
      descuentoMonto = round2(Math.min(subtotalBruto, Math.max(0, descVal)));
    }
    const subtotalNetoLinea = round2(Math.max(0, subtotalBruto - descuentoMonto));
    return { id: item.id, qtyComprada, bonifQty, totalUnidadesFisicas, costoLista, subtotalBruto, descuentoMonto, subtotalNetoLinea };
  });

  const globalSubtotalBruto = round2(lineRawMap.reduce((sum, l) => sum + l.subtotalBruto, 0));
  const globalDescuentosLineas = round2(lineRawMap.reduce((sum, l) => sum + l.descuentoMonto, 0));
  const subtotalDespuesLineas = round2(Math.max(0, globalSubtotalBruto - globalDescuentosLineas));

  let montoDescuentoGlobal = 0;
  const descGlobalValNum = parseDecimalInput(descuentoGlobalValor) || 0;
  if (descuentoGlobalTipo === '%') {
    montoDescuentoGlobal = round2((subtotalDespuesLineas * descGlobalValNum) / 100);
  } else {
    montoDescuentoGlobal = round2(Math.min(subtotalDespuesLineas, Math.max(0, descGlobalValNum)));
  }
  const fleteNum = round2(Math.max(0, parseDecimalInput(fleteTransporte) || 0));

  // Cálculo detallado por línea con IVA pos-descuento global, IVA Incluido y prorrateo de descuento/flete
  const calculateItemMetrics = (item) => {
    const raw = lineRawMap.find((l) => l.id === item.id) || {
      qtyComprada: Math.max(0, round3(parseDecimalInput(item.qty) || 0)),
      bonifQty: Math.max(0, round3(parseDecimalInput(item.bonifQty) || 0)),
      totalUnidadesFisicas: Math.max(0, round3((parseDecimalInput(item.qty) || 0) + (parseDecimalInput(item.bonifQty) || 0))),
      costoLista: Math.max(0, parseDecimalInput(item.costoLista) || 0),
      subtotalBruto: 0,
      descuentoMonto: 0,
      subtotalNetoLinea: 0
    };
    const peso = subtotalDespuesLineas > 0 ? (raw.subtotalNetoLinea / subtotalDespuesLineas) : (cart.length > 0 ? 1 / cart.length : 0);
    const descGlobalLinea = round2(montoDescuentoGlobal * peso);
    const fleteLinea = round2(fleteNum * peso);
    const basePostDesc = round2(Math.max(0, raw.subtotalNetoLinea - descGlobalLinea));

    let ivaMonto = 0;
    let montoAPagarLinea = basePostDesc;
    if (regimenIva === 'mas_iva' && item.aplicaIva) {
      ivaMonto = round2(basePostDesc * 0.15);
      montoAPagarLinea = round2(basePostDesc + ivaMonto);
    } else if (regimenIva === 'incluido' && item.aplicaIva) {
      const baseSinIva = round2(basePostDesc / 1.15);
      ivaMonto = round2(basePostDesc - baseSinIva);
      montoAPagarLinea = basePostDesc;
    }

    const costoTotalConFlete = round2(montoAPagarLinea + fleteLinea);
    const costoRealUnitario = raw.totalUnidadesFisicas > 0
      ? round2(costoTotalConFlete / raw.totalUnidadesFisicas)
      : 0;

    const precioVenta = parseDecimalInput(item.nuevoPrecioVenta) || 0;
    let margenPorcentaje = 0;
    if (precioVenta > 0 && costoRealUnitario > 0) {
      margenPorcentaje = Number((((precioVenta - costoRealUnitario) / precioVenta) * 100).toFixed(1));
    }

    return {
      qtyComprada: raw.qtyComprada,
      bonifQty: raw.bonifQty,
      totalUnidadesFisicas: raw.totalUnidadesFisicas,
      costoLista: raw.costoLista,
      subtotalBruto: raw.subtotalBruto,
      descuentoMonto: raw.descuentoMonto,
      descGlobalLinea,
      fleteLinea,
      subtotalNetoLinea: raw.subtotalNetoLinea,
      ivaMonto,
      montoAPagarLinea,
      costoRealUnitario,
      precioVenta,
      margenPorcentaje
    };
  };

  const globalIvaLineas = round2(cart.reduce((sum, item) => sum + calculateItemMetrics(item).ivaMonto, 0));
  const subtotalNetoFinal = round2(Math.max(0, subtotalDespuesLineas - montoDescuentoGlobal));
  const totalFacturaAPagar = round2(
    regimenIva === 'incluido'
      ? (subtotalNetoFinal + fleteNum)
      : (subtotalNetoFinal + globalIvaLineas + fleteNum)
  );
  const totalUnidadesFisicasBodega = round3(cart.reduce((sum, item) => sum + calculateItemMetrics(item).totalUnidadesFisicas, 0));

  // ================= ACCIONES DEL CARRITO DE COMPRAS =================
  const handleAddToCart = (prod) => {
    const existing = cart.find(item => item.id === prod.id);
    if (existing) {
      setCart(cart.map(item => item.id === prod.id ? { ...item, qty: round3((parseDecimalInput(item.qty) || 0) + 1) } : item));
      toast.success(`+1 ${prod.name} en la factura`);
    } else {
      const costoBase = Number(prod.cost) || 0;
      const precioBase = Number(prod.price) || (costoBase > 0 ? Number((costoBase * 1.35).toFixed(2)) : 0);
      let margenCalc = 35;
      if (precioBase > 0 && costoBase > 0) {
        margenCalc = Number((((precioBase - costoBase) / precioBase) * 100).toFixed(1));
      }

      setCart([...cart, { 
        ...prod, 
        qty: 1, 
        bonifQty: 0,
        costoLista: costoBase,
        descuentoValor: 0,
        descuentoTipo: '%',
        aplicaIva: regimenIva === 'mas_iva',
        nuevoPrecioVenta: precioBase,
        margenSugerido: margenCalc,
        actualizarPrecioVenta: true,
        expandedDetails: false
      }]);
      toast.success(`"${prod.name}" agregado a la factura`);
    }
  };

  // Modificar valores de una línea
  const updateCartItem = (id, updates) => {
    setCart(cart.map(item => {
      if (item.id !== id) return item;
      const updated = { ...item, ...updates };
      return updated;
    }));
  };

  // Cambio interactivo de Margen % -> Recalcula Precio de Venta
  const handleMargenChange = (id, nuevoMargen) => {
    const item = cart.find(i => i.id === id);
    if (!item) return;
    const cleaned = sanitizeDecimalInput(nuevoMargen);
    const { costoRealUnitario } = calculateItemMetrics(item);
    const m = parseDecimalInput(cleaned) || 0;
    let nuevoPrecio = item.nuevoPrecioVenta;
    if (cleaned === '') {
      nuevoPrecio = 0;
    } else if (m < 100 && costoRealUnitario > 0) {
      // Precio = Costo / (1 - Margen/100)
      nuevoPrecio = Number((costoRealUnitario / (1 - (m / 100))).toFixed(2));
    }
    updateCartItem(id, { margenSugerido: cleaned, nuevoPrecioVenta: nuevoPrecio });
  };

  // Cambio interactivo de Precio de Venta -> Recalcula Margen %
  const handlePrecioVentaChange = (id, nuevoPrecio) => {
    const item = cart.find(i => i.id === id);
    if (!item) return;
    const cleaned = sanitizeDecimalInput(nuevoPrecio);
    const { costoRealUnitario } = calculateItemMetrics(item);
    const p = parseDecimalInput(cleaned) || 0;
    let nuevoMargen = 0;
    if (p > 0 && costoRealUnitario > 0) {
      nuevoMargen = Number((((p - costoRealUnitario) / p) * 100).toFixed(1));
    }
    updateCartItem(id, { nuevoPrecioVenta: cleaned, margenSugerido: nuevoMargen });
  };

  // Lector de código de barras
  const handleBarcodeInput = (code) => {
    const cleaned = sanitizeBarcode(code);
    if (!cleaned) return;

    const match = findItemByBarcode(productos, cleaned);
    if (match) {
      handleAddToCart(match);
      setSearchProd('');
      toast.success(`⚡ Escaneado: ${match.name}`, { icon: '📦' });
    } else {
      toast.error(`No se encontró ningún producto con código: "${cleaned}".`);
      setNewProductForm(prev => ({
        ...prev,
        id: cleaned.toUpperCase(),
        name: sanitizeBarcode(searchProd)
      }));
    }
  };

  // Modal para Editar Producto Maestro
  const openEditProductModal = (prod) => {
    setEditingProduct(prod);
    setEditProductForm({
      name: prod.name || '',
      cat: prod.cat || categorias[0] || 'Repuestos',
      unidad_medida: prod.unidad_medida || 'Unidad',
      ubicacion: prod.ubicacion || '',
      compatibilidadText: (prod.compatibilidad || []).join(', '),
      image: prod.image || ''
    });
    setIsEditProductModalOpen(true);
  };

  const handleSaveEditedProduct = async (e) => {
    e.preventDefault();
    if (!editingProduct || isSubmitting) return;
    if (!editProductForm.name.trim()) return toast.error('El nombre no puede estar vacío');

    setIsSubmitting(true);
    try {
      const compatList = editProductForm.compatibilidadText
        .split(',')
        .map(t => t.trim())
        .filter(t => t.length > 0);

      const updates = {
        name: editProductForm.name.trim(),
        cat: editProductForm.cat,
        unidad_medida: editProductForm.unidad_medida || '',
        ubicacion: editProductForm.ubicacion,
        compatibilidad: compatList
      };

      // 1. Actualizar sólo campos editados en Firebase RTDB
      await update(ref(rtdb, `productos/${editingProduct.id}`), updates);
      await update(ref(rtdb, `inventario/${sucursal}/${editingProduct.id}`), {
        ubicacion: editProductForm.ubicacion || ''
      });

      // 2. Actualizar en la lista local de la compra
      setCart(cart.map(c => c.id === editingProduct.id ? { ...c, ...updates } : c));

      toast.success(`Producto "${updates.name}" actualizado en catálogo`);
      setIsEditProductModalOpen(false);
      setEditingProduct(null);
    } catch (err) {
      toast.error('Error al editar producto: ' + err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  // Guardar nuevo producto maestro y agregarlo a la factura
  const handleSaveNewProduct = async (e) => {
    e.preventDefault();
    if (isSubmitting) return;
    if (!newProductForm.name.trim()) return toast.error('Ingrese el nombre del producto');

    setIsSubmitting(true);
    try {
      const prodId = push(ref(rtdb, 'productos')).key;
      let codigoFinal = newProductForm.id.trim().toUpperCase();
      if (!codigoFinal) {
        const consumed = await consumeNextConsecutiveAtomic('productos');
        codigoFinal = consumed.codigoFormateado;
      }

      const dupCheck = await checkDuplicateCodigoVisible('productos', codigoFinal);
      if (dupCheck.isDuplicate) {
        toast.error(`Ya existe un producto con el código "${codigoFinal}".`);
        setIsSubmitting(false);
        return;
      }

      const costNum = Number(newProductForm.cost) || 0;
      const priceNum = Number(newProductForm.price) || (costNum > 0 ? Number((costNum * 1.35).toFixed(2)) : 0);

      const newProdData = {
        id: prodId,
        codigo_visible: codigoFinal,
        name: newProductForm.name.trim(),
        cost: costNum,
        price: priceNum,
        cat: newProductForm.cat || categorias[0] || 'Repuestos',
        unidad_medida: newProductForm.unidad_medida || 'Unidad',
        stock_minimo: Number(newProductForm.stock_minimo) || 5,
        ubicacion: newProductForm.ubicacion || '',
        has_image: false,
        compatibilidad: newProductForm.compatibilidad || [],
        fecha_actualizacion: new Date().toISOString()
      };

      const atomicNewProd = {};
      atomicNewProd[`productos/${prodId}`] = newProdData;
      atomicNewProd[`inventario/${sucursal}/${prodId}`] = {
        stock_actual: 0,
        stock_minimo: Number(newProductForm.stock_minimo) || 5,
        ubicacion: newProductForm.ubicacion || ''
      };

      await update(ref(rtdb), atomicNewProd);
      await logSystemAudit({
        modulo: 'Inventario',
        accion: 'CREAR_PRODUCTO_RAPIDO',
        entidadId: prodId,
        referencia: codigoFinal,
        sucursal,
        usuario: user?.nombre_completo || user?.usuario || 'Compras',
        resumen: `Producto creado desde Compras: ${newProdData.name} (${codigoFinal}), costo=${costNum}, precio=${priceNum}.`
      }).catch(() => {});

      handleAddToCart(newProdData);

      toast.success(`✨ "${newProdData.name}" creado y añadido a la factura`);
      setIsNewProductModalOpen(false);
      setSearchProd('');
      setNewProductForm({
        name: '', id: '', price: '', cost: '', cat: '', unidad_medida: 'Unidad', stock_minimo: 5, ubicacion: '', image: '', compatibilidad: []
      });
    } catch (err) {
      toast.error('Error al crear producto: ' + err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  // Guardar nuevo proveedor rápido
  const handleSaveNewProvider = async (e) => {
    e.preventDefault();
    if (!newProvForm.nombre.trim()) return toast.error('Ingrese el nombre del proveedor');

    try {
      const provRef = push(ref(rtdb, 'proveedores'));
      const provData = {
        nombre: newProvForm.nombre.trim(),
        ruc: newProvForm.ruc.trim() || '',
        telefono: newProvForm.telefono.trim() || '',
        direccion: newProvForm.direccion.trim() || '',
        contacto: newProvForm.contacto.trim() || ''
      };
      await set(provRef, provData);

      setSelectedProveedor({ value: provRef.key, label: provData.nombre });
      toast.success(`Proveedor "${provData.nombre}" registrado`);
      setIsNewProvModalOpen(false);
      setNewProvForm({ nombre: '', ruc: '', telefono: '', direccion: '', contacto: '' });
    } catch (err) {
      toast.error('Error al registrar proveedor: ' + err.message);
    }
  };

  // Procesar y confirmar la orden de compra
  const processPurchase = async () => {
    if (isSubmitting) return;
    if (cart.length === 0) return toast.error("Agregue al menos un producto a la compra");
    if (!selectedProveedor) return toast.error("Seleccione un proveedor");
    if (!numeroFactura.trim()) return toast.error("Ingrese el número de factura física del proveedor");
    if (metodoPago === 'Contado' && !origenPagoContado) {
      return toast.error('Selecciona obligatoriamente el origen del dinero antes de guardar la compra.');
    }
    if (metodoPago === 'Contado' && origenPagoContado === 'caja_pos' && !turnoCajaId) {
      return toast.error('Selecciona el turno de Caja POS abierto de donde sale el efectivo.');
    }
    if (metodoPago === 'Contado' && origenPagoContado === 'banco' && !cuentaBancariaId) {
      return toast.error('Selecciona la cuenta bancaria desde la cual se realizó el pago.');
    }

    // Prevenir factura de compra duplicada con lectura fresca en RTDB
    const normNumFac = numeroFactura.trim().toLowerCase();
    try {
      const freshComprasSnap = await get(ref(rtdb, 'compras'));
      const freshCompras = freshComprasSnap.exists() ? Object.values(freshComprasSnap.val()) : compras;
      const dupCompra = freshCompras.find(
        (c) =>
          c &&
          c.estado !== 'Anulada' &&
          c.id_proveedor === selectedProveedor.value &&
          String(c.numero_factura || '').trim().toLowerCase() === normNumFac
      );
      if (dupCompra) {
        return toast.error(
          `Ya existe una compra registrada con la factura "${numeroFactura.trim()}" para ${selectedProveedor.label}. Verifica antes de duplicar.`
        );
      }
    } catch (err) {
      return toast.error('No se pudo verificar duplicidad de factura: ' + err.message);
    }

    // Calcular compensación de custodia
    let compensadasTotal = 0;
    cart.forEach(item => {
      const currentStock = Number(inventario[item.id]?.stock_actual) || 0;
      const enCustodia = Number(custodiaPorProducto[item.id]) || 0;
      const deficit = currentStock < 0 ? Math.abs(currentStock) : 0;
      const m = calculateItemMetrics(item);
      const totalUnidades = m.totalUnidadesFisicas || 0;
      if (enCustodia > 0 || deficit > 0) {
        compensadasTotal += Math.min(totalUnidades, deficit > 0 ? deficit : enCustodia);
      }
    });

    const msgCustodia = compensadasTotal > 0
      ? `\n\n📦 Compensación de Custodia: Se compensarán automáticamente ${compensadasTotal} unidades pendientes de entrega a clientes, dejando el saldo excedente disponible para la venta.`
      : '';

    setConfirmModal({
      isOpen: true,
      title: 'Confirmar Ingreso de Factura de Proveedor',
      message: `¿Estás seguro de registrar la factura ${numeroFactura.trim()} de ${selectedProveedor.label} por un total de C$ ${totalFacturaAPagar.toLocaleString('es-NI', { minimumFractionDigits: 2 })}? Se ingresarán ${totalUnidadesFisicasBodega} unidades físicas al inventario y se actualizarán costos y precios maestros.${msgCustodia}`,
      onConfirm: executePurchase
    });
  };

  const executePurchase = async () => {
    if (isSubmitting) return;
    setConfirmModal({ ...confirmModal, isOpen: false });
    setIsSubmitting(true);
    const toastId = toast.loading("Procesando factura y actualizando inventario de forma atómica...");
    
    const stockRollbacks = [];
    let bankRollback = null;
    try {
      const compraRef = push(ref(rtdb, 'compras'));
      const compraId = compraRef.key;
      const nowIso = new Date().toISOString();
      const fechaFacturaIso = fechaFactura && !String(fechaFactura).includes('T')
        ? new Date(`${fechaFactura}T12:00:00-06:00`).toISOString()
        : new Date(fechaFactura).toISOString();
      const usuarioActual = user?.nombre_completo || user?.usuario || 'Compras';

      // 1. Aumentar Inventario atómicamente con runTransaction y capturar saldos exactos
      const stockSnapshots = {};
      for (const item of cart) {
        const m = calculateItemMetrics(item);
        const itemInvRef = ref(rtdb, `inventario/${sucursal}/${item.id}/stock_actual`);
        let stockBefore = 0;
        const txRes = await runTransaction(itemInvRef, (currentStock) => {
          stockBefore = Number(currentStock) || 0;
          return round3(stockBefore + m.totalUnidadesFisicas);
        });
        const stockAfter = round3(Number(txRes.snapshot.val()) || 0);
        stockSnapshots[item.id] = { stockBefore, stockAfter };
        stockRollbacks.push({ ref: itemInvRef, delta: m.totalUnidadesFisicas });
      }

      // 2. Construir lote atómico multi-ruta
      const atomicBatch = {};

      const newCompra = {
        id: compraId,
        fecha: fechaFacturaIso,
        fecha_registro: nowIso,
        sucursal,
        id_proveedor: selectedProveedor.value,
        nombre_proveedor: selectedProveedor.label,
        numero_factura: numeroFactura.trim(),
        metodo_pago: metodoPago,
        dias_credito: metodoPago === 'Crédito' ? diasCredito : 0,
        regimen_iva: regimenIva,
        descuento_global_monto: montoDescuentoGlobal,
        flete: round2(Math.max(0, parseDecimalInput(fleteTransporte) || 0)),
        total: totalFacturaAPagar,
        total_unidades: totalUnidadesFisicasBodega,
        estado: 'Completado',
        usuario_registro: usuarioActual,
        origen_pago: metodoPago === 'Crédito' ? 'credito_cxp' : origenPagoContado,
        id_cuenta_bancaria: (metodoPago === 'Contado' && origenPagoContado === 'banco') ? cuentaBancariaId : null,
        id_turno: (metodoPago === 'Contado' && origenPagoContado === 'caja_pos') ? turnoCajaId : null,
        items: cart.map(item => {
          const m = calculateItemMetrics(item);
          return {
            id_producto: item.id,
            nombre: item.name,
            cantidad_facturada: m.qtyComprada,
            cantidad_bonificada: m.bonifQty,
            total_unidades: m.totalUnidadesFisicas,
            costo_lista: m.costoLista,
            descuento_monto: m.descuentoMonto,
            iva_monto: m.ivaMonto,
            subtotal_linea: m.montoAPagarLinea,
            costo_real_unitario: m.costoRealUnitario,
            nuevo_precio_venta: m.precioVenta,
            margen_porcentaje: m.margenPorcentaje
          };
        })
      };
      atomicBatch[`compras/${compraId}`] = newCompra;

      // 3. Si es Crédito, registrar en CxP; si es Contado, asentar en Libro Diario
      if (metodoPago === 'Crédito') {
        const cxpKey = push(ref(rtdb, 'cxp')).key;
        const fechaVence = new Date(fechaFacturaIso);
        fechaVence.setDate(fechaVence.getDate() + Number(diasCredito));
        atomicBatch[`cxp/${cxpKey}`] = {
          id_proveedor: selectedProveedor.value,
          id_compra: compraId,
          numero_factura: numeroFactura.trim(),
          fecha_emision: fechaFacturaIso,
          fecha_vencimiento: fechaVence.toISOString(),
          monto_total: totalFacturaAPagar,
          saldo_pendiente: totalFacturaAPagar,
          estado: 'Pendiente',
          sucursal
        };
      } else {
        const movKey = push(ref(rtdb, 'movimientos_contables')).key;
        const cuentaObj = origenPagoContado === 'banco' ? cuentasBancarias.find(c => c.id === cuentaBancariaId) : null;
        const turnoObj = origenPagoContado === 'caja_pos' ? turnosAbiertos.find(t => t.id === turnoCajaId) : null;

        let metodoContable = 'Efectivo';
        let extraMovFields = {};

        if (origenPagoContado === 'banco' && cuentaObj) {
          metodoContable = 'Transferencia';
          const bankRef = ref(rtdb, `cuentas_bancarias/${cuentaObj.id}/saldo_actual`);
          const txBank = await runTransaction(bankRef, (cur) => {
            return round2((Number(cur) || 0) - totalFacturaAPagar);
          });
          bankRollback = { ref: bankRef, amount: totalFacturaAPagar };
          const saldoPost = round2(txBank.snapshot.val());
          const saldoAnt = round2(saldoPost + totalFacturaAPagar);
          const mbKey = push(ref(rtdb, 'movimientos_bancarios')).key;
          atomicBatch[`movimientos_bancarios/${mbKey}`] = {
            id_compra: compraId,
            id_cuenta: cuentaObj.id,
            nombre_cuenta: cuentaObj.alias,
            banco: cuentaObj.banco,
            moneda: cuentaObj.moneda,
            fecha: fechaFacturaIso,
            tipo: 'Egreso',
            razon_movimiento: 'Compra de Repuestos (Contado)',
            concepto: `Compra al contado factura ${numeroFactura.trim()} (${selectedProveedor.label})`,
            monto: totalFacturaAPagar,
            referencia_bancaria: numeroFactura.trim(),
            comprobante_relacionado: compraId,
            saldo_anterior: saldoAnt,
            saldo_posterior: saldoPost,
            beneficiario_o_depositante: selectedProveedor.label,
            usuario: usuarioActual,
            sucursal,
            notas: `Pago de compra registrado desde módulo Compras (${cuentaObj.alias})`
          };
          extraMovFields = {
            id_cuenta_bancaria: cuentaObj.id,
            nombre_cuenta_bancaria: cuentaObj.alias
          };
        } else if (origenPagoContado === 'caja_pos' && turnoObj) {
          metodoContable = 'Efectivo';
          const movCajaKey = push(ref(rtdb, `turnos_caja/${turnoObj.id}/movimientos`)).key;
          const movCajaData = {
            id: movCajaKey,
            id_compra: compraId,
            id_turno: turnoObj.id,
            numero_turno: turnoObj.numero_turno || '',
            sucursal: turnoObj.sucursal || sucursal,
            fecha: nowIso,
            sentido: 'egreso',
            tipo: 'Pago a Proveedor (Compra)',
            moneda: 'NIO',
            monto: totalFacturaAPagar,
            tipo_cambio: 1,
            monto_cordobas: totalFacturaAPagar,
            cajero: usuarioActual,
            recibido_por: selectedProveedor.label,
            motivo: `Compra contado Factura ${numeroFactura.trim()} (${selectedProveedor.label})`
          };
          atomicBatch[`turnos_caja/${turnoObj.id}/movimientos/${movCajaKey}`] = movCajaData;
          atomicBatch[`movimientos_caja/${movCajaKey}`] = movCajaData;
          extraMovFields = {
            id_movimiento_caja: movCajaKey,
            id_turno: turnoObj.id,
            id_caja: turnoObj.id_caja || null
          };
        }

        atomicBatch[`movimientos_contables/${movKey}`] = {
          fecha: fechaFacturaIso,
          tipo: 'Egreso',
          categoria: 'Pago a Proveedor (CxP)',
          concepto: `Compra al contado factura ${numeroFactura.trim()} (${selectedProveedor.label})`,
          monto: totalFacturaAPagar,
          metodo_pago: metodoContable,
          id_referencia: compraId,
          numero_comprobante: numeroFactura.trim(),
          beneficiario: selectedProveedor.label,
          sucursal,
          usuario: usuarioActual,
          ...extraMovFields
        };
      }

      // 4. Actualizar Costos/Precios en Catálogo y Asentar Kardex con saldos exactos
      for (const item of cart) {
        const m = calculateItemMetrics(item);
        const snap = stockSnapshots[item.id] || { stockBefore: 0, stockAfter: m.totalUnidadesFisicas };

        atomicBatch[`productos/${item.id}/cost`] = m.costoRealUnitario;
        if (item.actualizarPrecioVenta && m.precioVenta > 0) {
          atomicBatch[`productos/${item.id}/price`] = m.precioVenta;
        }

        const kardexKey = push(ref(rtdb, 'kardex')).key;
        atomicBatch[`kardex/${kardexKey}`] = {
          fecha: nowIso,
          id_sucursal: sucursal,
          id_producto: item.id,
          nombre_producto: item.name,
          tipo_movimiento: snap.stockBefore < 0 ? 'Entrada por Compra (Compensación Custodia/Déficit)' : 'Entrada por Compra',
          cantidad: m.totalUnidadesFisicas,
          stock_anterior: snap.stockBefore,
          stock_nuevo: snap.stockAfter,
          stock_resultante: snap.stockAfter,
          id_referencia: numeroFactura.trim(),
          id_proveedor: selectedProveedor.value,
          costo_unitario: m.costoRealUnitario,
          precio_venta: m.precioVenta,
          detalle: `${m.qtyComprada} facturadas${m.bonifQty > 0 ? ` + ${m.bonifQty} bonificación/regalía` : ''}`,
          usuario: usuarioActual
        };
      }

      const auditKey = push(ref(rtdb, 'auditoria_sistema')).key;
      atomicBatch[`auditoria_sistema/${auditKey}`] = {
        id: auditKey,
        fecha: nowIso,
        modulo: 'Compras',
        accion: 'REGISTRAR_COMPRA',
        entidad_id: compraId,
        referencia: numeroFactura.trim(),
        sucursal,
        usuario: usuarioActual,
        monto: totalFacturaAPagar,
        resumen: `Compra ${metodoPago} a ${selectedProveedor.label} (${cart.length} línea(s), ${totalUnidadesFisicasBodega} u. físicas, régimen ${regimenIva}).`
      };

      // 5. Commit atómico multi-ruta
      await update(ref(rtdb), atomicBatch);

      if (metodoPago === 'Contado' && origenPagoContado === 'caja_pos' && turnoCajaId) {
        await recalculateTurnoTotals(turnoCajaId);
      }

      // Notificación por correo (no bloqueante)
      notifyMovementByEmail({
        evento: 'entradas',
        titulo: `Compra / Entrada de Mercancía (${metodoPago})`,
        folio: numeroFactura.trim(),
        sucursal,
        usuario: usuarioActual,
        clienteOProveedor: selectedProveedor?.label || '',
        monto: totalFacturaAPagar,
        resumen: `Ingreso de ${cart.length} línea(s) (${totalUnidadesFisicasBodega} u. físicas) a bodega ${sucursal}. Método de pago: ${metodoPago}.`,
        items: newCompra.items.map((it) => ({
          nombre: it.nombre,
          cantidad: it.total_unidades,
          subtotal: it.subtotal_linea
        }))
      });

      toast.success("Factura de compra registrada y catálogo actualizado con éxito", { id: toastId });
      
      // Limpiar formulario
      setCart([]);
      setSelectedProveedor(null);
      setNumeroFactura('');
      setDescuentoGlobalValor(0);
      setFleteTransporte(0);
      setOrigenPagoContado('');
      setCuentaBancariaId('');
      setTurnoCajaId('');
      setActiveTab('historial');

    } catch (error) {
      // Rollback compensatorio si falló el commit después de alterar stock o banco
      for (const rb of stockRollbacks) {
        await runTransaction(rb.ref, (cur) => round3((Number(cur) || 0) - rb.delta)).catch(() => {});
      }
      if (bankRollback) {
        await runTransaction(bankRollback.ref, (cur) => round2((Number(cur) || 0) + bankRollback.amount)).catch(() => {});
      }
      console.error(error);
      toast.error("Error al procesar compra (cambios revertidos): " + error.message, { id: toastId });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteCompra = async (compra) => {
    if (!isAdminOrSuper) {
      return toast.error('Solo un Administrador o SuperAdmin puede anular compras.');
    }
    if (compra.estado === 'Anulada') {
      return toast.error('Esta compra ya está anulada.');
    }
    const num = compra.numero_factura || compra.id;
    const motivo = await confirmWithReason({
      title: `¿Anular Compra ${num}?`,
      message: `La factura de compra de ${compra.nombre_proveedor || 'Proveedor'} quedará marcada como ANULADA (conservando su historial) y se revertirán sus efectos:\n• Restará del inventario las unidades ingresadas\n• Registrará la salida por anulación en Kardex\n• Eliminará la CxP (solo si no tiene abonos) o egreso contable/bancario asociado.`,
      confirmText: 'Sí, Anular Compra',
      cancelText: 'Cancelar',
      isDanger: true,
      reasonLabel: 'Motivo de anulación obligatorio',
      reasonPlaceholder: 'Ej: Factura duplicada, error de proveedor o montos...'
    });
    if (!motivo) return;
    const toastId = toast.loading(`Anulando compra ${num} y revirtiendo stock...`);
    try {
      await reverseAndDeletePurchase(compra, user?.nombre_completo || user?.usuario || 'Administrador', motivo);
      toast.success(`Compra "${num}" anulada y stock revertido correctamente`, { id: toastId });
    } catch (err) {
      toast.error('No se pudo anular la compra: ' + err.message, { id: toastId, duration: 6000 });
    }
  };

  const currentMovementMeta = useMemo(
    () => visibleMovementTypes.find((m) => m.id === tipoMovimiento) || visibleMovementTypes[0] || MOVEMENT_TYPES[0],
    [visibleMovementTypes, tipoMovimiento]
  );

  const renderMovementIcon = (id, size = 15) => {
    if (id === 'salida') return <ArrowDownLeft size={size} />;
    if (id === 'traspaso') return <ArrowRightLeft size={size} />;
    if (id === 'cruce') return <RefreshCw size={size} />;
    if (id === 'unificacion') return <GitMerge size={size} />;
    return <ShoppingBag size={size} />;
  };

  return (
    <div className="space-y-2.5 animate-in fade-in duration-300 pb-10">

      {/* PORTAL AL TOPBAR FIJO: DESPLEGABLE DE TIPO DE MOVIMIENTO + PESTAÑAS DE ENTRADA (NUNCA SE SUPERPONE AL SCROLL) */}
      {topbarSlot && createPortal(
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
          {/* Selector desplegable compacto de Tipo de Movimiento */}
          <div className="flex items-center gap-1 shrink-0 min-w-0">
            <span className={`hidden sm:inline-flex p-1 rounded-lg border shrink-0 ${currentMovementMeta.topbarPillClass}`}>
              {renderMovementIcon(currentMovementMeta.id, 14)}
            </span>
            <select
              value={tipoMovimiento}
              onChange={(e) => {
                handleChangeTipoMovimiento(e.target.value);
                setIsMovMenuOpen(false);
              }}
              aria-label="Tipo de movimiento"
              className={`${currentMovementMeta.topbarPillClass} border py-1 px-2 text-xs font-black rounded-lg outline-none focus:ring-2 cursor-pointer max-w-[165px] sm:max-w-[205px] truncate`}
            >
              {visibleMovementTypes.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.shortLabel}
                </option>
              ))}
            </select>
          </div>

          {/* Controles de Entrada */}
          {tipoMovimiento === 'entrada' && (
            <>
              {/* Escritorio (xl+): pestañas segmentadas */}
              <div className="hidden xl:flex items-center bg-gray-100 p-0.5 rounded-lg border border-gray-200 gap-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setActiveTab('nueva')}
                  className={`px-2 py-1 rounded-md text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${activeTab === 'nueva' ? 'bg-emerald-600 text-white shadow-xs' : 'text-gray-600 hover:bg-white'}`}
                >
                  + Ingresar
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('historial')}
                  className={`px-2 py-1 rounded-md text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${activeTab === 'historial' ? 'bg-emerald-600 text-white shadow-xs' : 'text-gray-600 hover:bg-white'}`}
                >
                  Historial
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('sugerencias')}
                  className={`px-2 py-1 rounded-md text-xs font-bold transition-all flex items-center gap-1 cursor-pointer whitespace-nowrap ${activeTab === 'sugerencias' ? 'bg-rose-600 text-white shadow-xs' : 'text-gray-600 hover:bg-white'}`}
                >
                  Sugerencias
                  {sugerencias.length > 0 && (
                    <span className={`text-[10px] px-1.5 py-0 rounded-full font-bold leading-tight ${activeTab === 'sugerencias' ? 'bg-white text-rose-600' : 'bg-rose-500 text-white'}`}>
                      {sugerencias.length}
                    </span>
                  )}
                </button>
              </div>

              {/* Móvil/Tablet/Laptop compacto (< xl): botón desplegable Opciones */}
              <div className="xl:hidden relative shrink-0">
                <button
                  type="button"
                  onClick={() => setIsMovMenuOpen((prev) => !prev)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-900 text-xs font-black cursor-pointer"
                  aria-expanded={isMovMenuOpen}
                >
                  <span>Opciones</span>
                  <ChevronDown size={13} className={`transition-transform ${isMovMenuOpen ? 'rotate-180' : ''}`} />
                </button>

                {isMovMenuOpen && (
                  <>
                    <div className="fixed inset-0 z-40" onClick={() => setIsMovMenuOpen(false)} />
                    <div className="absolute left-0 sm:right-0 sm:left-auto top-full mt-2 w-60 bg-white border border-gray-200 rounded-2xl shadow-2xl p-2.5 z-50 space-y-1 text-gray-800">
                      <button
                        type="button"
                        onClick={() => { setActiveTab('nueva'); setIsMovMenuOpen(false); }}
                        className={`w-full px-3 py-2 rounded-xl text-xs font-bold text-left cursor-pointer ${activeTab === 'nueva' ? 'bg-emerald-600 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`}
                      >
                        + Ingresar Factura
                      </button>
                      <button
                        type="button"
                        onClick={() => { setActiveTab('historial'); setIsMovMenuOpen(false); }}
                        className={`w-full px-3 py-2 rounded-xl text-xs font-bold text-left cursor-pointer ${activeTab === 'historial' ? 'bg-emerald-600 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`}
                      >
                        Historial de Entradas
                      </button>
                      <button
                        type="button"
                        onClick={() => { setActiveTab('sugerencias'); setIsMovMenuOpen(false); }}
                        className={`w-full px-3 py-2 rounded-xl text-xs font-bold text-left flex items-center justify-between cursor-pointer ${activeTab === 'sugerencias' ? 'bg-rose-600 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`}
                      >
                        <span>Sugerencias de Compra</span>
                        {sugerencias.length > 0 && (
                          <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-black ${activeTab === 'sugerencias' ? 'bg-white text-rose-600' : 'bg-rose-500 text-white'}`}>
                            {sugerencias.length}
                          </span>
                        )}
                      </button>
                    </div>
                  </>
                )}
              </div>
            </>
          )}
        </div>,
        topbarSlot
      )}

      {/* Fallback compacto si aún no existe el slot del topbar */}
      {!topbarSlot && (
        <div className={`bg-white px-3 py-2 rounded-xl border border-gray-200 border-t-4 ${currentMovementMeta.accentBorderClass} flex items-center gap-2`}>
          <select
            value={tipoMovimiento}
            onChange={(e) => handleChangeTipoMovimiento(e.target.value)}
            aria-label="Tipo de movimiento"
            className={`${currentMovementMeta.topbarPillClass} border py-1 px-2 text-xs font-black rounded-lg outline-none cursor-pointer`}
          >
            {visibleMovementTypes.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* ================= SUBMODULOS DE MOVIMIENTOS ================= */}
      {tipoMovimiento === 'salida' && (
        <div className={`border-t-4 ${currentMovementMeta.accentBorderClass} rounded-xl`}>
          <SalidasManager
            user={user}
            sucursalesList={sucursalesList}
            productos={productos}
            inventarioAll={allInventory}
            sucursalDefault={sucursal}
          />
        </div>
      )}

      {tipoMovimiento === 'traspaso' && (
        <div className={`border-t-4 ${currentMovementMeta.accentBorderClass} rounded-xl`}>
          <TraspasosManager
            user={user}
            sucursalesProp={sucursalesList}
            productsProp={productos}
            inventoryProp={allInventory}
            compactHeader
          />
        </div>
      )}

      {tipoMovimiento === 'cruce' && (
        <div className={`border-t-4 ${currentMovementMeta.accentBorderClass} rounded-xl`}>
          <AjusteCruceManager
            user={user}
            sucursalesList={sucursalesList}
            productos={productos}
            inventarioAll={allInventory}
            sucursalDefault={sucursal}
          />
        </div>
      )}

      {tipoMovimiento === 'unificacion' && (
        <div className={`border-t-4 ${currentMovementMeta.accentBorderClass} rounded-xl`}>
          <UnificacionCodigosManager
            user={user}
            sucursalesList={sucursalesList}
            productos={productos}
            inventarioAll={allInventory}
          />
        </div>
      )}

      {/* ================= TAB: NUEVA COMPRA (ESTILO TABLA COMPACTA A ANCHO COMPLETO) ================= */}
      {tipoMovimiento === 'entrada' && activeTab === 'nueva' && (
        <div className="space-y-2.5">

          {/* BLOQUE 1: DATOS DEL COMPROBANTE Y PROVEEDOR */}
          <div className="bg-white p-3 rounded-xl shadow-xs border border-gray-200 border-t-4 border-t-emerald-600 space-y-2">
            <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-gray-100">
              <span className="text-[11px] font-black text-gray-500 uppercase tracking-wider flex items-center gap-1.5">
                <FileText size={14} className="text-emerald-600 shrink-0" />
                Datos del Comprobante y Proveedor
              </span>
              <span className="text-[10px] font-mono font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full shrink-0">
                {formatSucursalLabel(sucursal, sucursalesList)}
              </span>
            </div>

            {/* Fila 1: Sucursal, Proveedor, No. Factura, Fecha Emisión, IVA */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2">
              <div className="lg:col-span-2 min-w-0">
                <label className="block text-[10px] font-bold text-gray-600 uppercase mb-0.5">Sucursal Destino *</label>
                <select
                  value={sucursal}
                  onChange={(e) => setSucursal(e.target.value)}
                  className="w-full h-[42px] px-2 rounded-xl border border-gray-200 bg-gray-50 text-xs font-bold text-gray-800 outline-none focus:ring-2 focus:ring-emerald-400 cursor-pointer"
                >
                  {sucursalesList.length > 0 ? (
                    sucursalesList.map(s => (
                      <option key={s.id} value={s.id}>{formatSucursalLabel(s.id, sucursalesList)}</option>
                    ))
                  ) : (
                    <>
                      <option value="SUC-01">Sucursal Principal (SUC-01)</option>
                      <option value="SUC-02">Sucursal Norte (SUC-02)</option>
                    </>
                  )}
                </select>
              </div>

              <div className="lg:col-span-4 min-w-0">
                <label className="block text-[10px] font-bold text-gray-600 uppercase mb-0.5">Proveedor *</label>
                <div className="flex gap-1.5 items-center min-w-0">
                  <div className="flex-1 min-w-0">
                    <TokenizedSearchSelect
                      options={proveedores.map(p => ({
                        id: p.id,
                        value: p.id,
                        label: p.nombre,
                        sublabel: [p.telefono1, p.contacto ? `Contacto: ${p.contacto}` : '', p.ruc ? `RUC: ${p.ruc}` : ''].filter(Boolean).join(' • '),
                        searchFields: [p.nombre, p.telefono1, p.telefono2, p.contacto, p.ruc, p.direccion]
                      }))}
                      value={selectedProveedor?.value || selectedProveedor?.id}
                      onChange={(sel) => setSelectedProveedor(sel ? { value: sel.id, label: sel.label } : null)}
                      placeholder="Buscar proveedor..."
                      icon={Building}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsNewProvModalOpen(true)}
                    className="bg-blue-600 hover:bg-blue-700 text-white p-1.5 rounded-xl flex items-center justify-center shadow-xs h-[42px] w-[42px] transition-colors shrink-0 cursor-pointer"
                    title="Registrar Nuevo Proveedor Rápido"
                  >
                    <Plus size={18} />
                  </button>
                </div>
              </div>

              <div className="lg:col-span-2 min-w-0">
                <label className="block text-[10px] font-bold text-gray-600 uppercase mb-0.5">N.º Factura Física *</label>
                <input
                  type="text"
                  value={numeroFactura}
                  onChange={e => setNumeroFactura(e.target.value)}
                  placeholder="Ej: F-10294"
                  className="w-full h-[42px] border border-gray-200 px-2.5 rounded-xl focus:ring-2 focus:ring-emerald-400 outline-none text-xs uppercase font-mono font-bold"
                />
              </div>

              <div className="lg:col-span-2 min-w-0">
                <label className="block text-[10px] font-bold text-gray-600 uppercase mb-0.5">Fecha Emisión</label>
                <input
                  type="date"
                  value={fechaFactura}
                  onChange={e => setFechaFactura(e.target.value)}
                  className="w-full h-[42px] border border-gray-200 px-2 rounded-xl text-xs font-bold text-gray-700 outline-none focus:ring-2 focus:ring-emerald-400"
                />
              </div>

              <div className="lg:col-span-2 min-w-0">
                <label className="block text-[10px] font-bold text-gray-600 uppercase mb-0.5">Tratamiento IVA</label>
                <select
                  value={regimenIva}
                  onChange={e => {
                    const nuevoReg = e.target.value;
                    setRegimenIva(nuevoReg);
                    setCart(cart.map(c => ({
                      ...c,
                      aplicaIva: nuevoReg === 'mas_iva'
                    })));
                  }}
                  className="w-full h-[42px] border border-gray-200 px-2 rounded-xl bg-gray-50 text-xs font-bold text-gray-700 outline-none focus:ring-2 focus:ring-emerald-400 cursor-pointer"
                >
                  <option value="exento">Exenta (0%)</option>
                  <option value="mas_iva">+15% IVA</option>
                  <option value="incluido">IVA Incluido</option>
                </select>
              </div>
            </div>

            {/* Fila 2: Condición de Pago, Plazo / Origen de Dinero, Desc. Global, Flete */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2 pt-1.5 border-t border-gray-100 items-end">
              <div className="lg:col-span-2 min-w-0">
                <label className="block text-[10px] font-bold text-gray-600 uppercase mb-0.5">Condición de Pago *</label>
                <select
                  value={metodoPago}
                  onChange={(e) => setMetodoPago(e.target.value)}
                  className="w-full h-[36px] px-2 rounded-lg border border-gray-200 bg-white text-xs font-bold text-gray-800 outline-none focus:ring-2 focus:ring-emerald-400 cursor-pointer"
                >
                  <option value="Crédito">Crédito (CxP)</option>
                  <option value="Contado">Contado (Caja)</option>
                </select>
              </div>

              {metodoPago === 'Crédito' ? (
                <div className="lg:col-span-2 min-w-0">
                  <label className="block text-[10px] font-bold text-gray-600 uppercase mb-0.5">Plazo (Días)</label>
                  <select
                    value={diasCredito}
                    onChange={e => setDiasCredito(Number(e.target.value))}
                    className="w-full h-[36px] border border-gray-200 px-2 rounded-lg text-xs font-bold text-gray-700 outline-none focus:ring-2 focus:ring-emerald-400 cursor-pointer"
                  >
                    <option value="15">15 Días</option>
                    <option value="30">30 Días (Estándar)</option>
                    <option value="45">45 Días</option>
                    <option value="60">60 Días</option>
                  </select>
                </div>
              ) : (
                <>
                  <div className="lg:col-span-3 min-w-0">
                    <label className="block text-[10px] font-bold text-emerald-900 uppercase mb-0.5">Origen del Dinero *</label>
                    <select
                      required
                      value={origenPagoContado}
                      onChange={e => {
                        setOrigenPagoContado(e.target.value);
                        if (e.target.value !== 'caja_pos') setTurnoCajaId('');
                        if (e.target.value !== 'banco') setCuentaBancariaId('');
                      }}
                      className={`w-full h-[36px] border bg-white px-2 rounded-lg text-xs font-bold text-gray-800 outline-none focus:ring-2 cursor-pointer ${!origenPagoContado ? 'border-amber-400 ring-1 ring-amber-300 focus:ring-amber-400' : 'border-emerald-300 focus:ring-emerald-400'}`}
                    >
                      <option value="">— Seleccione origen —</option>
                      <option value="caja_gerencia">💵 Caja General / Gerencia</option>
                      <option value="caja_pos">🧾 Turno Caja POS Abierta</option>
                      <option value="banco">🏦 Cuenta Bancaria</option>
                    </select>
                  </div>

                  {origenPagoContado === 'caja_pos' && (
                    <div className="lg:col-span-3 min-w-0">
                      <label className="block text-[10px] font-bold text-emerald-900 uppercase mb-0.5">Turno Caja POS *</label>
                      {turnosAbiertos.length === 0 ? (
                        <div className="h-[36px] flex items-center text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 font-medium truncate">
                          Sin turnos abiertos
                        </div>
                      ) : (
                        <select
                          value={turnoCajaId}
                          onChange={e => setTurnoCajaId(e.target.value)}
                          className="w-full h-[36px] border border-emerald-200 bg-white px-2 rounded-lg text-xs font-bold text-gray-700 outline-none cursor-pointer"
                        >
                          <option value="">Selecciona turno abierto...</option>
                          {turnosAbiertos.map(t => (
                            <option key={t.id} value={t.id}>
                              {t.codigo_caja || t.id_caja} ({t.numero_turno || t.id}) — {t.cajero_nombre || 'Cajero'} [{t.sucursal || 'SUC-01'}]
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  )}

                  {origenPagoContado === 'banco' && (
                    <div className="lg:col-span-3 min-w-0">
                      <label className="block text-[10px] font-bold text-emerald-900 uppercase mb-0.5">Cuenta Bancaria *</label>
                      {cuentasBancarias.length === 0 ? (
                        <div className="h-[36px] flex items-center text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 font-medium truncate">
                          Sin cuentas bancarias activas
                        </div>
                      ) : (
                        <select
                          value={cuentaBancariaId}
                          onChange={e => setCuentaBancariaId(e.target.value)}
                          className="w-full h-[36px] border border-emerald-200 bg-white px-2 rounded-lg text-xs font-bold text-gray-700 outline-none cursor-pointer"
                        >
                          <option value="">Selecciona cuenta bancaria...</option>
                          {cuentasBancarias.map(c => (
                            <option key={c.id} value={c.id}>
                              {c.alias} — {c.banco} ({c.moneda || 'NIO'}: C$ {Number(c.saldo_actual || 0).toFixed(2)})
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  )}
                </>
              )}

              <div className="lg:col-span-2 min-w-0">
                <label className="block text-[10px] font-bold text-gray-600 uppercase mb-0.5">Desc. Global</label>
                <div className="flex h-[36px] rounded-lg overflow-hidden border border-gray-200 bg-white focus-within:ring-2 focus-within:ring-emerald-400">
                  <input
                    type="text"
                    inputMode="decimal"
                    lang="en-US"
                    autoComplete="off"
                    placeholder="0.00"
                    value={descuentoGlobalValor === 0 || descuentoGlobalValor === '0' ? '' : descuentoGlobalValor}
                    onChange={e => setDescuentoGlobalValor(sanitizeDecimalInput(e.target.value))}
                    className="w-full min-w-0 text-right font-bold px-2 outline-none text-xs font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => setDescuentoGlobalTipo(descuentoGlobalTipo === 'C$' ? '%' : 'C$')}
                    className="px-2 bg-blue-50 hover:bg-blue-100 text-blue-700 border-l border-gray-200 text-[10px] font-black cursor-pointer shrink-0"
                    title="Alternar entre C$ y %"
                  >
                    {descuentoGlobalTipo}
                  </button>
                </div>
              </div>

              <div className="lg:col-span-2 min-w-0">
                <label className="block text-[10px] font-bold text-gray-600 uppercase mb-0.5">Flete / Transporte (C$)</label>
                <input
                  type="text"
                  inputMode="decimal"
                  lang="en-US"
                  autoComplete="off"
                  placeholder="0.00"
                  value={fleteTransporte === 0 || fleteTransporte === '0' ? '' : fleteTransporte}
                  onChange={e => setFleteTransporte(sanitizeDecimalInput(e.target.value))}
                  className="w-full h-[36px] text-right font-bold border border-gray-200 rounded-lg px-2 outline-none text-xs font-mono focus:ring-2 focus:ring-emerald-400"
                />
              </div>
            </div>

            {metodoPago === 'Contado' && !origenPagoContado && turnosAbiertos.some(t => (t.sucursal || 'SUC-01') === sucursal) && (
              <p className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1 leading-snug">
                Hay un turno POS abierto en esta sede. Si pagaste con dinero de la gaveta, elige <strong>Turno Caja POS Abierta</strong>.
              </p>
            )}
          </div>

          {/* BLOQUE 2: BUSCADOR DE PRODUCTOS A ANCHO COMPLETO */}
          <div className="bg-white p-2.5 rounded-xl shadow-xs border border-gray-200 relative">
            <label className="block text-[10px] font-bold text-gray-500 uppercase mb-1">
              Agregar Producto (Búsqueda inteligente o lector de código de barras)
            </label>
            <div className="flex gap-1.5">
              <div className="relative flex-1 min-w-0">
                <input
                  type="text"
                  autoComplete="off"
                  autoCorrect="off"
                  spellCheck={false}
                  value={searchProd}
                  onChange={(e) => setSearchProd(stripControlChars(e.target.value))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      const cleaned = sanitizeBarcode(e.currentTarget.value);
                      if (cleaned) handleBarcodeInput(cleaned);
                    }
                  }}
                  placeholder="Escribe código, nombre o escanea con lector USB/Bluetooth..."
                  className="w-full border border-gray-200 py-1.5 pl-8 pr-8 rounded-lg text-xs focus:ring-2 focus:ring-emerald-500 outline-none shadow-inner h-[38px]"
                />
                <Search className="absolute left-2.5 top-2.5 text-gray-400" size={15} />
                {searchProd && (
                  <button
                    type="button"
                    onClick={() => setSearchProd('')}
                    className="absolute right-2.5 top-2 text-gray-400 hover:text-gray-600 text-sm font-bold cursor-pointer"
                  >
                    &times;
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => setIsScannerOpen(true)}
                className="bg-indigo-600 hover:bg-indigo-700 text-white px-3 rounded-lg font-bold text-xs flex items-center gap-1.5 shadow-sm transition-all active:scale-95 whitespace-nowrap h-[38px] shrink-0 cursor-pointer"
                title="Escanear código de barras con la cámara"
              >
                <ScanBarcode size={15} />
                <span className="hidden sm:inline">Cámara</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setNewProductForm({
                    name: searchProd.trim(),
                    id: '',
                    price: '',
                    cost: '',
                    cat: categorias[0] || 'Repuestos',
                    unidad_medida: 'Unidad',
                    stock_minimo: 5,
                    ubicacion: ubicaciones[0] || '',
                    image: '',
                    compatibilidad: []
                  });
                  setIsNewProductModalOpen(true);
                }}
                className="bg-emerald-600 hover:bg-emerald-700 text-white px-3 rounded-lg font-bold text-xs flex items-center gap-1.5 shadow-sm transition-all active:scale-95 whitespace-nowrap h-[38px] shrink-0 cursor-pointer"
                title="Crear un nuevo producto que no existe en el catálogo"
              >
                <PackagePlus size={15} />
                <span className="hidden sm:inline">+ Nuevo</span>
              </button>
            </div>

            {/* DESPLEGABLE FLOTANTE ORDENADO (USA CÓDIGO VISIBLE) */}
            {searchProd.trim().length > 0 && (
              <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-emerald-200 rounded-xl shadow-2xl z-30 max-h-80 overflow-y-auto divide-y divide-gray-100 animate-in fade-in">
                {filteredSearch.length === 0 ? (
                  <div className="p-4 text-center text-gray-500 text-xs">
                    <p className="mb-2 font-medium">No se encontró "{searchProd}"</p>
                    <button
                      type="button"
                      onClick={() => {
                        setNewProductForm({
                          name: searchProd.trim(),
                          id: '',
                          price: '',
                          cost: '',
                          cat: categorias[0] || 'Repuestos',
                          unidad_medida: 'Unidad',
                          stock_minimo: 5,
                          ubicacion: ubicaciones[0] || '',
                          image: '',
                          compatibilidad: []
                        });
                        setIsNewProductModalOpen(true);
                      }}
                      className="bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 shadow-sm cursor-pointer"
                    >
                      <PackagePlus size={14} /> Crear "{searchProd}" como nuevo producto
                    </button>
                  </div>
                ) : (
                  filteredSearch.map(p => {
                    const stock = inventario[p.id]?.stock_actual || 0;
                    const displayCode = getProductCode(p);
                    return (
                      <div
                        key={p.id}
                        onClick={() => {
                          handleAddToCart(p);
                          setSearchProd('');
                        }}
                        className="px-3 py-2 flex items-center justify-between gap-3 hover:bg-emerald-50/70 cursor-pointer transition-colors"
                      >
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          {p.image ? (
                            <img
                              src={p.image}
                              alt={p.name}
                              onClick={(e) => {
                                e.stopPropagation();
                                setPreviewProduct(p);
                              }}
                              className="w-8 h-8 rounded-md object-cover border border-gray-200 shrink-0 cursor-zoom-in"
                              title="Ver foto ampliada"
                            />
                          ) : (
                            <div className="w-8 h-8 rounded-md bg-gray-100 border border-gray-200 flex items-center justify-center text-gray-400 shrink-0">
                              <Package size={15} />
                            </div>
                          )}

                          <span
                            className="font-mono text-[11px] font-black text-blue-800 bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded shrink-0 max-w-[95px] truncate"
                            title={displayCode}
                          >
                            {displayCode}
                          </span>

                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-bold text-gray-900 truncate" title={p.name}>{p.name}</p>
                            <div className="flex items-center gap-2 text-[11px] text-gray-500 flex-wrap">
                              {p.cat && <span className="truncate max-w-[120px]">{p.cat}</span>}
                              {p.unidad_medida && (
                                <span className="bg-teal-50 text-teal-800 border border-teal-200 px-1 py-0 rounded font-bold text-[10px]">
                                  {p.unidad_medida}
                                </span>
                              )}
                              <span>Stock: <strong className={stock <= 0 ? 'text-red-600' : 'text-gray-700'}>{stock}</strong></span>
                              {custodiaPorProducto[p.id] > 0 && (
                                <span className="bg-purple-100 text-purple-800 font-bold px-1.5 py-0 rounded text-[10px]">
                                  Custodia: {custodiaPorProducto[p.id]}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-3 shrink-0">
                          <div className="hidden sm:block w-20 text-right">
                            <span className="text-[9px] uppercase font-bold text-gray-400 block leading-none">Últ. Costo</span>
                            <span className="font-mono font-bold text-gray-800 text-xs">C$ {Number(p.cost || 0).toFixed(2)}</span>
                          </div>
                          <div className="hidden md:block w-20 text-right">
                            <span className="text-[9px] uppercase font-bold text-gray-400 block leading-none">P. Venta</span>
                            <span className="font-mono font-bold text-emerald-700 text-xs">C$ {Number(p.price || 0).toFixed(2)}</span>
                          </div>
                          <button
                            type="button"
                            className="bg-blue-600 hover:bg-blue-700 text-white px-2.5 py-1 rounded-lg text-xs font-bold flex items-center gap-1 shadow-xs cursor-pointer"
                          >
                            <Plus size={13} /> Agregar
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}
          </div>

          {/* BLOQUE 3: TABLA COMPACTA DE 1 FILA POR PRODUCTO */}
          <div className="bg-white rounded-xl shadow-xs border border-gray-200 overflow-hidden">
            <div className="px-3 py-2 border-b border-gray-100 flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 min-w-0">
                <ShoppingBag className="text-emerald-700 shrink-0" size={15} />
                <h2 className="font-bold text-xs text-gray-800">
                  Detalle de Artículos ({cart.length})
                </h2>
                <span className="bg-purple-50 text-purple-800 border border-purple-200 text-[10px] font-bold px-2 py-0.5 rounded-full whitespace-nowrap">
                  Total a bodega: {totalUnidadesFisicasBodega} unid.
                </span>
              </div>
              {cart.length > 0 && (
                <button
                  type="button"
                  onClick={() => setCart([])}
                  className="text-xs text-red-500 hover:text-red-700 font-bold transition-colors cursor-pointer"
                >
                  Vaciar lista
                </button>
              )}
            </div>

            {cart.length === 0 ? (
              <div className="py-6 px-4 text-center text-xs text-gray-400">
                <Calculator className="mx-auto text-gray-300 mb-1" size={26} />
                Usa el buscador o la cámara para agregar el primer producto a la factura.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-emerald-800 text-white text-[10px] font-bold uppercase tracking-wider">
                    <tr>
                      <th className="px-2 py-2 whitespace-nowrap">Código</th>
                      <th className="px-2 py-2 whitespace-nowrap">Producto</th>
                      <th className="px-1.5 py-2 text-center whitespace-nowrap">Cant.</th>
                      <th className="px-1.5 py-2 text-center whitespace-nowrap" title="Regalías / Bonificaciones">Bonif.</th>
                      <th className="px-1.5 py-2 text-right whitespace-nowrap">Costo Lista</th>
                      <th className="px-1.5 py-2 text-center whitespace-nowrap">Desc.</th>
                      {regimenIva === 'mas_iva' && (
                        <th className="px-1.5 py-2 text-center whitespace-nowrap">+15% IVA</th>
                      )}
                      <th className="px-2 py-2 text-right whitespace-nowrap">Costo Real</th>
                      <th className="px-2 py-2 text-right whitespace-nowrap">Subtotal</th>
                      <th className="px-1.5 py-2 text-center whitespace-nowrap">Margen %</th>
                      <th className="px-1.5 py-2 text-right whitespace-nowrap">Prec. Venta</th>
                      <th className="px-1.5 py-2 text-center whitespace-nowrap" title="Actualizar precio de venta en POS">POS</th>
                      <th className="px-1.5 py-2 text-center whitespace-nowrap w-8"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 text-xs">
                    {cart.map((item) => {
                      const metrics = calculateItemMetrics(item);
                      const displayCode = getProductCode(item);
                      const currentStock = Number(inventario[item.id]?.stock_actual) || 0;
                      const enCustodia = Number(custodiaPorProducto[item.id]) || 0;
                      const deficit = currentStock < 0 ? Math.abs(currentStock) : 0;
                      const totalUnidadesEntran = metrics.totalUnidadesFisicas || 0;
                      const hasCompensacion = enCustodia > 0 || deficit > 0;
                      const unidadesCompensadas = hasCompensacion ? Math.min(totalUnidadesEntran, deficit > 0 ? deficit : enCustodia) : 0;
                      const unidadesDisponibles = hasCompensacion ? Math.max(0, currentStock + totalUnidadesEntran) : 0;

                      return (
                        <tr key={item.id} className="hover:bg-blue-50/40 transition-colors">
                          <td className="px-2 py-1.5 whitespace-nowrap">
                            <span className="font-mono text-[11px] font-bold text-gray-600 block max-w-[85px] truncate" title={displayCode}>
                              {displayCode}
                            </span>
                          </td>
                          <td className="px-2 py-1.5">
                            <div className="flex items-center gap-2 min-w-[200px] max-w-[320px]">
                              {item.image ? (
                                <img
                                  src={item.image}
                                  alt={item.name}
                                  onClick={() => setPreviewProduct(item)}
                                  className="w-7 h-7 rounded-md object-cover border border-gray-200 shrink-0 cursor-zoom-in"
                                  title="Ver foto ampliada"
                                />
                              ) : (
                                <div className="w-7 h-7 rounded-md bg-gray-100 border border-gray-200 flex items-center justify-center text-gray-400 shrink-0">
                                  <Package size={13} />
                                </div>
                              )}
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1">
                                  <span className="font-bold text-gray-900 truncate" title={item.name}>{item.name}</span>
                                  <button
                                    type="button"
                                    onClick={() => openEditProductModal(item)}
                                    className="text-blue-600 hover:text-blue-800 p-0.5 hover:bg-blue-50 rounded shrink-0 cursor-pointer"
                                    title="Editar datos maestros del producto"
                                  >
                                    <Edit2 size={12} />
                                  </button>
                                </div>
                                <div className="flex items-center gap-1.5 text-[10px] text-gray-400 truncate">
                                  {(item.unidad_medida || item.ubicacion) && (
                                    <span className="truncate">
                                      {[item.unidad_medida, item.ubicacion].filter(Boolean).join(' • ')}
                                    </span>
                                  )}
                                  {hasCompensacion && (
                                    <span className="bg-purple-100 text-purple-800 font-bold px-1 py-0 rounded shrink-0">
                                      📦 Cubre {unidadesCompensadas} · Disp: {unidadesDisponibles}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="px-1.5 py-1.5 text-center whitespace-nowrap">
                            <input
                              type="text"
                              inputMode="decimal"
                              lang="en-US"
                              autoComplete="off"
                              value={item.qty}
                              onChange={(e) => {
                                const cleaned = sanitizeDecimalInput(e.target.value, 3);
                                updateCartItem(item.id, { qty: cleaned });
                              }}
                              onBlur={() => {
                                const parsed = parseDecimalInput(item.qty);
                                if (!Number.isFinite(parsed) || parsed <= 0) {
                                  updateCartItem(item.id, { qty: 1 });
                                } else {
                                  updateCartItem(item.id, { qty: round3(parsed) });
                                }
                              }}
                              className="w-16 text-center font-bold border border-gray-200 rounded py-1 px-1 bg-white outline-none focus:ring-1 focus:ring-emerald-400 font-mono"
                            />
                          </td>
                          <td className="px-1.5 py-1.5 text-center whitespace-nowrap">
                            <input
                              type="text"
                              inputMode="decimal"
                              lang="en-US"
                              autoComplete="off"
                              placeholder="0"
                              value={item.bonifQty === 0 || item.bonifQty === '0' ? '' : item.bonifQty}
                              onChange={(e) => updateCartItem(item.id, { bonifQty: sanitizeDecimalInput(e.target.value) })}
                              title="Unidades regalía / bonificación"
                              className="w-12 text-center font-bold text-purple-700 border border-purple-200 bg-purple-50/40 rounded py-1 px-1 outline-none focus:ring-1 focus:ring-purple-400 font-mono"
                            />
                          </td>
                          <td className="px-1.5 py-1.5 text-right whitespace-nowrap">
                            <input
                              type="text"
                              inputMode="decimal"
                              lang="en-US"
                              autoComplete="off"
                              value={item.costoLista}
                              onChange={(e) => updateCartItem(item.id, { costoLista: sanitizeDecimalInput(e.target.value) })}
                              className="w-20 text-right font-mono font-bold border border-gray-200 rounded py-1 px-1.5 bg-white outline-none focus:ring-1 focus:ring-emerald-400"
                            />
                          </td>
                          <td className="px-1.5 py-1.5 text-center whitespace-nowrap">
                            <div className="inline-flex items-center">
                              <input
                                type="text"
                                inputMode="decimal"
                                lang="en-US"
                                autoComplete="off"
                                placeholder="0"
                                value={item.descuentoValor === 0 || item.descuentoValor === '0' ? '' : item.descuentoValor}
                                onChange={(e) => updateCartItem(item.id, { descuentoValor: sanitizeDecimalInput(e.target.value) })}
                                className="w-14 text-right font-mono font-bold border-y border-l border-gray-200 rounded-l py-1 px-1 bg-white outline-none focus:ring-1 focus:ring-emerald-400"
                              />
                              <button
                                type="button"
                                onClick={() => updateCartItem(item.id, { descuentoTipo: item.descuentoTipo === '%' ? 'C$' : '%' })}
                                className="px-1.5 py-1 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-gray-200 rounded-r text-[10px] font-black cursor-pointer"
                                title="Alternar entre % y C$"
                              >
                                {item.descuentoTipo}
                              </button>
                            </div>
                          </td>
                          {regimenIva === 'mas_iva' && (
                            <td className="px-1.5 py-1.5 text-center whitespace-nowrap">
                              <input
                                type="checkbox"
                                checked={Boolean(item.aplicaIva)}
                                onChange={(e) => updateCartItem(item.id, { aplicaIva: e.target.checked })}
                                className="rounded text-emerald-600 cursor-pointer"
                                title="Aplicar 15% IVA a esta línea"
                              />
                            </td>
                          )}
                          <td
                            className="px-2 py-1.5 text-right font-mono font-black text-blue-900 whitespace-nowrap"
                            title={`${metrics.montoAPagarLinea.toFixed(2)} / ${metrics.totalUnidadesFisicas} unid.`}
                          >
                            C$ {metrics.costoRealUnitario.toFixed(2)}
                          </td>
                          <td className="px-2 py-1.5 text-right font-mono font-black text-gray-900 whitespace-nowrap">
                            C$ {metrics.montoAPagarLinea.toFixed(2)}
                          </td>
                          <td className="px-1.5 py-1.5 text-center whitespace-nowrap">
                            <input
                              type="text"
                              inputMode="decimal"
                              lang="en-US"
                              autoComplete="off"
                              value={item.margenSugerido}
                              onChange={(e) => handleMargenChange(item.id, e.target.value)}
                              className="w-16 text-center font-bold text-blue-900 border border-blue-200 rounded py-1 px-1 bg-white outline-none focus:ring-1 focus:ring-blue-400 font-mono"
                            />
                          </td>
                          <td className="px-1.5 py-1.5 text-right whitespace-nowrap">
                            <input
                              type="text"
                              inputMode="decimal"
                              lang="en-US"
                              autoComplete="off"
                              value={item.nuevoPrecioVenta}
                              onChange={(e) => handlePrecioVentaChange(item.id, e.target.value)}
                              className="w-20 text-right font-mono font-black text-emerald-800 border border-emerald-300 rounded py-1 px-1.5 bg-white outline-none focus:ring-1 focus:ring-emerald-500"
                            />
                          </td>
                          <td className="px-1.5 py-1.5 text-center whitespace-nowrap">
                            <input
                              type="checkbox"
                              checked={item.actualizarPrecioVenta}
                              onChange={e => updateCartItem(item.id, { actualizarPrecioVenta: e.target.checked })}
                              className="rounded text-blue-600 cursor-pointer"
                              title="Actualizar precio de venta en catálogo y POS"
                            />
                          </td>
                          <td className="px-1.5 py-1.5 text-center whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => setCart(cart.filter(c => c.id !== item.id))}
                              className="text-gray-400 hover:text-red-500 hover:bg-red-50 p-1 rounded transition-colors cursor-pointer"
                              title="Quitar de la factura"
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

          {/* BLOQUE 4: PIE COMPACTO DE LIQUIDACIÓN Y TOTALES */}
          <div className="bg-white rounded-xl shadow-xs border border-gray-200 p-3 flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
            {/* Resumen de comprobante */}
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-gray-600">
              <span className="bg-gray-50 border border-gray-200 px-2 py-1 rounded-lg">
                <span className="text-gray-400 font-bold uppercase mr-1">Prov:</span>
                <strong className="text-gray-800">{selectedProveedor ? selectedProveedor.label : 'Sin seleccionar'}</strong>
              </span>
              <span className="bg-gray-50 border border-gray-200 px-2 py-1 rounded-lg font-mono">
                <span className="text-gray-400 font-sans font-bold uppercase mr-1">Fact:</span>
                <strong className="text-blue-700">{numeroFactura || 'Sin ingresar'}</strong>
              </span>
              <span className="bg-emerald-50 border border-emerald-200 px-2 py-1 rounded-lg">
                <span className="text-emerald-700 font-bold uppercase mr-1">Sede:</span>
                <strong className="text-emerald-900">{formatSucursalLabel(sucursal, sucursalesList)}</strong>
              </span>
              <span className="bg-purple-50 border border-purple-200 px-2 py-1 rounded-lg">
                <span className="text-purple-700 font-bold uppercase mr-1">Unid:</span>
                <strong className="text-purple-900 font-mono">{totalUnidadesFisicasBodega}</strong>
              </span>
              <span className={`px-2 py-1 rounded-lg border font-bold ${metodoPago === 'Contado' ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-blue-50 text-blue-800 border-blue-200'}`}>
                {metodoPago}{metodoPago === 'Crédito' ? ` (${diasCredito}d)` : ''}
              </span>
            </div>

            {/* Desglose + Total + Botón Registrar */}
            <div className="flex flex-wrap items-center justify-end gap-4">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-gray-600">
                <span>Subt: <strong className="font-mono text-gray-800">C$ {globalSubtotalBruto.toFixed(2)}</strong></span>
                {globalDescuentosLineas > 0 && (
                  <span className="text-emerald-700">Desc. Lín: <strong className="font-mono">-C$ {globalDescuentosLineas.toFixed(2)}</strong></span>
                )}
                {montoDescuentoGlobal > 0 && (
                  <span className="text-emerald-700">Desc. Glob: <strong className="font-mono">-C$ {montoDescuentoGlobal.toFixed(2)}</strong></span>
                )}
                {globalIvaLineas > 0 && (
                  <span>IVA 15%: <strong className="font-mono text-gray-800">C$ {globalIvaLineas.toFixed(2)}</strong></span>
                )}
                {Number(fleteTransporte) > 0 && (
                  <span>Flete: <strong className="font-mono text-gray-800">C$ {Number(fleteTransporte).toFixed(2)}</strong></span>
                )}
              </div>

              <div className="text-right">
                <span className="text-[10px] font-bold text-gray-500 uppercase block leading-none">Total a Pagar</span>
                <div className="text-xl sm:text-2xl font-black text-gray-900 font-mono leading-tight">
                  C$ {totalFacturaAPagar.toLocaleString('es-NI', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </div>
              </div>

              <button
                type="button"
                onClick={processPurchase}
                disabled={cart.length === 0 || !selectedProveedor || !numeroFactura.trim()}
                className="bg-emerald-600 hover:bg-emerald-700 disabled:bg-gray-200 disabled:text-gray-400 disabled:cursor-not-allowed text-white px-5 py-2.5 rounded-xl font-black text-xs shadow-md transition-all active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
              >
                <CheckCircle2 size={16} />
                Registrar Factura en Inventario
              </button>
            </div>
          </div>

        </div>
      )}

      {/* ================= TAB: HISTORIAL DE COMPRAS ================= */}
      {tipoMovimiento === 'entrada' && activeTab === 'historial' && (() => {
        const histDateParams = {
          periodo: histPeriodo,
          fechaEspecifica: histFechaEspecifica,
          fechaDesde: histFechaDesde,
          fechaHasta: histFechaHasta
        };

        const filteredComprasBase = compras.filter(comp => {
          if (histSucursal !== 'Todas' && getDocBranch(comp) !== histSucursal) return false;
          if (histMetodo !== 'Todos' && comp.metodo_pago !== histMetodo) return false;
          if (!matchesDateFilter(comp.fecha, histDateParams)) return false;

          if (histSearch.trim()) {
            const q = histSearch.toLowerCase();
            const txt = `${comp.nombre_proveedor || ''} ${comp.numero_factura || ''} ${comp.metodo_pago || ''} ${comp.motivo_anulacion || ''}`.toLowerCase();
            if (!txt.includes(q)) return false;
          }
          return true;
        });

        const comprasActivasHist = filteredComprasBase.filter(c => c.estado !== 'Anulada');
        const anuladasHistCount = filteredComprasBase.filter(c => c.estado === 'Anulada').length;
        const filteredCompras = showAnuladas ? filteredComprasBase : comprasActivasHist;

        const totalFacturasHist = comprasActivasHist.length;
        const totalUnidadesHist = comprasActivasHist.reduce((s, c) => s + Number(c.total_unidades || (c.items || []).reduce((a, i) => a + (i.total_unidades || i.cantidad || 0), 0)), 0);
        const totalMontoHist = comprasActivasHist.reduce((s, c) => s + Number(c.total || 0), 0);

        const getHistBranchBadge = (branchId) => {
          const found = sucursalesList.find(s => s.id === branchId);
          if (!found) return branchId;
          return found.codigo_visible ? `[${found.codigo_visible}] ${found.short || found.nombre || ''}` : (found.nombre || branchId);
        };

        return (
          <div className="space-y-4">
            {/* Barra de Filtros Historial Compras */}
            <div className="bg-white p-4 rounded-2xl border border-gray-100 shadow-sm flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
              <div className="relative flex-1 min-w-[220px] max-w-md">
                <input
                  type="text"
                  placeholder="Buscar por proveedor o No. factura..."
                  value={histSearch}
                  onChange={e => setHistSearch(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm border border-gray-200 rounded-xl outline-none focus:ring-2 focus:ring-blue-500 bg-gray-50 focus:bg-white"
                />
                <Search size={15} className="absolute left-3 top-2.5 text-gray-400" />
              </div>

              <div className="flex flex-wrap items-center gap-2 justify-end">
                <select
                  value={histSucursal}
                  onChange={e => setHistSucursal(e.target.value)}
                  className="border border-gray-200 bg-gray-50 px-3 py-2 rounded-xl text-xs font-bold text-gray-700 outline-none focus:ring-2 focus:ring-blue-400"
                >
                  <option value="Todas">Todas las Sucursales</option>
                  {sucursalesList.map(s => (
                    <option key={s.id} value={s.id}>{formatSucursalLabel(s.id, sucursalesList)}</option>
                  ))}
                </select>

                <select
                  value={histMetodo}
                  onChange={e => setHistMetodo(e.target.value)}
                  className="border border-gray-200 bg-gray-50 px-3 py-2 rounded-xl text-xs font-bold text-gray-700 outline-none focus:ring-2 focus:ring-blue-400"
                >
                  <option value="Todos">Contado y Crédito</option>
                  <option value="Contado">Solo Contado</option>
                  <option value="Crédito">Solo Crédito</option>
                </select>

                <select
                  value={histPeriodo}
                  onChange={e => setHistPeriodo(e.target.value)}
                  className="border border-gray-200 bg-gray-50 px-3 py-2 rounded-xl text-xs font-bold text-gray-700 outline-none focus:ring-2 focus:ring-blue-400"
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

                {histPeriodo === 'fecha' && (
                  <input
                    type="date"
                    value={histFechaEspecifica}
                    onChange={e => setHistFechaEspecifica(e.target.value)}
                    className="border border-gray-200 bg-gray-50 px-2.5 py-2 rounded-xl text-xs font-bold text-gray-700 outline-none"
                  />
                )}

                {histPeriodo === 'rango' && (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="date"
                      value={histFechaDesde}
                      onChange={e => setHistFechaDesde(e.target.value)}
                      className="border border-gray-200 bg-gray-50 px-2.5 py-2 rounded-xl text-xs font-bold text-gray-700 outline-none"
                    />
                    <span className="text-xs font-bold text-gray-400">a</span>
                    <input
                      type="date"
                      value={histFechaHasta}
                      onChange={e => setHistFechaHasta(e.target.value)}
                      className="border border-gray-200 bg-gray-50 px-2.5 py-2 rounded-xl text-xs font-bold text-gray-700 outline-none"
                    />
                  </div>
                )}

                {anuladasHistCount > 0 && (
                  <label className="inline-flex items-center gap-1.5 text-xs font-bold text-rose-700 bg-rose-50 border border-rose-200 px-2.5 py-2 rounded-xl cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={showAnuladas}
                      onChange={(e) => setShowAnuladas(e.target.checked)}
                      className="accent-rose-600 cursor-pointer"
                    />
                    Ver anuladas ({anuladasHistCount})
                  </label>
                )}
              </div>
            </div>

            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
              <div className="overflow-x-auto custom-scrollbar">
                <table className="w-full text-left text-sm whitespace-nowrap">
                  <thead className="bg-gray-50 text-gray-600 font-medium border-b border-gray-100 text-xs uppercase">
                    <tr>
                      <th className="p-4">Fecha Factura</th>
                      <th className="p-4">Proveedor</th>
                      <th className="p-4">Sucursal</th>
                      <th className="p-4">No. Factura</th>
                      <th className="p-4 text-center">Condición</th>
                      <th className="p-4 text-center">Unidades</th>
                      <th className="p-4 text-right">Total Factura</th>
                      <th className="p-4 text-center">Acciones</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {loading ? (
                      <tr><td colSpan="8" className="p-8 text-center text-gray-400 font-medium">Cargando compras...</td></tr>
                    ) : filteredCompras.length === 0 ? (
                      <tr><td colSpan="8" className="p-8 text-center text-gray-400 font-medium">No hay compras que coincidan con los filtros seleccionados.</td></tr>
                    ) : (
                      filteredCompras.map(comp => (
                        <tr key={comp.id} className="hover:bg-gray-50 transition-colors">
                          <td className="p-4 text-gray-600 text-xs font-mono">
                            {comp.fecha ? formatDateNI(comp.fecha) : '-'}
                          </td>
                          <td className="p-4 font-bold text-gray-800">
                            {comp.nombre_proveedor}
                          </td>
                          <td className="p-4">
                            <span className="bg-gray-100 text-gray-700 font-semibold px-2 py-0.5 rounded text-xs">
                              {getHistBranchBadge(getDocBranch(comp))}
                            </span>
                          </td>
                          <td className="p-4 font-mono text-xs font-bold text-blue-600">
                            {comp.numero_factura}
                          </td>
                          <td className="p-4 text-center">
                            <span className={`px-2.5 py-1 rounded-full text-[11px] font-bold ${comp.metodo_pago === 'Crédito' ? 'bg-amber-100 text-amber-800 border border-amber-200' : 'bg-emerald-100 text-emerald-800 border border-emerald-200'}`}>
                              {comp.metodo_pago}
                            </span>
                          </td>
                          <td className="p-4 text-center text-xs text-gray-600 font-bold">
                            {comp.total_unidades || (comp.items || []).reduce((s, i) => s + (i.total_unidades || i.cantidad || 0), 0)} unid.
                          </td>
                          <td className="p-4 text-right font-black text-gray-900 text-sm">
                            <div className={comp.estado === 'Anulada' ? 'text-rose-500 line-through' : ''}>
                              C$ {Number(comp.total || 0).toLocaleString('es-NI', { minimumFractionDigits: 2 })}
                            </div>
                            {comp.estado === 'Anulada' && (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-black bg-rose-100 text-rose-800 border border-rose-200 mt-0.5" title={`Por: ${comp.anulada_por || 'Admin'} — ${comp.motivo_anulacion || ''}`}>
                                ANULADA
                              </span>
                            )}
                          </td>
                          <td className="p-4 text-center">
                            {isAdminOrSuper && comp.estado !== 'Anulada' ? (
                              <button
                                onClick={() => handleDeleteCompra(comp)}
                                className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                                title="Anular Compra (requiere motivo)"
                              >
                                <Trash2 size={16} />
                              </button>
                            ) : (
                              <span className="text-[10px] text-gray-300 font-mono">{comp.estado === 'Anulada' ? 'Anul.' : '—'}</span>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <ModuleStatusBar
              variant="sticky"
              items={[
                {
                  icon: FileText,
                  iconClass: 'text-slate-300 shrink-0',
                  label: 'Facturas',
                  value: totalFacturasHist,
                  valueClass: 'font-black text-white'
                },
                {
                  icon: Package,
                  iconClass: 'text-sky-400 shrink-0',
                  label: 'Unidades Ingresadas',
                  value: `${totalUnidadesHist} unid.`,
                  valueClass: 'font-black text-sky-300'
                },
                {
                  icon: DollarSign,
                  iconClass: 'text-emerald-400 shrink-0',
                  label: 'Total Comprado',
                  value: `C$ ${totalMontoHist.toLocaleString('es-NI', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                  valueClass: 'font-black text-emerald-300'
                }
              ]}
            />
          </div>
        );
      })()}

      {/* ================= TAB: SUGERENCIAS DE COMPRA ================= */}
      {tipoMovimiento === 'entrada' && activeTab === 'sugerencias' && (
        <div className="space-y-4">
          <div className="bg-red-50 border-l-4 border-red-500 p-4 rounded-r-2xl flex items-start gap-3 shadow-xs">
            <AlertCircle className="text-red-500 mt-0.5 shrink-0" size={20} />
            <div>
              <h3 className="font-bold text-red-800 text-sm">Productos por Agotarse o en Nivel Crítico</h3>
              <p className="text-xs text-red-600 mt-0.5">
                Artículos que alcanzaron o están por debajo del stock mínimo. Haz clic para agregarlos a la orden.
              </p>
            </div>
          </div>
          
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {sugerencias.length === 0 ? (
              <div className="col-span-full p-8 text-center text-gray-400 bg-white rounded-2xl border border-gray-100 shadow-sm">
                <CheckCircle2 className="mx-auto text-green-500 mb-2" size={36} />
                <p className="font-bold text-gray-700">Inventario con niveles óptimos</p>
                <p className="text-xs text-gray-400 mt-1">No hay alertas de stock bajo en este momento.</p>
              </div>
            ) : (
              sugerencias.map(prod => (
                <div key={prod.id} className="bg-white p-4 rounded-2xl border border-gray-100 shadow-sm flex flex-col justify-between hover:border-red-200 transition-colors">
                  <div>
                    <div className="flex justify-between items-start mb-2">
                      <span className="text-xs font-mono text-gray-400 font-bold bg-gray-50 px-1.5 py-0.5 rounded">{prod.id}</span>
                      <span className="bg-red-100 text-red-700 text-xs font-bold px-2 py-0.5 rounded-full flex items-center gap-1">
                        <TrendingDown size={12} /> Stock: {prod.stock_actual}
                      </span>
                    </div>
                    <h4 className="font-bold text-gray-800 text-sm leading-tight mb-1">{prod.name}</h4>
                    <p className="text-xs text-gray-500">Mínimo sugerido: {prod.stock_minimo} unid.</p>
                    <p className="text-xs text-blue-600 font-bold mt-1">Faltante estimado: +{prod.faltante} unid.</p>
                  </div>
                  <button 
                    onClick={() => {
                      handleAddToCart(prod);
                      setActiveTab('nueva');
                      toast.success(`"${prod.name}" añadido a la orden de compra`);
                    }}
                    className="mt-4 w-full bg-blue-50 hover:bg-blue-100 text-blue-700 py-2 rounded-xl text-xs font-bold transition-colors shadow-xs"
                  >
                    Añadir a Factura de Compra
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* ================= MODAL EDITAR PRODUCTO MAESTRO ================= */}
      {isEditProductModalOpen && editingProduct && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-2 sm:p-4 backdrop-blur-sm animate-in fade-in overflow-hidden">
          <div className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-lg shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
            <div className="p-4 sm:p-5 border-b border-gray-100 bg-blue-50/70 flex justify-between items-center text-blue-900 shrink-0">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-xl bg-blue-600 text-white">
                  <Edit2 size={18} />
                </div>
                <div>
                  <h2 className="text-base sm:text-lg font-black">Editar Datos del Producto</h2>
                  <p className="text-xs text-blue-700 font-mono">{editingProduct.id}</p>
                </div>
              </div>
              <button 
                type="button" 
                onClick={() => setIsEditProductModalOpen(false)} 
                className="w-8 h-8 rounded-full flex items-center justify-center text-gray-400 hover:text-gray-700 hover:bg-white/50 transition-colors font-bold text-xl"
              >
                &times;
              </button>
            </div>

            <form onSubmit={handleSaveEditedProduct} className="flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="p-4 sm:p-5 space-y-4 overflow-y-auto flex-1">
                <div>
                  <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Nombre Completo del Producto *</label>
                  <input 
                    required
                    type="text"
                    value={editProductForm.name}
                    onChange={e => setEditProductForm({ ...editProductForm, name: e.target.value })}
                    className="w-full border border-gray-200 p-2.5 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Categoría</label>
                    <select
                      value={editProductForm.cat}
                      onChange={e => setEditProductForm({ ...editProductForm, cat: e.target.value })}
                      className="w-full border border-gray-200 p-2.5 rounded-xl bg-gray-50 text-sm font-medium outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      {(categorias.length > 0 ? categorias : ['Repuestos', 'Llantas', 'Aceites', 'Baterías', 'Accesorios']).map((c, i) => (
                        <option key={i} value={c}>{c}</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-bold text-gray-500 uppercase">Unidad de Medida</label>
                      <button
                        type="button"
                        onClick={() => setQuickUnitModal({ isOpen: true, target: 'edit', value: '', desc: '' })}
                        className="text-[11px] font-bold text-teal-700 hover:text-teal-900 bg-teal-50 hover:bg-teal-100 px-2 py-0.5 rounded flex items-center gap-0.5 cursor-pointer"
                      >
                        <Plus size={11} /> Nueva
                      </button>
                    </div>
                    <select
                      value={editProductForm.unidad_medida}
                      onChange={e => setEditProductForm({ ...editProductForm, unidad_medida: e.target.value })}
                      className="w-full border border-gray-200 p-2.5 rounded-xl bg-gray-50 text-sm font-medium outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      {unidadesMedida.map((u, i) => (
                        <option key={i} value={u}>{u}</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Ubicación / Estante</label>
                    <select
                      value={editProductForm.ubicacion}
                      onChange={e => setEditProductForm({ ...editProductForm, ubicacion: e.target.value })}
                      className="w-full border border-gray-200 p-2.5 rounded-xl bg-gray-50 text-sm font-medium outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="">Sin asignar</option>
                      {ubicaciones.map((u, i) => (
                        <option key={i} value={u}>{u}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Modelos de Moto Compatibles (Separados por coma)</label>
                  <input 
                    type="text"
                    placeholder="Ej: Pulsar 180, Boxer 100, YBR 125"
                    value={editProductForm.compatibilidadText}
                    onChange={e => setEditProductForm({ ...editProductForm, compatibilidadText: e.target.value })}
                    className="w-full border border-gray-200 p-2.5 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              <div className="p-3 sm:p-4 bg-gray-50 border-t border-gray-100 flex justify-end gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsEditProductModalOpen(false)}
                  className="px-4 py-2.5 rounded-xl text-gray-600 font-bold hover:bg-gray-100 text-xs sm:text-sm"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="bg-blue-600 hover:bg-blue-700 text-white px-5 sm:px-6 py-2.5 rounded-xl font-bold text-xs sm:text-sm shadow-md shadow-blue-200 transition-all active:scale-95"
                >
                  Guardar Cambios
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================= MODAL CREAR NUEVO PRODUCTO RÁPIDO ================= */}
      {isNewProductModalOpen && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-2 sm:p-4 backdrop-blur-sm animate-in fade-in overflow-hidden">
          <div className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-lg shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
            <div className="p-4 sm:p-5 border-b border-gray-100 bg-emerald-50/70 flex justify-between items-center text-emerald-900 shrink-0">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-xl bg-emerald-600 text-white">
                  <PackagePlus size={20} />
                </div>
                <div>
                  <h2 className="text-base sm:text-lg font-black">Crear Nuevo Producto</h2>
                  <p className="text-xs text-emerald-700">Se agregará al catálogo maestro y a la factura actual</p>
                </div>
              </div>
              <button 
                type="button" 
                onClick={() => setIsNewProductModalOpen(false)} 
                className="w-8 h-8 rounded-full flex items-center justify-center text-gray-400 hover:text-gray-700 hover:bg-white/50 transition-colors font-bold text-xl"
              >
                &times;
              </button>
            </div>

            <form onSubmit={handleSaveNewProduct} className="flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="p-4 sm:p-5 space-y-4 overflow-y-auto flex-1">
                <div>
                  <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Nombre del Producto *</label>
                  <input 
                    required
                    type="text"
                    placeholder="Ej: Llanta Delantera 2.75-18 Tubeless"
                    value={newProductForm.name}
                    onChange={e => setNewProductForm({ ...newProductForm, name: e.target.value })}
                    className="w-full border border-gray-200 p-2.5 rounded-xl text-sm outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Código / Código de Barras (opcional)</label>
                    <input 
                      type="text"
                      placeholder="Dejar vacío para consecutivo automático"
                      value={newProductForm.id}
                      onChange={e => setNewProductForm({ ...newProductForm, id: e.target.value })}
                      className="w-full border border-gray-200 p-2.5 rounded-xl text-sm font-mono outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Categoría</label>
                    <select
                      value={newProductForm.cat}
                      onChange={e => setNewProductForm({ ...newProductForm, cat: e.target.value })}
                      className="w-full border border-gray-200 p-2.5 rounded-xl bg-gray-50 text-sm font-medium outline-none focus:ring-2 focus:ring-emerald-500"
                    >
                      {(categorias.length > 0 ? categorias : ['Repuestos', 'Llantas', 'Aceites', 'Baterías', 'Accesorios']).map((c, i) => (
                        <option key={i} value={c}>{c}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-bold text-gray-500 uppercase">Unidad de Medida</label>
                      <button
                        type="button"
                        onClick={() => setQuickUnitModal({ isOpen: true, target: 'new', value: '', desc: '' })}
                        className="text-[11px] font-bold text-teal-700 hover:text-teal-900 bg-teal-50 hover:bg-teal-100 px-2 py-0.5 rounded flex items-center gap-0.5 cursor-pointer"
                      >
                        <Plus size={11} /> Nueva
                      </button>
                    </div>
                    <select
                      value={newProductForm.unidad_medida}
                      onChange={e => setNewProductForm({ ...newProductForm, unidad_medida: e.target.value })}
                      className="w-full border border-gray-200 p-2.5 rounded-xl bg-gray-50 text-sm font-medium outline-none focus:ring-2 focus:ring-emerald-500"
                    >
                      {unidadesMedida.map((u, i) => (
                        <option key={i} value={u}>{u}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Costo de Compra (C$) *</label>
                    <input 
                      required
                      type="text"
                      inputMode="decimal"
                      lang="en-US"
                      autoComplete="off"
                      placeholder="0.00"
                      value={newProductForm.cost}
                      onChange={e => setNewProductForm({ ...newProductForm, cost: sanitizeDecimalInput(e.target.value) })}
                      className="w-full border border-gray-200 p-2.5 rounded-xl text-base font-black text-gray-900 outline-none focus:ring-2 focus:ring-emerald-500 font-mono"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Precio Venta Sugerido (C$)</label>
                    <input 
                      type="text"
                      inputMode="decimal"
                      lang="en-US"
                      autoComplete="off"
                      placeholder="0.00"
                      value={newProductForm.price}
                      onChange={e => setNewProductForm({ ...newProductForm, price: sanitizeDecimalInput(e.target.value) })}
                      className="w-full border border-gray-200 p-2.5 rounded-xl text-base font-black text-emerald-700 outline-none focus:ring-2 focus:ring-emerald-500 font-mono"
                    />
                  </div>
                </div>
              </div>

              <div className="p-3 sm:p-4 bg-gray-50 border-t border-gray-100 flex justify-end gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsNewProductModalOpen(false)}
                  className="px-4 py-2.5 rounded-xl text-gray-600 font-bold hover:bg-gray-100 text-xs sm:text-sm"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="bg-emerald-600 hover:bg-emerald-700 text-white px-5 sm:px-6 py-2.5 rounded-xl font-bold text-xs sm:text-sm shadow-md shadow-emerald-200 transition-all active:scale-95"
                >
                  Guardar y Agregar a Factura
                </button>
              </div>

            </form>
          </div>
        </div>
      )}

      {/* ================= MODAL CREAR NUEVO PROVEEDOR RÁPIDO ================= */}
      {isNewProvModalOpen && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-2 sm:p-4 backdrop-blur-sm animate-in fade-in overflow-hidden">
          <div className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-md shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
            <div className="p-4 sm:p-5 border-b border-gray-100 bg-gray-50/70 flex justify-between items-center shrink-0">
              <div className="flex items-center gap-2">
                <Truck className="text-blue-600" size={20} />
                <h3 className="text-base font-bold text-gray-800">Registrar Nuevo Proveedor</h3>
              </div>
              <button 
                type="button" 
                onClick={() => setIsNewProvModalOpen(false)} 
                className="w-8 h-8 rounded-full flex items-center justify-center text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors font-bold text-xl"
              >
                &times;
              </button>
            </div>

            <form onSubmit={handleSaveNewProvider} className="flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="p-4 sm:p-5 space-y-4 overflow-y-auto flex-1">
                <div>
                  <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Nombre o Razón Social *</label>
                  <input 
                    required
                    type="text" 
                    placeholder="Ej: Distribuidora Motopartes S.A." 
                    value={newProvForm.nombre}
                    onChange={e => setNewProvForm({ ...newProvForm, nombre: e.target.value })}
                    className="w-full border p-2.5 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-gray-500 uppercase mb-1">RUC / Cédula</label>
                    <input 
                      type="text" 
                      placeholder="Ej: J031000..." 
                      value={newProvForm.ruc}
                      onChange={e => setNewProvForm({ ...newProvForm, ruc: e.target.value })}
                      className="w-full border p-2.5 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Teléfono</label>
                    <input 
                      type="text" 
                      placeholder="Ej: 2255-0000" 
                      value={newProvForm.telefono}
                      onChange={e => setNewProvForm({ ...newProvForm, telefono: e.target.value })}
                      className="w-full border p-2.5 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                </div>
              </div>

              <div className="p-3 sm:p-4 bg-gray-50 border-t border-gray-100 flex justify-end gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsNewProvModalOpen(false)}
                  className="px-4 py-2.5 rounded-xl text-gray-600 font-bold hover:bg-gray-100 text-xs sm:text-sm"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="bg-blue-600 hover:bg-blue-700 text-white px-5 sm:px-6 py-2.5 rounded-xl font-bold text-xs sm:text-sm shadow-md shadow-blue-200 transition-all active:scale-95"
                >
                  Guardar y Seleccionar
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL ESCÁNER CÓDIGO DE BARRAS POR CÁMARA */}
      <BarcodeScannerModal 
        isOpen={isScannerOpen}
        onClose={() => setIsScannerOpen(false)}
        onScanSuccess={(code) => handleBarcodeInput(code)}
      />

      {/* MODAL VISUALIZADOR DE FOTO DE PRODUCTO EN GRANDE */}
      <ImagePreviewModal 
        isOpen={!!previewProduct}
        onClose={() => setPreviewProduct(null)}
        product={previewProduct}
      />

      {/* MODAL RÁPIDO PARA CREAR UNIDAD DE MEDIDA */}
      {quickUnitModal.isOpen && (
        <div className="fixed inset-0 bg-black/70 z-[70] flex items-center justify-center p-3 backdrop-blur-xs animate-in fade-in">
          <div className="bg-white rounded-2xl w-full max-w-sm shadow-2xl overflow-hidden border border-gray-100 animate-in zoom-in-95">
            <div className="p-4 border-b border-gray-100 bg-gray-50 flex justify-between items-center">
              <h3 className="font-bold text-sm text-gray-800 flex items-center gap-2">
                <Plus size={16} className="text-teal-600" />
                Nueva Unidad de Medida
              </h3>
              <button
                type="button"
                onClick={() => setQuickUnitModal({ isOpen: false, target: 'new', value: '', desc: '' })}
                className="text-gray-400 hover:text-gray-600 font-bold text-lg leading-none"
              >
                &times;
              </button>
            </div>
            <form onSubmit={handleSaveQuickUnit} className="p-4 space-y-3">
              <div>
                <label className="block text-xs font-bold text-gray-700 uppercase mb-1">Nombre *</label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={quickUnitModal.value}
                  onChange={e => setQuickUnitModal({ ...quickUnitModal, value: e.target.value })}
                  placeholder="Ej: Litro, 800 ml, Galón, Par, Juego..."
                  className="w-full border-2 border-gray-200 p-2.5 rounded-xl outline-none focus:border-teal-500 text-sm font-bold text-gray-800"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-700 uppercase mb-1">Descripción (Opcional)</label>
                <input
                  type="text"
                  value={quickUnitModal.desc}
                  onChange={e => setQuickUnitModal({ ...quickUnitModal, desc: e.target.value })}
                  placeholder="Detalles breves..."
                  className="w-full border border-gray-200 p-2 rounded-xl outline-none focus:border-teal-500 text-xs text-gray-700"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setQuickUnitModal({ isOpen: false, target: 'new', value: '', desc: '' })}
                  className="px-3.5 py-2 rounded-xl text-gray-600 font-bold hover:bg-gray-100 text-xs"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="bg-teal-600 hover:bg-teal-700 text-white px-4 py-2 rounded-xl font-bold text-xs shadow-md active:scale-95 transition-all"
                >
                  Guardar y Seleccionar
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL DE CONFIRMACIÓN DE COMPRA */}
      <ConfirmModal 
        isOpen={confirmModal.isOpen}
        title={confirmModal.title}
        message={confirmModal.message}
        onConfirm={confirmModal.onConfirm}
        onCancel={() => setConfirmModal({ ...confirmModal, isOpen: false })}
        confirmText="Confirmar Ingreso"
        isDanger={false}
      />

    </div>
  );
}
