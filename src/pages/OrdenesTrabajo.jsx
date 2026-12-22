import React, { useState, useEffect } from 'react';
import { ref, onValue, update } from 'firebase/database';
import { rtdb } from '../firebase';
import { Wrench, Clock, CheckCircle2, User, FileText, DollarSign, Award, Trash2, Package, Building2, Lock, RotateCcw, ShieldAlert } from 'lucide-react';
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
    return matchEstado && matchMecanico && matchSucursal && matchFecha;
  });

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
    <div className="space-y-4 animate-in fade-in duration-500">
      {/* Filtros */}
      <div className="bg-white p-4 rounded-2xl shadow-sm border border-gray-100 flex flex-wrap gap-3 items-end">
        <div className="flex-1 min-w-[150px]">
          <label className="block text-xs font-bold text-gray-500 mb-1 uppercase">Sucursal</label>
          <select
            value={filtroSucursal}
            onChange={e => setFiltroSucursal(e.target.value)}
            className="w-full border p-2.5 rounded-xl outline-none focus:ring-2 focus:ring-blue-500 font-medium text-sm bg-white"
          >
            <option value="Todas">Todas las Sucursales</option>
            {sucursalesList.map(s => (
              <option key={s.id} value={s.id}>{formatSucursalLabel(s.id, sucursalesList)}</option>
            ))}
          </select>
        </div>

        <div className="flex-1 min-w-[150px]">
          <label className="block text-xs font-bold text-gray-500 mb-1 uppercase">Estado</label>
          <select 
            value={estadoFilter} 
            onChange={e => setEstadoFilter(e.target.value)}
            className="w-full border p-2.5 rounded-xl outline-none focus:ring-2 focus:ring-blue-500 font-medium text-sm bg-white"
          >
            <option value="Todas">Todas las Órdenes</option>
            <option value="Pendiente">Pendientes</option>
            <option value="En Proceso">En Proceso</option>
            <option value="Listo">Listas (Completadas)</option>
          </select>
        </div>

        {/* Solo administradores o super admins pueden ver trabajos de otros mecánicos */}
        {(user.rol === 'SuperAdmin' || user.permisos?.includes('VER_REPORTES')) && (
          <div className="flex-1 min-w-[160px]">
            <label className="block text-xs font-bold text-gray-500 mb-1 uppercase">Mecánico</label>
            <select 
              value={mecanicoFilter} 
              onChange={e => setMecanicoFilter(e.target.value)}
              className="w-full border p-2.5 rounded-xl outline-none focus:ring-2 focus:ring-blue-500 font-medium text-sm bg-white"
            >
              <option value="Todos">Todos los Mecánicos</option>
              {mecanicosDb.map(m => (
                <option key={m.id} value={m.id}>{m.nombre_completo}</option>
              ))}
            </select>
          </div>
        )}

        <div className="flex-1 min-w-[160px]">
          <label className="block text-xs font-bold text-gray-500 mb-1 uppercase">Período</label>
          <select
            value={filtroPeriodo}
            onChange={e => setFiltroPeriodo(e.target.value)}
            className="w-full border p-2.5 rounded-xl outline-none focus:ring-2 focus:ring-blue-500 font-medium text-sm bg-white"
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
            <label className="block text-xs font-bold text-gray-500 mb-1 uppercase">Fecha</label>
            <input
              type="date"
              value={fechaEspecifica}
              onChange={e => setFechaEspecifica(e.target.value)}
              className="border p-2.5 rounded-xl outline-none focus:ring-2 focus:ring-blue-500 font-medium text-sm bg-white"
            />
          </div>
        )}

        {filtroPeriodo === 'rango' && (
          <div className="flex items-end gap-2">
            <div>
              <label className="block text-xs font-bold text-gray-500 mb-1 uppercase">Desde</label>
              <input
                type="date"
                value={fechaDesde}
                onChange={e => setFechaDesde(e.target.value)}
                className="border p-2.5 rounded-xl outline-none focus:ring-2 focus:ring-blue-500 font-medium text-sm bg-white"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-gray-500 mb-1 uppercase">Hasta</label>
              <input
                type="date"
                value={fechaHasta}
                onChange={e => setFechaHasta(e.target.value)}
                className="border p-2.5 rounded-xl outline-none focus:ring-2 focus:ring-blue-500 font-medium text-sm bg-white"
              />
            </div>
          </div>
        )}
      </div>

      {/* Tarjetas Kanban / Lista */}
      {loading ? (
        <div className="text-center py-10 text-gray-500">Cargando órdenes de trabajo...</div>
      ) : ordenesFiltradas.length === 0 ? (
        <div className="text-center py-10 bg-white rounded-2xl shadow-sm border border-gray-100">
          <CheckCircle2 size={40} className="mx-auto text-gray-300 mb-3" />
          <h3 className="text-lg font-bold text-gray-500">No hay órdenes de trabajo</h3>
          <p className="text-gray-400 text-sm">No se encontraron servicios que coincidan con los filtros.</p>
        </div>
      ) : (
        <div className="columns-1 md:columns-2 xl:columns-3 gap-4">
          {ordenesFiltradas.map(ot => {
            const isFinalizada = ot.estado === 'Listo' || ot.estado === 'Completado';
            const totalServicios = Number(ot.total_servicios || 0);
            const comisionPorc = Number(ot.comision_mecanico_porcentaje) || 50;
            const comisionMonto = Number(ot.comision_mecanico_monto) || (totalServicios * (comisionPorc / 100));

            return (
              <div key={ot.id} className="break-inside-avoid mb-4 bg-white rounded-2xl shadow-sm border border-gray-100 p-4 sm:p-5 transition-shadow hover:shadow-md">
                <div className="flex justify-between items-start mb-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <FileText className="text-gray-400 shrink-0" size={18} />
                      <span className="font-bold text-gray-800">{ot.numero_factura}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 mt-1">
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-100 px-2 py-0.5 rounded-full">
                        <Building2 size={10} /> {getBranchBadge(getDocBranch(ot))}
                      </span>
                      {ot.fecha_creacion && (
                        <span className="text-[10px] text-gray-400 font-medium">
                          {formatDateNI(ot.fecha_creacion)}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className={`px-2.5 py-1 rounded-full text-xs font-bold border ${getStatusColor(ot.estado)}`}>
                      {ot.estado}
                    </span>
                    {isAdminOrSuper && ot.estado !== 'Cancelada' && (
                      <button
                        type="button"
                        onClick={() => handleDeleteOT(ot)}
                        className="p-1 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                        title="Cancelar Orden de Trabajo (requiere motivo)"
                      >
                        <Trash2 size={15} />
                      </button>
                    )}
                  </div>
                </div>

                {ot.nombre_cliente && (
                  <p className="text-xs text-gray-500 mb-3 break-words">
                    Cliente: <strong className="text-gray-700">{ot.nombre_cliente}</strong>
                  </p>
                )}
                
                <div className="space-y-3 mb-3.5">
                  <div>
                    <p className="text-xs font-bold text-gray-400 uppercase mb-1">Mecánico Asignado</p>
                    <p className="font-semibold text-gray-800 flex items-center gap-1.5 text-sm">
                      <User size={15} className="text-blue-500" />
                      {ot.nombre_mecanico || 'Sin Asignar'}
                    </p>
                  </div>
                  
                  <div>
                    <p className="text-xs font-bold text-gray-400 uppercase mb-1">Servicios a Realizar</p>
                    <ul className="space-y-1.5">
                      {ot.servicios && ot.servicios.map((s, idx) => (
                        <li key={idx} className="text-xs text-gray-700 flex justify-between items-start gap-2 bg-gray-50 p-2 rounded-xl border border-gray-100">
                          <div className="min-w-0">
                            <span className="font-medium leading-tight block">{s.cantidad}x {s.nombre}</span>
                            {s.detalle_servicio && (
                              <span className="block text-[11px] text-purple-700 italic mt-0.5 leading-snug">{s.detalle_servicio}</span>
                            )}
                          </div>
                          <span className="font-bold text-gray-800 shrink-0">C$ {Number(s.subtotal || 0).toFixed(2)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  {/* REPUESTOS / PIEZAS A INSTALAR (CAMBIO DE PIEZAS VS REVISIÓN) */}
                  <div className="pt-2 border-t border-gray-100">
                    <div className="flex items-center justify-between mb-1">
                      <p className="text-xs font-bold text-gray-500 uppercase flex items-center gap-1">
                        <Package size={13} className="text-blue-600" />
                        {ot.repuestos && ot.repuestos.length > 0 
                          ? `Repuestos a Instalar (${ot.repuestos.length})` 
                          : 'Piezas / Repuestos'}
                      </p>
                      {ot.repuestos && ot.repuestos.length > 0 ? (
                        <span className="text-[10px] font-bold text-blue-700 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded-full">
                          Cambio de Piezas
                        </span>
                      ) : (
                        <span className="text-[10px] font-medium text-gray-500 bg-gray-100 px-2 py-0.5 rounded-full">
                          Solo Revisión (Sin cambio)
                        </span>
                      )}
                    </div>

                    {ot.repuestos && ot.repuestos.length > 0 ? (
                      <ul className="space-y-1">
                        {ot.repuestos.map((rep, rIdx) => (
                          <li key={rIdx} className="text-xs text-gray-700 bg-blue-50/50 border border-blue-100 rounded-xl p-2 flex justify-between items-center">
                            <div className="flex items-center gap-1.5 truncate">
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
                      <p className="text-[11px] text-gray-400 italic bg-gray-50/80 p-2 rounded-xl border border-gray-100">
                        Esta orden no incluye repuestos nuevos facturados. Corresponde a revisión, diagnóstico o mano de obra de piezas ya instaladas.
                      </p>
                    )}
                  </div>

                  {/* CAJA DE COMISIÓN GENERADA */}
                  <div className={`p-3 rounded-xl border transition-all ${
                    isFinalizada 
                      ? 'bg-emerald-50 border-emerald-200' 
                      : 'bg-blue-50/70 border-blue-200'
                  }`}>
                    <div className="flex justify-between items-center text-xs">
                      <span className="font-bold text-gray-600">Total Mano de Obra:</span>
                      <span className="font-black text-gray-800">C$ {totalServicios.toFixed(2)}</span>
                    </div>
                    <div className="flex justify-between items-center text-sm font-black mt-1 pt-1 border-t border-gray-200/50">
                      <span className={`flex items-center gap-1 ${isFinalizada ? 'text-emerald-800' : 'text-blue-800'}`}>
                        <Award size={15} /> Comisión ({comisionPorc}%):
                      </span>
                      <span className={`text-base ${isFinalizada ? 'text-emerald-700' : 'text-blue-700'}`}>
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
                </div>

                {ot.motivo_reactivacion && !isFinalizada && ot.estado !== 'Cancelada' && (
                  <div className="mb-3 px-2.5 py-2 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-800 flex items-start gap-1.5 leading-snug">
                    <ShieldAlert size={13} className="shrink-0 mt-0.5 text-amber-600" />
                    <span>
                      <strong>Reactivada</strong> por {ot.reactivada_por || 'Admin'}: {ot.motivo_reactivacion}
                    </span>
                  </div>
                )}

                {ot.estado === 'Cancelada' ? (
                  <div className="pt-3 border-t border-gray-100 flex items-center justify-between text-[11px] text-rose-600 font-bold gap-2">
                    <span className="inline-flex items-center gap-1 shrink-0">
                      <Lock size={13} /> Orden cancelada
                    </span>
                    <span className="text-gray-400 font-normal truncate max-w-[60%]" title={ot.motivo_cancelacion || ''}>
                      {ot.motivo_cancelacion || ''}
                    </span>
                  </div>
                ) : isFinalizada ? (
                  !isAdminOrSuper ? (
                    <div className="pt-3 border-t border-gray-100 flex items-center justify-center gap-1.5 text-[11px] font-bold text-emerald-700 bg-emerald-50/70 py-2 px-3 rounded-xl border border-emerald-200/70">
                      <Lock size={13} /> Finalizada y bloqueada · Solo Admin
                    </div>
                  ) : (
                    <div className="pt-3 border-t border-gray-100 flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700">
                        <Lock size={13} /> Finalizada
                      </span>
                      <button
                        type="button"
                        onClick={() => changeEstado(ot.id, 'En Proceso')}
                        className="py-1.5 px-3 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-xs font-bold rounded-xl transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                        title="Requiere motivo obligatorio y queda en auditoría"
                      >
                        <RotateCcw size={13} /> Reactivar (Admin)
                      </button>
                    </div>
                  )
                ) : (
                  <div className="pt-3 border-t border-gray-100 flex items-center gap-2">
                    {ot.estado === 'En Proceso' && (
                      <button
                        type="button"
                        onClick={() => changeEstado(ot.id, 'Pendiente')}
                        className="flex-1 py-2 px-3 bg-gray-100 hover:bg-yellow-100 hover:text-yellow-800 text-gray-600 text-xs font-bold rounded-xl transition-colors cursor-pointer"
                      >
                        Pendiente
                      </button>
                    )}

                    {ot.estado === 'Pendiente' && (
                      <button
                        type="button"
                        onClick={() => changeEstado(ot.id, 'En Proceso')}
                        className="flex-1 py-2 px-3 bg-gray-100 hover:bg-blue-100 hover:text-blue-800 text-gray-600 text-xs font-bold rounded-xl transition-colors cursor-pointer"
                      >
                        Iniciar
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => changeEstado(ot.id, 'Listo')}
                      className="flex-[2] py-2 px-3 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl transition-all shadow-sm active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <CheckCircle2 size={15} /> Marcar como Listo
                    </button>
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
