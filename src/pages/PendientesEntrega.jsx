import React, { useState, useEffect, useMemo } from 'react';
import { sanitizeDecimalInput, parseDecimalInput } from '../utils/numberUtils';
import { ref, onValue } from 'firebase/database';
import { rtdb } from '../firebase';
import { 
  Package, Search, Plus, Printer, CheckCircle2, Clock, AlertTriangle, 
  Truck, ArrowRight, User, Phone, Calendar, Hash, FileText, ChevronDown, 
  ChevronUp, ShieldCheck, Building2, Eye, History, Check
} from 'lucide-react';
import toast from 'react-hot-toast';
import { useAuth } from '../context/AuthContext';
import { can } from '../utils/routePermissions';
import { registrarPendienteEntrega, procesarDespachoEntrega } from '../utils/entregasService';
import DeliveryOrderPrinter from '../components/inventario/DeliveryOrderPrinter';
import { getLocalDateKey, getOffsetDateKey, getDocBranch, matchesDateFilter, formatDateNI, formatDateTimeNI } from '../utils/dateUtils';
import ModuleStatusBar from '../components/ui/ModuleStatusBar';

export default function PendientesEntrega() {
  const { user, sucursalActiva } = useAuth();
  const canRegistrarEntrega = can(user, 'entregas.registrar');
  const canDespacharEntrega = can(user, 'entregas.despachar');
  const [registros, setRegistros] = useState([]);
  const [loading, setLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('Todos'); // 'Todos' | 'Pendiente' | 'Parcial' | 'Entregado'
  const [branchFilter, setBranchFilter] = useState('Todas');
  const [filtroPeriodo, setFiltroPeriodo] = useState('todo');
  const [fechaEspecifica, setFechaEspecifica] = useState(() => getLocalDateKey());
  const [fechaDesde, setFechaDesde] = useState(() => getOffsetDateKey(-6));
  const [fechaHasta, setFechaHasta] = useState(() => getLocalDateKey());
  const [expandedRecordId, setExpandedRecordId] = useState(null);

  // Catálogos auxiliares para registro manual
  const [sucursales, setSucursales] = useState([]);
  const [productos, setProductos] = useState([]);
  const [inventarioSucursales, setInventarioSucursales] = useState({});

  // Modal de Despacho / Entrega
  const [despachoModal, setDespachoModal] = useState({
    isOpen: false,
    record: null,
    itemsToDispatch: {},
    despachadoPor: user?.nombre_completo || 'Bodeguero / Cajero',
    recibidoPor: '',
    cedulaRecibe: '',
    observaciones: ''
  });

  // Modal de Nuevo Registro Manual
  const [newModalOpen, setNewModalOpen] = useState(false);
  const [newForm, setNewForm] = useState({
    cliente_nombre: '',
    cliente_telefono: '',
    cliente_identificacion: '',
    id_venta_origen: '',
    sucursal: sucursalActiva || user?.id_sucursal || 'SUC-01',
    motivo: 'Cliente pagó y retira posteriormente en taller',
    items: []
  });
  const [selectedProdToAdd, setSelectedProdToAdd] = useState('');
  const [cantToAdd, setCantToAdd] = useState(1);

  // Modal de Impresión de Orden de Entrega
  const [printModal, setPrintModal] = useState({
    isOpen: false,
    record: null,
    despacho: null
  });

  // Cargar datos en tiempo real desde Firebase RTDB
  useEffect(() => {
    const entregasRef = ref(rtdb, 'pendientes_entrega');
    const sucRef = ref(rtdb, 'configuracion/sucursales');
    const prodsRef = ref(rtdb, 'productos');
    const invRef = ref(rtdb, 'inventario');

    const unsubEntregas = onValue(entregasRef, (snap) => {
      if (snap.exists()) {
        const val = snap.val();
        const list = Object.keys(val).map(k => ({ id: k, ...val[k] }));
        list.sort((a, b) => new Date(b.fecha_creacion || 0) - new Date(a.fecha_creacion || 0));
        setRegistros(list);
      } else {
        setRegistros([]);
      }
      setLoading(false);
    }, () => setLoading(false));

    const unsubSuc = onValue(sucRef, (snap) => {
      if (snap.exists()) {
        const val = snap.val();
        setSucursales(Object.keys(val).map(k => ({ id: k, ...val[k] })));
      }
    });

    const unsubProds = onValue(prodsRef, (snap) => {
      if (snap.exists()) {
        const val = snap.val();
        setProductos(Object.keys(val).map(k => ({ id: k, ...val[k] })));
      }
    });

    const unsubInv = onValue(invRef, (snap) => {
      if (snap.exists()) {
        setInventarioSucursales(snap.val());
      } else {
        setInventarioSucursales({});
      }
    });

    return () => {
      unsubEntregas();
      unsubSuc();
      unsubProds();
      unsubInv();
    };
  }, []);

  // Filtrado de registros
  const filteredRegistros = useMemo(() => {
    const dateFilterParams = {
      periodo: filtroPeriodo,
      fechaEspecifica,
      fechaDesde,
      fechaHasta
    };

    return registros.filter(r => {
      if (statusFilter !== 'Todos' && r.estado !== statusFilter) return false;
      if (branchFilter !== 'Todas' && getDocBranch(r) !== branchFilter) return false;
      if (!matchesDateFilter(r.fecha_creacion, dateFilterParams)) return false;

      if (search.trim()) {
        const term = search.toLowerCase().trim();
        const text = [
          r.codigo_visible,
          r.cliente_nombre,
          r.cliente_telefono,
          r.cliente_identificacion,
          r.id_venta_origen,
          r.motivo,
          ...(r.items || []).map(i => `${i.codigo_visible} ${i.nombre}`)
        ].join(' ').toLowerCase();

        return text.includes(term);
      }
      return true;
    });
  }, [registros, statusFilter, branchFilter, filtroPeriodo, fechaEspecifica, fechaDesde, fechaHasta, search]);

  // Métricas rápidas calculadas sobre los registros filtrados
  const metrics = useMemo(() => {
    let pendientesTotal = 0;
    let parcialesTotal = 0;
    let completadosTotal = 0;
    let piezasPendientesTotal = 0;

    filteredRegistros.forEach(r => {
      if (r.estado === 'Pendiente') pendientesTotal++;
      else if (r.estado === 'Parcial') parcialesTotal++;
      else if (r.estado === 'Entregado') completadosTotal++;

      (r.items || []).forEach(it => {
        piezasPendientesTotal += Number(it.cantidad_pendiente || 0);
      });
    });

    return { pendientesTotal, parcialesTotal, completadosTotal, piezasPendientesTotal };
  }, [filteredRegistros]);

  // Iniciar proceso de despacho para un registro
  const handleOpenDespacho = (record) => {
    const initialItems = {};
    (record.items || []).forEach(it => {
      if (it.cantidad_pendiente > 0) {
        initialItems[it.id_producto] = it.cantidad_pendiente; // Por defecto sugiere entregar todo el saldo pendiente
      }
    });

    setDespachoModal({
      isOpen: true,
      record,
      itemsToDispatch: initialItems,
      despachadoPor: user?.nombre_completo || 'Bodeguero / Cajero',
      recibidoPor: record.cliente_nombre || '',
      cedulaRecibe: record.cliente_identificacion || '',
      observaciones: ''
    });
  };

  // Confirmar y procesar despacho
  const handleConfirmDespacho = async (e) => {
    e.preventDefault();
    if (!despachoModal.record || isSubmitting) return;

    const dispatchList = Object.keys(despachoModal.itemsToDispatch).map(prodId => ({
      id_producto: prodId,
      cantidad_a_entregar: Number(despachoModal.itemsToDispatch[prodId] || 0)
    })).filter(it => it.cantidad_a_entregar > 0);

    if (dispatchList.length === 0) {
      return toast.error('Debes indicar al menos 1 unidad para despachar.');
    }

    setIsSubmitting(true);
    const toastId = toast.loading('Procesando entrega y generando orden...');
    try {
      const res = await procesarDespachoEntrega({
        id_registro: despachoModal.record.id,
        despachado_por: despachoModal.despachadoPor,
        recibido_por: despachoModal.recibidoPor,
        cedula_recibe: despachoModal.cedulaRecibe,
        observaciones: despachoModal.observaciones,
        despacho_items: dispatchList
      });

      toast.success(
        res.nuevoEstado === 'Entregado'
          ? '¡Entrega completada al 100%!'
          : `Despacho registrado. Quedan ${res.itemsRestantesTotal} unidades pendientes.`,
        { id: toastId }
      );

      // Abrir vista previa de impresión de la Orden de Entrega inmediatamente
      setPrintModal({
        isOpen: true,
        record: despachoModal.record,
        despacho: res.detalleDespacho
      });

      setDespachoModal({
        isOpen: false,
        record: null,
        itemsToDispatch: {},
        despachadoPor: '',
        recibidoPor: '',
        cedulaRecibe: '',
        observaciones: ''
      });
    } catch (err) {
      toast.error('Error al procesar entrega: ' + err.message, { id: toastId });
    } finally {
      setIsSubmitting(false);
    }
  };

  // Manejador de agregar producto en registro manual
  const handleAddItemToNewForm = () => {
    if (!selectedProdToAdd) return toast.error('Selecciona un repuesto del inventario.');
    const prod = productos.find(p => p.id === selectedProdToAdd);
    if (!prod) return;

    const qty = Math.max(1, Number(cantToAdd || 1));
    setNewForm(prev => {
      const exists = prev.items.find(i => i.id_producto === prod.id);
      if (exists) {
        return {
          ...prev,
          items: prev.items.map(i => i.id_producto === prod.id ? { ...i, cantidad: i.cantidad + qty } : i)
        };
      }
      return {
        ...prev,
        items: [
          ...prev.items,
          {
            id_producto: prod.id,
            codigo_visible: prod.codigo_visible || prod.id,
            nombre: prod.name,
            precio_unitario: Number(prod.price || 0),
            cantidad: qty
          }
        ]
      };
    });

    setSelectedProdToAdd('');
    setCantToAdd(1);
  };

  // Guardar nuevo registro manual
  const handleSaveNewRecord = async (e) => {
    e.preventDefault();
    if (!canRegistrarEntrega) {
      return toast.error('No tienes permiso para registrar entregas en custodia.');
    }
    if (isSubmitting) return;
    if (!newForm.cliente_nombre.trim()) return toast.error('Ingresa el nombre del cliente.');
    if (newForm.items.length === 0) return toast.error('Agrega al menos un repuesto al registro.');

    setIsSubmitting(true);
    const toastId = toast.loading('Registrando mercancía pendiente de entrega...');
    try {
      await registrarPendienteEntrega({
        cliente_nombre: newForm.cliente_nombre,
        cliente_telefono: newForm.cliente_telefono,
        cliente_identificacion: newForm.cliente_identificacion,
        id_venta_origen: newForm.id_venta_origen,
        sucursal: newForm.sucursal,
        motivo: newForm.motivo,
        items: newForm.items,
        usuario_registro: user?.nombre_completo || 'Personal'
      });

      toast.success('Mercancía registrada con éxito en el repositorio', { id: toastId });
      setNewModalOpen(false);
      setNewForm({
        cliente_nombre: '',
        cliente_telefono: '',
        cliente_identificacion: '',
        id_venta_origen: '',
        sucursal: sucursalActiva || user?.id_sucursal || 'SUC-01',
        motivo: 'Cliente pagó y retira posteriormente en taller',
        items: []
      });
    } catch (err) {
      toast.error('Error al guardar: ' + err.message, { id: toastId });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="w-full space-y-2.5">
      {/* BARRA DE BÚSQUEDA, FILTROS Y ACCIÓN PRINCIPAL */}
      <div className="bg-white p-2.5 rounded-xl border border-slate-200 shadow-xs flex flex-wrap items-center justify-between gap-2">
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar cliente, teléfono, folio o repuesto..."
            className="w-full pl-8 pr-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium outline-none focus:border-blue-600 focus:bg-white transition-all"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Filtro Estado */}
          <div className="flex items-center gap-0.5 bg-slate-100 p-0.5 rounded-lg text-[11px] font-bold">
            {['Todos', 'Pendiente', 'Parcial', 'Entregado'].map(st => (
              <button
                key={st}
                onClick={() => setStatusFilter(st)}
                className={`px-2 py-1 rounded-md transition-all cursor-pointer whitespace-nowrap ${
                  statusFilter === st
                    ? 'bg-white text-blue-950 shadow-2xs font-black'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {st === 'Pendiente' ? 'Por Retirar' : st === 'Parcial' ? 'Parciales' : st === 'Entregado' ? 'Entregados' : 'Todos'}
              </button>
            ))}
          </div>

          <select
            value={branchFilter}
            onChange={(e) => setBranchFilter(e.target.value)}
            className="bg-slate-50 border border-slate-200 text-slate-700 text-xs font-bold rounded-lg px-2 py-1.5 outline-none focus:border-blue-600 cursor-pointer"
          >
            <option value="Todas">Todas las Sucursales</option>
            {sucursales.map(s => (
              <option key={s.id} value={s.id}>
                {s.codigo_visible ? `[${s.codigo_visible}] ` : ''}{s.nombre || s.id}
              </option>
            ))}
          </select>

          <select
            value={filtroPeriodo}
            onChange={(e) => setFiltroPeriodo(e.target.value)}
            className="bg-slate-50 border border-slate-200 text-slate-700 text-xs font-bold rounded-lg px-2 py-1.5 outline-none focus:border-blue-600 cursor-pointer"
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
              className="bg-slate-50 border border-slate-200 text-slate-700 text-xs font-bold rounded-lg px-2 py-1.5 outline-none focus:border-blue-600"
            />
          )}

          {filtroPeriodo === 'rango' && (
            <div className="flex items-center gap-1">
              <input
                type="date"
                value={fechaDesde}
                onChange={(e) => setFechaDesde(e.target.value)}
                className="bg-slate-50 border border-slate-200 text-slate-700 text-xs font-bold rounded-lg px-2 py-1.5 outline-none focus:border-blue-600"
              />
              <span className="text-xs font-bold text-slate-400">a</span>
              <input
                type="date"
                value={fechaHasta}
                onChange={(e) => setFechaHasta(e.target.value)}
                className="bg-slate-50 border border-slate-200 text-slate-700 text-xs font-bold rounded-lg px-2 py-1.5 outline-none focus:border-blue-600"
              />
            </div>
          )}

          <button
            type="button"
            onClick={() => setNewModalOpen(true)}
            className="bg-blue-600 hover:bg-blue-700 active:scale-98 text-white font-black px-3 py-1.5 rounded-lg text-xs flex items-center gap-1 shadow-xs transition-all cursor-pointer shrink-0 whitespace-nowrap"
          >
            <Plus size={14} /> Registrar Pendiente
          </button>
        </div>
      </div>

      {/* LISTA DE EXPEDIENTES DE MERCANCÍA */}
      {loading ? (
        <div className="space-y-2 py-4">
          {[1, 2, 3].map(n => (
            <div key={n} className="bg-white rounded-xl border border-slate-200 p-4 animate-pulse h-20" />
          ))}
        </div>
      ) : filteredRegistros.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center max-w-md mx-auto my-4 shadow-xs">
          <div className="w-12 h-12 rounded-full bg-slate-100 text-slate-400 flex items-center justify-center mx-auto mb-2">
            <Package size={24} />
          </div>
          <h3 className="font-black text-slate-800 text-sm">No hay entregas pendientes registradas</h3>
          <p className="text-xs text-slate-500 mt-1">
            Los repuestos vendidos para retiro diferido o pedidos especiales aparecerán listados aquí.
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {filteredRegistros.map(record => {
            const isExpanded = expandedRecordId === record.id;
            const items = record.items || [];
            const totalCompradas = items.reduce((acc, i) => acc + Number(i.cantidad_total || 0), 0);
            const totalEntregadas = items.reduce((acc, i) => acc + Number(i.cantidad_entregada || 0), 0);
            const totalPendientes = items.reduce((acc, i) => acc + Number(i.cantidad_pendiente || 0), 0);
            const percentEntregado = totalCompradas > 0 ? Math.round((totalEntregadas / totalCompradas) * 100) : 0;
            const isCompleted = record.estado === 'Entregado' || totalPendientes === 0;

            return (
              <div
                key={record.id}
                className={`bg-white rounded-xl border transition-all duration-200 overflow-hidden shadow-2xs hover:shadow-sm ${
                  isCompleted ? 'border-slate-200' : 'border-amber-300/80 bg-amber-50/10'
                }`}
              >
                {/* ENCABEZADO DE EXPEDIENTE */}
                <div className="p-3 flex flex-col md:flex-row items-start md:items-center justify-between gap-2.5 border-b border-slate-100">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className={`w-9 h-9 rounded-xl flex items-center justify-center font-black shrink-0 ${
                      isCompleted 
                        ? 'bg-emerald-100 text-emerald-800' 
                        : totalEntregadas > 0 
                          ? 'bg-blue-100 text-blue-800' 
                          : 'bg-amber-100 text-amber-800'
                    }`}>
                      {isCompleted ? <CheckCircle2 size={18} /> : <Clock size={18} />}
                    </div>

                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-xs font-black text-blue-900 bg-blue-50 px-2 py-0.5 rounded-md border border-blue-200">
                          {record.codigo_visible}
                        </span>
                        {record.id_venta_origen && (
                          <span className="text-[11px] font-mono text-slate-500 font-bold">
                            Venta: {record.id_venta_origen}
                          </span>
                        )}
                        <span className={`text-[10px] font-black px-2.5 py-0.5 rounded-full uppercase ${
                          isCompleted
                            ? 'bg-emerald-100 text-emerald-800'
                            : totalEntregadas > 0
                              ? 'bg-blue-100 text-blue-800'
                              : 'bg-amber-100 text-amber-900'
                        }`}>
                          {isCompleted ? 'Entrega Completada' : totalEntregadas > 0 ? 'Entrega Parcial' : 'Pendiente de Retiro'}
                        </span>
                        {(() => {
                          if (isCompleted) return null;
                          const sucursalId = record.sucursal || 'SUC-01';
                          const algunItemEnDeficit = (record.items || []).some(it => {
                            if (it.cantidad_pendiente <= 0) return false;
                            const st = Number(inventarioSucursales[sucursalId]?.[it.id_producto]?.stock_actual);
                            return !isNaN(st) && st < 0;
                          });

                          return algunItemEnDeficit ? (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-orange-100 text-orange-800 border border-orange-200">
                              ⏳ Espera de Compra
                            </span>
                          ) : (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                              📦 En Bodega
                            </span>
                          );
                        })()}
                      </div>

                      <h3 className="font-black text-base text-slate-900 mt-1 truncate">
                        {record.cliente_nombre}
                      </h3>

                      <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 mt-0.5">
                        {record.cliente_telefono && (
                          <span className="flex items-center gap-1">
                            <Phone size={12} className="text-emerald-600" /> {record.cliente_telefono}
                          </span>
                        )}
                        <span className="flex items-center gap-1">
                          <Building2 size={12} className="text-blue-600" /> Sucursal: {record.sucursal}
                        </span>
                        <span className="flex items-center gap-1">
                          <Calendar size={12} className="text-slate-400" /> {record.fecha_creacion ? formatDateNI(record.fecha_creacion) : '-'}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Acciones & Progreso */}
                  <div className="flex items-center gap-2 w-full md:w-auto justify-between md:justify-end shrink-0 pt-2 md:pt-0 border-t md:border-t-0 border-slate-100">
                    <div className="text-right mr-2 hidden sm:block">
                      <span className="text-[10px] font-bold text-slate-400 uppercase block">Progreso</span>
                      <span className="text-xs font-black text-slate-800">
                        {totalEntregadas} / {totalCompradas} piezas ({percentEntregado}%)
                      </span>
                    </div>

                    {!isCompleted && canDespacharEntrega && (
                      <button
                        onClick={() => handleOpenDespacho(record)}
                        className="bg-emerald-600 hover:bg-emerald-700 active:scale-98 text-white font-black px-4 py-2 rounded-xl text-xs flex items-center gap-1.5 shadow-sm shadow-emerald-600/20 transition-all cursor-pointer"
                      >
                        <Truck size={14} /> Despachar / Entregar
                      </button>
                    )}

                    <button
                      onClick={() => setExpandedRecordId(isExpanded ? null : record.id)}
                      className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold flex items-center gap-1 transition-colors cursor-pointer"
                      title={isExpanded ? 'Contraer detalle' : 'Ver detalle de piezas'}
                    >
                      {isExpanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                    </button>
                  </div>
                </div>

                {/* MOTIVO / NOTA */}
                {record.motivo && (
                  <div className="px-5 py-2 bg-slate-50/70 border-b border-slate-100 text-xs text-slate-600 flex items-center gap-2">
                    <FileText size={13} className="text-slate-400 shrink-0" />
                    <span><strong>Motivo / Nota:</strong> {record.motivo}</span>
                  </div>
                )}

                {/* DETALLE EXPANDIBLE: TABLA DE REPUESTOS Y HISTORIAL */}
                {isExpanded && (
                  <div className="p-5 space-y-4 bg-slate-50/40">
                    <div>
                      <h4 className="text-xs font-black uppercase text-slate-600 tracking-wider mb-2">
                        Productos en Custodia
                      </h4>
                      <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
                        <table className="w-full text-xs text-left">
                          <thead className="bg-slate-100 text-slate-700 font-bold uppercase text-[10px]">
                            <tr>
                              <th className="py-2 px-3">Código</th>
                              <th className="py-2 px-3">Repuesto</th>
                              <th className="py-2 px-3 text-center">Comprado</th>
                              <th className="py-2 px-3 text-center">Entregado</th>
                              <th className="py-2 px-3 text-right">Saldo Pendiente</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {items.map(it => {
                              const sucursalId = record.sucursal || 'SUC-01';
                              const stockActualSucursal = Number(inventarioSucursales[sucursalId]?.[it.id_producto]?.stock_actual);
                              const tieneDeficit = !isNaN(stockActualSucursal) && stockActualSucursal < 0;

                              return (
                                <tr key={it.id_producto} className="hover:bg-slate-50/60">
                                  <td className="py-2.5 px-3 font-mono font-bold text-blue-900">{it.codigo_visible}</td>
                                  <td className="py-2.5 px-3">
                                    <div className="font-bold text-slate-900">{it.nombre}</div>
                                    {it.cantidad_pendiente > 0 && (
                                      <div className="mt-1">
                                        {tieneDeficit ? (
                                          <span className="inline-flex items-center gap-1 bg-amber-50 text-amber-800 text-[10px] font-bold px-2 py-0.5 rounded-full border border-amber-200">
                                            ⏳ En espera de compra (Déficit sucursal: {Math.abs(stockActualSucursal)})
                                          </span>
                                        ) : (
                                          <span className="inline-flex items-center gap-1 bg-emerald-50 text-emerald-800 text-[10px] font-bold px-2 py-0.5 rounded-full border border-emerald-200">
                                            🟢 En bodega / stock (Listo para entrega)
                                          </span>
                                        )}
                                      </div>
                                    )}
                                  </td>
                                  <td className="py-2.5 px-3 text-center font-bold text-slate-700">{it.cantidad_total} uds</td>
                                  <td className="py-2.5 px-3 text-center font-bold text-emerald-700">{it.cantidad_entregada || 0} uds</td>
                                  <td className="py-2.5 px-3 text-right font-black">
                                    {it.cantidad_pendiente > 0 ? (
                                      <span className="text-amber-700 bg-amber-50 px-2 py-0.5 rounded-md border border-amber-200">
                                        {it.cantidad_pendiente} pendientes
                                      </span>
                                    ) : (
                                      <span className="text-emerald-600 flex items-center gap-1 justify-end">
                                        <Check size={13} /> Entregado
                                      </span>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    {/* HISTORIAL DE DESPACHOS REALIZADOS */}
                    {record.historial_despachos && record.historial_despachos.length > 0 && (
                      <div>
                        <h4 className="text-xs font-black uppercase text-slate-600 tracking-wider mb-2 flex items-center gap-1.5">
                          <History size={13} /> Historial de Entregas & Comprobantes Generados
                        </h4>
                        <div className="space-y-2">
                          {record.historial_despachos.map((desp, dIdx) => (
                            <div key={desp.id_despacho || dIdx} className="bg-white border border-slate-200 rounded-xl p-3 flex items-center justify-between gap-3 text-xs">
                              <div>
                                <span className="font-mono font-bold text-blue-950 block">
                                  {desp.id_despacho}
                                </span>
                                <p className="text-slate-500 text-[11px] mt-0.5">
                                  Entregado a: <strong>{desp.recibido_por}</strong> {desp.cedula_recibe ? `(Cédula: ${desp.cedula_recibe})` : ''} • Despachó: {desp.despachado_por}
                                </p>
                                <p className="text-[10px] text-slate-400">
                                  {desp.fecha ? formatDateTimeNI(desp.fecha) : '-'}
                                </p>
                              </div>

                              <button
                                onClick={() => setPrintModal({
                                  isOpen: true,
                                  record,
                                  despacho: desp
                                })}
                                className="bg-slate-100 hover:bg-blue-50 text-blue-900 border border-slate-200 px-3 py-1.5 rounded-lg font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
                              >
                                <Printer size={13} /> Reimprimir Orden
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <ModuleStatusBar
        variant="sticky"
        items={[
          {
            icon: Package,
            iconClass: 'text-amber-400 shrink-0',
            label: 'Piezas por Entregar',
            value: `${metrics.piezasPendientesTotal} uds`,
            valueClass: 'font-black text-amber-300'
          },
          {
            icon: Clock,
            iconClass: 'text-rose-400 shrink-0',
            label: 'Por Retirar',
            value: metrics.pendientesTotal,
            valueClass: 'font-black text-rose-300'
          },
          {
            icon: Truck,
            iconClass: 'text-sky-400 shrink-0',
            label: 'Parciales',
            value: metrics.parcialesTotal,
            valueClass: 'font-black text-sky-300'
          },
          {
            icon: CheckCircle2,
            iconClass: 'text-emerald-400 shrink-0',
            label: 'Liquidadas',
            value: metrics.completadosTotal,
            valueClass: 'font-black text-emerald-300'
          }
        ]}
        rightText={`${filteredRegistros.length} expedientes`}
      />

      {/* MODAL PARA PROCESAR DESPACHO / ENTREGA */}
      {despachoModal.isOpen && despachoModal.record && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full overflow-hidden shadow-2xl border border-slate-200 animate-in fade-in">
            <div className="p-4 bg-blue-950 text-white flex items-center justify-between">
              <div>
                <h3 className="font-black text-base">Generar Orden de Entrega</h3>
                <p className="text-[11px] text-blue-200 font-mono">
                  Expediente: {despachoModal.record.codigo_visible} • {despachoModal.record.cliente_nombre}
                </p>
              </div>
              <button
                onClick={() => setDespachoModal({ ...despachoModal, isOpen: false })}
                className="text-blue-200 hover:text-white p-1 cursor-pointer"
              >
                &times;
              </button>
            </div>

            <form onSubmit={handleConfirmDespacho} className="p-5 space-y-4">
              {/* TABLA DE CANTIDADES A ENTREGAR */}
              <div>
                <label className="block text-xs font-black uppercase text-slate-700 mb-2">
                  Indica las unidades que se entregan hoy al cliente:
                </label>
                <div className="border border-slate-200 rounded-xl overflow-hidden">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-100 text-slate-700 font-bold uppercase text-[10px]">
                      <tr>
                        <th className="py-2 px-3 text-left">Repuesto</th>
                        <th className="py-2 px-3 text-center">Pendiente</th>
                        <th className="py-2 px-3 text-center">A Entregar Hoy</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(despachoModal.record.items || []).filter(i => i.cantidad_pendiente > 0).map(item => (
                        <tr key={item.id_producto}>
                          <td className="py-2.5 px-3">
                            <span className="font-mono text-[10px] text-slate-400 font-bold block">{item.codigo_visible}</span>
                            <span className="font-bold text-slate-800">{item.nombre}</span>
                          </td>
                          <td className="py-2.5 px-3 text-center font-bold text-amber-700">
                            {item.cantidad_pendiente} uds
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            <input
                              type="text"
                              inputMode="decimal"
                              lang="en-US"
                              autoComplete="off"
                              value={despachoModal.itemsToDispatch[item.id_producto] ?? item.cantidad_pendiente}
                              onChange={(e) => {
                                const cleaned = sanitizeDecimalInput(e.target.value, 3);
                                const parsed = parseDecimalInput(cleaned);
                                const val = cleaned === '' || cleaned.endsWith('.')
                                  ? cleaned
                                  : Math.min(item.cantidad_pendiente, Math.max(0, Number.isFinite(parsed) ? parsed : 0));
                                setDespachoModal(prev => ({
                                  ...prev,
                                  itemsToDispatch: {
                                    ...prev.itemsToDispatch,
                                    [item.id_producto]: val
                                  }
                                }));
                              }}
                              className="w-16 p-1.5 text-center font-black border border-blue-300 rounded-lg outline-none focus:border-blue-600 bg-blue-50/50"
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* DATOS DE QUIEN RECIBE */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Persona que Retira *
                  </label>
                  <input
                    type="text"
                    required
                    value={despachoModal.recibidoPor}
                    onChange={(e) => setDespachoModal(prev => ({ ...prev, recibidoPor: e.target.value }))}
                    placeholder="Nombre completo"
                    className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs font-medium outline-none focus:border-blue-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Cédula / Identificación
                  </label>
                  <input
                    type="text"
                    value={despachoModal.cedulaRecibe}
                    onChange={(e) => setDespachoModal(prev => ({ ...prev, cedulaRecibe: e.target.value }))}
                    placeholder="Ej. 001-000000-0000A"
                    className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs font-medium outline-none focus:border-blue-600"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Despachado por (Personal de Taller) *
                </label>
                <input
                  type="text"
                  required
                  value={despachoModal.despachadoPor}
                  onChange={(e) => setDespachoModal(prev => ({ ...prev, despachadoPor: e.target.value }))}
                  className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-700 outline-none focus:border-blue-600 bg-slate-50"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Observaciones de Entrega
                </label>
                <input
                  type="text"
                  value={despachoModal.observaciones}
                  onChange={(e) => setDespachoModal(prev => ({ ...prev, observaciones: e.target.value }))}
                  placeholder="Ej. Se verificó estado de piezas con el cliente"
                  className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs font-medium outline-none focus:border-blue-600"
                />
              </div>

              <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setDespachoModal({ ...despachoModal, isOpen: false })}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-black px-5 py-2.5 rounded-xl text-xs flex items-center gap-1.5 shadow-md shadow-emerald-600/20 cursor-pointer"
                >
                  <CheckCircle2 size={16} /> {isSubmitting ? 'Procesando...' : 'Confirmar Entrega & Generar Orden'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL NUEVO REGISTRO MANUAL */}
      {newModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 overflow-hidden">
          <div className="bg-white rounded-3xl max-w-xl w-full overflow-hidden shadow-2xl border border-slate-200 animate-in fade-in flex flex-col max-h-[92vh]">
            <div className="p-4 bg-blue-950 text-white flex items-center justify-between shrink-0">
              <div>
                <h3 className="font-black text-base">Registrar Mercancía en Custodia</h3>
                <p className="text-[11px] text-blue-200">
                  Apartado o venta diferida de repuestos pendientes de retiro
                </p>
              </div>
              <button onClick={() => setNewModalOpen(false)} className="text-blue-200 hover:text-white p-1 cursor-pointer">
                &times;
              </button>
            </div>

            <form onSubmit={handleSaveNewRecord} className="p-5 space-y-4 overflow-y-auto flex-1">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Nombre del Cliente *</label>
                  <input
                    type="text"
                    required
                    value={newForm.cliente_nombre}
                    onChange={(e) => setNewForm(prev => ({ ...prev, cliente_nombre: e.target.value }))}
                    placeholder="Ej. Juan Pérez"
                    className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs font-medium outline-none focus:border-blue-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Teléfono</label>
                  <input
                    type="text"
                    value={newForm.cliente_telefono}
                    onChange={(e) => setNewForm(prev => ({ ...prev, cliente_telefono: e.target.value }))}
                    placeholder="Ej. 8888-8888"
                    className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs font-medium outline-none focus:border-blue-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Sucursal de Custodia</label>
                  <select
                    value={newForm.sucursal}
                    onChange={(e) => setNewForm(prev => ({ ...prev, sucursal: e.target.value }))}
                    className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold outline-none focus:border-blue-600"
                  >
                    {sucursales.map(s => (
                      <option key={s.id} value={s.id}>{s.nombre}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Factura / Ticket Ref.</label>
                  <input
                    type="text"
                    value={newForm.id_venta_origen}
                    onChange={(e) => setNewForm(prev => ({ ...prev, id_venta_origen: e.target.value }))}
                    placeholder="Ej. FAC-0001"
                    className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs font-mono outline-none focus:border-blue-600"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Motivo / Situación</label>
                <input
                  type="text"
                  value={newForm.motivo}
                  onChange={(e) => setNewForm(prev => ({ ...prev, motivo: e.target.value }))}
                  placeholder="Ej. Pagó en caja y vendrá con la moto a montarlas"
                  className="w-full border border-slate-200 rounded-xl px-3 py-2 text-xs font-medium outline-none focus:border-blue-600"
                />
              </div>

              {/* SELECCIONAR PRODUCTOS */}
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-2.5">
                <span className="text-xs font-black uppercase text-slate-700 block">
                  Agregar Repuestos al Expediente
                </span>
                <div className="flex gap-2">
                  <select
                    value={selectedProdToAdd}
                    onChange={(e) => setSelectedProdToAdd(e.target.value)}
                    className="flex-1 bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-medium outline-none focus:border-blue-600"
                  >
                    <option value="">-- Seleccionar repuesto --</option>
                    {productos.map(p => (
                      <option key={p.id} value={p.id}>
                        {p.codigo_visible ? `[${p.codigo_visible}] ` : ''}{p.name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    inputMode="decimal"
                    lang="en-US"
                    autoComplete="off"
                    value={cantToAdd}
                    onChange={(e) => setCantToAdd(sanitizeDecimalInput(e.target.value, 3))}
                    className="w-16 bg-white border border-slate-200 rounded-xl px-2 py-2 text-xs font-black text-center outline-none focus:border-blue-600"
                  />
                  <button
                    type="button"
                    onClick={handleAddItemToNewForm}
                    className="bg-blue-600 hover:bg-blue-700 text-white font-bold px-3 py-2 rounded-xl text-xs cursor-pointer"
                  >
                    Agregar
                  </button>
                </div>

                {/* Lista agregada */}
                {newForm.items.length > 0 && (
                  <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl bg-white overflow-hidden text-xs">
                    {newForm.items.map((it, idx) => (
                      <div key={idx} className="p-2.5 flex items-center justify-between">
                        <div>
                          <span className="font-mono text-[10px] text-blue-700 font-bold block">{it.codigo_visible}</span>
                          <span className="font-bold text-slate-800">{it.nombre}</span>
                        </div>
                        <div className="flex items-center gap-3">
                          <span className="font-black text-slate-900 bg-slate-100 px-2 py-0.5 rounded-md">
                            {it.cantidad} uds
                          </span>
                          <button
                            type="button"
                            onClick={() => setNewForm(prev => ({ ...prev, items: prev.items.filter((_, i) => i !== idx) }))}
                            className="text-red-500 hover:text-red-700 font-bold"
                          >
                            &times;
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setNewModalOpen(false)}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white font-black px-5 py-2.5 rounded-xl text-xs flex items-center gap-1.5 shadow-md shadow-blue-600/20 cursor-pointer"
                >
                  <Package size={16} /> {isSubmitting ? 'Guardando...' : 'Guardar Registro en Custodia'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* COMPROBANTE IMPRIMIBLE DE ENTREGA */}
      <DeliveryOrderPrinter
        isOpen={printModal.isOpen}
        onClose={() => setPrintModal({ isOpen: false, record: null, despacho: null })}
        record={printModal.record}
        despacho={printModal.despacho}
      />
    </div>
  );
}
