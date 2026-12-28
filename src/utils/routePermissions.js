/**
 * Helpers centralizados de permisos atómicos, navegación y ruta inicial.
 * Mantiene compatibilidad total con permisos heredados (VER_*) y roles existentes.
 */
import { LEGACY_TO_ATOMIC_MAP, resolveEffectivePermissions } from '../config/permissionsCatalog';

export function isExecutiveUser(user) {
  if (!user) return false;
  return user.rol === 'SuperAdmin' || user.rol === 'Administrador';
}

export function can(user, perm) {
  if (!user || !perm) return false;
  if (perm === 'PUBLICO') return true;
  if (user.rol === 'SuperAdmin') return true;

  const effective = resolveEffectivePermissions(user);
  if (effective.has(perm)) return true;

  // Compatibilidad si se pasa un ID legacy como 'VER_POS' o 'VER_COMPRAS'
  const mapped = LEGACY_TO_ATOMIC_MAP[perm];
  if (mapped && mapped.length > 0) {
    if (perm === 'VER_MOVIMIENTOS') {
      return [
        'movimientos.ver',
        'movimientos.entrada',
        'movimientos.salida',
        'movimientos.traspaso',
        'movimientos.cruce',
        'movimientos.unificar_codigos'
      ].some((a) => effective.has(a));
    }
    if (perm === 'VER_CONTABILIDAD') return effective.has('contabilidad.ver');
    if (perm === 'VER_CXP') return effective.has('cxp.ver') || effective.has('contabilidad.ver');
    return mapped.some((a) => effective.has(a));
  }

  return false;
}

export function canAny(user, perms = []) {
  if (!user) return false;
  if (user.rol === 'SuperAdmin') return true;
  if (!Array.isArray(perms) || perms.length === 0) return false;
  return perms.some((p) => can(user, p));
}

export function canAll(user, perms = []) {
  if (!user) return false;
  if (user.rol === 'SuperAdmin') return true;
  if (!Array.isArray(perms) || perms.length === 0) return false;
  return perms.every((p) => can(user, p));
}

export function hasRoutePermission(user, perm) {
  if (!user) return false;
  if (perm === 'PUBLICO') return true;
  if (Array.isArray(perm)) return canAny(user, perm);
  return can(user, perm);
}

export function getDefaultRouteForUser(user) {
  if (!user) return '/login';
  if (can(user, 'dashboard.ver')) return '/dashboard';
  if (can(user, 'pos.ver')) return '/pos';
  if (can(user, 'taller.ver')) return '/taller';
  if (canAny(user, ['productos.ver', 'productos.reglas.configurar', 'inventario.ajustar'])) return '/inventario';
  if (canAny(user, ['movimientos.ver', 'movimientos.entrada', 'movimientos.salida', 'movimientos.traspaso', 'movimientos.cruce', 'movimientos.unificar_codigos'])) return '/compras';
  if (canAny(user, ['contabilidad.ver', 'contabilidad.bancos', 'contabilidad.estado_resultados'])) return '/contabilidad';
  if (can(user, 'cxp.ver')) return '/contabilidad?tab=cxp';
  if (can(user, 'cxc.ver')) return '/cxc';
  if (canAny(user, ['reportes.gerencial', 'reportes.ventas', 'reportes.cierres'])) return '/reportes';
  if (can(user, 'rrhh.deudas.ver')) return '/reportes?tab=empleados';
  if (canAny(user, ['rrhh.ver', 'rrhh.planilla.generar', 'rrhh.asistencia', 'rrhh.solicitudes'])) return '/rrhh';
  return '/mi-portal';
}
