import React, { useState } from 'react';
import { Settings, Building2, Printer, Hash, ShieldAlert, ShieldCheck, Store, Wrench, DollarSign, Mail, Globe } from 'lucide-react';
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

export default function Catalogos() {
  const { user } = useAuth();
  const isAdminOrSuper = user?.rol === 'SuperAdmin' || user?.rol === 'Administrador';
  const [activeTab, setActiveTab] = useState('sucursales');

  const tabs = [
    { 
      id: 'sucursales', 
      name: 'Sucursales y Sedes', 
      icon: <Building2 size={18} />,
      desc: 'Administración de sedes, encargados, direcciones y prefijos de sucursal.'
    },
    { 
      id: 'cajas', 
      name: 'Cajas Registradoras', 
      icon: <Store size={18} />,
      desc: 'Gestión de terminales de cobro, asignación de vendedores y control de turnos.'
    },
    { 
      id: 'tasa_cambio', 
      name: 'Moneda y Tasa de Cambio', 
      icon: <DollarSign size={18} className="text-emerald-500" />,
      desc: 'Tasa oficial USD/NIO, parámetros cambiarios y bimonetarios del ERP.'
    },
    { 
      id: 'impresion', 
      name: 'Formatos Imprimibles', 
      icon: <Printer size={18} />,
      desc: 'Editor WYSIWYG de tickets térmicos (80mm/58mm), encabezados y garantías.'
    },
    { 
      id: 'consecutivos', 
      name: 'Folios y Códigos', 
      icon: <Hash size={18} />,
      desc: 'Reglas de correlativos de factura, numeración inicial y formato de códigos visibles.'
    },
    { 
      id: 'notificaciones', 
      name: 'Notificaciones Email', 
      icon: <Mail size={18} className="text-blue-500" />,
      desc: 'Alertas automáticas al correo elmingomecanico@gmail.com por entradas, salidas, traspasos y entregas.'
    },
    { 
      id: 'tienda_online', 
      name: 'Tienda Online (Pública)', 
      icon: <Globe size={18} className="text-indigo-500" />,
      desc: 'Controla qué información ve el público en la tienda en línea (precios, existencias, servicios, WhatsApp).'
    },
    ...(isAdminOrSuper
      ? [{
          id: 'auditoria',
          name: 'Bitácora de Auditoría',
          icon: <ShieldCheck size={18} className="text-emerald-500" />,
          desc: 'Registro inmutable de anulaciones, eliminaciones, desactivaciones y autorizaciones sensibles.'
        }]
      : []),
    ...(APP_FEATURE_FLAGS.SHOW_FACTORY_RESET_TOOLS
      ? [{
          id: 'mantenimiento', 
          name: 'Puesta a Cero & Mantenimiento', 
          icon: <Wrench size={18} className="text-amber-500" />,
          desc: 'Purga de transacciones de prueba, puesta a cero de existencias y auditoría de códigos duplicados.'
        }]
      : [])
  ];

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      
      {/* Encabezado */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h1 className="text-2xl font-black text-gray-800 flex items-center gap-2">
            <Settings className="text-gray-700" /> 
            Configuración del Sistema
          </h1>
          <p className="text-gray-500 text-sm">
            Parámetros delicados de empresa: sedes, formatos de impresión térmica y folios de facturación.
          </p>
        </div>

        <div className="flex items-center gap-2 px-3 py-1.5 bg-amber-50 border border-amber-200 text-amber-800 rounded-xl text-xs font-bold">
          <ShieldAlert size={16} className="text-amber-600" />
          <span>Panel de Administración (SuperAdmin)</span>
        </div>
      </div>

      <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden flex flex-col md:flex-row">
        
        {/* Sidebar de Tabs */}
        <div className="w-full md:w-64 bg-gray-50/50 border-r border-gray-100 p-4 space-y-1.5 shrink-0">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl transition-all duration-200 font-bold text-sm text-left ${
                activeTab === tab.id 
                  ? 'bg-blue-600 text-white shadow-md shadow-blue-200' 
                  : 'text-gray-600 hover:bg-gray-100'
              }`}
            >
              <span className={activeTab === tab.id ? 'text-white' : 'text-gray-500'}>
                {tab.icon}
              </span>
              <span className="truncate">{tab.name}</span>
            </button>
          ))}
        </div>

        {/* Contenido Principal */}
        <div className="flex-1 p-4 sm:p-6 min-w-0">
          {activeTab === 'sucursales' && <BranchManager user={user} />}
          {activeTab === 'cajas' && <CajasManager user={user} />}
          {activeTab === 'tasa_cambio' && <ExchangeRateManager user={user} />}
          {activeTab === 'impresion' && <PrintFormatEditor />}
          {activeTab === 'consecutivos' && <ConsecutivosManager user={user} />}
          {activeTab === 'notificaciones' && <NotificacionesEmailManager user={user} />}
          {activeTab === 'tienda_online' && <TiendaOnlineManager user={user} />}
          {activeTab === 'auditoria' && isAdminOrSuper && <AuditoriaViewer />}
          {activeTab === 'mantenimiento' && APP_FEATURE_FLAGS.SHOW_FACTORY_RESET_TOOLS && <MaintenanceManager user={user} />}
        </div>
      </div>
    </div>
  );
}
