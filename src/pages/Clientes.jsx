import React, { useState, useEffect, useMemo, useRef } from 'react';
import { sanitizeDecimalInput } from '../utils/numberUtils';
import { ref, onValue, set, update, push, remove } from 'firebase/database';
import { useReactToPrint } from 'react-to-print';
import { rtdb } from '../firebase';
import {
  Users, Plus, Edit2, Trash2, Search, Phone, FileText, CreditCard, Percent,
  ShieldCheck, Gift, CheckSquare, UserCheck, GitMerge, X, Wallet, Printer,
  Receipt, CheckCircle2, AlertCircle, Clock, BookOpen
} from 'lucide-react';
import toast from 'react-hot-toast';
import { validateClienteDeletion, buildClienteMergePlan, executeClienteMerge, logSystemAudit } from '../utils/integrityService';
import { useAuth } from '../context/AuthContext';
import { can } from '../utils/routePermissions';
import TokenizedSearchSelect from '../components/TokenizedSearchSelect';
import { useConfirm } from '../context/ConfirmContext';
import { findMatchingEmployeeForClient, normPersonText } from '../utils/clientEmployeeMatch';
import { formatDateNI, formatDateTimeNI, formatSucursalShort, getDocBranch } from '../utils/dateUtils';
import ModuleStatusBar from '../components/ui/ModuleStatusBar';

const defaultMetodosDescuento = {
  Efectivo: true,
  Transferencia: true,
  Tarjeta: false,
  'Crédito': false
};

export default function Clientes() {
  const { confirm } = useConfirm();
  const { user } = useAuth();
  const canMerge = can(user, 'clientes.unificar');
  const canEditCli = can(user, 'clientes.crear_editar');
  const canDelCli = can(user, 'clientes.eliminar');
  const [mergeSource, setMergeSource] = useState(null);
  const [mergeTarget, setMergeTarget] = useState(null);
  const [mergePlan, setMergePlan] = useState(null);
  const [mergeBusy, setMergeBusy] = useState(false);
  const [clientes, setClientes] = useState([]);
  const [empleados, setEmpleados] = useState([]);
  const [cxcList, setCxcList] = useState([]);
  const [ventasList, setVentasList] = useState([]);
  const [deudasEmpList, setDeudasEmpList] = useState([]);
  const [sucursalesList, setSucursalesList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filterTipo, setFilterTipo] = useState('todos');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [selectedClienteObj, setSelectedClienteObj] = useState(null);
  const [modalTab, setModalTab] = useState('datos'); // 'datos' | 'estado_cuenta'
  const [statementFilter, setStatementFilter] = useState('pendientes'); // 'pendientes' | 'todas' | 'pagadas'
  const statementPrintRef = useRef();
  const handlePrintStatement = useReactToPrint({
    contentRef: statementPrintRef,
    documentTitle: `Estado_Cuenta_${(selectedClienteObj?.nombre || 'Cliente').replace(/\s+/g, '_')}`,
    pageStyle: `@page { size: letter portrait; margin: 12mm; } @media print { body { -webkit-print-color-adjust: exact; } .no-print { display: none !important; } }`
  });
  const [formData, setFormData] = useState({
    nombre: '', 
    cedula: '', 
    telefono1: '', 
    telefono2: '', 
    direccion: '', 
    limite_credito: 0,
    credito_habilitado: false,
    descuento_fijo: 0,
    descuento_metodos: { ...defaultMetodosDescuento },
    regalia_observacion: '',
    tipo_cliente: 'Regular'
  });

  useEffect(() => {
    const timer = setTimeout(() => setLoading(false), 3000);
    const listRef = ref(rtdb, 'clientes');
    const unsub = onValue(listRef, (snapshot) => {
      if (snapshot.exists()) {
        const val = snapshot.val();
        const parsed = Object.keys(val).map(key => ({ id: key, ...val[key] }));
        setClientes(parsed);
      } else {
        setClientes([]);
      }
      setLoading(false);
    }, () => setLoading(false));

    const unsubUsr = onValue(ref(rtdb, 'usuarios'), (snapshot) => {
      if (snapshot.exists()) {
        const val = snapshot.val();
        const activeEmps = Object.keys(val)
          .map(key => ({ id: key, ...val[key] }))
          .filter(u => u.estado === 'Activo');
        setEmpleados(activeEmps);
      } else {
        setEmpleados([]);
      }
    });

    const unsubCxc = onValue(ref(rtdb, 'cxc'), (snapshot) => {
      if (snapshot.exists()) {
        setCxcList(Object.entries(snapshot.val()).map(([id, v]) => ({ id, ...v })));
      } else {
        setCxcList([]);
      }
    });

    const unsubVen = onValue(ref(rtdb, 'ventas'), (snapshot) => {
      if (snapshot.exists()) {
        setVentasList(Object.entries(snapshot.val()).map(([id, v]) => ({ id, ...v })));
      } else {
        setVentasList([]);
      }
    });

    const unsubDeudas = onValue(ref(rtdb, 'deudas_empleados'), (snapshot) => {
      if (snapshot.exists()) {
        setDeudasEmpList(Object.entries(snapshot.val()).map(([id, v]) => ({ id, ...v })));
      } else {
        setDeudasEmpList([]);
      }
    });

    const unsubSuc = onValue(ref(rtdb, 'configuracion/sucursales'), (snapshot) => {
      if (snapshot.exists()) {
        setSucursalesList(Object.entries(snapshot.val()).map(([id, v]) => ({ id, ...v })));
      } else {
        setSucursalesList([]);
      }
    });

    return () => {
      clearTimeout(timer);
      unsub();
      unsubUsr();
      unsubCxc();
      unsubVen();
      unsubDeudas();
      unsubSuc();
    };
  }, []);

  const handleOpenModal = (item = null, initialTab = 'datos') => {
    setSelectedClienteObj(item || null);
    setStatementFilter('pendientes');
    if (item) {
      setEditingId(item._isVirtualEmpleado ? null : item.id);
      setModalTab(item._isVirtualEmpleado ? 'estado_cuenta' : initialTab);
      setFormData({
        nombre: item.nombre || '',
        cedula: item.cedula || '',
        telefono1: item.telefono1 || '',
        telefono2: item.telefono2 || '',
        direccion: item.direccion || '',
        limite_credito: item.limite_credito || 0,
        credito_habilitado: !!item.credito_habilitado,
        descuento_fijo: item.descuento_fijo || 0,
        descuento_metodos: item.descuento_metodos || { ...defaultMetodosDescuento },
        regalia_observacion: item.regalia_observacion || '',
        tipo_cliente: item.tipo_cliente || 'Regular'
      });
    } else {
      setEditingId(null);
      setModalTab('datos');
      setFormData({
        nombre: '',
        cedula: '',
        telefono1: '',
        telefono2: '',
        direccion: '',
        limite_credito: 0,
        credito_habilitado: false,
        descuento_fijo: 0,
        descuento_metodos: { ...defaultMetodosDescuento },
        regalia_observacion: '',
        tipo_cliente: 'Regular'
      });
    }
    setIsModalOpen(true);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (isSubmitting) return;
    if (!formData.nombre.trim()) return toast.error("El nombre es requerido");

    if (!editingId) {
      const matchedEmp = findMatchingEmployeeForClient(
        { nombre: formData.nombre, cedula: formData.cedula },
        empleados
      );
      if (matchedEmp) {
        toast.error(
          `"${matchedEmp.nombre_completo}" ya está registrado como empleado en RRHH y aparece automáticamente en esta lista. No es necesario duplicarlo.`,
          { duration: 5500 }
        );
        return;
      }
    }

    const limiteNum = Number(formData.limite_credito);
    const descNum = Number(formData.descuento_fijo);
    if (isNaN(limiteNum) || limiteNum < 0) {
      return toast.error('El límite de crédito no puede ser negativo');
    }
    if (isNaN(descNum) || descNum < 0 || descNum > 100) {
      return toast.error('El descuento fijo debe estar entre 0% y 100%');
    }
    if (formData.credito_habilitado && limiteNum === 0) {
      toast('Aviso: el crédito quedó habilitado con límite C$ 0.00.', { icon: '⚠️' });
    }

    setIsSubmitting(true);
    try {
      const itemRef = editingId ? ref(rtdb, `clientes/${editingId}`) : push(ref(rtdb, 'clientes'));
      const targetId = editingId || itemRef.key;
      
      const payload = {
        nombre: formData.nombre.trim(),
        cedula: formData.cedula.trim(),
        telefono1: formData.telefono1.trim(),
        telefono2: formData.telefono2.trim(),
        direccion: formData.direccion.trim(),
        limite_credito: Math.max(0, Number(formData.limite_credito) || 0),
        credito_habilitado: Boolean(formData.credito_habilitado),
        descuento_fijo: Math.min(100, Math.max(0, Number(formData.descuento_fijo) || 0)),
        descuento_metodos: formData.descuento_metodos || { ...defaultMetodosDescuento },
        regalia_observacion: formData.regalia_observacion.trim(),
        tipo_cliente: formData.tipo_cliente,
        fecha_registro: editingId ? undefined : new Date().toISOString()
      };

      if (editingId) delete payload.fecha_registro;

      if (!editingId) {
        await set(itemRef, payload);
      } else {
        await update(itemRef, payload);
      }

      logSystemAudit({
        modulo: 'Clientes',
        accion: editingId ? 'EDITAR_CLIENTE' : 'CREAR_CLIENTE',
        entidadId: targetId,
        referencia: payload.nombre,
        sucursal: user?.id_sucursal || 'GLOBAL',
        usuario: user?.nombre_completo || user?.usuario || 'Sistema',
        resumen: `Cliente ${editingId ? 'actualizado' : 'creado'}: ${payload.nombre} (Crédito: ${payload.credito_habilitado ? `Sí, Lím. C$ ${payload.limite_credito}` : 'No'}, Desc: ${payload.descuento_fijo}%).`
      }).catch(() => {});

      toast.success(editingId ? 'Privilegios y condiciones actualizados' : 'Cliente registrado exitosamente');
      setIsModalOpen(false);
    } catch (error) {
      toast.error('Error al guardar: ' + error.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async (id, nombre) => {
    try {
      const check = await validateClienteDeletion(id);
      if (!check.allowed) {
        await confirm({
          title: `No se puede eliminar a "${nombre}"`,
          message: check.message,
          confirmText: 'Entendido',
          cancelText: '',
          isDanger: false,
          type: 'warning'
        });
        return;
      }
      const ok = await confirm({
        title: '¿Eliminar cliente?',
        message: `¿Estás seguro de eliminar a "${nombre}" del registro de clientes?`,
        confirmText: 'Sí, Eliminar Cliente',
        cancelText: 'Cancelar',
        isDanger: true
      });
      if (!ok) return;
      await remove(ref(rtdb, `clientes/${id}`));
      logSystemAudit({
        modulo: 'Clientes',
        accion: 'ELIMINAR_CLIENTE',
        entidadId: id,
        referencia: nombre,
        sucursal: user?.id_sucursal || 'GLOBAL',
        usuario: user?.nombre_completo || user?.usuario || 'Sistema',
        resumen: `Cliente eliminado: ${nombre}.`
      }).catch(() => {});
      toast.success("Cliente eliminado");
    } catch (error) {
      toast.error("Error al eliminar: " + error.message);
    }
  };

  const handleOpenMerge = (cliente) => {
    setMergeSource(cliente);
    setMergeTarget(null);
    setMergePlan(null);
  };

  const handleSelectMergeTarget = async (opt) => {
    setMergeTarget(opt);
    setMergePlan(null);
    if (!opt || !mergeSource) return;
    setMergeBusy(true);
    try {
      const target = opt.esEmpleadoVirtual
        ? { type: 'empleado', empleado: opt.empleado }
        : { type: 'cliente', id: opt.id };
      const plan = await buildClienteMergePlan({ sourceId: mergeSource.id, target });
      setMergePlan(plan);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setMergeBusy(false);
    }
  };

  const handleConfirmMerge = async () => {
    if (!mergePlan) return;
    const ok = await confirm({
      title: '¿Unificar clientes?',
      message: mergePlan.deletesSource
        ? `Se moverán ${mergePlan.totalMovimientos} movimiento(s) de "${mergePlan.sourceName}" hacia "${mergePlan.targetName}" y se eliminará el registro duplicado "${mergePlan.sourceName}".`
        : `El registro "${mergePlan.sourceName}" pasará a llamarse "${mergePlan.targetName}" y quedará vinculado al empleado, conservando sus ${mergePlan.totalMovimientos} movimiento(s).`,
      confirmText: 'Sí, Unificar',
      cancelText: 'Cancelar',
      isDanger: false,
      type: 'warning'
    });
    if (!ok) return;
    setMergeBusy(true);
    try {
      await executeClienteMerge(mergePlan, user?.nombre_completo || 'Administrador');
      toast.success(`Clientes unificados: ${mergePlan.totalMovimientos} movimiento(s) actualizados`);
      setMergeSource(null);
      setMergeTarget(null);
      setMergePlan(null);
    } catch (err) {
      toast.error('Error al unificar: ' + err.message);
    } finally {
      setMergeBusy(false);
    }
  };

  const mergeOptions = useMemo(() => {
    if (!mergeSource) return [];
    const matchedEmpIds = new Set();
    const opts = clientes
      .filter((c) => c.id !== mergeSource.id)
      .map((c) => {
        const emp = findMatchingEmployeeForClient(c, empleados);
        if (emp) matchedEmpIds.add(emp.id);
        return {
          id: c.id,
          value: c.id,
          label: c.nombre,
          sublabel: [emp ? 'Empleado' : 'Cliente', c.cedula ? `Céd: ${c.cedula}` : '', c.telefono1 ? `Tel: ${c.telefono1}` : ''].filter(Boolean).join(' • '),
          badge: emp ? 'Empleado' : null,
          badgeColor: 'purple',
          searchFields: [c.nombre, c.cedula, c.telefono1]
        };
      });
    // El duplicado puede estar vinculado a un empleado: no ofrecerlo dos veces
    const srcEmp = findMatchingEmployeeForClient(mergeSource, empleados);
    if (srcEmp) matchedEmpIds.add(srcEmp.id);
    empleados
      .filter((e) => !matchedEmpIds.has(e.id))
      .forEach((e) => {
        opts.push({
          id: `EMP_${e.id}`,
          value: `EMP_${e.id}`,
          label: e.nombre_completo,
          sublabel: [e.funcion || 'Colaborador', e.cedula ? `Céd: ${e.cedula}` : ''].filter(Boolean).join(' • '),
          badge: 'Empleado (RRHH)',
          badgeColor: 'purple',
          esEmpleadoVirtual: true,
          empleado: e,
          searchFields: [e.nombre_completo, e.cedula, 'empleado']
        });
      });
    return opts;
  }, [mergeSource, clientes, empleados]);

  const unifiedClientes = useMemo(() => {
    const matchedEmpIds = new Set();
    const mappedClientes = clientes.map(c => {
      const matchedEmp = findMatchingEmployeeForClient(c, empleados);
      if (matchedEmp) matchedEmpIds.add(matchedEmp.id);
      return {
        ...c,
        id_empleado: c.id_empleado || matchedEmp?.id || null,
        _isEmpleadoVinculado: !!matchedEmp,
        _isVirtualEmpleado: false,
        _empleadoFuncion: matchedEmp?.funcion || null
      };
    });

    const virtualEmpleados = empleados
      .filter(e => !matchedEmpIds.has(e.id))
      .map(e => ({
        id: `EMP_${e.id}`,
        id_empleado: e.id,
        nombre: e.nombre_completo || e.usuario || 'Empleado',
        cedula: e.cedula || '',
        telefono1: e.telefono || '',
        direccion: e.direccion || '',
        tipo_cliente: 'Empleado',
        descuento_fijo: 0,
        credito_habilitado: false,
        limite_credito: 0,
        _isEmpleadoVinculado: true,
        _isVirtualEmpleado: true,
        _empleadoFuncion: e.funcion || 'Personal'
      }));

    return [...mappedClientes, ...virtualEmpleados];
  }, [clientes, empleados]);

  const ventasMap = useMemo(() => {
    const m = {};
    ventasList.forEach(v => { if (v?.id) m[v.id] = v; });
    return m;
  }, [ventasList]);

  const getCxcForCliente = (clienteObj) => {
    if (!clienteObj) return [];
    const normName = normPersonText(clienteObj.nombre);
    return cxcList
      .filter(c => {
        if (!c) return false;
        if (!clienteObj._isVirtualEmpleado && c.id_cliente && c.id_cliente === clienteObj.id) return true;
        if (!c.id_cliente && normName && normPersonText(c.nombre_cliente) === normName) return true;
        return false;
      })
      .sort((a, b) => new Date(b.fecha_emision || 0) - new Date(a.fecha_emision || 0));
  };

  const getDeudasEmpForCliente = (clienteObj) => {
    if (!clienteObj?.id_empleado) return [];
    return deudasEmpList
      .filter(d => d && d.id_empleado === clienteObj.id_empleado)
      .sort((a, b) => new Date(b.fecha_creacion || 0) - new Date(a.fecha_creacion || 0));
  };

  const clientBalancesMap = useMemo(() => {
    const m = {};
    unifiedClientes.forEach(cl => {
      const cxcRows = getCxcForCliente(cl);
      const empRows = getDeudasEmpForCliente(cl);
      const cxcPend = cxcRows
        .filter(c => c.estado !== 'Pagado' && Number(c.saldo_pendiente || 0) > 0)
        .reduce((s, c) => s + Number(c.saldo_pendiente || 0), 0);
      const cxcPendCount = cxcRows.filter(c => c.estado !== 'Pagado' && Number(c.saldo_pendiente || 0) > 0).length;
      const empPend = empRows
        .filter(d => (d.estado || 'Activo') !== 'Pagado' && Number(d.saldo_pendiente || 0) > 0)
        .reduce((s, d) => s + Number(d.saldo_pendiente || 0), 0);
      const empPendCount = empRows.filter(d => (d.estado || 'Activo') !== 'Pagado' && Number(d.saldo_pendiente || 0) > 0).length;
      m[cl.id] = {
        cxcPend: Math.round(cxcPend * 100) / 100,
        cxcPendCount,
        empPend: Math.round(empPend * 100) / 100,
        empPendCount,
        totalPend: Math.round((cxcPend + empPend) * 100) / 100
      };
    });
    return m;
  }, [unifiedClientes, cxcList, deudasEmpList]);

  const activeStatementData = useMemo(() => {
    if (!selectedClienteObj) return null;
    const cxcRows = getCxcForCliente(selectedClienteObj);
    const empRows = getDeudasEmpForCliente(selectedClienteObj);

    const cxcOriginal = cxcRows.reduce((s, c) => s + Number(c.monto_total || 0), 0);
    const cxcPend = cxcRows
      .filter(c => c.estado !== 'Pagado' && Number(c.saldo_pendiente || 0) > 0)
      .reduce((s, c) => s + Number(c.saldo_pendiente || 0), 0);
    const cxcAbonado = Math.max(0, cxcOriginal - cxcPend);

    const empOriginal = empRows.reduce((s, d) => s + Number(d.monto_total || 0), 0);
    const empPend = empRows
      .filter(d => (d.estado || 'Activo') !== 'Pagado' && Number(d.saldo_pendiente || 0) > 0)
      .reduce((s, d) => s + Number(d.saldo_pendiente || 0), 0);
    const empAbonado = Math.max(0, empOriginal - empPend);

    const filteredCxcRows = cxcRows.filter(c => {
      if (statementFilter === 'pendientes') return c.estado !== 'Pagado' && Number(c.saldo_pendiente || 0) > 0;
      if (statementFilter === 'pagadas') return c.estado === 'Pagado' || Number(c.saldo_pendiente || 0) <= 0;
      return true;
    });

    const filteredEmpRows = empRows.filter(d => {
      if (statementFilter === 'pendientes') return (d.estado || 'Activo') !== 'Pagado' && Number(d.saldo_pendiente || 0) > 0;
      if (statementFilter === 'pagadas') return d.estado === 'Pagado' || Number(d.saldo_pendiente || 0) <= 0;
      return true;
    });

    const round2 = (n) => Math.round(n * 100) / 100;
    const totalOriginal = round2(cxcOriginal + empOriginal);
    const totalAbonado = round2(cxcAbonado + empAbonado);
    const totalPendiente = round2(cxcPend + empPend);
    const pendientesCount = cxcRows.filter(c => c.estado !== 'Pagado' && Number(c.saldo_pendiente || 0) > 0).length
      + empRows.filter(d => (d.estado || 'Activo') !== 'Pagado' && Number(d.saldo_pendiente || 0) > 0).length;
    const limite = Number(selectedClienteObj.limite_credito || 0);
    const creditoDisponible = selectedClienteObj.credito_habilitado && limite > 0
      ? Math.max(0, round2(limite - cxcPend))
      : null;

    return {
      cxcRows,
      empRows,
      filteredCxcRows,
      filteredEmpRows,
      totalOriginal,
      totalAbonado,
      totalPendiente,
      pendientesCount,
      creditoDisponible
    };
  }, [selectedClienteObj, cxcList, deudasEmpList, statementFilter]);

  const counts = useMemo(() => {
    const total = unifiedClientes.length;
    const empleadosCount = unifiedClientes.filter(c => c._isEmpleadoVinculado).length;
    const externosCount = total - empleadosCount;
    const conCreditoCount = unifiedClientes.filter(
      c => !c._isVirtualEmpleado && c.credito_habilitado && Number(c.limite_credito || 0) > 0
    ).length;
    const totalLimiteCredito = unifiedClientes.reduce(
      (acc, c) => acc + (!c._isVirtualEmpleado && c.credito_habilitado ? Number(c.limite_credito || 0) : 0),
      0
    );
    const conDescuentoCount = unifiedClientes.filter(c => Number(c.descuento_fijo || 0) > 0).length;
    return { total, externosCount, empleadosCount, conCreditoCount, totalLimiteCredito, conDescuentoCount };
  }, [unifiedClientes]);

  const filtered = unifiedClientes.filter(c => {
    if (filterTipo === 'externos' && c._isEmpleadoVinculado) return false;
    if (filterTipo === 'empleados' && !c._isEmpleadoVinculado) return false;

    const q = search.toLowerCase();
    if (!q) return true;
    return (
      (c.nombre && c.nombre.toLowerCase().includes(q)) ||
      (c.cedula && c.cedula.toLowerCase().includes(q)) ||
      (c._empleadoFuncion && c._empleadoFuncion.toLowerCase().includes(q))
    );
  });

  return (
    <div className="h-full min-h-0 flex flex-col gap-2 overflow-hidden animate-in fade-in duration-300">
      <div className="flex-1 min-h-0 flex flex-col bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
        <div className="shrink-0 p-2.5 sm:p-3 border-b border-gray-100 bg-gray-50/60 flex flex-wrap items-center justify-between gap-2">
          <div className="relative flex-1 min-w-[200px] max-w-md">
            <input 
              type="text" 
              placeholder="Buscar por nombre, cédula o cargo..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-3 py-1.5 border border-gray-200 rounded-lg outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 text-xs sm:text-sm bg-white"
            />
            <Search size={16} className="absolute left-2.5 top-2 text-gray-400" />
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => setFilterTipo('todos')}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${filterTipo === 'todos' ? 'bg-blue-600 text-white shadow-sm' : 'bg-white border border-gray-200 text-gray-600 hover:bg-gray-100'}`}
            >
              Todos ({counts.total})
            </button>
            <button
              type="button"
              onClick={() => setFilterTipo('externos')}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${filterTipo === 'externos' ? 'bg-blue-600 text-white shadow-sm' : 'bg-white border border-gray-200 text-gray-600 hover:bg-gray-100'}`}
            >
              Externos ({counts.externosCount})
            </button>
            <button
              type="button"
              onClick={() => setFilterTipo('empleados')}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition-colors flex items-center gap-1 cursor-pointer ${filterTipo === 'empleados' ? 'bg-purple-600 text-white shadow-sm' : 'bg-white border border-gray-200 text-purple-700 hover:bg-purple-50'}`}
            >
              <UserCheck size={13} />
              Empleados ({counts.empleadosCount})
            </button>
            {canEditCli && (
              <button 
                type="button"
                onClick={() => handleOpenModal()}
                className="bg-blue-600 hover:bg-blue-700 text-white px-3.5 py-1.5 rounded-lg font-bold flex items-center gap-1.5 shadow-sm transition-all active:scale-95 text-xs shrink-0 cursor-pointer"
              >
                <Plus size={16} />
                Nuevo Cliente
              </button>
            )}
          </div>
        </div>

        <div className="flex-1 min-h-0 erp-grid-scroll">
          <table className="w-full text-left text-xs sm:text-sm border-collapse">
            <thead className="bg-gray-50 text-gray-600 font-bold text-[11px] uppercase tracking-wider border-b border-gray-200">
              <tr>
                <th className="px-3 py-2.5">Cliente</th>
                <th className="px-3 py-2.5 whitespace-nowrap">Tipo</th>
                <th className="px-3 py-2.5">Contacto</th>
                <th className="px-3 py-2.5 whitespace-nowrap">Descuento</th>
                <th className="px-3 py-2.5 text-right whitespace-nowrap">Línea de Crédito</th>
                <th className="px-3 py-2.5 text-center whitespace-nowrap">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading ? (
                <tr><td colSpan="6" className="p-8 text-center text-gray-400">Cargando clientes...</td></tr>
              ) : filtered.length === 0 ? (
                <tr><td colSpan="6" className="p-8 text-center text-gray-400">No se encontraron clientes.</td></tr>
              ) : (
                filtered.map(cliente => {
                  const metodosActivos = Object.keys(cliente.descuento_metodos || defaultMetodosDescuento)
                    .filter(k => (cliente.descuento_metodos || defaultMetodosDescuento)[k]);

                  return (
                    <tr key={cliente.id} className="hover:bg-gray-50 transition-colors">
                      <td className="px-3 py-2.5 whitespace-normal max-w-[230px]">
                        <div className="font-bold text-gray-800 flex items-center gap-1.5 flex-wrap leading-snug">
                          <span>{cliente.nombre}</span>
                          {cliente._isVirtualEmpleado ? (
                            <span className="inline-flex items-center gap-1 bg-purple-100 text-purple-700 border border-purple-200 px-1.5 py-0.5 rounded-full text-[10px] font-black">
                              <UserCheck size={10} /> Empleado
                            </span>
                          ) : cliente._isEmpleadoVinculado ? (
                            <span className="inline-flex items-center gap-1 bg-purple-50 text-purple-700 border border-purple-200 px-1.5 py-0.5 rounded-full text-[10px] font-bold" title="Persona también registrada como empleado activo en RRHH">
                              <UserCheck size={10} /> Vinculado RRHH
                            </span>
                          ) : null}
                        </div>
                        <div className="text-[11px] text-gray-500 flex items-center gap-1 mt-0.5">
                          <FileText size={11} /> {cliente.cedula || 'Sin cédula'}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        {cliente._isVirtualEmpleado ? (
                          <div>
                            <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-purple-100 text-purple-700">
                              Empleado
                            </span>
                            <div className="text-[10px] text-gray-500 mt-0.5">{cliente._empleadoFuncion}</div>
                          </div>
                        ) : (
                          <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${cliente.tipo_cliente === 'VIP' ? 'bg-purple-100 text-purple-700' : cliente.tipo_cliente === 'Mayorista' ? 'bg-blue-100 text-blue-700' : 'bg-gray-100 text-gray-600'}`}>
                            {cliente.tipo_cliente || 'Regular'}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 whitespace-normal max-w-[210px]">
                        <div className="flex items-center gap-1 text-gray-700 text-xs">
                          <Phone size={12} className="text-gray-400 shrink-0" /> 
                          {cliente.telefono1 || 'Sin teléfono'}
                        </div>
                        <div className="text-[11px] text-gray-400 mt-0.5 break-words leading-snug">
                          {cliente.direccion || 'Sin dirección'}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        {(cliente.descuento_fijo || 0) > 0 ? (
                          <div className="space-y-0.5">
                            <span className="inline-flex items-center gap-1 bg-amber-50 text-amber-700 border border-amber-200 px-2 py-0.5 rounded-full font-black text-[11px]">
                              <Percent size={10} /> {cliente.descuento_fijo}% VIP
                            </span>
                            <div className="text-[10px] text-gray-500">
                              {metodosActivos.join(', ')}
                            </div>
                            {cliente.regalia_observacion && (
                              <div className="text-[10px] text-purple-600 font-bold flex items-center gap-1">
                                <Gift size={10} /> {cliente.regalia_observacion}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-xs text-gray-400">Sin descuento</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        {(() => {
                          const bal = clientBalancesMap[cliente.id] || { totalPend: 0, cxcPendCount: 0, empPendCount: 0 };
                          return (
                            <div className="flex flex-col items-end gap-0.5">
                              {cliente._isVirtualEmpleado ? (
                                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-purple-700 bg-purple-50 border border-purple-200 px-2 py-0.5 rounded-full">
                                  Crédito Empleado
                                </span>
                              ) : cliente.credito_habilitado && (cliente.limite_credito || 0) > 0 ? (
                                <>
                                  <div className="font-black text-emerald-600 flex items-center justify-end gap-1 text-xs sm:text-sm">
                                    <ShieldCheck size={13} className="text-emerald-500" />
                                    C$ {Number(cliente.limite_credito).toFixed(2)}
                                  </div>
                                  <span className="text-[10px] text-emerald-600 font-bold bg-emerald-50 px-1.5 py-0.5 rounded">Autorizado</span>
                                </>
                              ) : (
                                <span className="text-xs text-gray-400 italic">Sin Crédito</span>
                              )}
                              {bal.totalPend > 0 && (
                                <button
                                  type="button"
                                  onClick={() => handleOpenModal(cliente, 'estado_cuenta')}
                                  className="inline-flex items-center gap-1 text-[10px] font-black text-rose-700 bg-rose-50 border border-rose-200 hover:bg-rose-100 px-2 py-0.5 rounded-full cursor-pointer mt-0.5"
                                  title="Ver Estado de Cuenta detallado"
                                >
                                  <Wallet size={10} /> Saldo: C$ {bal.totalPend.toLocaleString('es-NI', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </button>
                              )}
                            </div>
                          );
                        })()}
                      </td>
                      <td className="px-3 py-2.5 text-center whitespace-nowrap">
                        {cliente._isVirtualEmpleado ? (
                          <div className="flex justify-center items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleOpenModal(cliente, 'estado_cuenta')}
                              className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 px-2 py-1 rounded-lg border border-emerald-200 cursor-pointer"
                              title="Ver Estado de Cuenta"
                            >
                              <Receipt size={13} /> Estado
                            </button>
                            <span className="text-[10px] font-semibold text-purple-700 bg-purple-50 px-1.5 py-1 rounded-lg border border-purple-100 inline-block">
                              RRHH
                            </span>
                          </div>
                        ) : (
                          <div className="flex justify-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleOpenModal(cliente, 'estado_cuenta')}
                              className="text-emerald-600 hover:bg-emerald-50 p-1.5 rounded-lg transition-colors cursor-pointer"
                              title="Ver Estado de Cuenta"
                            >
                              <Receipt size={16} />
                            </button>
                            {canMerge && (
                              <button
                                onClick={() => handleOpenMerge(cliente)}
                                className="text-purple-600 hover:bg-purple-50 p-1.5 rounded-lg transition-colors cursor-pointer"
                                title="Unificar con otro cliente / empleado (corrige duplicados)"
                              >
                                <GitMerge size={16} />
                              </button>
                            )}
                            {canEditCli && (
                              <button 
                                onClick={() => handleOpenModal(cliente, 'datos')} 
                                className="text-blue-500 hover:bg-blue-50 p-1.5 rounded-lg transition-colors cursor-pointer"
                                title="Editar privilegios y condiciones"
                              >
                                <Edit2 size={16} />
                              </button>
                            )}
                            {canDelCli && (
                              <button 
                                onClick={() => handleDelete(cliente.id, cliente.nombre)} 
                                className="text-red-500 hover:bg-red-50 p-1.5 rounded-lg transition-colors cursor-pointer"
                                title="Eliminar cliente"
                              >
                                <Trash2 size={16} />
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <ModuleStatusBar
          variant="embedded"
          items={[
            {
              icon: Users,
              iconClass: 'text-sky-400 shrink-0',
              label: 'Clientes',
              value: counts.total,
              valueClass: 'font-black text-white',
              sub: filtered.length !== counts.total ? `mostrando ${filtered.length}` : null
            },
            {
              icon: UserCheck,
              iconClass: 'text-sky-400 shrink-0',
              label: 'Externos',
              value: counts.externosCount,
              valueClass: 'font-black text-sky-300'
            },
            {
              icon: UserCheck,
              iconClass: 'text-purple-300 shrink-0',
              label: 'Empleados',
              value: counts.empleadosCount,
              valueClass: 'font-black text-purple-300'
            },
            {
              icon: CreditCard,
              iconClass: 'text-emerald-400 shrink-0',
              label: 'Con Crédito',
              value: counts.conCreditoCount,
              valueClass: 'font-black text-emerald-300',
              sub: `C$ ${counts.totalLimiteCredito.toLocaleString('es-NI', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`
            },
            {
              icon: Percent,
              iconClass: 'text-amber-400 shrink-0',
              label: 'Descuento VIP',
              value: counts.conDescuentoCount,
              valueClass: 'font-black text-amber-300'
            }
          ]}
        />
      </div>

      {/* MODAL UNIFICAR CLIENTE DUPLICADO */}
      {mergeSource && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-3 backdrop-blur-sm animate-in fade-in">
          <div className="bg-white rounded-2xl w-full max-w-lg shadow-2xl flex flex-col max-h-[92vh] overflow-visible">
            <div className="p-4 border-b border-gray-100 bg-purple-50 flex items-center justify-between rounded-t-2xl">
              <h3 className="font-black text-base text-gray-800 flex items-center gap-2">
                <GitMerge size={18} className="text-purple-600" /> Unificar cliente duplicado
              </h3>
              <button onClick={() => setMergeSource(null)} className="text-gray-400 hover:text-gray-700 p-1 cursor-pointer">
                <X size={20} />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900">
                Registro a corregir: <strong>{mergeSource.nombre}</strong>. Elige la persona correcta; todas sus facturas, cuentas por cobrar, órdenes y entregas se pasarán a ella.
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Cliente / Empleado correcto</label>
                <TokenizedSearchSelect
                  options={mergeOptions}
                  value={mergeTarget?.id || null}
                  onChange={handleSelectMergeTarget}
                  placeholder="Buscar por nombre, cédula o teléfono..."
                  showDetailsBelow={true}
                />
              </div>

              {mergeBusy && <p className="text-xs text-gray-500">Analizando movimientos...</p>}

              {mergePlan && (
                <div className="space-y-2 text-xs">
                  <div className="grid grid-cols-3 gap-2">
                    {Object.entries(mergePlan.counts).filter(([, n]) => n > 0).map(([k, n]) => (
                      <div key={k} className="bg-gray-50 border border-gray-200 rounded-xl p-2 text-center">
                        <span className="block font-black text-base text-purple-700">{n}</span>
                        <span className="text-[10px] font-bold text-gray-500 uppercase">{k.replace(/_/g, ' ')}</span>
                      </div>
                    ))}
                  </div>
                  <div className="p-3 bg-purple-50 border border-purple-200 rounded-xl text-purple-900">
                    {mergePlan.deletesSource
                      ? <>Resultado: todo quedará a nombre de <strong>{mergePlan.targetName}</strong> y se <strong>eliminará</strong> el registro duplicado "{mergePlan.sourceName}".</>
                      : <>Resultado: "{mergePlan.sourceName}" se renombrará a <strong>{mergePlan.targetName}</strong> y quedará vinculado como cliente del empleado (sin duplicados).</>}
                  </div>
                </div>
              )}
            </div>
            <div className="p-4 border-t border-gray-100 flex justify-end gap-2">
              <button onClick={() => setMergeSource(null)} className="px-4 py-2 rounded-xl text-xs font-bold text-gray-600 hover:bg-gray-100 cursor-pointer">
                Cancelar
              </button>
              <button
                onClick={handleConfirmMerge}
                disabled={!mergePlan || mergeBusy}
                className="px-5 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-700 disabled:bg-gray-300 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer"
              >
                <GitMerge size={15} /> Unificar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL CONFIGURACIÓN GERENCIA / ESTADO DE CUENTA */}
      {isModalOpen && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-2 sm:p-4 backdrop-blur-sm animate-in fade-in overflow-hidden">
          <div className={`bg-white rounded-2xl sm:rounded-3xl w-full ${selectedClienteObj ? 'max-w-2xl' : 'max-w-lg'} shadow-2xl overflow-hidden flex flex-col max-h-[92vh]`}>
            <div className="p-4 sm:p-5 border-b border-gray-100 flex justify-between items-center bg-gray-50/80 shrink-0">
              <div className="min-w-0">
                <h2 className="text-base sm:text-lg font-black text-gray-800 truncate">
                  {selectedClienteObj
                    ? (selectedClienteObj._isVirtualEmpleado
                        ? `${selectedClienteObj.nombre} (Empleado RRHH)`
                        : selectedClienteObj.nombre)
                    : 'Nuevo Cliente (Gerencia)'}
                </h2>
                {selectedClienteObj && (
                  <p className="text-[11px] text-gray-500">
                    {selectedClienteObj.cedula ? `Céd: ${selectedClienteObj.cedula} • ` : ''}
                    {selectedClienteObj.telefono1 || 'Sin teléfono'}
                  </p>
                )}
              </div>
              <button 
                type="button" 
                onClick={() => setIsModalOpen(false)} 
                className="w-8 h-8 rounded-full flex items-center justify-center text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors font-bold text-xl cursor-pointer shrink-0"
              >
                &times;
              </button>
            </div>

            {selectedClienteObj && (
              <div className="px-4 pt-2 bg-gray-50 border-b border-gray-200 flex items-center gap-2 shrink-0">
                {!selectedClienteObj._isVirtualEmpleado && (
                  <button
                    type="button"
                    onClick={() => setModalTab('datos')}
                    className={`px-3.5 py-2 rounded-t-xl text-xs font-bold border-b-2 transition-colors cursor-pointer ${
                      modalTab === 'datos'
                        ? 'border-blue-600 text-blue-700 bg-white'
                        : 'border-transparent text-gray-500 hover:text-gray-800'
                    }`}
                  >
                    Datos y Privilegios
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setModalTab('estado_cuenta')}
                  className={`px-3.5 py-2 rounded-t-xl text-xs font-bold border-b-2 transition-colors flex items-center gap-1.5 cursor-pointer ${
                    modalTab === 'estado_cuenta'
                      ? 'border-emerald-600 text-emerald-700 bg-white'
                      : 'border-transparent text-gray-500 hover:text-gray-800'
                  }`}
                >
                  <Receipt size={13} />
                  Estado de Cuenta
                  {activeStatementData && activeStatementData.totalPendiente > 0 && (
                    <span className="bg-rose-100 text-rose-700 px-1.5 py-0.5 rounded-full text-[10px] font-black font-mono">
                      C$ {activeStatementData.totalPendiente.toFixed(2)}
                    </span>
                  )}
                </button>
              </div>
            )}

            {selectedClienteObj && modalTab === 'estado_cuenta' && activeStatementData ? (
              <div className="flex flex-col flex-1 min-h-0 overflow-hidden">
                <div className="p-4 sm:p-5 space-y-4 overflow-y-auto flex-1">
                  <div ref={statementPrintRef} className="space-y-4">
                    {/* Header solo visible al imprimir */}
                    <div className="hidden print:block border-b-2 border-gray-900 pb-3 mb-3">
                      <h1 className="text-xl font-black">Taller y Repuestos El Mingo — Estado de Cuenta</h1>
                      <p className="text-sm font-bold mt-1">Cliente: {selectedClienteObj.nombre}</p>
                      <p className="text-xs text-gray-600">
                        {selectedClienteObj.cedula ? `Cédula: ${selectedClienteObj.cedula} · ` : ''}
                        {selectedClienteObj.telefono1 ? `Tel: ${selectedClienteObj.telefono1} · ` : ''}
                        Emitido: {formatDateTimeNI(new Date().toISOString())}
                      </p>
                    </div>

                    {/* 4 KPI Cards */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                      <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5">
                        <span className="text-[10px] font-bold uppercase text-slate-500 block">Total Facturado</span>
                        <span className="text-sm sm:text-base font-black text-slate-800 font-mono">
                          C$ {activeStatementData.totalOriginal.toLocaleString('es-NI', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </span>
                      </div>
                      <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-2.5">
                        <span className="text-[10px] font-bold uppercase text-emerald-700 block">Total Abonado</span>
                        <span className="text-sm sm:text-base font-black text-emerald-700 font-mono">
                          C$ {activeStatementData.totalAbonado.toLocaleString('es-NI', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </span>
                      </div>
                      <div className={`border rounded-xl p-2.5 ${activeStatementData.totalPendiente > 0 ? 'bg-rose-50 border-rose-200' : 'bg-emerald-50 border-emerald-200'}`}>
                        <span className={`text-[10px] font-bold uppercase block ${activeStatementData.totalPendiente > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
                          Saldo Pendiente
                        </span>
                        <span className={`text-sm sm:text-base font-black font-mono ${activeStatementData.totalPendiente > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
                          C$ {activeStatementData.totalPendiente.toLocaleString('es-NI', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </span>
                      </div>
                      <div className="bg-blue-50 border border-blue-200 rounded-xl p-2.5">
                        <span className="text-[10px] font-bold uppercase text-blue-700 block">
                          {activeStatementData.creditoDisponible !== null ? 'Crédito Disponible' : 'Docs. Pendientes'}
                        </span>
                        <span className="text-sm sm:text-base font-black text-blue-800 font-mono">
                          {activeStatementData.creditoDisponible !== null
                            ? `C$ ${activeStatementData.creditoDisponible.toLocaleString('es-NI', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                            : `${activeStatementData.pendientesCount} reg.`}
                        </span>
                      </div>
                    </div>

                    {/* Filtros (no se imprimen) */}
                    <div className="flex items-center justify-between gap-2 flex-wrap no-print">
                      <div className="inline-flex rounded-xl bg-gray-100 p-0.5 border border-gray-200">
                        {[
                          { id: 'pendientes', label: `Pendientes (${activeStatementData.pendientesCount})` },
                          { id: 'todas', label: `Todas (${activeStatementData.cxcRows.length + activeStatementData.empRows.length})` },
                          { id: 'pagadas', label: 'Pagadas' }
                        ].map(tab => (
                          <button
                            key={tab.id}
                            type="button"
                            onClick={() => setStatementFilter(tab.id)}
                            className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer transition-all ${
                              statementFilter === tab.id ? 'bg-white text-blue-700 shadow-xs' : 'text-gray-600 hover:text-gray-900'
                            }`}
                          >
                            {tab.label}
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={handlePrintStatement}
                        className="px-3 py-1.5 rounded-xl bg-gray-900 hover:bg-black text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Printer size={13} /> Imprimir Estado de Cuenta
                      </button>
                    </div>

                    {/* Cuentas por Cobrar (CxC) */}
                    <div className="space-y-2">
                      <h3 className="text-xs font-black uppercase text-gray-700 flex items-center gap-1.5">
                        <Wallet size={14} className="text-blue-600" />
                        Facturas y Cuentas por Cobrar ({activeStatementData.filteredCxcRows.length})
                      </h3>
                      {activeStatementData.filteredCxcRows.length === 0 ? (
                        <div className="p-4 text-center text-xs text-gray-400 bg-gray-50 rounded-xl border border-gray-200">
                          No hay cuentas por cobrar en este filtro.
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {activeStatementData.filteredCxcRows.map(c => {
                            const orig = Number(c.monto_total || 0);
                            const sal = Number(c.saldo_pendiente || 0);
                            const pag = Math.max(0, Math.round((orig - sal) * 100) / 100);
                            const isPaid = c.estado === 'Pagado' || sal <= 0;
                            const isVenc = !isPaid && c.fecha_vencimiento && new Date(c.fecha_vencimiento) < new Date();
                            const isCuad = Boolean(c.es_saldo_inicial || c.origen === 'saldo_inicial_cuaderno');
                            const ventaRel = c.id_factura ? ventasMap[c.id_factura] : null;
                            const det = c.concepto || (Array.isArray(ventaRel?.items)
                              ? ventaRel.items.map(i => `${i.cantidad ?? i.qty ?? 1}x ${i.name || i.nombre || 'Art.'}${i.detalle_servicio ? ` (${i.detalle_servicio})` : ''}`).join(', ')
                              : '');
                            const abonos = Array.isArray(c.historial_abonos)
                              ? c.historial_abonos
                              : (c.historial_abonos && typeof c.historial_abonos === 'object' ? Object.values(c.historial_abonos) : []);

                            return (
                              <div key={c.id} className="border border-gray-200 rounded-xl p-3 bg-white space-y-1.5 text-xs">
                                <div className="flex flex-wrap items-start justify-between gap-2">
                                  <div className="space-y-0.5 min-w-0 flex-1">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span className="font-mono font-black text-blue-700 bg-blue-50 border border-blue-100 px-1.5 py-0.5 rounded">
                                        {c.numero_factura || c.id}
                                      </span>
                                      {isCuad && (
                                        <span className="inline-flex items-center gap-0.5 text-[10px] font-bold bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded">
                                          <BookOpen size={10} /> Cuaderno
                                        </span>
                                      )}
                                      <span className="text-[10px] font-extrabold bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded uppercase">
                                        {formatSucursalShort(getDocBranch(c), sucursalesList)}
                                      </span>
                                      {isPaid ? (
                                        <span className="inline-flex items-center gap-0.5 text-[10px] font-bold bg-emerald-100 text-emerald-700 px-1.5 py-0.5 rounded-full">
                                          <CheckCircle2 size={10} /> Pagado
                                        </span>
                                      ) : isVenc ? (
                                        <span className="inline-flex items-center gap-0.5 text-[10px] font-bold bg-red-100 text-red-700 px-1.5 py-0.5 rounded-full">
                                          <AlertCircle size={10} /> Vencida
                                        </span>
                                      ) : (
                                        <span className="inline-flex items-center gap-0.5 text-[10px] font-bold bg-amber-100 text-amber-700 px-1.5 py-0.5 rounded-full">
                                          <Clock size={10} /> Pendiente
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-[11px] text-gray-500">
                                      Emisión: {c.fecha_emision ? formatDateNI(c.fecha_emision) : '-'}
                                      {c.fecha_vencimiento ? ` • Vence: ${formatDateNI(c.fecha_vencimiento)}` : ''}
                                    </div>
                                    {det && <div className="text-gray-700 leading-snug">{det}</div>}
                                  </div>
                                  <div className="text-right font-mono shrink-0">
                                    <div className="text-[10px] text-gray-400">Orig: C$ {orig.toFixed(2)}</div>
                                    {pag > 0 && <div className="text-[10px] text-emerald-700">Abonado: C$ {pag.toFixed(2)}</div>}
                                    <div className={`font-black text-sm ${isPaid ? 'text-emerald-600' : 'text-rose-600'}`}>
                                      Saldo: C$ {sal.toFixed(2)}
                                    </div>
                                  </div>
                                </div>
                                {abonos.length > 0 && (
                                  <div className="pt-1.5 border-t border-gray-100 space-y-1">
                                    <div className="text-[10px] font-black uppercase text-emerald-800">Historial de Abonos:</div>
                                    {abonos.map((ab, idx) => (
                                      <div key={idx} className="flex flex-wrap items-center justify-between gap-2 text-[11px] bg-emerald-50/60 border border-emerald-100 rounded-lg px-2 py-1">
                                        <span className="text-gray-700">
                                          {ab.fecha ? formatDateNI(ab.fecha) : '-'} · <strong>{ab.metodo_pago || 'Efectivo'}</strong>
                                          {ab.referencia ? ` (Ref: ${ab.referencia})` : ''}
                                          {ab.usuario ? ` · ${ab.usuario}` : ''}
                                        </span>
                                        <span className="font-mono font-black text-emerald-700">+ C$ {Number(ab.monto || 0).toFixed(2)}</span>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* Deudas de Empleado (RRHH) si aplica */}
                    {(selectedClienteObj._isEmpleadoVinculado || selectedClienteObj.id_empleado || activeStatementData.empRows.length > 0) && (
                      <div className="space-y-2 pt-2 border-t border-gray-200">
                        <h3 className="text-xs font-black uppercase text-purple-800 flex items-center gap-1.5">
                          <UserCheck size={14} className="text-purple-600" />
                          Deudas de Empleado — RRHH ({activeStatementData.filteredEmpRows.length})
                        </h3>
                        {activeStatementData.filteredEmpRows.length === 0 ? (
                          <div className="p-3 text-center text-xs text-gray-400 bg-purple-50/30 rounded-xl border border-purple-100">
                            No hay deudas de empleado en este filtro.
                          </div>
                        ) : (
                          <div className="space-y-2">
                            {activeStatementData.filteredEmpRows.map(d => {
                              const orig = Number(d.monto_total || 0);
                              const sal = Number(d.saldo_pendiente || 0);
                              const pag = Math.max(0, Math.round((orig - sal) * 100) / 100);
                              const isPaid = d.estado === 'Pagado' || sal <= 0;
                              const abonos = Array.isArray(d.historial_abonos)
                                ? d.historial_abonos
                                : (d.historial_abonos && typeof d.historial_abonos === 'object' ? Object.values(d.historial_abonos) : []);

                              return (
                                <div key={d.id} className="border border-purple-200 rounded-xl p-3 bg-purple-50/20 space-y-1.5 text-xs">
                                  <div className="flex flex-wrap items-start justify-between gap-2">
                                    <div className="space-y-0.5 min-w-0 flex-1">
                                      <div className="flex items-center gap-1.5 flex-wrap">
                                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-purple-100 text-purple-800 border border-purple-200">
                                          {d.tipo || 'Deuda'}
                                        </span>
                                        <span className="text-[11px] text-gray-500 font-mono">
                                          {d.fecha_creacion ? formatDateNI(d.fecha_creacion) : '-'}
                                        </span>
                                        <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${isPaid ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-800'}`}>
                                          {isPaid ? 'Pagado' : 'Activo'}
                                        </span>
                                      </div>
                                      <div className="text-gray-700">{d.motivo || 'Sin detalle'}</div>
                                      {d.desembolso_etiqueta && (
                                        <div className="text-[10px] text-gray-500">Origen: {d.desembolso_etiqueta}</div>
                                      )}
                                    </div>
                                    <div className="text-right font-mono shrink-0">
                                      <div className="text-[10px] text-gray-400">Orig: C$ {orig.toFixed(2)}</div>
                                      {pag > 0 && <div className="text-[10px] text-emerald-700">Abonado: C$ {pag.toFixed(2)}</div>}
                                      <div className={`font-black text-sm ${isPaid ? 'text-emerald-600' : 'text-rose-600'}`}>
                                        Saldo: C$ {sal.toFixed(2)}
                                      </div>
                                    </div>
                                  </div>
                                  {abonos.length > 0 && (
                                    <div className="pt-1.5 border-t border-purple-100 space-y-1">
                                      <div className="text-[10px] font-black uppercase text-emerald-800">Historial de Abonos:</div>
                                      {abonos.map((ab, idx) => (
                                        <div key={idx} className="flex flex-wrap items-center justify-between gap-2 text-[11px] bg-white border border-emerald-100 rounded-lg px-2 py-1">
                                          <span className="text-gray-700">
                                            {ab.fecha ? formatDateNI(ab.fecha) : '-'} · <strong>{ab.metodo_pago || 'Efectivo'}</strong>
                                            {ab.referencia ? ` (Ref: ${ab.referencia})` : ''}
                                          </span>
                                          <span className="font-mono font-black text-emerald-700">+ C$ {Number(ab.monto || 0).toFixed(2)}</span>
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                <div className="p-3 sm:p-4 bg-gray-50 border-t border-gray-100 flex justify-end gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setIsModalOpen(false)}
                    className="px-5 py-2 rounded-xl bg-gray-200 hover:bg-gray-300 text-gray-700 font-bold text-xs sm:text-sm cursor-pointer"
                  >
                    Cerrar
                  </button>
                </div>
              </div>
            ) : (
            <form onSubmit={handleSave} className="flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="p-4 sm:p-6 space-y-4 overflow-y-auto flex-1">
                <div>
                  <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Nombre Completo *</label>
                  <input required type="text" value={formData.nombre} onChange={e => setFormData({...formData, nombre: e.target.value})} className="w-full border p-2.5 rounded-xl outline-none focus:border-blue-500 text-sm" placeholder="Ej: Santos Rayo" />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Cédula / RUC</label>
                    <input type="text" value={formData.cedula} onChange={e => setFormData({...formData, cedula: e.target.value})} className="w-full border p-2.5 rounded-xl outline-none focus:border-blue-500 text-sm" placeholder="Ej: 001-000000-0000A" />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Tipo de Cliente</label>
                    <select value={formData.tipo_cliente} onChange={e => setFormData({...formData, tipo_cliente: e.target.value})} className="w-full border p-2.5 rounded-xl outline-none focus:border-blue-500 text-sm bg-white">
                      <option value="Regular">Regular</option>
                      <option value="Taller Aliado">Taller / Mecánico Aliado</option>
                      <option value="Mayorista">Mayorista</option>
                      <option value="VIP">VIP</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Teléfono Principal</label>
                    <input type="tel" value={formData.telefono1} onChange={e => setFormData({...formData, telefono1: e.target.value})} className="w-full border p-2.5 rounded-xl outline-none focus:border-blue-500 text-sm" placeholder="Ej: 8888-8888" />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Teléfono Secundario</label>
                    <input type="tel" value={formData.telefono2} onChange={e => setFormData({...formData, telefono2: e.target.value})} className="w-full border p-2.5 rounded-xl outline-none focus:border-blue-500 text-sm" placeholder="Opcional" />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-600 mb-1 uppercase">Dirección</label>
                  <textarea value={formData.direccion} onChange={e => setFormData({...formData, direccion: e.target.value})} rows="2" className="w-full border p-2.5 rounded-xl outline-none focus:border-blue-500 resize-none text-sm" placeholder="Dirección completa..."></textarea>
                </div>

                {/* SECCIÓN PRIVILEGIOS Y CRÉDITO (GERENCIA) */}
                <div className="p-3.5 sm:p-4 bg-blue-50/60 rounded-2xl border border-blue-100 space-y-3">
                  <h3 className="text-xs font-black text-blue-900 uppercase flex items-center gap-1.5">
                    <ShieldCheck size={16} className="text-blue-600 shrink-0" /> Privilegios y Crédito (Exclusivo Gerencia)
                  </h3>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-bold text-gray-700 mb-1">Descuento Preferencial (%)</label>
                      <input 
                        type="text"
                        inputMode="decimal"
                        lang="en-US"
                        autoComplete="off"
                        value={formData.descuento_fijo} 
                        onChange={e => setFormData({...formData, descuento_fijo: sanitizeDecimalInput(e.target.value, 2)})} 
                        className="w-full border p-2 rounded-xl outline-none focus:border-blue-500 text-sm font-bold bg-white" 
                        placeholder="Ej: 5 para 5%" 
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-gray-700 mb-1">Límite de Crédito (C$)</label>
                      <input 
                        type="text"
                        inputMode="decimal"
                        lang="en-US"
                        autoComplete="off"
                        value={formData.limite_credito} 
                        onChange={e => setFormData({...formData, limite_credito: sanitizeDecimalInput(e.target.value, 2)})} 
                        className="w-full border p-2 rounded-xl outline-none focus:border-blue-500 text-sm font-bold bg-white" 
                        placeholder="0.00" 
                      />
                    </div>
                  </div>

                  <div className="flex items-center gap-2 pt-1">
                    <input 
                      type="checkbox" 
                      id="credito_habilitado" 
                      checked={formData.credito_habilitado} 
                      onChange={e => setFormData({...formData, credito_habilitado: e.target.checked})} 
                      className="w-4 h-4 text-blue-600 rounded border-gray-300 focus:ring-blue-500" 
                    />
                    <label htmlFor="credito_habilitado" className="text-xs font-bold text-gray-700 cursor-pointer">
                      Habilitar compras a crédito en Caja POS para este cliente
                    </label>
                  </div>

                  {/* CONDICIONES DE PAGO PARA EL DESCUENTO */}
                  <div className="pt-3 border-t border-blue-200/60 space-y-2">
                    <label className="block text-xs font-bold text-gray-700">
                      ¿En qué métodos de pago aplica el descuento del {formData.descuento_fijo || 0}%?
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      {['Efectivo', 'Transferencia', 'Tarjeta', 'Crédito'].map((metodo) => (
                        <label key={metodo} className="flex items-center gap-2 p-2 bg-white rounded-xl border border-gray-200 cursor-pointer text-xs font-medium hover:border-blue-300 transition-colors">
                          <input
                            type="checkbox"
                            checked={!!formData.descuento_metodos?.[metodo]}
                            onChange={(e) => setFormData({
                              ...formData,
                              descuento_metodos: {
                                ...formData.descuento_metodos,
                                [metodo]: e.target.checked
                              }
                            })}
                            className="w-4 h-4 text-blue-600 rounded"
                          />
                          <span>{metodo}</span>
                        </label>
                      ))}
                    </div>

                    <div className="pt-1">
                      <label className="block text-xs font-bold text-gray-700 mb-1 flex items-center gap-1">
                        <Gift size={13} className="text-purple-600" /> Regalía o Beneficio Alternativo (Opcional):
                      </label>
                      <input
                        type="text"
                        value={formData.regalia_observacion}
                        onChange={(e) => setFormData({ ...formData, regalia_observacion: e.target.value })}
                        placeholder="Ej: Revisión preventiva gratis con tarjeta, 1/4 aceite de cortesía..."
                        className="w-full border p-2 rounded-xl text-xs outline-none bg-white focus:border-blue-500"
                      />
                      <span className="text-[10px] text-gray-500 mt-0.5 block">
                        Se mostrará al cajero cuando el cliente pague con métodos sin descuento.
                      </span>
                    </div>
                  </div>

                </div>
              </div>

              <div className="p-3 sm:p-4 bg-gray-50 border-t border-gray-100 flex justify-end gap-3 shrink-0">
                <button type="button" onClick={() => setIsModalOpen(false)} className="px-4 py-2.5 rounded-xl text-gray-600 font-bold hover:bg-gray-100 text-xs sm:text-sm transition-colors">Cancelar</button>
                <button type="submit" disabled={isSubmitting} className="bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white px-5 sm:px-6 py-2.5 rounded-xl font-bold shadow-md shadow-blue-200 transition-all active:scale-95 text-xs sm:text-sm cursor-pointer">{isSubmitting ? 'Guardando...' : 'Guardar Privilegios'}</button>
              </div>
            </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
