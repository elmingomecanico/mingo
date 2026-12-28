import React, { useState, useEffect, useMemo } from 'react';
import { sanitizeDecimalInput } from '../../utils/numberUtils';
import { ref, onValue, push, update, runTransaction } from 'firebase/database';
import { rtdb } from '../../firebase';
import { ArrowDownLeft, CheckCircle2, Search, PackageMinus, AlertTriangle } from 'lucide-react';
import toast from 'react-hot-toast';
import TokenizedSearchSelect from '../TokenizedSearchSelect';
import { notifyMovementByEmail } from '../../utils/emailNotificationService';
import { buildAuditRecord } from '../../utils/integrityService';
import { formatDateTimeNI, formatSucursalLabel } from '../../utils/dateUtils';

const TIPOS_SALIDA = [
  'Merma / Producto Dañado',
  'Consumo Interno Taller',
  'Garantía / Reposición',
  'Extravío / Diferencia Física',
  'Muestra / Cortesía',
  'Otra Salida'
];

export default function SalidasManager({
  user,
  sucursalesList = [],
  productos = [],
  inventarioAll = {},
  sucursalDefault = 'SUC-01'
}) {
  const [sucursal, setSucursal] = useState(sucursalDefault || 'SUC-01');
  const [selectedProductId, setSelectedProductId] = useState('');
  const [cantidad, setCantidad] = useState('1');
  const [tipoSalida, setTipoSalida] = useState(TIPOS_SALIDA[0]);
  const [motivo, setMotivo] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [salidas, setSalidas] = useState([]);
  const [searchHist, setSearchHist] = useState('');
  const [filtroSucursal, setFiltroSucursal] = useState('Todas');

  useEffect(() => {
    if (sucursalDefault) setSucursal(sucursalDefault);
  }, [sucursalDefault]);

  useEffect(() => {
    const unsub = onValue(ref(rtdb, 'ajustes_inventario'), (snap) => {
      if (snap.exists()) {
        const raw = snap.val();
        const list = [];
        Object.entries(raw).forEach(([key, val]) => {
          if (!val || typeof val !== 'object') return;
          if (val.diferencia !== undefined) {
            list.push({ id: key, sucursal: val.sucursal || val.id_sucursal || 'SUC-01', ...val });
          } else {
            Object.entries(val).forEach(([childKey, childVal]) => {
              if (childVal && typeof childVal === 'object' && childVal.diferencia !== undefined) {
                list.push({
                  id: childKey,
                  sucursal: childVal.sucursal || childVal.id_sucursal || key,
                  ...childVal
                });
              }
            });
          }
        });
        const onlySalidas = list.filter((a) => Number(a.diferencia) < 0);
        onlySalidas.sort((a, b) => new Date(b.fecha || 0) - new Date(a.fecha || 0));
        setSalidas(onlySalidas);
      } else {
        setSalidas([]);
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
          searchFields: [cod, p.name || p.nombre || '', p.barcode || '', p.category || ''],
          product: p,
          stock
        };
      });
  }, [productos, inventarioAll, sucursal]);

  const selectedProd = useMemo(
    () => productos.find((p) => p.id === selectedProductId) || null,
    [productos, selectedProductId]
  );

  const stockActual = Number(inventarioAll?.[sucursal]?.[selectedProductId]?.stock_actual || 0);
  const qtyNum = Number(cantidad) || 0;
  const stockFinal = Math.round((stockActual - qtyNum) * 1000) / 1000;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!selectedProd) return toast.error('Selecciona el producto que sale.');
    if (!(qtyNum > 0)) return toast.error('La cantidad debe ser mayor a cero.');
    if (!motivo.trim()) return toast.error('Escribe el motivo u observación de la salida.');
    if (stockFinal < 0) {
      const okNeg = await confirm({
        title: '⚠️ Stock quedará en negativo',
        message: `El producto "${selectedProd.name || selectedProd.nombre}" pasará de ${stockActual} a ${stockFinal} unidades en ${sucursal}.\n\n¿Deseas registrar esta salida?`,
        confirmText: 'Sí, continuar',
        cancelText: 'Cancelar',
        isDanger: true
      });
      if (!okNeg) return;
    }

    setIsSubmitting(true);
    try {
      const stockRef = ref(rtdb, `inventario/${sucursal}/${selectedProd.id}/stock_actual`);
      let anterior = 0;
      let resultante = 0;
      await runTransaction(stockRef, (curr) => {
        anterior = Number(curr || 0);
        resultante = Math.round((anterior - qtyNum) * 1000) / 1000;
        return resultante;
      });

      const nowIso = new Date().toISOString();
      const usuarioNombre = user?.nombre_completo || user?.usuario || 'Sistema';
      const codVisible = selectedProd.codigo_visible || selectedProd.codigo || selectedProd.id;
      const detalleMotivo = `[${tipoSalida}] ${motivo.trim()}`;

      const ajKey = push(ref(rtdb, `ajustes_inventario/${sucursal}`)).key;
      const kKey = push(ref(rtdb, 'kardex')).key;
      const folioSal = `SAL-${ajKey.slice(-5).toUpperCase()}`;
      const audit = buildAuditRecord({
        modulo: 'Inventario',
        accion: 'SALIDA_MANUAL',
        entidadId: ajKey,
        referencia: codVisible,
        sucursal,
        usuario: usuarioNombre,
        motivo: detalleMotivo,
        resumen: `Salida de ${qtyNum} unid. de ${selectedProd.name || codVisible} (${anterior} → ${resultante}).`
      });

      await update(ref(rtdb), {
        [`ajustes_inventario/${sucursal}/${ajKey}`]: {
          fecha: nowIso,
          sucursal,
          id_sucursal: sucursal,
          id_producto: selectedProd.id,
          codigo_visible: codVisible,
          nombre_producto: selectedProd.name || selectedProd.nombre || '',
          tipo: 'salida',
          tipo_salida: tipoSalida,
          stock_anterior: anterior,
          diferencia: -qtyNum,
          stock_nuevo: resultante,
          motivo: detalleMotivo,
          usuario: usuarioNombre
        },
        [`kardex/${kKey}`]: {
          id: kKey,
          fecha: nowIso,
          id_sucursal: sucursal,
          sucursal,
          id_producto: selectedProd.id,
          codigo_visible: codVisible,
          nombre_producto: selectedProd.name || selectedProd.nombre || '',
          tipo_movimiento: 'Salida por Ajuste',
          tipo: 'SALIDA_MANUAL',
          cantidad: qtyNum,
          stock_anterior: anterior,
          stock_nuevo: resultante,
          id_referencia: folioSal,
          motivo: detalleMotivo,
          usuario: usuarioNombre
        },
        [`auditoria_sistema/${audit.key}`]: audit.record
      });

      notifyMovementByEmail({
        evento: 'salidas',
        titulo: `Salida de Inventario: ${tipoSalida}`,
        folio: folioSal,
        sucursal,
        usuario: usuarioNombre,
        resumen: `${detalleMotivo} | Stock: ${anterior} → ${resultante}`,
        items: [{ nombre: `${codVisible} - ${selectedProd.name || ''}`, cantidad: qtyNum }]
      }).catch(() => {});

      toast.success(`Salida registrada (${anterior} → ${resultante})`);
      setSelectedProductId('');
      setCantidad('1');
      setMotivo('');
    } catch (err) {
      toast.error('Error al registrar salida: ' + err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const filteredSalidas = useMemo(() => {
    const q = searchHist.trim().toLowerCase();
    return salidas.filter((s) => {
      if (filtroSucursal !== 'Todas' && s.sucursal !== filtroSucursal) return false;
      if (!q) return true;
      const txt = `${s.nombre_producto || ''} ${s.codigo_visible || ''} ${s.id_producto || ''} ${s.motivo || ''} ${s.usuario || ''}`.toLowerCase();
      return txt.includes(q);
    });
  }, [salidas, filtroSucursal, searchHist]);

  return (
    <div className="space-y-5 animate-in fade-in duration-300">
      {/* Formulario de Salida */}
      <form
        onSubmit={handleSubmit}
        className="bg-white rounded-2xl border border-rose-200 shadow-xs p-4 sm:p-5 space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-rose-100">
          <div className="flex items-center gap-2 text-rose-700 font-black text-sm">
            <PackageMinus size={18} />
            Registrar Salida de Inventario
          </div>
          <select
            value={sucursal}
            onChange={(e) => setSucursal(e.target.value)}
            className="border border-gray-200 bg-gray-50 px-3 py-1.5 rounded-xl text-xs font-bold text-gray-700 outline-none focus:ring-2 focus:ring-rose-500"
          >
            {sucursalesList.map((s) => (
              <option key={s.id} value={s.id}>
                {formatSucursalLabel(s.id, sucursalesList)}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3.5">
          <div className="md:col-span-6 min-w-0">
            <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Producto *</label>
            <TokenizedSearchSelect
              options={productOptions}
              value={selectedProductId}
              onChange={(sel) => setSelectedProductId(sel?.id || sel?.value || '')}
              placeholder="Buscar por código, nombre o código de barras..."
            />
          </div>

          <div className="md:col-span-2">
            <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Cantidad *</label>
            <input
              type="text"
              inputMode="decimal"
              lang="en-US"
              autoComplete="off"
              value={cantidad}
              onChange={(e) => setCantidad(sanitizeDecimalInput(e.target.value, 3))}
              className="w-full border border-gray-200 bg-gray-50 rounded-xl px-3 py-2 text-sm font-black text-rose-700 outline-none focus:ring-2 focus:ring-rose-500"
              required
            />
          </div>

          <div className="md:col-span-4">
            <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Tipo de Salida *</label>
            <select
              value={tipoSalida}
              onChange={(e) => setTipoSalida(e.target.value)}
              className="w-full border border-gray-200 bg-gray-50 rounded-xl px-3 py-2 text-sm font-bold text-gray-700 outline-none focus:ring-2 focus:ring-rose-500"
            >
              {TIPOS_SALIDA.map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
          </div>

          <div className="md:col-span-9">
            <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Motivo / Observación *</label>
            <input
              type="text"
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              placeholder="Ej: Envase roto en bodega, usado en mantenimiento interno, reposición por garantía..."
              className="w-full border border-gray-200 bg-gray-50 rounded-xl px-3 py-2 text-sm text-gray-800 outline-none focus:ring-2 focus:ring-rose-500"
              required
            />
          </div>

          <div className="md:col-span-3 flex items-end">
            <button
              type="submit"
              disabled={isSubmitting || !selectedProd}
              className="w-full bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white font-black text-sm px-4 py-2.5 rounded-xl shadow-md shadow-rose-200 flex items-center justify-center gap-2 transition-all cursor-pointer"
            >
              <ArrowDownLeft size={18} />
              {isSubmitting ? 'Guardando...' : 'Registrar Salida'}
            </button>
          </div>
        </div>

        {selectedProd && (
          <div className={`rounded-xl p-3 border flex flex-wrap items-center justify-between gap-2 text-xs font-bold ${stockFinal < 0 ? 'bg-amber-50 border-amber-300 text-amber-900' : 'bg-rose-50 border-rose-200 text-rose-800'}`}>
            <span className="flex items-center gap-1.5">
              {stockFinal < 0 ? <AlertTriangle size={15} /> : <CheckCircle2 size={15} />}
              {selectedProd.codigo_visible || selectedProd.id} · {selectedProd.name}
            </span>
            <span>
              Existencia: <strong className="font-mono">{stockActual}</strong> → Después de salida: <strong className="font-mono">{stockFinal}</strong>
              {stockFinal < 0 && ' (quedará en negativo)'}
            </span>
          </div>
        )}
      </form>

      {/* Historial de Salidas */}
      <div className="bg-white rounded-2xl border border-gray-100 shadow-xs overflow-hidden">
        <div className="p-4 border-b border-gray-100 flex flex-col sm:flex-row gap-3 justify-between sm:items-center">
          <h3 className="font-black text-sm text-gray-800">Historial de Salidas ({filteredSalidas.length})</h3>
          <div className="flex flex-wrap gap-2">
            <div className="relative">
              <Search size={15} className="absolute left-3 top-2.5 text-gray-400" />
              <input
                type="text"
                value={searchHist}
                onChange={(e) => setSearchHist(e.target.value)}
                placeholder="Buscar producto o motivo..."
                className="pl-9 pr-3 py-1.5 border border-gray-200 bg-gray-50 rounded-xl text-xs outline-none focus:ring-2 focus:ring-rose-500"
              />
            </div>
            <select
              value={filtroSucursal}
              onChange={(e) => setFiltroSucursal(e.target.value)}
              className="border border-gray-200 bg-gray-50 px-3 py-1.5 rounded-xl text-xs font-bold text-gray-700 outline-none"
            >
              <option value="Todas">Todas las sedes</option>
              {sucursalesList.map((s) => (
                <option key={s.id} value={s.id}>{formatSucursalLabel(s.id, sucursalesList)}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs sm:text-sm">
            <thead className="bg-gray-50 text-gray-600 font-bold border-b border-gray-100 text-[11px] uppercase">
              <tr>
                <th className="px-3 py-2.5">Fecha</th>
                <th className="px-3 py-2.5">Sucursal</th>
                <th className="px-3 py-2.5">Producto</th>
                <th className="px-3 py-2.5 text-center">Salida</th>
                <th className="px-3 py-2.5 text-center">Stock Final</th>
                <th className="px-3 py-2.5">Motivo</th>
                <th className="px-3 py-2.5">Usuario</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filteredSalidas.length === 0 ? (
                <tr>
                  <td colSpan="7" className="p-8 text-center text-gray-400">
                    No hay salidas registradas para los filtros seleccionados.
                  </td>
                </tr>
              ) : (
                filteredSalidas.slice(0, 120).map((s) => (
                  <tr key={s.id} className="hover:bg-rose-50/30">
                    <td className="px-3 py-2.5 whitespace-nowrap text-gray-600">{s.fecha ? formatDateTimeNI(s.fecha) : '-'}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-xs font-semibold text-gray-500">{formatSucursalLabel(s.sucursal, sucursalesList)}</td>
                    <td className="px-3 py-2.5 font-bold text-gray-800">
                      {s.nombre_producto}
                      <span className="ml-1.5 text-[11px] font-mono text-gray-400">{s.codigo_visible || s.id_producto}</span>
                    </td>
                    <td className="px-3 py-2.5 text-center">
                      <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 font-black text-xs">
                        {s.diferencia}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-center font-mono font-bold text-gray-700">{s.stock_nuevo}</td>
                    <td className="px-3 py-2.5 text-gray-600">{s.motivo}</td>
                    <td className="px-3 py-2.5 text-xs text-gray-500 whitespace-nowrap">{s.usuario}</td>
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
