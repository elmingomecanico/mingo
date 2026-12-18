import React, { useState, useEffect } from 'react';
import { ref, onValue, push, set } from 'firebase/database';
import { rtdb } from '../firebase';
import { 
  Activity, ArrowDownRight, ArrowUpRight, Search, ArrowRightLeft
} from 'lucide-react';
import { getLocalDateKey, getOffsetDateKey, matchesDateFilter, getPeriodLabel } from '../utils/dateUtils';

export default function Kardex() {
  const [movimientos, setMovimientos] = useState([]);
  const [productos, setProductos] = useState({});
  const [sucursalesMap, setSucursalesMap] = useState({});
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filtroSucursal, setFiltroSucursal] = useState('Todas');
  const [filtroTipo, setFiltroTipo] = useState('Todos');
  const [filtroPeriodo, setFiltroPeriodo] = useState('todo');
  const [fechaEspecifica, setFechaEspecifica] = useState(() => getLocalDateKey());
  const [fechaDesde, setFechaDesde] = useState(() => getOffsetDateKey(-6));
  const [fechaHasta, setFechaHasta] = useState(() => getLocalDateKey());

  useEffect(() => {
    // 0. Cargar sucursales para nombres y códigos visibles
    const sucRef = ref(rtdb, 'configuracion/sucursales');
    const unsubSuc = onValue(sucRef, (snapshot) => {
      if (snapshot.exists()) {
        setSucursalesMap(snapshot.val());
      }
    });

    // 1. Cargar catálogo maestro de productos para resolución de nombres
    const prodRef = ref(rtdb, 'productos');
    let prodsMap = {};
    const unsubProd = onValue(prodRef, (snapshot) => {
      if (snapshot.exists()) {
        prodsMap = snapshot.val();
        setProductos(prodsMap);
      }
    });

    // 2. Cargar Kardex y Ventas para reconciliación total
    const kardexRef = ref(rtdb, 'kardex');
    const ventasRef = ref(rtdb, 'ventas');

    let rawKardex = {};
    let rawVentas = {};

    const processAll = () => {
      const allMovs = [];
      const refRegistradas = new Set();

      // Función recursiva para aplanar cualquier estructura de Kardex (plana o anidada)
      const traverse = (node, pathSucursal = null, pathProdId = null) => {
        if (!node || typeof node !== 'object') return;

        // Si es un nodo de movimiento individual
        if (node.fecha && (node.cantidad !== undefined || node.tipo || node.tipo_movimiento)) {
          const prodId = node.id_producto || pathProdId || '';
          
          // Resolución inteligente del nombre del producto (nunca "Sin Nombre")
          let prodName = node.nombre_producto;
          if (!prodName || prodName === 'Sin Nombre' || prodName === 'Prod') {
            prodName = prodsMap[prodId]?.name || (prodId ? `Producto ${prodId}` : 'Producto General');
          }

          const suc = node.id_sucursal || pathSucursal || 'SUC-01';
          const rawTipo = (node.tipo_movimiento || node.tipo || 'Salida').toString();
          const rawLower = rawTipo.toLowerCase();
          const isEntrada = rawLower.includes('entrada');
          
          let tipoMov = isEntrada ? 'Entrada por Compra' : 'Salida por Venta';
          if (rawLower.includes('traspaso')) {
            tipoMov = isEntrada ? 'Entrada por Traspaso' : 'Salida por Traspaso';
          } else if (rawLower.includes('ajuste')) {
            tipoMov = isEntrada ? 'Entrada por Ajuste' : 'Salida por Ajuste';
          } else if (rawLower.includes('daño') || rawLower.includes('garantía') || rawLower.includes('sin reingreso')) {
            tipoMov = 'Devolución por Daño (Merma)';
          } else if (rawLower.includes('devoluci')) {
            tipoMov = 'Entrada por Devolución';
          } else if (rawLower.includes('anulaci')) {
            tipoMov = isEntrada ? 'Entrada por Anulación' : 'Salida por Anulación';
          }

          let refId = node.id_referencia || '';
          if (!refId && node.motivo) {
            const match = node.motivo.match(/\(([^)]+)\)/);
            refId = match ? match[1] : node.motivo;
          }

          const movItem = {
            id: node.id || Math.random().toString(36).substring(2, 9),
            fecha: node.fecha,
            id_sucursal: suc,
            id_producto: prodId,
            nombre_producto: prodName,
            tipo_movimiento: tipoMov,
            isEntrada,
            cantidad: Math.abs(Number(node.cantidad) || 0),
            id_referencia: refId || '-',
            stock_anterior: node.stock_anterior !== undefined ? node.stock_anterior : null,
            stock_nuevo: node.stock_nuevo !== undefined ? node.stock_nuevo : (node.stock_resultante !== undefined ? node.stock_resultante : null),
            usuario: node.usuario || 'Sistema'
          };

          allMovs.push(movItem);

          if (refId && prodId) {
            refRegistradas.add(`${refId}_${prodId}`);
          }
          return;
        }

        // Si es un nodo contenedor, recorrer sus hijos
        Object.keys(node).forEach(key => {
          const child = node[key];
          if (child && typeof child === 'object') {
            const nextSuc = key.startsWith('SUC-') ? key : pathSucursal;
            const nextProd = key.startsWith('PROD-') || key.startsWith('SERV-') ? key : pathProdId;
            traverse(child, nextSuc, nextProd);
          }
        });
      };

      if (rawKardex && Object.keys(rawKardex).length > 0) {
        traverse(rawKardex);
      }

      // Reconciliar con Ventas para asegurar que ninguna venta falte en el Kardex
      if (rawVentas && Object.keys(rawVentas).length > 0) {
        Object.keys(rawVentas).forEach(vKey => {
          const venta = rawVentas[vKey];
          if (!venta || venta.estado === 'Anulada') return;
          const facturaNum = venta.numero_factura || vKey;
          const fechaVenta = venta.fecha || new Date().toISOString();
          const sucursalVenta = venta.id_sucursal || venta.sucursal || 'SUC-01';
          const usuarioVenta = venta.cajero || venta.usuario || 'Caja POS';

          if (Array.isArray(venta.items)) {
            venta.items.forEach(item => {
              if (item.type !== 'servicio') {
                const pId = item.id_producto || item.id;
                const keyRefCheck = `${facturaNum}_${pId}`;

                if (!refRegistradas.has(keyRefCheck)) {
                  // Nombre limpio
                  const pName = item.name || item.nombre || prodsMap[pId]?.name || `Producto ${pId}`;

                  const reconciledMov = {
                    id: `ventas_${vKey}_${pId}`,
                    fecha: fechaVenta,
                    id_sucursal: sucursalVenta,
                    id_producto: pId,
                    nombre_producto: pName,
                    tipo_movimiento: 'Salida por Venta',
                    isEntrada: false,
                    cantidad: Math.abs(Number(item.cantidad || item.qty || 1)),
                    id_referencia: facturaNum,
                    stock_anterior: null,
                    stock_nuevo: null,
                    usuario: usuarioVenta
                  };

                  allMovs.push(reconciledMov);
                  refRegistradas.add(keyRefCheck);

                  // Auto-sincronizar en segundo plano hacia la colección raíz kardex en Firebase
                  try {
                    const newKRef = push(ref(rtdb, 'kardex'));
                    set(newKRef, {
                      fecha: fechaVenta,
                      id_sucursal: sucursalVenta,
                      id_producto: pId,
                      nombre_producto: pName,
                      tipo_movimiento: 'Salida por Venta',
                      cantidad: Math.abs(Number(item.cantidad || item.qty || 1)),
                      id_referencia: facturaNum,
                      usuario: usuarioVenta
                    });
                  } catch (e) {}
                }
              }
            });
          }
        });
      }

      // Ordenar cronológicamente descendente (lo más reciente primero)
      allMovs.sort((a, b) => new Date(b.fecha || 0) - new Date(a.fecha || 0));
      setMovimientos(allMovs);
      setLoading(false);
    };

    const safetyTimer = setTimeout(() => setLoading(false), 3000);

    const unsubKardex = onValue(kardexRef, (snapshot) => {
      rawKardex = snapshot.exists() ? snapshot.val() : {};
      processAll();
    }, () => setLoading(false));

    const unsubVentas = onValue(ventasRef, (snapshot) => {
      rawVentas = snapshot.exists() ? snapshot.val() : {};
      processAll();
    }, () => setLoading(false));

    return () => {
      clearTimeout(safetyTimer);
      unsubSuc();
      unsubProd();
      unsubKardex();
      unsubVentas();
    };
  }, []);

  const getCodigoVisible = (mov) =>
    productos[mov.id_producto]?.codigo_visible || mov.codigo_visible || mov.id_producto || 'N/A';

  const dateFilterParams = {
    periodo: filtroPeriodo,
    fechaEspecifica,
    fechaDesde,
    fechaHasta
  };

  // Filtros interactivos
  const filtered = movimientos.filter(m => {
    // Filtro por sucursal
    if (filtroSucursal !== 'Todas' && m.id_sucursal !== filtroSucursal) return false;

    // Filtro por fecha / período
    if (!matchesDateFilter(m.fecha, dateFilterParams)) return false;

    // Filtro por tipo
    if (filtroTipo === 'Entradas' && !m.isEntrada) return false;
    if (filtroTipo === 'Salidas' && m.isEntrada) return false;
    if (filtroTipo === 'Ventas' && !m.tipo_movimiento.toLowerCase().includes('venta')) return false;
    if (filtroTipo === 'Compras' && !m.tipo_movimiento.toLowerCase().includes('compra')) return false;
    if (filtroTipo === 'Traspasos' && !m.tipo_movimiento.toLowerCase().includes('traspaso')) return false;
    if (filtroTipo === 'Ajustes' && !m.tipo_movimiento.toLowerCase().includes('ajuste')) return false;

    // Filtro por texto
    if (!search.trim()) return true;
    const s = search.toLowerCase();
    return (
      (m.nombre_producto || '').toLowerCase().includes(s) ||
      getCodigoVisible(m).toLowerCase().includes(s) ||
      (m.id_producto || '').toLowerCase().includes(s) ||
      (m.id_referencia || '').toLowerCase().includes(s) ||
      (m.usuario || '').toLowerCase().includes(s)
    );
  });

  const totalMovimientos = filtered.length;
  const totalEntradas = filtered.filter(m => m.isEntrada).length;
  const totalSalidas = filtered.filter(m => !m.isEntrada).length;
  const unidadesEntradas = filtered
    .filter(m => m.isEntrada)
    .reduce((acc, m) => acc + (Number(m.cantidad) || 0), 0);
  const unidadesSalidas = filtered
    .filter(m => !m.isEntrada)
    .reduce((acc, m) => acc + (Number(m.cantidad) || 0), 0);

  const selectedSuc = filtroSucursal !== 'Todas' ? sucursalesMap[filtroSucursal] : null;
  const branchScopeLabel = filtroSucursal === 'Todas'
    ? 'Todas las sucursales'
    : `[${selectedSuc?.codigo_visible || filtroSucursal}] ${selectedSuc?.short || selectedSuc?.nombre || filtroSucursal}`;
  const scopeLabel = `${branchScopeLabel} • ${getPeriodLabel(dateFilterParams)}`;

  return (
    <div className="space-y-6 animate-in fade-in duration-500 max-w-7xl mx-auto pb-12">
      
      {/* HEADER */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h1 className="text-2xl font-black text-gray-800 flex items-center gap-2">
            <Activity className="text-purple-600" /> 
            Kardex de Inventario (Movimientos)
          </h1>
          <p className="text-gray-500 text-sm">
            Auditoría en tiempo real de entradas por compras, salidas por facturación en caja y ajustes de inventario.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs font-bold text-gray-500 bg-white border border-gray-200 px-3 py-1.5 rounded-xl shadow-xs">
            Mostrando: <strong className="text-purple-700">{totalMovimientos}</strong>
            {totalMovimientos !== movimientos.length && (
              <span className="text-gray-400 font-medium"> de {movimientos.length}</span>
            )}
          </span>
        </div>
      </div>

      {/* TARJETAS RESUMEN DE ACTIVIDAD */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white p-5 rounded-2xl border border-gray-100 shadow-sm flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-bold text-gray-400 uppercase">Movimientos Totales</p>
            <h3 className="text-2xl font-black text-gray-800 mt-1">{totalMovimientos}</h3>
            <p className="text-[11px] text-gray-400 mt-0.5 truncate" title={scopeLabel}>{scopeLabel}</p>
          </div>
          <div className="p-3 bg-purple-50 text-purple-600 rounded-xl shrink-0">
            <Activity size={22} />
          </div>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-gray-100 shadow-sm flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-bold text-gray-400 uppercase">Salidas (Ventas / Despachos)</p>
            <h3 className="text-2xl font-black text-red-600 mt-1">{totalSalidas}</h3>
            <p className="text-[11px] text-gray-400 mt-0.5 truncate">{Number(unidadesSalidas.toFixed(2))} unid. salidas</p>
          </div>
          <div className="p-3 bg-red-50 text-red-600 rounded-xl shrink-0">
            <ArrowUpRight size={22} />
          </div>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-gray-100 shadow-sm flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-bold text-gray-400 uppercase">Entradas (Compras / Ingresos)</p>
            <h3 className="text-2xl font-black text-green-600 mt-1">{totalEntradas}</h3>
            <p className="text-[11px] text-gray-400 mt-0.5 truncate">{Number(unidadesEntradas.toFixed(2))} unid. ingresadas</p>
          </div>
          <div className="p-3 bg-green-50 text-green-600 rounded-xl shrink-0">
            <ArrowDownRight size={22} />
          </div>
        </div>
      </div>

      {/* CONTENEDOR DE TABLA CON FILTROS */}
      <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
        
        {/* BARRA DE FILTROS */}
        <div className="p-4 border-b border-gray-100 bg-gray-50/50 flex flex-col md:flex-row justify-between items-center gap-3">
          <div className="relative w-full md:w-96">
            <input 
              type="text" 
              placeholder="Buscar por producto, código (P-0001), factura o usuario..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-10 pr-4 py-2.5 border border-gray-200 rounded-xl text-sm outline-none focus:border-purple-500 focus:ring-2 focus:ring-purple-200 bg-white"
            />
            <Search size={16} className="absolute left-3 top-3.5 text-gray-400" />
            {search && (
              <button 
                onClick={() => setSearch('')}
                className="absolute right-3 top-3 text-xs font-bold text-gray-400 hover:text-gray-600"
              >
                &times;
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5 w-full md:w-auto justify-end">
            <select
              value={filtroSucursal}
              onChange={(e) => setFiltroSucursal(e.target.value)}
              className="border border-gray-200 p-2 rounded-xl text-xs font-bold text-gray-700 bg-white outline-none focus:ring-2 focus:ring-purple-400"
            >
              <option value="Todas">Todas las Sucursales</option>
              {Object.keys(sucursalesMap).map(sucId => {
                const s = sucursalesMap[sucId];
                return (
                  <option key={sucId} value={sucId}>
                    [{s.codigo_visible || sucId}] {s.nombre || s.short || sucId}
                  </option>
                );
              })}
            </select>

            <select
              value={filtroTipo}
              onChange={(e) => setFiltroTipo(e.target.value)}
              className="border border-gray-200 p-2 rounded-xl text-xs font-bold text-gray-700 bg-white outline-none focus:ring-2 focus:ring-purple-400"
            >
              <option value="Todos">Todos los Movimientos</option>
              <option value="Ventas">Solo Ventas (Salidas)</option>
              <option value="Compras">Solo Compras (Entradas)</option>
              <option value="Traspasos">Solo Traspasos entre Sucursales</option>
              <option value="Ajustes">Solo Ajustes de Inventario</option>
            </select>

            <select
              value={filtroPeriodo}
              onChange={(e) => setFiltroPeriodo(e.target.value)}
              className="border border-gray-200 p-2 rounded-xl text-xs font-bold text-gray-700 bg-white outline-none focus:ring-2 focus:ring-purple-400"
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

            {filtroPeriodo === 'fecha' && (
              <input
                type="date"
                value={fechaEspecifica}
                onChange={(e) => setFechaEspecifica(e.target.value)}
                className="border border-gray-200 p-2 rounded-xl text-xs font-bold text-gray-700 bg-white outline-none"
              />
            )}

            {filtroPeriodo === 'rango' && (
              <div className="flex items-center gap-1.5">
                <input
                  type="date"
                  value={fechaDesde}
                  onChange={(e) => setFechaDesde(e.target.value)}
                  className="border border-gray-200 p-2 rounded-xl text-xs font-bold text-gray-700 bg-white outline-none"
                />
                <span className="text-xs font-bold text-gray-400">a</span>
                <input
                  type="date"
                  value={fechaHasta}
                  onChange={(e) => setFechaHasta(e.target.value)}
                  className="border border-gray-200 p-2 rounded-xl text-xs font-bold text-gray-700 bg-white outline-none"
                />
              </div>
            )}
          </div>
        </div>

        {/* TABLA PRINCIPAL */}
        <div className="max-h-[68vh] overflow-x-auto overflow-y-auto custom-scrollbar">
          <table className="w-full text-left text-sm whitespace-nowrap">
            <thead className="sticky top-0 z-10 bg-gray-50 text-gray-600 font-bold border-b border-gray-100">
              <tr>
                <th className="px-3 py-3">Fecha y Hora</th>
                <th className="px-3 py-3">Tipo Movimiento</th>
                <th className="px-3 py-3">Producto Afectado</th>
                <th className="px-3 py-3 text-center">Cant.</th>
                <th className="px-3 py-3">Referencia / Factura</th>
                <th className="px-3 py-3">Sucursal</th>
                <th className="px-3 py-3">Usuario</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading ? (
                <tr>
                  <td colSpan="7" className="p-10 text-center text-gray-400 font-medium">
                    Cargando movimientos de inventario...
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan="7" className="p-12 text-center text-gray-400">
                    <Activity className="mx-auto mb-2 opacity-40" size={32} />
                    <p className="font-bold text-gray-600 text-sm">No se encontraron movimientos registrados</p>
                    <p className="text-xs text-gray-400 mt-0.5">
                      {search ? 'Intenta cambiar los términos de búsqueda o filtros.' : 'Los movimientos de ventas y compras aparecerán aquí automáticamente.'}
                    </p>
                  </td>
                </tr>
              ) : (
                filtered.map(mov => {
                  const date = new Date(mov.fecha);
                  const isEntrada = mov.isEntrada;
                  
                  return (
                    <tr key={mov.id} className="hover:bg-gray-50/70 transition-colors">
                      <td className="px-3 py-3 text-gray-700 text-xs">
                        <div className="font-bold text-gray-800">{date.toLocaleDateString()}</div>
                        <div className="text-[11px] text-gray-400">{date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</div>
                      </td>

                      <td className="px-3 py-3">
                        <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-bold text-xs ${
                          mov.tipo_movimiento.toLowerCase().includes('traspaso')
                            ? 'bg-purple-100 text-purple-900 border border-purple-200'
                            : isEntrada 
                              ? 'bg-green-100 text-green-800 border border-green-200' 
                              : 'bg-red-50 text-red-700 border border-red-200'
                        }`}>
                          {mov.tipo_movimiento.toLowerCase().includes('traspaso') 
                            ? <ArrowRightLeft size={13} className="text-purple-700" />
                            : (isEntrada ? <ArrowDownRight size={13} /> : <ArrowUpRight size={13} />)
                          }
                          {mov.tipo_movimiento}
                        </span>
                      </td>

                      <td className="px-3 py-3 whitespace-normal min-w-[200px] max-w-[280px]">
                        <div className="font-bold text-gray-800 text-sm leading-snug">{mov.nombre_producto}</div>
                        <span className="font-mono text-[11px] text-gray-500 bg-gray-100 px-1.5 py-0.5 rounded inline-block mt-0.5">
                          {getCodigoVisible(mov)}
                        </span>
                      </td>

                      <td className="px-3 py-3 text-center">
                        <span className={`font-black text-sm px-2.5 py-1 rounded-lg ${
                          isEntrada ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-600'
                        }`}>
                          {isEntrada ? '+' : '-'}{mov.cantidad}
                        </span>
                      </td>

                      <td className="px-3 py-3 font-mono text-gray-700 font-bold text-xs">
                        <span className="bg-blue-50 text-blue-800 border border-blue-200 px-2.5 py-1 rounded-lg inline-block">
                          {mov.id_referencia}
                        </span>
                      </td>

                      <td className="px-3 py-3 text-gray-600 whitespace-nowrap">
                        <span
                          className="bg-slate-100 text-slate-700 border border-slate-200 font-bold px-2 py-0.5 rounded text-xs uppercase"
                          title={sucursalesMap[mov.id_sucursal]?.nombre || mov.id_sucursal}
                        >
                          {sucursalesMap[mov.id_sucursal]?.codigo_visible || sucursalesMap[mov.id_sucursal]?.short || mov.id_sucursal}
                        </span>
                      </td>

                      <td className="px-3 py-3 text-gray-500 text-xs font-medium">
                        {mov.usuario || 'Cajero POS'}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
