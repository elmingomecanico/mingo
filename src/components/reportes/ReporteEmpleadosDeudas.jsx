import React, { useState, useEffect, useMemo } from 'react';
import { ref, onValue, update } from 'firebase/database';
import { rtdb } from '../../firebase';
import {
  Users, HandCoins, DollarSign, CreditCard, Wallet, Printer, Search,
  Building2, Edit3, Trash2, CheckCircle2, AlertCircle, Eye, BookOpen, Calendar, Banknote, Download
} from 'lucide-react';
import { exportToCSV } from '../../utils/exportUtils';
import toast from 'react-hot-toast';
import { useConfirm } from '../../context/ConfirmContext';
import { reverseAndDeleteEmployeeDebt, logSystemAudit } from '../../utils/integrityService';
import { can } from '../../utils/routePermissions';
import { round2, sanitizeDecimalInput, parseDecimalInput } from '../../utils/numberUtils';
import { payEmployeeDebt, getSelectableTurnos, normalizePaymentMethod } from '../../utils/cashTurnoService';
import {
  getLocalDateKey, getOffsetDateKey, getDocBranch, matchesDateFilter, getPeriodLabel, formatSucursalLabel, formatSucursalShort, formatDateNI
} from '../../utils/dateUtils';
import ModuleStatusBar from '../ui/ModuleStatusBar';

export default function ReporteEmpleadosDeudas({
  user,
  filtroSucursalProp = null,
  onChangeSucursal = null
}) {
  const { confirmWithReason } = useConfirm();
  const isSuperAdmin = can(user, 'rrhh.deudas.editar_eliminar');
  const isAdminOrSuper = user?.rol === 'SuperAdmin' || user?.rol === 'Administrador';
  const canGestionarDeudas = can(user, 'rrhh.deudas.gestionar');

  const [deudas, setDeudas] = useState([]);
  const [usuarios, setUsuarios] = useState([]);
  const [sucursales, setSucursales] = useState([]);
  const [ventas, setVentas] = useState([]);
  const [turnosCaja, setTurnosCaja] = useState([]);
  const [cuentasBancarias, setCuentasBancarias] = useState([]);
  const [loading, setLoading] = useState(true);

  const [internalSucursal, setInternalSucursal] = useState('Todas');
  const filtroSucursal = filtroSucursalProp !== null ? filtroSucursalProp : internalSucursal;
  const setFiltroSucursal = (val) => {
    if (onChangeSucursal) onChangeSucursal(val);
    else setInternalSucursal(val);
  };

  const [filtroTipo, setFiltroTipo] = useState('Todos'); // 'Todos' | 'Crédito' | 'Adelanto' | 'Préstamo'
  const [filtroEstado, setFiltroEstado] = useState('Todos'); // 'Todos' | 'Activo' | 'Pagado'
  const [filtroEmpleado, setFiltroEmpleado] = useState('Todos');
  const [filtroPeriodo, setFiltroPeriodo] = useState('todo');
  const [fechaEspecifica, setFechaEspecifica] = useState(() => getLocalDateKey());
  const [fechaDesde, setFechaDesde] = useState(() => getOffsetDateKey(-6));
  const [fechaHasta, setFechaHasta] = useState(() => getLocalDateKey());
  const [search, setSearch] = useState('');

  // Modal de Abono / Liquidación de Deuda de Empleado
  const [abonoDeuda, setAbonoDeuda] = useState(null);
  const [abonoSubmitting, setAbonoSubmitting] = useState(false);
  const [abonoForm, setAbonoForm] = useState({
    monto: '',
    metodo_pago: 'Efectivo',
    destino_efectivo: '',
    id_turno: '',
    id_cuenta_bancaria: '',
    referencia: '',
    observacion: ''
  });

  // Modal de Edición SuperAdmin
  const [editingDeuda, setEditingDeuda] = useState(null);
  const [editForm, setEditForm] = useState({
    id_empleado: '',
    tipo: 'Adelanto',
    monto_total: '',
    cuota_por_pago: '',
    saldo_pendiente: '',
    sucursal: 'SUC-01',
    motivo: '',
    estado: 'Activo'
  });

  useEffect(() => {
    const unsubDeudas = onValue(ref(rtdb, 'deudas_empleados'), (snap) => {
      if (snap.exists()) {
        const val = snap.val();
        const list = Object.keys(val).map(k => ({ id: k, ...val[k] }));
        list.sort((a, b) => new Date(b.fecha_creacion || 0) - new Date(a.fecha_creacion || 0));
        setDeudas(list);
      } else {
        setDeudas([]);
      }
      setLoading(false);
    }, () => setLoading(false));

    const unsubUsr = onValue(ref(rtdb, 'usuarios'), (snap) => {
      if (snap.exists()) {
        setUsuarios(Object.keys(snap.val()).map(k => ({ id: k, ...snap.val()[k] })));
      } else {
        setUsuarios([]);
      }
    });

    const unsubSuc = onValue(ref(rtdb, 'configuracion/sucursales'), (snap) => {
      if (snap.exists()) {
        setSucursales(Object.entries(snap.val()).map(([id, v]) => ({ id, ...v })).filter(s => s.estado !== 'Inactiva'));
      } else {
        setSucursales([]);
      }
    });

    const unsubVen = onValue(ref(rtdb, 'ventas'), (snap) => {
      if (snap.exists()) {
        setVentas(Object.keys(snap.val()).map(k => ({ id: k, ...snap.val()[k] })));
      } else {
        setVentas([]);
      }
    });

    const unsubTurnos = onValue(ref(rtdb, 'turnos_caja'), (snap) => {
      if (snap.exists()) {
        setTurnosCaja(Object.entries(snap.val()).map(([id, v]) => ({ id, ...v })));
      } else {
        setTurnosCaja([]);
      }
    });

    const unsubBancos = onValue(ref(rtdb, 'cuentas_bancarias'), (snap) => {
      if (snap.exists()) {
        setCuentasBancarias(
          Object.entries(snap.val())
            .map(([id, v]) => ({ id, ...v }))
            .filter(c => c && c.estado !== 'Inactiva')
        );
      } else {
        setCuentasBancarias([]);
      }
    });

    return () => {
      unsubDeudas();
      unsubUsr();
      unsubSuc();
      unsubVen();
      unsubTurnos();
      unsubBancos();
    };
  }, []);

  const usuariosMap = useMemo(() => {
    const m = {};
    usuarios.forEach(u => {
      m[u.id] = u;
    });
    return m;
  }, [usuarios]);

  const ventasMap = useMemo(() => {
    const m = {};
    ventas.forEach(v => {
      m[v.id] = v;
    });
    return m;
  }, [ventas]);

  const dateFilterParams = useMemo(() => ({
    periodo: filtroPeriodo,
    fechaEspecifica,
    fechaDesde,
    fechaHasta
  }), [filtroPeriodo, fechaEspecifica, fechaDesde, fechaHasta]);

  const filteredDeudas = useMemo(() => {
    return deudas.filter(d => {
      const empObj = usuariosMap[d.id_empleado];
      const branchId = d.sucursal || empObj?.id_sucursal || 'SUC-01';
      if (filtroSucursal !== 'Todas' && branchId !== filtroSucursal) return false;
      if (filtroTipo !== 'Todos' && d.tipo !== filtroTipo) return false;
      if (filtroEstado !== 'Todos' && (d.estado || 'Activo') !== filtroEstado) return false;
      if (filtroEmpleado !== 'Todos' && d.id_empleado !== filtroEmpleado) return false;
      if (!matchesDateFilter(d.fecha_creacion, dateFilterParams)) return false;

      if (search.trim()) {
        const q = search.toLowerCase();
        const empName = d.nombre_empleado || empObj?.nombre_completo || '';
        const ventaRel = d.id_factura ? ventasMap[d.id_factura] : null;
        const ventaItemsSearch = Array.isArray(ventaRel?.items)
          ? ventaRel.items.map(i => `${i.name || i.nombre || ''} ${i.detalle_servicio || ''}`).join(' ')
          : '';
        const txt = [
          empName,
          d.tipo,
          d.motivo,
          d.numero_factura,
          ventaRel?.numero_factura,
          d.items_resumen,
          ventaItemsSearch,
          d.desembolso_etiqueta
        ].filter(Boolean).join(' ').toLowerCase();
        if (!txt.includes(q)) return false;
      }
      return true;
    });
  }, [deudas, usuariosMap, ventasMap, filtroSucursal, filtroTipo, filtroEstado, filtroEmpleado, dateFilterParams, search]);

  // Resumen consolidado por empleado (siempre muestra saldos según filtros)
  const resumenPorEmpleado = useMemo(() => {
    const map = {};
    filteredDeudas.forEach(d => {
      const empId = d.id_empleado || 'SIN-ID';
      const empObj = usuariosMap[empId];
      const nombre = d.nombre_empleado || empObj?.nombre_completo || 'Empleado Desconocido';
      const cargo = empObj?.funcion || 'Personal';
      const sucursal = d.sucursal || empObj?.id_sucursal || 'SUC-01';

      if (!map[empId]) {
        map[empId] = {
          id: empId,
          nombre,
          cargo,
          sucursal,
          creditoSaldo: 0,
          adelantoSaldo: 0,
          prestamoSaldo: 0,
          totalSaldo: 0,
          totalOriginal: 0,
          movCount: 0,
          activosCount: 0
        };
      }

      const saldo = Number(d.saldo_pendiente || 0);
      const orig = Number(d.monto_total || 0);
      const isAct = (d.estado || 'Activo') === 'Activo' && saldo > 0;

      map[empId].movCount += 1;
      map[empId].totalOriginal += orig;
      if (isAct) {
        map[empId].activosCount += 1;
        map[empId].totalSaldo += saldo;
        if (d.tipo === 'Crédito') map[empId].creditoSaldo += saldo;
        else if (d.tipo === 'Adelanto') map[empId].adelantoSaldo += saldo;
        else if (d.tipo === 'Préstamo') map[empId].prestamoSaldo += saldo;
      }
    });

    return Object.values(map).sort((a, b) => b.totalSaldo - a.totalSaldo || a.nombre.localeCompare(b.nombre));
  }, [filteredDeudas, usuariosMap]);

  // KPIs ejecutivos
  const kpis = useMemo(() => {
    let totalPendiente = 0;
    let creditoPend = 0;
    let creditoCount = 0;
    let adelantoPend = 0;
    let adelantoCount = 0;
    let prestamoPend = 0;
    let prestamoCount = 0;
    const empleadosConDeuda = new Set();

    filteredDeudas.forEach(d => {
      const saldo = Number(d.saldo_pendiente || 0);
      const isAct = (d.estado || 'Activo') === 'Activo' && saldo > 0;

      if (d.tipo === 'Crédito') {
        creditoCount++;
        if (isAct) creditoPend += saldo;
      } else if (d.tipo === 'Adelanto') {
        adelantoCount++;
        if (isAct) adelantoPend += saldo;
      } else if (d.tipo === 'Préstamo') {
        prestamoCount++;
        if (isAct) prestamoPend += saldo;
      }

      if (isAct) {
        totalPendiente += saldo;
        if (d.id_empleado) empleadosConDeuda.add(d.id_empleado);
      }
    });

    return {
      totalPendiente,
      empleadosCount: empleadosConDeuda.size,
      creditoPend,
      creditoCount,
      adelantoPend,
      adelantoCount,
      prestamoPend,
      prestamoCount
    };
  }, [filteredDeudas]);

  const selectableTurnos = useMemo(
    () => getSelectableTurnos(turnosCaja, { includeClosedDays: isAdminOrSuper ? 14 : 0 }),
    [turnosCaja, isAdminOrSuper]
  );

  const openAbonoModal = (d) => {
    const saldo = Number(d.saldo_pendiente || 0);
    setAbonoDeuda(d);
    setAbonoForm({
      monto: saldo > 0 ? saldo.toFixed(2) : '',
      metodo_pago: 'Efectivo',
      destino_efectivo: '',
      id_turno: '',
      id_cuenta_bancaria: cuentasBancarias[0]?.id || '',
      referencia: '',
      observacion: ''
    });
  };

  const handleSaveAbono = async (e) => {
    e.preventDefault();
    if (!abonoDeuda || abonoSubmitting) return;
    const monto = Number(abonoForm.monto);
    const normMetodo = normalizePaymentMethod(abonoForm.metodo_pago);
    const esEfectivo = normMetodo === 'Efectivo';
    const esBancario = normMetodo === 'Transferencia' || normMetodo === 'Tarjeta' || normMetodo === 'Cheque';

    if (!monto || monto <= 0) return toast.error('Ingresa un monto mayor a 0.');
    if (monto > Number(abonoDeuda.saldo_pendiente || 0) + 0.009) {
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

    const empObj = usuariosMap[abonoDeuda.id_empleado];
    const empName = abonoDeuda.nombre_empleado || empObj?.nombre_completo || 'Empleado';
    const turnoObj = esEfectivo && abonoForm.destino_efectivo === 'caja_pos'
      ? selectableTurnos.find(t => t.id === abonoForm.id_turno) || null
      : null;
    const cuentaObj = esBancario
      ? cuentasBancarias.find(c => c.id === abonoForm.id_cuenta_bancaria) || null
      : null;

    setAbonoSubmitting(true);
    const toastId = toast.loading('Registrando devolución / abono...');
    try {
      const res = await payEmployeeDebt({
        deuda: abonoDeuda,
        empleadoNombre: empName,
        monto,
        metodoPago: abonoForm.metodo_pago,
        destinoEfectivo: abonoForm.destino_efectivo,
        turnoObj,
        cuentaBancariaObj: cuentaObj,
        referencia: abonoForm.referencia,
        observacion: abonoForm.observacion,
        usuario: user?.nombre_completo || user?.usuario || 'Administrador',
        sucursal: abonoDeuda.sucursal || empObj?.id_sucursal || 'SUC-01'
      });
      toast.success(
        res.nuevoSaldo <= 0.009
          ? `Deuda de ${empName} liquidada totalmente`
          : `Abono de C$ ${monto.toFixed(2)} registrado. Nuevo saldo: C$ ${res.nuevoSaldo.toFixed(2)}`,
        { id: toastId }
      );
      setAbonoDeuda(null);
    } catch (err) {
      toast.error('Error al registrar abono: ' + err.message, { id: toastId });
    } finally {
      setAbonoSubmitting(false);
    }
  };

  const handleOpenEdit = (d) => {
    const empObj = usuariosMap[d.id_empleado];
    setEditingDeuda(d);
    setEditForm({
      id_empleado: d.id_empleado || '',
      tipo: d.tipo || 'Adelanto',
      monto_total: String(d.monto_total ?? ''),
      cuota_por_pago: String(d.cuota_por_pago ?? ''),
      saldo_pendiente: String(d.saldo_pendiente ?? ''),
      sucursal: d.sucursal || empObj?.id_sucursal || 'SUC-01',
      motivo: d.motivo || '',
      estado: d.estado || 'Activo'
    });
  };

  const [savingEdit, setSavingEdit] = useState(false);
  const handleSaveEdit = async (e) => {
    e.preventDefault();
    if (savingEdit || !editingDeuda) return;
    const montoTotal = round2(parseDecimalInput(editForm.monto_total) || 0);
    const cuotaPago = round2(parseDecimalInput(editForm.cuota_por_pago) || 0);
    const saldoPend = round2(parseDecimalInput(editForm.saldo_pendiente) || 0);

    if (montoTotal <= 0 || saldoPend < 0) {
      return toast.error('Verifica el monto total y saldo pendiente');
    }
    if (saldoPend > montoTotal + 0.009) {
      return toast.error('El saldo pendiente no puede superar el monto total');
    }

    setSavingEdit(true);
    try {
      const empObj = usuariosMap[editForm.id_empleado];
      await update(ref(rtdb, `deudas_empleados/${editingDeuda.id}`), {
        id_empleado: editForm.id_empleado,
        nombre_empleado: empObj?.nombre_completo || editingDeuda.nombre_empleado || '',
        tipo: editForm.tipo,
        monto_total: montoTotal,
        cuota_por_pago: cuotaPago,
        saldo_pendiente: saldoPend,
        sucursal: editForm.sucursal,
        motivo: editForm.motivo.trim(),
        estado: saldoPend <= 0 ? 'Pagado' : editForm.estado,
        editado_por: user?.nombre_completo || 'SuperAdmin',
        fecha_edicion: new Date().toISOString()
      });
      await logSystemAudit({
        modulo: 'RRHH / Deudas',
        accion: 'EDITAR_DEUDA_EMPLEADO',
        entidadId: editingDeuda.id,
        referencia: empObj?.nombre_completo || editingDeuda.nombre_empleado || '',
        sucursal: editForm.sucursal,
        usuario: user?.nombre_completo || 'SuperAdmin',
        monto: saldoPend,
        resumen: `Deuda editada desde Reporte (${editForm.tipo}): total=${montoTotal.toFixed(2)}, saldo=${saldoPend.toFixed(2)}.`
      }).catch(() => {});
      toast.success('Movimiento de empleado actualizado');
      setEditingDeuda(null);
    } catch (err) {
      toast.error('Error al actualizar: ' + err.message);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeleteDeuda = async (d) => {
    if (!isSuperAdmin) {
      return toast.error('No tienes permiso para eliminar deudas o adelantos de empleados.');
    }
    const empName = d.nombre_empleado || usuariosMap[d.id_empleado]?.nombre_completo || 'Empleado';
    const motivo = await confirmWithReason({
      title: '¿Eliminar Deuda / Adelanto de Empleado?',
      message: `Se eliminará el registro de ${d.tipo} por C$ ${Number(d.monto_total || 0).toFixed(2)} para "${empName}".\n\nSi este adelanto ya salió de Caja POS, Banco o Contabilidad, también se revertirá automáticamente y quedará registrado en la Bitácora de Auditoría.`,
      confirmText: 'Sí, Eliminar y Revertir',
      cancelText: 'Cancelar',
      isDanger: true,
      reasonLabel: 'Motivo obligatorio de eliminación'
    });
    if (!motivo) return;
    const toastId = toast.loading('Eliminando deuda y revirtiendo movimientos vinculados...');
    try {
      const res = await reverseAndDeleteEmployeeDebt(d, user?.nombre_completo || 'SuperAdmin', motivo);
      const revTxt = (res.reversedCash > 0 || res.reversedBank > 0)
        ? ` (Caja revertida: C$ ${res.reversedCash.toFixed(2)}, Banco: C$ ${res.reversedBank.toFixed(2)})`
        : '';
      toast.success(`Registro eliminado y auditado${revTxt}`, { id: toastId });
    } catch (err) {
      toast.error('No se pudo eliminar: ' + err.message, { id: toastId, duration: 6000 });
    }
  };

  return (
    <div className="space-y-2.5 animate-in fade-in duration-300">
      {/* BARRA DE FILTROS COMPACTA + BOTÓN IMPRIMIR */}
      <div className="no-print bg-white p-2.5 rounded-xl border border-gray-200 shadow-xs space-y-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="relative flex-1 min-w-[180px]">
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar colaborador, factura, motivo u origen..."
              className="w-full pl-8 pr-2.5 py-1.5 text-xs border border-gray-200 rounded-lg outline-none focus:ring-2 focus:ring-indigo-500 bg-gray-50 focus:bg-white"
            />
            <Search size={14} className="absolute left-2.5 top-2 text-gray-400" />
          </div>

          <select
            value={filtroSucursal}
            onChange={(e) => setFiltroSucursal(e.target.value)}
            className="border border-gray-200 bg-gray-50 px-2 py-1.5 rounded-lg text-xs font-bold text-gray-700 outline-none cursor-pointer"
          >
            <option value="Todas">Todas las Sucursales</option>
            {sucursales.map(s => (
              <option key={s.id} value={s.id}>{formatSucursalLabel(s.id, sucursales)}</option>
            ))}
          </select>

          <select
            value={filtroEmpleado}
            onChange={(e) => setFiltroEmpleado(e.target.value)}
            className="border border-gray-200 bg-gray-50 px-2 py-1.5 rounded-lg text-xs font-bold text-gray-700 outline-none cursor-pointer"
          >
            <option value="Todos">Todos los Empleados</option>
            {usuarios.map(u => (
              <option key={u.id} value={u.id}>{u.nombre_completo}</option>
            ))}
          </select>

          <select
            value={filtroTipo}
            onChange={(e) => setFiltroTipo(e.target.value)}
            className="border border-gray-200 bg-gray-50 px-2 py-1.5 rounded-lg text-xs font-bold text-gray-700 outline-none cursor-pointer"
          >
            <option value="Todos">Todos los Tipos</option>
            <option value="Crédito">Créditos (POS)</option>
            <option value="Adelanto">Adelantos</option>
            <option value="Préstamo">Préstamos</option>
          </select>

          <select
            value={filtroEstado}
            onChange={(e) => setFiltroEstado(e.target.value)}
            className="border border-gray-200 bg-gray-50 px-2 py-1.5 rounded-lg text-xs font-bold text-gray-700 outline-none cursor-pointer"
          >
            <option value="Todos">Activos y Pagados</option>
            <option value="Activo">Con Saldo Pendiente</option>
            <option value="Pagado">Pagados / Liquidados</option>
          </select>

          <select
            value={filtroPeriodo}
            onChange={(e) => setFiltroPeriodo(e.target.value)}
            className="border border-gray-200 bg-gray-50 px-2 py-1.5 rounded-lg text-xs font-bold text-gray-700 outline-none cursor-pointer"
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
              className="border border-gray-200 bg-gray-50 px-2 py-1.5 rounded-lg text-xs font-bold text-gray-700 outline-none"
            />
          )}

          {filtroPeriodo === 'rango' && (
            <div className="flex items-center gap-1">
              <input
                type="date"
                value={fechaDesde}
                onChange={(e) => setFechaDesde(e.target.value)}
                className="border border-gray-200 bg-gray-50 px-2 py-1.5 rounded-lg text-xs font-bold text-gray-700 outline-none"
              />
              <span className="text-xs font-bold text-gray-400">a</span>
              <input
                type="date"
                value={fechaHasta}
                onChange={(e) => setFechaHasta(e.target.value)}
                className="border border-gray-200 bg-gray-50 px-2 py-1.5 rounded-lg text-xs font-bold text-gray-700 outline-none"
              />
            </div>
          )}

          <div className="flex items-center gap-1.5 ml-auto shrink-0">
            <button
              type="button"
              onClick={() => {
                exportToCSV(
                  'deudas_empleados',
                  ['Fecha', 'Empleado', 'Tipo', 'Sucursal', 'Motivo', 'Monto Total', 'Saldo Pendiente', 'Cuota', 'Estado'],
                  filteredDeudas.map((d) => [
                    (d.fecha_creacion || d.fecha) ? formatDateNI(d.fecha_creacion || d.fecha) : '',
                    d.nombre_empleado || usuariosMap[d.id_empleado]?.nombre_completo || 'Empleado',
                    d.tipo || 'Adelanto',
                    formatSucursalLabel(d.sucursal || usuariosMap[d.id_empleado]?.id_sucursal || 'SUC-01', sucursales),
                    d.motivo || '',
                    Number(d.monto_total || 0).toFixed(2),
                    Number(d.saldo_pendiente || 0).toFixed(2),
                    Number(d.cuota_por_pago || 0).toFixed(2),
                    d.estado || 'Activo'
                  ])
                );
              }}
              className="bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 px-3 py-1.5 rounded-lg font-bold text-xs flex items-center gap-1.5 cursor-pointer"
              title="Exportar deudas filtradas a Excel / CSV"
            >
              <Download size={14} /> CSV
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="bg-indigo-600 hover:bg-indigo-700 text-white px-3 py-1.5 rounded-lg font-bold text-xs flex items-center gap-1.5 shadow-xs cursor-pointer"
            >
              <Printer size={14} /> Imprimir
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between text-[11px] text-gray-500">
          <span>
            Alcance: <strong>{formatSucursalLabel(filtroSucursal, sucursales)}</strong> • <strong>{getPeriodLabel(dateFilterParams)}</strong>
          </span>
          {filtroEmpleado !== 'Todos' && (
            <button
              type="button"
              onClick={() => setFiltroEmpleado('Todos')}
              className="text-indigo-600 font-bold hover:underline cursor-pointer"
            >
              Ver todos los colaboradores
            </button>
          )}
        </div>
      </div>

      {/* TABLA 1: RESUMEN CONSOLIDADO POR EMPLEADO */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-xs overflow-hidden">
        <div className="px-3 py-2 border-b border-gray-100 bg-gray-50/70 flex items-center justify-between">
          <h3 className="font-black text-xs sm:text-sm text-gray-800 flex items-center gap-1.5">
            <Building2 size={14} className="text-indigo-600" />
            Resumen de Saldo por Colaborador ({resumenPorEmpleado.length})
          </h3>
          <span className="text-[11px] text-gray-500 font-medium">Desglose por tipo de deuda</span>
        </div>

        <div className="overflow-x-auto custom-scrollbar">
          <table className="w-full text-left text-sm whitespace-nowrap">
            <thead className="bg-gray-50 text-gray-500 font-bold border-b border-gray-100 text-xs uppercase">
              <tr>
                <th className="p-3.5">Empleado / Cargo</th>
                <th className="p-3.5">Sucursal</th>
                <th className="p-3.5 text-right">Crédito Repuestos</th>
                <th className="p-3.5 text-right">Adelantos</th>
                <th className="p-3.5 text-right">Préstamos</th>
                <th className="p-3.5 text-right">Total Pendiente</th>
                <th className="p-3.5 text-right">Histórico Original</th>
                <th className="p-3.5 text-center no-print">Detalle</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading ? (
                <tr><td colSpan="8" className="p-8 text-center text-gray-400">Cargando reporte de empleados...</td></tr>
              ) : resumenPorEmpleado.length === 0 ? (
                <tr><td colSpan="8" className="p-8 text-center text-gray-400">No hay registros de deudas con los filtros actuales.</td></tr>
              ) : (
                resumenPorEmpleado.map(row => (
                  <tr key={row.id} className="hover:bg-gray-50 transition-colors">
                    <td className="p-3.5">
                      <div className="font-bold text-gray-800">{row.nombre}</div>
                      <div className="text-[11px] text-gray-500">{row.cargo} • {row.movCount} mov(s)</div>
                    </td>
                    <td className="p-3.5 text-xs font-semibold text-gray-600">
                      {formatSucursalLabel(row.sucursal, sucursales)}
                    </td>
                    <td className="p-3.5 text-right font-semibold text-blue-700">
                      C$ {row.creditoSaldo.toFixed(2)}
                    </td>
                    <td className="p-3.5 text-right font-semibold text-orange-600">
                      C$ {row.adelantoSaldo.toFixed(2)}
                    </td>
                    <td className="p-3.5 text-right font-semibold text-purple-700">
                      C$ {row.prestamoSaldo.toFixed(2)}
                    </td>
                    <td className="p-3.5 text-right font-black text-rose-600 text-base">
                      C$ {row.totalSaldo.toFixed(2)}
                    </td>
                    <td className="p-3.5 text-right text-xs text-gray-500 font-medium">
                      C$ {row.totalOriginal.toFixed(2)}
                    </td>
                    <td className="p-3.5 text-center no-print">
                      <button
                        type="button"
                        onClick={() => setFiltroEmpleado(filtroEmpleado === row.id ? 'Todos' : row.id)}
                        className="inline-flex items-center gap-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 px-3 py-1 rounded-lg text-xs font-bold cursor-pointer"
                      >
                        <Eye size={13} /> {filtroEmpleado === row.id ? 'Ver Todos' : 'Filtrar'}
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* TABLA 2: DETALLE DE MOVIMIENTOS POR EMPLEADO */}
      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-gray-100 bg-gray-50/70 flex items-center justify-between">
          <h3 className="font-black text-sm text-gray-800 flex items-center gap-2">
            <Calendar size={16} className="text-indigo-600" />
            Detalle Completo de Movimientos ({filteredDeudas.length})
          </h3>
          {isSuperAdmin && (
            <span className="text-[11px] font-bold text-indigo-700 bg-indigo-50 px-2.5 py-1 rounded-full">
              Modo SuperAdmin: puedes editar o eliminar registros erróneos
            </span>
          )}
        </div>

        <div className="overflow-x-auto custom-scrollbar">
          <table className="w-full text-left text-xs sm:text-sm">
            <thead className="bg-gray-50 text-gray-500 font-bold border-b border-gray-100 text-[11px] uppercase">
              <tr>
                <th className="px-3 py-3">Fecha / Sede</th>
                <th className="px-3 py-3">Empleado / Tipo</th>
                <th className="px-3 py-3">Detalle / Factura</th>
                <th className="px-3 py-3">Origen del Dinero</th>
                <th className="px-3 py-3 text-right">Original / Cuota</th>
                <th className="px-3 py-3 text-right">Pendiente / Estado</th>
                <th className="px-3 py-3 text-center no-print sticky right-0 bg-gray-50 z-20 shadow-[-4px_0_8px_-4px_rgba(0,0,0,0.08)]">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filteredDeudas.length === 0 ? (
                <tr><td colSpan={7} className="p-8 text-center text-gray-400">No hay movimientos para mostrar.</td></tr>
              ) : (
                filteredDeudas.map(d => {
                  const empObj = usuariosMap[d.id_empleado];
                  const empName = d.nombre_empleado || empObj?.nombre_completo || 'Desconocido';
                  const branchId = d.sucursal || empObj?.id_sucursal || 'SUC-01';
                  const ventaRel = d.id_factura ? ventasMap[d.id_factura] : null;
                  const facturaNum = d.numero_factura || ventaRel?.numero_factura || null;
                  const itemsTxt = (Array.isArray(ventaRel?.items) && ventaRel.items.length > 0)
                    ? ventaRel.items
                        .map(i => `${i.cantidad ?? i.qty ?? 1}x ${i.name || i.nombre || 'Art.'}${i.detalle_servicio ? ` (${i.detalle_servicio})` : ''}`)
                        .join(', ')
                    : (d.items_resumen || '');

                  return (
                    <tr key={d.id} className="group hover:bg-gray-50 transition-colors">
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <div className="text-xs text-gray-700 font-mono font-bold">
                          {d.fecha_creacion ? formatDateNI(d.fecha_creacion) : '-'}
                        </div>
                        <span
                          className="inline-block mt-1 bg-slate-100 text-slate-700 border border-slate-200 px-1.5 py-0.5 rounded text-[10px] font-extrabold uppercase"
                          title={formatSucursalLabel(branchId, sucursales)}
                        >
                          {formatSucursalShort(branchId, sucursales)}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 whitespace-normal max-w-[190px]">
                        <div className="font-bold text-gray-800">{empName}</div>
                        <span className={`inline-block mt-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                          d.tipo === 'Adelanto'
                            ? 'border-orange-200 text-orange-700 bg-orange-50'
                            : d.tipo === 'Préstamo'
                            ? 'border-purple-200 text-purple-700 bg-purple-50'
                            : 'border-blue-200 text-blue-700 bg-blue-50'
                        }`}>
                          {d.tipo}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 whitespace-normal min-w-[180px] max-w-[270px] break-words text-xs">
                        {facturaNum && (
                          <span className="font-mono font-bold text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded mr-1">
                            {facturaNum}
                          </span>
                        )}
                        <span className="text-gray-700 font-medium">{d.motivo || '-'}</span>
                        {itemsTxt && (
                          <div className="text-[11px] text-gray-500 mt-0.5 leading-snug">{itemsTxt}</div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 whitespace-normal max-w-[165px] text-xs">
                        {d.desembolso_registrado ? (
                          <span className="inline-flex items-center gap-1 font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full leading-snug">
                            <CheckCircle2 size={11} className="shrink-0" /> {d.desembolso_etiqueta || 'Registrado'}
                          </span>
                        ) : d.tipo === 'Crédito' || d.desembolso_origen === 'sin_desembolso' ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-gray-600 bg-gray-100 px-2 py-0.5 rounded-full leading-snug">
                            <BookOpen size={11} className="shrink-0" /> {d.desembolso_etiqueta || 'Crédito POS / sin salida'}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 font-bold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full leading-snug">
                            <AlertCircle size={11} className="shrink-0" /> Sin salida en caja/banco
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right text-xs whitespace-nowrap">
                        <div className="text-gray-700 font-bold">C$ {Number(d.monto_total || 0).toFixed(2)}</div>
                        <div className="text-[11px] text-gray-400 mt-0.5">Cuota: C$ {Number(d.cuota_por_pago || 0).toFixed(2)}</div>
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        <div className="font-black text-rose-600 text-sm">
                          C$ {Number(d.saldo_pendiente || 0).toFixed(2)}
                        </div>
                        <span className={`inline-block mt-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          d.estado === 'Activo' ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'
                        }`}>
                          {d.estado || 'Activo'}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-center no-print sticky right-0 bg-white group-hover:bg-gray-50 z-10 shadow-[-4px_0_8px_-4px_rgba(0,0,0,0.06)] whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {(d.estado || 'Activo') !== 'Pagado' && Number(d.saldo_pendiente || 0) > 0 && canGestionarDeudas && (
                            <button
                              type="button"
                              onClick={() => openAbonoModal(d)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold shadow-xs cursor-pointer"
                              title="Registrar abono o devolución total"
                            >
                              <Banknote size={13} /> Abonar
                            </button>
                          )}
                          {isSuperAdmin && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleOpenEdit(d)}
                                className="p-1.5 text-gray-500 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg cursor-pointer"
                                title="Corregir registro (SuperAdmin)"
                              >
                                <Edit3 size={14} />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteDeuda(d)}
                                className="p-1.5 text-gray-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer"
                                title="Eliminar registro (SuperAdmin)"
                              >
                                <Trash2 size={14} />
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

      <ModuleStatusBar
        variant="sticky"
        items={[
          {
            icon: DollarSign,
            iconClass: 'text-rose-400 shrink-0',
            label: 'Cartera Total',
            value: `C$ ${kpis.totalPendiente.toLocaleString('es-NI', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
            valueClass: 'font-black text-rose-300',
            sub: `${kpis.empleadosCount} colab.`
          },
          {
            icon: CreditCard,
            iconClass: 'text-sky-400 shrink-0',
            label: 'Créditos Rep.',
            value: `C$ ${kpis.creditoPend.toLocaleString('es-NI', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
            valueClass: 'font-black text-sky-300',
            sub: `${kpis.creditoCount}`
          },
          {
            icon: Wallet,
            iconClass: 'text-amber-400 shrink-0',
            label: 'Adelantos',
            value: `C$ ${kpis.adelantoPend.toLocaleString('es-NI', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
            valueClass: 'font-black text-amber-300',
            sub: `${kpis.adelantoCount}`
          },
          {
            icon: HandCoins,
            iconClass: 'text-purple-400 shrink-0',
            label: 'Préstamos',
            value: `C$ ${kpis.prestamoPend.toLocaleString('es-NI', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
            valueClass: 'font-black text-purple-300',
            sub: `${kpis.prestamoCount}`
          }
        ]}
      />

      {/* MODAL ABONO / LIQUIDACIÓN DE DEUDA DE EMPLEADO */}
      {abonoDeuda && (() => {
        const empObj = usuariosMap[abonoDeuda.id_empleado];
        const empName = abonoDeuda.nombre_empleado || empObj?.nombre_completo || 'Empleado';
        const saldoActual = Number(abonoDeuda.saldo_pendiente || 0);
        const normMetodo = normalizePaymentMethod(abonoForm.metodo_pago);
        const esEfectivo = normMetodo === 'Efectivo';
        const esBancario = normMetodo === 'Transferencia' || normMetodo === 'Tarjeta' || normMetodo === 'Cheque';
        const openTurnos = selectableTurnos.filter(t => t.estado === 'Abierta');

        return (
          <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-3 backdrop-blur-sm animate-in fade-in overflow-hidden">
            <div className="bg-white rounded-2xl w-full max-w-md shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
              <div className="p-4 border-b border-emerald-100 bg-emerald-50 flex justify-between items-center">
                <div>
                  <h3 className="font-black text-base text-emerald-900 flex items-center gap-2">
                    <Banknote size={18} className="text-emerald-600" />
                    Abonar / Liquidar {abonoDeuda.tipo}
                  </h3>
                  <p className="text-xs text-emerald-700 font-medium">{empName}</p>
                </div>
                <button onClick={() => setAbonoDeuda(null)} className="text-gray-400 hover:text-gray-700 font-bold text-xl cursor-pointer">&times;</button>
              </div>
              <form onSubmit={handleSaveAbono} className="p-5 space-y-3.5 overflow-y-auto">
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 flex items-center justify-between">
                  <div>
                    <span className="text-[10px] font-bold uppercase text-slate-500 block">Saldo Pendiente</span>
                    <span className="text-lg font-black text-rose-600">C$ {saldoActual.toFixed(2)}</span>
                    {abonoDeuda.desembolso_etiqueta && (
                      <span className="block text-[10px] text-slate-500 mt-0.5">Origen: {abonoDeuda.desembolso_etiqueta}</span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setAbonoForm(p => ({ ...p, monto: saldoActual.toFixed(2) }))}
                    className="px-3 py-1.5 rounded-lg bg-emerald-100 hover:bg-emerald-200 text-emerald-800 text-xs font-black cursor-pointer"
                  >
                    Liquidar Total
                  </button>
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Monto a Devolver / Abonar (C$) *</label>
                  <input
                    required
                    type="text"
                    inputMode="decimal"
                    lang="en-US"
                    autoComplete="off"
                    value={abonoForm.monto}
                    onChange={(e) => setAbonoForm(p => ({ ...p, monto: sanitizeDecimalInput(e.target.value) }))}
                    className="w-full border border-emerald-300 bg-emerald-50/30 p-2.5 rounded-xl text-base font-black text-emerald-800 outline-none focus:ring-2 focus:ring-emerald-500 font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Método de Pago *</label>
                  <select
                    value={abonoForm.metodo_pago}
                    onChange={(e) => setAbonoForm(p => ({
                      ...p,
                      metodo_pago: e.target.value,
                      destino_efectivo: '',
                      id_turno: ''
                    }))}
                    className="w-full border border-gray-200 p-2.5 rounded-xl text-sm font-semibold bg-white outline-none focus:ring-2 focus:ring-emerald-500"
                  >
                    <option value="Efectivo">Efectivo</option>
                    <option value="Transferencia">Transferencia Bancaria</option>
                    <option value="Tarjeta">Tarjeta</option>
                    <option value="Cheque">Cheque</option>
                  </select>
                </div>

                {esEfectivo && (
                  <>
                    <div>
                      <label className="block text-xs font-bold text-gray-600 uppercase mb-1">
                        ¿A dónde ingresa el efectivo? *
                      </label>
                      <select
                        required
                        value={abonoForm.destino_efectivo}
                        onChange={(e) => setAbonoForm(p => ({
                          ...p,
                          destino_efectivo: e.target.value,
                          id_turno: e.target.value === 'caja_pos' ? (openTurnos[0]?.id || '') : ''
                        }))}
                        className="w-full border border-amber-300 bg-amber-50/40 p-2.5 rounded-xl text-sm font-bold text-gray-800 outline-none focus:ring-2 focus:ring-emerald-500"
                      >
                        <option value="">— Seleccionar destino del efectivo —</option>
                        <option value="caja_pos">Turno de Caja POS</option>
                        <option value="caja_gerencia">Caja General / Gerencia</option>
                      </select>
                      <p className="text-[11px] text-gray-500 mt-1">
                        {openTurnos.length > 0
                          ? `Hay ${openTurnos.length} turno(s) abierto(s) disponible(s).`
                          : 'No hay turnos abiertos; puedes elegir Caja General o un turno cerrado reciente (Admin).'}
                      </p>
                    </div>

                    {abonoForm.destino_efectivo === 'caja_pos' && (
                      <div>
                        <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Seleccionar Turno de Caja POS *</label>
                        <select
                          required
                          value={abonoForm.id_turno}
                          onChange={(e) => setAbonoForm(p => ({ ...p, id_turno: e.target.value }))}
                          className="w-full border border-gray-200 p-2.5 rounded-xl text-xs font-bold bg-white outline-none focus:ring-2 focus:ring-emerald-500"
                        >
                          <option value="">— Seleccionar turno —</option>
                          {selectableTurnos.map(t => (
                            <option key={t.id} value={t.id}>
                              {t.numero_turno || t.id} · {formatSucursalShort(t.sucursal, sucursales)} · {t.estado === 'Abierta' ? '🟢 Abierta' : '⚪ Cerrada'} ({t.cajero_nombre || t.cajero || 'Caja'})
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </>
                )}

                {esBancario && (
                  <>
                    <div>
                      <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Cuenta Bancaria Destino *</label>
                      <select
                        required
                        value={abonoForm.id_cuenta_bancaria}
                        onChange={(e) => setAbonoForm(p => ({ ...p, id_cuenta_bancaria: e.target.value }))}
                        className="w-full border border-gray-200 p-2.5 rounded-xl text-sm font-semibold bg-white outline-none focus:ring-2 focus:ring-emerald-500"
                      >
                        <option value="">— Seleccionar cuenta bancaria —</option>
                        {cuentasBancarias.map(c => (
                          <option key={c.id} value={c.id}>
                            {c.alias || c.banco} ({c.moneda || 'NIO'})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Referencia / Comprobante</label>
                      <input
                        type="text"
                        value={abonoForm.referencia}
                        onChange={(e) => setAbonoForm(p => ({ ...p, referencia: e.target.value }))}
                        placeholder="N° de transferencia o voucher"
                        className="w-full border border-gray-200 p-2.5 rounded-xl text-sm outline-none focus:ring-2 focus:ring-emerald-500"
                      />
                    </div>
                  </>
                )}

                <div>
                  <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Observación (opcional)</label>
                  <input
                    type="text"
                    value={abonoForm.observacion}
                    onChange={(e) => setAbonoForm(p => ({ ...p, observacion: e.target.value }))}
                    placeholder="Ej. Devolución total del préstamo en efectivo"
                    className="w-full border border-gray-200 p-2.5 rounded-xl text-sm outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div className="pt-2 flex justify-end gap-2">
                  <button type="button" onClick={() => setAbonoDeuda(null)} className="px-4 py-2 rounded-xl text-gray-600 font-bold text-sm hover:bg-gray-100 cursor-pointer">
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={abonoSubmitting}
                    className="bg-emerald-600 hover:bg-emerald-700 disabled:bg-gray-300 text-white px-5 py-2 rounded-xl font-bold text-sm cursor-pointer"
                  >
                    {abonoSubmitting ? 'Guardando...' : 'Registrar Abono'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* MODAL EDICIÓN SUPERADMIN */}
      {editingDeuda && isSuperAdmin && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-3 backdrop-blur-sm animate-in fade-in overflow-hidden">
          <div className="bg-white rounded-2xl w-full max-w-md shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
            <div className="p-4 border-b border-gray-100 bg-indigo-50 flex justify-between items-center">
              <h3 className="font-black text-base text-gray-800">Corregir Movimiento de Empleado</h3>
              <button onClick={() => setEditingDeuda(null)} className="text-gray-400 hover:text-gray-700 font-bold text-xl">&times;</button>
            </div>
            <form onSubmit={handleSaveEdit} className="p-5 space-y-3.5 overflow-y-auto">
              <div>
                <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Empleado</label>
                <select
                  value={editForm.id_empleado}
                  onChange={(e) => setEditForm(p => ({ ...p, id_empleado: e.target.value }))}
                  className="w-full border border-gray-200 p-2.5 rounded-xl text-sm font-semibold bg-white"
                >
                  {usuarios.map(u => (
                    <option key={u.id} value={u.id}>{u.nombre_completo}</option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Tipo</label>
                  <select
                    value={editForm.tipo}
                    onChange={(e) => setEditForm(p => ({ ...p, tipo: e.target.value }))}
                    className="w-full border border-gray-200 p-2.5 rounded-xl text-sm font-semibold bg-white"
                  >
                    <option value="Adelanto">Adelanto</option>
                    <option value="Préstamo">Préstamo</option>
                    <option value="Crédito">Crédito</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Estado</label>
                  <select
                    value={editForm.estado}
                    onChange={(e) => setEditForm(p => ({ ...p, estado: e.target.value }))}
                    className="w-full border border-gray-200 p-2.5 rounded-xl text-sm font-semibold bg-white"
                  >
                    <option value="Activo">Activo</option>
                    <option value="Pagado">Pagado</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[11px] font-bold text-gray-600 uppercase mb-1">Original (C$)</label>
                  <input
                    required
                    type="text"
                    inputMode="decimal"
                    lang="en-US"
                    autoComplete="off"
                    value={editForm.monto_total}
                    onChange={(e) => setEditForm(p => ({ ...p, monto_total: sanitizeDecimalInput(e.target.value) }))}
                    className="w-full border border-gray-200 p-2 rounded-xl text-sm font-bold font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-gray-600 uppercase mb-1">Cuota (C$)</label>
                  <input
                    required
                    type="text"
                    inputMode="decimal"
                    lang="en-US"
                    autoComplete="off"
                    value={editForm.cuota_por_pago}
                    onChange={(e) => setEditForm(p => ({ ...p, cuota_por_pago: sanitizeDecimalInput(e.target.value) }))}
                    className="w-full border border-gray-200 p-2 rounded-xl text-sm font-bold font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-gray-600 uppercase mb-1">Pendiente (C$)</label>
                  <input
                    required
                    type="text"
                    inputMode="decimal"
                    lang="en-US"
                    autoComplete="off"
                    value={editForm.saldo_pendiente}
                    onChange={(e) => setEditForm(p => ({ ...p, saldo_pendiente: sanitizeDecimalInput(e.target.value) }))}
                    className="w-full border border-rose-300 bg-rose-50/40 p-2 rounded-xl text-sm font-black text-rose-700 font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Sucursal</label>
                <select
                  value={editForm.sucursal}
                  onChange={(e) => setEditForm(p => ({ ...p, sucursal: e.target.value }))}
                  className="w-full border border-gray-200 p-2.5 rounded-xl text-sm font-semibold bg-white"
                >
                  {sucursales.map(s => (
                    <option key={s.id} value={s.id}>{formatSucursalLabel(s.id, sucursales)}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Motivo / Detalle</label>
                <input
                  type="text"
                  value={editForm.motivo}
                  onChange={(e) => setEditForm(p => ({ ...p, motivo: e.target.value }))}
                  className="w-full border border-gray-200 p-2.5 rounded-xl text-sm"
                />
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button type="button" onClick={() => setEditingDeuda(null)} className="px-4 py-2 rounded-xl text-gray-600 font-bold text-sm hover:bg-gray-100">Cancelar</button>
                <button type="submit" className="bg-indigo-600 hover:bg-indigo-700 text-white px-5 py-2 rounded-xl font-bold text-sm">Guardar Corrección</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
