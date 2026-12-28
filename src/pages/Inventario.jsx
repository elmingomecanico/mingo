import React, { useState, useEffect } from 'react';
import { useSearchParams, Navigate } from 'react-router-dom';
import { ref, onValue, set, push, update, remove, runTransaction } from 'firebase/database';
import { rtdb } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { can } from '../utils/routePermissions';
import { isExecutiveUser } from '../utils/routePermissions';
import { 
  Search, Plus, Edit2, Trash2, Package, History, Maximize2, ScanBarcode, 
  Sliders, ShieldCheck, AlertTriangle, CheckCircle2, Percent, 
  RotateCcw, Sparkles, AlertCircle, Building2, Layers, Check, X,
  Hash, Lock, ArrowRightLeft, Star, UploadCloud, Image as ImageIcon, Wrench,
  Globe, Store, MapPin, Loader2, Columns3, ChevronDown, Download
} from 'lucide-react';
import { exportToCSV } from '../utils/exportUtils';
import toast from 'react-hot-toast';
import Select from 'react-select';
import BarcodeScannerModal from '../components/BarcodeScannerModal';
import ImagePreviewModal from '../components/ImagePreviewModal';
import { DEFAULT_CONSECUTIVOS, formatConsecutive } from '../components/catalogos/ConsecutivosManager';
import ProductCatalogsManager from '../components/inventario/ProductCatalogsManager';
import TraspasosManager from '../components/inventario/TraspasosManager';
import { notifyMovementByEmail } from '../utils/emailNotificationService';
import { 
  compressImageToWebP, 
  saveProductBundle, 
  saveProductImage, 
  fetchProductBundle, 
  subscribeProductImages, 
  resolveProductImage,
  deleteProductImage
} from '../utils/storageService';
import { consumeNextConsecutiveAtomic, checkDuplicateCodigoVisible } from '../utils/consecutivosService';
import { deleteProductCleanly, validateProductDeletion, logSystemAudit } from '../utils/integrityService';
import { formatDateTimeNI } from '../utils/dateUtils';
import { useConfirm } from '../context/ConfirmContext';
import { DEFAULT_UNIDADES_CATALOG, DEFAULT_UNIDADES_MEDIDA } from '../config/appConfig';
import { stripControlChars, sanitizeBarcode, findItemByBarcode, matchesProductSearch } from '../utils/barcodeService';
import { getGlobalDiscountRule, getProductStoredDiscountRule, resolveProductDiscountRule } from '../utils/discountPolicy';

export const canSellNegative = (product, globalPoliticas) => {
  if (!product) return false;
  if (product.type === 'servicio') return true;
  if (product.permitir_negativo === 'si') return true;
  if (product.permitir_negativo === 'no') return false;
  return Boolean(globalPoliticas?.permitir_venta_negativa_global);
};

export const canApplyDiscount = (product, globalPoliticas) => {
  return resolveProductDiscountRule(product, globalPoliticas).allowed;
};

export const getMaxAllowedDiscount = (product, globalPoliticas) => {
  const rule = resolveProductDiscountRule(product, globalPoliticas);
  if (!rule.allowed) return 0;
  if (rule.mode === 'libre') return 100;
  if (rule.mode === 'cordobas') return 100;
  return rule.maxPct;
};

const VALID_INVENTARIO_TABS = ['catalogo', 'traspasos', 'ajustes', 'politicas', 'tablas_catalogos'];

const CATALOG_COLUMNS = [
  { key: 'imagen', label: 'Foto', defaultVisible: true },
  { key: 'codigo', label: 'Código / SKU', defaultVisible: true },
  { key: 'categoria', label: 'Categoría', defaultVisible: true },
  { key: 'unidad', label: 'Unidad de Medida', defaultVisible: true },
  { key: 'costo', label: 'Costo (Compra)', defaultVisible: false },
  { key: 'precio', label: 'Precio Venta', defaultVisible: true },
  { key: 'disponibilidad', label: 'Existencia / Custodia', defaultVisible: true },
  { key: 'ubicacion', label: 'Ubicación / Estante', defaultVisible: true },
  { key: 'compatibilidad', label: 'Compatibilidad', defaultVisible: false },
  { key: 'politicas', label: 'Políticas (Neg. / Desc.)', defaultVisible: false },
  { key: 'mano_obra', label: 'Mano de Obra', defaultVisible: false },
  { key: 'granel', label: 'Venta a Granel', defaultVisible: false }
];

const DEFAULT_VISIBLE_COLS = CATALOG_COLUMNS.reduce((acc, col) => {
  acc[col.key] = col.defaultVisible;
  return acc;
}, {});

export default function Inventario() {
  const { user, sucursalActiva } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const [activeTab, setActiveTab] = useState(() => {
    const t = searchParams.get('tab');
    const candidate = t && VALID_INVENTARIO_TABS.includes(t) ? t : 'catalogo';
    if (candidate === 'politicas' && !isExecutiveUser(user)) return 'catalogo';
    return candidate;
  }); // 'catalogo' | 'traspasos' | 'ajustes' | 'politicas' | 'tablas_catalogos'

  useEffect(() => {
    const t = searchParams.get('tab');
    let resolved = t && VALID_INVENTARIO_TABS.includes(t) ? t : 'catalogo';
    if (resolved === 'politicas' && !isExecutiveUser(user)) {
      resolved = 'catalogo';
    }
    if (resolved !== activeTab) setActiveTab(resolved);
  }, [searchParams, user]);

  const handleTabChange = (nextTab) => {
    setActiveTab(nextTab);
    if (nextTab === 'catalogo') {
      setSearchParams({}, { replace: true });
    } else {
      setSearchParams({ tab: nextTab }, { replace: true });
    }
  };
  const [rawProducts, setRawProducts] = useState([]);
  const [productImagesMap, setProductImagesMap] = useState({});
  const [inventory, setInventory] = useState({});
  const [allInventory, setAllInventory] = useState({});
  const [ajustes, setAjustes] = useState([]);
  const [pendientesEntrega, setPendientesEntrega] = useState([]);
  const [search, setSearch] = useState('');
  const [visibleCols, setVisibleCols] = useState(() => {
    try {
      const saved = localStorage.getItem('erp_catalogo_visible_columns');
      if (saved) return { ...DEFAULT_VISIBLE_COLS, ...JSON.parse(saved) };
    } catch {
      // ignore storage errors
    }
    return DEFAULT_VISIBLE_COLS;
  });
  const [isColMenuOpen, setIsColMenuOpen] = useState(false);

  const toggleCatalogCol = (key) => {
    setVisibleCols((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      try {
        localStorage.setItem('erp_catalogo_visible_columns', JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const setAllCatalogCols = (showAll) => {
    const next = showAll
      ? CATALOG_COLUMNS.reduce((acc, c) => ({ ...acc, [c.key]: true }), {})
      : { ...DEFAULT_VISIBLE_COLS };
    setVisibleCols(next);
    try {
      localStorage.setItem('erp_catalogo_visible_columns', JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  };

  const activeConfigurableColCount = CATALOG_COLUMNS.filter(c => visibleCols[c.key]).length;
  const visibleColCount = 2 + activeConfigurableColCount;
  const isAdminOrSuper = can(user, 'productos.reglas.configurar');
  const canEditProd = can(user, 'productos.crear_editar');
  const canDelProd = can(user, 'productos.eliminar_reactivar');
  const canAjustarStock = can(user, 'inventario.ajustar');
  const canCatalogosAux = can(user, 'productos.catalogos_aux');
  const [showInactivos, setShowInactivos] = useState(false);
  const [sucursal, setSucursal] = useState(sucursalActiva || 'SUC-01');

  useEffect(() => {
    if (sucursalActiva) setSucursal(sucursalActiva);
  }, [sucursalActiva]);
  const [sucursalesList, setSucursalesList] = useState([
    { id: 'SUC-01', nombre: 'Sucursal Principal', codigo_visible: 'SUC-1' },
    { id: 'SUC-02', nombre: 'Sucursal Norte', codigo_visible: 'SUC-2' }
  ]);
  const [loading, setLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [consecutivosConfig, setConsecutivosConfig] = useState(DEFAULT_CONSECUTIVOS);
  const { confirm, confirmWithReason } = useConfirm();

  // Hidratar productos con su imagen desde el nodo independiente WebP o R2
  const products = React.useMemo(() => {
    return rawProducts.map(p => ({
      ...p,
      image: resolveProductImage(p, productImagesMap)
    }));
  }, [rawProducts, productImagesMap]);
  
  // Políticas de Inventario y Venta en Negativo
  const [politicas, setPoliticas] = useState({
    permitir_venta_negativa_global: false,
    alerta_stock_negativo: true,
    permitir_descuento_global: true,
    tipo_descuento_global: 'porcentaje',
    descuento_maximo_global: 15,
    descuento_maximo_cordobas_global: 50,
    permitir_descuento_clientes_regulares: true
  });
  const [savingPoliticas, setSavingPoliticas] = useState(false);
  const [politicasSearch, setPoliticasSearch] = useState('');
  const [politicasFilterNegativo, setPoliticasFilterNegativo] = useState('todos'); // 'todos' | 'heredar' | 'si' | 'no'

  // State para catálogos
  const [categorias, setCategorias] = useState([]);
  const [ubicaciones, setUbicaciones] = useState([]);
  const [modelosMoto, setModelosMoto] = useState([]);
  const [unidadesMedidaDb, setUnidadesMedidaDb] = useState([]);
  const [serviciosList, setServiciosList] = useState([]);
  
  // Imagen Ampliada y Escáner de Código de Barras
  const [selectedPreviewProduct, setSelectedPreviewProduct] = useState(null);
  const [isScannerOpen, setIsScannerOpen] = useState(false);

  // Modal State para Producto
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingId, setEditingId] = useState(null);

  // Control de cambios en imágenes (para optimizar R2 y no sobreescribir si no cambiaron)
  const [imagesDirty, setImagesDirty] = useState(false);
  const [originalImagesSnapshot, setOriginalImagesSnapshot] = useState([]);

  // Modal para seleccionar sucursales cuando se activa el check de multi-sucursal
  const [isBranchModalOpen, setIsBranchModalOpen] = useState(false);

  const [formData, setFormData] = useState({
    codigo_visible: '', name: '', price: '', cost: '', cat: '', unidad_medida: 'Unidad', stock_actual: 0, stock_minimo: 0, ubicacion: '', compatibilidad: [], image: '', images: [],
    permitir_negativo: 'heredar', regla_descuento: 'heredar', permite_descuento: true, descuento_maximo: 15, descuento_maximo_cordobas: 50,
    aplica_mano_obra: false, id_servicio_asociado: '', nombre_mano_obra: '', precio_mano_obra: '',
    venta_granel: false, unidad_granel: 'Litro',
    guardar_en_varias_sucursales: false,
    sucursales_destino: ['SUC-01']
  });

  // Lista unificada de Unidades de Medida (desde RTDB o catálogo estándar)
  const unidadesMedida = React.useMemo(() => {
    const base = unidadesMedidaDb.length > 0 ? unidadesMedidaDb : DEFAULT_UNIDADES_MEDIDA;
    const extras = [formData.unidad_medida, formData.unidad_granel]
      .filter(u => u && !base.some(b => b.toLowerCase() === u.toLowerCase()));
    return [...base, ...extras];
  }, [unidadesMedidaDb, formData.unidad_medida, formData.unidad_granel]);

  // Modal State para Ajustes
  const [isAjusteModalOpen, setIsAjusteModalOpen] = useState(false);
  const [ajusteForm, setAjusteForm] = useState({ id_producto: null, nuevo_stock: '', motivo: '' });

  // Modal State para Agregar Rápidamente (Categorías, Unidades de Medida, Modelos, Ubicaciones) sin salir del formulario
  const [quickAddModal, setQuickAddModal] = useState({ isOpen: false, type: 'categoria', value: '', desc: '' });
  const [savingQuick, setSavingQuick] = useState(false);

  const handleQuickAddSave = async (e) => {
    e?.preventDefault();
    if (savingQuick) return;
    if (!quickAddModal.value.trim()) return toast.error("El nombre es requerido");
    const name = quickAddModal.value.trim();
    const desc = quickAddModal.desc?.trim() || '';

    setSavingQuick(true);
    try {
      if (quickAddModal.type === 'categoria') {
        await push(ref(rtdb, 'catalogos/categorias'), { nombre: name, descripcion: desc });
        setFormData(prev => ({ ...prev, cat: name }));
        toast.success(`Categoría "${name}" agregada y seleccionada`);
      } else if (quickAddModal.type === 'unidad_medida') {
        const existingMatch = unidadesMedida.find(u => u.toLowerCase() === name.toLowerCase());
        if (existingMatch) {
          setFormData(prev => ({
            ...prev,
            unidad_medida: existingMatch,
            unidad_granel: existingMatch
          }));
          toast(`La unidad "${existingMatch}" ya existe; seleccionada en el producto.`, { icon: 'ℹ️' });
        } else {
          if (unidadesMedidaDb.length === 0) {
            const newKey = push(ref(rtdb, 'catalogos/unidades_medida')).key;
            await update(ref(rtdb, 'catalogos/unidades_medida'), {
              ...DEFAULT_UNIDADES_CATALOG,
              [newKey]: { nombre: name, descripcion: desc }
            });
          } else {
            await push(ref(rtdb, 'catalogos/unidades_medida'), { nombre: name, descripcion: desc });
          }
          setFormData(prev => ({
            ...prev,
            unidad_medida: name,
            unidad_granel: name
          }));
          toast.success(`Unidad de medida "${name}" agregada y seleccionada`);
        }
      } else if (quickAddModal.type === 'modelo') {
        await push(ref(rtdb, 'catalogos/modelos'), { nombre: name, descripcion: desc });
        setFormData(prev => ({ ...prev, compatibilidad: [...(prev.compatibilidad || []), name] }));
        toast.success(`Modelo "${name}" agregado y seleccionado`);
      } else if (quickAddModal.type === 'ubicacion') {
        await push(ref(rtdb, 'catalogos/ubicaciones'), { nombre: name, descripcion: desc });
        setFormData(prev => ({ ...prev, ubicacion: name }));
        toast.success(`Ubicación "${name}" agregada y seleccionada`);
      }
      setQuickAddModal({ isOpen: false, type: 'categoria', value: '', desc: '' });
    } catch (err) {
      toast.error("Error al registrar: " + err.message);
    } finally {
      setSavingQuick(false);
    }
  };

  useEffect(() => {
    const prodsRef = ref(rtdb, 'productos');
    const invRef = ref(rtdb, `inventario/${sucursal}`);
    const allInvRef = ref(rtdb, 'inventario');
    const politicasRef = ref(rtdb, 'configuracion/inventario');
    const catRef = ref(rtdb, 'catalogos/categorias');
    const ubiRef = ref(rtdb, 'catalogos/ubicaciones');
    const modRef = ref(rtdb, 'catalogos/modelos');
    const uniRef = ref(rtdb, 'catalogos/unidades_medida');
    const ajustesRef = ref(rtdb, 'ajustes_inventario');
    const consRef = ref(rtdb, 'configuracion/consecutivos');
    const sucursalesRef = ref(rtdb, 'configuracion/sucursales');
    const servRef = ref(rtdb, 'servicios');
    const pendientesRef = ref(rtdb, 'pendientes_entrega');

    const unsubPendientes = onValue(pendientesRef, (snap) => {
      if (snap.exists()) {
        const val = snap.val();
        setPendientesEntrega(Object.keys(val).map(k => ({ id: k, ...val[k] })));
      } else {
        setPendientesEntrega([]);
      }
    });

    const unsubServ = onValue(servRef, (snap) => {
      if (snap.exists()) {
        const val = snap.val();
        setServiciosList(Object.keys(val).map(k => ({ id: k, ...val[k] })));
      } else {
        setServiciosList([]);
      }
    });

    const unsubSucursales = onValue(sucursalesRef, (snap) => {
      if (snap.exists()) {
        const val = snap.val();
        const list = Object.keys(val).map(k => ({ id: k, ...val[k] })).filter(s => s.estado !== 'Inactiva');
        if (list.length > 0) setSucursalesList(list);
      }
    });

    const safetyTimer = setTimeout(() => setLoading(false), 3000);

    const unsubProds = onValue(prodsRef, (snapshot) => {
      if (snapshot.exists()) {
        const data = snapshot.val();
        setRawProducts(Object.keys(data).map(key => ({ id: key, ...data[key] })));
      } else {
        setRawProducts([]);
      }
    }, () => setLoading(false));

    const unsubImgs = subscribeProductImages(setProductImagesMap);

    const unsubInv = onValue(invRef, (snapshot) => {
      if (snapshot.exists()) setInventory(snapshot.val());
      else setInventory({});
      setLoading(false);
    }, () => setLoading(false));

    const unsubAllInv = onValue(allInvRef, (snapshot) => {
      if (snapshot.exists()) setAllInventory(snapshot.val());
      else setAllInventory({});
    }, () => setLoading(false));

    const unsubPoliticas = onValue(politicasRef, (snapshot) => {
      if (snapshot.exists()) {
        setPoliticas(prev => ({ ...prev, ...snapshot.val() }));
      }
    });

    const unsubCat = onValue(catRef, (snapshot) => {
      if (snapshot.exists()) setCategorias(Object.values(snapshot.val()).map(c => c.nombre));
    });

    const unsubUbi = onValue(ubiRef, (snapshot) => {
      if (snapshot.exists()) setUbicaciones(Object.values(snapshot.val()).map(u => u.nombre));
    });

    const unsubMod = onValue(modRef, (snapshot) => {
      if (snapshot.exists()) setModelosMoto(Object.values(snapshot.val()).map(m => m.nombre));
    });

    const unsubUni = onValue(uniRef, (snapshot) => {
      if (snapshot.exists()) {
        setUnidadesMedidaDb(Object.values(snapshot.val()).map(u => u.nombre).filter(Boolean));
      } else {
        setUnidadesMedidaDb([]);
      }
    });

    const unsubAjustes = onValue(ajustesRef, (snapshot) => {
      if (snapshot.exists()) {
        const raw = snapshot.val();
        const list = [];
        Object.entries(raw).forEach(([k, v]) => {
          if (!v || typeof v !== 'object') return;
          if (v.diferencia !== undefined) {
            const ajSuc = v.sucursal || v.id_sucursal || 'SUC-01';
            if (ajSuc === sucursal) list.push({ id: k, sucursal: ajSuc, ...v });
          } else if (k === sucursal) {
            Object.entries(v).forEach(([ck, cv]) => {
              if (cv && typeof cv === 'object' && cv.diferencia !== undefined) {
                list.push({ id: ck, sucursal: k, ...cv });
              }
            });
          }
        });
        setAjustes(list.sort((a,b) => new Date(b.fecha || 0) - new Date(a.fecha || 0)));
      } else {
        setAjustes([]);
      }
    });

    const unsubCons = onValue(consRef, (snapshot) => {
      if (snapshot.exists()) {
        setConsecutivosConfig({ ...DEFAULT_CONSECUTIVOS, ...snapshot.val() });
      }
    });

    return () => {
      clearTimeout(safetyTimer);
      unsubProds(); unsubImgs(); unsubInv(); unsubAllInv(); unsubPoliticas(); unsubCat(); unsubUbi(); unsubMod(); unsubUni(); unsubAjustes(); unsubCons(); unsubSucursales(); unsubServ(); unsubPendientes();
    };
  }, [sucursal]);

  const handleSavePoliticasGlobal = async (newPoliticas) => {
    setSavingPoliticas(true);
    try {
      await set(ref(rtdb, 'configuracion/inventario'), newPoliticas);
      await logSystemAudit({
        modulo: 'Inventario',
        accion: 'ACTUALIZAR_POLITICAS_GLOBALES',
        referencia: 'configuracion/inventario',
        sucursal: 'GLOBAL',
        usuario: user?.nombre_completo || user?.usuario || 'Administrador',
        resumen: `Políticas globales actualizadas: venta_negativo=${!!newPoliticas.permitir_venta_negativo}, desc_global=${newPoliticas.tipo_descuento_global || 'porcentaje'} (${newPoliticas.descuento_maximo_global ?? ''}% / C$ ${newPoliticas.descuento_maximo_cordobas_global ?? ''}).`
      }).catch(() => {});
      toast.success('Políticas globales de inventario guardadas');
    } catch (e) {
      toast.error('Error al guardar políticas: ' + e.message);
    } finally {
      setSavingPoliticas(false);
    }
  };

  const handleUpdateProductPolitica = async (productId, field, value) => {
    try {
      await update(ref(rtdb, `productos/${productId}`), { [field]: value });
      await logSystemAudit({
        modulo: 'Inventario',
        accion: 'ACTUALIZAR_POLITICA_PRODUCTO',
        entidadId: productId,
        referencia: productId,
        sucursal: 'GLOBAL',
        usuario: user?.nombre_completo || user?.usuario || 'Administrador',
        resumen: `Política de producto actualizada: ${field} = ${String(value)}.`
      }).catch(() => {});
      toast.success('Condición de producto actualizada', { id: `pol_${productId}` });
    } catch (e) {
      toast.error('Error al actualizar: ' + e.message);
    }
  };

  const handleUpdateProductPoliticaFields = async (productId, fieldsObj) => {
    try {
      await update(ref(rtdb, `productos/${productId}`), fieldsObj);
      await logSystemAudit({
        modulo: 'Inventario',
        accion: 'ACTUALIZAR_POLITICA_PRODUCTO',
        entidadId: productId,
        referencia: productId,
        sucursal: 'GLOBAL',
        usuario: user?.nombre_completo || user?.usuario || 'Administrador',
        resumen: `Políticas de producto actualizadas: ${Object.keys(fieldsObj || {}).join(', ')}.`
      }).catch(() => {});
      toast.success('Condición de producto actualizada', { id: `pol_${productId}` });
    } catch (e) {
      toast.error('Error al actualizar: ' + e.message);
    }
  };

  const handleBulkUpdatePolitica = async (actionType) => {
    if (products.length === 0) return;
    const confirmMsg = 
      actionType === 'permitir_todos' ? '¿Permitir venta en negativo a TODOS los productos del catálogo?' :
      actionType === 'bloquear_todos' ? '¿Bloquear venta en negativo (exigir stock) a TODOS los productos?' :
      actionType === 'heredar_todos' ? '¿Restablecer TODOS los productos a "Heredar regla global" de venta en negativo?' :
      actionType === 'heredar_descuentos_todos' ? '¿Restablecer la regla de descuento de TODOS los productos a "Heredar Regla Global"?' :
      actionType === 'descuento_libre_todos' ? '¿Activar DESCUENTO LIBRE (sin tope) a TODOS los productos del catálogo?' :
      actionType === 'habilitar_descuentos' ? '¿Habilitar descuentos (heredar regla global) a TODOS los productos?' :
      '¿Bloquear descuentos a TODOS los productos?';

    const ok = await confirm({
      title: 'Actualización Masiva de Políticas',
      message: confirmMsg,
      confirmText: 'Aplicar Cambio',
      cancelText: 'Cancelar',
      isDanger: actionType === 'bloquear_todos' || actionType === 'bloquear_descuentos'
    });
    if (!ok) return;

    setSavingPoliticas(true);
    try {
      const updates = {};
      products.forEach(p => {
        if (actionType === 'permitir_todos') {
          updates[`productos/${p.id}/permitir_negativo`] = 'si';
        } else if (actionType === 'bloquear_todos') {
          updates[`productos/${p.id}/permitir_negativo`] = 'no';
        } else if (actionType === 'heredar_todos') {
          updates[`productos/${p.id}/permitir_negativo`] = 'heredar';
        } else if (actionType === 'heredar_descuentos_todos' || actionType === 'habilitar_descuentos') {
          updates[`productos/${p.id}/regla_descuento`] = 'heredar';
          updates[`productos/${p.id}/permite_descuento`] = true;
        } else if (actionType === 'descuento_libre_todos') {
          updates[`productos/${p.id}/regla_descuento`] = 'libre';
          updates[`productos/${p.id}/permite_descuento`] = true;
        } else if (actionType === 'bloquear_descuentos') {
          updates[`productos/${p.id}/regla_descuento`] = 'bloqueado';
          updates[`productos/${p.id}/permite_descuento`] = false;
        }
      });
      await update(ref(rtdb), updates);
      await logSystemAudit({
        modulo: 'Inventario',
        accion: 'ACTUALIZAR_POLITICAS_MASIVAS',
        referencia: actionType,
        sucursal: 'GLOBAL',
        usuario: user?.nombre_completo || user?.usuario || 'Administrador',
        resumen: `Política masiva "${actionType}" aplicada a ${products.length} producto(s).`
      }).catch(() => {});
      toast.success('Catálogo actualizado masivamente');
    } catch (e) {
      toast.error('Error en actualización masiva: ' + e.message);
    } finally {
      setSavingPoliticas(false);
    }
  };

  const inactivosCount = React.useMemo(
    () => products.filter(p => p.estado === 'Inactivo').length,
    [products]
  );

  const filtered = products.filter(p => {
    if (!showInactivos && p.estado === 'Inactivo') return false;
    return matchesProductSearch(p, search);
  });

  // Mapeo reactivo de custodia por producto y métricas globales para la sucursal seleccionada
  const { custodiaPorProducto, totalUnidadesCustodia, totalOrdenesCustodia } = React.useMemo(() => {
    const map = {};
    let totalUnidades = 0;
    const ordenesSet = new Set();

    (pendientesEntrega || []).forEach(record => {
      if ((!record.sucursal || record.sucursal === sucursal) && record.estado !== 'Entregado') {
        let tienePendiente = false;
        (record.items || []).forEach(it => {
          const qtyPend = Number(it.cantidad_pendiente || 0);
          if (qtyPend > 0) {
            const pId = it.id_producto || it.id;
            if (pId) {
              map[pId] = (map[pId] || 0) + qtyPend;
              totalUnidades += qtyPend;
              tienePendiente = true;
            }
          }
        });
        if (tienePendiente && record.id) {
          ordenesSet.add(record.id);
        }
      }
    });

    return {
      custodiaPorProducto: map,
      totalUnidadesCustodia: totalUnidades,
      totalOrdenesCustodia: ordenesSet.size
    };
  }, [pendientesEntrega, sucursal]);

  // Métricas rápidas de existencias en sucursal activa
  const stockMetrics = React.useMemo(() => {
    let articulosConBajoStock = 0;
    let articulosConDeficit = 0;
    let totalFisicoEstimado = 0;

    products.forEach(p => {
      const inv = inventory[p.id] || { stock_actual: 0, stock_minimo: 0 };
      const stockNeto = Number(inv.stock_actual) || 0;
      const enCust = Number(custodiaPorProducto[p.id]) || 0;
      
      const stockFisico = stockNeto >= 0 ? (stockNeto + enCust) : Math.max(0, enCust + stockNeto);
      totalFisicoEstimado += stockFisico;

      if (stockNeto < 0) {
        articulosConDeficit++;
      } else if (stockNeto <= (inv.stock_minimo || 0)) {
        articulosConBajoStock++;
      }
    });

    return {
      articulosConBajoStock,
      articulosConDeficit,
      totalFisicoEstimado
    };
  }, [products, inventory, custodiaPorProducto]);

  const handleBarcodeInput = (code) => {
    const cleaned = sanitizeBarcode(code);
    if (!cleaned) return;
    setSearch(cleaned);
    const match = findItemByBarcode(products, cleaned);
    if (match) {
      toast.success(`Producto encontrado: ${match.name}`, { icon: '📦' });
    } else {
      toast.error(`No se encontró ningún producto con código: "${cleaned}"`);
    }
  };

  const handleOpenModal = (prod = null) => {
    const allSucursalIds = sucursalesList.map(s => s.id);
    setImagesDirty(false);
    setIsBranchModalOpen(false);

    if (prod) {
      setEditingId(prod.id);
      const invData = inventory[prod.id] || { stock_actual: 0, stock_minimo: 0, ubicacion: '' };
      const initialImages = Array.isArray(prod.images) && prod.images.length > 0
        ? [...prod.images]
        : (prod.image_url ? [prod.image_url] : (prod.image ? [prod.image] : []));

      setOriginalImagesSnapshot(initialImages);
      const storedDisc = getProductStoredDiscountRule(prod);

      setFormData({
        codigo_visible: prod.codigo_visible || prod.id,
        name: prod.name,
        price: prod.price,
        cost: prod.cost || 0,
        cat: prod.cat || '',
        unidad_medida: prod.unidad_medida || (prod.venta_granel ? (prod.unidad_granel || 'Litro') : ''),
        stock_actual: invData.stock_actual || 0,
        stock_minimo: invData.stock_minimo || 0,
        ubicacion: invData.ubicacion || '',
        compatibilidad: prod.compatibilidad || [],
        image: prod.image_url || prod.image || '',
        images: initialImages,
        guardar_en_varias_sucursales: false,
        sucursales_destino: allSucursalIds,
        permitir_negativo: prod.permitir_negativo || 'heredar',
        regla_descuento: storedDisc.regla,
        permite_descuento: storedDisc.regla !== 'bloqueado',
        descuento_maximo: storedDisc.maxPct,
        descuento_maximo_cordobas: storedDisc.maxCordobas,
        aplica_mano_obra: Boolean(prod.aplica_mano_obra),
        id_servicio_asociado: prod.id_servicio_asociado || '',
        nombre_mano_obra: prod.nombre_mano_obra || '',
        precio_mano_obra: prod.precio_mano_obra !== undefined && prod.precio_mano_obra !== null ? prod.precio_mano_obra : '',
        venta_granel: Boolean(prod.venta_granel),
        unidad_granel: prod.unidad_granel || prod.unidad_medida || 'Litro'
      });

      // Si el producto tiene un paquete en Cloudflare R2 (bundle_url), cargar las fotos en el formulario
      if (prod.bundle_url) {
        fetchProductBundle(prod.bundle_url).then(imgs => {
          if (imgs && imgs.length > 0) {
            setFormData(prev => {
              // Solo actualizar si el usuario no ha agregado ya fotos nuevas mientras cargaba el bundle
              if (!prev.images || prev.images.length <= 1) {
                setOriginalImagesSnapshot(imgs);
                return {
                  ...prev,
                  images: imgs,
                  image: imgs[0] || prev.image
                };
              }
              return prev;
            });
          }
        }).catch(err => console.warn('Error al cargar bundle R2:', err));
      }
    } else {
      setEditingId(null);
      setOriginalImagesSnapshot([]);
      const prodCfg = consecutivosConfig?.productos || DEFAULT_CONSECUTIVOS.productos;
      const nextNum = prodCfg.siguiente_numero || (products.length + 1);
      const suggestedCode = formatConsecutive(prodCfg, nextNum);
      setFormData({ 
        codigo_visible: suggestedCode,
        name: '', price: '', cost: '', cat: '', unidad_medida: 'Unidad', stock_actual: 0, stock_minimo: 0, ubicacion: '', compatibilidad: [], image: '', images: [],
        permitir_negativo: 'heredar', regla_descuento: 'heredar', permite_descuento: true, descuento_maximo: 15, descuento_maximo_cordobas: 50,
        aplica_mano_obra: false, id_servicio_asociado: '', nombre_mano_obra: '', precio_mano_obra: '',
        venta_granel: false, unidad_granel: 'Litro',
        guardar_en_varias_sucursales: false,
        sucursales_destino: allSucursalIds
      });
    }
    setIsModalOpen(true);
  };

  const handleDeleteProduct = async (prod) => {
    if (!canDelProd) {
      return toast.error('No tienes permiso para eliminar o desactivar productos.');
    }
    const { id, name } = prod;
    const val = await validateProductDeletion(id);
    if (!val.canDelete) {
      const deactivate = await confirm({
        title: `No se puede eliminar "${name}"`,
        message: val.message,
        confirmText: 'Desactivar / Archivar',
        cancelText: 'Cancelar',
        isDanger: false,
        type: 'warning'
      });
      if (!deactivate) return;
      try {
        await update(ref(rtdb, `productos/${id}`), {
          estado: 'Inactivo',
          desactivado_por: user?.nombre_completo || user?.usuario || 'Administrador',
          fecha_desactivacion: new Date().toISOString()
        });
        await logSystemAudit({
          modulo: 'Inventario',
          accion: 'DESACTIVAR_PRODUCTO',
          entidadId: id,
          referencia: prod.codigo_visible || id,
          sucursal: 'GLOBAL',
          usuario: user?.nombre_completo || 'Administrador',
          motivo: 'Archivado por tener stock o historial vinculado',
          monto: Number(prod.price || 0),
          resumen: `Producto "${name}" desactivado / archivado.`
        });
        toast.success(`Producto "${name}" desactivado (oculto en POS y Tienda Online)`);
      } catch (err) {
        toast.error('Error al desactivar producto: ' + err.message);
      }
      return;
    }

    const motivo = await confirmWithReason({
      title: `¿Eliminar producto "${name}"?`,
      message: `Este producto no tiene existencias, ventas, compras ni kardex vinculados. Se eliminará del catálogo y quedará constancia en la Bitácora de Auditoría.`,
      confirmText: 'Sí, Eliminar Producto',
      cancelText: 'Cancelar',
      isDanger: true,
      reasonLabel: 'Motivo obligatorio de eliminación'
    });
    if (!motivo) return;

    try {
      await deleteProductCleanly(id, user?.nombre_completo || user?.usuario || 'Administrador', motivo, prod);
      toast.success(`Producto "${name}" eliminado y auditado`);
    } catch (error) {
      toast.error('Error al eliminar producto: ' + error.message);
    }
  };

  const handleReactivarProduct = async (prod) => {
    try {
      await update(ref(rtdb, `productos/${prod.id}`), { estado: 'Activo' });
      await logSystemAudit({
        modulo: 'Inventario',
        accion: 'REACTIVAR_PRODUCTO',
        entidadId: prod.id,
        referencia: prod.codigo_visible || prod.id,
        sucursal: 'GLOBAL',
        usuario: user?.nombre_completo || user?.usuario || 'Administrador',
        resumen: `Producto "${prod.name}" reactivado.`
      }).catch(() => {});
      toast.success(`Producto "${prod.name}" reactivado`);
    } catch (err) {
      toast.error('Error al reactivar: ' + err.message);
    }
  };

  const handleRegenerateProductCode = () => {
    const prodCfg = consecutivosConfig?.productos || DEFAULT_CONSECUTIVOS.productos;
    const nextNum = prodCfg.siguiente_numero || (products.length + 1);
    const suggestedCode = formatConsecutive(prodCfg, nextNum);
    setFormData(prev => ({ ...prev, codigo_visible: suggestedCode }));
    toast.success(`Código sugerido: ${suggestedCode}`, { icon: '✨' });
  };

  const handleImageUpload = async (e) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    const currentImages = formData.images || (formData.image ? [formData.image] : []);
    const availableSlots = 4 - currentImages.length;
    if (availableSlots <= 0) {
      toast.error('Has alcanzado el límite máximo de 4 fotos por producto');
      return;
    }

    const filesToProcess = files.slice(0, availableSlots);
    const validFiles = filesToProcess.filter(f => f.type.startsWith('image/'));
    if (validFiles.length === 0) {
      return toast.error('Seleccione archivos de imagen válidos (JPG, PNG, WebP)');
    }

    const toastId = toast.loading(`Comprimiendo ${validFiles.length} foto(s) a WebP ultraligero...`);
    try {
      const compressedList = [];
      for (const file of validFiles) {
        const webp = await compressImageToWebP(file, 480, 0.74);
        compressedList.push(webp);
      }
      const newImages = [...currentImages, ...compressedList].slice(0, 4);
      setImagesDirty(true);
      setFormData(prev => ({
        ...prev,
        images: newImages,
        image: newImages[0] || ''
      }));
      toast.success(
        `Se ${newImages.length === 1 ? 'agregó 1 foto' : `agregaron fotos (${newImages.length}/4)`}. Listas para guardar`,
        { id: toastId }
      );
    } catch (err) {
      toast.error('Error al procesar imágenes: ' + err.message, { id: toastId });
    } finally {
      e.target.value = '';
    }
  };

  const handleRemoveImage = (indexToRemove) => {
    setImagesDirty(true);
    setFormData(prev => {
      const currentList = prev.images || (prev.image ? [prev.image] : []);
      const updated = currentList.filter((_, i) => i !== indexToRemove);
      return {
        ...prev,
        images: updated,
        image: updated[0] || ''
      };
    });
    toast.success('Foto eliminada del paquete');
  };

  const handleSetCoverImage = (index) => {
    if (index === 0) return;
    setImagesDirty(true);
    setFormData(prev => {
      const currentList = prev.images || (prev.image ? [prev.image] : []);
      const list = [...currentList];
      const [selected] = list.splice(index, 1);
      list.unshift(selected);
      return {
        ...prev,
        images: list,
        image: list[0] || ''
      };
    });
    toast.success('Foto establecida como portada principal', { icon: '⭐' });
  };

  const executeSave = async (targetBranchIds = [sucursal]) => {
    if (!targetBranchIds || targetBranchIds.length === 0) {
      return toast.error('Debe seleccionar al menos una sucursal');
    }

    setIsSubmitting(true);
    const saveToastId = toast.loading(editingId ? 'Guardando cambios del producto...' : 'Creando producto en catálogo...');

    try {
      let prodId = editingId;
      if (!prodId) {
        prodId = push(ref(rtdb, 'productos')).key;
      }

      let codigoFinal = formData.codigo_visible?.trim() || '';

      // Si es nuevo producto y el código coincide con el sugerido automático (o está vacío),
      // reservar atómicamente el consecutivo en el instante de guardar para evitar duplicados simultáneos
      const prodCfg = consecutivosConfig?.productos || DEFAULT_CONSECUTIVOS.productos;
      const suggestedDefault = formatConsecutive(prodCfg, prodCfg.siguiente_numero || 1);

      if (!editingId && (!codigoFinal || codigoFinal === suggestedDefault)) {
        const consumed = await consumeNextConsecutiveAtomic('productos');
        codigoFinal = consumed.codigoFormateado;
      } else if (!codigoFinal) {
        codigoFinal = prodId;
      }

      // Verificar que ningún otro producto tenga el mismo código visible
      const dupCheck = await checkDuplicateCodigoVisible('productos', codigoFinal, prodId);
      if (dupCheck.isDuplicate) {
        if (!editingId) {
          const nextAtomic = await consumeNextConsecutiveAtomic('productos');
          codigoFinal = nextAtomic.codigoFormateado;
        } else {
          toast.dismiss(saveToastId);
          setIsSubmitting(false);
          return toast.error(`El código visible "${codigoFinal}" ya está asignado al producto "${dupCheck.conflictItem?.name}". Elija un código único.`);
        }
      }

      // ==============================================================
      // OPTIMIZACIÓN CLOUDFLARE R2: DETECCIÓN DE CAMBIOS REALES EN FOTOS
      // ==============================================================
      const currentOriginal = editingId ? rawProducts.find(p => p.id === editingId) : null;
      const imagesToSave = formData.images && formData.images.length > 0 
        ? formData.images 
        : (formData.image ? [formData.image] : []);

      // Comprobar si hay imágenes nuevas subidas en base64 (data:image/...)
      const hasNewBase64Images = imagesToSave.some(img => typeof img === 'string' && img.startsWith('data:'));

      // Comprobar si cambiaron respecto a las fotos originales
      const isPhotosModified = !editingId || imagesDirty || hasNewBase64Images || (
        currentOriginal && (
          Boolean(currentOriginal.has_image) !== (imagesToSave.length > 0) ||
          (currentOriginal.total_fotos || 0) !== imagesToSave.length
        )
      );

      let imgMeta = {
        has_image: Boolean(currentOriginal?.has_image),
        image_url: currentOriginal?.image_url || '',
        bundle_url: currentOriginal?.bundle_url || '',
        total_fotos: currentOriginal?.total_fotos || 0
      };

      if (isPhotosModified) {
        if (imagesToSave.length > 0) {
          try {
            imgMeta = await saveProductBundle(prodId, imagesToSave);
          } catch (imgErr) {
            console.error('Error al sincronizar imágenes con R2:', imgErr);
            toast.error('Aviso: No se pudieron procesar las fotos; se conservan los datos de texto.', { duration: 4000 });
          }
        } else if (editingId) {
          // Si el usuario retiró todas las imágenes del producto
          try {
            await deleteProductImage(prodId);
          } catch (delErr) {
            console.warn('Error al limpiar imagen en RTDB:', delErr);
          }
          imgMeta = { has_image: false, image_url: '', bundle_url: '', total_fotos: 0 };
        }
      }

      // 2. Guardar en Catálogo Maestro Centralizado (productos/${prodId}) sin perder estado ni metadatos previos
      const prodRef = ref(rtdb, `productos/${prodId}`);
      const prodPayload = {
        id: prodId,
        codigo_visible: codigoFinal,
        name: formData.name.trim(),
        price: Number(formData.price),
        cost: Math.max(0, Number(formData.cost) || 0),
        cat: formData.cat || '',
        unidad_medida: formData.unidad_medida || '',
        compatibilidad: formData.compatibilidad || [],
        has_image: imgMeta.has_image,
        image_url: imgMeta.image_url || '',
        bundle_url: imgMeta.bundle_url || '',
        total_fotos: imgMeta.total_fotos || 0,
        image: '',
        permitir_negativo: formData.permitir_negativo || 'heredar',
        regla_descuento: formData.regla_descuento || 'heredar',
        permite_descuento: (formData.regla_descuento || 'heredar') !== 'bloqueado',
        descuento_maximo: formData.descuento_maximo !== '' && formData.descuento_maximo !== undefined
          ? Math.min(100, Math.max(0, Number(formData.descuento_maximo)))
          : 15,
        descuento_maximo_cordobas: formData.descuento_maximo_cordobas !== '' && formData.descuento_maximo_cordobas !== undefined
          ? Math.max(0, Number(formData.descuento_maximo_cordobas))
          : 50,
        aplica_mano_obra: Boolean(formData.aplica_mano_obra),
        id_servicio_asociado: formData.aplica_mano_obra ? (formData.id_servicio_asociado || '') : '',
        nombre_mano_obra: formData.aplica_mano_obra ? (formData.nombre_mano_obra?.trim() || '') : '',
        precio_mano_obra: formData.aplica_mano_obra ? (Number(formData.precio_mano_obra) || 0) : 0,
        venta_granel: Boolean(formData.venta_granel),
        unidad_granel: formData.venta_granel ? (formData.unidad_granel || formData.unidad_medida || 'Litro') : '',
        fecha_actualizacion: new Date().toISOString()
      };
      if (editingId) {
        await update(prodRef, prodPayload);
      } else {
        await set(prodRef, { ...prodPayload, estado: 'Activo' });
      }

      // 3. Sincronización de Bodega / Inventario por Sucursales seleccionadas
      for (const sucId of targetBranchIds) {
        const branchInvRef = ref(rtdb, `inventario/${sucId}/${prodId}`);
        if (!editingId) {
          // Producto nuevo: la sucursal de trabajo actual recibe el stock inicial; las demás inician en 0
          const initialStock = (sucId === sucursal) ? (Number(formData.stock_actual) || 0) : 0;
          await set(branchInvRef, {
            stock_actual: initialStock,
            stock_minimo: Number(formData.stock_minimo) || 0,
            ubicacion: formData.ubicacion || ''
          });
        } else {
          // Edición de producto: NUNCA pisar stock_actual existente en ninguna sucursal
          await update(branchInvRef, {
            stock_minimo: Number(formData.stock_minimo) || 0,
            ubicacion: formData.ubicacion || ''
          });
        }
      }

      toast.dismiss(saveToastId);
      const sucCount = targetBranchIds.length;
      const sucText = sucCount === 1 
        ? `en sucursal ${sucursalesList.find(s => s.id === targetBranchIds[0])?.codigo_visible || targetBranchIds[0]}` 
        : `sincronizado en ${sucCount} sucursales`;

      toast.success(editingId ? `Producto actualizado (${sucText})` : `Producto "${codigoFinal}" creado (${sucText})`);
      setIsBranchModalOpen(false);
      setIsModalOpen(false);
    } catch (error) {
      toast.dismiss(saveToastId);
      console.error('Error al guardar producto:', error);
      toast.error('Error al guardar: ' + error.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (isSubmitting) return;

    // 1. Validaciones previas con Toast explícito
    if (!formData.name?.trim()) {
      return toast.error('El nombre del producto es obligatorio');
    }
    if (!formData.codigo_visible?.trim()) {
      return toast.error('El código visible o SKU es obligatorio');
    }
    if (formData.price === '' || isNaN(Number(formData.price)) || Number(formData.price) < 0) {
      return toast.error('Ingrese un precio de venta válido (mayor o igual a 0)');
    }
    if (formData.cost !== '' && (isNaN(Number(formData.cost)) || Number(formData.cost) < 0)) {
      return toast.error('El costo de compra no puede ser negativo');
    }
    if (formData.aplica_mano_obra && (formData.precio_mano_obra === '' || isNaN(Number(formData.precio_mano_obra)) || Number(formData.precio_mano_obra) < 0)) {
      return toast.error('Ingrese un precio válido para la mano de obra vinculada');
    }

    // Si tiene marcado el check de guardar en varias sucursales, abrir modal de selección
    if (formData.guardar_en_varias_sucursales) {
      setIsBranchModalOpen(true);
      return;
    }

    // Si no está marcado el check, guardar directamente en la sucursal actual de trabajo
    await executeSave([sucursal]);
  };

  const handleSaveAjuste = async (e) => {
    e.preventDefault();
    if (isSubmitting) return;
    if (!ajusteForm.id_producto || ajusteForm.nuevo_stock === '' || !ajusteForm.motivo) {
      return toast.error("Complete todos los campos del ajuste");
    }

    setIsSubmitting(true);
    try {
      const pid = ajusteForm.id_producto.value;
      const pname = ajusteForm.id_producto.label;
      const nuevoRaw = Number(ajusteForm.nuevo_stock);
      if (isNaN(nuevoRaw)) {
        setIsSubmitting(false);
        return toast.error("Ingrese un valor numérico válido para el stock.");
      }
      const nuevo = Math.round(nuevoRaw * 1000) / 1000;
      if (nuevo < 0) {
        const okNeg = await confirm({
          title: '¿Confirmar stock negativo?',
          message: `El ajuste dejará "${pname}" con existencia negativa (${nuevo}). ¿Deseas continuar?`,
          confirmText: 'Sí, Aplicar Ajuste',
          cancelText: 'Cancelar',
          isDanger: true
        });
        if (!okNeg) {
          setIsSubmitting(false);
          return;
        }
      }
      const usuarioNombre = user?.nombre_completo || user?.usuario || 'Sistema';

      // Ejecutar transacción atómica sobre stock_actual para conocer el stock anterior real en servidor
      let stockAnteriorReal = 0;
      const stockRef = ref(rtdb, `inventario/${sucursal}/${pid}/stock_actual`);
      await runTransaction(stockRef, (cur) => {
        stockAnteriorReal = Number(cur) || 0;
        return nuevo;
      });

      const diff = Math.round((nuevo - stockAnteriorReal) * 1000) / 1000;
      if (diff === 0) {
        setIsSubmitting(false);
        return toast.error("El nuevo stock es igual al stock actual en servidor.");
      }

      const ajusteKey = push(ref(rtdb, `ajustes_inventario/${sucursal}`)).key;
      const kardexKey = push(ref(rtdb, 'kardex')).key;
      const auditAjKey = push(ref(rtdb, 'auditoria_sistema')).key;
      const nowAjIso = new Date().toISOString();

      await update(ref(rtdb), {
        [`ajustes_inventario/${sucursal}/${ajusteKey}`]: {
          id_producto: pid,
          nombre_producto: pname,
          stock_anterior: stockAnteriorReal,
          stock_nuevo: nuevo,
          diferencia: diff,
          motivo: ajusteForm.motivo,
          fecha: nowAjIso,
          usuario: usuarioNombre
        },
        [`kardex/${kardexKey}`]: {
          fecha: nowAjIso,
          id_sucursal: sucursal,
          id_producto: pid,
          nombre_producto: pname,
          tipo_movimiento: diff > 0 ? 'Entrada por Ajuste' : 'Salida por Ajuste',
          cantidad: Math.abs(diff),
          id_referencia: `Ajuste (${ajusteForm.motivo})`,
          stock_anterior: stockAnteriorReal,
          stock_nuevo: nuevo,
          usuario: usuarioNombre
        },
        [`auditoria_sistema/${auditAjKey}`]: {
          id: auditAjKey,
          fecha: nowAjIso,
          modulo: 'Inventario',
          accion: 'AJUSTE_MANUAL_STOCK',
          entidad_id: pid,
          referencia: pname,
          sucursal,
          usuario: usuarioNombre,
          motivo: ajusteForm.motivo,
          resumen: `Ajuste manual "${pname}": ${stockAnteriorReal} → ${nuevo} (dif: ${diff > 0 ? `+${diff}` : diff}).`
        }
      });

      toast.success("Ajuste de inventario aplicado atómicamente");

      // Notificación por correo (no bloqueante)
      notifyMovementByEmail({
        evento: 'ajustes',
        titulo: `${diff > 0 ? 'Entrada por Ajuste' : 'Salida por Ajuste'}: ${pname}`,
        folio: ajusteKey.slice(-6).toUpperCase(),
        sucursal,
        usuario: usuarioNombre,
        resumen: `Stock anterior: ${stockAnteriorReal} → Stock nuevo: ${nuevo} (Diferencia: ${diff > 0 ? `+${diff}` : diff}).`,
        items: [{ nombre: pname, cantidad: Math.abs(diff) }],
        notas: ajusteForm.motivo
      });

      setIsAjusteModalOpen(false);
      setAjusteForm({ id_producto: null, nuevo_stock: '', motivo: '' });
    } catch (error) {
      toast.error("Error al guardar ajuste: " + error.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const isDedicatedView = activeTab === 'traspasos' || activeTab === 'politicas';

  if (activeTab === 'traspasos') {
    return <Navigate to="/compras?tipo=traspaso" replace />;
  }

  const isCatalogView = activeTab === 'catalogo';

  return (
    <div className={isCatalogView ? 'h-full min-h-0 flex flex-col gap-2 overflow-hidden animate-in fade-in duration-300' : 'space-y-4 animate-in fade-in duration-500'}>
      
      {/* Fila compacta: Pestañas propias de Productos + Selector de Sucursal */}
      {!isDedicatedView && (
        <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 pb-0.5">
          <div className="flex gap-1.5 overflow-x-auto scrollbar-hide min-w-0">
            <button onClick={() => handleTabChange('catalogo')} className={`px-3.5 py-2 font-bold text-xs sm:text-sm border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${activeTab === 'catalogo' ? 'border-blue-600 text-blue-600' : 'border-transparent text-gray-500 hover:text-gray-700'}`}>Catálogo de Productos</button>
            {canAjustarStock && (
              <button onClick={() => handleTabChange('ajustes')} className={`px-3.5 py-2 font-bold text-xs sm:text-sm border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${activeTab === 'ajustes' ? 'border-blue-600 text-blue-600' : 'border-transparent text-gray-500 hover:text-gray-700'}`}>Ajustes de Inventario</button>
            )}
            {canCatalogosAux && (
              <button onClick={() => handleTabChange('tablas_catalogos')} className={`px-3.5 py-2 font-bold text-xs sm:text-sm border-b-2 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${activeTab === 'tablas_catalogos' ? 'border-purple-600 text-purple-700' : 'border-transparent text-gray-500 hover:text-gray-700'}`}>
                <Layers size={15} /> Categorías, Unidades, Marcas y Ubicaciones
              </button>
            )}
          </div>
          <select 
            value={sucursal}
            onChange={(e) => setSucursal(e.target.value)}
            className="border-gray-200 bg-white border px-2.5 py-1.5 mb-1 rounded-lg text-xs font-bold text-gray-700 shadow-xs outline-none focus:ring-2 focus:ring-blue-500 shrink-0 cursor-pointer"
          >
            {sucursalesList.map(s => (
              <option key={s.id} value={s.id}>
                {s.nombre || s.name} ({s.codigo_visible || s.id})
              </option>
            ))}
          </select>
        </div>
      )}

      {isDedicatedView && activeTab !== 'politicas' && (
        <p className="text-gray-500 text-xs sm:text-sm shrink-0">
          Configuración de descuentos, límites por producto y autorización de venta en negativo.
        </p>
      )}

      {activeTab === 'catalogo' && (
        <div className="flex-1 min-h-0 flex flex-col bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
          
          {/* Barra compacta de búsqueda, columnas configurables y acciones */}
          <div className="shrink-0 p-2 sm:p-2.5 border-b border-gray-100 bg-gray-50/60 flex flex-col sm:flex-row justify-between gap-2">
            <div className="flex flex-wrap sm:flex-nowrap gap-1.5 flex-1 max-w-2xl min-w-0">
              <div className="relative flex-1 min-w-[160px]">
                <input 
                  type="text" 
                  autoComplete="off"
                  autoCorrect="off"
                  spellCheck={false}
                  placeholder="Buscar por código, nombre o categoría..."
                  value={search}
                  onChange={(e) => setSearch(stripControlChars(e.target.value))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      const cleaned = sanitizeBarcode(e.currentTarget.value);
                      if (cleaned) handleBarcodeInput(cleaned);
                    }
                  }}
                  className="w-full pl-8 pr-7 py-1.5 border border-gray-200 rounded-lg outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 text-xs bg-white"
                />
                <Search size={15} className="absolute left-2.5 top-2 text-gray-400" />
                {search && (
                  <button 
                    onClick={() => setSearch('')} 
                    className="absolute right-2 top-1.5 text-gray-400 hover:text-gray-600 text-sm font-bold cursor-pointer"
                  >
                    &times;
                  </button>
                )}
              </div>
              <button 
                type="button"
                onClick={() => setIsScannerOpen(true)}
                className="bg-indigo-600 hover:bg-indigo-700 text-white px-2.5 py-1.5 rounded-lg font-bold text-xs flex items-center gap-1 shadow-xs transition-all active:scale-95 whitespace-nowrap shrink-0 cursor-pointer"
                title="Escanear código de barras con la cámara"
              >
                <ScanBarcode size={14} />
                <span className="hidden sm:inline">Cámara</span>
              </button>
              {inactivosCount > 0 && (
                <label className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-700 bg-rose-50 border border-rose-200 px-2 py-1.5 rounded-lg cursor-pointer select-none whitespace-nowrap shrink-0">
                  <input
                    type="checkbox"
                    checked={showInactivos}
                    onChange={(e) => setShowInactivos(e.target.checked)}
                    className="accent-rose-600 cursor-pointer"
                  />
                  Archivados ({inactivosCount})
                </label>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0 justify-end">
              <button
                type="button"
                onClick={() => {
                  exportToCSV(
                    `catalogo_productos_${sucursal}`,
                    ['Codigo', 'Producto', 'Categoria', 'Unidad', 'Costo', 'Precio Venta', 'Stock Actual', 'Stock Minimo', 'Ubicacion', 'Estado'],
                    filtered.map((p) => {
                      const inv = inventory[p.id] || {};
                      return [
                        p.codigo_visible || p.id,
                        p.name || '',
                        p.cat || '',
                        p.unidad_medida || 'Unidad',
                        Number(p.cost || 0).toFixed(2),
                        Number(p.price || 0).toFixed(2),
                        Number(inv.stock_actual || 0),
                        Number(inv.stock_minimo || 0),
                        inv.ubicacion || '',
                        p.estado || 'Activo'
                      ];
                    })
                  );
                }}
                className="bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 px-2.5 py-1.5 rounded-lg font-bold text-xs flex items-center gap-1 shadow-xs transition-colors whitespace-nowrap cursor-pointer"
                title="Exportar catálogo filtrado a Excel / CSV"
              >
                <Download size={14} />
                <span className="hidden sm:inline">CSV</span>
              </button>
              {/* Selector de Columnas Configurables */}
              <div className="relative shrink-0">
                <button
                  type="button"
                  onClick={() => setIsColMenuOpen(prev => !prev)}
                  className="bg-white hover:bg-gray-100 text-gray-700 border border-gray-200 px-2.5 py-1.5 rounded-lg font-bold text-xs flex items-center gap-1 shadow-xs transition-colors whitespace-nowrap cursor-pointer"
                  title="Mostrar u ocultar columnas de la tabla"
                  aria-expanded={isColMenuOpen}
                >
                  <Columns3 size={14} className="text-blue-600" />
                  <span>Columnas ({activeConfigurableColCount}/{CATALOG_COLUMNS.length})</span>
                  <ChevronDown size={13} className={`transition-transform ${isColMenuOpen ? 'rotate-180' : ''}`} />
                </button>

                {isColMenuOpen && (
                  <>
                    <div className="fixed inset-0 z-30" onClick={() => setIsColMenuOpen(false)} />
                    <div className="absolute right-0 top-full mt-1.5 w-60 bg-white border border-gray-200 rounded-xl shadow-2xl p-2 z-40">
                      <div className="flex items-center justify-between gap-2 pb-1.5 mb-1.5 border-b border-gray-100 px-1">
                        <span className="text-[10px] font-black uppercase tracking-wider text-gray-500">Columnas visibles</span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setAllCatalogCols(true)}
                            className="text-[10px] font-bold text-blue-600 hover:bg-blue-50 px-1.5 py-0.5 rounded cursor-pointer"
                          >
                            Todas
                          </button>
                          <button
                            type="button"
                            onClick={() => setAllCatalogCols(false)}
                            className="text-[10px] font-bold text-gray-600 hover:bg-gray-100 px-1.5 py-0.5 rounded cursor-pointer"
                          >
                            Defecto
                          </button>
                        </div>
                      </div>
                      <div className="space-y-0.5 max-h-72 overflow-y-auto">
                        {CATALOG_COLUMNS.map(col => (
                          <label
                            key={col.key}
                            className="flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-gray-50 text-xs font-medium text-gray-700 cursor-pointer select-none"
                          >
                            <input
                              type="checkbox"
                              checked={Boolean(visibleCols[col.key])}
                              onChange={() => toggleCatalogCol(col.key)}
                              className="rounded accent-blue-600 cursor-pointer"
                            />
                            <span className="truncate">{col.label}</span>
                          </label>
                        ))}
                      </div>
                      <p className="text-[10px] text-gray-400 pt-1.5 mt-1 border-t border-gray-100 px-1">
                        <strong>Producto</strong> y <strong>Acciones</strong> permanecen siempre visibles.
                      </p>
                    </div>
                  </>
                )}
              </div>

              {canEditProd && (
                <button 
                  onClick={() => handleOpenModal()}
                  className="bg-blue-600 hover:bg-blue-700 text-white px-3 py-1.5 rounded-lg font-bold text-xs flex items-center justify-center gap-1 shadow-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Plus size={15} /> Nuevo Producto
                </button>
              )}
            </div>
          </div>

          {/* ÚNICA ÁREA CON SCROLL (vertical y horizontal gruesos) */}
          <div className="flex-1 min-h-0 erp-grid-scroll relative" data-no-table-dock="true">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-800 text-white font-bold sticky top-0 z-10 text-[10px] uppercase tracking-wider">
                <tr>
                  {visibleCols.imagen && <th className="px-2 py-2.5 text-center whitespace-nowrap w-12">Foto</th>}
                  {visibleCols.codigo && <th className="px-2 py-2.5 whitespace-nowrap">Código</th>}
                  <th className="px-2.5 py-2.5 whitespace-nowrap">Producto</th>
                  {visibleCols.categoria && <th className="px-2 py-2.5 whitespace-nowrap">Categoría</th>}
                  {visibleCols.unidad && <th className="px-2 py-2.5 whitespace-nowrap">Unidad</th>}
                  {visibleCols.costo && <th className="px-2 py-2.5 text-right whitespace-nowrap">Costo</th>}
                  {visibleCols.precio && <th className="px-2 py-2.5 text-right whitespace-nowrap">Precio</th>}
                  {visibleCols.disponibilidad && <th className="px-2 py-2.5 text-center whitespace-nowrap">Existencia</th>}
                  {visibleCols.ubicacion && <th className="px-2 py-2.5 whitespace-nowrap">Ubicación</th>}
                  {visibleCols.compatibilidad && <th className="px-2 py-2.5 whitespace-nowrap">Compatibilidad</th>}
                  {visibleCols.politicas && <th className="px-2 py-2.5 whitespace-nowrap">Políticas</th>}
                  {visibleCols.mano_obra && <th className="px-2 py-2.5 whitespace-nowrap">Mano de Obra</th>}
                  {visibleCols.granel && <th className="px-2 py-2.5 whitespace-nowrap">Granel</th>}
                  <th className="px-2 py-2.5 text-center sticky right-0 bg-slate-800 z-20 shadow-[-4px_0_8px_-4px_rgba(0,0,0,0.2)] whitespace-nowrap">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {loading ? (
                  <tr><td colSpan={visibleColCount} className="p-8 text-center text-gray-400">Cargando inventario...</td></tr>
                ) : filtered.length === 0 ? (
                  <tr><td colSpan={visibleColCount} className="p-8 text-center text-gray-400">No se encontraron productos.</td></tr>
                ) : (
                  filtered.map(prod => {
                    const inv = inventory[prod.id] || { stock_actual: 0 };
                    const stockNeto = Math.round((Number(inv.stock_actual) || 0) * 1000) / 1000;
                    const enCustodia = Math.round((Number(custodiaPorProducto[prod.id]) || 0) * 1000) / 1000;
                    const stockFisico = Math.round((stockNeto >= 0 ? (stockNeto + enCustodia) : Math.max(0, enCustodia + stockNeto)) * 1000) / 1000;
                    const deficitPendiente = stockNeto < 0 ? Math.abs(stockNeto) : 0;
                    const discRule = visibleCols.politicas ? resolveProductDiscountRule(prod, politicas) : null;
                    
                    return (
                      <tr
                        key={prod.id}
                        onDoubleClick={() => handleOpenModal(prod)}
                        title="Doble clic para editar producto"
                        className="group hover:bg-blue-50/40 transition-colors"
                      >
                        {visibleCols.imagen && (
                          <td className="px-2 py-1.5 text-center whitespace-nowrap" onDoubleClick={(e) => e.stopPropagation()}>
                            {prod.image ? (
                              <div className="relative group/img cursor-pointer inline-block" onClick={() => setSelectedPreviewProduct(prod)} title="Ver fotos en grande">
                                <img src={prod.image} alt={prod.name} className="w-8 h-8 rounded-md object-cover border border-gray-200 shadow-xs transition-opacity group-hover/img:opacity-80" />
                                <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover/img:opacity-100 bg-black/20 rounded-md transition-opacity">
                                  <Maximize2 size={12} className="text-white drop-shadow" />
                                </div>
                                {(prod.total_fotos > 1 || prod.bundle_url) && (
                                  <span className="absolute -bottom-1 -right-1 bg-blue-600 text-white text-[8px] font-bold px-1 rounded-full shadow flex items-center gap-0.5 leading-tight">
                                    {prod.total_fotos || 4}
                                  </span>
                                )}
                              </div>
                            ) : (
                              <div className="w-8 h-8 rounded-md bg-gray-100 border border-gray-200 inline-flex items-center justify-center text-gray-300">
                                <Package size={15} />
                              </div>
                            )}
                          </td>
                        )}
                        {visibleCols.codigo && (
                          <td className="px-2 py-1.5 whitespace-nowrap">
                            <span className="font-mono font-bold text-[11px] text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded border border-blue-200">
                              {prod.codigo_visible || prod.id}
                            </span>
                          </td>
                        )}
                        <td className="px-2.5 py-1.5 min-w-[180px] max-w-[320px]">
                          <div className="flex items-center gap-1.5">
                            <span className={`font-bold leading-snug truncate ${prod.estado === 'Inactivo' ? 'text-gray-400 line-through' : 'text-gray-800'}`} title={prod.name}>
                              {prod.name}
                            </span>
                            {prod.estado === 'Inactivo' && (
                              <span className="bg-rose-100 border border-rose-200 text-rose-700 text-[9px] font-black px-1 py-0 rounded shrink-0">
                                INACTIVO
                              </span>
                            )}
                          </div>
                        </td>
                        {visibleCols.categoria && (
                          <td className="px-2 py-1.5 text-gray-600 whitespace-nowrap">
                            <span className="bg-gray-100 px-2 py-0.5 rounded text-[11px]">{prod.cat || '—'}</span>
                          </td>
                        )}
                        {visibleCols.unidad && (
                          <td className="px-2 py-1.5 whitespace-nowrap">
                            <span className="bg-teal-50 border border-teal-200 text-teal-800 text-[10px] font-bold px-1.5 py-0.5 rounded">
                              {prod.unidad_medida || 'Unidad'}
                            </span>
                          </td>
                        )}
                        {visibleCols.costo && (
                          <td className="px-2 py-1.5 text-right font-mono font-semibold text-gray-600 whitespace-nowrap">
                            C$ {Number(prod.cost || 0).toFixed(2)}
                          </td>
                        )}
                        {visibleCols.precio && (
                          <td className="px-2 py-1.5 text-right font-mono font-bold text-emerald-700 whitespace-nowrap">
                            C$ {Number(prod.price || 0).toFixed(2)}
                          </td>
                        )}
                        {visibleCols.disponibilidad && (
                          <td className="px-2 py-1.5 text-center whitespace-nowrap">
                            <div className="inline-flex flex-col items-center gap-0.5">
                              <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-black ${
                                stockNeto > (inv.stock_minimo || 0)
                                  ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                                  : stockNeto > 0
                                  ? 'bg-amber-100 text-amber-800 border border-amber-200'
                                  : 'bg-red-100 text-red-800 border border-red-200'
                              }`}>
                                {stockNeto > 0 ? `${stockNeto} disp.` : stockNeto === 0 ? '0 disp.' : `${stockNeto} déficit`}
                              </span>
                              <div className="flex items-center gap-1 text-[10px]">
                                <span className="text-gray-500 font-medium" title="Unidades contadas físicamente en bodega">
                                  Fís: <strong className="text-gray-800">{stockFisico}</strong>
                                </span>
                                {enCustodia > 0 && (
                                  <span
                                    className="bg-purple-100 text-purple-800 font-bold px-1 py-0 rounded border border-purple-200"
                                    title={`Mercancía en custodia para clientes. ${deficitPendiente > 0 ? `(${deficitPendiente} unid. esperando compra/proveedor)` : '(Listas para entrega)'}`}
                                  >
                                    Cust: {enCustodia}
                                  </span>
                                )}
                              </div>
                            </div>
                          </td>
                        )}
                        {visibleCols.ubicacion && (
                          <td className="px-2 py-1.5 text-gray-500 max-w-[130px] truncate" title={inv.ubicacion || '—'}>
                            {inv.ubicacion || '—'}
                          </td>
                        )}
                        {visibleCols.compatibilidad && (
                          <td className="px-2 py-1.5 max-w-[180px]">
                            {prod.compatibilidad && prod.compatibilidad.length > 0 ? (
                              <div className="flex flex-wrap gap-1">
                                {prod.compatibilidad.map((m, idx) => (
                                  <span key={idx} className="bg-blue-50 border border-blue-100 text-blue-700 text-[10px] font-bold px-1.5 py-0 rounded">
                                    {m}
                                  </span>
                                ))}
                              </div>
                            ) : (
                              <span className="text-gray-400">—</span>
                            )}
                          </td>
                        )}
                        {visibleCols.politicas && (
                          <td className="px-2 py-1.5 whitespace-nowrap">
                            <div className="flex items-center gap-1">
                              {canSellNegative(prod, politicas) ? (
                                <span className="bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-bold px-1.5 py-0.5 rounded" title="Venta en negativo autorizada">
                                  ⚡ Neg. OK
                                </span>
                              ) : (
                                <span className="bg-gray-50 border border-gray-200 text-gray-600 text-[10px] font-medium px-1.5 py-0.5 rounded" title="Requiere stock disponible">
                                  🔒 Stock
                                </span>
                              )}
                              {discRule && !discRule.allowed ? (
                                <span className="bg-rose-50 border border-rose-200 text-rose-700 text-[10px] font-bold px-1.5 py-0.5 rounded" title={discRule.label}>
                                  Sin Desc.
                                </span>
                              ) : discRule?.mode === 'libre' ? (
                                <span className="bg-purple-50 border border-purple-200 text-purple-700 text-[10px] font-bold px-1.5 py-0.5 rounded" title={discRule.label}>
                                  Libre
                                </span>
                              ) : discRule?.mode === 'cordobas' ? (
                                <span className="bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-bold px-1.5 py-0.5 rounded" title={discRule.isInherited ? 'Hereda política global' : 'Regla personalizada'}>
                                  Máx C$ {Number(discRule.maxCordobas).toFixed(2)}
                                </span>
                              ) : discRule ? (
                                <span className="bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-bold px-1.5 py-0.5 rounded" title={discRule.isInherited ? 'Hereda política global' : 'Regla personalizada'}>
                                  Máx {discRule.maxPct}%
                                </span>
                              ) : null}
                            </div>
                          </td>
                        )}
                        {visibleCols.mano_obra && (
                          <td className="px-2 py-1.5 whitespace-nowrap">
                            {prod.aplica_mano_obra ? (
                              <span
                                className="bg-blue-50 border border-blue-200 text-blue-800 text-[10px] font-bold px-1.5 py-0.5 rounded inline-flex items-center gap-1"
                                title={prod.nombre_mano_obra || 'Instalación en taller disponible'}
                              >
                                <Wrench size={10} className="text-blue-600" />
                                + C$ {Number(prod.precio_mano_obra || 0).toFixed(2)}
                              </span>
                            ) : (
                              <span className="text-gray-400">—</span>
                            )}
                          </td>
                        )}
                        {visibleCols.granel && (
                          <td className="px-2 py-1.5 whitespace-nowrap">
                            {prod.venta_granel ? (
                              <span className="bg-indigo-50 border border-indigo-200 text-indigo-800 text-[10px] font-bold px-1.5 py-0.5 rounded">
                                🧪 {prod.unidad_granel || 'Litro'}
                              </span>
                            ) : (
                              <span className="text-gray-400">—</span>
                            )}
                          </td>
                        )}
                        <td
                          className="px-2 py-1.5 text-center sticky right-0 bg-white group-hover:bg-blue-50/40 shadow-[-4px_0_8px_-4px_rgba(0,0,0,0.08)] whitespace-nowrap"
                          onDoubleClick={(e) => e.stopPropagation()}
                        >
                          <div className="flex items-center justify-center gap-0.5">
                            {canEditProd && (
                              <button 
                                onClick={() => handleOpenModal(prod)}
                                className="text-blue-600 hover:text-blue-800 hover:bg-blue-100 p-1 rounded transition-colors cursor-pointer"
                                title="Editar Producto"
                              >
                                <Edit2 size={15} />
                              </button>
                            )}
                            {canDelProd && (
                              prod.estado === 'Inactivo' ? (
                                <button
                                  onClick={() => handleReactivarProduct(prod)}
                                  className="text-emerald-600 hover:text-emerald-800 hover:bg-emerald-50 p-1 rounded transition-colors cursor-pointer"
                                  title="Reactivar Producto"
                                >
                                  <RotateCcw size={15} />
                                </button>
                              ) : (
                                <button
                                  onClick={() => handleDeleteProduct(prod)}
                                  className="text-red-500 hover:text-red-700 hover:bg-red-50 p-1 rounded transition-colors cursor-pointer"
                                  title="Desactivar / Eliminar Producto (Admin/SuperAdmin)"
                                >
                                  <Trash2 size={15} />
                                </button>
                              )
                            )}
                          </div>
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* BARRA DE ESTADO INFERIOR DEL CATÁLOGO */}
          <div className="shrink-0 bg-slate-900 text-slate-100 px-3 py-2 border-t border-slate-700 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[11px] sm:text-xs">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <Package size={13} className="text-sky-400" />
                <span className="text-slate-400">Catálogo:</span>
                <strong className="font-black text-white">{products.length}</strong>
                {search.trim() && (
                  <span className="text-sky-300 font-semibold">(mostrando {filtered.length})</span>
                )}
              </span>

              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <Store size={13} className="text-emerald-400" />
                <span className="text-slate-400">Físico:</span>
                <strong className="font-black text-emerald-300">{stockMetrics.totalFisicoEstimado} unid.</strong>
              </span>

              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <Layers size={13} className="text-purple-300" />
                <span className="text-slate-400">Custodia:</span>
                <strong className="font-black text-purple-200">{totalUnidadesCustodia} unid.</strong>
                <span className="text-slate-400 hidden sm:inline">({totalOrdenesCustodia} pedidos)</span>
              </span>

              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <AlertTriangle size={13} className="text-amber-400" />
                <span className="text-slate-400">Alertas:</span>
                <strong className="font-black text-amber-300">
                  {stockMetrics.articulosConBajoStock + stockMetrics.articulosConDeficit} arts.
                </strong>
                {stockMetrics.articulosConDeficit > 0 && (
                  <span className="text-rose-300 font-bold">({stockMetrics.articulosConDeficit} en déficit)</span>
                )}
              </span>
            </div>

            <span className="hidden xl:inline text-[10px] text-slate-400 font-mono">
              Sucursal: {sucursal}
            </span>
          </div>
        </div>
      )}

      {activeTab === 'ajustes' && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <button onClick={() => {
              setAjusteForm({ id_producto: null, nuevo_stock: '', motivo: '' });
              setIsAjusteModalOpen(true);
            }} className="bg-orange-500 hover:bg-orange-600 text-white px-5 py-2.5 rounded-xl font-bold flex items-center gap-2 shadow-lg shadow-orange-200">
              <History size={20} /> Nuevo Ajuste de Inventario
            </button>
          </div>
          
          <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
            {ajustes.length === 0 ? (
              <div className="p-10 text-center text-gray-500">No hay ajustes registrados en esta sucursal.</div>
            ) : (
              <div className="overflow-x-auto custom-scrollbar">
                <table className="w-full text-left text-xs sm:text-sm border-collapse">
                  <thead className="bg-gray-50 text-gray-600 font-semibold border-b border-gray-200 sticky top-0 z-10">
                    <tr>
                      <th className="p-4">Fecha</th>
                      <th className="p-4">Producto</th>
                      <th className="p-4 text-center">Variación</th>
                      <th className="p-4 text-center">Stock Final</th>
                      <th className="p-4">Motivo</th>
                      <th className="p-4">Usuario</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {ajustes.map(aj => (
                      <tr key={aj.id} className="hover:bg-gray-50">
                        <td className="p-4 text-gray-600">{aj.fecha ? formatDateTimeNI(aj.fecha) : '-'}</td>
                        <td className="p-4 font-bold text-gray-800">
                          {aj.nombre_producto} <span className="text-xs text-gray-400 font-mono ml-2">({aj.id_producto})</span>
                        </td>
                        <td className="p-4 text-center">
                          <span className={`px-2 py-1 rounded-full text-xs font-bold ${aj.diferencia > 0 ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
                            {aj.diferencia > 0 ? '+' : ''}{aj.diferencia}
                          </span>
                        </td>
                        <td className="p-4 text-center font-black text-gray-700">{aj.stock_nuevo}</td>
                        <td className="p-4 text-gray-600">{aj.motivo}</td>
                        <td className="p-4 text-xs font-medium text-gray-500">{aj.usuario}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'politicas' && (isExecutiveUser(user) || isAdminOrSuper) && (
        <div className="space-y-2.5 animate-in fade-in duration-300">
          {/* PANEL COMPACTO DE POLÍTICAS GLOBALES (3 FILAS HORIZONTALES) */}
          <div className="bg-white rounded-xl border border-gray-200 shadow-xs overflow-hidden">
            {/* Cabecera compacta */}
            <div className="px-3.5 py-2 bg-amber-50/70 border-b border-amber-200/80 flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 min-w-0">
                <span className="p-1.5 rounded-lg bg-amber-600 text-white shadow-xs shrink-0">
                  <ShieldCheck size={15} />
                </span>
                <h2 className="text-xs sm:text-sm font-black text-amber-950 truncate">
                  Políticas Globales de Inventario y Descuentos
                </h2>
              </div>

              <button
                type="button"
                onClick={() => handleSavePoliticasGlobal(politicas)}
                disabled={savingPoliticas}
                className="bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white px-3 py-1.5 rounded-lg font-bold text-xs flex items-center gap-1.5 shadow-xs transition-all active:scale-95 cursor-pointer shrink-0"
              >
                <Check size={14} />
                {savingPoliticas ? 'Guardando...' : 'Guardar Políticas'}
              </button>
            </div>

            <div className="divide-y divide-gray-100">
              {/* FILA 1: VENTA EN NEGATIVO */}
              <div className={`px-3.5 py-2.5 flex items-center justify-between gap-3 ${politicas.permitir_venta_negativa_global ? 'bg-amber-50/35' : ''}`}>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="font-bold text-gray-900 text-xs">Venta en Negativo</h3>
                    <span className={`text-[10px] font-black px-2 py-0.5 rounded-full ${
                      politicas.permitir_venta_negativa_global ? 'bg-amber-100 text-amber-800' : 'bg-gray-100 text-gray-600'
                    }`}>
                      {politicas.permitir_venta_negativa_global ? '⚡ AUTORIZADO' : '🔒 BLOQUEADO'}
                    </span>
                  </div>
                  <p className="text-[11px] text-gray-500 leading-snug mt-0.5">
                    Permite vender en POS con stock ≤ 0; al ingresar la factura de compra física se compensa automáticamente (ej: -2 + 10 = +8).
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    const nextVal = !politicas.permitir_venta_negativa_global;
                    const next = { ...politicas, permitir_venta_negativa_global: nextVal };
                    setPoliticas(next);
                    handleSavePoliticasGlobal(next);
                  }}
                  aria-label="Alternar venta en negativo"
                  className={`w-10 h-5 flex items-center rounded-full p-0.5 cursor-pointer transition-colors duration-200 shrink-0 ${
                    politicas.permitir_venta_negativa_global ? 'bg-amber-600' : 'bg-gray-300'
                  }`}
                >
                  <div className={`bg-white w-4 h-4 rounded-full shadow-xs transform transition-transform duration-200 ${
                    politicas.permitir_venta_negativa_global ? 'translate-x-5' : 'translate-x-0'
                  }`} />
                </button>
              </div>

              {/* FILA 2: ALERTA VISUAL */}
              <div className={`px-3.5 py-2.5 flex items-center justify-between gap-3 ${politicas.alerta_stock_negativo ? 'bg-blue-50/30' : ''}`}>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="font-bold text-gray-900 text-xs">Alerta Visual de Existencia Faltante</h3>
                    <span className={`text-[10px] font-black px-2 py-0.5 rounded-full ${
                      politicas.alerta_stock_negativo ? 'bg-blue-100 text-blue-800' : 'bg-gray-100 text-gray-600'
                    }`}>
                      {politicas.alerta_stock_negativo ? '🔔 ACTIVA' : 'SILENCIADA'}
                    </span>
                  </div>
                  <p className="text-[11px] text-gray-500 leading-snug mt-0.5">
                    Muestra advertencia en POS cuando un artículo se vende en negativo para recordar cargar la compra pendiente.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    const nextVal = !politicas.alerta_stock_negativo;
                    const next = { ...politicas, alerta_stock_negativo: nextVal };
                    setPoliticas(next);
                    handleSavePoliticasGlobal(next);
                  }}
                  aria-label="Alternar alerta visual de existencia faltante"
                  className={`w-10 h-5 flex items-center rounded-full p-0.5 cursor-pointer transition-colors duration-200 shrink-0 ${
                    politicas.alerta_stock_negativo ? 'bg-blue-600' : 'bg-gray-300'
                  }`}
                >
                  <div className={`bg-white w-4 h-4 rounded-full shadow-xs transform transition-transform duration-200 ${
                    politicas.alerta_stock_negativo ? 'translate-x-5' : 'translate-x-0'
                  }`} />
                </button>
              </div>

              {/* FILA 3: DESCUENTOS GLOBALES */}
              {(() => {
                const globalDiscRule = getGlobalDiscountRule(politicas);
                return (
                  <div className="px-3.5 py-2.5 space-y-2">
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="font-bold text-gray-900 text-xs">Política Global de Descuentos</h3>
                          <span className={`text-[10px] font-black px-2 py-0.5 rounded-full ${
                            globalDiscRule.enabled ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-700'
                          }`}>
                            {globalDiscRule.label}
                          </span>
                        </div>
                        <p className="text-[11px] text-gray-500 leading-snug mt-0.5">
                          Define descuentos libres, tope en porcentaje (%) o en córdobas (C$/ud) para artículos que hereden la regla global.
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          const nextVal = !globalDiscRule.enabled;
                          const next = { ...politicas, permitir_descuento_global: nextVal };
                          setPoliticas(next);
                          handleSavePoliticasGlobal(next);
                        }}
                        aria-label="Alternar política global de descuentos"
                        className={`w-10 h-5 flex items-center rounded-full p-0.5 cursor-pointer transition-colors duration-200 shrink-0 ${
                          globalDiscRule.enabled ? 'bg-emerald-600' : 'bg-gray-300'
                        }`}
                      >
                        <div className={`bg-white w-4 h-4 rounded-full shadow-xs transform transition-transform duration-200 ${
                          globalDiscRule.enabled ? 'translate-x-5' : 'translate-x-0'
                        }`} />
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 bg-gray-50/80 px-2.5 py-1.5 rounded-lg border border-gray-100 text-xs">
                      <div className="flex items-center gap-1.5">
                        <label className="text-[10px] font-bold text-gray-600 uppercase whitespace-nowrap">Modalidad:</label>
                        <select
                          disabled={!globalDiscRule.enabled}
                          value={globalDiscRule.rawType}
                          onChange={(e) => {
                            const next = { ...politicas, tipo_descuento_global: e.target.value };
                            setPoliticas(next);
                            handleSavePoliticasGlobal(next);
                          }}
                          className="py-1 px-2 text-xs font-bold border border-gray-200 rounded-lg bg-white outline-none focus:border-emerald-500 disabled:bg-gray-100 disabled:text-gray-400 cursor-pointer"
                        >
                          <option value="libre">✨ Descuento Libre</option>
                          <option value="porcentaje">% Porcentaje Máximo</option>
                          <option value="cordobas">💵 Córdobas Máx. (C$/ud)</option>
                        </select>
                      </div>

                      {globalDiscRule.enabled && globalDiscRule.rawType === 'porcentaje' && (
                        <div className="flex items-center gap-1.5">
                          <label className="text-[10px] font-bold text-gray-600 uppercase">Tope:</label>
                          <input
                            type="text"
                            inputMode="decimal"
                            lang="en-US"
                            autoComplete="off"
                            value={politicas.descuento_maximo_global ?? 15}
                            onChange={(e) => {
                              const raw = e.target.value;
                              const val = raw === '' ? '' : Math.min(100, Math.max(0, Number(raw)));
                              setPoliticas({ ...politicas, descuento_maximo_global: val });
                            }}
                            onBlur={() => {
                              const clean = politicas.descuento_maximo_global === '' ? 15 : Math.min(100, Math.max(0, Number(politicas.descuento_maximo_global)));
                              const next = { ...politicas, descuento_maximo_global: clean };
                              setPoliticas(next);
                              handleSavePoliticasGlobal(next);
                            }}
                            className="w-16 py-1 px-1.5 text-center text-xs font-bold border border-gray-200 rounded-lg bg-white outline-none focus:border-emerald-500"
                          />
                          <span className="text-xs font-bold text-gray-500">%</span>
                        </div>
                      )}

                      {globalDiscRule.enabled && globalDiscRule.rawType === 'cordobas' && (
                        <div className="flex items-center gap-1.5">
                          <label className="text-[10px] font-bold text-gray-600 uppercase">Tope:</label>
                          <span className="text-xs font-bold text-gray-500">C$</span>
                          <input
                            type="text"
                            inputMode="decimal"
                            lang="en-US"
                            autoComplete="off"
                            value={politicas.descuento_maximo_cordobas_global ?? 50}
                            onChange={(e) => {
                              const raw = e.target.value;
                              const val = raw === '' ? '' : Math.max(0, Number(raw));
                              setPoliticas({ ...politicas, descuento_maximo_cordobas_global: val });
                            }}
                            onBlur={() => {
                              const clean = politicas.descuento_maximo_cordobas_global === '' ? 50 : Math.max(0, Number(politicas.descuento_maximo_cordobas_global));
                              const next = { ...politicas, descuento_maximo_cordobas_global: clean };
                              setPoliticas(next);
                              handleSavePoliticasGlobal(next);
                            }}
                            className="w-20 py-1 px-1.5 text-center text-xs font-bold border border-gray-200 rounded-lg bg-white outline-none focus:border-emerald-500"
                          />
                          <span className="text-[11px] font-bold text-gray-500">/ ud</span>
                        </div>
                      )}

                      <label className="flex items-center gap-1.5 cursor-pointer select-none ml-auto">
                        <input
                          type="checkbox"
                          checked={politicas.permitir_descuento_clientes_regulares !== false}
                          onChange={(e) => {
                            const next = { ...politicas, permitir_descuento_clientes_regulares: e.target.checked };
                            setPoliticas(next);
                            handleSavePoliticasGlobal(next);
                          }}
                          className="rounded border-gray-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                        />
                        <span className="text-[11px] text-gray-700 font-medium">
                          Permitir a clientes regulares registrados
                        </span>
                      </label>
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>

          {/* ACCIONES MASIVAS COMPACTAS */}
          <div className="bg-gray-50 px-3 py-2 rounded-xl border border-gray-200/80 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-black uppercase text-gray-600 tracking-wider flex items-center gap-1 shrink-0">
              <Sparkles size={13} className="text-amber-600" />
              Acciones masivas ({products.length}):
            </span>

            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => handleBulkUpdatePolitica('heredar_todos')}
                disabled={savingPoliticas}
                className="px-2.5 py-1 bg-white hover:bg-gray-100 border border-gray-300 rounded-lg text-[11px] font-bold text-gray-700 transition-colors cursor-pointer"
                title='Restablecer todos a "Heredar regla global" de venta en negativo'
              >
                🌐 Neg.: Heredar
              </button>
              <button
                type="button"
                onClick={() => handleBulkUpdatePolitica('permitir_todos')}
                disabled={savingPoliticas}
                className="px-2.5 py-1 bg-amber-50 hover:bg-amber-100 border border-amber-300 rounded-lg text-[11px] font-bold text-amber-800 transition-colors cursor-pointer"
                title="Permitir venta en negativo a todos los productos"
              >
                ⚡ Neg.: Permitir
              </button>
              <button
                type="button"
                onClick={() => handleBulkUpdatePolitica('bloquear_todos')}
                disabled={savingPoliticas}
                className="px-2.5 py-1 bg-rose-50 hover:bg-rose-100 border border-rose-300 rounded-lg text-[11px] font-bold text-rose-800 transition-colors cursor-pointer"
                title="Bloquear venta en negativo a todos los productos"
              >
                🔒 Neg.: Bloquear
              </button>
              <button
                type="button"
                onClick={() => handleBulkUpdatePolitica('heredar_descuentos_todos')}
                disabled={savingPoliticas}
                className="px-2.5 py-1 bg-white hover:bg-gray-100 border border-gray-300 rounded-lg text-[11px] font-bold text-gray-700 transition-colors cursor-pointer"
                title="Descuento: todos heredar global"
              >
                🌐 Desc.: Heredar
              </button>
              <button
                type="button"
                onClick={() => handleBulkUpdatePolitica('descuento_libre_todos')}
                disabled={savingPoliticas}
                className="px-2.5 py-1 bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 rounded-lg text-[11px] font-bold text-emerald-800 transition-colors cursor-pointer"
                title="Descuento libre a todos"
              >
                ✨ Desc.: Libre
              </button>
              <button
                type="button"
                onClick={() => handleBulkUpdatePolitica('bloquear_descuentos')}
                disabled={savingPoliticas}
                className="px-2.5 py-1 bg-gray-200 hover:bg-gray-300 border border-gray-300 rounded-lg text-[11px] font-bold text-gray-800 transition-colors cursor-pointer"
                title="Bloquear descuentos a todos"
              >
                🚫 Desc.: Bloquear
              </button>
            </div>
          </div>

          {/* MATRIZ DE POLÍTICAS POR PRODUCTO */}
          <div className="bg-white rounded-2xl shadow-sm border border-gray-200 overflow-hidden">
            {/* BARRA DE FILTRO Y BÚSQUEDA */}
            <div className="p-4 border-b border-gray-100 bg-gray-50/50 flex flex-col sm:flex-row justify-between gap-3">
              <div className="relative flex-1 max-w-md">
                <input
                  type="text"
                  placeholder="Filtrar por código, nombre o categoría..."
                  value={politicasSearch}
                  onChange={(e) => setPoliticasSearch(e.target.value)}
                  className="w-full pl-9 pr-8 py-2 border border-gray-200 rounded-xl outline-none focus:border-amber-500 text-xs sm:text-sm bg-white"
                />
                <Search size={16} className="absolute left-3 top-2.5 text-gray-400" />
                {politicasSearch && (
                  <button
                    onClick={() => setPoliticasSearch('')}
                    className="absolute right-3 top-2 text-gray-400 hover:text-gray-600 font-bold text-xs"
                  >
                    &times;
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <label className="text-xs font-bold text-gray-600 uppercase">Filtro Negativo:</label>
                <select
                  value={politicasFilterNegativo}
                  onChange={(e) => setPoliticasFilterNegativo(e.target.value)}
                  className="border border-gray-200 bg-white p-2 rounded-xl text-xs font-medium outline-none focus:border-amber-500"
                >
                  <option value="todos">Todos los productos</option>
                  <option value="heredar">🌐 Heredan Regla Global</option>
                  <option value="si">✅ Permitidos Siempre</option>
                  <option value="no">🚫 Bloqueados Siempre</option>
                </select>
              </div>
            </div>

            {/* TABLA DE PRODUCTOS */}
            <div className="overflow-x-auto custom-scrollbar">
              <table className="w-full text-left text-xs sm:text-sm border-collapse">
                <thead className="bg-gray-50 text-gray-600 font-bold border-b border-gray-200 uppercase text-[11px] tracking-wider sticky top-0 z-10">
                  <tr>
                    <th className="p-3.5">Producto</th>
                    <th className="p-3.5 text-center">Stock Actual (Sucursales)</th>
                    <th className="p-3.5">Política Venta en Negativo</th>
                    <th className="p-3.5">Regla de Descuento</th>
                    <th className="p-3.5 text-center">Tope Máximo</th>
                    <th className="p-3.5 text-center">Efecto en Caja</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {(() => {
                    const terms = politicasSearch.toLowerCase().split(' ').filter(t => t.trim() !== '');
                    const listFiltered = products.filter(p => {
                      const text = `${p.name} ${p.codigo_visible || ''} ${p.id} ${p.cat || ''}`.toLowerCase();
                      const matchText = terms.every(t => text.includes(t));
                      if (!matchText) return false;
                      if (politicasFilterNegativo !== 'todos') {
                        const val = p.permitir_negativo || 'heredar';
                        if (val !== politicasFilterNegativo) return false;
                      }
                      return true;
                    });

                    if (listFiltered.length === 0) {
                      return (
                        <tr>
                          <td colSpan="6" className="p-8 text-center text-gray-400">
                            No se encontraron productos con los filtros seleccionados.
                          </td>
                        </tr>
                      );
                    }

                    const globalDiscRule = getGlobalDiscountRule(politicas);
                    return listFiltered.map(p => {
                      const totalStock = sucursalesList.reduce((acc, s) => acc + (allInventory[s.id]?.[p.id]?.stock_actual || 0), 0);
                      const negEffective = canSellNegative(p, politicas);
                      const currentNegRule = p.permitir_negativo || 'heredar';
                      const storedDisc = getProductStoredDiscountRule(p);
                      const effectiveDiscRule = resolveProductDiscountRule(p, politicas);

                      return (
                        <tr key={p.id} className="hover:bg-amber-50/30 transition-colors">
                          {/* PRODUCTO */}
                          <td className="p-3.5">
                            <div className="flex items-center gap-2.5">
                              {p.image ? (
                                <img src={p.image} alt={p.name} className="w-9 h-9 rounded-lg object-cover border border-gray-200" />
                              ) : (
                                <div className="w-9 h-9 rounded-lg bg-gray-100 border border-gray-200 flex items-center justify-center text-gray-400">
                                  <Package size={16} />
                                </div>
                              )}
                              <div>
                                <span className="font-mono text-[10px] text-blue-700 font-bold block">{p.codigo_visible || p.id}</span>
                                <span className="font-bold text-gray-900 block max-w-xs break-words" title={p.name}>{p.name}</span>
                                <span className="text-[10px] text-gray-400">{p.cat || 'General'}</span>
                              </div>
                            </div>
                          </td>

                          {/* STOCK POR SUCURSALES */}
                          <td className="p-3.5 text-center">
                            <div className="inline-flex items-center gap-1.5 bg-gray-50 border border-gray-200 px-2.5 py-1 rounded-xl text-xs flex-wrap justify-center">
                              {sucursalesList.map((s, sIdx) => {
                                const stockVal = allInventory[s.id]?.[p.id]?.stock_actual || 0;
                                const shortCode = s.codigo_visible || s.short || s.id;
                                return (
                                  <React.Fragment key={s.id}>
                                    <span title={`${s.nombre || s.name} (${s.id})`} className={stockVal <= 0 ? 'text-rose-600 font-bold' : 'text-gray-700'}>
                                      {shortCode}: {stockVal}
                                    </span>
                                    {sIdx < sucursalesList.length - 1 && <span className="text-gray-300">|</span>}
                                  </React.Fragment>
                                );
                              })}
                              <span className="text-gray-300">|</span>
                              <span className={`font-black ${totalStock <= 0 ? 'text-rose-600' : 'text-green-700'}`}>
                                Tot: {totalStock}
                              </span>
                            </div>
                          </td>

                          {/* POLÍTICA VENTA EN NEGATIVO */}
                          <td className="p-3.5">
                            <select
                              value={currentNegRule}
                              onChange={(e) => handleUpdateProductPolitica(p.id, 'permitir_negativo', e.target.value)}
                              className={`p-2 rounded-xl text-xs font-bold border outline-none cursor-pointer transition-colors ${
                                currentNegRule === 'si'
                                  ? 'bg-amber-50 border-amber-300 text-amber-900'
                                  : currentNegRule === 'no'
                                    ? 'bg-rose-50 border-rose-300 text-rose-900'
                                    : 'bg-white border-gray-200 text-gray-700'
                              }`}
                            >
                              <option value="heredar">🌐 Heredar Global ({politicas.permitir_venta_negativa_global ? 'Permitido' : 'Bloqueado'})</option>
                              <option value="si">✅ Permitir Siempre en Negativo</option>
                              <option value="no">🚫 Bloquear Siempre si Stock ≤ 0</option>
                            </select>
                          </td>

                          {/* REGLA DE DESCUENTO */}
                          <td className="p-3.5">
                            <select
                              value={storedDisc.regla}
                              onChange={(e) => {
                                const val = e.target.value;
                                handleUpdateProductPoliticaFields(p.id, {
                                  regla_descuento: val,
                                  permite_descuento: val !== 'bloqueado'
                                });
                              }}
                              className={`p-2 rounded-xl text-xs font-bold border outline-none cursor-pointer ${
                                storedDisc.regla === 'libre'
                                  ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                                  : storedDisc.regla === 'porcentaje'
                                    ? 'bg-blue-50 border-blue-300 text-blue-900'
                                    : storedDisc.regla === 'cordobas'
                                      ? 'bg-indigo-50 border-indigo-300 text-indigo-900'
                                      : storedDisc.regla === 'bloqueado'
                                        ? 'bg-red-50 border-red-300 text-red-900'
                                        : 'bg-white border-gray-200 text-gray-700'
                              }`}
                            >
                              <option value="heredar">🌐 Heredar Global ({globalDiscRule.shortLabel})</option>
                              <option value="libre">✨ Descuento Libre</option>
                              <option value="porcentaje">% Máximo en Porcentaje</option>
                              <option value="cordobas">💵 Máximo en Córdobas (C$/ud)</option>
                              <option value="bloqueado">🚫 Bloqueado</option>
                            </select>
                          </td>

                          {/* TOPE MÁXIMO */}
                          <td className="p-3.5 text-center">
                            {storedDisc.regla === 'heredar' ? (
                              <span className="inline-block px-2 py-1 rounded-lg text-[11px] font-bold bg-gray-100 text-gray-600">
                                Global: {globalDiscRule.shortLabel}
                              </span>
                            ) : storedDisc.regla === 'libre' ? (
                              <span className="inline-block px-2 py-1 rounded-lg text-[11px] font-black bg-emerald-100 text-emerald-800">
                                ✨ Libre (C$ o %)
                              </span>
                            ) : storedDisc.regla === 'bloqueado' ? (
                              <span className="inline-block px-2 py-1 rounded-lg text-[11px] font-bold bg-rose-100 text-rose-700">
                                🚫 Sin desc.
                              </span>
                            ) : storedDisc.regla === 'porcentaje' ? (
                              <div className="inline-flex items-center gap-1">
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  lang="en-US"
                                  autoComplete="off"
                                  value={p.descuento_maximo ?? storedDisc.maxPct}
                                  onChange={(e) => {
                                    const val = Math.min(100, Math.max(0, Number(e.target.value) || 0));
                                    handleUpdateProductPolitica(p.id, 'descuento_maximo', val);
                                  }}
                                  className="w-16 p-1.5 text-center text-xs font-bold border border-blue-200 rounded-lg outline-none focus:border-blue-500"
                                />
                                <span className="text-xs font-bold text-gray-500">%</span>
                              </div>
                            ) : (
                              <div className="inline-flex items-center gap-1">
                                <span className="text-xs font-bold text-gray-500">C$</span>
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  lang="en-US"
                                  autoComplete="off"
                                  value={p.descuento_maximo_cordobas ?? storedDisc.maxCordobas}
                                  onChange={(e) => {
                                    const val = Math.max(0, Number(e.target.value) || 0);
                                    handleUpdateProductPolitica(p.id, 'descuento_maximo_cordobas', val);
                                  }}
                                  className="w-20 p-1.5 text-center text-xs font-bold border border-indigo-200 rounded-lg outline-none focus:border-indigo-500"
                                />
                              </div>
                            )}
                          </td>

                          {/* EFECTO EN CAJA */}
                          <td className="p-3.5 text-center">
                            <div className="flex flex-col items-center gap-1">
                              {negEffective ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black bg-amber-100 text-amber-800 border border-amber-200">
                                  ⚡ Negativo OK
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-medium bg-gray-100 text-gray-700 border border-gray-200">
                                  🔒 Req. Stock
                                </span>
                              )}
                              <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                !effectiveDiscRule.allowed
                                  ? 'bg-rose-50 text-rose-700 border-rose-200'
                                  : effectiveDiscRule.mode === 'libre'
                                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                    : effectiveDiscRule.mode === 'cordobas'
                                      ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                                      : 'bg-blue-50 text-blue-800 border-blue-200'
                              }`}>
                                {effectiveDiscRule.shortLabel}
                              </span>
                            </div>
                          </td>
                        </tr>
                      );
                    });
                  })()}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'tablas_catalogos' && (
        <ProductCatalogsManager />
      )}

      {/* Modal Formulario Producto (Responsivo y Amplio en 2 Columnas) */}
      {isModalOpen && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-2 sm:p-3 backdrop-blur-sm animate-in fade-in overflow-hidden">
          <div className="bg-white rounded-2xl w-full max-w-[95vw] xl:max-w-6xl shadow-2xl overflow-hidden flex flex-col max-h-[94vh]">
            {/* Header compacto */}
            <div className="px-4 py-2.5 bg-slate-900 text-white flex justify-between items-center gap-3 shrink-0">
              <div className="flex items-center gap-2 min-w-0 flex-wrap">
                <Package size={17} className="text-sky-400 shrink-0" />
                <h2 className="text-sm sm:text-base font-black whitespace-nowrap">
                  {editingId ? 'Editar Producto' : 'Nuevo Producto'}
                </h2>
                {editingId && (
                  <span className="text-xs text-sky-300 font-mono truncate max-w-[320px]">
                    {formData.codigo_visible ? `[${formData.codigo_visible}] ` : ''}{formData.name || 'Sin nombre'}
                  </span>
                )}
                <span className="hidden sm:inline-flex items-center gap-1 bg-blue-600/80 text-white text-[10px] font-bold px-2 py-0.5 rounded-full whitespace-nowrap">
                  <Globe size={11} /> Multisucursal ({sucursalesList.length} sedes)
                </span>
              </div>
              <button 
                type="button" 
                onClick={() => setIsModalOpen(false)} 
                className="p-1 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
                aria-label="Cerrar"
              >
                <X size={18} />
              </button>
            </div>
            
            <form onSubmit={handleSave} noValidate className="flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="p-3 sm:p-4 overflow-y-auto flex-1 bg-gray-50/50">
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">

                  {/* ================= COLUMNA IZQUIERDA (7 cols): DATOS, BODEGA Y POLÍTICAS ================= */}
                  <div className="lg:col-span-7 space-y-3 min-w-0">

                    {/* 1. Identificación, Precios y Compatibilidad */}
                    <div className="bg-white rounded-xl border border-gray-200 p-3 space-y-2.5 shadow-2xs">
                      <div className="flex items-center justify-between border-b border-gray-100 pb-1.5">
                        <h3 className="font-bold text-blue-900 text-[11px] uppercase tracking-wider flex items-center gap-1.5">
                          <Hash size={13} className="text-blue-600" />
                          Identificación Comercial y Precios
                        </h3>
                        <span className="text-[10px] font-semibold bg-emerald-50 text-emerald-700 px-2 py-0.5 rounded-full flex items-center gap-1 border border-emerald-200">
                          <ShieldCheck size={11} /> Protegido
                        </span>
                      </div>

                      {/* Fila 1: Código + Nombre */}
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                        <div className="sm:col-span-4 min-w-0">
                          <div className="flex items-center justify-between mb-0.5">
                            <label className="text-[10px] font-bold text-blue-950 uppercase">Código / SKU *</label>
                            <button
                              type="button"
                              onClick={handleRegenerateProductCode}
                              className="text-[10px] font-bold text-blue-700 hover:text-blue-900 flex items-center gap-0.5 bg-blue-50 hover:bg-blue-100 px-1.5 py-0.5 rounded cursor-pointer"
                              title="Sugerir consecutivo automático"
                            >
                              <Sparkles size={10} /> Sugerir
                            </button>
                          </div>
                          <input
                            type="text"
                            required
                            value={formData.codigo_visible}
                            onChange={e => setFormData({ ...formData, codigo_visible: e.target.value })}
                            placeholder="Ej: P-0001"
                            className="w-full border border-blue-300 py-1.5 px-2.5 rounded-lg outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-500 font-mono font-bold text-xs text-blue-900 bg-blue-50/40"
                          />
                        </div>

                        <div className="sm:col-span-8 min-w-0">
                          <label className="block text-[10px] font-bold text-gray-700 mb-0.5 uppercase">Nombre del Producto *</label>
                          <input
                            required
                            type="text"
                            value={formData.name}
                            onChange={e => setFormData({...formData, name: e.target.value})}
                            className="w-full border border-gray-200 py-1.5 px-2.5 rounded-lg outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 text-xs sm:text-sm font-semibold"
                            placeholder="Ej: Llanta Delantera 2.75-18"
                          />
                        </div>
                      </div>

                      {/* Fila 2: Categoría, Unidad, Costo, Precio */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2.5">
                        <div className="min-w-0">
                          <div className="flex justify-between items-center mb-0.5">
                            <label className="text-[10px] font-bold text-gray-700 uppercase">Categoría</label>
                            <button
                              type="button"
                              onClick={() => setQuickAddModal({ isOpen: true, type: 'categoria', value: '', desc: '' })}
                              className="text-[10px] font-bold text-blue-600 hover:text-blue-800 flex items-center gap-0.5 bg-blue-50 hover:bg-blue-100 px-1.5 py-0.5 rounded cursor-pointer"
                              title="Nueva categoría"
                            >
                              <Plus size={10} /> Nueva
                            </button>
                          </div>
                          <Select
                            options={categorias.map(c => ({ value: c, label: c }))}
                            value={formData.cat ? { value: formData.cat, label: formData.cat } : null}
                            onChange={(selected) => setFormData({ ...formData, cat: selected ? selected.value : '' })}
                            placeholder="Buscar..."
                            isClearable
                            className="react-select-container text-xs"
                            classNamePrefix="react-select"
                          />
                        </div>

                        <div className="min-w-0">
                          <div className="flex justify-between items-center mb-0.5">
                            <label className="text-[10px] font-bold text-gray-700 uppercase">Unidad</label>
                            <button
                              type="button"
                              onClick={() => setQuickAddModal({ isOpen: true, type: 'unidad_medida', value: '', desc: '' })}
                              className="text-[10px] font-bold text-teal-700 hover:text-teal-900 flex items-center gap-0.5 bg-teal-50 hover:bg-teal-100 px-1.5 py-0.5 rounded cursor-pointer"
                              title="Nueva unidad de medida"
                            >
                              <Plus size={10} /> Nueva
                            </button>
                          </div>
                          <Select
                            options={unidadesMedida.map(u => ({ value: u, label: u }))}
                            value={formData.unidad_medida ? { value: formData.unidad_medida, label: formData.unidad_medida } : null}
                            onChange={(selected) => {
                              const val = selected ? selected.value : '';
                              setFormData(prev => ({
                                ...prev,
                                unidad_medida: val,
                                unidad_granel: val || prev.unidad_granel
                              }));
                            }}
                            placeholder="Unidad..."
                            isClearable
                            className="react-select-container text-xs"
                            classNamePrefix="react-select"
                          />
                        </div>

                        <div className="min-w-0">
                          <label className="block text-[10px] font-bold text-gray-700 mb-0.5 uppercase">Costo (C$)</label>
                          <input
                            type="text"
                            inputMode="decimal"
                            lang="en-US"
                            autoComplete="off"
                            value={formData.cost}
                            onChange={e => setFormData({...formData, cost: e.target.value})}
                            className="w-full border border-gray-200 py-1.5 px-2.5 rounded-lg outline-none focus:border-blue-500 text-xs font-bold font-mono text-right h-[38px]"
                            placeholder="0.00"
                          />
                        </div>

                        <div className="min-w-0">
                          <label className="block text-[10px] font-bold text-emerald-800 mb-0.5 uppercase">Precio Venta *</label>
                          <input
                            required
                            type="text"
                            inputMode="decimal"
                            lang="en-US"
                            autoComplete="off"
                            value={formData.price}
                            onChange={e => setFormData({...formData, price: e.target.value})}
                            className="w-full border border-emerald-300 bg-emerald-50/40 py-1.5 px-2.5 rounded-lg outline-none focus:border-emerald-600 text-xs font-black font-mono text-emerald-800 text-right h-[38px]"
                            placeholder="0.00"
                          />
                        </div>
                      </div>

                      {/* Fila 3: Compatibilidad */}
                      <div>
                        <div className="flex justify-between items-center mb-0.5">
                          <label className="text-[10px] font-bold text-gray-700 uppercase">Compatibilidad (Modelos de Moto)</label>
                          <button
                            type="button"
                            onClick={() => setQuickAddModal({ isOpen: true, type: 'modelo', value: '', desc: '' })}
                            className="text-[10px] font-bold text-purple-600 hover:text-purple-800 flex items-center gap-0.5 bg-purple-50 hover:bg-purple-100 px-1.5 py-0.5 rounded cursor-pointer"
                            title="Crear nuevo modelo de moto"
                          >
                            <Plus size={10} /> Nuevo Modelo
                          </button>
                        </div>
                        <Select
                          isMulti
                          options={modelosMoto.map(m => ({ value: m, label: m }))}
                          value={(formData.compatibilidad || []).map(m => ({ value: m, label: m }))}
                          onChange={(selected) => setFormData({ ...formData, compatibilidad: selected.map(s => s.value) })}
                          placeholder="Seleccione los modelos compatibles..."
                          className="react-select-container text-xs"
                          classNamePrefix="react-select"
                        />
                      </div>
                    </div>

                    {/* 2. Inventario de Bodega */}
                    <div className="bg-gray-50/90 rounded-xl border border-gray-200 p-3 space-y-2">
                      <div className="flex items-center justify-between gap-2 flex-wrap border-b border-gray-200 pb-1.5">
                        <div className="flex items-center gap-2">
                          <h3 className="font-bold text-blue-900 text-[11px] uppercase tracking-wider flex items-center gap-1.5">
                            <Store size={13} className="text-blue-700" />
                            Inventario de Bodega
                          </h3>
                          <span className="text-blue-700 bg-blue-100 px-1.5 py-0.5 rounded text-[10px] font-mono font-bold">
                            {sucursalesList.find(s => s.id === sucursal)?.codigo_visible || sucursal}
                          </span>
                        </div>
                        <label htmlFor="check_multi_sucursal" className="inline-flex items-center gap-1.5 cursor-pointer select-none text-[11px] font-bold text-blue-900 bg-white border border-blue-200 px-2 py-0.5 rounded-lg">
                          <input
                            type="checkbox"
                            id="check_multi_sucursal"
                            checked={Boolean(formData.guardar_en_varias_sucursales)}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setFormData(prev => ({
                                ...prev,
                                guardar_en_varias_sucursales: checked,
                                sucursales_destino: checked ? sucursalesList.map(s => s.id) : [sucursal]
                              }));
                            }}
                            className="w-3.5 h-3.5 rounded accent-blue-600 cursor-pointer"
                          />
                          <span>Sincronizar en varias ({sucursalesList.length})</span>
                        </label>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <div>
                          <label className="block text-[10px] font-bold text-gray-700 mb-0.5 uppercase">Stock Actual</label>
                          <input
                            type="number"
                            step="any"
                            required
                            value={formData.stock_actual}
                            onChange={e => setFormData({...formData, stock_actual: e.target.value})}
                            disabled={!!editingId}
                            title={editingId ? "El stock solo se modifica desde Ajustes o mediante Compras/Ventas." : "Stock inicial del nuevo producto"}
                            className={`w-full border border-gray-200 py-1.5 px-2 rounded-lg outline-none text-center text-xs h-[38px] ${editingId ? 'bg-gray-100 text-gray-500 cursor-not-allowed' : 'bg-white focus:border-blue-500 font-bold'}`}
                          />
                          {editingId && <span className="text-[9px] text-rose-500 mt-0.5 block leading-tight">Use "Ajustes" para cambiar stock.</span>}
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-gray-700 mb-0.5 uppercase">Stock Mínimo</label>
                          <input
                            type="number"
                            step="any"
                            value={formData.stock_minimo}
                            onChange={e => setFormData({...formData, stock_minimo: e.target.value})}
                            className="w-full border border-gray-200 bg-white py-1.5 px-2 rounded-lg outline-none focus:border-blue-500 text-center text-xs font-bold h-[38px]"
                          />
                        </div>
                        <div>
                          <div className="flex justify-between items-center mb-0.5">
                            <label className="text-[10px] font-bold text-gray-700 uppercase">Ubicación</label>
                            <button
                              type="button"
                              onClick={() => setQuickAddModal({ isOpen: true, type: 'ubicacion', value: '', desc: '' })}
                              className="text-[10px] font-bold text-emerald-700 hover:text-emerald-900 flex items-center gap-0.5 bg-emerald-50 hover:bg-emerald-100 px-1.5 py-0.5 rounded cursor-pointer"
                              title="Nueva ubicación en bodega"
                            >
                              <Plus size={10} /> Nueva
                            </button>
                          </div>
                          <Select
                            options={ubicaciones.map(u => ({ value: u, label: u }))}
                            value={formData.ubicacion ? { value: formData.ubicacion, label: formData.ubicacion } : null}
                            onChange={(selected) => setFormData({ ...formData, ubicacion: selected ? selected.value : '' })}
                            placeholder="Estante..."
                            isClearable
                            className="react-select-container text-xs"
                            classNamePrefix="react-select"
                          />
                        </div>
                      </div>
                    </div>

                    {/* 3. Políticas del Producto */}
                    <div className="bg-amber-50/60 p-3 rounded-xl border border-amber-200 space-y-2">
                      <div className="flex items-center justify-between border-b border-amber-200/80 pb-1.5">
                        <h3 className="font-bold text-amber-950 text-[11px] flex items-center gap-1.5 uppercase tracking-wider">
                          <ShieldCheck size={14} className="text-amber-700" />
                          Políticas del Producto
                        </h3>
                        <span className="text-[9px] uppercase font-black tracking-wider bg-amber-200 text-amber-800 px-1.5 py-0.5 rounded">
                          Gerencia
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <div>
                          <label className="block text-[10px] font-bold text-amber-900 mb-0.5 uppercase">Venta en Negativo</label>
                          <select
                            value={formData.permitir_negativo}
                            onChange={e => setFormData({ ...formData, permitir_negativo: e.target.value })}
                            className="w-full border border-amber-300 bg-white py-1.5 px-2 rounded-lg outline-none focus:border-amber-500 text-xs font-medium h-[36px]"
                          >
                            <option value="heredar">🌐 Heredar ({politicas.permitir_venta_negativa_global ? 'Permitido' : 'Bloqueado'})</option>
                            <option value="si">✅ Permitir</option>
                            <option value="no">🚫 Bloquear</option>
                          </select>
                        </div>

                        <div>
                          <label className="block text-[10px] font-bold text-amber-900 mb-0.5 uppercase">Política Descuento</label>
                          <select
                            value={formData.regla_descuento || 'heredar'}
                            onChange={e => {
                              const val = e.target.value;
                              setFormData({
                                ...formData,
                                regla_descuento: val,
                                permite_descuento: val !== 'bloqueado'
                              });
                            }}
                            className="w-full border border-amber-300 bg-white py-1.5 px-2 rounded-lg outline-none focus:border-amber-500 text-xs font-medium h-[36px]"
                          >
                            <option value="heredar">🌐 Heredar ({getGlobalDiscountRule(politicas).shortLabel})</option>
                            <option value="libre">✨ Libre</option>
                            <option value="porcentaje">% Porcentaje</option>
                            <option value="cordobas">💵 Córdobas (C$/ud)</option>
                            <option value="bloqueado">🚫 Bloqueado</option>
                          </select>
                        </div>

                        <div>
                          <label className="block text-[10px] font-bold text-amber-900 mb-0.5 uppercase">Tope Máximo</label>
                          {(formData.regla_descuento || 'heredar') === 'porcentaje' ? (
                            <div className="flex items-center gap-1">
                              <input
                                type="text"
                                inputMode="decimal"
                                lang="en-US"
                                autoComplete="off"
                                value={formData.descuento_maximo ?? 15}
                                onChange={e => setFormData({ ...formData, descuento_maximo: e.target.value === '' ? '' : Math.min(100, Math.max(0, Number(e.target.value))) })}
                                className="w-full border border-blue-300 bg-white py-1.5 px-2 rounded-lg outline-none focus:border-blue-500 text-xs font-bold text-center h-[36px]"
                                placeholder="15"
                              />
                              <span className="text-xs font-black text-blue-800">%</span>
                            </div>
                          ) : (formData.regla_descuento || 'heredar') === 'cordobas' ? (
                            <div className="flex items-center gap-1">
                              <span className="text-[11px] font-black text-indigo-800">C$</span>
                              <input
                                type="text"
                                inputMode="decimal"
                                lang="en-US"
                                autoComplete="off"
                                value={formData.descuento_maximo_cordobas ?? 50}
                                onChange={e => setFormData({ ...formData, descuento_maximo_cordobas: e.target.value === '' ? '' : Math.max(0, Number(e.target.value)) })}
                                className="w-full border border-indigo-300 bg-white py-1.5 px-2 rounded-lg outline-none focus:border-indigo-500 text-xs font-bold text-center h-[36px]"
                                placeholder="50"
                              />
                              <span className="text-[10px] font-bold text-indigo-700 shrink-0">/ud</span>
                            </div>
                          ) : (formData.regla_descuento || 'heredar') === 'libre' ? (
                            <div className="h-[36px] px-2 rounded-lg bg-emerald-50 border border-emerald-200 text-[11px] font-bold text-emerald-800 flex items-center justify-center">
                              ✨ Sin límite fijo
                            </div>
                          ) : (formData.regla_descuento || 'heredar') === 'bloqueado' ? (
                            <div className="h-[36px] px-2 rounded-lg bg-rose-50 border border-rose-200 text-[11px] font-bold text-rose-700 flex items-center justify-center">
                              🚫 Deshabilitado
                            </div>
                          ) : (
                            <div className="h-[36px] px-2 rounded-lg bg-white border border-gray-200 text-[11px] font-bold text-gray-600 flex items-center justify-center truncate" title={getGlobalDiscountRule(politicas).label}>
                              {getGlobalDiscountRule(politicas).shortLabel}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* ================= COLUMNA DERECHA (5 cols): FOTOS, MANO DE OBRA Y GRANEL ================= */}
                  <div className="lg:col-span-5 space-y-3 min-w-0">

                    {/* 4. Fotos del Producto */}
                    <div className="bg-white rounded-xl border border-gray-200 p-3 space-y-2 shadow-2xs">
                      <div className="flex items-center justify-between">
                        <label className="text-[11px] font-bold text-gray-800 uppercase flex items-center gap-1.5">
                          <ImageIcon size={14} className="text-blue-600" />
                          Fotos del Producto
                        </label>
                        <span className="text-[10px] font-mono font-bold text-gray-500 bg-gray-100 px-2 py-0.5 rounded-full">
                          {(formData.images || (formData.image ? [formData.image] : [])).length} / 4
                        </span>
                      </div>

                      <div className="grid grid-cols-4 gap-2">
                        {(formData.images || (formData.image ? [formData.image] : [])).map((imgSrc, idx) => (
                          <div
                            key={idx}
                            className="relative group rounded-xl border-2 overflow-hidden bg-gray-900 border-gray-200 aspect-square flex items-center justify-center shadow-xs"
                          >
                            <img
                              src={imgSrc}
                              alt={`Foto ${idx + 1}`}
                              className="w-full h-full object-cover transition-transform group-hover:scale-105"
                            />

                            <div className="absolute top-1 left-1 pointer-events-none">
                              {idx === 0 ? (
                                <span className="bg-amber-500 text-white text-[8px] font-bold px-1 py-0.5 rounded flex items-center gap-0.5 shadow">
                                  <Star size={8} fill="currentColor" /> Portada
                                </span>
                              ) : (
                                <span className="bg-black/60 text-white text-[8px] font-bold px-1 py-0.5 rounded shadow">
                                  #{idx + 1}
                                </span>
                              )}
                            </div>

                            <div className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 transition-opacity flex flex-col justify-between p-1">
                              <div className="flex justify-end">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleRemoveImage(idx);
                                  }}
                                  className="w-5 h-5 rounded-full bg-rose-600 text-white flex items-center justify-center hover:bg-rose-700 shadow cursor-pointer"
                                  title="Eliminar foto"
                                >
                                  <X size={11} />
                                </button>
                              </div>
                              <div className="flex justify-between items-center gap-1">
                                {idx > 0 && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleSetCoverImage(idx);
                                    }}
                                    className="text-[8px] font-bold bg-amber-500 hover:bg-amber-600 text-white px-1 py-0.5 rounded shadow cursor-pointer"
                                    title="Establecer como portada"
                                  >
                                    <Star size={8} />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => setSelectedPreviewProduct({
                                    name: formData.name || 'Vista previa',
                                    images: formData.images || [imgSrc],
                                    image: imgSrc
                                  })}
                                  className="ml-auto w-5 h-5 rounded-full bg-white/85 hover:bg-white text-gray-800 flex items-center justify-center shadow cursor-pointer"
                                  title="Ampliar imagen"
                                >
                                  <Maximize2 size={10} />
                                </button>
                              </div>
                            </div>
                          </div>
                        ))}

                        {(formData.images || (formData.image ? [formData.image] : [])).length < 4 && (
                          <label className="border-2 border-dashed border-blue-300 hover:border-blue-500 bg-blue-50/40 hover:bg-blue-50/80 rounded-xl aspect-square flex flex-col items-center justify-center p-1 text-center cursor-pointer transition-all group">
                            <input
                              type="file"
                              accept="image/*"
                              multiple
                              onChange={handleImageUpload}
                              className="hidden"
                            />
                            <UploadCloud size={18} className="text-blue-600 mb-0.5" />
                            <span className="text-[10px] font-bold text-blue-700 leading-tight">Subir</span>
                          </label>
                        )}
                      </div>
                    </div>

                    {/* 5. Mano de Obra & Instalación en Taller */}
                    <div className={`p-3 rounded-xl border transition-all ${
                      formData.aplica_mano_obra
                        ? 'bg-blue-50/60 border-blue-300 shadow-2xs'
                        : 'bg-white border-gray-200'
                    }`}>
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <div className={`w-6 h-6 rounded-md flex items-center justify-center shrink-0 ${
                            formData.aplica_mano_obra ? 'bg-blue-600 text-white' : 'bg-slate-200 text-slate-500'
                          }`}>
                            <Wrench size={13} />
                          </div>
                          <h3 className="font-bold text-slate-900 text-[11px] uppercase tracking-wider truncate">
                            Mano de Obra & Instalación
                          </h3>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const checked = !formData.aplica_mano_obra;
                            setFormData(prev => ({
                              ...prev,
                              aplica_mano_obra: checked,
                              precio_mano_obra: checked ? (prev.precio_mano_obra || '') : ''
                            }));
                          }}
                          aria-label="Alternar mano de obra"
                          className={`w-10 h-5 flex items-center rounded-full p-0.5 cursor-pointer transition-colors shrink-0 ${
                            formData.aplica_mano_obra ? 'bg-blue-600' : 'bg-gray-300'
                          }`}
                        >
                          <div className={`bg-white w-4 h-4 rounded-full shadow-xs transform transition-transform ${
                            formData.aplica_mano_obra ? 'translate-x-5' : 'translate-x-0'
                          }`} />
                        </button>
                      </div>

                      {formData.aplica_mano_obra ? (
                        <div className="space-y-2 mt-2.5 pt-2 border-t border-blue-200/70">
                          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                            <div className="sm:col-span-8">
                              <label className="block text-[10px] font-bold text-blue-950 mb-0.5 uppercase">Servicio Vinculado</label>
                              <select
                                value={formData.id_servicio_asociado}
                                onChange={(e) => {
                                  const srvId = e.target.value;
                                  const selectedSrv = serviciosList.find(s => s.id === srvId);
                                  setFormData(prev => ({
                                    ...prev,
                                    id_servicio_asociado: srvId,
                                    nombre_mano_obra: selectedSrv ? selectedSrv.nombre : prev.nombre_mano_obra,
                                    precio_mano_obra: selectedSrv && selectedSrv.precio !== undefined ? selectedSrv.precio : prev.precio_mano_obra
                                  }));
                                }}
                                className="w-full border border-blue-300 bg-white py-1.5 px-2 rounded-lg outline-none focus:border-blue-500 text-xs font-medium"
                              >
                                <option value="">-- Personalizado --</option>
                                {serviciosList.map(srv => (
                                  <option key={srv.id} value={srv.id}>
                                    {srv.codigo_visible ? `[${srv.codigo_visible}] ` : ''}{srv.nombre} (C$ {Number(srv.precio || 0).toFixed(2)})
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div className="sm:col-span-4">
                              <label className="block text-[10px] font-bold text-blue-950 mb-0.5 uppercase">Tarifa (C$) *</label>
                              <input
                                type="text"
                                inputMode="decimal"
                                lang="en-US"
                                autoComplete="off"
                                required={formData.aplica_mano_obra}
                                value={formData.precio_mano_obra}
                                onChange={(e) => setFormData(prev => ({ ...prev, precio_mano_obra: e.target.value }))}
                                placeholder="0.00"
                                className="w-full border border-blue-300 bg-white py-1.5 px-2 rounded-lg outline-none focus:border-blue-500 text-xs font-bold font-mono text-blue-950 text-right"
                              />
                            </div>
                          </div>
                          <div>
                            <label className="block text-[10px] font-bold text-blue-950 mb-0.5 uppercase">Descripción para el cliente</label>
                            <input
                              type="text"
                              value={formData.nombre_mano_obra}
                              onChange={(e) => setFormData(prev => ({ ...prev, nombre_mano_obra: e.target.value }))}
                              placeholder="Ej. Desmontaje, montaje y calibración"
                              className="w-full border border-blue-300 bg-white py-1.5 px-2 rounded-lg outline-none focus:border-blue-500 text-xs"
                            />
                          </div>
                        </div>
                      ) : (
                        <p className="text-[10px] text-slate-400 italic mt-1">
                          Solo se comercializa como pieza física.
                        </p>
                      )}
                    </div>

                    {/* 6. Venta a Granel / Fraccionada */}
                    <div className={`p-3 rounded-xl border transition-all ${
                      formData.venta_granel
                        ? 'bg-indigo-50/60 border-indigo-300 shadow-2xs'
                        : 'bg-white border-gray-200'
                    }`}>
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <div className={`w-6 h-6 rounded-md flex items-center justify-center text-xs shrink-0 ${
                            formData.venta_granel ? 'bg-indigo-600 text-white' : 'bg-slate-200 text-slate-500'
                          }`}>
                            🧪
                          </div>
                          <h3 className="font-bold text-slate-900 text-[11px] uppercase tracking-wider truncate">
                            Venta a Granel / Fraccionada
                          </h3>
                        </div>
                        <button
                          type="button"
                          onClick={() => setFormData(prev => ({
                            ...prev,
                            venta_granel: !prev.venta_granel,
                            unidad_granel: prev.unidad_medida || prev.unidad_granel || 'Litro'
                          }))}
                          aria-label="Alternar venta a granel"
                          className={`w-10 h-5 flex items-center rounded-full p-0.5 cursor-pointer transition-colors shrink-0 ${
                            formData.venta_granel ? 'bg-indigo-600' : 'bg-gray-300'
                          }`}
                        >
                          <div className={`bg-white w-4 h-4 rounded-full shadow-xs transform transition-transform ${
                            formData.venta_granel ? 'translate-x-5' : 'translate-x-0'
                          }`} />
                        </button>
                      </div>

                      {formData.venta_granel ? (
                        <div className="mt-2.5 pt-2 border-t border-indigo-200/70 space-y-1.5">
                          <div className="flex items-center justify-between">
                            <label className="text-[10px] font-bold text-indigo-950 uppercase">Unidad Base</label>
                            <button
                              type="button"
                              onClick={() => setQuickAddModal({ isOpen: true, type: 'unidad_medida', value: '', desc: '' })}
                              className="text-[10px] font-bold text-indigo-700 hover:text-indigo-900 flex items-center gap-0.5 bg-white border border-indigo-200 px-1.5 py-0.5 rounded cursor-pointer"
                            >
                              <Plus size={10} /> Nueva
                            </button>
                          </div>
                          <select
                            value={formData.unidad_granel || formData.unidad_medida || 'Litro'}
                            onChange={(e) => setFormData(prev => ({ ...prev, unidad_granel: e.target.value }))}
                            className="w-full border border-indigo-300 bg-white py-1.5 px-2 rounded-lg outline-none focus:border-indigo-500 text-xs font-bold text-indigo-950"
                          >
                            {unidadesMedida.map(u => (
                              <option key={u} value={u}>
                                {u}{u === 'Litro' ? ' (1 L = precio catálogo)' : ''}
                              </option>
                            ))}
                          </select>
                          <p className="text-[10px] text-indigo-800 leading-snug">
                            Permite fracciones (0.25, 0.5) y ajuste +/- en C$ desde Caja POS.
                          </p>
                        </div>
                      ) : (
                        <p className="text-[10px] text-slate-400 italic mt-1">
                          Solo unidades enteras (1, 2, 3...).
                        </p>
                      )}
                    </div>

                  </div>
                </div>
              </div>

              <div className="px-4 py-2.5 border-t border-gray-200 bg-gray-50 flex justify-end gap-2 shrink-0">
                <button 
                  type="button" 
                  onClick={() => setIsModalOpen(false)} 
                  disabled={isSubmitting}
                  className="px-4 py-2 rounded-lg text-gray-600 font-bold hover:bg-gray-200/70 text-xs transition-colors cursor-pointer disabled:opacity-50"
                >
                  Cancelar
                </button>
                <button 
                  type="submit" 
                  disabled={isSubmitting}
                  className={`px-5 py-2 rounded-lg font-bold shadow-sm transition-all flex items-center justify-center gap-1.5 text-xs ${
                    isSubmitting 
                      ? 'bg-blue-400 cursor-not-allowed text-white shadow-none' 
                      : 'bg-blue-600 hover:bg-blue-700 text-white active:scale-95 cursor-pointer'
                  }`}
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 size={14} className="animate-spin text-white" />
                      <span>Guardando...</span>
                    </>
                  ) : (
                    <span>Guardar Producto</span>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL PARA SELECCIONAR SUCURSALES DE SINCRONIZACIÓN */}
      {isBranchModalOpen && (
        <div className="fixed inset-0 bg-black/70 z-60 flex items-center justify-center p-3 sm:p-4 backdrop-blur-sm animate-in fade-in overflow-hidden">
          <div className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-lg shadow-2xl overflow-hidden flex flex-col max-h-[90vh] animate-in zoom-in-95">
            {/* Header */}
            <div className="p-4 sm:p-5 border-b border-gray-100 flex justify-between items-center bg-gray-50/90 shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-blue-100 text-blue-700 flex items-center justify-center shadow-xs">
                  <Store size={20} />
                </div>
                <div>
                  <h3 className="font-bold text-base text-gray-900 leading-tight">
                    Guardar en Varias Sucursales
                  </h3>
                  <p className="text-xs text-gray-500 mt-0.5">
                    Seleccione las sedes donde desea aplicar este producto
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsBranchModalOpen(false)}
                disabled={isSubmitting}
                className="text-gray-400 hover:text-gray-700 w-8 h-8 rounded-full flex items-center justify-center hover:bg-gray-200 transition-colors cursor-pointer text-xl font-bold leading-none disabled:opacity-50"
              >
                &times;
              </button>
            </div>

            {/* Contenido / Lista de Sucursales */}
            <div className="p-4 sm:p-5 overflow-y-auto flex-1 space-y-4">
              {/* Barra rápida de Marcar / Desmarcar */}
              <div className="flex items-center justify-between pb-2 border-b border-gray-100 text-xs">
                <span className="font-bold text-gray-700">
                  {formData.sucursales_destino?.length || 0} de {sucursalesList.length} seleccionadas
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setFormData(prev => ({ ...prev, sucursales_destino: sucursalesList.map(s => s.id) }))}
                    className="text-blue-600 hover:text-blue-800 font-bold hover:underline cursor-pointer"
                  >
                    Marcar Todas
                  </button>
                  <span className="text-gray-300">|</span>
                  <button
                    type="button"
                    onClick={() => setFormData(prev => ({ ...prev, sucursales_destino: [] }))}
                    className="text-gray-500 hover:text-gray-800 font-medium hover:underline cursor-pointer"
                  >
                    Desmarcar Todas
                  </button>
                </div>
              </div>

              {/* Lista interactiva de sucursales */}
              <div className="space-y-2">
                {sucursalesList.map(s => {
                  const isSelected = formData.sucursales_destino?.includes(s.id);
                  const isCurrentWorkBranch = s.id === sucursal;
                  const branchStock = allInventory[s.id]?.[editingId]?.stock_actual;

                  return (
                    <div
                      key={s.id}
                      onClick={() => {
                        setFormData(prev => {
                          const current = prev.sucursales_destino || [];
                          const updated = current.includes(s.id)
                            ? current.filter(id => id !== s.id)
                            : [...current, s.id];
                          return { ...prev, sucursales_destino: updated };
                        });
                      }}
                      className={`p-3.5 rounded-xl border transition-all cursor-pointer flex items-center gap-3 select-none ${
                        isSelected 
                          ? 'bg-blue-50/80 border-blue-400 text-blue-950 shadow-xs' 
                          : 'bg-white border-gray-200 hover:bg-gray-50 text-gray-700'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => {}} // Manejado por onClick del contenedor
                        className="w-4 h-4 rounded text-blue-600 focus:ring-blue-500 cursor-pointer accent-blue-600"
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono text-xs font-black bg-blue-100 text-blue-800 px-2 py-0.5 rounded border border-blue-200">
                            {s.codigo_visible || s.id}
                          </span>
                          <span className="font-bold text-sm truncate">
                            {s.nombre || s.name}
                          </span>
                          {isCurrentWorkBranch && (
                            <span className="text-[10px] font-bold bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full">
                              Sede Actual
                            </span>
                          )}
                        </div>
                        {s.direccion && (
                          <p className="text-[11px] text-gray-500 truncate mt-0.5">{s.direccion}</p>
                        )}
                        {editingId && branchStock !== undefined && (
                          <p className="text-[10px] font-semibold text-slate-500 mt-1">
                            Stock físico actual en esta sede: <strong className="text-blue-700">{branchStock} unid.</strong> (se conserva intacto)
                          </p>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="text-[11px] text-slate-600 bg-amber-50 border border-amber-200 rounded-xl p-3 space-y-1">
                <p className="font-bold text-amber-900 flex items-center gap-1.5">
                  <ShieldCheck size={14} className="text-amber-700" />
                  Sincronización Inteligente de Inventario
                </p>
                <p className="leading-relaxed">
                  El catálogo maestro (fotos, precio, nombre y códigos) se actualiza de forma centralizada. Las sucursales seleccionadas sincronizarán sus reglas de bodega (stock mínimo y estante), <strong>sin modificar nunca el stock físico existente</strong> en cada sede.
                </p>
              </div>
            </div>

            {/* Footer */}
            <div className="p-3 sm:p-4 border-t border-gray-100 bg-gray-50 flex justify-end gap-3 shrink-0">
              <button
                type="button"
                onClick={() => setIsBranchModalOpen(false)}
                disabled={isSubmitting}
                className="px-4 py-2.5 rounded-xl text-gray-600 font-bold hover:bg-gray-200 text-xs sm:text-sm transition-colors cursor-pointer disabled:opacity-50"
              >
                Volver
              </button>
              <button
                type="button"
                onClick={() => executeSave(formData.sucursales_destino)}
                disabled={isSubmitting || (formData.sucursales_destino?.length || 0) === 0}
                className={`px-5 sm:px-6 py-2.5 rounded-xl font-bold shadow-md transition-all flex items-center justify-center gap-2 text-xs sm:text-sm ${
                  isSubmitting || (formData.sucursales_destino?.length || 0) === 0
                    ? 'bg-blue-300 cursor-not-allowed text-white shadow-none'
                    : 'bg-blue-600 hover:bg-blue-700 text-white shadow-blue-200 active:scale-95 cursor-pointer'
                }`}
              >
                {isSubmitting ? (
                  <>
                    <Loader2 size={16} className="animate-spin text-white" />
                    <span>Guardando...</span>
                  </>
                ) : (
                  <span>Confirmar y Guardar ({formData.sucursales_destino?.length || 0})</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Formulario Ajuste */}
      {isAjusteModalOpen && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-2 sm:p-4 backdrop-blur-sm animate-in fade-in overflow-hidden">
          <div className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-md shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
            <div className="p-4 sm:p-5 border-b border-gray-100 flex justify-between items-center bg-gray-50/80 shrink-0">
              <h2 className="text-base sm:text-lg font-bold text-gray-800 flex items-center gap-2">
                <History className="text-orange-600" size={20} />
                Ajuste de Inventario
              </h2>
              <button 
                type="button" 
                onClick={() => setIsAjusteModalOpen(false)} 
                className="w-8 h-8 rounded-full flex items-center justify-center text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors font-bold text-xl"
              >
                &times;
              </button>
            </div>
            
            <form onSubmit={handleSaveAjuste} className="flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="p-4 sm:p-5 space-y-4 overflow-y-auto flex-1">
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1 uppercase">Producto</label>
                  <Select
                    options={products.map(p => ({ value: p.id, label: p.name, stock_actual: inventory[p.id]?.stock_actual || 0 }))}
                    value={ajusteForm.id_producto}
                    onChange={sel => {
                      setAjusteForm({ 
                        ...ajusteForm, 
                        id_producto: sel, 
                        nuevo_stock: sel ? sel.stock_actual : '' 
                      })
                    }}
                    placeholder="Seleccione el producto..."
                    className="react-select-container text-xs sm:text-sm"
                    classNamePrefix="react-select"
                  />
                </div>

                {ajusteForm.id_producto && (
                  <div className="grid grid-cols-2 gap-3 sm:gap-4">
                    <div className="bg-gray-50 p-3 rounded-xl border border-gray-200 text-center">
                      <p className="text-[10px] font-bold text-gray-500 uppercase">Stock Actual</p>
                      <p className="text-xl font-black text-gray-800">{ajusteForm.id_producto.stock_actual}</p>
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-gray-700 mb-1 uppercase">Nuevo Stock</label>
                      <input 
                        required 
                        type="text"
                        inputMode="decimal"
                        lang="en-US"
                        autoComplete="off"
                        value={ajusteForm.nuevo_stock} 
                        onChange={e => setAjusteForm({...ajusteForm, nuevo_stock: e.target.value})} 
                        className="w-full h-11 border p-2 rounded-xl outline-none focus:border-orange-500 font-bold text-center text-xl text-orange-600 bg-white" 
                      />
                    </div>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1 uppercase">Motivo del ajuste *</label>
                  <input 
                    required 
                    type="text" 
                    value={ajusteForm.motivo} 
                    onChange={e => setAjusteForm({...ajusteForm, motivo: e.target.value})} 
                    className="w-full border p-2.5 rounded-xl outline-none focus:border-orange-500 text-sm" 
                    placeholder="Ej: Conteo físico, Producto dañado, Caducidad..." 
                  />
                </div>
              </div>

              <div className="p-3 sm:p-4 border-t border-gray-100 bg-gray-50 flex justify-end gap-3 shrink-0">
                <button type="button" onClick={() => setIsAjusteModalOpen(false)} className="px-4 py-2.5 rounded-xl text-gray-600 font-bold hover:bg-gray-100 text-xs sm:text-sm transition-colors">
                  Cancelar
                </button>
                <button type="submit" className="bg-orange-600 hover:bg-orange-700 text-white px-5 sm:px-6 py-2.5 rounded-xl font-bold shadow-md shadow-orange-200 transition-all active:scale-95 text-xs sm:text-sm">
                  Guardar Ajuste
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL VISUALIZADOR DE FOTO DE PRODUCTO EN GRANDE */}
      <ImagePreviewModal
        isOpen={!!selectedPreviewProduct}
        onClose={() => setSelectedPreviewProduct(null)}
        product={selectedPreviewProduct}
      />

      {/* MODAL ESCÁNER DE CÓDIGO DE BARRAS POR CÁMARA */}
      <BarcodeScannerModal
        isOpen={isScannerOpen}
        onClose={() => setIsScannerOpen(false)}
        onScanSuccess={(code) => handleBarcodeInput(code)}
      />

      {/* MODAL PARA AGREGAR RÁPIDAMENTE CATEGORÍAS, MODELOS O UBICACIONES */}
      {quickAddModal.isOpen && (
        <div className="fixed inset-0 bg-black/70 z-[70] flex items-center justify-center p-3 backdrop-blur-xs animate-in fade-in">
          <div className="bg-white rounded-2xl w-full max-w-sm shadow-2xl overflow-hidden border border-gray-100 animate-in zoom-in-95">
            <div className="p-4 border-b border-gray-100 bg-gray-50 flex justify-between items-center">
              <h3 className="font-bold text-sm text-gray-800 flex items-center gap-2">
                <Plus size={16} className="text-blue-600" />
                {quickAddModal.type === 'categoria' && 'Nueva Categoría de Producto'}
                {quickAddModal.type === 'unidad_medida' && 'Nueva Unidad de Medida'}
                {quickAddModal.type === 'modelo' && 'Nuevo Modelo de Moto'}
                {quickAddModal.type === 'ubicacion' && 'Nueva Ubicación en Bodega'}
              </h3>
              <button 
                type="button" 
                onClick={() => setQuickAddModal({ isOpen: false, type: 'categoria', value: '', desc: '' })}
                className="text-gray-400 hover:text-gray-600 font-bold text-lg leading-none"
              >
                &times;
              </button>
            </div>

            <form onSubmit={handleQuickAddSave} className="p-4 space-y-3">
              <div>
                <label className="block text-xs font-bold text-gray-700 uppercase mb-1">Nombre *</label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={quickAddModal.value}
                  onChange={e => setQuickAddModal({ ...quickAddModal, value: e.target.value })}
                  placeholder={
                    quickAddModal.type === 'categoria' ? 'Ej: Baterías, Filtros...' :
                    quickAddModal.type === 'unidad_medida' ? 'Ej: Litro, 800 ml, 1/4 Galón, Par, Juego...' :
                    quickAddModal.type === 'modelo' ? 'Ej: Pulsar NS 200, GN 125...' :
                    'Ej: Estante C3, Vitrina 2...'
                  }
                  className="w-full border-2 border-gray-200 p-2.5 rounded-xl outline-none focus:border-blue-500 text-sm font-bold text-gray-800"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-700 uppercase mb-1">Descripción / Referencia (Opcional)</label>
                <input
                  type="text"
                  value={quickAddModal.desc}
                  onChange={e => setQuickAddModal({ ...quickAddModal, desc: e.target.value })}
                  placeholder="Detalles breves..."
                  className="w-full border border-gray-200 p-2 rounded-xl outline-none focus:border-blue-500 text-xs text-gray-700"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setQuickAddModal({ isOpen: false, type: 'categoria', value: '', desc: '' })}
                  className="px-3.5 py-2 rounded-xl text-gray-600 font-bold hover:bg-gray-100 text-xs"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-xl font-bold text-xs shadow-md active:scale-95 transition-all"
                >
                  Guardar y Seleccionar
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
}
