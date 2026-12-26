/**
 * Helpers centralizados de permisos de navegación y ruta inicial según rol.
 * El Dashboard ejecutivo (Home.jsx) contiene métricas financieras reservadas
 * exclusivamente para Administrador y SuperAdmin.
 */

export function isExecutiveUser(user) {
  if (!user) return false;
  return user.rol === 'SuperAdmin' || user.rol === 'Administrador';
}

export function getDefaultRouteForUser(user) {
  if (!user) return '/login';
  if (isExecutiveUser(user)) return '/dashboard';
  if (user.funcion === 'Mecánico') return '/taller';
  const perms = Array.isArray(user.permisos) ? user.permisos : [];
  if (perms.includes('VER_POS')) return '/pos';
  if (perms.includes('VER_TALLER')) return '/taller';
  if (perms.includes('VER_INVENTARIO')) return '/inventario';
  return '/mi-portal';
}
