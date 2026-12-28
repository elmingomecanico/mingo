import React, { useState, useEffect, useMemo } from 'react';
import {
  ShoppingBag, TrendingUp, AlertTriangle, Wallet, CreditCard, Activity, ArrowRight, Building2, Calendar
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { ref, onValue } from 'firebase/database';
import { rtdb } from '../firebase';
import { useAuth } from '../context/AuthContext';
import {
  getLocalDateKey, getOffsetDateKey, getDocBranch, matchesDateFilter, getPeriodLabel, getSaleBreakdown, formatSucursalLabel
} from '../utils/dateUtils';

export default function Home() {
  const { user, sucursalActiva } = useAuth();
  const [sucursalesList, setSucursalesList] = useState([]);
  const [filtroSucursal, setFiltroSucursal] = useState(
    () => sucursalActiva || user?.id_sucursal || 'Todas'
  );
  const [filtroPeriodo, setFiltroPeriodo] = useState('hoy'); // 'hoy' | 'ayer' | 'fecha' | 'rango' | 'semana' | 'mes' | 'año' | 'todo'
  const [fechaEspecifica, setFechaEspecifica] = useState(() => getLocalDateKey());
  const [fechaDesde, setFechaDesde] = useState(() => getOffsetDateKey(-6));
  const [fechaHasta, setFechaHasta] = useState(() => getLocalDateKey());

  const [ventasList, setVentasList] = useState([]);
  const [productosList, setProductosList] = useState([]);
  const [allInventory, setAllInventory] = useState({});
  const [cxcList, setCxcList] = useState([]);
  const [cxpList, setCxpList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [hasConnectionIssue, setHasConnectionIssue] = useState(false);

  // Sincronizar con la sucursal activa elegida en la barra lateral
  useEffect(() => {
    if (sucursalActiva) {
      setFiltroSucursal(sucursalActiva);
    }
  }, [sucursalActiva]);

  useEffect(() => {
    const safetyTimeout = setTimeout(() => {
      setLoading(false);
    }, 2500);

    const handleError = (source, err) => {
      console.warn(`[Dashboard] Advertencia al sincronizar ${source}:`, err?.message || err);
      setHasConnectionIssue(true);
      setLoading(false);
    };

    const sucRef = ref(rtdb, 'configuracion/sucursales');
    const unsubSuc = onValue(sucRef, (snapshot) => {
      if (snapshot.exists()) {
        const val = snapshot.val();
        setSucursalesList(Object.keys(val).map((k) => ({ id: k, ...val[k] })));
      } else {
        setSucursalesList([]);
      }
    }, (err) => handleError('sucursales', err));

    const ventasRef = ref(rtdb, 'ventas');
    const unsubVentas = onValue(ventasRef, (snapshot) => {
      if (snapshot.exists()) {
        const val = snapshot.val();
        setVentasList(Object.keys(val).map((k) => ({ id: k, ...val[k] })));
      } else {
        setVentasList([]);
      }
    }, (err) => handleError('ventas', err));

    const prodRef = ref(rtdb, 'productos');
    const unsubProd = onValue(prodRef, (snapshot) => {
      if (snapshot.exists()) {
        const val = snapshot.val();
        setProductosList(Object.keys(val).map((k) => ({ id: k, ...val[k] })));
      } else {
        setProductosList([]);
      }
    }, (err) => handleError('productos', err));

    const invRef = ref(rtdb, 'inventario');
    const unsubInv = onValue(invRef, (snapshot) => {
      if (snapshot.exists()) {
        setAllInventory(snapshot.val() || {});
      } else {
        setAllInventory({});
      }
    }, (err) => handleError('inventario', err));

    const cxcRef = ref(rtdb, 'cxc');
    const unsubCxC = onValue(cxcRef, (snapshot) => {
      if (snapshot.exists()) {
        const val = snapshot.val();
        setCxcList(Object.keys(val).map((k) => ({ id: k, ...val[k] })));
      } else {
        setCxcList([]);
      }
    }, (err) => handleError('cxc', err));

    const cxpRef = ref(rtdb, 'cxp');
    const unsubCxP = onValue(cxpRef, (snapshot) => {
      if (snapshot.exists()) {
        const val = snapshot.val();
        setCxpList(Object.keys(val).map((k) => ({ id: k, ...val[k] })));
      } else {
        setCxpList([]);
      }
      setLoading(false);
    }, (err) => handleError('cxp', err));

    return () => {
      clearTimeout(safetyTimeout);
      unsubSuc();
      unsubVentas();
      unsubProd();
      unsubInv();
      unsubCxC();
      unsubCxP();
    };
  }, []);

  const dateFilterParams = useMemo(() => ({
    periodo: filtroPeriodo,
    fechaEspecifica,
    fechaDesde,
    fechaHasta
  }), [filtroPeriodo, fechaEspecifica, fechaDesde, fechaHasta]);

  const ventasHoyStats = useMemo(() => {
    let count = 0;
    let monto = 0;
    let repuestos = 0;
    let servicios = 0;

    ventasList.forEach((venta) => {
      if (!venta || venta.estado === 'Anulada') return;
      if (!matchesDateFilter(venta.fecha, dateFilterParams)) return;
      if (filtroSucursal !== 'Todas' && getDocBranch(venta) !== filtroSucursal) return;

      const breakdown = getSaleBreakdown(venta);
      count += 1;
      monto += Number(venta.total || 0);
      repuestos += breakdown.productos;
      servicios += breakdown.serviciosTotal;
    });

    return { count, monto, repuestos, servicios };
  }, [ventasList, dateFilterParams, filtroSucursal]);

  const cxcStats = useMemo(() => {
    let count = 0;
    let total = 0;
    cxcList.forEach((doc) => {
      if (doc?.estado !== 'Pendiente') return;
      if (filtroSucursal !== 'Todas' && getDocBranch(doc) !== filtroSucursal) return;
      count += 1;
      total += Number(doc.saldo_pendiente || 0);
    });
    return { count, total };
  }, [cxcList, filtroSucursal]);

  const cxpStats = useMemo(() => {
    let count = 0;
    let total = 0;
    cxpList.forEach((doc) => {
      if (doc?.estado !== 'Pendiente') return;
      if (filtroSucursal !== 'Todas' && getDocBranch(doc) !== filtroSucursal) return;
      count += 1;
      total += Number(doc.saldo_pendiente || 0);
    });
    return { count, total };
  }, [cxpList, filtroSucursal]);

  const targetBranchIds = useMemo(() => {
    if (filtroSucursal !== 'Todas') return [filtroSucursal];
    if (sucursalesList.length > 0) return sucursalesList.map((s) => s.id);
    return Object.keys(allInventory);
  }, [filtroSucursal, sucursalesList, allInventory]);

  const alertasStock = useMemo(() => {
    const alertas = [];
    if (productosList.length === 0) return alertas;

    targetBranchIds.forEach((branchId) => {
      const branchInv = allInventory[branchId] || {};
      productosList.forEach((prod) => {
        const inv = branchInv[prod.id];
        if (!inv) return;
        const stockActual = Number(inv.stock_actual || 0);
        const stockMinimo = Number(inv.stock_minimo || 0);
        if (stockActual <= stockMinimo) {
          alertas.push({
            ...prod,
            stock_actual: stockActual,
            stock_minimo: stockMinimo,
            sucursalId: branchId,
            alertKey: `${branchId}_${prod.id}`
          });
        }
      });
    });

    alertas.sort((a, b) => a.stock_actual - b.stock_actual);
    return alertas;
  }, [productosList, allInventory, targetBranchIds]);

  const branchSummaries = useMemo(() => {
    const ids = sucursalesList.length > 0
      ? sucursalesList.map((s) => s.id)
      : Object.keys(allInventory);

    return ids.map((id) => {
      let ventasCount = 0;
      let ventasMonto = 0;
      let repuestos = 0;
      let servicios = 0;

      ventasList.forEach((v) => {
        if (!v || v.estado === 'Anulada') return;
        if (!matchesDateFilter(v.fecha, dateFilterParams)) return;
        if (getDocBranch(v) !== id) return;
        const b = getSaleBreakdown(v);
        ventasCount += 1;
        ventasMonto += Number(v.total || 0);
        repuestos += b.productos;
        servicios += b.serviciosTotal;
      });

      const cxcPendiente = cxcList
        .filter((d) => d?.estado === 'Pendiente' && getDocBranch(d) === id)
        .reduce((acc, d) => acc + Number(d.saldo_pendiente || 0), 0);

      const branchInv = allInventory[id] || {};
      let alertasCount = 0;
      productosList.forEach((prod) => {
        const inv = branchInv[prod.id];
        if (inv && Number(inv.stock_actual || 0) <= Number(inv.stock_minimo || 0)) {
          alertasCount += 1;
        }
      });

      return {
        id,
        label: formatSucursalLabel(id, sucursalesList),
        ventasCount,
        ventasMonto,
        repuestos,
        servicios,
        cxcPendiente,
        alertasCount
      };
    });
  }, [sucursalesList, allInventory, ventasList, cxcList, productosList, dateFilterParams]);

  const getBranchShortBadge = (branchId) => {
    const found = sucursalesList.find((s) => s.id === branchId);
    if (!found) return branchId;
    return found.codigo_visible || found.short || found.nombre || branchId;
  };

  const firstName = user?.nombre_completo?.split(' ')[0] || 'Usuario';
  const scopeLabel = formatSucursalLabel(filtroSucursal, sucursalesList);
  const periodLabel = getPeriodLabel(dateFilterParams);

  const stats = [
    {
      label: `Ventas (${periodLabel})`,
      value: `C$ ${ventasHoyStats.monto.toFixed(2)}`,
      sub: `${ventasHoyStats.count} facturas emitidas`,
      extra: ventasHoyStats.monto > 0
        ? `Repuestos: C$ ${ventasHoyStats.repuestos.toFixed(2)} • Servicios: C$ ${ventasHoyStats.servicios.toFixed(2)}`
        : null,
      icon: <TrendingUp size={24} className="text-emerald-500" />,
      color: 'bg-emerald-50'
    },
    {
      label: 'Cuentas por Cobrar',
      value: `C$ ${cxcStats.total.toFixed(2)}`,
      sub: `${cxcStats.count} ${cxcStats.count === 1 ? 'cuenta pendiente' : 'cuentas pendientes'}`,
      icon: <Wallet size={24} className="text-blue-500" />,
      color: 'bg-blue-50'
    },
    {
      label: 'Cuentas por Pagar',
      value: `C$ ${cxpStats.total.toFixed(2)}`,
      sub: `${cxpStats.count} ${cxpStats.count === 1 ? 'factura por pagar' : 'facturas por pagar'}`,
      icon: <CreditCard size={24} className="text-purple-500" />,
      color: 'bg-purple-50'
    },
    {
      label: 'Alertas de Stock',
      value: alertasStock.length,
      sub: filtroSucursal === 'Todas'
        ? 'Alertas en todas las sucursales'
        : 'Productos agotándose en sucursal',
      icon: <AlertTriangle size={24} className="text-red-500" />,
      color: 'bg-red-50'
    }
  ];

  if (loading) {
    return (
      <div className="p-12 flex flex-col items-center justify-center space-y-4 text-center min-h-[300px]">
        <div className="w-10 h-10 border-4 border-blue-600 border-t-transparent rounded-full animate-spin"></div>
        <div>
          <p className="text-sm font-bold text-gray-700">Sincronizando métricas con Firebase...</p>
          <p className="text-xs text-gray-400 mt-1">Conectando con la base de datos en tiempo real</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3.5 animate-in fade-in duration-300">

      {/* Header compacto con Selector de Sucursal y Período */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5">
        <div className="min-w-0">
          <h1 className="text-lg sm:text-xl font-black text-gray-800 tracking-tight leading-tight">
            Hola, {firstName} 👋
            <span className="ml-2 text-xs font-medium text-gray-500">
              {filtroSucursal === 'Todas' ? 'Consolidado' : scopeLabel} · <strong className="text-blue-700">{periodLabel}</strong>
            </span>
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 bg-white border border-gray-200 rounded-xl p-1.5 shadow-xs">
          <Building2 size={14} className="text-blue-600 ml-1 shrink-0" />
          <select
            value={filtroSucursal}
            onChange={(e) => setFiltroSucursal(e.target.value)}
            aria-label="Filtrar dashboard por sucursal"
            className="bg-blue-50/70 border border-blue-200 text-blue-950 font-bold text-xs rounded-lg px-2 py-1.5 outline-none focus:ring-2 focus:ring-blue-500 cursor-pointer"
          >
            <option value="Todas">Todas las Sucursales</option>
            {sucursalesList.map((s) => (
              <option key={s.id} value={s.id}>
                {formatSucursalLabel(s.id, sucursalesList)}
              </option>
            ))}
          </select>

          <Calendar size={14} className="text-emerald-600 ml-1 shrink-0" />
          <select
            value={filtroPeriodo}
            onChange={(e) => setFiltroPeriodo(e.target.value)}
            aria-label="Filtrar dashboard por período"
            className="bg-gray-50 border border-gray-200 text-gray-700 font-bold text-xs rounded-lg px-2 py-1.5 outline-none focus:ring-2 focus:ring-blue-500 cursor-pointer"
          >
            <option value="hoy">Hoy ({getLocalDateKey()})</option>
            <option value="ayer">Ayer ({getOffsetDateKey(-1)})</option>
            <option value="fecha">Fecha Específica</option>
            <option value="rango">Rango Desde - Hasta</option>
            <option value="semana">Últimos 7 días</option>
            <option value="mes">Este Mes</option>
            <option value="año">Este Año</option>
            <option value="todo">Todo el Histórico</option>
          </select>

          {filtroPeriodo === 'fecha' && (
            <input
              type="date"
              value={fechaEspecifica}
              onChange={(e) => setFechaEspecifica(e.target.value)}
              className="border border-gray-200 bg-gray-50 px-2 py-1.5 rounded-lg text-xs font-bold text-gray-700 outline-none"
            />
          )}

          {filtroPeriodo === 'rango' && (
            <div className="flex items-center gap-1">
              <input
                type="date"
                value={fechaDesde}
                onChange={(e) => setFechaDesde(e.target.value)}
                title="Fecha desde"
                className="border border-gray-200 bg-gray-50 px-2 py-1.5 rounded-lg text-xs font-bold text-gray-700 outline-none"
              />
              <span className="text-xs font-bold text-gray-400">a</span>
              <input
                type="date"
                value={fechaHasta}
                onChange={(e) => setFechaHasta(e.target.value)}
                title="Fecha hasta"
                className="border border-gray-200 bg-gray-50 px-2 py-1.5 rounded-lg text-xs font-bold text-gray-700 outline-none"
              />
            </div>
          )}

          {filtroSucursal !== 'Todas' && (
            <button
              type="button"
              onClick={() => setFiltroSucursal('Todas')}
              className="text-xs font-bold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 px-2.5 py-1.5 rounded-lg transition-colors cursor-pointer"
            >
              Ver Todas
            </button>
          )}
        </div>
      </div>

      {hasConnectionIssue && (
        <div className="bg-amber-50 border border-amber-200 text-amber-800 px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-2">
          <AlertTriangle size={14} className="shrink-0" />
          <span>Algunas métricas tuvieron retraso al sincronizar. Verifica tu conexión si notas algún dato incompleto.</span>
        </div>
      )}

      {/* Stats Grid compacto */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
        {stats.map((stat, i) => (
          <div key={i} className="bg-white rounded-xl p-3 sm:p-3.5 shadow-xs border border-gray-200 flex flex-col justify-between gap-1.5 hover:shadow-sm transition-shadow relative overflow-hidden group">
            <div className="flex items-center justify-between gap-2">
              <p className="text-gray-500 font-bold text-[10px] sm:text-xs uppercase tracking-wider truncate">{stat.label}</p>
              <div className={`w-8 h-8 sm:w-9 sm:h-9 rounded-lg flex items-center justify-center shrink-0 ${stat.color}`}>
                {stat.icon}
              </div>
            </div>
            <div>
              <h3 className="text-lg sm:text-xl font-black text-gray-800 break-words leading-tight font-mono">{stat.value}</h3>
              <p className="text-[11px] text-gray-400 mt-0.5 font-medium truncate">{stat.sub}</p>
              {stat.extra && (
                <p className="text-[10px] text-emerald-700 font-semibold mt-0.5 truncate">{stat.extra}</p>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Comparativo Rápido por Sucursal en vista Consolidada */}
      {filtroSucursal === 'Todas' && branchSummaries.length > 1 && (
        <div className="bg-white rounded-xl p-3 sm:p-3.5 shadow-xs border border-gray-200 space-y-2.5">
          <div className="flex items-center justify-between">
            <h2 className="text-xs sm:text-sm font-black text-gray-800 flex items-center gap-1.5">
              <Building2 size={15} className="text-blue-600" />
              Resumen por Sucursal ({periodLabel})
            </h2>
            <span className="text-[11px] text-gray-400 font-medium">Clic en una sede para filtrar</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {branchSummaries.map((b) => (
              <button
                key={b.id}
                type="button"
                onClick={() => setFiltroSucursal(b.id)}
                className="text-left bg-gray-50/70 hover:bg-blue-50/60 border border-gray-200 hover:border-blue-300 rounded-xl p-3 transition-all cursor-pointer space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-xs text-gray-800 truncate" title={b.label}>{b.label}</span>
                  <span className="text-[10px] font-bold bg-emerald-100 text-emerald-800 px-1.5 py-0.5 rounded-full shrink-0">
                    {b.ventasCount} fact.
                  </span>
                </div>
                <div className="text-lg font-black text-gray-900 font-mono leading-tight">C$ {b.ventasMonto.toFixed(2)}</div>
                <div className="text-[10px] text-gray-500 flex flex-wrap gap-x-3 gap-y-0.5">
                  <span>Repuestos: <strong className="text-gray-700 font-mono">C$ {b.repuestos.toFixed(2)}</strong></span>
                  <span>Servicios: <strong className="text-gray-700 font-mono">C$ {b.servicios.toFixed(2)}</strong></span>
                </div>
                <div className="pt-1.5 border-t border-gray-200/70 flex items-center justify-between text-[10px]">
                  <span className="text-blue-700 font-semibold font-mono">CxC: C$ {b.cxcPendiente.toFixed(2)}</span>
                  <span className={`font-bold ${b.alertasCount > 0 ? 'text-red-600' : 'text-emerald-600'}`}>
                    {b.alertasCount} alertas stock
                  </span>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">

        {/* Productos Agotándose */}
        <div className="lg:col-span-2 bg-white rounded-xl p-3.5 shadow-xs border border-gray-200">
          <div className="flex justify-between items-center mb-3">
            <h2 className="text-xs sm:text-sm font-black text-gray-800 flex items-center gap-1.5">
              <AlertTriangle className="text-red-500" size={16} /> Productos por Agotarse
            </h2>
            <Link to="/compras" className="text-xs font-bold text-blue-600 hover:text-blue-800 flex items-center gap-1">
              Ver Sugerencias <ArrowRight size={13} />
            </Link>
          </div>

          <div className="overflow-x-auto custom-scrollbar">
            {alertasStock.length === 0 ? (
              <p className="text-center text-gray-500 py-8 bg-gray-50 rounded-xl">Inventario saludable. No hay alertas.</p>
            ) : (
              <>
                <table className="w-full text-left text-sm">
                  <thead className="text-gray-400 border-b border-gray-100">
                    <tr>
                      <th className="pb-3 font-medium">Producto</th>
                      {filtroSucursal === 'Todas' && (
                        <th className="pb-3 font-medium text-center">Sucursal</th>
                      )}
                      <th className="pb-3 font-medium text-center">Stock Actual</th>
                      <th className="pb-3 font-medium text-center">Mínimo Permitido</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {alertasStock.slice(0, 8).map((item) => (
                      <tr key={item.alertKey}>
                        <td className="py-3 pr-3">
                          <div className="font-bold text-gray-700">{item.name}</div>
                          {item.codigo_visible && (
                            <span className="font-mono text-[11px] text-gray-400 bg-gray-100 px-1.5 py-0.5 rounded inline-block mt-0.5">
                              {item.codigo_visible}
                            </span>
                          )}
                        </td>
                        {filtroSucursal === 'Todas' && (
                          <td className="py-3 text-center">
                            <span className="bg-blue-50 text-blue-700 border border-blue-100 font-bold text-[11px] px-2 py-0.5 rounded-full">
                              {getBranchShortBadge(item.sucursalId)}
                            </span>
                          </td>
                        )}
                        <td className="py-3 text-center">
                          <span className="bg-red-100 text-red-700 font-bold px-2 py-1 rounded">{item.stock_actual}</span>
                        </td>
                        <td className="py-3 text-center text-gray-500">{item.stock_minimo}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {alertasStock.length > 8 && (
                  <p className="text-xs text-gray-400 font-medium mt-3 text-right">
                    Mostrando 8 de {alertasStock.length} alertas
                  </p>
                )}
              </>
            )}
          </div>
        </div>

        {/* Acciones Rápidas */}
        <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100">
          <h2 className="text-lg font-black text-gray-800 mb-6">Acciones Rápidas</h2>
          <div className="flex flex-col gap-3">
            <Link to="/pos" className="bg-blue-50 hover:bg-blue-100 text-blue-700 p-4 rounded-xl font-bold flex items-center gap-3 transition-colors">
              <ShoppingBag size={20} />
              Nueva Venta (POS)
            </Link>
            <Link to="/compras" className="bg-purple-50 hover:bg-purple-100 text-purple-700 p-4 rounded-xl font-bold flex items-center gap-3 transition-colors">
              <Activity size={20} />
              Ingresar Compra
            </Link>
            <Link to="/cxc" className="bg-emerald-50 hover:bg-emerald-100 text-emerald-700 p-4 rounded-xl font-bold flex items-center gap-3 transition-colors">
              <Wallet size={20} />
              Cobrar a Clientes
            </Link>
          </div>
        </div>

      </div>
    </div>
  );
}
