import React, { useState, useEffect, useMemo } from 'react';
import { sanitizeDecimalInput } from '../../utils/numberUtils';
import { ref, onValue, push, update, runTransaction } from 'firebase/database';
import { rtdb } from '../../firebase';
import { ArrowRight, RefreshCw, Search, ShieldCheck } from 'lucide-react';
import toast from 'react-hot-toast';
import TokenizedSearchSelect from '../TokenizedSearchSelect';
import { notifyMovementByEmail } from '../../utils/emailNotificationService';
import { buildAuditRecord } from '../../utils/integrityService';
import { formatDateTimeNI, formatSucursalLabel } from '../../utils/dateUtils';

export default function AjusteCruceManager({
  user,
  sucursalesList = [],
  productos = [],
  inventarioAll = {},
  sucursalDefault = 'SUC-01'
}) {
  const [sucursal, setSucursal] = useState(sucursalDefault || 'SUC-01');
  const [origenId, setOrigenId] = useState('');
  const [destinoId, setDestinoId] = useState('');
  const [cantidad, setCantidad] = useState('1');
  const [referencia, setReferencia] = useState('');
  const [motivo, setMotivo] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [cruces, setCruces] = useState([]);
  const [searchHist, setSearchHist] = useState('');

  useEffect(() => {
    if (sucursalDefault) setSucursal(sucursalDefault);
  }, [sucursalDefault]);

  useEffect(() => {
    const unsub = onValue(ref(rtdb, 'cruces_inventario'), (snap) => {
      if (snap.exists()) {
        const list = Object.entries(snap.val()).map(([id, v]) => ({ id, ...v }));
        list.sort((a, b) => new Date(b.fecha || 0) - new Date(a.fecha || 0));
        setCruces(list);
      } else {
        setCruces([]);
      }
    });
    return () => unsub();
  }, []);

  const productOptions = useMemo(() => {
    const branchInv = inventarioAll?.[sucursal] || {};
    return productos
      .filter((p) => p && p.estado !== 'Inactivo')
      .map((p) => {
        const stock = Number(branchInv[p.id]?.stock_actual || 0);
        const cod = p.codigo_visible || p.codigo || p.id;
        return {
          id: p.id,
          value: p.id,
          codigo: cod,
          label: `${cod} · ${p.name || p.nombre || ''} (Stock: ${stock})`,
          searchFields: [cod, p.name || p.nombre || '', p.barcode || ''],
          stock
        };
      });
  }, [productos, inventarioAll, sucursal]);

  const prodOrigen = useMemo(() => productos.find((p) => p.id === origenId) || null, [productos, origenId]);
  const prodDestino = useMemo(() => productos.find((p) => p.id === destinoId) || null, [productos, destinoId]);

  const stockOrigen = Number(inventarioAll?.[sucursal]?.[origenId]?.stock_actual || 0);
  const stockDestino = Number(inventarioAll?.[sucursal]?.[destinoId]?.stock_actual || 0);
  const qtyNum = Number(cantidad) || 0;
  const stockOrigenFinal = Math.round((stockOrigen - qtyNum) * 1000) / 1000;
  const stockDestinoFinal = Math.round((stockDestino + qtyNum) * 1000) / 1000;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!prodOrigen || !prodDestino) return toast.error('Selecciona ambos productos (el que se rebaja y el que se suma).');
    if (prodOrigen.id === prodDestino.id) return toast.error('Los dos productos deben ser diferentes.');
    if (!(qtyNum > 0)) return toast.error('La cantidad a cruzar debe ser mayor a cero.');
    if (!motivo.trim()) return toast.error('Escribe el motivo del cruce.');
    if (stockOrigenFinal < 0) {
      const okNeg = await confirm({
        title: '⚠️ Stock quedará en negativo',
        message: `El producto origen "${prodOrigen.name || prodOrigen.nombre}" pasará de ${stockOrigen} a ${stockOrigenFinal} unidades en ${sucursal}.\n\n¿Deseas confirmar el cruce?`,
        confirmText: 'Sí, continuar',
        cancelText: 'Cancelar',
        isDanger: true
      });
      if (!okNeg) return;
    }

    setIsSubmitting(true);
    try {
      let oPrev = 0; let oNext = 0;
      let dPrev = 0; let dNext = 0;

      await runTransaction(ref(rtdb, `inventario/${sucursal}/${prodOrigen.id}/stock_actual`), (curr) => {
        oPrev = Number(curr || 0);
        oNext = Math.round((oPrev - qtyNum) * 1000) / 1000;
        return oNext;
      });

      await runTransaction(ref(rtdb, `inventario/${sucursal}/${prodDestino.id}/stock_actual`), (curr) => {
        dPrev = Number(curr || 0);
        dNext = Math.round((dPrev + qtyNum) * 1000) / 1000;
        return dNext;
      });

      const nowIso = new Date().toISOString();
      const usuarioNombre = user?.nombre_completo || user?.usuario || 'Sistema';
      const codOrigen = prodOrigen.codigo_visible || prodOrigen.codigo || prodOrigen.id;
      const codDestino = prodDestino.codigo_visible || prodDestino.codigo || prodDestino.id;
      const cruceKey = push(ref(rtdb, 'cruces_inventario')).key;
      const k1Key = push(ref(rtdb, 'kardex')).key;
      const k2Key = push(ref(rtdb, 'kardex')).key;
      const folio = `CRU-${cruceKey.slice(-5).toUpperCase()}`;
      const detalleTxt = `Cruce ${codOrigen} → ${codDestino}${referencia.trim() ? ` (Ref: ${referencia.trim()})` : ''}. ${motivo.trim()}`;

      const audit = buildAuditRecord({
        modulo: 'Inventario',
        accion: 'AJUSTE_CRUCE',
        entidadId: cruceKey,
        referencia: folio,
        sucursal,
        usuario: usuarioNombre,
        motivo: motivo.trim(),
        resumen: `Cruce de ${qtyNum} unid.: ${codOrigen} (${oPrev}→${oNext}) hacia ${codDestino} (${dPrev}→${dNext}).`
      });

      await update(ref(rtdb), {
        [`cruces_inventario/${cruceKey}`]: {
          id: cruceKey,
          folio,
          fecha: nowIso,
          sucursal,
          cantidad: qtyNum,
          referencia: referencia.trim(),
          motivo: motivo.trim(),
          usuario: usuarioNombre,
          origen_id: prodOrigen.id,
          origen_codigo: codOrigen,
          origen_nombre: prodOrigen.name || prodOrigen.nombre || '',
          origen_antes: oPrev,
          origen_despues: oNext,
          destino_id: prodDestino.id,
          destino_codigo: codDestino,
          destino_nombre: prodDestino.name || prodDestino.nombre || '',
          destino_antes: dPrev,
          destino_despues: dNext
        },
        [`kardex/${k1Key}`]: {
          id: k1Key,
          fecha: nowIso,
          id_sucursal: sucursal,
          id_producto: prodOrigen.id,
          codigo_visible: codOrigen,
          nombre_producto: prodOrigen.name || prodOrigen.nombre || '',
          tipo_movimiento: 'Salida por Ajuste',
          cantidad: Math.abs(qtyNum),
          stock_anterior: oPrev,
          stock_nuevo: oNext,
          id_referencia: folio,
          motivo: `Ajuste por Cruce (-): ${detalleTxt}`,
          usuario: usuarioNombre
        },
        [`kardex/${k2Key}`]: {
          id: k2Key,
          fecha: nowIso,
          id_sucursal: sucursal,
          id_producto: prodDestino.id,
          codigo_visible: codDestino,
          nombre_producto: prodDestino.name || prodDestino.nombre || '',
          tipo_movimiento: 'Entrada por Ajuste',
          cantidad: Math.abs(qtyNum),
          stock_anterior: dPrev,
          stock_nuevo: dNext,
          id_referencia: folio,
          motivo: `Ajuste por Cruce (+): ${detalleTxt}`,
          usuario: usuarioNombre
        },
        [`auditoria_sistema/${audit.key}`]: audit.record
      });

      notifyMovementByEmail({
        evento: 'ajustes',
        titulo: `Ajuste por Cruce (${folio})`,
        folio,
        sucursal,
        usuario: usuarioNombre,
        resumen: detalleTxt,
        items: [
          { nombre: `(-) ${codOrigen} - ${prodOrigen.name || ''}`, cantidad: -qtyNum },
          { nombre: `(+) ${codDestino} - ${prodDestino.name || ''}`, cantidad: qtyNum }
        ]
      }).catch(() => {});

      toast.success(`Ajuste por cruce ${folio} aplicado correctamente`);
      setOrigenId('');
      setDestinoId('');
      setCantidad('1');
      setReferencia('');
      setMotivo('');
    } catch (err) {
      toast.error('Error al aplicar cruce: ' + err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const filteredCruces = useMemo(() => {
    const q = searchHist.trim().toLowerCase();
    if (!q) return cruces;
    return cruces.filter((c) => {
      const txt = `${c.folio || ''} ${c.origen_codigo || ''} ${c.origen_nombre || ''} ${c.destino_codigo || ''} ${c.destino_nombre || ''} ${c.motivo || ''} ${c.referencia || ''}`.toLowerCase();
      return txt.includes(q);
    });
  }, [cruces, searchHist]);

  return (
    <div className="space-y-5 animate-in fade-in duration-300">
      <form
        onSubmit={handleSubmit}
        className="bg-white rounded-2xl border border-purple-200 shadow-xs p-4 sm:p-5 space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-purple-100">
          <div className="flex items-center gap-2 text-purple-700 font-black text-sm">
            <RefreshCw size={18} />
            Compensar Error de Facturación / Despacho entre Dos Productos
          </div>
          <select
            value={sucursal}
            onChange={(e) => setSucursal(e.target.value)}
            className="border border-gray-200 bg-gray-50 px-3 py-1.5 rounded-xl text-xs font-bold text-gray-700 outline-none focus:ring-2 focus:ring-purple-500"
          >
            {sucursalesList.map((s) => (
              <option key={s.id} value={s.id}>
                {formatSucursalLabel(s.id, sucursalesList)}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3.5 items-start">
          <div className="md:col-span-5 min-w-0">
            <label className="block text-xs font-bold text-rose-700 uppercase mb-1">
              Producto que SALE / se rebaja (−) *
            </label>
            <TokenizedSearchSelect
              options={productOptions}
              value={origenId}
              onChange={(sel) => setOrigenId(sel?.id || sel?.value || '')}
              placeholder="Sobrante en sistema..."
            />
          </div>

          <div className="md:col-span-2 flex flex-col">
            <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Cantidad *</label>
            <input
              type="text"
              inputMode="decimal"
              lang="en-US"
              autoComplete="off"
              value={cantidad}
              onChange={(e) => setCantidad(sanitizeDecimalInput(e.target.value, 3))}
              className="w-full border border-purple-200 bg-purple-50/40 rounded-xl px-3 py-2 text-sm font-black text-center text-purple-800 outline-none focus:ring-2 focus:ring-purple-500"
              required
            />
          </div>

          <div className="md:col-span-5 min-w-0">
            <label className="block text-xs font-bold text-emerald-700 uppercase mb-1">
              Producto que ENTRA / se suma (+) *
            </label>
            <TokenizedSearchSelect
              options={productOptions}
              value={destinoId}
              onChange={(sel) => setDestinoId(sel?.id || sel?.value || '')}
              placeholder="Faltante en sistema..."
            />
          </div>

          <div className="md:col-span-3">
            <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Factura / Ref.</label>
            <input
              type="text"
              value={referencia}
              onChange={(e) => setReferencia(e.target.value)}
              placeholder="Ej: F-0124"
              className="w-full border border-gray-200 bg-gray-50 rounded-xl px-3 py-2 text-sm text-gray-800 outline-none focus:ring-2 focus:ring-purple-500"
            />
          </div>

          <div className="md:col-span-6">
            <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Motivo del Cruce *</label>
            <input
              type="text"
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              placeholder="Ej: Se facturó tamaño equivocado y se entregó el correcto"
              className="w-full border border-gray-200 bg-gray-50 rounded-xl px-3 py-2 text-sm text-gray-800 outline-none focus:ring-2 focus:ring-purple-500"
              required
            />
          </div>

          <div className="md:col-span-3 flex items-end h-full">
            <button
              type="submit"
              disabled={isSubmitting || !prodOrigen || !prodDestino || prodOrigen.id === prodDestino.id}
              className="w-full bg-purple-600 hover:bg-purple-700 disabled:opacity-50 text-white font-black text-sm px-4 py-2.5 rounded-xl shadow-md shadow-purple-200 flex items-center justify-center gap-2 transition-all cursor-pointer"
            >
              <ShieldCheck size={18} />
              {isSubmitting ? 'Aplicando...' : 'Aplicar Cruce'}
            </button>
          </div>
        </div>

        {(prodOrigen || prodDestino) && (
          <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr] gap-2 items-center bg-purple-50/70 border border-purple-200 rounded-xl p-3 text-xs">
            <div className="font-bold text-rose-800">
              {prodOrigen ? (
                <>
                  <div>− {prodOrigen.codigo_visible || prodOrigen.id} · {prodOrigen.name}</div>
                  <div className="font-mono text-[11px] mt-0.5">Stock: {stockOrigen} → <strong>{stockOrigenFinal}</strong></div>
                </>
              ) : (
                <span className="text-gray-400">Selecciona producto a rebajar</span>
              )}
            </div>
            <ArrowRight size={18} className="text-purple-500 hidden sm:block" />
            <div className="font-bold text-emerald-800">
              {prodDestino ? (
                <>
                  <div>+ {prodDestino.codigo_visible || prodDestino.id} · {prodDestino.name}</div>
                  <div className="font-mono text-[11px] mt-0.5">Stock: {stockDestino} → <strong>{stockDestinoFinal}</strong></div>
                </>
              ) : (
                <span className="text-gray-400">Selecciona producto a sumar</span>
              )}
            </div>
          </div>
        )}
      </form>

      {/* Historial de Cruces */}
      <div className="bg-white rounded-2xl border border-gray-100 shadow-xs overflow-hidden">
        <div className="p-4 border-b border-gray-100 flex flex-col sm:flex-row gap-3 justify-between sm:items-center">
          <h3 className="font-black text-sm text-gray-800">Historial de Ajustes por Cruce ({filteredCruces.length})</h3>
          <div className="relative">
            <Search size={15} className="absolute left-3 top-2.5 text-gray-400" />
            <input
              type="text"
              value={searchHist}
              onChange={(e) => setSearchHist(e.target.value)}
              placeholder="Buscar folio, producto o motivo..."
              className="pl-9 pr-3 py-1.5 border border-gray-200 bg-gray-50 rounded-xl text-xs outline-none focus:ring-2 focus:ring-purple-500"
            />
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs sm:text-sm">
            <thead className="bg-gray-50 text-gray-600 font-bold border-b border-gray-100 text-[11px] uppercase">
              <tr>
                <th className="px-3 py-2.5">Folio / Fecha</th>
                <th className="px-3 py-2.5">Rebajado (−)</th>
                <th className="px-3 py-2.5 text-center">Cant.</th>
                <th className="px-3 py-2.5">Sumado (+)</th>
                <th className="px-3 py-2.5">Motivo / Ref.</th>
                <th className="px-3 py-2.5">Usuario</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filteredCruces.length === 0 ? (
                <tr>
                  <td colSpan="6" className="p-8 text-center text-gray-400">
                    No hay ajustes por cruce registrados todavía.
                  </td>
                </tr>
              ) : (
                filteredCruces.map((c) => (
                  <tr key={c.id} className="hover:bg-purple-50/30">
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <div className="font-mono font-bold text-purple-700 text-xs">{c.folio}</div>
                      <div className="text-[11px] text-gray-500">{c.fecha ? formatDateTimeNI(c.fecha) : '-'}</div>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-bold text-rose-700">{c.origen_codigo} · {c.origen_nombre}</div>
                      <div className="text-[11px] font-mono text-gray-500">{c.origen_antes} → {c.origen_despues}</div>
                    </td>
                    <td className="px-3 py-2.5 text-center">
                      <span className="px-2 py-0.5 rounded-full bg-purple-100 text-purple-800 font-black text-xs">
                        {c.cantidad}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-bold text-emerald-700">{c.destino_codigo} · {c.destino_nombre}</div>
                      <div className="text-[11px] font-mono text-gray-500">{c.destino_antes} → {c.destino_despues}</div>
                    </td>
                    <td className="px-3 py-2.5 text-gray-600">
                      {c.referencia && <span className="font-mono font-bold text-xs text-gray-700 mr-1">[{c.referencia}]</span>}
                      {c.motivo}
                    </td>
                    <td className="px-3 py-2.5 text-xs text-gray-500 whitespace-nowrap">{c.usuario}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
