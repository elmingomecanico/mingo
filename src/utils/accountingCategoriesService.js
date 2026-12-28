import { ref, onValue, set, push } from 'firebase/database';
import { rtdb } from '../firebase';

const auditCategoryChange = async (accion, referencia, resumen) => {
  try {
    const key = push(ref(rtdb, 'auditoria_sistema')).key;
    await set(ref(rtdb, `auditoria_sistema/${key}`), {
      id: key,
      fecha: new Date().toISOString(),
      modulo: 'Contabilidad / Categorías',
      accion,
      referencia: String(referencia || ''),
      sucursal: 'GLOBAL',
      usuario: 'Administración',
      resumen
    });
  } catch {
    // non-blocking
  }
};

export const DEFAULT_CATEGORIAS_EGRESOS = [
  'Servicios Básicos (Luz, Agua, Internet)',
  'Agente BAC — Retiro / Servicio',
  'Alquiler de Local',
  'Pago a Proveedor (Repuestos/Insumos)',
  'Combustible y Logística',
  'Alimentación y Viáticos',
  'Mantenimiento y Herramientas',
  'Nómina y Adelantos de Salario',
  'Comisiones a Mecánicos',
  'Impuestos y Tasas Municipales',
  'Retiro a Gerencia',
  'Caja Chica',
  'Otros Gastos de Operación'
];

export const DEFAULT_CATEGORIAS_INGRESOS = [
  'Ventas Mostrador y Taller (POS)',
  'Cobro de Crédito (CxC)',
  'Agente BAC — Depósito / Comisión',
  'Cobro / Devolución de Empleado',
  'Inyección de Capital / Aporte Socio',
  'Devolución de Proveedor',
  'Otros Ingresos Extraordinarios'
];

const CATEGORIES_PATH = 'configuracion/categorias_contables';

const makeId = (prefix, idx) =>
  `${prefix}-${idx}-${Math.random().toString(36).slice(2, 6)}`;

const normText = (str) =>
  String(str || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');

const toNormalizedList = (raw, fallbackNames, prefix) => {
  if (!raw) {
    return fallbackNames.map((nombre, idx) => ({
      id: `${prefix}-def-${idx + 1}`,
      nombre,
      activa: true
    }));
  }
  const items = Array.isArray(raw) ? raw : Object.entries(raw).map(([k, v]) => (
    typeof v === 'string' ? { id: k, nombre: v, activa: true } : { id: k, ...v }
  ));

  const seen = new Set();
  const result = [];
  items.forEach((item, idx) => {
    if (!item) return;
    const nombre = (typeof item === 'string' ? item : item.nombre || item.name || '').trim();
    if (!nombre) return;
    const key = normText(nombre);
    if (seen.has(key)) return;
    seen.add(key);
    result.push({
      id: (typeof item === 'object' && item.id) ? String(item.id) : `${prefix}-def-${idx + 1}`,
      nombre,
      activa: typeof item === 'object' ? item.activa !== false : true
    });
  });

  if (result.length === 0) {
    return fallbackNames.map((nombre, idx) => ({
      id: `${prefix}-def-${idx + 1}`,
      nombre,
      activa: true
    }));
  }
  return result;
};

export function getDefaultCategoriesState() {
  return {
    egresos: toNormalizedList(null, DEFAULT_CATEGORIAS_EGRESOS, 'egr'),
    ingresos: toNormalizedList(null, DEFAULT_CATEGORIAS_INGRESOS, 'ing')
  };
}

export function normalizeCategoriesState(raw) {
  if (!raw || typeof raw !== 'object') {
    return getDefaultCategoriesState();
  }
  return {
    egresos: toNormalizedList(raw.egresos, DEFAULT_CATEGORIAS_EGRESOS, 'egr'),
    ingresos: toNormalizedList(raw.ingresos, DEFAULT_CATEGORIAS_INGRESOS, 'ing')
  };
}

export function subscribeAccountingCategories(callback) {
  const catRef = ref(rtdb, CATEGORIES_PATH);
  const unsub = onValue(
    catRef,
    (snap) => {
      if (snap.exists()) {
        callback(normalizeCategoriesState(snap.val()));
      } else {
        callback(getDefaultCategoriesState());
      }
    },
    () => {
      callback(getDefaultCategoriesState());
    }
  );
  return unsub;
}

export async function saveAccountingCategories(nextState) {
  const normalized = normalizeCategoriesState(nextState);
  await set(ref(rtdb, CATEGORIES_PATH), {
    egresos: normalized.egresos,
    ingresos: normalized.ingresos,
    updated_at: new Date().toISOString()
  });
  return normalized;
}

const getBucketKey = (tipo) => (tipo === 'Ingreso' ? 'ingresos' : 'egresos');

export async function addAccountingCategory(tipo, nombre, currentState) {
  const trimmed = String(nombre || '').trim();
  if (!trimmed) throw new Error('Ingresa un nombre válido para la categoría.');

  const base = normalizeCategoriesState(currentState);
  const bucket = getBucketKey(tipo);
  const list = [...base[bucket]];

  const dup = list.find((c) => normText(c.nombre) === normText(trimmed));
  if (dup) {
    if (dup.activa === false) {
      // Reactivar si existía oculta
      const updated = list.map((c) => (c.id === dup.id ? { ...c, activa: true, nombre: trimmed } : c));
      await saveAccountingCategories({ ...base, [bucket]: updated });
      return trimmed;
    }
    throw new Error(`La categoría "${dup.nombre}" ya existe.`);
  }

  list.push({
    id: makeId(bucket === 'ingresos' ? 'ing' : 'egr', Date.now().toString(36)),
    nombre: trimmed,
    activa: true
  });

  await saveAccountingCategories({ ...base, [bucket]: list });
  await auditCategoryChange('CREAR_CATEGORIA_CONTABLE', trimmed, `Categoría de ${tipo} creada: "${trimmed}".`);
  return trimmed;
}

export async function renameAccountingCategory(tipo, id, nuevoNombre, currentState) {
  const trimmed = String(nuevoNombre || '').trim();
  if (!trimmed) throw new Error('El nombre no puede estar vacío.');

  const base = normalizeCategoriesState(currentState);
  const bucket = getBucketKey(tipo);
  const list = [...base[bucket]];
  const target = list.find((c) => c.id === id);
  if (!target) throw new Error('Categoría no encontrada.');

  const dup = list.find((c) => c.id !== id && normText(c.nombre) === normText(trimmed));
  if (dup) throw new Error(`Ya existe otra categoría llamada "${dup.nombre}".`);

  const updated = list.map((c) => (c.id === id ? { ...c, nombre: trimmed } : c));
  await saveAccountingCategories({ ...base, [bucket]: updated });
  await auditCategoryChange('RENOMBRAR_CATEGORIA_CONTABLE', trimmed, `Categoría de ${tipo} renombrada: "${target.nombre}" → "${trimmed}".`);
  return { oldName: target.nombre, newName: trimmed };
}

export async function toggleAccountingCategory(tipo, id, currentState) {
  const base = normalizeCategoriesState(currentState);
  const bucket = getBucketKey(tipo);
  const list = [...base[bucket]];
  const target = list.find((c) => c.id === id);
  if (!target) throw new Error('Categoría no encontrada.');

  const nextActiva = target.activa === false;
  const updated = list.map((c) => (c.id === id ? { ...c, activa: nextActiva } : c));
  await saveAccountingCategories({ ...base, [bucket]: updated });
  await auditCategoryChange(nextActiva ? 'ACTIVAR_CATEGORIA_CONTABLE' : 'OCULTAR_CATEGORIA_CONTABLE', target.nombre, `Categoría de ${tipo} "${target.nombre}" ${nextActiva ? 'activada' : 'ocultada'}.`);
  return { ...target, activa: nextActiva };
}

export async function deleteAccountingCategory(tipo, id, currentState) {
  const base = normalizeCategoriesState(currentState);
  const bucket = getBucketKey(tipo);
  const target = base[bucket].find((c) => c.id === id);
  const updated = base[bucket].filter((c) => c.id !== id);
  await saveAccountingCategories({ ...base, [bucket]: updated });
  await auditCategoryChange('ELIMINAR_CATEGORIA_CONTABLE', target?.nombre || id, `Categoría de ${tipo} eliminada: "${target?.nombre || id}".`);
  return updated;
}

export function getActiveCategoryNames(state, tipo, currentSelectedValue = '') {
  const normalized = normalizeCategoriesState(state);
  const bucket = getBucketKey(tipo);
  const activeNames = normalized[bucket]
    .filter((c) => c.activa !== false)
    .map((c) => c.nombre);

  const selected = String(currentSelectedValue || '').trim();
  const seen = new Set();
  const out = [];

  if (selected) {
    seen.add(normText(selected));
    out.push(selected);
  }
  activeNames.forEach((n) => {
    const k = normText(n);
    if (!seen.has(k)) {
      seen.add(k);
      out.push(n);
    }
  });
  return out;
}
