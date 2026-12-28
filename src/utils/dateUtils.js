/**
 * Utilidades compartidas de fecha/hora estrictamente en horario de Nicaragua (America/Managua, GMT-6 fijo),
 * formato visual estándar `DD MMM AAAA` (ej. `18 DIC 2026`), filtrado por sucursal/período y desglose de facturas.
 */

export const NICARAGUA_TZ = 'America/Managua';
const MESES_NI = ['ENE', 'FEB', 'MAR', 'ABR', 'MAY', 'JUN', 'JUL', 'AGO', 'SEP', 'OCT', 'NOV', 'DIC'];

const extractNicaraguaParts = (dateInput = new Date()) => {
  if (!dateInput) return null;
  if (typeof dateInput === 'string') {
    const m = dateInput.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (m) {
      return { year: m[1], month: m[2], day: m[3], hour: '12', minute: '00', second: '00', dateOnly: true };
    }
  }
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(d.getTime())) return null;

  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: NICARAGUA_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  }).formatToParts(d);

  const map = {};
  parts.forEach((p) => {
    if (p.type !== 'literal') map[p.type] = p.value;
  });

  // Normalizar medianoche en algunos motores Intl que devuelven "24"
  const hour24 = map.hour === '24' ? '00' : (map.hour || '00');
  return {
    year: map.year,
    month: map.month,
    day: map.day,
    hour: hour24,
    minute: map.minute || '00',
    second: map.second || '00',
    dateOnly: false,
    dateObj: d
  };
};

export const getDocBranch = (doc) => doc?.id_sucursal || doc?.sucursal || 'SUC-01';

export const getLocalDateKey = (dateInput = new Date()) => {
  const parts = extractNicaraguaParts(dateInput);
  if (!parts) return '';
  return `${parts.year}-${parts.month}-${parts.day}`;
};

export const getOffsetDateKey = (daysOffset = 0) => {
  const todayKey = getLocalDateKey();
  const base = new Date(`${todayKey}T12:00:00Z`);
  base.setUTCDate(base.getUTCDate() + Number(daysOffset || 0));
  const y = base.getUTCFullYear();
  const m = String(base.getUTCMonth() + 1).padStart(2, '0');
  const d = String(base.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

/**
 * Formatea una fecha como `18 DIC 2026` en horario de Nicaragua (GMT-6).
 */
export const formatDateNI = (dateInput, fallback = '-') => {
  if (!dateInput) return fallback;
  const parts = extractNicaraguaParts(dateInput);
  if (!parts) return typeof dateInput === 'string' ? dateInput : fallback;
  const monthIdx = Math.max(0, Math.min(11, Number(parts.month) - 1));
  return `${parts.day} ${MESES_NI[monthIdx]} ${parts.year}`;
};

/**
 * Formatea la hora en 12h (`09:10 p. m.`) en horario de Nicaragua (GMT-6).
 */
export const formatTimeNI = (dateInput, includeSeconds = false, fallback = '') => {
  if (!dateInput) return fallback;
  const parts = extractNicaraguaParts(dateInput);
  if (!parts || parts.dateOnly || !parts.dateObj) return fallback;
  return new Intl.DateTimeFormat('es-NI', {
    timeZone: NICARAGUA_TZ,
    hour: '2-digit',
    minute: '2-digit',
    ...(includeSeconds ? { second: '2-digit' } : {}),
    hour12: true
  }).format(parts.dateObj);
};

/**
 * Formatea fecha y hora como `18 DIC 2026, 09:10 p. m.` en horario de Nicaragua (GMT-6).
 */
export const formatDateTimeNI = (dateInput, fallback = '-', includeSeconds = false) => {
  if (!dateInput) return fallback;
  const dateStr = formatDateNI(dateInput, '');
  if (!dateStr) return typeof dateInput === 'string' ? dateInput : fallback;
  const timeStr = formatTimeNI(dateInput, includeSeconds, '');
  return timeStr ? `${dateStr}, ${timeStr}` : dateStr;
};

/**
 * Devuelve `YYYY-MM-DDTHH:mm` en horario de Nicaragua (GMT-6) para `<input type="datetime-local">`.
 */
export const toNicaraguaDateTimeInput = (dateInput = new Date()) => {
  const parts = extractNicaraguaParts(dateInput);
  if (!parts) return '';
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
};

export const matchesDateFilter = (
  dateInput,
  { periodo = 'todo', fechaEspecifica = '', fechaDesde = '', fechaHasta = '' } = {}
) => {
  if (!periodo || periodo === 'todo' || periodo === 'todas') return true;
  const dk = getLocalDateKey(dateInput);
  if (!dk) return false;

  const today = getLocalDateKey();
  if (periodo === 'hoy') return dk === today;
  if (periodo === 'ayer') return dk === getOffsetDateKey(-1);
  if (periodo === 'fecha') return !fechaEspecifica || dk === fechaEspecifica;
  if (periodo === 'rango') {
    if (fechaDesde && dk < fechaDesde) return false;
    if (fechaHasta && dk > fechaHasta) return false;
    return true;
  }
  if (periodo === 'semana') {
    return dk >= getOffsetDateKey(-6) && dk <= today;
  }
  if (periodo === 'mes') return dk.slice(0, 7) === today.slice(0, 7);
  if (periodo === 'año') return dk.slice(0, 4) === today.slice(0, 4);
  return true;
};

export const getPeriodLabel = ({
  periodo = 'todo',
  fechaEspecifica = '',
  fechaDesde = '',
  fechaHasta = ''
} = {}) => {
  switch (periodo) {
    case 'hoy':
      return 'Hoy';
    case 'ayer':
      return 'Ayer';
    case 'fecha':
      return fechaEspecifica ? `Fecha: ${formatDateNI(fechaEspecifica)}` : 'Fecha específica';
    case 'rango': {
      if (fechaDesde && fechaHasta) return `Del ${formatDateNI(fechaDesde)} al ${formatDateNI(fechaHasta)}`;
      if (fechaDesde) return `Desde ${formatDateNI(fechaDesde)}`;
      if (fechaHasta) return `Hasta ${formatDateNI(fechaHasta)}`;
      return 'Rango de fechas';
    }
    case 'semana':
      return 'Últimos 7 días';
    case 'mes':
      return 'Este Mes';
    case 'año':
      return 'Este Año';
    default:
      return 'Todo el Histórico';
  }
};

export const getSaleBreakdown = (venta) => {
  const total = Number(venta?.total || 0);
  if (Array.isArray(venta?.items) && venta.items.length > 0) {
    let productos = 0;
    let serviciosTaller = 0;
    let serviciosGenerales = 0;

    const round2 = (n) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
    let totalBruto = 0;
    venta.items.forEach((it) => {
      const qtyOrig = Number(it.cantidad ?? it.qty ?? 1) || 0;
      const qtyDev = Math.max(0, Number(it.cantidad_devuelta || 0) || 0);
      const qtyNet = Math.max(0, qtyOrig - qtyDev);
      const pu = Number(it.precio_unitario ?? it.price ?? 0) || 0;
      const desc = Number(it.descuento || 0) || 0;
      const rawLineTotal =
        it.subtotal !== undefined && it.subtotal !== null
          ? Number(it.subtotal) || 0
          : Math.max(0, qtyOrig * pu - desc);
      totalBruto += rawLineTotal;
      const factorNeto = qtyOrig > 0 ? (qtyNet / qtyOrig) : 1;
      const lineTotal = round2(rawLineTotal * factorNeto);

      if (it.type === 'servicio') {
        if (it.requiere_mecanico === false) {
          serviciosGenerales += lineTotal;
        } else {
          serviciosTaller += lineTotal;
        }
      } else {
        productos += lineTotal;
      }
    });

    const totalNeto = round2(Math.max(0, total - Number(venta?.total_devuelto || 0)));
    return {
      total: totalNeto,
      totalBruto: round2(totalBruto || total),
      productos: round2(productos),
      serviciosTotal: round2(serviciosTaller + serviciosGenerales),
      serviciosTaller: round2(serviciosTaller),
      serviciosGenerales: round2(serviciosGenerales)
    };
  }

  const productos = Number(venta?.total_productos ?? 0);
  const serviciosTotal = Number(venta?.total_servicios ?? 0);
  const serviciosTaller =
    venta?.total_servicios_taller !== undefined && venta?.total_servicios_taller !== null
      ? Number(venta.total_servicios_taller) || 0
      : serviciosTotal;
  const serviciosGenerales = Math.max(0, Math.round((serviciosTotal - serviciosTaller) * 100) / 100);

  return {
    total,
    productos: venta?.total_productos !== undefined ? productos : Math.max(0, total - serviciosTotal),
    serviciosTotal,
    serviciosTaller,
    serviciosGenerales
  };
};

export const formatSucursalLabel = (sucId, sucursalesList = []) => {
  if (!sucId || sucId === 'Todas') return 'Todas las Sucursales';
  const found = (sucursalesList || []).find((s) => s.id === sucId);
  if (!found) return sucId;
  const name = found.nombre || found.name || sucId;
  const code = found.codigo_visible || found.short || found.id;
  return `${name} (${code})`;
};

export const formatSucursalShort = (sucId, sucursalesList = []) => {
  if (!sucId || sucId === 'Todas') return 'Todas';
  const found = (sucursalesList || []).find((s) => s.id === sucId);
  if (!found) return sucId;
  return found.codigo_visible || found.short || found.id || sucId;
};
