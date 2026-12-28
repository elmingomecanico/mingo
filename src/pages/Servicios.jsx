import React, { useState, useEffect } from 'react';
import { ref, onValue, set, push, update, remove, runTransaction } from 'firebase/database';
import { rtdb } from '../firebase';
import { Wrench, Plus, Edit2, Trash2, Search, DollarSign, Hash, Lock, Sparkles, RotateCcw } from 'lucide-react';
import toast from 'react-hot-toast';
import { DEFAULT_CONSECUTIVOS, formatConsecutive } from '../components/catalogos/ConsecutivosManager';
import { consumeNextConsecutiveAtomic, checkDuplicateCodigoVisible } from '../utils/consecutivosService';
import { useConfirm } from '../context/ConfirmContext';
import { useAuth } from '../context/AuthContext';
import { validateServiceDeletion, logSystemAudit } from '../utils/integrityService';
import { can } from '../utils/routePermissions';
import ModuleStatusBar from '../components/ui/ModuleStatusBar';

export default function Servicios() {
  const { confirm, confirmWithReason } = useConfirm();
  const { user } = useAuth();
  const canEditServ = can(user, 'servicios.crear_editar');
  const canDelServ = can(user, 'servicios.eliminar_reactivar');
  const [servicios, setServicios] = useState([]);
  const [loading, setLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [search, setSearch] = useState('');
  const [consecutivosConfig, setConsecutivosConfig] = useState(DEFAULT_CONSECUTIVOS);

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [formData, setFormData] = useState({
    codigo_visible: '', nombre: '', descripcion: '', precio: '', requiere_mecanico: true
  });

  useEffect(() => {
    const safetyTimer = setTimeout(() => setLoading(false), 3000);
    const servRef = ref(rtdb, 'servicios');
    const unsubServ = onValue(servRef, (snapshot) => {
      if (snapshot.exists()) {
        const val = snapshot.val();
        const parsed = Object.keys(val).map(key => ({ id: key, ...val[key] }));
        setServicios(parsed);
      } else {
        setServicios([]);
      }
      setLoading(false);
    }, () => setLoading(false));

    const consRef = ref(rtdb, 'configuracion/consecutivos');
    const unsubCons = onValue(consRef, (snapshot) => {
      if (snapshot.exists()) {
        setConsecutivosConfig({ ...DEFAULT_CONSECUTIVOS, ...snapshot.val() });
      }
    });

    return () => {
      clearTimeout(safetyTimer);
      unsubServ();
      unsubCons();
    };
  }, []);

  const handleOpenModal = (item = null) => {
    if (item) {
      setEditingId(item.id);
      setFormData({ 
        codigo_visible: item.codigo_visible || item.id,
        nombre: item.nombre || '', 
        descripcion: item.descripcion || '', 
        precio: item.precio || '',
        requiere_mecanico: item.requiere_mecanico !== false
      });
    } else {
      setEditingId(null);
      const srvCfg = consecutivosConfig?.servicios || DEFAULT_CONSECUTIVOS.servicios;
      const nextNum = srvCfg.siguiente_numero || (servicios.length + 1);
      const suggestedCode = formatConsecutive(srvCfg, nextNum);
      setFormData({ 
        codigo_visible: suggestedCode,
        nombre: '', 
        descripcion: '', 
        precio: '',
        requiere_mecanico: true
      });
    }
    setIsModalOpen(true);
  };

  const handleRegenerateServiceCode = () => {
    const srvCfg = consecutivosConfig?.servicios || DEFAULT_CONSECUTIVOS.servicios;
    const nextNum = srvCfg.siguiente_numero || (servicios.length + 1);
    const suggestedCode = formatConsecutive(srvCfg, nextNum);
    setFormData(prev => ({ ...prev, codigo_visible: suggestedCode }));
    toast.success(`Código sugerido: ${suggestedCode}`, { icon: '✨' });
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (isSubmitting) return;
    if (!formData.nombre.trim()) return toast.error("El nombre del servicio es requerido");
    if (formData.precio !== '' && (isNaN(Number(formData.precio)) || Number(formData.precio) < 0)) {
      return toast.error("El precio del servicio no puede ser negativo");
    }

    setIsSubmitting(true);
    try {
      const itemRef = editingId ? ref(rtdb, `servicios/${editingId}`) : push(ref(rtdb, 'servicios'));
      const targetId = editingId || itemRef.key;
      let codigoFinal = formData.codigo_visible?.trim() || '';

      const srvCfg = consecutivosConfig?.servicios || DEFAULT_CONSECUTIVOS.servicios;
      const suggestedDefault = formatConsecutive(srvCfg, srvCfg.siguiente_numero || 1);

      if (!editingId && (!codigoFinal || codigoFinal === suggestedDefault)) {
        const consumed = await consumeNextConsecutiveAtomic('servicios');
        codigoFinal = consumed.codigoFormateado;
      } else if (!codigoFinal) {
        codigoFinal = targetId;
      }

      const dupCheck = await checkDuplicateCodigoVisible('servicios', codigoFinal, targetId);
      if (dupCheck.isDuplicate) {
        if (!editingId) {
          const nextAtomic = await consumeNextConsecutiveAtomic('servicios');
          codigoFinal = nextAtomic.codigoFormateado;
        } else {
          setIsSubmitting(false);
          return toast.error(`El código "${codigoFinal}" ya pertenece al servicio "${dupCheck.conflictItem?.nombre}".`);
        }
      }

      const payload = {
        id: targetId,
        codigo_visible: codigoFinal,
        nombre: formData.nombre.trim(),
        descripcion: formData.descripcion.trim(),
        precio: Number(formData.precio) || 0,
        requiere_mecanico: formData.requiere_mecanico !== false
      };

      if (editingId) {
        await update(itemRef, payload);
      } else {
        await set(itemRef, { ...payload, estado: 'Activo', fecha_registro: new Date().toISOString() });
      }

      await logSystemAudit({
        modulo: 'Servicios',
        accion: editingId ? 'EDITAR_SERVICIO' : 'CREAR_SERVICIO',
        entidadId: targetId,
        referencia: codigoFinal,
        sucursal: user?.id_sucursal || 'GLOBAL',
        usuario: user?.nombre_completo || user?.usuario || 'Sistema',
        monto: Number(formData.precio) || 0,
        resumen: `Servicio ${editingId ? 'actualizado' : 'creado'}: ${payload.nombre} (C$ ${payload.precio.toFixed(2)}).`
      }).catch(() => {});

      toast.success(editingId ? 'Servicio actualizado' : `Servicio registrado (${codigoFinal})`);
      setIsModalOpen(false);
    } catch (error) {
      toast.error('Error al guardar: ' + error.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async (serv) => {
    if (!canDelServ) {
      return toast.error('No tienes permiso para eliminar o desactivar servicios.');
    }
    const { id, nombre } = serv;
    const val = await validateServiceDeletion(id);
    if (!val.canDelete) {
      const deactivate = await confirm({
        title: `No se puede eliminar "${nombre}"`,
        message: val.message,
        confirmText: 'Desactivar Servicio',
        cancelText: 'Cancelar',
        isDanger: false,
        type: 'warning'
      });
      if (!deactivate) return;
      try {
        await update(ref(rtdb, `servicios/${id}`), {
          estado: 'Inactivo',
          desactivado_por: user?.nombre_completo || user?.usuario || 'Administrador',
          fecha_desactivacion: new Date().toISOString()
        });
        await logSystemAudit({
          modulo: 'Servicios',
          accion: 'DESACTIVAR_SERVICIO',
          entidadId: id,
          referencia: serv.codigo_visible || id,
          sucursal: 'GLOBAL',
          usuario: user?.nombre_completo || 'Administrador',
          motivo: 'Desactivado por tener historial vinculado',
          resumen: `Servicio "${nombre}" desactivado.`
        });
        toast.success(`Servicio "${nombre}" desactivado`);
      } catch (err) {
        toast.error('Error al desactivar: ' + err.message);
      }
      return;
    }

    const motivo = await confirmWithReason({
      title: `¿Eliminar servicio "${nombre}"?`,
      message: 'Este servicio no tiene facturas ni órdenes de trabajo vinculadas. Se registrará en la Bitácora de Auditoría.',
      confirmText: 'Sí, Eliminar Servicio',
      cancelText: 'Cancelar',
      isDanger: true
    });
    if (!motivo) return;
    try {
      await remove(ref(rtdb, `servicios/${id}`));
      await logSystemAudit({
        modulo: 'Servicios',
        accion: 'ELIMINAR_SERVICIO',
        entidadId: id,
        referencia: serv.codigo_visible || id,
        sucursal: 'GLOBAL',
        usuario: user?.nombre_completo || 'Administrador',
        motivo,
        resumen: `Servicio "${nombre}" eliminado.`
      });
      toast.success('Servicio eliminado y auditado');
    } catch (error) {
      toast.error('Error al eliminar: ' + error.message);
    }
  };

  const [reactivatingId, setReactivatingId] = useState(null);
  const handleReactivar = async (serv) => {
    if (!canDelServ) {
      return toast.error('No tienes permiso para reactivar servicios.');
    }
    if (reactivatingId === serv.id) return;
    setReactivatingId(serv.id);
    try {
      await update(ref(rtdb, `servicios/${serv.id}`), { estado: 'Activo' });
      await logSystemAudit({
        modulo: 'Servicios',
        accion: 'REACTIVAR_SERVICIO',
        entidadId: serv.id,
        referencia: serv.codigo_visible || serv.id,
        sucursal: 'GLOBAL',
        usuario: user?.nombre_completo || 'Administrador',
        resumen: `Servicio "${serv.nombre}" reactivado.`
      }).catch(() => {});
      toast.success(`Servicio "${serv.nombre}" reactivado`);
    } catch (err) {
      toast.error('Error al reactivar: ' + err.message);
    } finally {
      setReactivatingId(null);
    }
  };

  const filtered = servicios.filter(s => {
    const term = search.toLowerCase();
    return (
      s.nombre.toLowerCase().includes(term) ||
      (s.codigo_visible && s.codigo_visible.toLowerCase().includes(term)) ||
      s.id.toLowerCase().includes(term) ||
      (s.descripcion && s.descripcion.toLowerCase().includes(term))
    );
  });

  const conMecanico = servicios.filter(s => s.estado !== 'Inactivo' && s.requiere_mecanico !== false).length;
  const sinMecanico = servicios.filter(s => s.estado !== 'Inactivo' && s.requiere_mecanico === false).length;
  const inactivos = servicios.filter(s => s.estado === 'Inactivo').length;

  return (
    <div className="h-full min-h-0 flex flex-col gap-2 overflow-hidden animate-in fade-in duration-300">
      <div className="flex-1 min-h-0 flex flex-col bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
        <div className="shrink-0 p-2.5 sm:p-3 border-b border-gray-100 bg-gray-50/60 flex flex-wrap items-center justify-between gap-2">
          <div className="relative flex-1 min-w-[200px] max-w-md">
            <input 
              type="text" 
              placeholder="Buscar servicio por código, nombre o descripción..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-3 py-1.5 border border-gray-200 rounded-lg outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500 text-xs sm:text-sm bg-white"
            />
            <Search size={16} className="absolute left-2.5 top-2 text-gray-400" />
          </div>
          <button 
            type="button"
            onClick={() => handleOpenModal()}
            className="bg-purple-600 hover:bg-purple-700 text-white px-3.5 py-1.5 rounded-lg font-bold flex items-center gap-1.5 shadow-sm transition-all active:scale-95 text-xs shrink-0 cursor-pointer"
          >
            <Plus size={16} />
            Nuevo Servicio
          </button>
        </div>

        <div className="flex-1 min-h-0 erp-grid-scroll">
          <table className="w-full text-left text-xs sm:text-sm border-collapse">
            <thead className="bg-gray-50 text-gray-600 font-bold text-[11px] uppercase tracking-wider border-b border-gray-200">
              <tr>
                <th className="px-3 py-2.5 whitespace-nowrap">Código</th>
                <th className="px-3 py-2.5">Servicio</th>
                <th className="px-3 py-2.5">Descripción</th>
                <th className="px-3 py-2.5 text-right whitespace-nowrap">Precio Sugerido</th>
                <th className="px-3 py-2.5 text-center whitespace-nowrap">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading ? (
                <tr><td colSpan="5" className="p-8 text-center text-gray-400">Cargando servicios...</td></tr>
              ) : filtered.length === 0 ? (
                <tr><td colSpan="5" className="p-8 text-center text-gray-400">No se encontraron servicios.</td></tr>
              ) : (
                filtered.map(serv => (
                  <tr key={serv.id} className="hover:bg-gray-50 transition-colors">
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span className="font-mono font-bold text-xs text-purple-700 bg-purple-50 px-2 py-0.5 rounded border border-purple-200">
                        {serv.codigo_visible || serv.id}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 whitespace-normal max-w-[260px]">
                      <p className={`font-bold leading-snug ${serv.estado === 'Inactivo' ? 'text-gray-400 line-through' : 'text-gray-800'}`}>
                        {serv.nombre}
                      </p>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {serv.estado === 'Inactivo' && (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-black bg-rose-100 text-rose-700 border border-rose-200">
                            INACTIVO
                          </span>
                        )}
                        {serv.requiere_mecanico !== false ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold bg-purple-50 text-purple-700 border border-purple-200 px-2 py-0.5 rounded-full">
                            🔧 Requiere Mecánico (OT)
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold bg-sky-50 text-sky-700 border border-sky-200 px-2 py-0.5 rounded-full">
                            ⚡ Sin Mecánico
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-gray-500 whitespace-normal break-words max-w-[300px]">
                      {serv.descripcion || 'Sin descripción'}
                    </td>
                    <td className="px-3 py-2.5 text-right font-bold text-emerald-600 whitespace-nowrap">
                      <span>C$ {Number(serv.precio || 0).toFixed(2)}</span>
                      {Number(serv.precio || 0) === 0 && (
                        <span className="block text-[10px] font-bold text-sky-700">
                          Monto variable en Caja
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-center whitespace-nowrap">
                      <div className="inline-flex justify-center gap-1">
                        {canEditServ && (
                          <button onClick={() => handleOpenModal(serv)} className="text-blue-500 hover:bg-blue-50 p-1.5 rounded-lg transition-colors cursor-pointer" title="Editar servicio">
                            <Edit2 size={16} />
                          </button>
                        )}
                        {canDelServ && (
                          serv.estado === 'Inactivo' ? (
                            <button onClick={() => handleReactivar(serv)} className="text-emerald-600 hover:bg-emerald-50 p-1.5 rounded-lg transition-colors cursor-pointer" title="Reactivar servicio">
                              <RotateCcw size={16} />
                            </button>
                          ) : (
                            <button onClick={() => handleDelete(serv)} className="text-red-500 hover:bg-red-50 p-1.5 rounded-lg transition-colors cursor-pointer" title="Desactivar / Eliminar servicio">
                              <Trash2 size={16} />
                            </button>
                          )
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <ModuleStatusBar
          variant="embedded"
          items={[
            {
              icon: Wrench,
              iconClass: 'text-sky-400 shrink-0',
              label: 'Servicios',
              value: servicios.length,
              valueClass: 'font-black text-white',
              sub: filtered.length !== servicios.length ? `mostrando ${filtered.length}` : null
            },
            {
              icon: Wrench,
              iconClass: 'text-purple-300 shrink-0',
              label: 'Con Mecánico (OT)',
              value: conMecanico,
              valueClass: 'font-black text-purple-300'
            },
            {
              icon: Sparkles,
              iconClass: 'text-sky-400 shrink-0',
              label: 'Sin Mecánico',
              value: sinMecanico,
              valueClass: 'font-black text-sky-300'
            },
            ...(inactivos > 0 ? [{
              icon: Lock,
              iconClass: 'text-rose-400 shrink-0',
              label: 'Inactivos',
              value: inactivos,
              valueClass: 'font-black text-rose-300'
            }] : [])
          ]}
        />
      </div>

      {isModalOpen && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-2 sm:p-4 backdrop-blur-sm animate-in fade-in duration-200 overflow-hidden">
          <div className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-md shadow-2xl overflow-hidden flex flex-col max-h-[92vh] animate-in zoom-in-95 duration-200">
            <div className="p-4 sm:p-5 border-b border-gray-100 flex justify-between items-center bg-gray-50/80 shrink-0">
              <div>
                <h2 className="text-base sm:text-lg font-bold text-gray-800">
                  {editingId ? 'Editar Servicio' : 'Nuevo Servicio'}
                </h2>
                {editingId && (
                  <span className="text-[10px] font-mono text-gray-500 flex items-center gap-1">
                    <span className="font-bold text-purple-700">{formData.codigo_visible}</span>
                  </span>
                )}
              </div>
              <button onClick={() => setIsModalOpen(false)} className="text-gray-400 hover:text-gray-600 font-bold text-xl leading-none">&times;</button>
            </div>
            
            <form onSubmit={handleSave} className="flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="p-4 sm:p-6 space-y-4 overflow-y-auto flex-1">
                {/* Código Visible / Referencia */}
                <div className="bg-purple-50/60 p-3.5 rounded-2xl border border-purple-200 space-y-2">
                  <div className="flex justify-between items-center">
                    <label className="text-xs font-bold text-purple-950 uppercase flex items-center gap-1.5">
                      <Hash size={14} className="text-purple-700" />
                      Código Visible Comercial *
                    </label>
                    <button
                      type="button"
                      onClick={handleRegenerateServiceCode}
                      className="text-xs font-bold text-purple-700 hover:text-purple-900 flex items-center gap-1 bg-white px-2 py-0.5 rounded-lg border border-purple-200 shadow-2xs hover:bg-purple-50 transition-colors"
                      title="Regenerar sugerencia según regla de correlativos"
                    >
                      <Sparkles size={12} /> Sugerir
                    </button>
                  </div>
                  <input
                    type="text"
                    required
                    value={formData.codigo_visible}
                    onChange={e => setFormData({ ...formData, codigo_visible: e.target.value })}
                    placeholder="Ej: SRV-001, MAN-OBRA#, #TALLER-01"
                    className="w-full border-2 border-purple-300 p-2.5 rounded-xl outline-none focus:border-purple-600 font-mono font-bold text-sm text-purple-900 bg-white"
                  />
                  <p className="text-[11px] text-purple-800 leading-tight">
                    ✨ <strong>Personalizable:</strong> Letras, números y guiones permitidos. Puedes editarlo libremente en cualquier momento.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-700 uppercase mb-1">Nombre del Servicio *</label>
                  <input required type="text" value={formData.nombre} onChange={e => setFormData({...formData, nombre: e.target.value})} className="w-full border p-2.5 rounded-xl outline-none focus:ring-2 focus:ring-purple-500 text-sm" placeholder="Ej: Cambio de Aceite" />
                </div>
                
                <div>
                  <label className="block text-xs font-bold text-gray-700 uppercase mb-1">Precio Sugerido (C$) *</label>
                  <input required type="number" step="0.01" min="0" value={formData.precio} onChange={e => setFormData({...formData, precio: e.target.value})} className="w-full border p-2.5 rounded-xl outline-none focus:ring-2 focus:ring-purple-500 text-sm font-bold" placeholder="0.00" />
                  <p className="text-[11px] text-gray-500 mt-1 leading-tight">
                    Puedes dejarlo en 0 para servicios de monto variable (agua, luz, recargas); en Caja POS siempre se podrá ajustar el precio al facturar.
                  </p>
                </div>

                <div className={`p-3.5 rounded-2xl border transition-all ${
                  formData.requiere_mecanico !== false
                    ? 'bg-purple-50/60 border-purple-200'
                    : 'bg-sky-50/70 border-sky-200'
                }`}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex-1">
                      <p className="text-xs font-black uppercase text-gray-800">
                        Requiere Mecánico (Comisión y Orden de Taller)
                      </p>
                      <p className="text-[11px] text-gray-600 mt-1 leading-snug">
                        {formData.requiere_mecanico !== false
                          ? 'Activado: al facturar en Caja POS exigirá seleccionar mecánico, generará Orden de Trabajo y calculará comisión.'
                          : 'Desactivado: no pedirá mecánico en factura, no creará Orden de Trabajo ni pagará comisión (ideal para recargas electrónicas u otros servicios generales).'}
                      </p>
                    </div>
                    <label className="relative inline-flex items-center cursor-pointer shrink-0 mt-0.5">
                      <input
                        type="checkbox"
                        checked={formData.requiere_mecanico !== false}
                        onChange={(e) => setFormData({ ...formData, requiere_mecanico: e.target.checked })}
                        className="sr-only peer"
                      />
                      <div className="w-11 h-6 bg-gray-300 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-purple-600"></div>
                    </label>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-700 uppercase mb-1">Descripción</label>
                  <textarea value={formData.descripcion} onChange={e => setFormData({...formData, descripcion: e.target.value})} rows="3" className="w-full border p-2.5 rounded-xl outline-none focus:ring-2 focus:ring-purple-500 text-sm resize-none" placeholder="Opcional..."></textarea>
                </div>
              </div>

              <div className="p-3 sm:p-4 bg-gray-50 border-t border-gray-100 flex justify-end gap-3 shrink-0">
                <button type="button" onClick={() => setIsModalOpen(false)} className="px-4 py-2.5 rounded-xl text-gray-600 font-medium hover:bg-gray-100 transition-colors text-sm">Cancelar</button>
                <button type="submit" disabled={isSubmitting} className="bg-purple-600 hover:bg-purple-700 disabled:opacity-60 text-white px-6 py-2.5 rounded-xl font-bold shadow-md shadow-purple-200 transition-all active:scale-95 text-sm cursor-pointer">{isSubmitting ? 'Guardando...' : 'Guardar Servicio'}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
