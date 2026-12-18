/**
 * Utilidades compartidas de fecha local (evita el desfase UTC después de las 6:00 PM en Nicaragua),
 * filtrado por sucursal/período y desglose preciso de facturas entre Repuestos, Servicios de Taller y Otros Servicios.
 */

export const getDocBranch = (doc) => doc?.id_sucursal || doc?.sucursal || 'SUC-01';

export const getLocalDateKey = (dateInput = new Date()) => {
  if (!dateInput) return '';
  if (typeof dateInput === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateInput.trim())) {
    return dateInput.trim();
  }
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-CA');
};

export const getOffsetDateKey = (daysOffset = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + Number(daysOffset || 0));
  return getLocalDateKey(d);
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
      return fechaEspecifica ? `Fecha: ${fechaEspecifica}` : 'Fecha específica';
    case 'rango': {
      if (fechaDesde && fechaHasta) return `Del ${fechaDesde} al ${fechaHasta}`;
      if (fechaDesde) return `Desde ${fechaDesde}`;
      if (fechaHasta) return `Hasta ${fechaHasta}`;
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

    venta.items.forEach((it) => {
      const qty = Number(it.cantidad ?? it.qty ?? 1) || 0;
      const pu = Number(it.precio_unitario ?? it.price ?? 0) || 0;
      const desc = Number(it.descuento || 0) || 0;
      const lineTotal =
        it.subtotal !== undefined && it.subtotal !== null
          ? Number(it.subtotal) || 0
          : Math.max(0, qty * pu - desc);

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

    const round2 = (n) => Math.round(n * 100) / 100;
    return {
      total: round2(total),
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
