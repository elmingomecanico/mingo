import React from 'react'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { AuthProvider, useAuth } from './context/AuthContext'
import { ConfirmProvider } from './context/ConfirmContext'
import Layout from './components/Layout'
import { isChunkLoadError, clearAppCachesAndReload } from './utils/chunkRecovery'
import { hasRoutePermission, getDefaultRouteForUser } from './utils/routePermissions'
import { APP_FEATURE_FLAGS } from './config/appConfig'

function lazyWithRetry(importer) {
  return React.lazy(() =>
    importer().catch((err) => {
      if (isChunkLoadError(err)) {
        const reloaded = clearAppCachesAndReload(false);
        if (reloaded) {
          return new Promise(() => {});
        }
      }
      throw err;
    })
  );
}

// Code splitting: cada módulo se carga bajo demanda para acelerar la carga inicial en móvil y escritorio
const POS = lazyWithRetry(() => import('./components/POS'))
const Home = lazyWithRetry(() => import('./pages/Home'))
const Inventario = lazyWithRetry(() => import('./pages/Inventario'))
const Reportes = lazyWithRetry(() => import('./pages/Reportes'))
const Kardex = lazyWithRetry(() => import('./pages/Kardex'))
const Catalogos = lazyWithRetry(() => import('./pages/Catalogos'))
const Clientes = lazyWithRetry(() => import('./pages/Clientes'))
const CxC = lazyWithRetry(() => import('./pages/CxC'))
const Proveedores = lazyWithRetry(() => import('./pages/Proveedores'))
const Compras = lazyWithRetry(() => import('./pages/Compras'))
const Contabilidad = lazyWithRetry(() => import('./pages/Contabilidad'))
const Servicios = lazyWithRetry(() => import('./pages/Servicios'))
const Login = lazyWithRetry(() => import('./pages/Login'))
const OrdenesTrabajo = lazyWithRetry(() => import('./pages/OrdenesTrabajo'))
const RRHH = lazyWithRetry(() => import('./pages/RRHH'))
const PortalEmpleado = lazyWithRetry(() => import('./pages/PortalEmpleado'))
const EcommerceStore = lazyWithRetry(() => import('./pages/EcommerceStore'))
const PendientesEntrega = lazyWithRetry(() => import('./pages/PendientesEntrega'))
const AcercaDe = lazyWithRetry(() => import('./pages/AcercaDe'))

function RouteFallback() {
  return (
    <div className="w-full min-h-[50vh] flex flex-col items-center justify-center gap-3 text-gray-500">
      <div className="w-9 h-9 border-4 border-blue-200 border-t-blue-600 rounded-full animate-spin" />
      <p className="text-xs font-bold tracking-wide">Cargando módulo...</p>
    </div>
  );
}

function PageFallback() {
  return (
    <div className="h-screen w-screen flex flex-col items-center justify-center gap-3 bg-gray-100 text-gray-500">
      <div className="w-10 h-10 border-4 border-blue-200 border-t-blue-600 rounded-full animate-spin" />
      <p className="text-sm font-bold tracking-wide">Cargando sistema...</p>
    </div>
  );
}

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null, errorInfo: null, showDetails: false };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    this.setState({ errorInfo });
    console.error("ErrorBoundary caught an error:", error, errorInfo);
    if (isChunkLoadError(error)) {
      clearAppCachesAndReload(false);
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-slate-900 text-white flex items-center justify-center p-6">
          <div className="max-w-xl w-full bg-slate-800 border border-slate-700 rounded-2xl p-6 sm:p-8 shadow-2xl space-y-6">
            <div className="flex items-center gap-3 text-red-400">
              <div className="p-3 bg-red-500/10 rounded-xl border border-red-500/20">
                <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                </svg>
              </div>
              <div>
                <h1 className="text-xl font-bold text-white">Se produjo un error inesperado</h1>
                <p className="text-sm text-slate-400">El sistema protegió la sesión para evitar pérdida de datos.</p>
              </div>
            </div>

            <div className="bg-slate-950/70 border border-slate-700/60 rounded-xl p-4 text-xs font-mono text-red-300 break-words">
              {APP_FEATURE_FLAGS.SHOW_DEV_TOOLS
                ? (this.state.error?.toString() || 'Error desconocido')
                : 'Ocurrió un inconveniente temporal al cargar esta vista. Recarga la página para continuar.'}
            </div>

            <div className="flex flex-wrap gap-3">
              <button
                onClick={() => clearAppCachesAndReload(true)}
                className="flex-1 min-w-[140px] px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-semibold rounded-xl text-sm transition-colors text-center"
              >
                Recargar página
              </button>
              <button
                onClick={() => { window.location.href = '/'; }}
                className="flex-1 min-w-[140px] px-4 py-2.5 bg-slate-700 hover:bg-slate-600 text-white font-semibold rounded-xl text-sm transition-colors text-center"
              >
                Ir al Inicio
              </button>
              <button
                onClick={() => this.setState({ hasError: false, error: null, errorInfo: null })}
                className="px-4 py-2.5 bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-300 font-semibold rounded-xl text-sm transition-colors"
              >
                Reintentar
              </button>
            </div>

            {APP_FEATURE_FLAGS.SHOW_DEV_TOOLS && this.state.errorInfo && (
              <div className="pt-2 border-t border-slate-700/60">
                <button
                  type="button"
                  onClick={() => this.setState(prev => ({ showDetails: !prev.showDetails }))}
                  className="text-xs text-slate-400 hover:text-slate-300 underline"
                >
                  {this.state.showDetails ? 'Ocultar detalles técnicos' : 'Ver detalles técnicos'}
                </button>
                {this.state.showDetails && (
                  <pre className="mt-2 p-3 bg-slate-950 rounded-lg text-[10px] text-slate-400 overflow-x-auto max-h-48 whitespace-pre-wrap">
                    {this.state.errorInfo.componentStack}
                  </pre>
                )}
              </div>
            )}
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function AppRouter() {
  const { user, loading } = useAuth();

  if (loading) {
    return <PageFallback />;
  }

  // Función para validar permiso (centralizada con Layout.jsx)
  const hasPermission = (perm) => hasRoutePermission(user, perm);

  const ProtectedRoute = ({ children, perm }) => {
    if (!user) {
      return <Navigate to="/login" replace />;
    }
    if (perm && !hasPermission(perm)) {
      return <Navigate to={getDefaultRouteForUser(user)} replace />;
    }
    return (
      <Layout>
        <React.Suspense fallback={<RouteFallback />}>
          {children}
        </React.Suspense>
      </Layout>
    );
  };

  return (
    <BrowserRouter>
      <Routes>
        {/* PÁGINA PRINCIPAL PÚBLICA: ECOMMERCE & CATÁLOGO EN LÍNEA */}
        <Route path="/" element={<React.Suspense fallback={<PageFallback />}><EcommerceStore /></React.Suspense>} />
        <Route path="/tienda" element={<React.Suspense fallback={<PageFallback />}><EcommerceStore /></React.Suspense>} />

        {/* ACCESO PERSONAL / FACTURACIÓN */}
        <Route path="/login" element={<React.Suspense fallback={<PageFallback />}><Login /></React.Suspense>} />

        {/* RUTAS INTERNAS DEL ERP (PROTEGIDAS CON PERMISOS ATÓMICOS) */}
        <Route path="/dashboard" element={<ProtectedRoute perm="dashboard.ver"><Home /></ProtectedRoute>} />
        <Route path="/pos" element={<ProtectedRoute perm="pos.ver"><POS /></ProtectedRoute>} />
        <Route path="/entregas" element={<ProtectedRoute perm="entregas.ver"><PendientesEntrega /></ProtectedRoute>} />
        <Route path="/taller" element={<ProtectedRoute perm="taller.ver"><OrdenesTrabajo /></ProtectedRoute>} />
        <Route path="/inventario" element={<ProtectedRoute perm={['productos.ver', 'productos.reglas.configurar', 'inventario.ajustar']}><Inventario /></ProtectedRoute>} />
        <Route path="/clientes" element={<ProtectedRoute perm="clientes.ver"><Clientes /></ProtectedRoute>} />
        <Route path="/cxc" element={<ProtectedRoute perm="cxc.ver"><CxC /></ProtectedRoute>} />
        <Route path="/proveedores" element={<ProtectedRoute perm="proveedores.ver"><Proveedores /></ProtectedRoute>} />
        <Route path="/cxp" element={<ProtectedRoute perm="cxp.ver"><Navigate to="/contabilidad?tab=cxp" replace /></ProtectedRoute>} />
        <Route path="/contabilidad" element={<ProtectedRoute perm={['contabilidad.ver', 'cxp.ver', 'contabilidad.bancos', 'contabilidad.asiento_apertura', 'contabilidad.estado_resultados', 'contabilidad.categorias']}><Contabilidad /></ProtectedRoute>} />
        <Route path="/compras" element={<ProtectedRoute perm={['movimientos.ver', 'movimientos.entrada', 'movimientos.salida', 'movimientos.traspaso', 'movimientos.cruce', 'movimientos.unificar_codigos']}><Compras /></ProtectedRoute>} />
        <Route path="/movimientos" element={<ProtectedRoute perm={['movimientos.ver', 'movimientos.entrada', 'movimientos.salida', 'movimientos.traspaso', 'movimientos.cruce', 'movimientos.unificar_codigos']}><Compras /></ProtectedRoute>} />
        <Route path="/servicios" element={<ProtectedRoute perm="servicios.ver"><Servicios /></ProtectedRoute>} />
        <Route path="/reportes" element={<ProtectedRoute perm={['reportes.gerencial', 'reportes.ventas', 'reportes.cierres', 'rrhh.deudas.ver']}><Reportes /></ProtectedRoute>} />
        <Route path="/kardex" element={<ProtectedRoute perm="kardex.ver"><Kardex /></ProtectedRoute>} />
        <Route path="/catalogos" element={<ProtectedRoute perm={['config.ver', 'config.auditoria.ver', 'config.sucursales', 'config.cajas', 'config.moneda', 'config.impresion', 'config.folios', 'config.notificaciones', 'config.tienda_online']}><Catalogos /></ProtectedRoute>} />
        <Route path="/usuarios" element={<ProtectedRoute perm={['rrhh.ver', 'rrhh.planilla.generar', 'rrhh.asistencia', 'rrhh.solicitudes']}><Navigate to="/rrhh" replace /></ProtectedRoute>} />
        <Route path="/rrhh" element={<ProtectedRoute perm={['rrhh.ver', 'rrhh.planilla.generar', 'rrhh.asistencia', 'rrhh.solicitudes']}><RRHH /></ProtectedRoute>} />
        <Route path="/mi-portal" element={<ProtectedRoute><PortalEmpleado /></ProtectedRoute>} />
        <Route path="/acerca-de" element={<ProtectedRoute><AcercaDe /></ProtectedRoute>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}

function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <ConfirmProvider>
          <AppRouter />
        </ConfirmProvider>
      </AuthProvider>
    </ErrorBoundary>
  )
}

export default App
