import React, { useState, useEffect } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ref, onValue } from 'firebase/database';
import { rtdb } from '../firebase';
import { Home, ShoppingCart, Package, BarChart2, Settings, LogOut, Activity, Users, Wallet, Menu, X, ShieldCheck, Truck, Wrench, ShoppingBag, UserCheck, Landmark, Globe, Clock, Info, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { Toaster } from 'react-hot-toast';
import { useAuth } from '../context/AuthContext';
import { APP_INFO } from '../config/appConfig';
import logoIcon from '../assets/logo-icon.jpg';
import FirebaseHealthBanner from './FirebaseHealthBanner';
import SucursalGate from './SucursalGate';
import TableScrollDock from './TableScrollDock';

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
  
  const menuSections = [
    {
      title: 'Operaciones',
      items: [
        { name: 'Dashboard', path: '/dashboard', icon: <Home size={18} />, perm: 'VER_REPORTES' },
        { name: 'Caja POS', path: '/pos', icon: <ShoppingCart size={18} />, perm: 'VER_POS' },
        { name: 'Órdenes (Taller)', path: '/taller', icon: <Wrench size={18} />, perm: 'VER_TALLER' },
        { name: 'Pendientes de Entrega', path: '/entregas', icon: <Clock size={18} />, perm: 'VER_POS' },
      ]
    },
    {
      title: 'Inventario & Compras',
      items: [
        { name: 'Inventario', path: '/inventario', icon: <Package size={18} />, perm: 'VER_INVENTARIO' },
        { name: 'Servicios', path: '/servicios', icon: <Wrench size={18} />, perm: 'VER_INVENTARIO' },
        { name: 'Compras', path: '/compras', icon: <ShoppingBag size={18} />, perm: 'VER_COMPRAS' },
        { name: 'Kardex', path: '/kardex', icon: <Activity size={18} />, perm: 'VER_REPORTES' },
      ]
    },
    {
      title: 'Comercial',
      items: [
        { name: 'Clientes', path: '/clientes', icon: <Users size={18} />, perm: 'VER_CLIENTES' },
        { name: 'Cuentas por Cobrar (CxC)', path: '/cxc', icon: <Wallet size={18} />, perm: 'VER_CXC' },
        { name: 'Proveedores', path: '/proveedores', icon: <Truck size={18} />, perm: 'VER_PROVEEDORES' },
      ]
    },
    {
      title: 'Finanzas',
      items: [
        { name: 'Contabilidad & CxP', path: '/contabilidad', icon: <Landmark size={18} />, perm: 'VER_CONTABILIDAD' },
        { name: 'Reportes y Ventas', path: '/reportes', icon: <BarChart2 size={18} />, perm: 'VER_REPORTES' },
      ]
    },
    {
      title: 'Recursos Humanos & Personal',
      items: [
        { name: 'Personal, RRHH y Accesos', path: '/rrhh', icon: <Users size={18} />, perm: 'VER_USUARIOS' },
        { name: 'Portal Empleado', path: '/mi-portal', icon: <UserCheck size={18} />, perm: 'PUBLICO' },
      ]
    },
    {
      title: 'Administración',
      items: [
        { name: 'Configuración del Sistema', path: '/catalogos', icon: <Settings size={18} />, perm: 'VER_CATALOGOS' },
        { name: 'Acerca de', path: '/acerca-de', icon: <Info size={18} />, perm: 'PUBLICO' },
      ]
    }
  ];

  // Función para verificar permiso
  const hasPermission = (perm) => {
    if (!user) return false;
    if (perm === 'PUBLICO') return true;
    if (user.rol === 'SuperAdmin') return true;
    if (perm === 'VER_TALLER' && user.funcion === 'Mecánico') return true;
    if (perm === 'VER_CONTABILIDAD' && (user.permisos?.includes('VER_CONTABILIDAD') || user.permisos?.includes('VER_CXP') || user.permisos?.includes('VER_REPORTES'))) return true;
    return user.permisos && user.permisos.includes(perm);
  };

  const handleLogout = () => {
    logout();
    navigate('/', { replace: true });
  };

  return (
    <div className="flex h-screen bg-gray-100 font-sans text-gray-800 overflow-hidden">
      <Toaster position="top-right" />
      <SucursalGate />
      {cambiandoSucursal && <SucursalGate forceOpen onClose={() => setCambiandoSucursal(false)} />}
      
      {/* Mobile Menu Overlay */}
      {isMobileMenuOpen && (
        <div className="fixed inset-0 bg-black/50 z-40 md:hidden" onClick={() => setIsMobileMenuOpen(false)}></div>
      )}

      {/* Sidebar Desktop & Mobile */}
      <div className={`fixed inset-y-0 left-0 z-50 w-64 ${sidebarCollapsed ? 'md:w-16' : 'md:w-64'} bg-blue-900 text-white flex flex-col transform transition-all duration-300 ease-in-out md:relative md:translate-x-0 shrink-0 ${isMobileMenuOpen ? 'translate-x-0' : '-translate-x-full'}`}>
        <div className={`${sidebarCollapsed ? 'p-4 md:px-2 md:py-4' : 'p-5 sm:p-6'} flex items-center ${sidebarCollapsed ? 'justify-between md:justify-center' : 'justify-between'} border-b border-blue-800 gap-2`}>
          <div className={`flex items-center gap-3 ${sidebarCollapsed ? 'md:hidden' : ''}`}>
            <img src={logoIcon} alt="El Mingo" className="w-10 h-10 rounded-full border-2 border-white shrink-0" />
            <div>
              <h2 className="text-xl font-black tracking-tight leading-tight">El Mingo</h2>
              <p className="text-[10px] text-blue-300 font-mono tracking-widest uppercase">ERP System</p>
            </div>
          </div>
          <button
            type="button"
            onClick={toggleSidebarCollapsed}
            className="hidden md:flex items-center justify-center text-blue-200 hover:text-white hover:bg-blue-800 p-1.5 rounded-lg transition-colors cursor-pointer shrink-0"
            title={sidebarCollapsed ? 'Expandir menú lateral' : 'Contraer menú lateral para ver tablas más amplias'}
          >
            {sidebarCollapsed ? <PanelLeftOpen size={20} /> : <PanelLeftClose size={20} />}
          </button>
          <button className="md:hidden text-blue-200" onClick={() => setIsMobileMenuOpen(false)}>
            <X size={24} />
          </button>
        </div>

        {/* User Info */}
        <div className={`px-6 py-4 border-b border-blue-800 bg-blue-950/30 ${sidebarCollapsed ? 'md:px-2 md:py-3' : ''}`}>
          <p className={`text-xs text-blue-300 font-bold uppercase mb-1 ${sidebarCollapsed ? 'md:hidden' : ''}`}>Sesión Iniciada</p>
          <div className={`flex items-center gap-2 ${sidebarCollapsed ? 'md:justify-center' : ''}`}>
            <div className="w-8 h-8 rounded-full bg-blue-600 flex items-center justify-center font-bold shrink-0" title={user?.nombre_completo}>
              {user?.nombre_completo?.charAt(0) || 'U'}
            </div>
            <div className={`overflow-hidden ${sidebarCollapsed ? 'md:hidden' : ''}`}>
              <p className="font-bold text-sm truncate">{user?.nombre_completo}</p>
              <p className="text-xs text-blue-300 truncate">{user?.rol} • {sucursalActiva || user?.id_sucursal}</p>
            </div>
          </div>
          {sucursalActiva && (
            <button
              type="button"
              onClick={() => setCambiandoSucursal(true)}
              className={`mt-2 w-full text-left text-[11px] bg-blue-800/60 hover:bg-blue-700 border border-blue-700 rounded-lg px-2.5 py-1.5 text-blue-100 font-semibold cursor-pointer ${sidebarCollapsed ? 'md:hidden' : ''}`}
              title="Cambiar sucursal de trabajo"
            >
              📍 Sede: <strong>{sucursalesNombres[sucursalActiva] || sucursalActiva}</strong> · Cambiar
            </button>
          )}
        </div>

        {/* Enlace rápido a la Tienda Pública */}
        <div className={`px-3 pt-3 ${sidebarCollapsed ? 'md:px-2' : ''}`}>
          <Link
            to="/"
            onClick={() => setIsMobileMenuOpen(false)}
            title="Ver Tienda Online"
            className={`flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl bg-amber-400/15 hover:bg-amber-400/25 border border-amber-400/30 text-amber-300 text-xs font-black transition-all ${sidebarCollapsed ? 'md:justify-center md:px-0' : ''}`}
          >
            <span className="flex items-center gap-2">
              <Globe size={16} className="shrink-0" />
              <span className={sidebarCollapsed ? 'md:hidden' : ''}>Ver Tienda Online</span>
            </span>
            <span className={`text-[10px] bg-amber-400 text-blue-950 px-1.5 py-0.5 rounded font-black ${sidebarCollapsed ? 'md:hidden' : ''}`}>
              PÚBLICO
            </span>
          </Link>
        </div>
        
        <nav className={`flex-1 overflow-y-auto py-3 px-3 space-y-4 ${sidebarCollapsed ? 'md:px-2 md:space-y-2' : ''}`}>
          {menuSections.map((sec, secIdx) => {
            const visibleItems = sec.items.filter(item => {
              if (item.name === 'Dashboard' || item.path === '/mi-portal') return true;
              return hasPermission(item.perm);
            });

            if (visibleItems.length === 0) return null;

            return (
              <div key={secIdx} className="space-y-1">
                <p className={`text-[10px] uppercase font-bold text-blue-300/70 tracking-wider px-3 mb-1 ${sidebarCollapsed ? 'md:hidden' : ''}`}>
                  {sec.title}
                </p>
                {visibleItems.map(item => {
                  const isActive = location.pathname === item.path;
                  return (
                    <Link 
                      key={item.name} 
                      to={item.path}
                      onClick={() => setIsMobileMenuOpen(false)}
                      title={item.name}
                      className={`flex items-center gap-2.5 px-3 py-2 rounded-xl transition-all duration-200 text-xs font-semibold relative ${sidebarCollapsed ? 'md:justify-center md:px-0 md:py-2.5' : ''}
                        ${isActive 
                          ? 'bg-blue-600 text-white shadow-md shadow-blue-950' 
                          : 'text-blue-100 hover:bg-blue-800 hover:text-white'
                        }`}
                    >
                      <span className="shrink-0">{item.icon}</span>
                      <span className={`truncate ${sidebarCollapsed ? 'md:hidden' : ''}`}>{item.name}</span>
                      {item.path === '/entregas' && pendingDeliveriesCount > 0 && (
                        <span className={`ml-auto bg-amber-400 text-blue-950 text-[10px] font-black px-1.5 py-0.2 rounded-full shadow-xs ${sidebarCollapsed ? 'md:ml-0 md:absolute md:top-1 md:right-1 md:px-1 md:text-[9px]' : ''}`}>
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

        <div className={`p-4 border-t border-blue-800 space-y-2 ${sidebarCollapsed ? 'md:p-2' : ''}`}>
          <Link
            to="/acerca-de"
            onClick={() => setIsMobileMenuOpen(false)}
            title={`${APP_INFO.companyName} © ${APP_INFO.copyrightYear} v${APP_INFO.version}`}
            className={`flex items-center justify-between px-3 py-1.5 rounded-lg text-[11px] text-blue-300 hover:text-white hover:bg-blue-800/50 transition-colors ${sidebarCollapsed ? 'md:hidden' : ''}`}
          >
            <span className="font-semibold">{APP_INFO.companyName} © {APP_INFO.copyrightYear}</span>
            <span className="font-mono font-bold bg-blue-800/70 px-1.5 py-0.5 rounded text-blue-100">
              v{APP_INFO.version}
            </span>
          </Link>
          <button
            onClick={handleLogout}
            title="Cerrar Sesión"
            className={`flex items-center gap-3 text-blue-200 hover:text-white hover:bg-red-500/20 px-4 py-3 rounded-xl w-full transition-colors font-bold cursor-pointer ${sidebarCollapsed ? 'md:justify-center md:px-0 md:py-2.5' : ''}`}
          >
            <LogOut size={20} className="shrink-0" />
            <span className={sidebarCollapsed ? 'md:hidden' : ''}>Cerrar Sesión</span>
          </button>
        </div>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col h-screen overflow-hidden min-w-0">
        {/* Top Header Mobile */}
        <div className="md:hidden bg-white border-b border-gray-200 p-4 flex justify-between items-center z-30 shadow-sm">
          <div className="flex items-center gap-3">
            <img src={logoIcon} alt="El Mingo" className="w-8 h-8 rounded-full" />
            <h1 className="font-black text-gray-800 text-lg">El Mingo ERP</h1>
          </div>
          <button onClick={() => setIsMobileMenuOpen(true)} className="text-gray-600 p-2 hover:bg-gray-100 rounded-lg">
            <Menu size={24} />
          </button>
        </div>

        <div ref={mainScrollRef} className="flex-1 overflow-y-auto bg-gray-50/50 p-2.5 sm:p-4 lg:p-5 pb-20 md:pb-16">
          <FirebaseHealthBanner />
          {children}
        </div>
        <TableScrollDock
          containerRef={mainScrollRef}
          pathname={location.pathname}
          sidebarCollapsed={sidebarCollapsed}
        />
      </div>
    </div>
  );
}
