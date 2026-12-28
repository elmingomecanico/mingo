import { ref, get } from 'firebase/database';
import { getLocalDateKey } from './dateUtils';

/**
 * Escapa una celda CSV de forma segura (comillas dobles, comas, saltos de línea).
 */
function escapeCsvCell(value) {
  if (value === null || value === undefined) return '';
  let str = String(value);
  // Neutralizar CSV Formula Injection en Excel preservando números negativos puros
  if (/^[=+\-@\t\r]/.test(str) && !/^-?\d+(\.\d+)?$/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r;]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Descarga un archivo CSV compatible con Excel (incluye BOM UTF-8 `\uFEFF`).
 */
export function exportToCSV(filename, headers = [], rows = []) {
  const safeName = String(filename || 'exporte')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/\.csv$/i, '');
  const headerLine = headers.map(escapeCsvCell).join(',');
  const dataLines = rows.map((row) =>
    Array.isArray(row) ? row.map(escapeCsvCell).join(',') : ''
  );
  const csvContent = `\uFEFF${[headerLine, ...dataLines].join('\r\n')}`;
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', `${safeName}_${getLocalDateKey()}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Determina la clave de tramo de antigüedad de saldos (Aging) de una cuenta pendiente.
 * Tramos: 'corriente' | 'd1_30' | 'd31_60' | 'd61_90' | 'd90_plus'
 */
export function getAgingBucketKey(dueDateRaw, referenceDate = new Date()) {
  if (!dueDateRaw) return 'corriente';
  const dueKey = getLocalDateKey(dueDateRaw);
  const todayKey = getLocalDateKey(referenceDate);
  if (!dueKey || !todayKey) return 'corriente';
  const dueMs = new Date(`${dueKey}T00:00:00Z`).getTime();
  const todayMs = new Date(`${todayKey}T00:00:00Z`).getTime();
  const diffDays = Math.floor((todayMs - dueMs) / (1000 * 60 * 60 * 24));
  if (diffDays <= 0) return 'corriente';
  if (diffDays <= 30) return 'd1_30';
  if (diffDays <= 60) return 'd31_60';
  if (diffDays <= 90) return 'd61_90';
  return 'd90_plus';
}

export const AGING_BUCKETS_META = [
  { key: 'corriente', label: 'Corriente', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200', activeCls: 'bg-emerald-600 text-white border-emerald-600' },
  { key: 'd1_30', label: '1–30d', cls: 'bg-amber-50 text-amber-800 border-amber-200', activeCls: 'bg-amber-500 text-white border-amber-500' },
  { key: 'd31_60', label: '31–60d', cls: 'bg-orange-50 text-orange-800 border-orange-200', activeCls: 'bg-orange-500 text-white border-orange-500' },
  { key: 'd61_90', label: '61–90d', cls: 'bg-rose-50 text-rose-800 border-rose-200', activeCls: 'bg-rose-600 text-white border-rose-600' },
  { key: 'd90_plus', label: '+90d', cls: 'bg-red-100 text-red-900 border-red-300', activeCls: 'bg-red-700 text-white border-red-700' }
];

/**
 * Calcula resumen de antigüedad de saldos en 5 tramos.
 */
export function computeAgingSummary(records = [], getDueDateFn, getBalanceFn) {
  const summary = {
    corriente: { amount: 0, count: 0 },
    d1_30: { amount: 0, count: 0 },
    d31_60: { amount: 0, count: 0 },
    d61_90: { amount: 0, count: 0 },
    d90_plus: { amount: 0, count: 0 },
    total: 0,
    totalCount: 0
  };

  records.forEach((rec) => {
    const bal = Number(getBalanceFn(rec) || 0);
    if (bal <= 0) return;
    const key = getAgingBucketKey(getDueDateFn(rec));
    summary[key].amount += bal;
    summary[key].count += 1;
    summary.total += bal;
    summary.totalCount += 1;
  });

  return summary;
}

/**
 * Descarga un respaldo JSON completo de Firebase RTDB omitiendo cualquier campo
 * `password` dentro de `usuarios`.
 */
export async function downloadSanitizedBackup(rtdb) {
  const snap = await get(ref(rtdb));
  if (!snap.exists()) {
    throw new Error('No se encontraron datos para respaldar.');
  }
  const raw = snap.val();
  const sanitized = { ...raw };
  if (sanitized.usuarios && typeof sanitized.usuarios === 'object') {
    const cleanUsers = {};
    Object.entries(sanitized.usuarios).forEach(([k, u]) => {
      if (u && typeof u === 'object') {
        const { password: _omitted, ...safe } = u;
        cleanUsers[k] = safe;
      }
    });
    sanitized.usuarios = cleanUsers;
  }
  if (sanitized.configuracion?.notificaciones && typeof sanitized.configuracion.notificaciones === 'object') {
    const { api_key: _ak, webhook_url: _wu, ...safeNotif } = sanitized.configuracion.notificaciones;
    sanitized.configuracion = {
      ...sanitized.configuracion,
      notificaciones: safeNotif
    };
  }

  const payload = {
    export_metadata: {
      app: 'ERP Taller y Repuestos El Mingo',
      generated_at: new Date().toISOString(),
      sanitized: true
    },
    data: sanitized
  };

  const json = JSON.stringify(payload, null, 2);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', `respaldo_erp_el_mingo_${getLocalDateKey()}.json`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { nodeCount: Object.keys(sanitized).length, sizeKB: Math.round(json.length / 1024) };
}
