import React, { useState, useEffect } from 'react';
import { ref, onValue, set, update, remove, get } from 'firebase/database';
import { rtdb } from '../../firebase';
import { 
  Store, Plus, Edit2, Trash2, CheckCircle2, XCircle, UserCheck, 
  UserX, ShieldCheck, Sparkles, AlertCircle, Building2, Lock, LockOpen 
} from 'lucide-react';
import toast from 'react-hot-toast';
import { useConfirm } from '../../context/ConfirmContext';
import { validateCajaDeletion, logSystemAudit } from '../../utils/integrityService';

export const DEFAULT_CAJAS = [
  {
    id: 'CAJA-01',
    codigo: 'CAJA-01',
    nombre: 'Caja Principal 1 (Mostrador)',
    sucursal: 'SUC-01',
    usuario_asignado_id: '',
    usuario_asignado_nombre: 'Sin Asignar',
    estado: 'Activa',
    descripcion: 'Terminal principal de cobro y facturación de mostrador'
  },
  {
    id: 'CAJA-02',
    codigo: 'CAJA-02',
    nombre: 'Caja Taller y Servicios',
    sucursal: 'SUC-01',
    usuario_asignado_id: '',
    usuario_asignado_nombre: 'Sin Asignar',
    estado: 'Activa',
    descripcion: 'Terminal de cobro para servicios mecánicos y repuestos'
  },
  {
    id: 'CAJA-03',
    codigo: 'CAJA-03',
    nombre: 'Caja Sede Norte',
    sucursal: 'SUC-02',
    usuario_asignado_id: '',
    usuario_asignado_nombre: 'Sin Asignar',
    estado: 'Activa',
    descripcion: 'Terminal de cobro para Sucursal Norte'
  }
];

export default function CajasManager({ user }) {
  const { confirm, confirmWithReason } = useConfirm();
  const isAdminOrSuper = user?.rol === 'SuperAdmin' || user?.rol === 'Administrador';
  const [cajas, setCajas] = useState([]);
  const [usuarios, setUsuarios] = useState([]);
  const [sucursales, setSucursales] = useState([]);
  const [turnosAbiertos, setTurnosAbiertos] = useState({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingCaja, setEditingCaja] = useState(null);

  const [formData, setFormData] = useState({
    id: '',
    codigo: '',
    nombre: '',
    sucursal: 'SUC-01',
    usuario_asignado_id: '',
    estado: 'Activa',
    descripcion: ''
  });

  useEffect(() => {
    const cajasRef = ref(rtdb, 'configuracion/cajas');
    const unsubCajas = onValue(cajasRef, async (snap) => {
      if (snap.exists()) {
        const val = snap.val();
        const list = Object.keys(val).map(key => ({
          id: key,
          ...val[key]
        }));
        setCajas(list);
      } else {
        // Inicializar con valores predeterminados
        const initialMap = {};
        DEFAULT_CAJAS.forEach(c => { initialMap[c.id] = c; });
        await set(cajasRef, initialMap);
        setCajas(DEFAULT_CAJAS);
      }
      setLoading(false);
    });

    const usrRef = ref(rtdb, 'usuarios');
    const unsubUsr = onValue(usrRef, (snap) => {
      if (snap.exists()) {
        const val = snap.val();
        setUsuarios(Object.keys(val).map(k => ({ id: k, ...val[k] })).filter(u => u.estado !== 'Inactivo'));
      } else {
        setUsuarios([]);
      }
    });

    const sucRef = ref(rtdb, 'configuracion/sucursales');
    const unsubSuc = onValue(sucRef, (snap) => {
      if (snap.exists()) {
        const val = snap.val();
        setSucursales(Object.keys(val).map(k => ({ id: k, ...val[k] })));
      } else {
        setSucursales([
          { id: 'SUC-01', nombre: 'Sucursal Principal' },
          { id: 'SUC-02', nombre: 'Sucursal Norte' }
        ]);
      }
    });

    const turnosRef = ref(rtdb, 'turnos_caja');
    const unsubTurnos = onValue(turnosRef, (snap) => {
      if (snap.exists()) {
        const val = snap.val();
        const map = {};
        Object.entries(val).forEach(([id, t]) => {
          if (t && t.estado === 'Abierta' && (t.id_caja || t.caja_id)) {
            const cid = t.id_caja || t.caja_id;
            if (!map[cid]) map[cid] = [];
            map[cid].push({ id, ...t });
          }
        });
        setTurnosAbiertos(map);
      } else {
        setTurnosAbiertos({});
      }
    });

    return () => {
      unsubCajas();
      unsubUsr();
      unsubSuc();
      unsubTurnos();
    };
  }, []);

  const handleOpenModal = (caja = null) => {
    if (caja) {
      setEditingCaja(caja);
      setFormData({
        id: caja.id,
        codigo: caja.codigo || caja.id,
        nombre: caja.nombre || '',
        sucursal: caja.sucursal || 'SUC-01',
        usuario_asignado_id: caja.usuario_asignado_id || '',
        estado: caja.estado || 'Activa',
        descripcion: caja.descripcion || ''
      });
    } else {
      setEditingCaja(null);
      const maxNum = cajas.reduce((max, c) => {
        const m = String(c.id || c.codigo || '').match(/(\d+)$/);
        return m ? Math.max(max, parseInt(m[1], 10)) : max;
      }, 0);
      const nextNum = maxNum + 1;
      const nextId = `CAJA-${nextNum.toString().padStart(2, '0')}`;
      setFormData({
        id: nextId,
        codigo: nextId,
        nombre: `Caja Mostrador ${nextNum}`,
        sucursal: sucursales[0]?.id || 'SUC-01',
        usuario_asignado_id: '',
        estado: 'Activa',
        descripcion: ''
      });
    }
    setIsModalOpen(true);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (saving) return;
    if (!formData.codigo.trim() || !formData.nombre.trim()) {
      return toast.error("Código y nombre de caja son obligatorios");
    }

    const cleanId = (editingCaja?.id || formData.id || formData.codigo)
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '');

    setSaving(true);
    try {
      if (!editingCaja) {
        const existingSnap = await get(ref(rtdb, `configuracion/cajas/${cleanId}`));
        if (existingSnap.exists()) {
          toast.error(`Ya existe una caja con ID "${cleanId}". Usa otro código.`);
          return;
        }
      }

      const assignedUser = usuarios.find(u => u.id === formData.usuario_asignado_id);
      const assignedUserName = assignedUser ? (assignedUser.nombre_completo || assignedUser.usuario) : 'Sin Asignar';

      const cajaData = {
        id: cleanId,
        codigo: formData.codigo.trim().toUpperCase(),
        nombre: formData.nombre.trim(),
        sucursal: formData.sucursal,
        usuario_asignado_id: formData.usuario_asignado_id || '',
        usuario_asignado_nombre: assignedUserName,
        estado: formData.estado,
        descripcion: formData.descripcion.trim(),
        fecha_actualizacion: new Date().toISOString()
      };

      // 1. Guardar o actualizar la caja (update al editar para preservar campos de turno abierto)
      if (editingCaja) {
        await update(ref(rtdb, `configuracion/cajas/${cleanId}`), cajaData);
      } else {
        await set(ref(rtdb, `configuracion/cajas/${cleanId}`), cajaData);
      }

      // 2. Si se cambió de usuario asignado, actualizar la ficha del usuario en 'usuarios'
      if (formData.usuario_asignado_id) {
        await update(ref(rtdb, `usuarios/${formData.usuario_asignado_id}`), {
          id_caja_asignada: cleanId,
          nombre_caja_asignada: formData.nombre.trim(),
          codigo_caja_asignada: formData.codigo.trim().toUpperCase()
        });
      }

      // Si se desasignó el usuario previo
      if (editingCaja && editingCaja.usuario_asignado_id && editingCaja.usuario_asignado_id !== formData.usuario_asignado_id) {
        await update(ref(rtdb, `usuarios/${editingCaja.usuario_asignado_id}`), {
          id_caja_asignada: '',
          nombre_caja_asignada: '',
          codigo_caja_asignada: ''
        });
      }

      await logSystemAudit({
        modulo: 'Configuración',
        accion: editingCaja ? 'EDITAR_CAJA' : 'CREAR_CAJA',
        referencia: cleanId,
        sucursal: cajaData.sucursal,
        usuario: user?.nombre_completo || user?.usuario || 'SuperAdmin',
        resumen: `${editingCaja ? 'Editada' : 'Creada'} caja ${cajaData.nombre} (${cajaData.codigo}), asignada a: ${assignedUserName}.`
      }).catch(() => {});

      toast.success(editingCaja ? 'Caja actualizada correctamente' : 'Nueva caja registradora creada');
      setIsModalOpen(false);
    } catch (err) {
      toast.error('Error al guardar: ' + err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleEstado = async (caja) => {
    const nuevoEstado = caja.estado === 'Activa' ? 'Inactiva' : 'Activa';
    if (nuevoEstado === 'Inactiva') {
      const ok = await confirm({
        title: `¿Desactivar caja ${caja.nombre}?`,
        message: `La terminal ${caja.codigo || caja.id} no podrá abrir nuevos turnos mientras esté inactiva.`,
        confirmText: 'Sí, desactivar',
        cancelText: 'Cancelar',
        isDanger: true
      });
      if (!ok) return;
    }
    try {
      await update(ref(rtdb, `configuracion/cajas/${caja.id}`), {
        estado: nuevoEstado
      });
      await logSystemAudit({
        modulo: 'Configuración',
        accion: nuevoEstado === 'Activa' ? 'ACTIVAR_CAJA' : 'DESACTIVAR_CAJA',
        referencia: caja.id,
        sucursal: caja.sucursal || 'GLOBAL',
        usuario: user?.nombre_completo || user?.usuario || 'SuperAdmin',
        resumen: `Caja ${caja.nombre} (${caja.codigo || caja.id}) marcada como ${nuevoEstado}.`
      }).catch(() => {});
      toast.success(`Caja ${caja.nombre} marcada como ${nuevoEstado}`);
    } catch (err) {
      toast.error('Error al cambiar estado: ' + err.message);
    }
  };

  const handleQuickAssign = async (caja, newUserId) => {
    try {
      const assignedUser = usuarios.find(u => u.id === newUserId);
      const assignedUserName = assignedUser ? (assignedUser.nombre_completo || assignedUser.usuario) : 'Sin Asignar';

      // 1. Quitar asignación previa si el usuario ya tenía otra caja
      if (newUserId) {
        const cajaPrevia = cajas.find(c => c.usuario_asignado_id === newUserId && c.id !== caja.id);
        if (cajaPrevia) {
          await update(ref(rtdb, `configuracion/cajas/${cajaPrevia.id}`), {
            usuario_asignado_id: '',
            usuario_asignado_nombre: 'Sin Asignar'
          });
        }
      }

      // 2. Desasignar usuario viejo si había
      if (caja.usuario_asignado_id && caja.usuario_asignado_id !== newUserId) {
        await update(ref(rtdb, `usuarios/${caja.usuario_asignado_id}`), {
          id_caja_asignada: '',
          nombre_caja_asignada: '',
          codigo_caja_asignada: ''
        });
      }

      // 3. Asignar en la caja
      await update(ref(rtdb, `configuracion/cajas/${caja.id}`), {
        usuario_asignado_id: newUserId || '',
        usuario_asignado_nombre: assignedUserName
      });

      // 4. Asignar en el usuario
      if (newUserId) {
        await update(ref(rtdb, `usuarios/${newUserId}`), {
          id_caja_asignada: caja.id,
          nombre_caja_asignada: caja.nombre,
          codigo_caja_asignada: caja.codigo || caja.id
        });
      }

      await logSystemAudit({
        modulo: 'Configuración',
        accion: 'REASIGNAR_CAJERO_CAJA',
        referencia: caja.id,
        sucursal: caja.sucursal || 'GLOBAL',
        usuario: user?.nombre_completo || user?.usuario || 'SuperAdmin',
        resumen: `Caja ${caja.nombre}: cajero asignado cambiado de "${caja.usuario_asignado_nombre || 'Sin Asignar'}" a "${assignedUserName}".`
      }).catch(() => {});

      toast.success(`Asignación de ${caja.nombre} actualizada`);
    } catch (err) {
      toast.error('Error al asignar usuario: ' + err.message);
    }
  };

  const handleDeleteCaja = async (caja) => {
    if (!isAdminOrSuper) {
      return toast.error('Solo un Administrador o SuperAdmin puede eliminar o desactivar cajas.');
    }
    const val = await validateCajaDeletion(caja.id);
    if (val.hasOpenShift) {
      return toast.error(val.message, { duration: 5000 });
    }
    if (!val.canDelete) {
      const deactivate = await confirm({
        title: `No se puede eliminar "${caja.nombre}"`,
        message: val.message,
        confirmText: 'Desactivar Caja',
        cancelText: 'Cancelar',
        isDanger: false,
        type: 'warning'
      });
      if (!deactivate) return;
      try {
        await update(ref(rtdb, `configuracion/cajas/${caja.id}`), { estado: 'Inactiva' });
        await logSystemAudit({
          modulo: 'Configuración',
          accion: 'DESACTIVAR_CAJA',
          entidadId: caja.id,
          referencia: caja.codigo || caja.id,
          sucursal: caja.sucursal || 'SUC-01',
          usuario: user?.nombre_completo || user?.usuario || 'Administrador',
          motivo: 'Desactivada por tener historial de turnos',
          resumen: `Caja "${caja.nombre}" desactivada.`
        });
        toast.success(`Caja "${caja.nombre}" desactivada`);
      } catch (err) {
        toast.error('Error al desactivar caja: ' + err.message);
      }
      return;
    }

    const motivo = await confirmWithReason({
      title: '¿Eliminar caja registradora?',
      message: `La caja "${caja.nombre}" (${caja.codigo}) no tiene turnos registrados. Se guardará evidencia en Auditoría.`,
      confirmText: 'Sí, Eliminar Caja',
      cancelText: 'Cancelar',
      isDanger: true
    });
    if (!motivo) return;

    try {
      if (caja.usuario_asignado_id) {
        await update(ref(rtdb, `usuarios/${caja.usuario_asignado_id}`), {
          id_caja_asignada: '',
          nombre_caja_asignada: '',
          codigo_caja_asignada: ''
        });
      }
      await remove(ref(rtdb, `configuracion/cajas/${caja.id}`));
      await logSystemAudit({
        modulo: 'Configuración',
        accion: 'ELIMINAR_CAJA',
        entidadId: caja.id,
        referencia: caja.codigo || caja.id,
        sucursal: caja.sucursal || 'SUC-01',
        usuario: user?.nombre_completo || user?.usuario || 'Administrador',
        motivo,
        resumen: `Caja "${caja.nombre}" eliminada.`
      });
      toast.success(`Caja "${caja.nombre}" eliminada y auditada`);
    } catch (err) {
      toast.error('Error al eliminar caja: ' + err.message);
    }
  };

  return (
    <div className="space-y-3">
      {/* Header compacto */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h2 className="text-sm font-black text-gray-800 flex items-center gap-1.5">
          <Store className="text-blue-600" size={17} />
          Cajas Registradoras ({cajas.length})
        </h2>

        <button
          onClick={() => handleOpenModal()}
          className="bg-blue-600 hover:bg-blue-700 text-white px-3 py-1.5 rounded-lg font-bold text-xs flex items-center gap-1.5 shadow-xs transition-all active:scale-95 cursor-pointer"
        >
          <Plus size={14} /> Nueva Caja
        </button>
      </div>

      {/* Tabla compacta de Cajas */}
      <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead className="bg-slate-800 text-white text-[10px] font-bold uppercase tracking-wider">
              <tr>
                <th className="px-2.5 py-2 whitespace-nowrap">Código</th>
                <th className="px-2.5 py-2 whitespace-nowrap">Caja</th>
                <th className="px-2.5 py-2 whitespace-nowrap hidden md:table-cell">Sucursal</th>
                <th className="px-2.5 py-2 whitespace-nowrap">Turno en Vivo</th>
                <th className="px-2.5 py-2 whitespace-nowrap">Vendedor / Cajero</th>
                <th className="px-2.5 py-2 text-center whitespace-nowrap">Estado</th>
                <th className="px-2.5 py-2 text-right whitespace-nowrap">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 text-xs">
              {loading ? (
                <tr>
                  <td colSpan={7} className="p-6 text-center text-gray-400 font-bold">
                    Cargando cajas registradoras...
                  </td>
                </tr>
              ) : cajas.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-6 text-center text-gray-500">
                    No hay cajas registradoras configuradas.
                  </td>
                </tr>
              ) : (
                cajas.map(c => {
                  const isActiva = c.estado === 'Activa';
                  const turnosActivos = Array.isArray(turnosAbiertos[c.id]) ? turnosAbiertos[c.id] : [];
                  const sucObj = sucursales.find(s => s.id === c.sucursal);

                  return (
                    <tr key={c.id} className={`hover:bg-blue-50/40 transition-colors ${!isActiva ? 'opacity-65 bg-gray-50/60' : ''}`}>
                      <td className="px-2.5 py-1.5 whitespace-nowrap">
                        <span className="px-2 py-0.5 bg-blue-50 text-blue-700 border border-blue-200 rounded font-mono font-black text-[11px]">
                          {c.codigo || c.id}
                        </span>
                      </td>
                      <td className="px-2.5 py-1.5">
                        <span className="font-bold text-gray-800 block leading-tight truncate max-w-[200px]" title={c.nombre}>{c.nombre}</span>
                        {c.descripcion && (
                          <span className="text-[10px] text-gray-400 italic block truncate max-w-[200px]" title={c.descripcion}>
                            {c.descripcion}
                          </span>
                        )}
                      </td>
                      <td className="px-2.5 py-1.5 whitespace-nowrap hidden md:table-cell text-gray-600">
                        <span className="inline-flex items-center gap-1">
                          <Building2 size={12} className="text-gray-400 shrink-0" />
                          {sucObj ? (sucObj.short || sucObj.nombre) : c.sucursal}
                        </span>
                      </td>
                      <td className="px-2.5 py-1.5 whitespace-nowrap">
                        {turnosActivos.length > 0 ? (
                          <div className="flex flex-col gap-1 items-start">
                            {turnosActivos.map((ta) => {
                              const taSuc = sucursales.find(s => s.id === (ta.sucursal || 'SUC-01'));
                              const taSucLabel = taSuc ? (taSuc.codigo_visible || taSuc.short || taSuc.nombre) : (ta.sucursal || 'SUC-01');
                              return (
                                <div key={ta.id} className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                                  <LockOpen size={11} className="text-emerald-600 shrink-0" />
                                  <span>{ta.numero_turno || ta.id}</span>
                                  <span className="text-blue-700 font-extrabold">· {taSucLabel}</span>
                                  <span className="font-normal text-gray-600 hidden lg:inline">· {ta.cajero_nombre}</span>
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[11px] text-gray-400">
                            <Lock size={11} /> Cerrada
                          </span>
                        )}
                      </td>
                      <td className="px-2.5 py-1.5">
                        <select
                          value={c.usuario_asignado_id || ''}
                          onChange={(e) => handleQuickAssign(c, e.target.value)}
                          className="w-full max-w-[210px] text-[11px] font-bold py-1 px-1.5 border border-gray-200 rounded-lg bg-white text-gray-800 outline-none focus:border-blue-500 cursor-pointer"
                        >
                          <option value="">🚫 Sin Asignar</option>
                          {usuarios.map(u => (
                            <option key={u.id} value={u.id}>
                              {u.nombre_completo || u.usuario} ({u.rol || 'Vendedor'})
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-2.5 py-1.5 text-center whitespace-nowrap">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${
                          isActiva ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-800'
                        }`}>
                          {c.estado}
                        </span>
                      </td>
                      <td className="px-2.5 py-1.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleToggleEstado(c)}
                            className={`text-[11px] font-bold px-2 py-1 rounded-lg transition-colors cursor-pointer ${
                              isActiva ? 'text-amber-700 bg-amber-50 hover:bg-amber-100' : 'text-emerald-700 bg-emerald-50 hover:bg-emerald-100'
                            }`}
                          >
                            {isActiva ? 'Desactivar' : 'Reactivar'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOpenModal(c)}
                            className="p-1.5 text-blue-600 hover:bg-blue-50 rounded-lg transition-colors cursor-pointer"
                            title="Editar caja"
                          >
                            <Edit2 size={14} />
                          </button>
                          {isAdminOrSuper && (
                            <button
                              type="button"
                              onClick={() => handleDeleteCaja(c)}
                              className="p-1.5 text-red-500 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                              title="Desactivar / Eliminar Caja"
                            >
                              <Trash2 size={14} />
                            </button>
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

      {/* Modal Crear / Editar Caja */}
      {isModalOpen && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-3 backdrop-blur-sm animate-in fade-in">
          <div className="bg-white rounded-2xl w-full max-w-md shadow-2xl overflow-hidden animate-in zoom-in-95">
            <div className="p-4 sm:p-5 border-b border-gray-100 bg-gray-50/80 flex justify-between items-center">
              <h3 className="font-black text-base text-gray-800 flex items-center gap-2">
                <Store size={18} className="text-blue-600" />
                {editingCaja ? 'Editar Caja Registradora' : 'Nueva Caja Registradora'}
              </h3>
              <button 
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="text-gray-400 hover:text-gray-600 font-bold text-xl leading-none"
              >
                &times;
              </button>
            </div>

            <form onSubmit={handleSave} className="p-5 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-gray-700 uppercase mb-1">
                    Código de Caja *
                  </label>
                  <input
                    type="text"
                    required
                    value={formData.codigo}
                    onChange={e => setFormData({ ...formData, codigo: e.target.value.toUpperCase() })}
                    placeholder="Ej: CAJA-01"
                    className="w-full border-2 border-gray-200 p-2.5 rounded-xl font-mono font-bold text-sm text-blue-900 outline-none focus:border-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-700 uppercase mb-1">
                    Sucursal *
                  </label>
                  <select
                    value={formData.sucursal}
                    onChange={e => setFormData({ ...formData, sucursal: e.target.value })}
                    className="w-full border-2 border-gray-200 p-2.5 rounded-xl font-bold text-sm text-gray-800 outline-none focus:border-blue-500"
                  >
                    {sucursales.map(s => (
                      <option key={s.id} value={s.id}>{s.nombre || s.name}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-700 uppercase mb-1">
                  Nombre Identificador *
                </label>
                <input
                  type="text"
                  required
                  value={formData.nombre}
                  onChange={e => setFormData({ ...formData, nombre: e.target.value })}
                  placeholder="Ej: Caja Mostrador 1, Caja Taller"
                  className="w-full border-2 border-gray-200 p-2.5 rounded-xl text-sm font-bold text-gray-800 outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-700 uppercase mb-1">
                  Vendedor / Cajero Titular
                </label>
                <select
                  value={formData.usuario_asignado_id}
                  onChange={e => setFormData({ ...formData, usuario_asignado_id: e.target.value })}
                  className="w-full border-2 border-gray-200 p-2.5 rounded-xl text-xs font-bold text-gray-800 outline-none focus:border-blue-500"
                >
                  <option value="">🚫 Sin Asignar (Dejar disponible)</option>
                  {usuarios.map(u => (
                    <option key={u.id} value={u.id}>
                      {u.nombre_completo || u.usuario} ({u.rol || 'Vendedor'})
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-gray-500 mt-1">
                  Solo el usuario titular asignado (o un SuperAdmin) podrá aperturar y facturar en esta caja.
                </p>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-700 uppercase mb-1">
                  Estado Operativo
                </label>
                <select
                  value={formData.estado}
                  onChange={e => setFormData({ ...formData, estado: e.target.value })}
                  className="w-full border-2 border-gray-200 p-2.5 rounded-xl text-xs font-bold outline-none focus:border-blue-500"
                >
                  <option value="Activa">🟢 Activa (Habilitada para cobro)</option>
                  <option value="Inactiva">🔴 Inactiva (Bloqueada)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-700 uppercase mb-1">
                  Descripción / Ubicación Física (Opcional)
                </label>
                <textarea
                  rows="2"
                  value={formData.descripcion}
                  onChange={e => setFormData({ ...formData, descripcion: e.target.value })}
                  placeholder="Ej: Computadora Dell mostrador derecho frente a repuestos..."
                  className="w-full border-2 border-gray-200 p-2.5 rounded-xl text-xs outline-none focus:border-blue-500 resize-none"
                ></textarea>
              </div>

              <div className="pt-2 flex justify-end gap-2 border-t border-gray-100">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 rounded-xl text-gray-600 font-bold hover:bg-gray-100 text-xs"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white px-5 py-2 rounded-xl font-bold text-xs shadow-md active:scale-95 transition-all"
                >
                  {saving ? 'Guardando...' : 'Guardar Caja'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
}
