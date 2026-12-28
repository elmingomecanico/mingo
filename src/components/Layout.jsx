import React, { useState, useEffect, useMemo } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ref, onValue } from 'firebase/database';
import { rtdb } from '../firebase';
import {
  Home, ShoppingCart, Package, BarChart2, Settings, LogOut, Activity, Users,
  Wallet, Menu, X, ShieldCheck, Truck, Wrench, ShoppingBag, UserCheck, Landmark,
  Globe, Clock, Info, PanelLeftClose, PanelLeftOpen, ArrowRightLeft, Receipt,
  Sliders, MapPin, CreditCard, CalendarDays, HandCoins, Store, ChevronDown, ChevronRight
} from 'lucide-react';
import { Toaster } from 'react-hot-toast';
import { useAuth } from '../context/AuthContext';
import { APP_INFO } from '../config/appConfig';
import logoIcon from '../assets/logo-icon.jpg';
import FirebaseHealthBanner from './FirebaseHealthBanner';
import SucursalGate from './SucursalGate';
import TableScrollDock from './TableScrollDock';
import { getDefaultRouteForUser } from '../utils/routePermissions';

const isMenuItemActive = (item, pathname, currentTab) => {
  const [itemPath, itemQuery] = item.path.split('?');
  if (pathname !== itemPath) return false;

  const targetTab = itemQuery ? new URLSearchParams(itemQuery).get('tab') : null;

  if (Array.isArray(item.matchTabs)) {
    if (!currentTab) return Boolean(item.defaultTab || item.matchTabs.includes(null));
    return item.matchTabs.includes(currentTab);
  }
  if (Array.isArray(item.excludeTabs)) {
    return !item.excludeTabs.includes(currentTab);
  }
  if (targetTab) {
    if (!currentTab && item.defaultTab) return true;
    return currentTab === targetTab;
  }
  return true;
};

export default function Layout({ children }) {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, logout, sucursalActiva } = useAuth();
  const [cambiandoSucursal, setCambiandoSucursal] = useState(false);
  const [sucursalesNombres, setSucursalesNombres] = useState({});
  const [isMobileMenuOpen, setIsMobileMenuOpen] = React.useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return localStorage.getItem('erp_sidebar_collapsed') === '1';
    } catch {
      return false;
    }
  });
  const [pendingDeliveriesCount, setPendingDeliveriesCount] = useState(0);
  const mainScrollRef = React.useRef(null);

  const isAdminOrSuper = user?.rol === 'SuperAdmin' || user?.rol === 'Administrador';
  const currentTab = useMemo(() => new URLSearchParams(location.search).get('tab'), [location.search]);

  const toggleSidebarCollapsed = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('erp_sidebar_collapsed', next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  useEffect(() => {
    const unsub = onValue(ref(rtdb, 'configuracion/sucursales'), (snap) => {
      const map = {};
      if (snap.exists()) Object.entries(snap.val()).forEach(([k, v]) => { map[k] = v?.nombre || v?.name || k; });
      setSucursalesNombres(map);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    const entregasRef = ref(rtdb, 'pendientes_entrega');
    const unsub = onValue(entregasRef, (snap) => {
      if (snap.exists()) {
        const val = snap.val();
        const pending = Object.values(val).filter(r => r.estado !== 'Entregado').length;
        setPendingDeliveriesCount(pending);
      } else {
        setPendingDeliveriesCount(0);
      }
    });
    return () => unsub();
  }, []);

  const menuSections = useMemo(() => [
    {
      title: 'Inicio',
      items: [
        { name: 'Dashboard', path: '/dashboard', icon: <Home size={16} />, perm: 'PUBLICO', adminOnly: true },
      ]
    },
    {
      title: 'Ventas & Taller',
      items: [
        { name: 'Caja POS', path: '/pos', icon: <ShoppingCart size={16} />, perm: 'VER_POS' },
        { name: 'Órdenes de Taller', path: '/taller', icon: <Wrench size={16} />, perm: 'VER_TALLER' },
        { name: 'Servicios', path: '/servicios', icon: <Sliders size={16} />, perm: 'VER_INVENTARIO' },
        { name: 'Entregas en Custodia', path: '/entregas', icon: <Clock size={16} />, perm: 'VER_POS' },
        { name: 'Clientes', path: '/clientes', icon: <Users size={16} />, perm: 'VER_CLIENTES' },
      ]
    },
    {
      title: 'Inventario & Compras',
      items: [
        { name: 'Productos', path: '/inventario', icon: <Package size={16} />, perm: 'VER_INVENTARIO', matchTabs: ['catalogo', 'ajustes', 'tablas_catalogos', null], defaultTab: true },
        { name: 'Movimientos', path: '/compras', icon: <ArrowRightLeft size={16} />, perm: 'VER_MOVIMIENTOS' },
        { name: 'Proveedores', path: '/proveedores', icon: <Truck size={16} />, perm: 'VER_PROVEEDORES' },
        { name: 'Kardex', path: '/kardex', icon: <Activity size={16} />, perm: 'VER_REPORTES' },
      ]
    },
    {
      title: 'Finanzas & Reportes',
      items: [
        { name: 'Monitor de Cajas', path: '/reportes?tab=gerencial', icon: <Store size={16} />, perm: 'VER_REPORTES', defaultTab: true },
        { name: 'Contabilidad', path: '/contabilidad', icon: <Landmark size={16} />, perm: 'VER_CONTABILIDAD', excludeTabs: ['cxp'] },
        { name: 'Cuentas por Cobrar', path: '/cxc', icon: <Wallet size={16} />, perm: 'VER_CXC' },
        { name: 'Cuentas por Pagar', path: '/contabilidad?tab=cxp', icon: <CreditCard size={16} />, perm: 'VER_CXP' },
        { name: 'Ventas', path: '/reportes?tab=ventas', icon: <Receipt size={16} />, perm: 'VER_REPORTES', matchTabs: ['ventas', 'cierres'] },
      ]
    },
    {
      title: 'Recursos Humanos',
      items: [
        {
          name: 'Personal',
          path: '/rrhh?tab=expedientes',
          icon: <Users size={16} />,
          perm: 'VER_USUARIOS',
          defaultTab: true,
          matchTabs: ['expedientes', 'asistencia', 'accesos_sucursales', 'solicitudes']
        },
        {
          name: 'Planilla',
          path: '/rrhh?tab=generar',
          icon: <CalendarDays size={16} />,
          perm: 'VER_USUARIOS',
          matchTabs: ['generar', 'historial', 'deudas']
        },
        { name: 'Deudas de Empleados', path: '/reportes?tab=empleados', icon: <HandCoins size={16} />, perm: 'VER_REPORTES' },
        { name: 'Mi Portal', path: '/mi-portal', icon: <UserCheck size={16} />, perm: 'PUBLICO' },
      ]
    },
    {
      title: 'Administración',
      items: [
        { name: 'Reglas Comerciales', path: '/inventario?tab=politicas', icon: <BarChart2 size={16} />, perm: 'VER_INVENTARIO', adminOnly: true },
        { name: 'Configuración', path: '/catalogos', icon: <Settings size={16} />, perm: 'VER_CATALOGOS', excludeTabs: ['auditoria'] },
        { name: 'Bitácora de Auditoría', path: '/catalogos?tab=auditoria', icon: <ShieldCheck size={16} />, perm: 'VER_CATALOGOS', adminOnly: true },
        { name: 'Acerca de', path: '/acerca-de', icon: <Info size={16} />, perm: 'PUBLICO' },
      ]
    }
  ], []);

  const [collapsedSections, setCollapsedSections] = useState(() => {
    try {
      const saved = localStorage.getItem('erp_sidebar_sections_collapsed');
      if (saved) return JSON.parse(saved);
    } catch {
      // ignore storage errors
    }
    const defaults = {};
    menuSections.forEach((sec) => {
      if (sec.title === 'Inicio') {
        defaults[sec.title] = false;
      } else {
        const hasActive = sec.items.some((item) => isMenuItemActive(item, location.pathname, currentTab));
        defaults[sec.title] = !hasActive;
      }
    });
    return defaults;
  });

  useEffect(() => {
    const activeSec = menuSections.find((sec) =>
      sec.items.some((item) => isMenuItemActive(item, location.pathname, currentTab))
    );
    if (!activeSec) return;
    setCollapsedSections((prev) => {
      if (!prev[activeSec.title]) return prev;
      const next = { ...prev, [activeSec.title]: false };
      try {
        localStorage.setItem('erp_sidebar_sections_collapsed', JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, [menuSections, location.pathname, currentTab]);

  const toggleSection = (title) => {
    setCollapsedSections((prev) => {
      const next = { ...prev, [title]: !prev[title] };
      try {
        localStorage.setItem('erp_sidebar_sections_collapsed', JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  // Función para verificar permiso
  const hasPermission = (perm) => {
    if (!user) return false;
    if (perm === 'PUBLICO') return true;
    if (user.rol === 'SuperAdmin') return true;
    if (perm === 'VER_TALLER' && user.funcion === 'Mecánico') return true;
    if (perm === 'VER_CONTABILIDAD' && (user.permisos?.includes('VER_CONTABILIDAD') || user.permisos?.includes('VER_CXP') || user.permisos?.includes('VER_REPORTES'))) return true;
    if (perm === 'VER_CXP' && (user.permisos?.includes('VER_CXP') || user.permisos?.includes('VER_CONTABILIDAD'))) return true;
    if (perm === 'VER_MOVIMIENTOS' && (user.permisos?.includes('VER_COMPRAS') || user.permisos?.includes('VER_INVENTARIO'))) return true;
    return user.permisos && user.permisos.includes(perm);
  };

  // Título y sección activa para el Topbar unificado
  const activeMeta = useMemo(() => {
    if (location.pathname === '/compras' || location.pathname === '/movimientos') {
      const tipo = new URLSearchParams(location.search).get('tipo') || 'entrada';
      const labels = {
        entrada: 'Entrada',
        salida: 'Salida',
        traspaso: 'Traspaso',
        cruce: 'Ajuste por Cruce',
        unificacion: 'Unificación de Códigos'
      };
      return { section: 'Inventario & Compras', title: `Movimientos · ${labels[tipo] || 'Entrada'}` };
    }
    for (const sec of menuSections) {
      for (const item of sec.items) {
        if (isMenuItemActive(item, location.pathname, currentTab)) {
          return { section: sec.title, title: item.name };
        }
      }
    }
    return { section: 'El Mingo', title: 'ERP System' };
  }, [menuSections, location.pathname, location.search, currentTab]);

  const handleLogout = () => {
    logout();
    navigate('/', { replace: true });
  };

  const activeSucursalName = sucursalActiva ? (sucursalesNombres[sucursalActiva] || sucursalActiva) : null;

  return (
    <div className="flex h-screen bg-gray-100 font-sans text-gray-800 overflow-hidden">
      <Toaster position="top-right" />
      <SucursalGate />
      {cambiandoSucursal && <SucursalGate forceOpen onClose={() => setCambiandoSucursal(false)} />}

      {/* Mobile / Tablet Menu Overlay */}
      {isMobileMenuOpen && (
        <div
          className="fixed inset-0 bg-black/50 backdrop-blur-[1px] z-40 lg:hidden"
          onClick={() => setIsMobileMenuOpen(false)}
        />
      )}

      {/* Sidebar Desktop (lg+) & Drawer Mobile/Tablet (< lg) */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-56 ${sidebarCollapsed ? 'lg:w-16' : 'lg:w-[200px]'} bg-blue-900 text-white flex flex-col transform transition-all duration-300 ease-in-out lg:relative lg:translate-x-0 shrink-0 shadow-xl lg:shadow-none ${isMobileMenuOpen ? 'translate-x-0' : '-translate-x-full'}`}
      >
        {/* Brand Header */}
        <div className={`h-14 px-2.5 flex items-center ${sidebarCollapsed ? 'justify-between lg:justify-center lg:px-2' : 'justify-between'} border-b border-blue-800 gap-2 shrink-0`}>
          <Link
            to={getDefaultRouteForUser(user)}
            onClick={() => setIsMobileMenuOpen(false)}
            className="flex items-center gap-2 min-w-0"
            title="El Mingo ERP"
          >
            <img src={logoIcon} alt="El Mingo" className="w-7 h-7 rounded-full border-2 border-white shrink-0" />
            <div className={`min-w-0 ${sidebarCollapsed ? 'lg:hidden' : ''}`}>
              <h2 className="text-sm font-black tracking-tight leading-none truncate">El Mingo</h2>
              <p className="text-[8px] text-blue-300 font-mono tracking-widest uppercase mt-0.5">ERP System</p>
            </div>
          </Link>
          <button
            type="button"
            className="lg:hidden text-blue-200 hover:text-white p-1.5 rounded-lg hover:bg-blue-800 cursor-pointer"
            onClick={() => setIsMobileMenuOpen(false)}
            aria-label="Cerrar menú"
          >
            <X size={20} />
          </button>
        </div>

        {/* Enlace rápido a la Tienda Pública */}
        <div className={`px-2.5 pt-2.5 ${sidebarCollapsed ? 'lg:px-2' : ''}`}>
          <Link
            to="/"
            onClick={() => setIsMobileMenuOpen(false)}
            title="Ver Tienda Online"
            className={`flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-xl bg-amber-400/15 hover:bg-amber-400/25 border border-amber-400/30 text-amber-300 text-[11px] font-black transition-all ${sidebarCollapsed ? 'lg:justify-center lg:px-0' : ''}`}
          >
            <span className="flex items-center gap-1.5 min-w-0">
              <Globe size={14} className="shrink-0" />
              <span className={`truncate ${sidebarCollapsed ? 'lg:hidden' : ''}`}>Tienda Online</span>
            </span>
            <span className={`text-[8px] bg-amber-400 text-blue-950 px-1 py-0.5 rounded font-black shrink-0 ${sidebarCollapsed ? 'lg:hidden' : ''}`}>
              PÚBLICO
            </span>
          </Link>
        </div>

        {/* Navegación agrupada y desplegable por categoría */}
        <nav className={`flex-1 overflow-y-auto py-2 px-2 space-y-1.5 ${sidebarCollapsed ? 'lg:px-1.5 lg:space-y-1.5' : ''}`}>
          {menuSections.map((sec, secIdx) => {
            const visibleItems = sec.items.filter(item => {
              if (item.adminOnly && !isAdminOrSuper) return false;
              return hasPermission(item.perm);
            });

            if (visibleItems.length === 0) return null;

            const hasActiveItem = visibleItems.some(item => isMenuItemActive(item, location.pathname, currentTab));
            const isSectionCollapsed = Boolean(collapsedSections[sec.title]);
            const showItems = !isSectionCollapsed || sidebarCollapsed;

            return (
              <div key={secIdx} className="space-y-0.5">
                <button
                  type="button"
                  onClick={() => toggleSection(sec.title)}
                  aria-expanded={!isSectionCollapsed}
                  className={`w-full flex items-center justify-between gap-1 px-2 py-1 rounded-lg text-[10px] uppercase font-bold tracking-wider transition-colors cursor-pointer ${
                    hasActiveItem
                      ? 'text-white bg-blue-800/60'
                      : 'text-blue-300/85 hover:text-white hover:bg-blue-800/40'
                  } ${sidebarCollapsed ? 'lg:hidden' : ''}`}
                >
                  <span className="flex items-center gap-1.5 min-w-0 truncate">
                    <span className="truncate">{sec.title}</span>
                    {hasActiveItem && isSectionCollapsed && (
                      <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0" />
                    )}
                  </span>
                  {isSectionCollapsed ? (
                    <ChevronRight size={13} className="shrink-0 opacity-80" />
                  ) : (
                    <ChevronDown size={13} className="shrink-0 opacity-80" />
                  )}
                </button>
                {showItems && visibleItems.map(item => {
                  const isActive = isMenuItemActive(item, location.pathname, currentTab);
                  return (
                    <Link
                      key={item.name}
                      to={item.path}
                      onClick={() => setIsMobileMenuOpen(false)}
                      title={item.name}
                      className={`flex items-center gap-2 px-2 py-1.5 rounded-lg transition-all duration-150 text-[11.5px] font-semibold relative ${sidebarCollapsed ? 'lg:justify-center lg:px-0 lg:py-2' : ''}
                        ${isActive
                          ? 'bg-blue-600 text-white shadow-md shadow-blue-950/60'
                          : 'text-blue-100 hover:bg-blue-800/90 hover:text-white'
                        }`}
                    >
                      <span className="shrink-0">{item.icon}</span>
                      <span className={`truncate ${sidebarCollapsed ? 'lg:hidden' : ''}`}>{item.name}</span>
                      {item.path === '/entregas' && pendingDeliveriesCount > 0 && (
                        <span className={`ml-auto bg-amber-400 text-blue-950 text-[10px] font-black px-1.5 py-0.5 rounded-full leading-none shadow-xs ${sidebarCollapsed ? 'lg:ml-0 lg:absolute lg:top-0.5 lg:right-0.5 lg:px-1 lg:text-[9px]' : ''}`}>
                          {pendingDeliveriesCount}
                        </span>
                      )}
                    </Link>
                  );
                })}
              </div>
            );
          })}
        </nav>

        {/* Footer Sidebar */}
        <div className={`p-2 border-t border-blue-800 space-y-1 shrink-0 ${sidebarCollapsed ? 'lg:p-2' : ''}`}>
          <Link
            to="/acerca-de"
            onClick={() => setIsMobileMenuOpen(false)}
            title={`${APP_INFO.companyName} © ${APP_INFO.copyrightYear} v${APP_INFO.version}`}
            className={`flex items-center justify-between px-2 py-1 rounded-lg text-[10px] text-blue-300 hover:text-white hover:bg-blue-800/50 transition-colors ${sidebarCollapsed ? 'lg:hidden' : ''}`}
          >
            <span className="font-semibold truncate">{APP_INFO.companyName} © {APP_INFO.copyrightYear}</span>
            <span className="font-mono font-bold bg-blue-800/70 px-1.5 py-0.5 rounded text-blue-100 shrink-0">
              v{APP_INFO.version}
            </span>
          </Link>
          <button
            type="button"
            onClick={handleLogout}
            title="Cerrar Sesión"
            className={`flex items-center gap-2 text-blue-200 hover:text-white hover:bg-red-500/20 px-2.5 py-2 rounded-xl w-full transition-colors text-[11.5px] font-bold cursor-pointer ${sidebarCollapsed ? 'lg:justify-center lg:px-0' : ''}`}
          >
            <LogOut size={16} className="shrink-0" />
            <span className={sidebarCollapsed ? 'lg:hidden' : ''}>Cerrar Sesión</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col h-screen overflow-hidden min-w-0">
        {/* Topbar Unificado (Móvil, Tablet y Escritorio) */}
        <header className="h-14 bg-white border-b border-gray-200 px-2.5 sm:px-4 flex items-center justify-between gap-2 z-40 shadow-xs shrink-0 no-print">
          {/* Izquierda: Menú + Breadcrumb/Título */}
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setIsMobileMenuOpen(true)}
              className="lg:hidden text-gray-600 p-2 hover:bg-gray-100 rounded-xl transition-colors cursor-pointer shrink-0"
              aria-label="Abrir menú"
            >
              <Menu size={22} />
            </button>
            <button
              type="button"
              onClick={toggleSidebarCollapsed}
              className="hidden lg:flex items-center justify-center text-gray-500 hover:text-blue-700 hover:bg-blue-50 p-2 rounded-xl transition-colors cursor-pointer shrink-0"
              title={sidebarCollapsed ? 'Expandir menú lateral' : 'Contraer menú lateral para ampliar tablas'}
            >
              {sidebarCollapsed ? <PanelLeftOpen size={19} /> : <PanelLeftClose size={19} />}
            </button>
            <div className="min-w-0">
              <p className="hidden sm:block text-[10px] font-bold uppercase tracking-wider text-gray-400 leading-none truncate">
                {activeMeta.section}
              </p>
              <h1 className="text-sm sm:text-base font-black text-gray-800 leading-tight truncate">
                {activeMeta.title}
              </h1>
            </div>
          </div>

          {/* Slot fijo para acciones contextuales del módulo (ej. Caja POS) */}
          <div id="topbar-page-actions" className="flex items-center gap-1.5 sm:gap-2 flex-1 min-w-0 pl-1 sm:pl-2" />

          {/* Derecha: Sede Activa, Atajos POS/Tienda, Usuario */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {activeSucursalName && (
              <button
                type="button"
                onClick={() => setCambiandoSucursal(true)}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-800 text-xs font-bold transition-colors cursor-pointer max-w-[140px] sm:max-w-[220px]"
                title="Cambiar sucursal de trabajo"
              >
                <MapPin size={14} className="text-blue-600 shrink-0" />
                <span className="truncate">{activeSucursalName}</span>
              </button>
            )}

            {hasPermission('VER_POS') && location.pathname !== '/pos' && (
              <Link
                to="/pos"
                className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs transition-colors"
                title="Ir a Caja POS"
              >
                <ShoppingCart size={14} />
                <span className="hidden md:inline">Caja POS</span>
              </Link>
            )}

            <Link
              to="/"
              className="hidden sm:inline-flex items-center justify-center p-2 rounded-xl text-gray-500 hover:text-amber-700 hover:bg-amber-50 transition-colors"
              title="Abrir Tienda Online Pública"
              aria-label="Tienda Online"
            >
              <Globe size={18} />
            </Link>

            <div className="flex items-center gap-2 pl-1.5 sm:pl-2 sm:border-l border-gray-200">
              <div
                className="w-8 h-8 rounded-full bg-blue-700 text-white flex items-center justify-center font-black text-xs shrink-0 shadow-xs"
                title={`${user?.nombre_completo || 'Usuario'} (${user?.rol || ''})`}
              >
                {user?.nombre_completo?.charAt(0) || 'U'}
              </div>
              <div className="hidden md:block leading-tight max-w-[140px]">
                <p className="text-xs font-bold text-gray-800 truncate">{user?.nombre_completo}</p>
                <p className="text-[10px] font-semibold text-gray-400 truncate">{user?.rol}</p>
              </div>
            </div>
          </div>
        </header>

        {(() => {
          const isFullViewportGrid =
            (location.pathname === '/inventario' && (!currentTab || currentTab === 'catalogo')) ||
            ['/clientes', '/servicios', '/proveedores', '/kardex', '/cxc'].includes(location.pathname);
          return (
            <>
              <main
                ref={mainScrollRef}
                className={
                  isFullViewportGrid
                    ? 'flex-1 overflow-hidden flex flex-col bg-gray-50/60 p-2 sm:p-3 min-h-0'
                    : ['/pos', '/compras', '/movimientos', '/taller', '/rrhh', '/catalogos'].includes(location.pathname)
                      ? 'flex-1 overflow-y-auto bg-gray-50/60 p-2 sm:p-2.5 lg:p-3 pb-16'
                      : 'flex-1 overflow-y-auto bg-gray-50/60 p-2.5 sm:p-4 lg:p-5 pb-20 md:pb-16'
                }
              >
                <FirebaseHealthBanner />
                {children}
              </main>
              {!isFullViewportGrid && (
                <TableScrollDock
                  containerRef={mainScrollRef}
                  pathname={`${location.pathname}${location.search}`}
                  sidebarCollapsed={sidebarCollapsed}
                />
              )}
            </>
          );
        })()}
      </div>
    </div>
  );
}
