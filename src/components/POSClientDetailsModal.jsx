import React, { useState, useEffect } from 'react';
import { ref, onValue, update } from 'firebase/database';
import {
  X, User, Phone, CreditCard, MapPin, ShieldCheck, Wallet, UserCheck,
  Save, Percent, Gift
} from 'lucide-react';
import toast from 'react-hot-toast';
import { rtdb } from '../firebase';
import { normPersonText } from '../utils/clientEmployeeMatch';
import { sanitizeDecimalInput } from '../utils/numberUtils';

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

export default function POSClientDetailsModal({
  isOpen,
  onClose,
  clienteObj = null,
  empleadoObj = null,
  isAdminOrSuper = false,
  autoOpen = false,
  onToggleAutoOpen = null,
  onClientUpdated = null
}) {
  const [cxcPending, setCxcPending] = useState(0);
  const [cxcPendingCount, setCxcPendingCount] = useState(0);
  const [empPending, setEmpPending] = useState(0);
  const [empPendingCount, setEmpPendingCount] = useState(0);
  const [saving, setSaving] = useState(false);

  const [form, setForm] = useState({
    nombre: '',
    cedula: '',
    telefono1: '',
    telefono2: '',
    direccion: '',
    tipo_cliente: 'Regular',
    credito_habilitado: false,
    limite_credito: 0,
    descuento_fijo: 0,
    regalia_observacion: ''
  });

  const isRealCliente = Boolean(clienteObj?.id && !String(clienteObj.id).startsWith('EMP_'));
  const isLinkedOrVirtualEmp = Boolean(empleadoObj?.id);

  useEffect(() => {
    if (!isOpen) return;
    setForm({
      nombre: clienteObj?.nombre || empleadoObj?.nombre_completo || '',
      cedula: clienteObj?.cedula || empleadoObj?.cedula || '',
      telefono1: clienteObj?.telefono1 || empleadoObj?.telefono || '',
      telefono2: clienteObj?.telefono2 || '',
      direccion: clienteObj?.direccion || empleadoObj?.direccion || '',
      tipo_cliente: clienteObj?.tipo_cliente || (isLinkedOrVirtualEmp ? 'Empleado' : 'Regular'),
      credito_habilitado: Boolean(clienteObj?.credito_habilitado),
      limite_credito: Number(clienteObj?.limite_credito || 0),
      descuento_fijo: Number(clienteObj?.descuento_fijo || 0),
      regalia_observacion: clienteObj?.regalia_observacion || ''
    });
  }, [isOpen, clienteObj, empleadoObj, isLinkedOrVirtualEmp]);

  useEffect(() => {
    if (!isOpen) return;
    const normName = normPersonText(clienteObj?.nombre || empleadoObj?.nombre_completo || '');

    const unsubCxc = onValue(ref(rtdb, 'cxc'), (snap) => {
      if (!snap.exists()) {
        setCxcPending(0);
        setCxcPendingCount(0);
        return;
      }
      let sum = 0;
      let count = 0;
      Object.values(snap.val()).forEach((c) => {
        if (!c || c.estado === 'Pagado' || Number(c.saldo_pendiente || 0) <= 0) return;
        const matchById = isRealCliente && c.id_cliente === clienteObj.id;
        const matchByName = !c.id_cliente && normName && normPersonText(c.nombre_cliente) === normName;
        if (matchById || matchByName) {
          sum += Number(c.saldo_pendiente || 0);
          count += 1;
        }
      });
      setCxcPending(round2(sum));
      setCxcPendingCount(count);
    });

    let unsubEmp = () => {};
    if (empleadoObj?.id) {
      unsubEmp = onValue(ref(rtdb, 'deudas_empleados'), (snap) => {
        if (!snap.exists()) {
          setEmpPending(0);
          setEmpPendingCount(0);
          return;
        }
        let sum = 0;
        let count = 0;
        Object.values(snap.val()).forEach((d) => {
          if (!d || d.id_empleado !== empleadoObj.id) return;
          if ((d.estado || 'Activo') === 'Pagado' || Number(d.saldo_pendiente || 0) <= 0) return;
          sum += Number(d.saldo_pendiente || 0);
          count += 1;
        });
        setEmpPending(round2(sum));
        setEmpPendingCount(count);
      });
    } else {
      setEmpPending(0);
      setEmpPendingCount(0);
    }

    return () => {
      unsubCxc();
      unsubEmp();
    };
  }, [isOpen, clienteObj?.id, clienteObj?.nombre, empleadoObj?.id, empleadoObj?.nombre_completo, isRealCliente]);

  if (!isOpen || (!clienteObj && !empleadoObj)) return null;

  const displayName = clienteObj?.nombre || empleadoObj?.nombre_completo || 'Cliente';
  const totalPendiente = round2(cxcPending + empPending);
  const limite = Number(clienteObj?.limite_credito || 0);
  const creditoDisponible = clienteObj?.credito_habilitado && limite > 0
    ? Math.max(0, round2(limite - cxcPending))
    : null;

  const handleSave = async (e) => {
    e.preventDefault();
    if (!isRealCliente || saving) return;
    const cleanName = form.nombre.trim();
    if (!cleanName) return toast.error('El nombre del cliente no puede estar vacío.');

    setSaving(true);
    try {
      const payload = {
        telefono1: form.telefono1.trim(),
        telefono2: form.telefono2.trim(),
        cedula: form.cedula.trim(),
        direccion: form.direccion.trim()
      };
      if (isAdminOrSuper) {
        payload.nombre = cleanName;
        payload.tipo_cliente = form.tipo_cliente;
        payload.credito_habilitado = Boolean(form.credito_habilitado);
        payload.limite_credito = Number(form.limite_credito) || 0;
        payload.descuento_fijo = Math.min(100, Math.max(0, Number(form.descuento_fijo) || 0));
        payload.regalia_observacion = form.regalia_observacion.trim();
      }
      await update(ref(rtdb, `clientes/${clienteObj.id}`), payload);
      toast.success('Datos del cliente actualizados');
      if (onClientUpdated) {
        onClientUpdated({ ...clienteObj, ...payload }, displayName);
      }
      onClose();
    } catch (err) {
      toast.error('Error al actualizar cliente: ' + err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-3 backdrop-blur-sm animate-in fade-in"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cabecera */}
        <div className="p-4 bg-slate-900 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
              isLinkedOrVirtualEmp ? 'bg-purple-500/30 text-purple-200' : 'bg-blue-500/30 text-blue-200'
            }`}>
              {isLinkedOrVirtualEmp ? <UserCheck size={19} /> : <User size={19} />}
            </div>
            <div className="min-w-0">
              <h3 className="font-black text-base leading-tight truncate">{displayName}</h3>
              <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                {isLinkedOrVirtualEmp && (
                  <span className="text-[10px] font-black bg-purple-500/30 text-purple-200 border border-purple-400/40 px-1.5 py-0.5 rounded-full">
                    Empleado RRHH · {empleadoObj.funcion || 'Personal'}
                  </span>
                )}
                {clienteObj?.tipo_cliente && (
                  <span className="text-[10px] font-bold bg-white/15 text-slate-200 px-1.5 py-0.5 rounded-full">
                    {clienteObj.tipo_cliente}
                  </span>
                )}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl hover:bg-white/10 text-white/80 hover:text-white cursor-pointer shrink-0"
          >
            <X size={19} />
          </button>
        </div>

        {/* Resumen Financiero Rápido */}
        <div className="px-4 pt-3 pb-2 bg-slate-50 border-b border-gray-200 grid grid-cols-2 sm:grid-cols-3 gap-2 shrink-0">
          <div className={`rounded-xl border p-2.5 ${totalPendiente > 0 ? 'bg-rose-50 border-rose-200' : 'bg-emerald-50 border-emerald-200'}`}>
            <span className={`text-[10px] font-bold uppercase block ${totalPendiente > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
              Saldo Pendiente
            </span>
            <span className={`text-sm font-black font-mono ${totalPendiente > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
              C$ {totalPendiente.toLocaleString('es-NI', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </span>
            {(cxcPendingCount + empPendingCount) > 0 && (
              <span className="block text-[10px] text-rose-600 font-semibold">
                {cxcPendingCount > 0 ? `${cxcPendingCount} CxC` : ''}
                {cxcPendingCount > 0 && empPendingCount > 0 ? ' + ' : ''}
                {empPendingCount > 0 ? `${empPendingCount} RRHH` : ''}
              </span>
            )}
          </div>

          <div className="rounded-xl border border-blue-200 bg-blue-50 p-2.5">
            <span className="text-[10px] font-bold uppercase text-blue-700 block">Límite Crédito</span>
            <span className="text-sm font-black font-mono text-blue-900">
              {clienteObj?.credito_habilitado && limite > 0
                ? `C$ ${limite.toLocaleString('es-NI', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                : (isLinkedOrVirtualEmp ? 'Empleado' : 'Sin crédito')}
            </span>
          </div>

          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-2.5 col-span-2 sm:col-span-1">
            <span className="text-[10px] font-bold uppercase text-emerald-700 block">Disponible</span>
            <span className="text-sm font-black font-mono text-emerald-800">
              {creditoDisponible !== null
                ? `C$ ${creditoDisponible.toLocaleString('es-NI', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                : (clienteObj?.descuento_fijo > 0 ? `${clienteObj.descuento_fijo}% VIP` : '—')}
            </span>
          </div>
        </div>

        {/* Contenido / Formulario */}
        <form onSubmit={handleSave} className="flex flex-col flex-1 min-h-0 overflow-hidden">
          <div className="p-4 space-y-3 overflow-y-auto flex-1">
            {!isRealCliente ? (
              <div className="space-y-2.5 text-sm">
                <div className="p-3 rounded-xl bg-purple-50 border border-purple-200 text-xs text-purple-900">
                  Este colaborador está sincronizado automáticamente desde <strong>RRHH → Personal</strong>. Para modificar su ficha laboral o teléfono, edítalo en el módulo de Personal.
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  <div className="p-2.5 rounded-xl bg-gray-50 border border-gray-200 flex items-center gap-2">
                    <Phone size={14} className="text-purple-500 shrink-0" />
                    <span><strong>Tel.:</strong> {empleadoObj?.telefono || 'Sin registrar'}</span>
                  </div>
                  <div className="p-2.5 rounded-xl bg-gray-50 border border-gray-200 flex items-center gap-2">
                    <CreditCard size={14} className="text-purple-500 shrink-0" />
                    <span><strong>Cédula:</strong> {empleadoObj?.cedula || 'Sin registrar'}</span>
                  </div>
                </div>
                {empleadoObj?.direccion && (
                  <div className="p-2.5 rounded-xl bg-gray-50 border border-gray-200 flex items-center gap-2 text-xs">
                    <MapPin size={14} className="text-purple-500 shrink-0" />
                    <span>{empleadoObj.direccion}</span>
                  </div>
                )}
              </div>
            ) : (
              <>
                {isAdminOrSuper && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div className="sm:col-span-2">
                      <label className="block text-[10px] font-bold text-gray-500 uppercase mb-1">Nombre Completo *</label>
                      <input
                        required
                        type="text"
                        value={form.nombre}
                        onChange={(e) => setForm((p) => ({ ...p, nombre: e.target.value }))}
                        className="w-full border border-gray-200 p-2 rounded-xl text-sm font-bold outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-gray-500 uppercase mb-1">Tipo</label>
                      <select
                        value={form.tipo_cliente}
                        onChange={(e) => setForm((p) => ({ ...p, tipo_cliente: e.target.value }))}
                        className="w-full border border-gray-200 p-2 rounded-xl text-xs font-bold bg-white outline-none focus:ring-2 focus:ring-blue-500"
                      >
                        <option value="Regular">Regular</option>
                        <option value="Taller Aliado">Taller Aliado</option>
                        <option value="Mayorista">Mayorista</option>
                        <option value="VIP">VIP</option>
                      </select>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[10px] font-bold text-gray-500 uppercase mb-1">Teléfono Principal</label>
                    <input
                      type="tel"
                      value={form.telefono1}
                      onChange={(e) => setForm((p) => ({ ...p, telefono1: e.target.value }))}
                      placeholder="Ej: 8888-8888"
                      className="w-full border border-gray-200 p-2 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-gray-500 uppercase mb-1">Cédula / RUC</label>
                    <input
                      type="text"
                      value={form.cedula}
                      onChange={(e) => setForm((p) => ({ ...p, cedula: e.target.value }))}
                      placeholder="001-000000-0000A"
                      className="w-full border border-gray-200 p-2 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[10px] font-bold text-gray-500 uppercase mb-1">Teléfono Secundario</label>
                    <input
                      type="tel"
                      value={form.telefono2}
                      onChange={(e) => setForm((p) => ({ ...p, telefono2: e.target.value }))}
                      placeholder="Opcional"
                      className="w-full border border-gray-200 p-2 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-gray-500 uppercase mb-1">Dirección</label>
                    <input
                      type="text"
                      value={form.direccion}
                      onChange={(e) => setForm((p) => ({ ...p, direccion: e.target.value }))}
                      placeholder="Dirección del cliente..."
                      className="w-full border border-gray-200 p-2 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                </div>

                {isAdminOrSuper && (
                  <div className="p-3 rounded-xl bg-blue-50/70 border border-blue-200 space-y-2.5">
                    <div className="text-[10px] font-black text-blue-900 uppercase flex items-center gap-1.5">
                      <ShieldCheck size={13} className="text-blue-600" />
                      Crédito y Descuento (Admin / SuperAdmin)
                    </div>
                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[10px] font-bold text-gray-600 mb-1 flex items-center gap-1">
                          <Wallet size={11} /> Límite Crédito (C$)
                        </label>
                        <input
                          type="text"
                          inputMode="decimal"
                          lang="en-US"
                          autoComplete="off"
                          value={form.limite_credito}
                          onChange={(e) => setForm((p) => ({ ...p, limite_credito: sanitizeDecimalInput(e.target.value, 2) }))}
                          className="w-full border border-gray-200 p-2 rounded-lg text-sm font-bold bg-white outline-none focus:ring-2 focus:ring-blue-500"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-gray-600 mb-1 flex items-center gap-1">
                          <Percent size={11} /> Descuento VIP (%)
                        </label>
                        <input
                          type="text"
                          inputMode="decimal"
                          lang="en-US"
                          autoComplete="off"
                          value={form.descuento_fijo}
                          onChange={(e) => setForm((p) => ({ ...p, descuento_fijo: sanitizeDecimalInput(e.target.value, 2) }))}
                          className="w-full border border-gray-200 p-2 rounded-lg text-sm font-bold bg-white outline-none focus:ring-2 focus:ring-blue-500"
                        />
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <label className="flex items-center gap-2 text-xs font-bold text-gray-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={form.credito_habilitado}
                          onChange={(e) => setForm((p) => ({ ...p, credito_habilitado: e.target.checked }))}
                          className="w-4 h-4 text-blue-600 rounded"
                        />
                        Crédito habilitado en Caja POS
                      </label>
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-gray-600 mb-1 flex items-center gap-1">
                        <Gift size={11} className="text-purple-600" /> Regalía / Observación
                      </label>
                      <input
                        type="text"
                        value={form.regalia_observacion}
                        onChange={(e) => setForm((p) => ({ ...p, regalia_observacion: e.target.value }))}
                        placeholder="Opcional"
                        className="w-full border border-gray-200 p-1.5 rounded-lg text-xs bg-white outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                  </div>
                )}
              </>
            )}
          </div>

          <div className="p-3 bg-gray-50 border-t border-gray-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
            {onToggleAutoOpen ? (
              <label className="flex items-center gap-1.5 text-[11px] font-semibold text-gray-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoOpen}
                  onChange={(e) => onToggleAutoOpen(e.target.checked)}
                  className="w-3.5 h-3.5 text-blue-600 rounded"
                />
                Abrir automáticamente al elegir cliente
              </label>
            ) : <span />}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl text-xs font-bold text-gray-600 hover:bg-gray-200 cursor-pointer"
              >
                Cerrar
              </button>
              {isRealCliente && (
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer"
                >
                  <Save size={14} /> {saving ? 'Guardando...' : 'Guardar Cambios'}
                </button>
              )}
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
