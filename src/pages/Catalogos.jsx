import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Building2, Printer, Hash, ShieldCheck,
  Store, Wrench, DollarSign, Mail, Globe, Sliders, ChevronDown, Download
} from 'lucide-react';
import toast from 'react-hot-toast';
import { rtdb } from '../firebase';
import { downloadSanitizedBackup } from '../utils/exportUtils';
import { logSystemAudit } from '../utils/integrityService';
import { useAuth } from '../context/AuthContext';
import { APP_FEATURE_FLAGS } from '../config/appConfig';
import { can } from '../utils/routePermissions';
import BranchManager from '../components/catalogos/BranchManager';
import PrintFormatEditor from '../components/catalogos/PrintFormatEditor';
import ConsecutivosManager from '../components/catalogos/ConsecutivosManager';
import CajasManager from '../components/catalogos/CajasManager';
import MaintenanceManager from '../components/catalogos/MaintenanceManager';
import ExchangeRateManager from '../components/catalogos/ExchangeRateManager';
import NotificacionesEmailManager from '../components/catalogos/NotificacionesEmailManager';
import TiendaOnlineManager from '../components/catalogos/TiendaOnlineManager';
import AuditoriaViewer from '../components/catalogos/AuditoriaViewer';
import SeguridadFase1Manager from '../components/catalogos/SeguridadFase1Manager';

export default function Catalogos() {
  const { user } = useAuth();
  const isSuperAdmin = user?.rol === 'SuperAdmin';
  const canAudit = can(user, 'config.auditoria.ver');
  const [searchParams, setSearchParams] = useSearchParams();
  const tabBarRef = useRef(null);
  const [maxVisibleTabs, setMaxVisibleTabs] = useState(7);
  const [isMoreOpen, setIsMoreOpen] = useState(false);
  const [backingUp, setBackingUp] = useState(false);

  const handleDownloadBackup = async () => {
    if (!isSuperAdmin || backingUp) return;
    setBackingUp(true);
    const toastId = toast.loading('Generando respaldo JSON seguro...');
    try {
      const info = await downloadSanitizedBackup(rtdb);
      await logSystemAudit({
        modulo: 'Configuración',
        accion: 'DESCARGAR_RESPALDO_JSON',
        referencia: `backup_${info.sizeKB}KB`,
        sucursal: 'GLOBAL',
        usuario: user?.nombre_completo || user?.usuario || 'SuperAdmin',
        resumen: `Respaldo JSON sanitizado descargado (${info.nodeCount} nodos, ~${info.sizeKB} KB).`
      }).catch(() => {});
      toast.success(`Respaldo descargado (~${info.sizeKB} KB, sin contraseñas)`, { id: toastId });
    } catch (err) {
      toast.error('Error al generar respaldo: ' + err.message, { id: toastId });
    } finally {
      setBackingUp(false);
    }
  };

  const tabs = useMemo(() => {
    const canAllCfg = can(user, 'config.ver');
    const items = [];
    if (canAllCfg || can(user, 'config.sucursales')) {
      items.push({
        id: 'sucursales',
        name: 'Sucursales',
        icon: <Building2 size={14} />,
        desc: 'Administración de sedes, encargados, direcciones y prefijos de sucursal.'
      });
    }
    if (canAllCfg || can(user, 'config.cajas')) {
      items.push({
        id: 'cajas',
        name: 'Cajas',
        icon: <Store size={14} />,
        desc: 'Gestión de terminales de cobro, asignación de vendedores y control de turnos.'
      });
    }
    if (canAllCfg || can(user, 'config.moneda')) {
      items.push({
        id: 'tasa_cambio',
        name: 'Moneda',
        icon: <DollarSign size={14} className="text-emerald-500" />,
        desc: 'Tasa oficial USD/NIO, parámetros cambiarios y bimonetarios del ERP.'
      });
    }
    if (canAllCfg || can(user, 'config.impresion')) {
      items.push({
        id: 'impresion',
        name: 'Impresión',
        icon: <Printer size={14} />,
        desc: 'Editor WYSIWYG de tickets térmicos (80mm/58mm), encabezados y garantías.'
      });
    }
    if (canAllCfg || can(user, 'config.folios')) {
      items.push({
        id: 'consecutivos',
        name: 'Folios',
        icon: <Hash size={14} />,
        desc: 'Reglas de correlativos de factura, numeración inicial y formato de códigos visibles.'
      });
    }
    if (canAllCfg || can(user, 'config.notificaciones')) {
      items.push({
        id: 'notificaciones',
        name: 'Correos',
        icon: <Mail size={14} className="text-blue-500" />,
        desc: 'Alertas automáticas por correo para entradas, salidas, traspasos y entregas.'
      });
    }
    if (canAllCfg || can(user, 'config.tienda_online')) {
      items.push({
        id: 'tienda_online',
        name: 'Tienda Online',
        icon: <Globe size={14} className="text-indigo-500" />,
        desc: 'Controla qué información ve el público en la tienda en línea (precios, existencias, servicios, WhatsApp).'
      });
    }
    if (isSuperAdmin && APP_FEATURE_FLAGS.SHOW_DEV_TOOLS) {
      items.push({
        id: 'seguridad',
        name: 'Seguridad',
        icon: <ShieldCheck size={14} className="text-rose-500" />,
        desc: 'Migración a Firebase Authentication, verificación de variables R2 en Cloudflare Pages y preparación para Paso B.'
      });
    }
    if (canAudit) {
      items.push({
        id: 'auditoria',
        name: 'Auditoría',
        icon: <ShieldCheck size={14} className="text-emerald-500" />,
        desc: 'Registro inmutable de anulaciones, eliminaciones, desactivaciones y autorizaciones sensibles.'
      });
    }
    if (APP_FEATURE_FLAGS.SHOW_FACTORY_RESET_TOOLS && isSuperAdmin) {
      items.push({
        id: 'mantenimiento',
        name: 'Puesta a Cero',
        icon: <Wrench size={14} className="text-amber-500" />,
        desc: 'Purga de transacciones de prueba, puesta a cero de existencias y auditoría de códigos duplicados.'
      });
    }
    return items;
  }, [user, canAudit, isSuperAdmin]);

  const validTabIds = useMemo(() => tabs.map(t => t.id), [tabs]);

  const resolveTabFromUrl = (rawTab) => {
    if (rawTab && validTabIds.includes(rawTab)) return rawTab;
    return validTabIds[0] || 'sucursales';
  };

  const [activeTab, setActiveTab] = useState(() => resolveTabFromUrl(searchParams.get('tab')));

  useEffect(() => {
    const next = resolveTabFromUrl(searchParams.get('tab'));
    if (next !== activeTab) {
      setActiveTab(next);
    }
  }, [searchParams, validTabIds]);

  useEffect(() => {
    const el = tabBarRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const computeMax = (width) => {
      if (width >= 980) return 8;
      if (width >= 820) return 6;
      if (width >= 680) return 5;
      if (width >= 520) return 3;
      return 2;
    };
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setMaxVisibleTabs(computeMax(entry.contentRect.width));
      }
    });
    ro.observe(el);
    setMaxVisibleTabs(computeMax(el.clientWidth));
    return () => ro.disconnect();
  }, [activeTab]);

  const handleTabChange = (nextTab) => {
    setActiveTab(nextTab);
    setIsMoreOpen(false);
    if (nextTab === 'sucursales') {
      setSearchParams({}, { replace: true });
    } else {
      setSearchParams({ tab: nextTab }, { replace: true });
    }
  };

  const isAuditView = activeTab === 'auditoria' && canAudit;
  const visibleConfigTabs = tabs.filter(t => t.id !== 'auditoria');
  const currentTabMeta = tabs.find(t => t.id === activeTab) || tabs[0];
  const primaryTabs = visibleConfigTabs.slice(0, maxVisibleTabs);
  const overflowTabs = visibleConfigTabs.slice(maxVisibleTabs);
  const activeInOverflow = overflowTabs.some(t => t.id === activeTab);

  if (isAuditView) {
    return (
      <div className="space-y-3 animate-in fade-in duration-300 w-full">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
          <p className="text-gray-500 text-xs">
            Registro inmutable de anulaciones, eliminaciones, desactivaciones y autorizaciones sensibles.
          </p>
          <div className="flex items-center gap-1.5 px-2.5 py-1 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-lg text-[11px] font-bold shrink-0">
            <ShieldCheck size={13} className="text-emerald-600" />
            <span>Solo lectura (Admin)</span>
          </div>
        </div>
        <div className="bg-white rounded-xl shadow-xs border border-gray-200 p-2.5 sm:p-4 min-w-0">
          <AuditoriaViewer />
        </div>
      </div>
    );
  }

  return (
    <div className="animate-in fade-in duration-300 w-full">
      {/* Contenedor ancho completo con menú horizontal compacto + desplegable Más */}
      <div className="bg-white rounded-xl shadow-xs border border-gray-200 w-full">
        {/* Barra horizontal SIN scrollbar horizontal (las opciones sobrantes pasan a "Más ▾") */}
        <div
          ref={tabBarRef}
          className="flex items-center justify-between gap-1.5 p-2 bg-gray-50/90 border-b border-gray-200 rounded-t-xl relative"
        >
          <div className="flex items-center gap-1 min-w-0">
            {primaryTabs.map((tab) => {
              const isSelected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  title={tab.desc}
                  onClick={() => handleTabChange(tab.id)}
                  className={`shrink-0 whitespace-nowrap inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg transition-all duration-150 font-bold text-xs cursor-pointer ${
                    isSelected
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'bg-white text-gray-600 border border-gray-200/80 hover:bg-gray-100 hover:text-gray-900'
                  }`}
                >
                  <span className={isSelected ? 'text-white [&>svg]:text-white' : ''}>
                    {tab.icon}
                  </span>
                  <span>{tab.name}</span>
                </button>
              );
            })}

            {overflowTabs.length > 0 && (
              <div className="relative shrink-0">
                <button
                  type="button"
                  onClick={() => setIsMoreOpen((prev) => !prev)}
                  className={`whitespace-nowrap inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg font-bold text-xs transition-all cursor-pointer ${
                    activeInOverflow
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'bg-white text-gray-700 border border-gray-200 hover:bg-gray-100'
                  }`}
                  aria-expanded={isMoreOpen}
                >
                  <span>{activeInOverflow ? `Más · ${currentTabMeta.name}` : 'Más'}</span>
                  <ChevronDown size={13} className={`transition-transform ${isMoreOpen ? 'rotate-180' : ''}`} />
                </button>

                {isMoreOpen && (
                  <>
                    <div className="fixed inset-0 z-30" onClick={() => setIsMoreOpen(false)} />
                    <div className="absolute left-0 sm:right-0 sm:left-auto top-full mt-1.5 w-52 bg-white border border-gray-200 rounded-xl shadow-xl p-1.5 z-40 space-y-0.5">
                      {overflowTabs.map((tab) => {
                        const isSelected = activeTab === tab.id;
                        return (
                          <button
                            key={tab.id}
                            type="button"
                            title={tab.desc}
                            onClick={() => handleTabChange(tab.id)}
                            className={`w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-bold text-left transition-colors cursor-pointer ${
                              isSelected
                                ? 'bg-blue-600 text-white'
                                : 'text-gray-700 hover:bg-gray-100'
                            }`}
                          >
                            <span className={isSelected ? 'text-white [&>svg]:text-white' : ''}>
                              {tab.icon}
                            </span>
                            <span className="truncate">{tab.name}</span>
                          </button>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {isSuperAdmin && (
              <button
                type="button"
                onClick={handleDownloadBackup}
                disabled={backingUp}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-60 border border-emerald-200 text-emerald-700 rounded-lg text-[11px] font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                title="Descargar respaldo JSON completo (sin contraseñas)"
              >
                <Download size={13} />
                <span className="hidden md:inline">{backingUp ? 'Generando...' : 'Respaldo JSON'}</span>
              </button>
            )}
            {can(user, 'productos.reglas.configurar') && (
              <Link
                to="/inventario?tab=politicas"
                className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1.5 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-700 rounded-lg text-[11px] font-bold transition-colors whitespace-nowrap shrink-0"
                title="Ir a Reglas Comerciales"
              >
                <Sliders size={13} />
                <span className="hidden md:inline">Reglas</span>
              </Link>
            )}
          </div>
        </div>

        {/* Contenido Principal compacto a ancho completo */}
        <div className="p-2.5 sm:p-3.5 min-w-0">
          {activeTab === 'sucursales' && <BranchManager user={user} />}
          {activeTab === 'cajas' && <CajasManager user={user} />}
          {activeTab === 'tasa_cambio' && <ExchangeRateManager user={user} />}
          {activeTab === 'impresion' && <PrintFormatEditor user={user} />}
          {activeTab === 'consecutivos' && <ConsecutivosManager user={user} />}
          {activeTab === 'notificaciones' && <NotificacionesEmailManager user={user} />}
          {activeTab === 'tienda_online' && <TiendaOnlineManager user={user} />}
          {activeTab === 'seguridad' && isSuperAdmin && APP_FEATURE_FLAGS.SHOW_DEV_TOOLS && <SeguridadFase1Manager />}
          {activeTab === 'mantenimiento' && APP_FEATURE_FLAGS.SHOW_FACTORY_RESET_TOOLS && <MaintenanceManager user={user} />}
        </div>
      </div>
    </div>
  );
}
