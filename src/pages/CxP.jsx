import React, { useState, useEffect } from 'react';
import { ref, onValue, set, push, update, remove, runTransaction } from 'firebase/database';
import { rtdb } from '../firebase';
import {
  CreditCard, Search, DollarSign, CheckCircle2, AlertCircle, Plus, Building, BookOpen, Edit2, Trash2
} from 'lucide-react';
import toast from 'react-hot-toast';
import TokenizedSearchSelect from '../components/TokenizedSearchSelect';
import { useAuth } from '../context/AuthContext';
import { useConfirm } from '../context/ConfirmContext';
import {
  getLocalDateKey, getOffsetDateKey, getDocBranch, matchesDateFilter, getPeriodLabel, formatSucursalLabel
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

export default function CxP() {
  const { user, sucursalActiva } = useAuth();
  const { confirm } = useConfirm();
  const [cxpList, setCxpList] = useState([]);
  const [proveedoresMap, setProveedoresMap] = useState({});
  const [proveedoresList, setProveedoresList] = useState([]);
  const [sucursalesList, setSucursalesList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filtroSucursal, setFiltroSucursal] = useState('Todas');
  const [filtroEstado, setFiltroEstado] = useState('Todos');
  const [filtroOrigen, setFiltroOrigen] = useState('Todos'); // 'Todos' | 'sistema' | 'cuaderno'
  const [filtroPeriodo, setFiltroPeriodo] = useState('todo');
  const [fechaEspecifica, setFechaEspecifica] = useState(() => getLocalDateKey());
  const [fechaDesde, setFechaDesde] = useState(() => getOffsetDateKey(-6));
  const [fechaHasta, setFechaHasta] = useState(() => getLocalDateKey());

  // Modal Crear / Editar Deuda CxP o Saldo Inicial (Cuaderno)
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingCxp, setEditingCxp] = useState(null);
  const [saldoMirrorActive, setSaldoMirrorActive] = useState(true);
  const [showQuickProv, setShowQuickProv] = useState(false);
  const [quickProvForm, setQuickProvForm] = useState({ nombre: '', telefono: '' });
  const [savingBill, setSavingBill] = useState(false);
  const [formData, setFormData] = useState({
    origen: 'saldo_inicial_cuaderno',
    id_proveedor: '',
    numero_factura: '',
    concepto: '',
    fecha_emision: getLocalDateKey(),
    fecha_vencimiento: '',
    monto_total: '',
    saldo_pendiente: '',
    sucursal: sucursalActiva || 'SUC-01'
  });

  // Modal de Abono
  const [abonoModal, setAbonoModal] = useState(null);
  const [montoAbono, setMontoAbono] = useState('');
  const [metodoPagoAbono, setMetodoPagoAbono] = useState('Efectivo');
  const [comprobanteAbono, setComprobanteAbono] = useState('');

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

    const provRef = ref(rtdb, 'proveedores');
    const unsubProv = onValue(provRef, (snapshot) => {
      if (snapshot.exists()) {
        const map = {};
        const list = [];
        Object.keys(snapshot.val()).forEach(key => {
          map[key] = snapshot.val()[key].nombre;
          list.push({ id: key, ...snapshot.val()[key] });
        });
        list.sort((a, b) => (a.nombre || '').localeCompare(b.nombre || ''));
        setProveedoresMap(map);
        setProveedoresList(list);
      } else {
        setProveedoresMap({});
        setProveedoresList([]);
      }
    });

    const cxpRef = ref(rtdb, 'cxp');
    const unsubCxp = onValue(cxpRef, (snapshot) => {
      if (snapshot.exists()) {
        const val = snapshot.val();
        const parsed = Object.keys(val).map(key => ({ id: key, ...val[key] }));
        parsed.sort((a, b) => {
          if (a.estado === 'Pendiente' && b.estado === 'Pagado') return -1;
          if (a.estado === 'Pagado' && b.estado === 'Pendiente') return 1;
          return new Date(b.fecha_emision || 0) - new Date(a.fecha_emision || 0);
        });
        setCxpList(parsed);
      } else {
        setCxpList([]);
      }
      setLoading(false);
    });

    return () => { unsubSuc(); unsubProv(); unsubCxp(); };
  }, []);

  const openCreateModal = () => {
    setEditingCxp(null);
    setSaldoMirrorActive(true);
    setShowQuickProv(false);
    setQuickProvForm({ nombre: '', telefono: '' });
    setFormData({
      origen: 'saldo_inicial_cuaderno',
      id_proveedor: '',
      numero_factura: '',
      concepto: '',
      fecha_emision: getLocalDateKey(),
      fecha_vencimiento: '',
      monto_total: '',
      saldo_pendiente: '',
      sucursal: sucursalActiva || 'SUC-01'
    });
    setIsModalOpen(true);
  };

  const openEditModal = (cxp) => {
    setEditingCxp(cxp);
    setSaldoMirrorActive(false);
    setShowQuickProv(false);
    setQuickProvForm({ nombre: '', telefono: '' });
    setFormData({
      origen: cxp.es_saldo_inicial || cxp.origen === 'saldo_inicial_cuaderno' ? 'saldo_inicial_cuaderno' : 'manual',
      id_proveedor: cxp.id_proveedor || '',
      numero_factura: cxp.numero_factura || '',
      concepto: cxp.concepto || '',
      fecha_emision: toDateInputValue(cxp.fecha_emision) || getLocalDateKey(),
      fecha_vencimiento: toDateInputValue(cxp.fecha_vencimiento),
      monto_total: String(cxp.monto_total ?? ''),
      saldo_pendiente: String(cxp.saldo_pendiente ?? ''),
      sucursal: getDocBranch(cxp)
    });
    setIsModalOpen(true);
  };

  const handleQuickCreateProveedor = async () => {
    if (!quickProvForm.nombre.trim()) {
      return toast.error('Ingresa el nombre del proveedor');
    }
    try {
      const provRef = push(ref(rtdb, 'proveedores'));
      await set(provRef, {
        nombre: quickProvForm.nombre.trim(),
        telefono: quickProvForm.telefono.trim(),
        ruc: '',
        direccion: '',
        contacto: '',
        email: '',
        fecha_registro: new Date().toISOString()
      });
      setFormData(prev => ({ ...prev, id_proveedor: provRef.key }));
      setQuickProvForm({ nombre: '', telefono: '' });
      setShowQuickProv(false);
      toast.success('Proveedor creado y seleccionado');
    } catch (err) {
      toast.error('Error al crear proveedor: ' + err.message);
    }
  };

  const handleSaveBill = async (e) => {
    e.preventDefault();
    if (savingBill) return;
    if (!formData.id_proveedor) {
      return toast.error("Selecciona o crea un proveedor");
    }
    const montoTotal = Number(formData.monto_total);
    const saldoPend = Number(formData.saldo_pendiente);
    if (!montoTotal || montoTotal <= 0) {
      return toast.error("El monto original debe ser mayor a 0");
    }
    if (Number.isNaN(saldoPend) || saldoPend < 0 || saldoPend > montoTotal) {
      return toast.error("El saldo pendiente debe estar entre 0 y el monto original");
    }

    setSavingBill(true);
    try {
      const esSaldoInicial = formData.origen === 'saldo_inicial_cuaderno';
      const folio = formData.numero_factura.trim()
        || (esSaldoInicial
          ? `CUAD-CXP-${Date.now().toString().slice(-4)}`
          : `MAN-CXP-${Date.now().toString().slice(-4)}`);

      const payload = {
        id_proveedor: formData.id_proveedor,
        numero_factura: folio,
        concepto: formData.concepto.trim() || (esSaldoInicial ? 'Saldo inicial trasladado de cuaderno' : 'Cuenta por pagar manual'),
        fecha_emision: toLocalNoonIso(formData.fecha_emision),
        fecha_vencimiento: formData.fecha_vencimiento ? toLocalNoonIso(formData.fecha_vencimiento) : '',
        monto_total: montoTotal,
        saldo_pendiente: saldoPend,
        sucursal: formData.sucursal || sucursalActiva || 'SUC-01',
        estado: saldoPend <= 0 ? 'Pagado' : 'Pendiente',
        origen: formData.origen,
        es_saldo_inicial: esSaldoInicial,
        es_manual: true
      };

      if (editingCxp) {
        await update(ref(rtdb, `cxp/${editingCxp.id}`), {
          ...payload,
          actualizado_por: user?.nombre_completo || 'Administración',
          fecha_actualizacion: new Date().toISOString()
        });
        toast.success("Cuenta por pagar actualizada");
      } else {
        const cxpRef = push(ref(rtdb, 'cxp'));
        await set(cxpRef, {
          ...payload,
          creado_por: user?.nombre_completo || 'Administración',
          fecha_registro: new Date().toISOString()
        });
        toast.success("Deuda del cuaderno / saldo inicial registrada sin alterar inventario");
      }

      setIsModalOpen(false);
      setEditingCxp(null);
    } catch (error) {
      toast.error('Error al guardar: ' + error.message);
    } finally {
      setSavingBill(false);
    }
  };

  const handleDeleteManualCxp = async (cxp) => {
    const ok = await confirm({
      title: '¿Eliminar Cuenta por Pagar?',
      message: `¿Seguro que deseas eliminar "${cxp.numero_factura}" (${proveedoresMap[cxp.id_proveedor] || 'Proveedor'}) por C$ ${Number(cxp.saldo_pendiente || 0).toFixed(2)}?`,
      confirmText: 'Sí, Eliminar',
      cancelText: 'Cancelar',
      isDanger: true
    });
    if (!ok) return;
    try {
      await remove(ref(rtdb, `cxp/${cxp.id}`));
      toast.success('Registro eliminado correctamente');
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
      const cxpRef = ref(rtdb, `cxp/${abonoModal.id}`);

      await runTransaction(cxpRef, (currentData) => {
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
          comprobante: comprobanteAbono.trim() || 'N/A'
        });

        return currentData;
      });

      const docBranch = abonoModal.id_sucursal || abonoModal.sucursal || sucursalActiva || 'SUC-01';

      // Registrar egreso en contabilidad
      const movRef = push(ref(rtdb, 'movimientos_contables'));
      await set(movRef, {
        fecha: nowIso,
        tipo: 'Egreso',
        categoria: 'Pago a Proveedor (CxP)',
        concepto: `Abono a ${abonoModal.es_saldo_inicial ? 'saldo cuaderno' : 'factura'} ${abonoModal.numero_factura || ''} (${proveedoresMap[abonoModal.id_proveedor] || 'Proveedor'})`,
        monto: monto,
        metodo_pago: metodoPagoAbono,
        id_referencia: abonoModal.id,
        numero_comprobante: comprobanteAbono.trim() || abonoModal.numero_factura || '',
        beneficiario: proveedoresMap[abonoModal.id_proveedor] || 'Proveedor',
        sucursal: docBranch,
        usuario: user?.nombre_completo || 'Administración'
      });

      toast.success("Pago a proveedor registrado con éxito");
      setAbonoModal(null);
      setMontoAbono('');
      setMetodoPagoAbono('Efectivo');
      setComprobanteAbono('');
    } catch (error) {
      toast.error("Error al registrar pago: " + error.message);
    }
  };

  const dateFilterParams = {
    periodo: filtroPeriodo,
    fechaEspecifica,
    fechaDesde,
    fechaHasta
  };

  const filtered = cxpList.filter(c => {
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
    const nombreProv = proveedoresMap[c.id_proveedor] || '';
    return nombreProv.toLowerCase().includes(s) ||
           (c.numero_factura && c.numero_factura.toLowerCase().includes(s)) ||
           (c.concepto && c.concepto.toLowerCase().includes(s));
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
            <CreditCard className="text-rose-500" />
            Cuentas por Pagar (CxP)
          </h1>
          <p className="text-gray-500 text-sm">Controla facturas de compra y saldos iniciales de cuaderno con proveedores por sucursal y período.</p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="bg-rose-100 px-4 py-2.5 rounded-xl flex items-center gap-3 shadow-sm border border-rose-200">
            <div className="bg-rose-500 p-2 rounded-lg text-white shrink-0">
              <DollarSign size={20} />
            </div>
            <div>
              <p className="text-xs text-rose-700 font-bold uppercase">
                Deuda Total ({pendientesFiltrados.length})
              </p>
              <p className="text-lg sm:text-xl font-black text-rose-900 break-words">
                C$ {totalPendienteFiltrado.toLocaleString('es-NI', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </p>
              <p className="text-[11px] text-rose-800/80 font-medium">{scopeLabel}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={openCreateModal}
            className="bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-3 rounded-xl font-bold flex items-center gap-2 shadow-lg shadow-indigo-200 transition-all active:scale-95 text-xs sm:text-sm cursor-pointer"
          >
            <BookOpen size={18} />
            + Registrar Deuda / Cuaderno
          </button>
        </div>
      </div>

      <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
        <div className="p-4 border-b border-gray-100 bg-gray-50/50 flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <input
              type="text"
              placeholder="Buscar por proveedor, folio, factura o detalle..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-10 pr-4 py-2 border border-gray-200 rounded-xl text-sm bg-white outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500"
            />
            <Search size={18} className="absolute left-3 top-2.5 text-gray-400" />
          </div>

          <div className="flex flex-wrap items-center gap-2 justify-end">
            <select
              value={filtroSucursal}
              onChange={(e) => setFiltroSucursal(e.target.value)}
              className="border border-gray-200 bg-white px-3 py-2 rounded-xl text-xs font-bold text-gray-700 outline-none focus:ring-2 focus:ring-indigo-400"
            >
              <option value="Todas">Todas las Sucursales</option>
              {sucursalesList.map(s => (
                <option key={s.id} value={s.id}>{formatSucursalLabel(s.id, sucursalesList)}</option>
              ))}
            </select>

            <select
              value={filtroOrigen}
              onChange={(e) => setFiltroOrigen(e.target.value)}
              className="border border-gray-200 bg-white px-3 py-2 rounded-xl text-xs font-bold text-gray-700 outline-none focus:ring-2 focus:ring-indigo-400"
            >
              <option value="Todos">Todos los Orígenes</option>
              <option value="cuaderno">Solo Cuaderno / Iniciales</option>
              <option value="sistema">Solo Compras del Sistema</option>
            </select>

            <select
              value={filtroEstado}
              onChange={(e) => setFiltroEstado(e.target.value)}
              className="border border-gray-200 bg-white px-3 py-2 rounded-xl text-xs font-bold text-gray-700 outline-none focus:ring-2 focus:ring-indigo-400"
            >
              <option value="Todos">Todos los Estados</option>
              <option value="Pendiente">Pendientes</option>
              <option value="Vencida">Vencidas</option>
              <option value="Pagado">Pagadas</option>
            </select>

            <select
              value={filtroPeriodo}
              onChange={(e) => setFiltroPeriodo(e.target.value)}
              className="border border-gray-200 bg-white px-3 py-2 rounded-xl text-xs font-bold text-gray-700 outline-none focus:ring-2 focus:ring-indigo-400"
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
                <th className="p-4">Proveedor / Detalle</th>
                <th className="p-4">Sucursal</th>
                <th className="p-4">Fechas</th>
                <th className="p-4 text-right">Monto Original</th>
                <th className="p-4 text-right">Saldo Deudor</th>
                <th className="p-4 text-center">Estado</th>
                <th className="p-4 text-center">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading ? (
                <tr><td colSpan="8" className="p-8 text-center text-gray-400">Cargando cuentas...</td></tr>
              ) : filtered.length === 0 ? (
                <tr><td colSpan="8" className="p-8 text-center text-gray-400">No hay deudas registradas con estos filtros.</td></tr>
              ) : (
                filtered.map(cxp => {
                  const isVencida = cxp.fecha_vencimiento && new Date(cxp.fecha_vencimiento) < new Date() && cxp.estado === 'Pendiente';
                  const branchId = getDocBranch(cxp);
                  const isManual = Boolean(cxp.es_manual || cxp.es_saldo_inicial || cxp.origen === 'saldo_inicial_cuaderno' || cxp.origen === 'manual');
                  const isCuaderno = Boolean(cxp.es_saldo_inicial || cxp.origen === 'saldo_inicial_cuaderno');

                  return (
                    <tr key={cxp.id} className="hover:bg-gray-50 transition-colors">
                      <td className="p-4">
                        <div className="font-mono font-bold text-gray-700">{cxp.numero_factura}</div>
                        {isCuaderno ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200 px-1.5 py-0.5 rounded mt-0.5">
                            <BookOpen size={10} /> Cuaderno / Inicial
                          </span>
                        ) : isManual ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold bg-indigo-100 text-indigo-800 px-1.5 py-0.5 rounded mt-0.5">
                            Registro Manual
                          </span>
                        ) : null}
                      </td>
                      <td className="p-4 whitespace-normal min-w-[200px] max-w-[280px]">
                        <div className="font-bold text-gray-800">{proveedoresMap[cxp.id_proveedor] || 'Desconocido'}</div>
                        {cxp.concepto && (
                          <div className="text-[11px] text-gray-500 mt-0.5 leading-snug">{cxp.concepto}</div>
                        )}
                      </td>
                      <td className="p-4">
                        <span className="bg-gray-100 text-gray-700 font-semibold px-2 py-0.5 rounded text-xs">
                          {getBranchBadge(branchId)}
                        </span>
                      </td>
                      <td className="p-4">
                        <div className="text-gray-700 text-xs">Emi: {cxp.fecha_emision ? new Date(cxp.fecha_emision).toLocaleDateString() : '-'}</div>
                        <div className={`text-xs mt-0.5 font-bold ${isVencida ? 'text-red-500' : 'text-gray-500'}`}>
                          {cxp.fecha_vencimiento ? `Ven: ${new Date(cxp.fecha_vencimiento).toLocaleDateString()}` : 'Sin vencimiento'}
                        </div>
                      </td>
                      <td className="p-4 text-right text-gray-600 font-medium">C$ {Number(cxp.monto_total || 0).toFixed(2)}</td>
                      <td className="p-4 text-right font-black text-rose-600 text-base">C$ {Number(cxp.saldo_pendiente || 0).toFixed(2)}</td>
                      <td className="p-4 text-center">
                        {cxp.estado === 'Pagado' ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-bold text-xs bg-green-100 text-green-700">
                            <CheckCircle2 size={14} /> Pagado
                          </span>
                        ) : isVencida ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-bold text-xs bg-red-100 text-red-700">
                            <AlertCircle size={14} /> Vencida
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-bold text-xs bg-rose-100 text-rose-700">
                            Pendiente
                          </span>
                        )}
                      </td>
                      <td className="p-4 text-center">
                        <div className="inline-flex items-center gap-1.5">
                          {cxp.estado === 'Pendiente' && (
                            <button
                              onClick={() => {
                                setAbonoModal(cxp);
                                setMontoAbono(cxp.saldo_pendiente);
                                setMetodoPagoAbono('Efectivo');
                                setComprobanteAbono('');
                              }}
                              className="bg-indigo-100 hover:bg-indigo-200 text-indigo-700 px-3 py-1.5 rounded-lg font-bold text-xs transition-colors cursor-pointer"
                            >
                              Pagar
                            </button>
                          )}
                          {isManual && (
                            <>
                              <button
                                type="button"
                                onClick={() => openEditModal(cxp)}
                                className="p-1.5 text-gray-500 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg transition-colors cursor-pointer"
                                title="Editar registro de cuaderno / manual"
                              >
                                <Edit2 size={15} />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteManualCxp(cxp)}
                                className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                                title="Eliminar registro manual"
                              >
                                <Trash2 size={15} />
                              </button>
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

      {/* Modal Crear / Editar Factura o Saldo Inicial (Cuaderno) CxP */}
      {isModalOpen && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-2 sm:p-4 backdrop-blur-sm animate-in fade-in duration-200 overflow-hidden">
          <div className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-lg shadow-2xl overflow-hidden flex flex-col max-h-[92vh] animate-in zoom-in-95 duration-200">
            <div className="p-4 sm:p-5 border-b border-gray-100 flex justify-between items-center bg-indigo-50/70 shrink-0">
              <div className="flex items-center gap-2">
                <BookOpen className="text-indigo-600" size={20} />
                <h2 className="text-base sm:text-lg font-black text-gray-800">
                  {editingCxp ? 'Editar Cuenta por Pagar' : 'Registrar Deuda / Saldo Inicial (Cuaderno)'}
                </h2>
              </div>
              <button onClick={() => setIsModalOpen(false)} className="text-gray-400 hover:text-gray-600 font-bold text-xl leading-none">&times;</button>
            </div>

            <form onSubmit={handleSaveBill} className="flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="p-4 sm:p-6 space-y-4 overflow-y-auto flex-1">
                <div className="bg-indigo-50 border border-indigo-200 text-indigo-900 rounded-xl p-3 text-xs leading-relaxed">
                  <strong>Para deudas anteriores o de cuaderno:</strong> registra directamente la deuda pendiente con el proveedor <strong>sin ingresar inventario ni crear compras nuevas</strong>. Sus futuros pagos saldrán de Contabilidad cuando los abones.
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-700 uppercase mb-1.5">Tipo de Registro</label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setFormData(prev => ({ ...prev, origen: 'saldo_inicial_cuaderno' }))}
                      className={`p-2.5 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                        formData.origen === 'saldo_inicial_cuaderno'
                          ? 'bg-amber-100 border-amber-400 text-amber-900'
                          : 'bg-gray-50 border-gray-200 text-gray-600 hover:bg-gray-100'
                      }`}
                    >
                      <BookOpen size={14} /> Saldo Inicial / Cuaderno
                    </button>
                    <button
                      type="button"
                      onClick={() => setFormData(prev => ({ ...prev, origen: 'manual' }))}
                      className={`p-2.5 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                        formData.origen === 'manual'
                          ? 'bg-indigo-100 border-indigo-400 text-indigo-900'
                          : 'bg-gray-50 border-gray-200 text-gray-600 hover:bg-gray-100'
                      }`}
                    >
                      <Plus size={14} /> Factura Manual Directa
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-700 uppercase mb-1">Sucursal *</label>
                  <select
                    value={formData.sucursal}
                    onChange={e => setFormData({ ...formData, sucursal: e.target.value })}
                    className="w-full border border-gray-200 p-2.5 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500 text-sm font-semibold bg-white"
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

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-bold text-gray-700 uppercase">Proveedor *</label>
                    <button
                      type="button"
                      onClick={() => setShowQuickProv(v => !v)}
                      className="text-xs font-bold text-indigo-600 hover:text-indigo-800 flex items-center gap-1 cursor-pointer"
                    >
                      <Plus size={13} /> {showQuickProv ? 'Cancelar nuevo proveedor' : '+ Nuevo Proveedor'}
                    </button>
                  </div>

                  {showQuickProv ? (
                    <div className="bg-indigo-50/70 border border-indigo-200 rounded-xl p-3 space-y-2.5">
                      <p className="text-[11px] font-bold text-indigo-900">Crear proveedor rápido (se guardará en el catálogo):</p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input
                          type="text"
                          placeholder="Nombre del proveedor *"
                          value={quickProvForm.nombre}
                          onChange={e => setQuickProvForm(prev => ({ ...prev, nombre: e.target.value }))}
                          className="border border-indigo-200 bg-white p-2 rounded-lg text-xs font-semibold outline-none focus:border-indigo-500"
                        />
                        <input
                          type="text"
                          placeholder="Teléfono (opcional)"
                          value={quickProvForm.telefono}
                          onChange={e => setQuickProvForm(prev => ({ ...prev, telefono: e.target.value }))}
                          className="border border-indigo-200 bg-white p-2 rounded-lg text-xs font-semibold outline-none focus:border-indigo-500"
                        />
                      </div>
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={handleQuickCreateProveedor}
                          className="bg-indigo-600 hover:bg-indigo-700 text-white px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer"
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
                      value={formData.id_proveedor}
                      onChange={selected => setFormData({ ...formData, id_proveedor: selected ? (selected.id || selected.value) : '' })}
                      placeholder="Buscar proveedor por nombre, RUC o teléfono..."
                      icon={Building}
                    />
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-gray-700 uppercase mb-1">No. Factura / Ref. Cuaderno</label>
                    <input
                      type="text"
                      value={formData.numero_factura}
                      onChange={e => setFormData({ ...formData, numero_factura: e.target.value })}
                      className="w-full border border-gray-200 p-2.5 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500 text-sm font-mono"
                      placeholder="Opcional (ej: F-10203)"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-gray-700 uppercase mb-1">Concepto / Detalle</label>
                    <input
                      type="text"
                      value={formData.concepto}
                      onChange={e => setFormData({ ...formData, concepto: e.target.value })}
                      className="w-full border border-gray-200 p-2.5 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500 text-sm"
                      placeholder="Ej. Saldo viejo de repuestos"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-gray-700 uppercase mb-1">Monto Original (C$) *</label>
                    <input
                      required
                      type="number"
                      step="0.01"
                      min="0.01"
                      value={formData.monto_total}
                      onChange={e => {
                        const val = e.target.value;
                        setFormData(prev => ({
                          ...prev,
                          monto_total: val,
                          saldo_pendiente: saldoMirrorActive ? val : prev.saldo_pendiente
                        }));
                      }}
                      placeholder="0.00"
                      className="w-full border border-gray-200 p-2.5 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500 text-base font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-gray-700 uppercase mb-1">Saldo Pendiente Actual (C$) *</label>
                    <input
                      required
                      type="number"
                      step="0.01"
                      min="0"
                      max={formData.monto_total || undefined}
                      value={formData.saldo_pendiente}
                      onChange={e => {
                        setSaldoMirrorActive(false);
                        setFormData(prev => ({ ...prev, saldo_pendiente: e.target.value }));
                      }}
                      placeholder="Lo que se debe hoy"
                      className="w-full border border-rose-300 bg-rose-50/40 p-2.5 rounded-xl outline-none focus:ring-2 focus:ring-rose-500 text-base font-black text-rose-700"
                    />
                    <p className="text-[10px] text-gray-400 mt-1">Si ya hiciste abonos en cuaderno, ingresa solo el saldo pendiente actual.</p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-gray-700 uppercase mb-1">Fecha Emisión</label>
                    <input
                      type="date"
                      value={formData.fecha_emision}
                      onChange={e => setFormData({ ...formData, fecha_emision: e.target.value })}
                      className="w-full border border-gray-200 p-2.5 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-gray-700 uppercase mb-1">Fecha Vencimiento (Opcional)</label>
                    <input
                      type="date"
                      value={formData.fecha_vencimiento}
                      onChange={e => setFormData({ ...formData, fecha_vencimiento: e.target.value })}
                      className="w-full border border-gray-200 p-2.5 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500 text-sm"
                    />
                  </div>
                </div>
              </div>

              <div className="p-3 sm:p-4 bg-gray-50 border-t border-gray-100 flex justify-end gap-3 shrink-0">
                <button type="button" onClick={() => setIsModalOpen(false)} className="px-4 py-2.5 rounded-xl text-gray-600 font-medium hover:bg-gray-100 transition-colors text-sm">Cancelar</button>
                <button
                  type="submit"
                  disabled={savingBill}
                  className="bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white px-6 py-2.5 rounded-xl font-bold shadow-md shadow-indigo-200 transition-all active:scale-95 text-sm cursor-pointer"
                >
                  {savingBill ? 'Guardando...' : editingCxp ? 'Guardar Cambios' : 'Registrar Deuda'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Abono */}
      {abonoModal && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-2 sm:p-4 backdrop-blur-sm animate-in fade-in duration-200 overflow-hidden">
          <div className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-sm shadow-2xl overflow-hidden flex flex-col max-h-[92vh] animate-in zoom-in-95 duration-200">
            <div className="p-4 sm:p-5 border-b border-gray-100 flex justify-between items-center bg-gray-50/80 shrink-0">
              <h2 className="text-base sm:text-lg font-bold text-gray-800">Registrar Pago a Proveedor</h2>
              <button onClick={() => setAbonoModal(null)} className="text-gray-400 hover:text-gray-600 font-bold text-xl leading-none">&times;</button>
            </div>

            <form onSubmit={handleAbonar} className="flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="p-4 sm:p-6 space-y-4 overflow-y-auto flex-1">
                <div className="bg-rose-50 p-3 rounded-xl border border-rose-100 mb-2">
                  <p className="text-xs text-rose-600 font-bold uppercase mb-1">Saldo Deudor Actual</p>
                  <p className="text-2xl font-black text-rose-700">C$ {Number(abonoModal.saldo_pendiente || 0).toFixed(2)}</p>
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-700 uppercase mb-1">Monto a Pagar (C$)</label>
                  <input
                    required
                    type="number"
                    step="0.01"
                    min="0.01"
                    max={abonoModal.saldo_pendiente}
                    value={montoAbono}
                    onChange={e => setMontoAbono(e.target.value)}
                    className="w-full border-2 border-gray-200 p-2.5 rounded-xl outline-none focus:border-indigo-500 text-lg font-bold text-center"
                    autoFocus
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-700 uppercase mb-1">Método de Pago</label>
                  <select
                    value={metodoPagoAbono}
                    onChange={e => setMetodoPagoAbono(e.target.value)}
                    className="w-full border border-gray-200 p-2.5 rounded-xl outline-none focus:border-indigo-500 text-sm font-semibold bg-white"
                  >
                    <option value="Efectivo">Efectivo</option>
                    <option value="Transferencia">Transferencia</option>
                    <option value="Tarjeta">Tarjeta</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-700 uppercase mb-1">Comprobante / Nota (Opcional)</label>
                  <input
                    type="text"
                    value={comprobanteAbono}
                    onChange={e => setComprobanteAbono(e.target.value)}
                    placeholder="Ej. Recibo o ref. bancaria"
                    className="w-full border border-gray-200 p-2.5 rounded-xl outline-none focus:border-indigo-500 text-sm"
                  />
                </div>
              </div>

              <div className="p-3 sm:p-4 bg-gray-50 border-t border-gray-100 flex justify-end gap-3 shrink-0">
                <button type="button" onClick={() => setAbonoModal(null)} className="px-4 py-2 rounded-xl text-gray-600 font-medium hover:bg-gray-100 text-sm">Cancelar</button>
                <button type="submit" className="bg-indigo-600 hover:bg-indigo-700 text-white px-6 py-2 rounded-xl font-bold shadow-md shadow-indigo-200 active:scale-95 transition-all text-sm">Confirmar Pago</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
