/**
 * Utilidades compartidas de fecha local (evita el desfase UTC después de las 6:00 PM en Nicaragua)
 * y desglose preciso de facturas entre Repuestos, Servicios de Taller y Otros Servicios.
 */

export const getLocalDateKey = (dateInput = new Date()) => {
  if (!dateInput) return '';
  if (typeof dateInput === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateInput.trim())) {
    return dateInput.trim();
  }
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-CA');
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
