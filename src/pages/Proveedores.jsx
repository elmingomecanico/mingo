import React, { useState, useEffect } from 'react';
import { ref, onValue, set, update, push, remove } from 'firebase/database';
import { rtdb } from '../firebase';
import { Truck, Plus, Edit2, Trash2, Search, Phone, FileText, Eye, X, Download } from 'lucide-react';
import { exportToCSV, computeAgingSummary, AGING_BUCKETS_META } from '../utils/exportUtils';
import { formatDateNI } from '../utils/dateUtils';
import toast from 'react-hot-toast';
import { validateProveedorDeletion, logSystemAudit } from '../utils/integrityService';
import { useAuth } from '../context/AuthContext';
import { can } from '../utils/routePermissions';
import { useConfirm } from '../context/ConfirmContext';
import ModuleStatusBar from '../components/ui/ModuleStatusBar';

export default function Proveedores() {
  const { confirm } = useConfirm();
  const { user } = useAuth();
  const canEditProv = can(user, 'proveedores.crear_editar');
  const canDelProv = can(user, 'proveedores.eliminar');
  const [proveedores, setProveedores] = useState([]);
  const [comprasList, setComprasList] = useState([]);
  const [cxpList, setCxpList] = useState([]);
  const [estadoCuentaProv, setEstadoCuentaProv] = useState(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [formData, setFormData] = useState({
    nombre: '', ruc: '', telefono: '', direccion: '', contacto: '', email: ''
  });

  useEffect(() => {
    const listRef = ref(rtdb, 'proveedores');
    const unsub = onValue(listRef, (snapshot) => {
      if (snapshot.exists()) {
        const val = snapshot.val();
        const parsed = Object.keys(val).map(key => ({ id: key, ...val[key] }));
        setProveedores(parsed);
      } else {
        setProveedores([]);
      }
      setLoading(false);
    });
    const unsubCompras = onValue(ref(rtdb, 'compras'), (snap) => {
      if (snap.exists()) {
        setComprasList(Object.entries(snap.val()).map(([id, v]) => ({ id, ...v })));
      } else {
        setComprasList([]);
      }
    });
    const unsubCxp = onValue(ref(rtdb, 'cxp'), (snap) => {
      if (snap.exists()) {
        setCxpList(Object.entries(snap.val()).map(([id, v]) => ({ id, ...v })));
      } else {
        setCxpList([]);
      }
    });
    return () => {
      unsub();
      unsubCompras();
      unsubCxp();
    };
  }, []);

  const handleOpenModal = (item = null) => {
    if (item) {
      setEditingId(item.id);
      setFormData({ 
        nombre: item.nombre || '', 
        ruc: item.ruc || '', 
        telefono: item.telefono || '',
        direccion: item.direccion || '',
        contacto: item.contacto || '',
        email: item.email || ''
      });
    } else {
      setEditingId(null);
      setFormData({ nombre: '', ruc: '', telefono: '', direccion: '', contacto: '', email: '' });
    }
    setIsModalOpen(true);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (isSubmitting) return;
    if (!formData.nombre.trim()) return toast.error("El nombre es requerido");

    const normNombre = formData.nombre.trim().toLowerCase();
    const normRuc = formData.ruc.trim().toLowerCase();
    const dupProv = proveedores.find((p) => {
      if (!p || p.id === editingId) return false;
      const sameName = (p.nombre || '').trim().toLowerCase() === normNombre;
      const sameRuc = normRuc && (p.ruc || '').trim().toLowerCase() === normRuc;
      return sameName || sameRuc;
    });
    if (dupProv) {
      return toast.error(`Ya existe un proveedor registrado con ese nombre o RUC ("${dupProv.nombre}").`);
    }

    setIsSubmitting(true);
    try {
      const itemRef = editingId ? ref(rtdb, `proveedores/${editingId}`) : push(ref(rtdb, 'proveedores'));
      const targetId = editingId || itemRef.key;
      
      const payload = {
        nombre: formData.nombre.trim(),
        ruc: formData.ruc.trim(),
        telefono: formData.telefono.trim(),
        direccion: formData.direccion.trim(),
        contacto: formData.contacto.trim(),
        email: formData.email.trim(),
        fecha_registro: editingId ? undefined : new Date().toISOString()
      };

      if (editingId) delete payload.fecha_registro;

      if (!editingId) {
        await set(itemRef, payload);
      } else {
        await update(itemRef, payload);
      }

      logSystemAudit({
        modulo: 'Proveedores',
        accion: editingId ? 'EDITAR_PROVEEDOR' : 'CREAR_PROVEEDOR',
        entidadId: targetId,
        referencia: payload.nombre,
        sucursal: user?.id_sucursal || 'GLOBAL',
        usuario: user?.nombre_completo || user?.usuario || 'Sistema',
        resumen: `Proveedor ${editingId ? 'actualizado' : 'creado'}: ${payload.nombre}${payload.ruc ? ` (RUC: ${payload.ruc})` : ''}.`
      }).catch(() => {});

      toast.success(editingId ? 'Proveedor actualizado' : 'Proveedor registrado');
      setIsModalOpen(false);
    } catch (error) {
      toast.error('Error al guardar: ' + error.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async (id, nombre) => {
    try {
      const check = await validateProveedorDeletion(id);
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
        title: '¿Eliminar proveedor?',
        message: `¿Estás seguro de eliminar al proveedor "${nombre}"?`,
        confirmText: 'Sí, Eliminar Proveedor',
        cancelText: 'Cancelar',
        isDanger: true
      });
      if (!ok) return;
      await remove(ref(rtdb, `proveedores/${id}`));
      logSystemAudit({
        modulo: 'Proveedores',
        accion: 'ELIMINAR_PROVEEDOR',
        entidadId: id,
        referencia: nombre,
        sucursal: user?.id_sucursal || 'GLOBAL',
        usuario: user?.nombre_completo || user?.usuario || 'Sistema',
        resumen: `Proveedor eliminado: ${nombre}.`
      }).catch(() => {});
      toast.success("Proveedor eliminado");
    } catch (error) {
      toast.error("Error al eliminar: " + error.message);
    }
  };

  const filtered = proveedores.filter(c => 
    c.nombre.toLowerCase().includes(search.toLowerCase()) || 
    (c.ruc && c.ruc.toLowerCase().includes(search.toLowerCase()))
  );

  return (
    <div className="h-full min-h-0 flex flex-col gap-2 overflow-hidden animate-in fade-in duration-300">
      <div className="flex-1 min-h-0 flex flex-col bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
        <div className="shrink-0 p-2.5 sm:p-3 border-b border-gray-100 bg-gray-50/60 flex flex-wrap items-center justify-between gap-2">
          <div className="relative flex-1 min-w-[200px] max-w-md">
            <input 
              type="text" 
              placeholder="Buscar por nombre o RUC..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-3 py-1.5 border border-gray-200 rounded-lg outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 text-xs sm:text-sm bg-white"
            />
            <Search size={16} className="absolute left-2.5 top-2 text-gray-400" />
          </div>
          {canEditProv && (
            <button 
              type="button"
              onClick={() => handleOpenModal()}
              className="bg-indigo-600 hover:bg-indigo-700 text-white px-3.5 py-1.5 rounded-lg font-bold flex items-center gap-1.5 shadow-sm transition-all active:scale-95 text-xs shrink-0 cursor-pointer"
            >
              <Plus size={16} />
              Nuevo Proveedor
            </button>
          )}
        </div>

        <div className="flex-1 min-h-0 erp-grid-scroll">
          <table className="w-full text-left text-xs sm:text-sm border-collapse">
            <thead className="bg-gray-50 text-gray-600 font-bold text-[11px] uppercase tracking-wider border-b border-gray-200">
              <tr>
                <th className="px-3 py-2.5">Proveedor</th>
                <th className="px-3 py-2.5">Contacto Directo</th>
                <th className="px-3 py-2.5">Información de Contacto</th>
                <th className="px-3 py-2.5 text-center whitespace-nowrap">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading ? (
                <tr><td colSpan="4" className="p-8 text-center text-gray-400">Cargando proveedores...</td></tr>
              ) : filtered.length === 0 ? (
                <tr><td colSpan="4" className="p-8 text-center text-gray-400">No se encontraron proveedores.</td></tr>
              ) : (
                filtered.map(prov => (
                  <tr key={prov.id} className="hover:bg-gray-50 transition-colors">
                    <td className="px-3 py-2.5 whitespace-normal max-w-[260px]">
                      <div className="font-bold text-gray-800 leading-snug">{prov.nombre}</div>
                      <div className="text-[11px] text-gray-500 flex items-center gap-1 mt-0.5">
                        <FileText size={11} /> {prov.ruc || 'Sin RUC'}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-gray-700 whitespace-normal max-w-[200px]">
                      {prov.contacto || 'No especificado'}
                    </td>
                    <td className="px-3 py-2.5 whitespace-normal max-w-[260px]">
                      <div className="flex items-center gap-1 text-gray-700 text-xs">
                        <Phone size={12} className="text-gray-400 shrink-0" /> 
                        {prov.telefono || 'Sin teléfono'}
                      </div>
                      {prov.email && (
                        <div className="text-[11px] text-indigo-600 mt-0.5 break-words">
                          {prov.email}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-center whitespace-nowrap">
                      <div className="inline-flex justify-center gap-1">
                        <button
                          type="button"
                          onClick={() => setEstadoCuentaProv(prov)}
                          className="text-indigo-600 hover:bg-indigo-50 px-2 py-1 rounded-lg text-xs font-bold inline-flex items-center gap-1 transition-colors cursor-pointer"
                          title="Ver Estado de Cuenta del proveedor"
                        >
                          <Eye size={14} /> Estado
                        </button>
                        {canEditProv && (
                          <button onClick={() => handleOpenModal(prov)} className="text-blue-500 hover:bg-blue-50 p-1.5 rounded-lg transition-colors cursor-pointer">
                            <Edit2 size={16} />
                          </button>
                        )}
                        {canDelProv && (
                          <button onClick={() => handleDelete(prov.id, prov.nombre)} className="text-red-500 hover:bg-red-50 p-1.5 rounded-lg transition-colors cursor-pointer">
                            <Trash2 size={16} />
                          </button>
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
              icon: Truck,
              iconClass: 'text-sky-400 shrink-0',
              label: 'Proveedores',
              value: proveedores.length,
              valueClass: 'font-black text-white',
              sub: filtered.length !== proveedores.length ? `mostrando ${filtered.length}` : null
            },
            {
              icon: FileText,
              iconClass: 'text-sky-400 shrink-0',
              label: 'Con RUC',
              value: proveedores.filter(p => p.ruc?.trim()).length,
              valueClass: 'font-black text-sky-300'
            },
            {
              icon: Phone,
              iconClass: 'text-emerald-400 shrink-0',
              label: 'Con Correo',
              value: proveedores.filter(p => p.email?.trim()).length,
              valueClass: 'font-black text-emerald-300'
            }
          ]}
        />
      </div>

      {/* Modal Estado de Cuenta del Proveedor */}
      {estadoCuentaProv && (() => {
        const pId = estadoCuentaProv.id;
        const pCompras = comprasList
          .filter(c => c && c.id_proveedor === pId && c.estado !== 'Anulada')
          .sort((a, b) => new Date(b.fecha || 0) - new Date(a.fecha || 0));
        const pCxp = cxpList
          .filter(c => c && c.id_proveedor === pId)
          .sort((a, b) => new Date(b.fecha_emision || 0) - new Date(a.fecha_emision || 0));
        const totalComprado = pCompras.reduce((s, c) => s + Number(c.total || c.total_factura || 0), 0);
        const totalSaldoCxp = pCxp
          .filter(c => c.estado !== 'Pagado' && Number(c.saldo_pendiente || 0) > 0)
          .reduce((s, c) => s + Number(c.saldo_pendiente || 0), 0);
        const totalAbonado = pCxp.reduce((s, c) => s + Math.max(0, Number(c.monto_total || 0) - Number(c.saldo_pendiente || 0)), 0);
        const aging = computeAgingSummary(
          pCxp.filter(c => c.estado !== 'Pagado' && Number(c.saldo_pendiente || 0) > 0),
          (c) => c.fecha_vencimiento || c.fecha_emision,
          (c) => c.saldo_pendiente
        );

        return (
          <div className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-2 sm:p-4 backdrop-blur-sm animate-in fade-in" onClick={() => setEstadoCuentaProv(null)}>
            <div className="bg-white rounded-2xl w-full max-w-[95vw] sm:max-w-3xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]" onClick={e => e.stopPropagation()}>
              <div className="bg-slate-900 text-white px-4 py-3 flex items-center justify-between gap-2 shrink-0">
                <div>
                  <h3 className="font-black text-sm sm:text-base">Estado de Cuenta — {estadoCuentaProv.nombre}</h3>
                  <p className="text-[11px] text-slate-300">RUC: {estadoCuentaProv.ruc || 'Sin RUC'} · Tel: {estadoCuentaProv.telefono || 'N/A'}</p>
                </div>
                <button type="button" onClick={() => setEstadoCuentaProv(null)} className="p-1 text-slate-400 hover:text-white cursor-pointer">
                  <X size={18} />
                </button>
              </div>

              <div className="p-3 sm:p-4 overflow-y-auto space-y-3 flex-1">
                <div className="grid grid-cols-3 gap-2 text-xs">
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5">
                    <span className="text-[10px] font-bold uppercase text-slate-500 block">Total Comprado</span>
                    <span className="font-mono font-black text-sm text-slate-900">C$ {totalComprado.toFixed(2)}</span>
                  </div>
                  <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-2.5">
                    <span className="text-[10px] font-bold uppercase text-emerald-700 block">Abonado (CxP)</span>
                    <span className="font-mono font-black text-sm text-emerald-800">C$ {totalAbonado.toFixed(2)}</span>
                  </div>
                  <div className="bg-rose-50 border border-rose-200 rounded-xl p-2.5">
                    <span className="text-[10px] font-bold uppercase text-rose-700 block">Saldo Pendiente</span>
                    <span className="font-mono font-black text-sm text-rose-800">C$ {totalSaldoCxp.toFixed(2)}</span>
                  </div>
                </div>

                {aging.totalCount > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                    <span className="font-black uppercase text-slate-500">Antigüedad:</span>
                    {AGING_BUCKETS_META.map(b => (
                      <span key={b.key} className={`px-2 py-0.5 rounded border font-mono font-bold ${b.cls}`}>
                        {b.label}: C$ {aging[b.key].amount.toFixed(2)} ({aging[b.key].count})
                      </span>
                    ))}
                  </div>
                )}

                <div className="border border-gray-200 rounded-xl overflow-hidden">
                  <div className="px-3 py-2 bg-gray-50 border-b border-gray-200 flex items-center justify-between">
                    <span className="text-xs font-bold text-gray-700">Facturas y Cuentas por Pagar ({pCxp.length})</span>
                    <button
                      type="button"
                      onClick={() => {
                        exportToCSV(
                          `estado_cuenta_${estadoCuentaProv.nombre}`,
                          ['Factura', 'Emision', 'Vencimiento', 'Monto Total', 'Saldo Pendiente', 'Estado'],
                          pCxp.map(c => [
                            c.numero_factura || c.id,
                            c.fecha_emision ? formatDateNI(c.fecha_emision) : '',
                            c.fecha_vencimiento ? formatDateNI(c.fecha_vencimiento) : '',
                            Number(c.monto_total || 0).toFixed(2),
                            Number(c.saldo_pendiente || 0).toFixed(2),
                            c.estado || 'Pendiente'
                          ])
                        );
                      }}
                      className="inline-flex items-center gap-1 px-2 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 rounded-lg text-[11px] font-bold cursor-pointer"
                    >
                      <Download size={12} /> CSV
                    </button>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-800 text-white text-[10px] uppercase">
                        <tr>
                          <th className="px-2.5 py-2">Factura</th>
                          <th className="px-2.5 py-2">Emisión / Venc.</th>
                          <th className="px-2.5 py-2 text-right">Total</th>
                          <th className="px-2.5 py-2 text-right">Saldo</th>
                          <th className="px-2.5 py-2 text-center">Estado</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {pCxp.length === 0 ? (
                          <tr><td colSpan="5" className="p-4 text-center text-gray-400">Sin cuentas por pagar registradas para este proveedor.</td></tr>
                        ) : pCxp.map(c => (
                          <tr key={c.id} className="hover:bg-slate-50">
                            <td className="px-2.5 py-2 font-mono font-bold text-gray-800">{c.numero_factura || c.id}</td>
                            <td className="px-2.5 py-2 text-gray-600 whitespace-nowrap">
                              {c.fecha_emision ? formatDateNI(c.fecha_emision) : '-'}
                              {c.fecha_vencimiento ? ` → ${formatDateNI(c.fecha_vencimiento)}` : ''}
                            </td>
                            <td className="px-2.5 py-2 text-right font-mono">C$ {Number(c.monto_total || 0).toFixed(2)}</td>
                            <td className="px-2.5 py-2 text-right font-mono font-black text-rose-700">C$ {Number(c.saldo_pendiente || 0).toFixed(2)}</td>
                            <td className="px-2.5 py-2 text-center">
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${c.estado === 'Pagado' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                                {c.estado || 'Pendiente'}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>

              <div className="px-4 py-2.5 bg-gray-50 border-t border-gray-200 flex justify-end shrink-0">
                <button type="button" onClick={() => setEstadoCuentaProv(null)} className="px-4 py-1.5 bg-slate-800 hover:bg-slate-900 text-white rounded-lg text-xs font-bold cursor-pointer">
                  Cerrar
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {isModalOpen && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-2 sm:p-4 backdrop-blur-sm animate-in fade-in overflow-hidden">
          <div className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-lg shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
            <div className="p-4 sm:p-5 border-b border-gray-100 flex justify-between items-center bg-gray-50/80 shrink-0">
              <h2 className="text-base sm:text-lg font-black text-gray-800">
                {editingId ? 'Editar Proveedor' : 'Nuevo Proveedor'}
              </h2>
              <button 
                type="button" 
                onClick={() => setIsModalOpen(false)} 
                className="w-8 h-8 rounded-full flex items-center justify-center text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors font-bold text-xl"
              >
                &times;
              </button>
            </div>
            
            <form onSubmit={handleSave} className="flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="p-4 sm:p-6 space-y-4 overflow-y-auto flex-1">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-bold text-gray-700 mb-1 uppercase">Nombre Comercial / Razón Social *</label>
                    <input required type="text" value={formData.nombre} onChange={e => setFormData({...formData, nombre: e.target.value})} className="w-full border p-2.5 rounded-xl outline-none focus:border-indigo-500 text-sm" placeholder="Ej: Repuestos S.A." />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-gray-700 mb-1 uppercase">RUC</label>
                    <input type="text" value={formData.ruc} onChange={e => setFormData({...formData, ruc: e.target.value})} className="w-full border p-2.5 rounded-xl outline-none focus:border-indigo-500 text-sm font-mono" placeholder="Ej: J0310000000000" />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-gray-700 mb-1 uppercase">Nombre del Contacto</label>
                    <input type="text" value={formData.contacto} onChange={e => setFormData({...formData, contacto: e.target.value})} className="w-full border p-2.5 rounded-xl outline-none focus:border-indigo-500 text-sm" placeholder="Ej: Carlos Mejía" />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-gray-700 mb-1 uppercase">Teléfono</label>
                    <input type="tel" value={formData.telefono} onChange={e => setFormData({...formData, telefono: e.target.value})} className="w-full border p-2.5 rounded-xl outline-none focus:border-indigo-500 text-sm" placeholder="Ej: 8888-8888" />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-gray-700 mb-1 uppercase">Email</label>
                    <input type="email" value={formData.email} onChange={e => setFormData({...formData, email: e.target.value})} className="w-full border p-2.5 rounded-xl outline-none focus:border-indigo-500 text-sm" placeholder="contacto@empresa.com" />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-bold text-gray-700 mb-1 uppercase">Dirección</label>
                    <textarea value={formData.direccion} onChange={e => setFormData({...formData, direccion: e.target.value})} rows="2" className="w-full border p-2.5 rounded-xl outline-none focus:border-indigo-500 resize-none text-sm" placeholder="Dirección completa..."></textarea>
                  </div>
                </div>
              </div>

              <div className="p-3 sm:p-4 bg-gray-50 border-t border-gray-100 flex justify-end gap-3 shrink-0">
                <button type="button" onClick={() => setIsModalOpen(false)} className="px-4 py-2.5 rounded-xl text-gray-600 font-bold hover:bg-gray-100 text-xs sm:text-sm transition-colors">Cancelar</button>
                <button type="submit" disabled={isSubmitting} className="bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white px-5 sm:px-6 py-2.5 rounded-xl font-bold shadow-md shadow-indigo-200 transition-all active:scale-95 text-xs sm:text-sm cursor-pointer">{isSubmitting ? 'Guardando...' : 'Guardar Proveedor'}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
