import React, { useState } from 'react';
import {
  Info, ShieldCheck, Mail, MessageCircle, Clock, Copy, Check,
  Cpu, Globe, Award, FileText, Phone, User, Building2
} from 'lucide-react';
import toast from 'react-hot-toast';
import { useAuth } from '../context/AuthContext';
import { APP_INFO } from '../config/appConfig';
import logoIcon from '../assets/logo-icon.jpg';
import rayoAisLogo from '../assets/rayo-ais-logo.jpg';
import { formatDateTimeNI } from '../utils/dateUtils';

export default function AcercaDe() {
  const { user, sucursalActiva } = useAuth();
  const [copiedDiag, setCopiedDiag] = useState(false);

  const handleCopyDiag = () => {
    const diagText = [
      `${APP_INFO.appName} v${APP_INFO.version} (${APP_INFO.releaseDate})`,
      `Copyright: ${APP_INFO.copyrightText}`,
      `Soporte: ${APP_INFO.supportContact} (${APP_INFO.supportPhone} / ${APP_INFO.supportEmail})`,
      `Régimen: ${APP_INFO.regime}`,
      `Usuario: ${user?.nombre_completo || user?.usuario || 'N/A'} (${user?.rol || 'N/A'})`,
      `Sucursal Activa: ${sucursalActiva || user?.id_sucursal || 'N/A'}`,
      `URL: ${window.location.origin}`,
      `Fecha/Hora Nicaragua (GMT-6): ${formatDateTimeNI(new Date())}`,
      `Navegador: ${navigator.userAgent}`
    ].join('\n');

    navigator.clipboard?.writeText(diagText);
    setCopiedDiag(true);
    toast.success('Datos de diagnóstico copiados para soporte técnico');
    setTimeout(() => setCopiedDiag(false), 2500);
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6 animate-in fade-in duration-500">
      {/* HERO BRANDING CARD */}
      <div className="bg-gradient-to-br from-blue-950 via-blue-900 to-slate-900 text-white rounded-3xl p-6 sm:p-8 shadow-lg border border-blue-800/50 relative overflow-hidden">
        <div className="flex flex-col sm:flex-row items-center sm:items-start gap-6 relative z-10">
          <img
            src={logoIcon}
            alt={APP_INFO.shortName}
            className="w-24 h-24 sm:w-28 sm:h-28 rounded-full border-4 border-amber-400/70 shadow-2xl object-cover shrink-0 bg-white"
          />
          <div className="flex-1 text-center sm:text-left space-y-2.5">
            <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
              <span className="bg-amber-400 text-blue-950 text-xs font-black px-3 py-1 rounded-full uppercase tracking-wider shadow-xs">
                Versión {APP_INFO.version}
              </span>
              <span className="bg-white/15 text-blue-100 text-xs font-bold px-3 py-1 rounded-full border border-white/20">
                {APP_INFO.releaseDate}
              </span>
              <span className="bg-emerald-500/20 text-emerald-200 text-xs font-bold px-3 py-1 rounded-full border border-emerald-400/30">
                {APP_INFO.regime}
              </span>
            </div>

            <h1 className="text-2xl sm:text-3xl font-black tracking-tight">
              {APP_INFO.appName}
            </h1>
            <p className="text-sm text-blue-200 max-w-2xl leading-relaxed">
              Plataforma integral en la nube para gestión de inventario multisucursal, facturación POS,
              órdenes de trabajo de taller, compras, kardex, contabilidad, recursos humanos y tienda en línea.
            </p>

            <div className="pt-1 flex justify-center sm:justify-start">
              <div className="inline-flex items-center gap-2.5 bg-white text-slate-900 px-3.5 py-1.5 rounded-xl shadow-md">
                <img
                  src={rayoAisLogo}
                  alt={APP_INFO.companyName}
                  className="h-6 w-auto object-contain"
                />
                <span className="text-xs font-black tracking-wide text-slate-800 border-l border-slate-200 pl-2.5">
                  Desarrollado por {APP_INFO.companyName}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* GRID: DERECHOS DE AUTOR & SOPORTE TÉCNICO */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* DERECHOS DE AUTOR Y LICENCIA */}
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-6 space-y-4 flex flex-col justify-between">
          <div className="space-y-4">
            <div className="flex items-center gap-3 border-b border-gray-100 pb-3">
              <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center">
                <Award size={20} />
              </div>
              <div>
                <h2 className="font-black text-gray-900 text-base">Derechos de Autor y Licencia</h2>
                <p className="text-xs text-gray-500">Propiedad intelectual y licencia de uso comercial</p>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-4 flex items-center justify-center shadow-2xs">
              <img
                src={rayoAisLogo}
                alt={APP_INFO.companyName}
                className="h-16 sm:h-20 w-auto object-contain"
              />
            </div>

            <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-4 space-y-2">
              <p className="text-sm font-black text-slate-900">
                {APP_INFO.copyrightText}
              </p>
              <p className="text-xs text-slate-600 leading-relaxed">
                Todos los derechos reservados. Software empresarial desarrollado por{' '}
                <strong>{APP_INFO.companyName}</strong> y licenciado para uso comercial de{' '}
                <strong>{APP_INFO.licensedTo}</strong> en sus sucursales autorizadas.
              </p>
            </div>

            <div className="space-y-2 text-xs text-gray-600">
              <div className="flex items-center gap-2">
                <ShieldCheck size={15} className="text-emerald-600 shrink-0" />
                <span>Auditoría de operaciones, consecutivos atómicos y respaldo en la nube activos.</span>
              </div>
              <div className="flex items-center gap-2">
                <FileText size={15} className="text-blue-600 shrink-0" />
                <span>Prohibida la reproducción, distribución o modificación no autorizada del código fuente.</span>
              </div>
            </div>
          </div>

          <div className="pt-3 border-t border-gray-100 flex items-center justify-between text-xs text-gray-500">
            <span>Edición Producción</span>
            <span className="font-mono font-bold text-blue-700 bg-blue-50 px-2.5 py-0.5 rounded-full">
              v{APP_INFO.version}
            </span>
          </div>
        </div>

        {/* SOPORTE TÉCNICO */}
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-6 space-y-4 flex flex-col justify-between">
          <div className="space-y-4">
            <div className="flex items-center gap-3 border-b border-gray-100 pb-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center">
                <Info size={20} />
              </div>
              <div>
                <h2 className="font-black text-gray-900 text-base">Soporte Técnico</h2>
                <p className="text-xs text-gray-500">{APP_INFO.companyName} • Atención y Mantenimiento</p>
              </div>
            </div>

            <div className="space-y-2.5 text-xs sm:text-sm">
              <div className="flex items-center gap-2.5 text-gray-700">
                <Building2 size={16} className="text-indigo-600 shrink-0" />
                <span className="font-black text-slate-900">{APP_INFO.companyName}</span>
              </div>
              <div className="flex items-center gap-2.5 text-gray-700">
                <User size={16} className="text-blue-700 shrink-0" />
                <span>Especialista: <strong className="text-slate-900">{APP_INFO.supportContact}</strong></span>
              </div>
              <div className="flex items-center gap-2.5 text-gray-700">
                <Phone size={16} className="text-emerald-600 shrink-0" />
                <a href={`tel:+${APP_INFO.supportWhatsapp}`} className="font-bold text-slate-900 hover:text-emerald-700 hover:underline">
                  {APP_INFO.supportPhone}
                </a>
              </div>
              <div className="flex items-center gap-2.5 text-gray-700">
                <Mail size={16} className="text-blue-600 shrink-0" />
                <a href={`mailto:${APP_INFO.supportEmail}`} className="font-bold text-blue-700 hover:underline break-all">
                  {APP_INFO.supportEmail}
                </a>
              </div>
              <div className="flex items-center gap-2.5 text-gray-600">
                <Clock size={16} className="text-amber-600 shrink-0" />
                <span>{APP_INFO.supportHours}</span>
              </div>
              <div className="flex items-center gap-2.5 text-gray-600">
                <Globe size={16} className="text-indigo-600 shrink-0" />
                <a href={APP_INFO.website} target="_blank" rel="noopener noreferrer" className="text-indigo-700 hover:underline truncate">
                  {APP_INFO.website}
                </a>
              </div>
            </div>
          </div>

          <div className="pt-3 border-t border-gray-100 flex flex-wrap gap-2.5">
            <a
              href={`https://wa.me/${APP_INFO.supportWhatsapp}?text=${encodeURIComponent(`Hola ${APP_INFO.supportContact} (Soporte Técnico ${APP_INFO.companyName}), consulto desde ${APP_INFO.shortName} v${APP_INFO.version} (Sede: ${sucursalActiva || user?.id_sucursal || 'N/A'}).`)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs px-4 py-2.5 rounded-xl flex items-center justify-center gap-1.5 shadow-sm transition-all"
            >
              <MessageCircle size={15} />
              Contactar WhatsApp
            </a>

            <button
              type="button"
              onClick={handleCopyDiag}
              className="bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 font-bold text-xs px-4 py-2.5 rounded-xl flex items-center justify-center gap-1.5 transition-all cursor-pointer"
            >
              {copiedDiag ? <Check size={15} className="text-emerald-600" /> : <Copy size={15} />}
              {copiedDiag ? 'Copiado' : 'Copiar Diagnóstico'}
            </button>
          </div>
        </div>
      </div>

      {/* INFORMACIÓN TÉCNICA DEL SISTEMA */}
      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-6">
        <div className="flex items-center gap-2 mb-4">
          <Cpu size={18} className="text-indigo-600" />
          <h3 className="font-black text-gray-800 text-sm uppercase tracking-wider">
            Arquitectura & Sesión Actual
          </h3>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="bg-gray-50 border border-gray-100 rounded-xl p-3">
            <span className="text-gray-400 font-bold uppercase block text-[10px]">Plataforma Web / PWA</span>
            <span className="font-bold text-gray-800 mt-0.5 block">React 19 + Vite PWA + Cloudflare Pages</span>
          </div>
          <div className="bg-gray-50 border border-gray-100 rounded-xl p-3">
            <span className="text-gray-400 font-bold uppercase block text-[10px]">Base de Datos & Storage</span>
            <span className="font-bold text-gray-800 mt-0.5 block">Firebase RTDB + Cloudflare R2</span>
          </div>
          <div className="bg-gray-50 border border-gray-100 rounded-xl p-3">
            <span className="text-gray-400 font-bold uppercase block text-[10px]">Sesión Activa</span>
            <span className="font-bold text-gray-800 mt-0.5 block truncate">
              {user?.nombre_completo || 'Usuario'} ({user?.rol || 'Personal'})
            </span>
          </div>
          <div className="bg-gray-50 border border-gray-100 rounded-xl p-3">
            <span className="text-gray-400 font-bold uppercase block text-[10px]">Sucursal de Trabajo</span>
            <span className="font-mono font-bold text-blue-700 mt-0.5 block">
              {sucursalActiva || user?.id_sucursal || 'SUC-01'}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
