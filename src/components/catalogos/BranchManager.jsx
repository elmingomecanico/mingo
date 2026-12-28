import React, { useState, useEffect } from 'react';
import { ref, onValue, set, update, get } from 'firebase/database';
import { rtdb } from '../../firebase';
import { 
  Building2, Plus, Edit2, CheckCircle2, XCircle, MapPin, 
  Phone, User, Hash, Palette, ShieldCheck, Sparkles, AlertCircle, Lock
} from 'lucide-react';
import toast from 'react-hot-toast';
import { useConfirm } from '../../context/ConfirmContext';
import { logSystemAudit } from '../../utils/integrityService';

export const DEFAULT_SUCURSALES = [
  {
    id: 'SUC-01',
    nombre: 'Sucursal Principal',
    short: 'Principal',
    direccion: 'Managua, Pista Central',
    telefono: '+505 8888-8888',
    encargado: 'Administración Central',
    prefijo_factura: 'FAC-',
    color: 'blue',
    estado: 'Activa'
  },
  {
    id: 'SUC-02',
    nombre: 'Sucursal Norte',
    short: 'Norte',
    direccion: 'Carretera Norte, Km 7',
    telefono: '+505 7777-7777',
    encargado: 'Gerencia Sede Norte',
    prefijo_factura: 'FN-',
    color: 'emerald',
    estado: 'Activa'
  }
];

export default function BranchManager({ user }) {
  const { confirm } = useConfirm();
  const [sucursales, setSucursales] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingBranch, setEditingBranch] = useState(null);

  const [formData, setFormData] = useState({
    id: '',
    codigo_visible: '',
    nombre: '',
    short: '',
    direccion: '',
    telefono: '',
    encargado: '',
    prefijo_factura: '',
    color: 'blue',
    estado: 'Activa'
  });

  useEffect(() => {
    const sucRef = ref(rtdb, 'configuracion/sucursales');
    const unsub = onValue(sucRef, async (snap) => {
      if (snap.exists()) {
        const val = snap.val();
        const list = Object.keys(val).map(key => ({
          id: key,
          codigo_visible: val[key].codigo_visible || key,
          ...val[key]
        }));
        setSucursales(list);
      } else {
        // Inicializar con las sucursales por defecto para no arrancar vacíos
        const initMap = {};
        DEFAULT_SUCURSALES.forEach(s => {
          initMap[s.id] = { ...s, codigo_visible: s.codigo_visible || s.id };
        });
        await set(sucRef, initMap);
        setSucursales(DEFAULT_SUCURSALES);
      }
      setLoading(false);
    });

    return () => unsub();
  }, []);

  const handleOpenModal = (branch = null) => {
    if (branch) {
      setEditingBranch(branch);
      setFormData({
        id: branch.id,
        codigo_visible: branch.codigo_visible || branch.id,
        nombre: branch.nombre || branch.name || '',
        short: branch.short || '',
        direccion: branch.direccion || '',
        telefono: branch.telefono || '',
        encargado: branch.encargado || '',
        prefijo_factura: branch.prefijo_factura || '',
        color: branch.color || 'blue',
        estado: branch.estado || 'Activa'
      });
    } else {
      // Proponer siguiente ID disponible usando el máximo sufijo numérico existente + 1
      const maxNum = sucursales.reduce((max, s) => {
        const m = String(s.id || '').match(/(\d+)$/);
        return m ? Math.max(max, parseInt(m[1], 10)) : max;
      }, 0);
      const nextNum = maxNum + 1;
      const suggestedId = `SUC-${nextNum.toString().padStart(2, '0')}`;
      const suggestedCodigoVisible = `SUC-${nextNum}`;

      setEditingBranch(null);
      setFormData({
        id: suggestedId,
        codigo_visible: suggestedCodigoVisible,
        nombre: '',
        short: '',
        direccion: '',
        telefono: '',
        encargado: '',
        prefijo_factura: `F${nextNum}-`,
        color: 'purple',
        estado: 'Activa'
      });
    }
    setIsModalOpen(true);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (saving) return;
    const cleanId = (editingBranch ? editingBranch.id : formData.id).trim().toUpperCase().replace(/\s+/g, '-');
    const cleanCodigoVisible = (formData.codigo_visible || cleanId).trim().toUpperCase();

    if (!cleanCodigoVisible) return toast.error('El código visible de la sucursal es requerido');
    if (!formData.nombre.trim()) return toast.error('El nombre de la sucursal es requerido');

    // Validación de NO duplicidad en el código visible
    const isDuplicateCode = sucursales.some(s => 
      (!editingBranch || s.id !== editingBranch.id) && 
      (s.codigo_visible || s.id).trim().toUpperCase() === cleanCodigoVisible
    );
    if (isDuplicateCode) {
      return toast.error(`El código visible "${cleanCodigoVisible}" ya pertenece a otra sucursal. Ingrese uno diferente.`);
    }

    setSaving(true);
    try {
      const branchRef = ref(rtdb, `configuracion/sucursales/${cleanId}`);
      if (!editingBranch) {
        const existingSnap = await get(branchRef);
        if (existingSnap.exists()) {
          toast.error(`Ya existe una sucursal con el ID interno "${cleanId}". Usa otro código.`);
          return;
        }
      }
      const payload = {
        id: cleanId,
        codigo_visible: cleanCodigoVisible,
        nombre: formData.nombre.trim(),
        name: formData.nombre.trim(),
        short: formData.short.trim() || formData.nombre.trim().split(' ')[0],
        direccion: formData.direccion.trim() || 'Dirección no especificada',
        telefono: formData.telefono.trim() || 'N/A',
        encargado: formData.encargado.trim() || 'Sin asignar',
        prefijo_factura: formData.prefijo_factura.trim() || 'FAC-',
        color: formData.color,
        estado: formData.estado,
        actualizado_en: new Date().toISOString(),
        actualizado_por: user?.nombre_completo || 'SuperAdmin'
      };

      await update(branchRef, payload);
      await logSystemAudit({
        modulo: 'Configuración',
        accion: editingBranch ? 'EDITAR_SUCURSAL' : 'CREAR_SUCURSAL',
        referencia: cleanId,
        sucursal: cleanId,
        usuario: user?.nombre_completo || user?.usuario || 'SuperAdmin',
        resumen: `${editingBranch ? 'Editada' : 'Creada'} sucursal ${payload.nombre} (${cleanCodigoVisible}), prefijo "${payload.prefijo_factura}".`
      }).catch(() => {});

      toast.success(editingBranch ? `Sucursal actualizada con éxito (${cleanCodigoVisible})` : `Nueva sucursal registrada (${cleanCodigoVisible})`);
      setIsModalOpen(false);
    } catch (err) {
      toast.error('Error al guardar sucursal: ' + err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleEstado = async (branch) => {
    const nuevoEstado = branch.estado === 'Activa' ? 'Inactiva' : 'Activa';
    if (nuevoEstado === 'Inactiva') {
      const ok = await confirm({
        title: `¿Desactivar sucursal ${branch.nombre}?`,
        message: `La sucursal ${branch.codigo_visible || branch.id} dejará de aparecer como activa para nuevas operaciones.`,
        confirmText: 'Sí, desactivar',
        cancelText: 'Cancelar',
        isDanger: true
      });
      if (!ok) return;
    }
    try {
      await update(ref(rtdb, `configuracion/sucursales/${branch.id}`), {
        estado: nuevoEstado
      });
      await logSystemAudit({
        modulo: 'Configuración',
        accion: nuevoEstado === 'Activa' ? 'ACTIVAR_SUCURSAL' : 'DESACTIVAR_SUCURSAL',
        referencia: branch.id,
        sucursal: branch.id,
        usuario: user?.nombre_completo || user?.usuario || 'SuperAdmin',
        resumen: `Sucursal ${branch.nombre} marcada como ${nuevoEstado}.`
      }).catch(() => {});
      toast.success(`Sucursal ${branch.nombre} marcada como ${nuevoEstado}`);
    } catch (err) {
      toast.error('Error al cambiar estado: ' + err.message);
    }
  };

  const COLOR_BADGES = {
    blue: 'bg-blue-100 text-blue-800 border-blue-200',
    emerald: 'bg-emerald-100 text-emerald-800 border-emerald-200',
    purple: 'bg-purple-100 text-purple-800 border-purple-200',
    amber: 'bg-amber-100 text-amber-800 border-amber-200',
    rose: 'bg-rose-100 text-rose-800 border-rose-200',
    indigo: 'bg-indigo-100 text-indigo-800 border-indigo-200'
  };

  return (
    <div className="space-y-3 animate-in fade-in duration-300">
      
      {/* ENCABEZADO COMPACTO */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h2 className="text-sm font-black text-gray-800 flex items-center gap-1.5">
          <Building2 className="text-blue-600" size={17} />
          Sucursales y Sedes ({sucursales.length})
        </h2>

        <button
          onClick={() => handleOpenModal()}
          className="bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs px-3 py-1.5 rounded-lg shadow-xs flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer shrink-0"
        >
          <Plus size={14} />
          Nueva Sucursal
        </button>
      </div>

      {/* TABLA COMPACTA DE SUCURSALES */}
      <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead className="bg-slate-800 text-white text-[10px] font-bold uppercase tracking-wider">
              <tr>
                <th className="px-2.5 py-2 whitespace-nowrap">Código</th>
                <th className="px-2.5 py-2 whitespace-nowrap">Sucursal</th>
                <th className="px-2.5 py-2 whitespace-nowrap hidden md:table-cell">Dirección / Teléfono</th>
                <th className="px-2.5 py-2 whitespace-nowrap hidden lg:table-cell">Encargado</th>
                <th className="px-2.5 py-2 text-center whitespace-nowrap">Prefijo</th>
                <th className="px-2.5 py-2 text-center whitespace-nowrap">Estado</th>
                <th className="px-2.5 py-2 text-right whitespace-nowrap">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 text-xs">
              {sucursales.map(s => {
                const isActiva = s.estado !== 'Inactiva';
                const colorCls = COLOR_BADGES[s.color] || COLOR_BADGES.blue;

                return (
                  <tr
                    key={s.id}
                    className={`hover:bg-blue-50/40 transition-colors ${!isActiva ? 'opacity-65 bg-gray-50/60' : ''}`}
                  >
                    <td className="px-2.5 py-1.5 whitespace-nowrap">
                      <span className={`text-[11px] font-black uppercase px-2 py-0.5 rounded border font-mono ${colorCls}`}>
                        {s.codigo_visible || s.id}
                      </span>
                      <span className="text-[9px] text-gray-400 font-mono block mt-0.5">{s.id}</span>
                    </td>
                    <td className="px-2.5 py-1.5">
                      <span className="font-bold text-gray-900 block leading-tight truncate max-w-[200px]" title={s.nombre || s.name}>
                        {s.nombre || s.name}
                      </span>
                      <span className="text-[10px] text-gray-400 font-medium">
                        Alias: {s.short || s.id}
                      </span>
                    </td>
                    <td className="px-2.5 py-1.5 hidden md:table-cell text-gray-600">
                      <div className="flex items-center gap-1 truncate max-w-[240px]" title={s.direccion}>
                        <MapPin size={12} className="text-gray-400 shrink-0" />
                        <span className="truncate">{s.direccion || 'Sin dirección'}</span>
                      </div>
                      <div className="flex items-center gap-1 text-[10px] text-gray-400 mt-0.5">
                        <Phone size={11} className="shrink-0" />
                        <span>{s.telefono || 'Sin teléfono'}</span>
                      </div>
                    </td>
                    <td className="px-2.5 py-1.5 hidden lg:table-cell text-gray-700 whitespace-nowrap">
                      <span className="inline-flex items-center gap-1">
                        <User size={12} className="text-gray-400 shrink-0" />
                        {s.encargado || 'Sin asignar'}
                      </span>
                    </td>
                    <td className="px-2.5 py-1.5 text-center whitespace-nowrap">
                      <span className="font-mono font-bold text-blue-700 bg-blue-50 border border-blue-100 px-1.5 py-0.5 rounded">
                        {s.prefijo_factura || 'FAC-'}
                      </span>
                    </td>
                    <td className="px-2.5 py-1.5 text-center whitespace-nowrap">
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${isActiva ? 'bg-emerald-50 text-emerald-700' : 'bg-gray-100 text-gray-600'}`}>
                        {isActiva ? '● Activa' : '○ Inactiva'}
                      </span>
                    </td>
                    <td className="px-2.5 py-1.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleToggleEstado(s)}
                          className={`text-[11px] font-bold px-2 py-1 rounded-lg transition-colors cursor-pointer ${isActiva ? 'text-amber-700 bg-amber-50 hover:bg-amber-100' : 'text-emerald-700 bg-emerald-50 hover:bg-emerald-100'}`}
                        >
                          {isActiva ? 'Desactivar' : 'Activar'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleOpenModal(s)}
                          className="p-1.5 text-blue-600 hover:bg-blue-50 rounded-lg transition-colors cursor-pointer"
                          title="Editar sucursal"
                        >
                          <Edit2 size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* ================= MODAL CREAR / EDITAR SUCURSAL ================= */}
      {isModalOpen && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-2 sm:p-4 backdrop-blur-xs animate-in fade-in overflow-hidden">
          <div className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-lg shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
            <div className="p-4 sm:p-5 border-b border-gray-100 bg-blue-50/50 flex justify-between items-center shrink-0">
              <div>
                <h3 className="text-base font-bold text-gray-800 flex items-center gap-2">
                  <Building2 className="text-blue-600" size={18} />
                  {editingBranch ? 'Modificar Sucursal' : 'Registrar Nueva Sucursal'}
                </h3>
                <p className="text-xs text-gray-500">
                  Establece los datos operativos, prefijo de facturación y responsable.
                </p>
              </div>
              <button 
                type="button" 
                onClick={() => setIsModalOpen(false)} 
                className="w-8 h-8 rounded-full flex items-center justify-center text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors font-bold text-xl"
              >
                &times;
              </button>
            </div>

            <form onSubmit={handleSave} className="flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="p-4 sm:p-5 space-y-4 overflow-y-auto flex-1">
                
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-gray-700 uppercase mb-1 flex items-center justify-between">
                      <span className="flex items-center gap-1">Código Visible / Comercial *</span>
                      <span className="text-[10px] text-blue-600 font-bold lowercase">editable</span>
                    </label>
                    <input
                      required
                      type="text"
                      placeholder="Ej: SUC-1, SUC-01, CENTRAL..."
                      value={formData.codigo_visible}
                      onChange={e => setFormData({ ...formData, codigo_visible: e.target.value })}
                      className="w-full border-2 border-blue-200 p-2.5 rounded-xl text-sm font-bold font-mono uppercase outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
                    />
                    <p className="text-[10px] text-gray-500 mt-0.5">El código que verán los usuarios en tickets, reportes y pantallas (ej. SUC-1)</p>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-gray-500 uppercase mb-1 flex items-center gap-1">
                      <Lock size={12} className="text-gray-400" /> ID Interno del Sistema
                    </label>
                    <input
                      type="text"
                      disabled
                      value={formData.id}
                      className="w-full border p-2.5 rounded-xl text-sm font-bold font-mono uppercase bg-gray-100 text-gray-500 cursor-not-allowed"
                    />
                    <p className="text-[10px] text-gray-400 mt-0.5">Llave primaria inmutable para garantizar la integridad histórica</p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-gray-600 uppercase mb-1">
                      Nombre Oficial de la Sucursal *
                    </label>
                    <input
                      required
                      type="text"
                      placeholder="Ej: Sucursal Principal - Taller El Mingo"
                      value={formData.nombre}
                      onChange={e => setFormData({ ...formData, nombre: e.target.value })}
                      className="w-full border p-2.5 rounded-xl text-sm font-bold text-gray-800 outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-gray-600 uppercase mb-1">
                      Alias Corto *
                    </label>
                    <input
                      required
                      type="text"
                      placeholder="Ej: Principal, Norte, Central..."
                      value={formData.short}
                      onChange={e => setFormData({ ...formData, short: e.target.value })}
                      className="w-full border p-2.5 rounded-xl text-sm font-bold outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    <p className="text-[10px] text-gray-400 mt-0.5">Para botones y selectores compactos</p>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-600 uppercase mb-1">
                    Dirección Física Completa
                  </label>
                  <input
                    type="text"
                    placeholder="Ej: Semáforos de Linda Vista 2c al lago, Managua"
                    value={formData.direccion}
                    onChange={e => setFormData({ ...formData, direccion: e.target.value })}
                    className="w-full border p-2.5 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-gray-600 uppercase mb-1">
                      Teléfono / Celular
                    </label>
                    <input
                      type="text"
                      placeholder="Ej: +505 8888-9999"
                      value={formData.telefono}
                      onChange={e => setFormData({ ...formData, telefono: e.target.value })}
                      className="w-full border p-2.5 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500 font-mono"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-gray-600 uppercase mb-1">
                      Responsable / Encargado
                    </label>
                    <input
                      type="text"
                      placeholder="Ej: Ing. Carlos Pérez"
                      value={formData.encargado}
                      onChange={e => setFormData({ ...formData, encargado: e.target.value })}
                      className="w-full border p-2.5 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-gray-600 uppercase mb-1">
                      Prefijo Factura
                    </label>
                    <input
                      type="text"
                      placeholder="Ej: LV-, FAC-"
                      value={formData.prefijo_factura}
                      onChange={e => setFormData({ ...formData, prefijo_factura: e.target.value })}
                      className="w-full border p-2.5 rounded-xl text-sm font-mono font-bold outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-gray-600 uppercase mb-1">
                      Color Distintivo
                    </label>
                    <select
                      value={formData.color}
                      onChange={e => setFormData({ ...formData, color: e.target.value })}
                      className="w-full border p-2.5 rounded-xl bg-gray-50 text-xs font-bold outline-none"
                    >
                      <option value="blue">Azul (Principal)</option>
                      <option value="emerald">Esmeralda</option>
                      <option value="purple">Púrpura</option>
                      <option value="amber">Ámbar</option>
                      <option value="rose">Rosa</option>
                      <option value="indigo">Índigo</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-gray-600 uppercase mb-1">
                      Estado
                    </label>
                    <select
                      value={formData.estado}
                      onChange={e => setFormData({ ...formData, estado: e.target.value })}
                      className="w-full border p-2.5 rounded-xl bg-gray-50 text-xs font-bold outline-none"
                    >
                      <option value="Activa">Activa</option>
                      <option value="Inactiva">Inactiva</option>
                    </select>
                  </div>
                </div>

              </div>

              <div className="p-3 sm:p-4 bg-gray-50 border-t border-gray-100 flex justify-end gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2.5 rounded-xl text-gray-600 font-bold hover:bg-gray-100 text-xs sm:text-sm"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white px-5 sm:px-6 py-2.5 rounded-xl font-bold text-xs sm:text-sm shadow-md transition-all active:scale-95"
                >
                  {saving ? 'Guardando...' : (editingBranch ? 'Guardar Cambios' : 'Registrar Sucursal')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
}
