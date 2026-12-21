import React, { useState, useEffect } from 'react';
import { ref, onValue, set, push, update, remove, runTransaction } from 'firebase/database';
import { rtdb } from '../firebase';
import {
  Wallet, Search, DollarSign, CheckCircle2, AlertCircle, Plus, BookOpen, Edit2, Trash2, UserPlus, User
} from 'lucide-react';
import toast from 'react-hot-toast';
import { useAuth } from '../context/AuthContext';
import { useConfirm } from '../context/ConfirmContext';
import { logSystemAudit } from '../utils/integrityService';
import TokenizedSearchSelect from '../components/TokenizedSearchSelect';
import {
  getLocalDateKey, getOffsetDateKey, getDocBranch, matchesDateFilter, getPeriodLabel, formatSucursalLabel, formatDateNI
} from '../utils/dateUtils';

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
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filtroSucursal, setFiltroSucursal] = useState('Todas');
  const [filtroEstado, setFiltroEstado] = useState('Todos'); // 'Todos' | 'Pendiente' | 'Vencida' | 'Pagado'
  const [filtroOrigen, setFiltroOrigen] = useState('Todos'); // 'Todos' | 'sistema' | 'cuaderno'
  const [filtroPeriodo, setFiltroPeriodo] = useState('todo');
  const [fechaEspecifica, setFechaEspecifica] = useState(() => getLocalDateKey());
  const [fechaDesde, setFechaDesde] = useState(() => getOffsetDateKey(-6));
  const [fechaHasta, setFechaHasta] = useState(() => getLocalDateKey());

  // Modal de Abono
  const [abonoModal, setAbonoModal] = useState(null);
  const [montoAbono, setMontoAbono] = useState('');
  const [metodoPagoAbono, setMetodoPagoAbono] = useState('Efectivo');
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

    return () => { unsubSuc(); unsubClientes(); unsubCxc(); unsubVentas(); };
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

    try {
      const nowIso = new Date().toISOString();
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
          observacion: observacionAbono.trim() || ''
        });

        return currentData;
      });

      const docBranch = abonoModal.id_sucursal || abonoModal.sucursal || sucursalActiva || 'SUC-01';

      // Registrar ingreso en contabilidad (Flujo de Caja)
      const movRef = push(ref(rtdb, 'movimientos_contables'));
      await set(movRef, {
        fecha: nowIso,
        tipo: 'Ingreso',
        categoria: 'Cobro Cliente (CxC)',
        concepto: `Abono de cliente a ${abonoModal.es_saldo_inicial ? 'saldo cuaderno' : 'factura'} ${abonoModal.numero_factura || ''} (${clientesMap[abonoModal.id_cliente] || abonoModal.nombre_cliente || 'Cliente'})${observacionAbono.trim() ? ` - ${observacionAbono.trim()}` : ''}`,
        monto: monto,
        metodo_pago: metodoPagoAbono,
        id_referencia: abonoModal.id,
        numero_comprobante: abonoModal.numero_factura || '',
        sucursal: docBranch,
        usuario: user?.nombre_completo || 'Caja'
      });

      toast.success("Abono registrado con éxito");
      setAbonoModal(null);
      setMontoAbono('');
      setMetodoPagoAbono('Efectivo');
      setObservacionAbono('');
    } catch (error) {
      toast.error("Error al registrar abono: " + error.message);
    }
  };

  const dateFilterParams = {
    periodo: filtroPeriodo,
    fechaEspecifica,
    fechaDesde,
    fechaHasta
  };

  const filtered = cxcList.filter(c => {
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

  const pendientesFiltrados = filtered.filter(c => c.estado === 'Pendiente');
  const totalPendienteFiltrado = pendientesFiltrados.reduce((acc, curr) => acc + Number(curr.saldo_pendiente || 0), 0);
  const scopeLabel = `${formatSucursalLabel(filtroSucursal, sucursalesList)} • ${getPeriodLabel(dateFilterParams)}`;

  const getBranchBadge = (branchId) => {
    const found = sucursalesList.find(s => s.id === branchId);
    if (!found) return branchId;
    return found.codigo_visible ? `[${found.codigo_visible}] ${found.short || found.nombre || ''}` : (found.nombre || branchId);
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
        <div>
          <h1 className="text-2xl font-black text-gray-800 flex items-center gap-2">
            <Wallet className="text-amber-500" />
            Cuentas por Cobrar (CxC)
          </h1>
          <p className="text-gray-500 text-sm">Gestiona créditos de facturas POS y saldos iniciales de cuaderno por sucursal y período.</p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="bg-amber-100 px-4 py-2.5 rounded-xl flex items-center gap-3 shadow-sm border border-amber-200">
            <div className="bg-amber-500 p-2 rounded-lg text-white shrink-0">
              <DollarSign size={20} />
            </div>
            <div>
              <p className="text-xs text-amber-700 font-bold uppercase">
                Total por Cobrar ({pendientesFiltrados.length})
              </p>
              <p className="text-lg sm:text-xl font-black text-amber-900 break-words">
                C$ {totalPendienteFiltrado.toLocaleString('es-NI', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </p>
              <p className="text-[11px] text-amber-800/80 font-medium">{scopeLabel}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={openCreateManualModal}
            className="bg-amber-600 hover:bg-amber-700 text-white px-4 py-3 rounded-xl font-bold flex items-center gap-2 shadow-lg shadow-amber-200 transition-all active:scale-95 text-xs sm:text-sm cursor-pointer"
          >
            <BookOpen size={18} />
            + Registrar Cuenta / Cuaderno
          </button>
        </div>
      </div>

      <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
        <div className="p-4 border-b border-gray-100 bg-gray-50/50 flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <input
              type="text"
              placeholder="Buscar por cliente, folio, factura o detalle..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-10 pr-4 py-2 border border-gray-200 rounded-xl text-sm bg-white outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
            />
            <Search size={18} className="absolute left-3 top-2.5 text-gray-400" />
          </div>

          <div className="flex flex-wrap items-center gap-2 justify-end">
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

        <div className="overflow-x-auto custom-scrollbar">
          <table className="w-full text-left text-sm whitespace-nowrap">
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
        </div>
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
                    onChange={e => setMetodoPagoAbono(e.target.value)}
                    className="w-full border border-gray-200 p-2.5 rounded-xl outline-none focus:border-blue-500 text-sm font-semibold bg-white"
                  >
                    <option value="Efectivo">Efectivo</option>
                    <option value="Transferencia">Transferencia</option>
                    <option value="Tarjeta">Tarjeta</option>
                  </select>
                </div>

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
