import React, { useState, useEffect } from 'react';
import { LockOpen, Calculator, DollarSign, Coins, AlertCircle, X, ShieldCheck, Store } from 'lucide-react';
import { ref, push, update, runTransaction, onValue, get } from 'firebase/database';
import { rtdb } from '../firebase';
import toast from 'react-hot-toast';
import MoneyCounterModal from './MoneyCounterModal';
import { round2, sanitizeDecimalInput } from '../utils/numberUtils';
import { logSystemAudit } from '../utils/integrityService';

export default function CashOpenModal({
  isOpen,
  onClose,
  sucursal = 'SUC-01',
  currentUser = null,
  assignedCaja = null,
  availableCajas = [],
  onOpenSuccess = () => {}
}) {
  const [selectedCajaId, setSelectedCajaId] = useState('');
  const [montoCordobas, setMontoCordobas] = useState('');
  const [montoDolares, setMontoDolares] = useState('');
  const [tipoCambio, setTipoCambio] = useState(36.62);
  const [observaciones, setObservaciones] = useState('');
  const [isCounterOpen, setIsCounterOpen] = useState(false);
  const [desgloseCounts, setDesgloseCounts] = useState(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const unsub = onValue(ref(rtdb, 'configuracion/tasa_cambio'), (snap) => {
      if (snap.exists()) {
        const val = snap.val();
        const num = parseFloat(val?.valor || val);
        if (Number.isFinite(num) && num > 0) setTipoCambio(num);
      }
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (isOpen) {
      setMontoCordobas('');
      setMontoDolares('');
      setObservaciones('');
      setDesgloseCounts(null);
      setIsCounterOpen(false);
    }
  }, [isOpen]);

  useEffect(() => {
    if (assignedCaja?.id) {
      setSelectedCajaId(assignedCaja.id);
    } else if (availableCajas.length > 0) {
      setSelectedCajaId(availableCajas[0].id);
    }
  }, [assignedCaja, availableCajas]);

  if (!isOpen) return null;

  // Si no hay ninguna caja asignada ni cajas libres operables
  const hasOperableCaja = Boolean(assignedCaja) || availableCajas.length > 0;
  if (!hasOperableCaja) {
    return (
      <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in">
        <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-red-100 text-center space-y-4">
          <div className="w-16 h-16 bg-red-100 text-red-600 rounded-2xl flex items-center justify-center mx-auto">
            <AlertCircle size={32} />
          </div>
          <h3 className="text-lg font-black text-gray-900">Acceso a Caja Bloqueado</h3>
          <p className="text-xs text-gray-600 leading-relaxed">
            No tienes una caja registradora asignada a tu usuario y todas las cajas existentes en esta sucursal están asignadas a otros colaboradores.
            <br /><br />
            <strong>Por políticas de empresa y protección a la integridad del empleado</strong>, no puedes abrir turnos ni facturar en cajas asignadas a terceros.
            <br /><br />
            Para poder facturar, solicita que se te asigne una caja en <em>RRHH</em> o crea una nueva caja independiente en <em>Catálogos &gt; Cajas</em>.
          </p>
          <button
            type="button"
            onClick={onClose}
            className="w-full py-2.5 bg-gray-900 text-white rounded-xl text-xs font-bold hover:bg-black transition-all"
          >
            Entendido, Cerrar
          </button>
        </div>
      </div>
    );
  }

  const nioVal = round2(parseFloat(montoCordobas) || 0);
  const usdVal = round2(parseFloat(montoDolares) || 0);
  const tcVal = parseFloat(tipoCambio) || 36.624;
  const totalInicial = round2(nioVal + (usdVal * tcVal));

  const activeCaja = availableCajas.find(c => c.id === selectedCajaId) || assignedCaja || availableCajas[0];

  const handleApplyCounter = (result) => {
    setMontoCordobas(result.cordobas.toString());
    setMontoDolares(result.dolares.toString());
    setTipoCambio(result.tipoCambio);
    setDesgloseCounts(result.desglose);
    toast.success('Conteo desglosado cargado al fondo inicial');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (totalInicial < 0) {
      return toast.error('El fondo inicial no puede ser negativo');
    }

    setLoading(true);
    try {
      // Verificar que esta caja no tenga ya un turno abierto EN ESTA MISMA sucursal
      const targetSuc = sucursal || 'SUC-01';
      const turnosSnap = await get(ref(rtdb, 'turnos_caja'));
      if (turnosSnap.exists()) {
        const dupOpen = Object.values(turnosSnap.val()).find(
          (t) =>
            t &&
            t.estado === 'Abierta' &&
            (t.id_caja === activeCaja.id || t.caja_id === activeCaja.id) &&
            (t.sucursal || 'SUC-01') === targetSuc
        );
        if (dupOpen) {
          toast.error(`La caja ${activeCaja.codigo || activeCaja.id} ya tiene un turno abierto en esta sucursal (${dupOpen.numero_turno || dupOpen.id}).`);
          return;
        }
      }

      // Secuencial numérico TRN-0001
      const counterRef = ref(rtdb, 'counters/turnos_caja');
      const counterResult = await runTransaction(counterRef, (currentData) => {
        return (currentData || 0) + 1;
      });
      const numTurno = counterResult.snapshot.val();
      const humanId = `TRN-${numTurno.toString().padStart(4, '0')}`;

      const turnoRef = push(ref(rtdb, 'turnos_caja'));
      const turnoId = turnoRef.key;

      const cajeroName = currentUser?.nombre_completo || currentUser?.usuario || 'Cajero';

      const newTurno = {
        id: turnoId,
        numero_turno: humanId,
        sucursal,
        id_caja: activeCaja.id,
        codigo_caja: activeCaja.codigo,
        nombre_caja: activeCaja.nombre,
        cajero_id: currentUser?.id || 'anon',
        cajero_nombre: cajeroName,
        fecha_apertura: new Date().toISOString(),
        monto_inicial_cordobas: nioVal,
        monto_inicial_dolares: usdVal,
        tipo_cambio: tcVal,
        total_inicial_cordobas: totalInicial,
        desglose_apertura: desgloseCounts || null,
        observaciones_apertura: observaciones.trim(),
        estado: 'Abierta',
        total_ventas_efectivo: 0,
        total_ventas_tarjeta: 0,
        total_ventas_transferencia: 0,
        total_ventas_credito: 0,
        total_ventas_productos: 0,
        total_ventas_servicios: 0,
        total_ingresos_efectivo: 0,
        total_salidas_efectivo: 0
      };

      const nowOpenIso = new Date().toISOString();
      const openBatch = {
        [`turnos_caja/${turnoId}`]: newTurno,
        [`configuracion/cajas/${activeCaja.id}/turnos_activos/${targetSuc}`]: {
          turno_id: turnoId,
          numero_turno: humanId,
          cajero_nombre: cajeroName,
          fecha_apertura: nowOpenIso,
          sucursal: targetSuc
        },
        [`configuracion/cajas/${activeCaja.id}/estado_turno`]: 'Abierto',
        [`configuracion/cajas/${activeCaja.id}/turno_actual_id`]: turnoId,
        [`configuracion/cajas/${activeCaja.id}/turno_actual_numero`]: humanId,
        [`configuracion/cajas/${activeCaja.id}/usuario_apertura_nombre`]: cajeroName,
        [`configuracion/cajas/${activeCaja.id}/fecha_apertura`]: nowOpenIso,
        [`configuracion/cajas/${activeCaja.id}/monto_inicial_cordobas`]: totalInicial
      };
      await update(ref(rtdb), openBatch);
      await logSystemAudit({
        modulo: 'Caja POS',
        accion: 'APERTURA_TURNO_CAJA',
        entidadId: turnoId,
        referencia: humanId,
        sucursal,
        usuario: cajeroName,
        monto: totalInicial,
        resumen: `Apertura de turno ${humanId} en ${activeCaja.codigo} (${activeCaja.nombre}) con fondo inicial C$ ${totalInicial.toFixed(2)}.`
      }).catch(() => {});

      toast.success(`Caja abierta con éxito (${activeCaja.codigo}). Turno: ${humanId}`);
      onOpenSuccess(newTurno);
      onClose();
    } catch (err) {
      toast.error('Error al abrir caja: ' + err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-2 sm:p-4 backdrop-blur-sm animate-in fade-in duration-200 overflow-hidden">
        <div className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-lg shadow-2xl overflow-hidden flex flex-col max-h-[92vh] animate-in zoom-in-95 duration-200">
          {/* Header */}
          <div className="p-4 sm:p-5 border-b border-gray-100 flex items-center justify-between bg-gradient-to-r from-emerald-600 to-teal-700 text-white shrink-0">
            <div className="flex items-center gap-3">
              <div className="p-2.5 bg-white/20 rounded-2xl backdrop-blur-sm">
                <LockOpen size={24} className="text-white" />
              </div>
              <div>
                <h2 className="text-base sm:text-lg font-black tracking-tight">Apertura de Caja (Iniciar Turno)</h2>
                <p className="text-xs text-emerald-100">Ingrese el fondo inicial en efectivo para comenzar a facturar</p>
              </div>
            </div>
            <button 
              onClick={onClose} 
              className="p-1.5 rounded-full hover:bg-white/20 text-white/80 hover:text-white transition-colors"
            >
              <X size={20} />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0 overflow-hidden">
            <div className="p-4 sm:p-6 space-y-4 overflow-y-auto flex-1">
            {/* Metadatos informativos */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-gray-50 p-3 rounded-2xl border border-gray-100 text-xs">
              <div>
                <span className="block text-gray-400 font-bold uppercase text-[10px]">Caja Registradora</span>
                {currentUser?.rol === 'SuperAdmin' && availableCajas.length > 1 ? (
                  <select 
                    value={selectedCajaId}
                    onChange={(e) => setSelectedCajaId(e.target.value)}
                    className="w-full mt-0.5 p-1 text-xs font-black text-blue-700 bg-white border border-blue-200 rounded-lg outline-none"
                  >
                    {availableCajas.map(c => (
                      <option key={c.id} value={c.id}>{c.codigo} - {c.nombre}</option>
                    ))}
                  </select>
                ) : (
                  <span className="font-black text-blue-700 flex items-center gap-1">
                    <Store size={13} /> {activeCaja.codigo} - {activeCaja.nombre}
                  </span>
                )}
              </div>
              <div>
                <span className="block text-gray-400 font-bold uppercase text-[10px]">Sucursal</span>
                <span className="font-black text-gray-800">{sucursal}</span>
              </div>
              <div>
                <span className="block text-gray-400 font-bold uppercase text-[10px]">Cajero Responsable</span>
                <span className="font-black text-gray-800 truncate block">
                  {currentUser?.nombre_completo || currentUser?.usuario || 'Administrador'}
                </span>
              </div>
            </div>

            {/* Botón para llamar al contador de billetes */}
            <div className="flex justify-between items-center bg-blue-50 border border-blue-200 p-3 rounded-2xl">
              <div className="text-xs text-blue-900">
                <span className="font-bold block">¿Desea contar billete por billete?</span>
                <span className="text-[11px] text-blue-700">Use el contador automático para mayor exactitud.</span>
              </div>
              <button
                type="button"
                onClick={() => setIsCounterOpen(true)}
                className="px-3 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-sm transition-all"
              >
                <Calculator size={15} />
                Contador
              </button>
            </div>

            {/* Entradas de fondo inicial */}
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1 uppercase">
                  Fondo Inicial en Córdobas (C$) *
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-2.5 font-black text-gray-400 text-sm">C$</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    lang="en-US"
                    autoComplete="off"
                    placeholder="0.00"
                    value={montoCordobas}
                    onChange={e => setMontoCordobas(sanitizeDecimalInput(e.target.value, 2))}
                    className="w-full pl-10 pr-3 py-2.5 border rounded-xl font-black text-gray-800 text-base focus:ring-2 focus:ring-emerald-500 outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1 uppercase">
                    Fondo en Dólares ($USD)
                  </label>
                  <div className="relative">
                    <span className="absolute left-3 top-2.5 font-black text-gray-400 text-sm">$</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      lang="en-US"
                      autoComplete="off"
                      placeholder="0.00"
                      value={montoDolares}
                      onChange={e => setMontoDolares(sanitizeDecimalInput(e.target.value, 2))}
                      className="w-full pl-8 pr-3 py-2.5 border rounded-xl font-black text-gray-800 text-base focus:ring-2 focus:ring-emerald-500 outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1 uppercase">
                    T/C (Córdobas x $1)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    lang="en-US"
                    autoComplete="off"
                    value={tipoCambio}
                    onChange={e => setTipoCambio(sanitizeDecimalInput(e.target.value, 4))}
                    className="w-full px-3 py-2.5 border rounded-xl font-bold text-gray-800 text-base focus:ring-2 focus:ring-emerald-500 outline-none"
                  />
                </div>
              </div>
            </div>

            {/* Tarjeta de Gran Total Inicial */}
            <div className="bg-gradient-to-r from-emerald-50 to-teal-50 border border-emerald-200 p-4 rounded-2xl flex justify-between items-center">
              <div>
                <span className="block text-[11px] font-bold text-emerald-800 uppercase">Total Fondo Inicial en Caja:</span>
                <span className="text-[11px] text-gray-500">Equivalente consolidado en Córdobas</span>
              </div>
              <div className="text-2xl font-black text-emerald-950 font-mono">
                C$ {totalInicial.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </div>
            </div>

            {/* Observaciones */}
            <div>
              <label className="block text-xs font-bold text-gray-700 mb-1 uppercase">
                Observaciones / Novedades de Apertura
              </label>
              <textarea
                rows="2"
                value={observaciones}
                onChange={e => setObservaciones(e.target.value)}
                placeholder="Ej: Se inicia con cambio de billetes pequeños y monedas..."
                className="w-full p-2.5 border rounded-xl text-xs outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            </div>

            {/* Acciones */}
            <div className="p-3 sm:p-4 bg-gray-50 border-t border-gray-100 flex items-center justify-end gap-3 shrink-0">
              <button
                type="button"
                onClick={onClose}
                disabled={loading}
                className="px-4 py-2.5 rounded-xl border border-gray-300 font-bold text-gray-600 hover:bg-gray-100 text-sm transition-colors"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={loading}
                className="px-6 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm shadow-lg shadow-emerald-200 flex items-center gap-2 transition-all active:scale-95 disabled:bg-gray-300"
              >
                <ShieldCheck size={18} />
                {loading ? 'Abriendo Caja...' : 'Confirmar y Abrir Caja'}
              </button>
            </div>
          </form>
        </div>
      </div>

      {/* Modal Contador de billetes y monedas */}
      <MoneyCounterModal
        isOpen={isCounterOpen}
        onClose={() => setIsCounterOpen(false)}
        onApply={handleApplyCounter}
        initialCounts={desgloseCounts ? { nio: desgloseCounts.nio, usd: desgloseCounts.usd, tipoCambio } : null}
        title="Contador de Dinero - Fondo Inicial"
        subtitle="Desglose los billetes y monedas con los que inicia el turno"
      />
    </>
  );
}
