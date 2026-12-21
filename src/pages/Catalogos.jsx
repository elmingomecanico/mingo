import React, { useState, useEffect, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Settings, Building2, Printer, Hash, ShieldAlert, ShieldCheck,
  Store, Wrench, DollarSign, Mail, Globe, Sliders
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { APP_FEATURE_FLAGS } from '../config/appConfig';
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
  const isAdminOrSuper = user?.rol === 'SuperAdmin' || user?.rol === 'Administrador';
  const isSuperAdmin = user?.rol === 'SuperAdmin';
  const [searchParams, setSearchParams] = useSearchParams();

  const tabs = useMemo(() => [
    {
      id: 'sucursales',
      name: 'Sucursales y Sedes',
      icon: <Building2 size={16} />,
      desc: 'Administración de sedes, encargados, direcciones y prefijos de sucursal.'
    },
    {
      id: 'cajas',
      name: 'Cajas Registradoras',
      icon: <Store size={16} />,
      desc: 'Gestión de terminales de cobro, asignación de vendedores y control de turnos.'
    },
    {
      id: 'tasa_cambio',
      name: 'Moneda y Tasa',
      icon: <DollarSign size={16} className="text-emerald-500" />,
      desc: 'Tasa oficial USD/NIO, parámetros cambiarios y bimonetarios del ERP.'
    },
    {
      id: 'impresion',
      name: 'Formatos Imprimibles',
      icon: <Printer size={16} />,
      desc: 'Editor WYSIWYG de tickets térmicos (80mm/58mm), encabezados y garantías.'
    },
    {
      id: 'consecutivos',
      name: 'Folios y Códigos',
      icon: <Hash size={16} />,
      desc: 'Reglas de correlativos de factura, numeración inicial y formato de códigos visibles.'
    },
    {
      id: 'notificaciones',
      name: 'Notificaciones Email',
      icon: <Mail size={16} className="text-blue-500" />,
      desc: 'Alertas automáticas por correo para entradas, salidas, traspasos y entregas.'
    },
    {
      id: 'tienda_online',
      name: 'Tienda Online',
      icon: <Globe size={16} className="text-indigo-500" />,
      desc: 'Controla qué información ve el público en la tienda en línea (precios, existencias, servicios, WhatsApp).'
    },
    ...(isSuperAdmin && APP_FEATURE_FLAGS.SHOW_DEV_TOOLS
      ? [{
          id: 'seguridad',
          name: 'Seguridad (Fase 1)',
          icon: <ShieldCheck size={16} className="text-rose-500" />,
          desc: 'Migración a Firebase Authentication, verificación de variables R2 en Cloudflare Pages y preparación para Paso B.'
        }]
      : []),
    ...(isAdminOrSuper
      ? [{
          id: 'auditoria',
          name: 'Bitácora de Auditoría',
          icon: <ShieldCheck size={16} className="text-emerald-500" />,
          desc: 'Registro inmutable de anulaciones, eliminaciones, desactivaciones y autorizaciones sensibles.'
        }]
      : []),
    ...(APP_FEATURE_FLAGS.SHOW_FACTORY_RESET_TOOLS
      ? [{
          id: 'mantenimiento',
          name: 'Puesta a Cero',
          icon: <Wrench size={16} className="text-amber-500" />,
          desc: 'Purga de transacciones de prueba, puesta a cero de existencias y auditoría de códigos duplicados.'
        }]
      : [])
  ], [isAdminOrSuper, isSuperAdmin]);

  const validTabIds = useMemo(() => tabs.map(t => t.id), [tabs]);

  const resolveTabFromUrl = (rawTab) => {
    return rawTab && validTabIds.includes(rawTab) ? rawTab : 'sucursales';
  };

  const [activeTab, setActiveTab] = useState(() => resolveTabFromUrl(searchParams.get('tab')));

  useEffect(() => {
    const next = resolveTabFromUrl(searchParams.get('tab'));
    if (next !== activeTab) {
      setActiveTab(next);
    }
  }, [searchParams, validTabIds]);

  const handleTabChange = (nextTab) => {
    setActiveTab(nextTab);
    if (nextTab === 'sucursales') {
      setSearchParams({}, { replace: true });
    } else {
      setSearchParams({ tab: nextTab }, { replace: true });
    }
  };

  const isAuditView = activeTab === 'auditoria' && isAdminOrSuper;
  const visibleConfigTabs = tabs.filter(t => t.id !== 'auditoria');
  const currentTabMeta = tabs.find(t => t.id === activeTab) || tabs[0];

  if (isAuditView) {
    return (
      <div className="space-y-4 animate-in fade-in duration-500 w-full">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2.5">
          <p className="text-gray-500 text-xs sm:text-sm">
            Registro inmutable de anulaciones, eliminaciones, desactivaciones y autorizaciones sensibles.
          </p>
          <div className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl text-xs font-bold shrink-0">
            <ShieldCheck size={14} className="text-emerald-600" />
            <span>Solo lectura (Admin)</span>
          </div>
        </div>
        <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-3 sm:p-5 lg:p-6 min-w-0">
          <AuditoriaViewer />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4 animate-in fade-in duration-500 w-full">
      {/* Barra superior compacta */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2.5">
        <p className="text-gray-500 text-xs sm:text-sm">
          Parámetros de empresa, sucursales, impresión térmica, folios y tienda en línea.
        </p>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isAdminOrSuper && (
            <Link
              to="/inventario?tab=politicas"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-700 rounded-xl text-xs font-bold transition-colors"
            >
              <Sliders size={14} />
              Reglas Comerciales
            </Link>
          )}
          <div className="flex items-center gap-1.5 px-3 py-1.5 bg-amber-50 border border-amber-200 text-amber-800 rounded-xl text-xs font-bold">
            <ShieldAlert size={14} className="text-amber-600" />
            <span>Panel Admin</span>
          </div>
        </div>
      </div>

      {/* Contenedor ancho completo con tabs horizontales tipo pill */}
      <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden w-full">
        {/* Barra horizontal deslizable de pestañas (Auditoría tiene su acceso propio en el menú lateral) */}
        <div className="flex gap-1.5 overflow-x-auto scrollbar-hide p-2.5 sm:p-3 bg-gray-50/80 border-b border-gray-100">
          {visibleConfigTabs.map((tab) => {
            const isSelected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => handleTabChange(tab.id)}
                className={`shrink-0 whitespace-nowrap inline-flex items-center gap-2 px-3.5 py-2 rounded-xl transition-all duration-150 font-bold text-xs sm:text-sm cursor-pointer ${
                  isSelected
                    ? 'bg-blue-600 text-white shadow-sm shadow-blue-200'
                    : 'bg-white text-gray-600 border border-gray-200/80 hover:bg-gray-100 hover:text-gray-800'
                }`}
              >
                <span className={isSelected ? 'text-white' : ''}>
                  {tab.icon}
                </span>
                <span>{tab.name}</span>
              </button>
            );
          })}
        </div>

        {/* Banda sutil con la descripción de la pestaña activa */}
        {currentTabMeta?.desc && (
          <div className="px-4 sm:px-6 py-2.5 bg-blue-50/40 border-b border-gray-100 text-xs text-gray-600 flex items-center gap-2">
            <span className="text-blue-600 shrink-0">{currentTabMeta.icon}</span>
            <span>{currentTabMeta.desc}</span>
          </div>
        )}

        {/* Contenido Principal a ancho completo */}
        <div className="p-3 sm:p-5 lg:p-6 min-w-0">
          {activeTab === 'sucursales' && <BranchManager user={user} />}
          {activeTab === 'cajas' && <CajasManager user={user} />}
          {activeTab === 'tasa_cambio' && <ExchangeRateManager user={user} />}
          {activeTab === 'impresion' && <PrintFormatEditor />}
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
