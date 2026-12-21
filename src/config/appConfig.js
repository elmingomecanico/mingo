/**
 * Configuración centralizada y banderas de funcionalidades del ERP Taller El Mingo.
 */

export const APP_FEATURE_FLAGS = {
  /**
   * Cambiar a `true` únicamente si en el futuro se requiere reactivar
   * las herramientas de "Puesta a Cero & Mantenimiento" y "Restablecer" consecutivos.
   */
  SHOW_FACTORY_RESET_TOOLS: false,

  /**
   * Herramientas temporales de desarrollo, migración de folios y panel de
   * diagnóstico/sincronización de Seguridad (Fase 1).
   * Cambiar a `true` únicamente cuando se requiera mantenimiento técnico.
   */
  SHOW_DEV_TOOLS: false
};

export const APP_INFO = {
  appName: 'ERP Taller y Repuestos El Mingo',
  shortName: 'El Mingo ERP',
  version: '1.0.0',
  releaseDate: 'Diciembre 2026',
  companyName: 'Rayo AIS',
  copyrightOwner: 'Rayo AIS',
  copyrightYear: '2026',
  copyrightText: 'Rayo AIS © 2026',
  licensedTo: 'Taller y Repuestos El Mingo',
  supportContact: 'Santos Rayo',
  supportName: 'Rayo AIS — Soporte Técnico',
  supportEmail: 'serh84@gmail.com',
  supportPhone: '+505 5820 4085',
  supportPhoneRaw: '58204085',
  supportWhatsapp: '50558204085',
  supportHours: 'Lunes a Sábado, 8:00 AM - 6:00 PM',
  website: 'https://mingo-wnm.pages.dev',
  regime: 'Régimen de Cuota Fija — Nicaragua'
};

export const DEFAULT_UNIDADES_CATALOG = {
  u_unidad: { nombre: 'Unidad', descripcion: 'Pieza o artículo individual' },
  u_litro: { nombre: 'Litro', descripcion: 'Medida de volumen para aceites y líquidos (1 L)' },
  u_cuarto: { nombre: 'Cuarto', descripcion: 'Presentación de cuarto de galón / litro (1/4)' },
  u_galon: { nombre: 'Galón', descripcion: 'Envase o medida por galón' },
  u_ml: { nombre: 'Mililitro (ml)', descripcion: 'Presentación pequeña en mililitros' },
  u_par: { nombre: 'Par', descripcion: 'Juego de 2 piezas (espejos, puños, pastillas)' },
  u_juego: { nombre: 'Juego / Kit', descripcion: 'Conjunto o kit completo de piezas' },
  u_caja: { nombre: 'Caja', descripcion: 'Empaque o presentación en caja' },
  u_metro: { nombre: 'Metro', descripcion: 'Medida lineal (mangueras, cables, cadenas)' },
  u_libra: { nombre: 'Libra', descripcion: 'Medida de peso (grasas, materiales)' },
  u_kg: { nombre: 'Kg', descripcion: 'Kilogramo' },
  u_bote: { nombre: 'Bote / Frasco', descripcion: 'Envase o frasco unitario' }
};

export const DEFAULT_UNIDADES_MEDIDA = Object.values(DEFAULT_UNIDADES_CATALOG).map((u) => u.nombre);
