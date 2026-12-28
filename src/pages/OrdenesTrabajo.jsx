import React, { useState, useEffect } from 'react';
import { ref, onValue, update } from 'firebase/database';
import { rtdb } from '../firebase';
import { Wrench, Clock, CheckCircle2, User, FileText, DollarSign, Award, Trash2, Package, Building2, Lock, RotateCcw, ShieldAlert, Eye, X, Search, Play } from 'lucide-react';
import toast from 'react-hot-toast';
import { useConfirm } from '../context/ConfirmContext';
import { useAuth } from '../context/AuthContext';
import { logSystemAudit } from '../utils/integrityService';
import ModuleStatusBar from '../components/ui/ModuleStatusBar';
import {
  getLocalDateKey, getOffsetDateKey, getDocBranch, matchesDateFilter, formatSucursalLabel, formatDateNI
} from '../utils/dateUtils';

export default function OrdenesTrabajo() {
  const { confirmWithReason } = useConfirm();
  const { user } = useAuth();
  const isAdminOrSuper = user?.rol === 'SuperAdmin' || user?.rol === 'Administrador';
  const [ordenes, setOrdenes] = useState([]);
  const [sucursalesList, setSucursalesList] = useState([]);
  const [loading, setLoading] = useState(true);

  // Filtros
  const [estadoFilter, setEstadoFilter] = useState('Todas');
  const [mecanicoFilter, setMecanicoFilter] = useState('Todos');
  const [filtroSucursal, setFiltroSucursal] = useState('Todas');
  const [filtroPeriodo, setFiltroPeriodo] = useState('todo');
  const [fechaEspecifica, setFechaEspecifica] = useState(() => getLocalDateKey());
  const [fechaDesde, setFechaDesde] = useState(() => getOffsetDateKey(-6));
  const [fechaHasta, setFechaHasta] = useState(() => getLocalDateKey());
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedOtId, setSelectedOtId] = useState(null);

  // Catálogo de usuarios mecánicos para filtrar (solo útil para Admins)
  const [mecanicosDb, setMecanicosDb] = useState([]);

  useEffect(() => {
    // Si el usuario logueado es mecánico, auto-filtramos por su ID
    if (user.funcion === 'Mecánico') {
      setMecanicoFilter(user.id);
    }
  }, [user]);

  useEffect(() => {
    const otRef = ref(rtdb, 'ordenes_trabajo');
    const unsub = onValue(otRef, (snapshot) => {
      if (snapshot.exists()) {
        const val = snapshot.val();
        const parsed = Object.keys(val).map(key => ({ id: key, ...val[key] }));
        
        // Ordenar por fecha descendente
        parsed.sort((a, b) => new Date(b.fecha_creacion || 0) - new Date(a.fecha_creacion || 0));
        setOrdenes(parsed);
      } else {
        setOrdenes([]);
      }
      setLoading(false);
    });

    // Cargar mecánicos para el filtro
    const usersRef = ref(rtdb, 'usuarios');
    const unsubUsers = onValue(usersRef, (snapshot) => {
      if (snapshot.exists()) {
        const val = snapshot.val();
        const mecs = Object.keys(val).map(key => ({ id: key, ...val[key] }))
          .filter(u => u.funcion === 'Mecánico' && u.estado === 'Activo');
        setMecanicosDb(mecs);
      }
    });

    const sucRef = ref(rtdb, 'configuracion/sucursales');
    const unsubSuc = onValue(sucRef, (snapshot) => {
      if (snapshot.exists()) {
        const val = snapshot.val();
        setSucursalesList(Object.keys(val).map(key => ({ id: key, ...val[key] })));
      } else {
        setSucursalesList([]);
      }
    });

    return () => {
      unsub();
      unsubUsers();
      unsubSuc();
    };
  }, []);

  const changeEstado = async (id, nuevoEstado) => {
    try {
      const targetOt = ordenes.find(o => o.id === id);
      if (!targetOt) return;

      if (targetOt.estado === 'Cancelada') {
        toast.error('Esta orden está cancelada y no puede reactivarse.');
        return;
      }

      const comisionPorc = targetOt?.comision_mecanico_porcentaje || 50;
      const totalServ = Number(targetOt?.total_servicios || 0);
      const comisionMonto = Number(targetOt?.comision_mecanico_monto) || (totalServ * (comisionPorc / 100));

      const wasFinalizada = targetOt.estado === 'Listo' || targetOt.estado === 'Completado';
      const willBeFinalizada = nuevoEstado === 'Listo' || nuevoEstado === 'Completado';

      const updatePayload = { 
        estado: nuevoEstado,
        comision_mecanico_porcentaje: comisionPorc,
        comision_mecanico_monto: comisionMonto
      };

      if (wasFinalizada && !willBeFinalizada) {
        if (!isAdminOrSuper) {
          toast.error('Solo un Administrador o SuperAdmin puede reactivar una orden ya finalizada.');
          return;
        }
        const num = targetOt.numero_factura || id;
        const motivo = await confirmWithReason({
          title: `¿Reactivar orden finalizada ${num}?`,
          message: `Esta orden ya fue marcada como finalizada y contabilizó una comisión de C$ ${comisionMonto.toFixed(2)} para ${targetOt.nombre_mecanico || 'el mecánico'}. Al reactivarla a "${nuevoEstado}", dejará de contar como completada en nómina hasta que se finalice nuevamente.`,
          confirmText: 'Sí, Reactivar Orden',
          cancelText: 'Mantener Finalizada',
          isDanger: true,
          reasonLabel: 'Motivo de reactivación obligatorio (ej. finalizada por error)'
        });
        if (!motivo) return;

        updatePayload.fecha_finalizacion = null;
        updatePayload.reactivada_por = user?.nombre_completo || user?.usuario || 'Administrador';
        updatePayload.fecha_reactivacion = new Date().toISOString();
        updatePayload.motivo_reactivacion = motivo;

        await update(ref(rtdb, `ordenes_trabajo/${id}`), updatePayload);
        await logSystemAudit({
          modulo: 'Taller',
          accion: 'REACTIVAR_OT',
          entidadId: id,
          referencia: num,
          sucursal: getDocBranch(targetOt),
          usuario: user?.nombre_completo || user?.usuario || 'Administrador',
          motivo,
          monto: comisionMonto,
          resumen: `Orden finalizada ${num} reactivada a ${nuevoEstado} (Mecánico: ${targetOt.nombre_mecanico || 'N/A'}).`
        });
        toast.success(`Orden reactivada a ${nuevoEstado} y registrada en auditoría`);
        return;
      }

      if (willBeFinalizada) {
        updatePayload.fecha_finalizacion = new Date().toISOString();
      }

      await update(ref(rtdb, `ordenes_trabajo/${id}`), updatePayload);
      toast.success(`Orden marcada como ${nuevoEstado}. Comisión: C$ ${comisionMonto.toFixed(2)}`);
    } catch (error) {
      toast.error('Error al actualizar estado: ' + error.message);
    }
  };

  const handleDeleteOT = async (ot) => {
    if (!isAdminOrSuper) {
      return toast.error('Solo un Administrador o SuperAdmin puede cancelar órdenes de trabajo.');
    }
    if (ot.estado === 'Cancelada') return;
    const num = ot.numero_factura || ot.id;
    const motivo = await confirmWithReason({
      title: `¿Cancelar Orden de Trabajo ${num}?`,
      message: `La orden quedará marcada como CANCELADA (sin borrarse del historial) y dejará de sumar a comisiones del mecánico.`,
      confirmText: 'Sí, Cancelar Orden',
      cancelText: 'Cancelar',
      isDanger: true,
      reasonLabel: 'Motivo de cancelación obligatorio'
    });
    if (!motivo) return;
    try {
      await update(ref(rtdb, `ordenes_trabajo/${ot.id}`), {
        estado: 'Cancelada',
        cancelada_por: user?.nombre_completo || user?.usuario || 'Administrador',
        fecha_cancelacion: new Date().toISOString(),
        motivo_cancelacion: motivo
      });
      await logSystemAudit({
        modulo: 'Taller',
        accion: 'CANCELAR_OT',
        entidadId: ot.id,
        referencia: num,
        sucursal: getDocBranch(ot),
        usuario: user?.nombre_completo || user?.usuario || 'Administrador',
        motivo,
        monto: Number(ot.total_servicios || 0),
        resumen: `Orden de trabajo ${num} cancelada (Mecánico: ${ot.nombre_mecanico || 'N/A'}).`
      });
      toast.success(`Orden de Trabajo cancelada y registrada en auditoría`);
    } catch (err) {
      toast.error('Error al cancelar orden: ' + err.message);
    }
  };

  const dateFilterParams = {
    periodo: filtroPeriodo,
    fechaEspecifica,
    fechaDesde,
    fechaHasta
  };

  // Filtrado final
  const ordenesFiltradas = ordenes.filter(ot => {
    const matchEstado = estadoFilter === 'Todas' || ot.estado === estadoFilter;
    const matchMecanico = mecanicoFilter === 'Todos' || ot.id_mecanico === mecanicoFilter;
    const matchSucursal = filtroSucursal === 'Todas' || getDocBranch(ot) === filtroSucursal;
    const matchFecha = matchesDateFilter(ot.fecha_creacion, dateFilterParams);
    let matchSearch = true;
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      const servText = Array.isArray(ot.servicios)
        ? ot.servicios.map(s => `${s.nombre || ''} ${s.detalle_servicio || ''}`).join(' ')
        : '';
      const repText = Array.isArray(ot.repuestos)
        ? ot.repuestos.map(r => `${r.nombre || ''} ${r.codigo_visible || ''}`).join(' ')
        : '';
      const hay = `${ot.numero_factura || ''} ${ot.nombre_cliente || ''} ${ot.nombre_mecanico || ''} ${servText} ${repText}`.toLowerCase();
      matchSearch = hay.includes(q);
    }
    return matchEstado && matchMecanico && matchSucursal && matchFecha && matchSearch;
  });

  const selectedOt = selectedOtId ? ordenes.find(o => o.id === selectedOtId) || null : null;

  const getBranchBadge = (branchId) => {
    const found = sucursalesList.find(s => s.id === branchId);
    if (!found) return branchId;
    return found.codigo_visible ? `[${found.codigo_visible}] ${found.short || found.nombre || ''}` : (found.nombre || branchId);
  };

  // Métricas agregadas
  const ordenesActivas = ordenesFiltradas.filter(o => o.estado !== 'Cancelada');
  const kpiPendientes = ordenesActivas.filter(o => o.estado === 'Pendiente').length;
  const kpiEnProceso = ordenesActivas.filter(o => o.estado === 'En Proceso').length;
  const kpiListas = ordenesActivas.filter(o => o.estado === 'Listo' || o.estado === 'Completado').length;
  const kpiTotalManoObra = ordenesActivas.reduce((acc, o) => acc + Number(o.total_servicios || 0), 0);
  const kpiTotalComisiones = ordenesActivas
    .filter(o => o.estado === 'Listo' || o.estado === 'Completado')
    .reduce((acc, o) => {
      const m = Number(o.comision_mecanico_monto) || (Number(o.total_servicios || 0) * (Number(o.comision_mecanico_porcentaje || 50) / 100));
      return acc + m;
    }, 0);

  const getStatusColor = (estado) => {
    switch (estado) {
      case 'Pendiente': return 'bg-yellow-100 text-yellow-800 border-yellow-200';
      case 'En Proceso': return 'bg-blue-100 text-blue-800 border-blue-200';
      case 'Listo': 
      case 'Completado': return 'bg-green-100 text-green-800 border-green-200';
      case 'Cancelada': return 'bg-rose-100 text-rose-800 border-rose-200';
      default: return 'bg-gray-100 text-gray-800 border-gray-200';
    }
  };

  return (
    <div className="space-y-2.5 animate-in fade-in duration-300">
      {/* Filtros compactos */}
      <div className="bg-white p-2.5 rounded-xl shadow-xs border border-gray-200 flex flex-wrap gap-2 items-end">
        <div className="flex-1 min-w-[160px]">
          <label className="block text-[10px] font-bold text-gray-500 mb-0.5 uppercase">Buscar</label>
          <div className="relative">
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Folio, cliente, mecánico o servicio..."
              className="w-full border border-gray-200 py-1.5 pl-8 pr-2.5 rounded-lg outline-none focus:ring-2 focus:ring-blue-500 text-xs bg-white"
            />
            <Search size={14} className="absolute left-2.5 top-2 text-gray-400" />
          </div>
        </div>

        <div className="flex-1 min-w-[130px] max-w-[190px]">
          <label className="block text-[10px] font-bold text-gray-500 mb-0.5 uppercase">Sucursal</label>
          <select
            value={filtroSucursal}
            onChange={e => setFiltroSucursal(e.target.value)}
            className="w-full border border-gray-200 py-1.5 px-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500 font-medium text-xs bg-white"
          >
            <option value="Todas">Todas las Sucursales</option>
            {sucursalesList.map(s => (
              <option key={s.id} value={s.id}>{formatSucursalLabel(s.id, sucursalesList)}</option>
            ))}
          </select>
        </div>

        <div className="flex-1 min-w-[125px] max-w-[175px]">
          <label className="block text-[10px] font-bold text-gray-500 mb-0.5 uppercase">Estado</label>
          <select 
            value={estadoFilter} 
            onChange={e => setEstadoFilter(e.target.value)}
            className="w-full border border-gray-200 py-1.5 px-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500 font-medium text-xs bg-white"
          >
            <option value="Todas">Todas las Órdenes</option>
            <option value="Pendiente">Pendientes</option>
            <option value="En Proceso">En Proceso</option>
            <option value="Listo">Listas (Completadas)</option>
            <option value="Cancelada">Canceladas</option>
          </select>
        </div>

        {/* Solo administradores o super admins pueden ver trabajos de otros mecánicos */}
        {(user.rol === 'SuperAdmin' || user.permisos?.includes('VER_REPORTES')) && (
          <div className="flex-1 min-w-[140px] max-w-[200px]">
            <label className="block text-[10px] font-bold text-gray-500 mb-0.5 uppercase">Mecánico</label>
            <select 
              value={mecanicoFilter} 
              onChange={e => setMecanicoFilter(e.target.value)}
              className="w-full border border-gray-200 py-1.5 px-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500 font-medium text-xs bg-white"
            >
              <option value="Todos">Todos los Mecánicos</option>
              {mecanicosDb.map(m => (
                <option key={m.id} value={m.id}>{m.nombre_completo}</option>
              ))}
            </select>
          </div>
        )}

        <div className="flex-1 min-w-[130px] max-w-[180px]">
          <label className="block text-[10px] font-bold text-gray-500 mb-0.5 uppercase">Período</label>
          <select
            value={filtroPeriodo}
            onChange={e => setFiltroPeriodo(e.target.value)}
            className="w-full border border-gray-200 py-1.5 px-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500 font-medium text-xs bg-white"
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
        </div>

        {filtroPeriodo === 'fecha' && (
          <div>
            <label className="block text-[10px] font-bold text-gray-500 mb-0.5 uppercase">Fecha</label>
            <input
              type="date"
              value={fechaEspecifica}
              onChange={e => setFechaEspecifica(e.target.value)}
              className="border border-gray-200 py-1.5 px-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500 font-medium text-xs bg-white"
            />
          </div>
        )}

        {filtroPeriodo === 'rango' && (
          <div className="flex items-end gap-1.5">
            <div>
              <label className="block text-[10px] font-bold text-gray-500 mb-0.5 uppercase">Desde</label>
              <input
                type="date"
                value={fechaDesde}
                onChange={e => setFechaDesde(e.target.value)}
                className="border border-gray-200 py-1.5 px-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500 font-medium text-xs bg-white"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-gray-500 mb-0.5 uppercase">Hasta</label>
              <input
                type="date"
                value={fechaHasta}
                onChange={e => setFechaHasta(e.target.value)}
                className="border border-gray-200 py-1.5 px-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500 font-medium text-xs bg-white"
              />
            </div>
          </div>
        )}
      </div>

      {/* Tabla Compacta de Órdenes de Taller */}
      {loading ? (
        <div className="text-center py-10 text-gray-500 text-xs">Cargando órdenes de trabajo...</div>
      ) : ordenesFiltradas.length === 0 ? (
        <div className="text-center py-10 bg-white rounded-xl shadow-xs border border-gray-200">
          <CheckCircle2 size={36} className="mx-auto text-gray-300 mb-2" />
          <h3 className="text-sm font-bold text-gray-600">No hay órdenes de trabajo</h3>
          <p className="text-gray-400 text-xs">No se encontraron servicios que coincidan con los filtros.</p>
        </div>
      ) : (
        <div className="bg-white rounded-xl border border-gray-200 shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead className="bg-slate-800 text-white text-[10px] font-bold uppercase tracking-wider">
                <tr>
                  <th className="px-3 py-2 whitespace-nowrap">Orden / Fecha</th>
                  <th className="px-2 py-2 whitespace-nowrap hidden md:table-cell">Sucursal</th>
                  <th className="px-2 py-2 whitespace-nowrap">Cliente</th>
                  <th className="px-2 py-2 whitespace-nowrap">Mecánico</th>
                  <th className="px-2 py-2 whitespace-nowrap">Servicios</th>
                  <th className="px-2 py-2 text-center whitespace-nowrap hidden lg:table-cell">Repuestos</th>
                  <th className="px-2 py-2 text-right whitespace-nowrap">Mano Obra</th>
                  <th className="px-2 py-2 text-right whitespace-nowrap">Comisión</th>
                  <th className="px-2 py-2 text-center whitespace-nowrap">Estado</th>
                  <th className="px-3 py-2 text-right whitespace-nowrap">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 text-xs">
                {ordenesFiltradas.map(ot => {
                  const isFinalizada = ot.estado === 'Listo' || ot.estado === 'Completado';
                  const isCancelada = ot.estado === 'Cancelada';
                  const totalServicios = Number(ot.total_servicios || 0);
                  const comisionPorc = Number(ot.comision_mecanico_porcentaje) || 50;
                  const comisionMonto = Number(ot.comision_mecanico_monto) || (totalServicios * (comisionPorc / 100));
                  const firstServ = ot.servicios && ot.servicios.length > 0 ? ot.servicios[0] : null;
                  const extraServs = ot.servicios && ot.servicios.length > 1 ? ot.servicios.length - 1 : 0;
                  const repTotalQty = Array.isArray(ot.repuestos)
                    ? ot.repuestos.reduce((sum, r) => sum + Number(r.cantidad || 1), 0)
                    : 0;

                  return (
                    <tr
                      key={ot.id}
                      onClick={() => setSelectedOtId(ot.id)}
                      className="hover:bg-blue-50/40 transition-colors cursor-pointer"
                    >
                      <td className="px-3 py-1.5 whitespace-nowrap">
                        <span className="font-mono font-bold text-gray-900 block leading-tight">{ot.numero_factura}</span>
                        {ot.fecha_creacion && (
                          <span className="text-[10px] text-gray-400 font-medium leading-none">{formatDateNI(ot.fecha_creacion)}</span>
                        )}
                      </td>
                      <td className="px-2 py-1.5 whitespace-nowrap hidden md:table-cell">
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-100 px-1.5 py-0.5 rounded-md">
                          <Building2 size={10} /> {getBranchBadge(getDocBranch(ot))}
                        </span>
                      </td>
                      <td className="px-2 py-1.5">
                        <span className="font-semibold text-gray-700 block truncate max-w-[140px]" title={ot.nombre_cliente || 'Mostrador'}>
                          {ot.nombre_cliente || 'Mostrador'}
                        </span>
                      </td>
                      <td className="px-2 py-1.5">
                        <span className="text-gray-800 block truncate max-w-[150px]" title={ot.nombre_mecanico || 'Sin Asignar'}>
                          {ot.nombre_mecanico || 'Sin Asignar'}
                        </span>
                      </td>
                      <td className="px-2 py-1.5">
                        {firstServ ? (
                          <div className="flex items-center gap-1 max-w-[230px]">
                            <div className="min-w-0 flex-1">
                              <span className="font-medium text-gray-800 block truncate leading-tight" title={`${firstServ.cantidad}x ${firstServ.nombre}`}>
                                {firstServ.cantidad}x {firstServ.nombre}
                              </span>
                              {firstServ.detalle_servicio && (
                                <span className="text-[10px] text-purple-700 italic block truncate leading-tight" title={firstServ.detalle_servicio}>
                                  {firstServ.detalle_servicio}
                                </span>
                              )}
                            </div>
                            {extraServs > 0 && (
                              <span className="text-[10px] font-bold bg-gray-100 text-gray-600 px-1.5 py-0.5 rounded shrink-0">
                                +{extraServs}
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-gray-400">—</span>
                        )}
                      </td>
                      <td className="px-2 py-1.5 text-center whitespace-nowrap hidden lg:table-cell">
                        {repTotalQty > 0 ? (
                          <span className="text-[10px] font-bold text-blue-700 bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded-full">
                            {repTotalQty} pzs
                          </span>
                        ) : (
                          <span className="text-[10px] font-medium text-gray-500 bg-gray-100 px-1.5 py-0.5 rounded-full">
                            Revisión
                          </span>
                        )}
                      </td>
                      <td className="px-2 py-1.5 text-right font-mono font-bold text-gray-800 whitespace-nowrap">
                        C$ {totalServicios.toFixed(2)}
                      </td>
                      <td
                        className={`px-2 py-1.5 text-right font-mono font-black whitespace-nowrap ${
                          isCancelada ? 'text-gray-400 line-through' : isFinalizada ? 'text-emerald-700' : 'text-blue-700'
                        }`}
                        title={`Comisión ${comisionPorc}%`}
                      >
                        C$ {comisionMonto.toFixed(2)}
                      </td>
                      <td className="px-2 py-1.5 text-center whitespace-nowrap">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${getStatusColor(ot.estado)}`}>
                          {ot.estado}
                        </span>
                      </td>
                      <td className="px-3 py-1.5 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setSelectedOtId(ot.id)}
                            className="bg-blue-50 hover:bg-blue-100 text-blue-700 font-bold px-2 py-1 rounded-lg text-[11px] inline-flex items-center gap-1 transition-colors cursor-pointer"
                            title="Ver detalle completo de la orden"
                          >
                            <Eye size={13} /> Detalle
                          </button>
                          {!isFinalizada && !isCancelada && ot.estado === 'Pendiente' && (
                            <button
                              type="button"
                              onClick={() => changeEstado(ot.id, 'En Proceso')}
                              className="p-1.5 bg-gray-100 hover:bg-blue-100 text-gray-600 hover:text-blue-700 rounded-lg transition-colors cursor-pointer"
                              title="Iniciar orden (pasar a En Proceso)"
                            >
                              <Play size={13} />
                            </button>
                          )}
                          {!isFinalizada && !isCancelada && (
                            <button
                              type="button"
                              onClick={() => changeEstado(ot.id, 'Listo')}
                              className="p-1.5 bg-emerald-50 hover:bg-emerald-600 text-emerald-700 hover:text-white rounded-lg transition-colors cursor-pointer"
                              title="Marcar como Listo"
                            >
                              <CheckCircle2 size={13} />
                            </button>
                          )}
                          {isAdminOrSuper && !isCancelada && (
                            <button
                              type="button"
                              onClick={() => handleDeleteOT(ot)}
                              className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                              title="Cancelar Orden de Trabajo (requiere motivo)"
                            >
                              <Trash2 size={13} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Modal de Detalle de Orden de Taller */}
      {selectedOt && (() => {
        const isFinalizada = selectedOt.estado === 'Listo' || selectedOt.estado === 'Completado';
        const isCancelada = selectedOt.estado === 'Cancelada';
        const totalServicios = Number(selectedOt.total_servicios || 0);
        const comisionPorc = Number(selectedOt.comision_mecanico_porcentaje) || 50;
        const comisionMonto = Number(selectedOt.comision_mecanico_monto) || (totalServicios * (comisionPorc / 100));

        return (
          <div
            className="fixed inset-0 bg-black/50 backdrop-blur-[1px] z-50 flex items-center justify-center p-3 animate-in fade-in duration-150"
            onClick={() => setSelectedOtId(null)}
          >
            <div
              className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Header */}
              <div className="px-4 py-3 bg-slate-900 text-white flex items-center justify-between gap-2 shrink-0">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <FileText size={16} className="text-sky-400 shrink-0" />
                    <span className="font-mono font-black text-base">{selectedOt.numero_factura}</span>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${getStatusColor(selectedOt.estado)}`}>
                      {selectedOt.estado}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 mt-0.5 text-[11px] text-slate-300 flex-wrap">
                    <span className="inline-flex items-center gap-1">
                      <Building2 size={11} /> {getBranchBadge(getDocBranch(selectedOt))}
                    </span>
                    {selectedOt.fecha_creacion && <span>• {formatDateNI(selectedOt.fecha_creacion)}</span>}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedOtId(null)}
                  className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 cursor-pointer shrink-0"
                  aria-label="Cerrar detalle"
                >
                  <X size={18} />
                </button>
              </div>

              {/* Cuerpo */}
              <div className="p-4 space-y-3 overflow-y-auto flex-1">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="bg-gray-50 border border-gray-200 rounded-xl p-2.5">
                    <p className="text-[10px] font-bold text-gray-400 uppercase mb-0.5">Cliente</p>
                    <p className="font-bold text-gray-800 text-sm break-words">{selectedOt.nombre_cliente || 'CLIENTE DE MOSTRADOR'}</p>
                  </div>
                  <div className="bg-gray-50 border border-gray-200 rounded-xl p-2.5">
                    <p className="text-[10px] font-bold text-gray-400 uppercase mb-0.5">Mecánico Asignado</p>
                    <p className="font-bold text-gray-800 text-sm flex items-center gap-1.5">
                      <User size={14} className="text-blue-600 shrink-0" />
                      {selectedOt.nombre_mecanico || 'Sin Asignar'}
                    </p>
                  </div>
                </div>

                {/* Servicios */}
                <div>
                  <p className="text-[11px] font-bold text-gray-500 uppercase mb-1.5">Servicios a Realizar</p>
                  <ul className="space-y-1.5">
                    {selectedOt.servicios && selectedOt.servicios.map((s, idx) => (
                      <li key={idx} className="text-xs text-gray-700 flex justify-between items-start gap-2 bg-gray-50 p-2.5 rounded-xl border border-gray-100">
                        <div className="min-w-0">
                          <span className="font-semibold leading-tight block">{s.cantidad}x {s.nombre}</span>
                          {s.detalle_servicio && (
                            <span className="block text-[11px] text-purple-700 italic mt-0.5 leading-snug">{s.detalle_servicio}</span>
                          )}
                        </div>
                        <span className="font-mono font-bold text-gray-900 shrink-0">C$ {Number(s.subtotal || 0).toFixed(2)}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                {/* Repuestos */}
                <div className="pt-2 border-t border-gray-100">
                  <div className="flex items-center justify-between mb-1.5">
                    <p className="text-[11px] font-bold text-gray-500 uppercase flex items-center gap-1">
                      <Package size={13} className="text-blue-600" />
                      {selectedOt.repuestos && selectedOt.repuestos.length > 0
                        ? `Repuestos a Instalar (${selectedOt.repuestos.length})`
                        : 'Piezas / Repuestos'}
                    </p>
                    {selectedOt.repuestos && selectedOt.repuestos.length > 0 ? (
                      <span className="text-[10px] font-bold text-blue-700 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded-full">
                        Cambio de Piezas
                      </span>
                    ) : (
                      <span className="text-[10px] font-medium text-gray-500 bg-gray-100 px-2 py-0.5 rounded-full">
                        Solo Revisión (Sin cambio)
                      </span>
                    )}
                  </div>

                  {selectedOt.repuestos && selectedOt.repuestos.length > 0 ? (
                    <ul className="space-y-1">
                      {selectedOt.repuestos.map((rep, rIdx) => (
                        <li key={rIdx} className="text-xs text-gray-700 bg-blue-50/50 border border-blue-100 rounded-xl p-2 flex justify-between items-center gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            {rep.codigo_visible && (
                              <span className="font-mono font-bold text-[10px] text-blue-800 bg-blue-100 px-1.5 py-0.5 rounded shrink-0">
                                {rep.codigo_visible}
                              </span>
                            )}
                            <span className="font-medium text-gray-800 truncate">{rep.nombre}</span>
                          </div>
                          <span className="font-black text-gray-900 bg-white px-2 py-0.5 rounded border border-gray-200 text-xs shrink-0">
                            x{rep.cantidad}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-[11px] text-gray-400 italic bg-gray-50/80 p-2.5 rounded-xl border border-gray-100">
                      Esta orden no incluye repuestos nuevos facturados. Corresponde a revisión, diagnóstico o mano de obra de piezas ya instaladas.
                    </p>
                  )}
                </div>

                {/* Comisión */}
                <div className={`p-3 rounded-xl border ${isFinalizada ? 'bg-emerald-50 border-emerald-200' : 'bg-blue-50/70 border-blue-200'}`}>
                  <div className="flex justify-between items-center text-xs">
                    <span className="font-bold text-gray-600">Total Mano de Obra:</span>
                    <span className="font-mono font-black text-gray-800">C$ {totalServicios.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between items-center text-sm font-black mt-1 pt-1 border-t border-gray-200/50">
                    <span className={`flex items-center gap-1 ${isFinalizada ? 'text-emerald-800' : 'text-blue-800'}`}>
                      <Award size={15} /> Comisión ({comisionPorc}%):
                    </span>
                    <span className={`font-mono text-base ${isFinalizada ? 'text-emerald-700' : 'text-blue-700'}`}>
                      C$ {comisionMonto.toFixed(2)}
                    </span>
                  </div>
                  <div className="mt-1.5 flex justify-end">
                    {isFinalizada ? (
                      <span className="text-[10px] font-bold text-emerald-800 bg-emerald-200/60 px-2 py-0.5 rounded-full inline-flex items-center gap-1">
                        <CheckCircle2 size={11} /> Comisión Generada y Contabilizada
                      </span>
                    ) : (
                      <span className="text-[10px] font-medium text-blue-700 bg-blue-100/60 px-2 py-0.5 rounded-full inline-flex items-center gap-1">
                        <Clock size={11} /> Comisión Estimada
                      </span>
                    )}
                  </div>
                </div>

                {selectedOt.motivo_reactivacion && !isFinalizada && !isCancelada && (
                  <div className="px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800 flex items-start gap-1.5 leading-snug">
                    <ShieldAlert size={14} className="shrink-0 mt-0.5 text-amber-600" />
                    <span>
                      <strong>Reactivada</strong> por {selectedOt.reactivada_por || 'Admin'}: {selectedOt.motivo_reactivacion}
                    </span>
                  </div>
                )}

                {isCancelada && (
                  <div className="px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-start gap-1.5 leading-snug">
                    <Lock size={14} className="shrink-0 mt-0.5 text-rose-600" />
                    <span>
                      <strong>Orden cancelada</strong>{selectedOt.cancelada_por ? ` por ${selectedOt.cancelada_por}` : ''}: {selectedOt.motivo_cancelacion || 'Sin motivo registrado'}
                    </span>
                  </div>
                )}
              </div>

              {/* Footer con acciones */}
              <div className="px-4 py-3 bg-gray-50 border-t border-gray-200 flex items-center justify-between gap-2 flex-wrap shrink-0">
                <div className="flex items-center gap-2 flex-wrap">
                  {isCancelada ? (
                    <span className="inline-flex items-center gap-1 text-xs font-bold text-rose-600">
                      <Lock size={13} /> Orden cancelada
                    </span>
                  ) : isFinalizada ? (
                    !isAdminOrSuper ? (
                      <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700">
                        <Lock size={13} /> Finalizada y bloqueada · Solo Admin
                      </span>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => changeEstado(selectedOt.id, 'En Proceso')}
                          className="py-1.5 px-3 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-xs font-bold rounded-xl transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                          title="Requiere motivo obligatorio y queda en auditoría"
                        >
                          <RotateCcw size={13} /> Reactivar (Admin)
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteOT(selectedOt)}
                          className="py-1.5 px-3 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold rounded-xl transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Trash2 size={13} /> Cancelar Orden
                        </button>
                      </>
                    )
                  ) : (
                    <>
                      {selectedOt.estado === 'En Proceso' && (
                        <button
                          type="button"
                          onClick={() => changeEstado(selectedOt.id, 'Pendiente')}
                          className="py-1.5 px-3 bg-gray-200 hover:bg-yellow-100 hover:text-yellow-800 text-gray-700 text-xs font-bold rounded-xl transition-colors cursor-pointer"
                        >
                          Pendiente
                        </button>
                      )}
                      {selectedOt.estado === 'Pendiente' && (
                        <button
                          type="button"
                          onClick={() => changeEstado(selectedOt.id, 'En Proceso')}
                          className="py-1.5 px-3 bg-blue-100 hover:bg-blue-200 text-blue-800 text-xs font-bold rounded-xl transition-colors cursor-pointer"
                        >
                          Iniciar
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => changeEstado(selectedOt.id, 'Listo')}
                        className="py-1.5 px-3 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl transition-all shadow-sm inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <CheckCircle2 size={14} /> Marcar como Listo
                      </button>
                      {isAdminOrSuper && (
                        <button
                          type="button"
                          onClick={() => handleDeleteOT(selectedOt)}
                          className="py-1.5 px-3 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold rounded-xl transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Trash2 size={13} /> Cancelar
                        </button>
                      )}
                    </>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setSelectedOtId(null)}
                  className="py-1.5 px-4 bg-white hover:bg-gray-100 text-gray-700 border border-gray-300 text-xs font-bold rounded-xl cursor-pointer"
                >
                  Cerrar
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      <ModuleStatusBar
        variant="sticky"
        items={[
          {
            icon: Clock,
            iconClass: 'text-amber-400 shrink-0',
            label: 'Pendientes',
            value: kpiPendientes,
            valueClass: 'font-black text-amber-300'
          },
          {
            icon: Wrench,
            iconClass: 'text-sky-400 shrink-0',
            label: 'En Proceso',
            value: kpiEnProceso,
            valueClass: 'font-black text-sky-300'
          },
          {
            icon: CheckCircle2,
            iconClass: 'text-emerald-400 shrink-0',
            label: 'Listas',
            value: kpiListas,
            valueClass: 'font-black text-emerald-300'
          },
          {
            icon: DollarSign,
            iconClass: 'text-slate-300 shrink-0',
            label: 'Mano de Obra',
            value: `C$ ${kpiTotalManoObra.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
            valueClass: 'font-black text-white'
          },
          {
            icon: Award,
            iconClass: 'text-emerald-400 shrink-0',
            label: 'Comisiones',
            value: `C$ ${kpiTotalComisiones.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
            valueClass: 'font-black text-emerald-300',
            sub: 'listas p/ nómina'
          }
        ]}
        rightText={`${ordenesFiltradas.length} órdenes`}
      />
    </div>
  );
}
