/**
 * Catálogo maestro de permisos atómicos (modulo.accion), plantillas por rol
 * y adaptador retrocompatible (zero-lockout) para usuarios heredados en RTDB.
 *
 * Sin dependencias circulares: no importa routePermissions ni AuthContext.
 */

export const ATOMIC_PERMISSIONS_GROUPS = [
  {
    id: 'inicio',
    label: 'Inicio',
    description: 'Panel ejecutivo principal con métricas consolidadas.',
    perms: [
      { id: 'dashboard.ver', label: 'Ver Dashboard Ejecutivo', readOnly: true, sensitive: true }
    ]
  },
  {
    id: 'pos',
    label: 'Caja POS y Ventas',
    description: 'Operación de punto de venta, descuentos, turnos y acciones rápidas.',
    perms: [
      { id: 'pos.ver', label: 'Acceder a Caja POS', readOnly: true },
      { id: 'pos.facturar', label: 'Emitir facturas y cobrar' },
      { id: 'pos.descuento_manual', label: 'Aplicar descuentos manuales (dentro de política)' },
      { id: 'pos.descuento_libre', label: 'Aplicar descuentos fuera de tope', sensitive: true },
      { id: 'pos.cambiar_tasa', label: 'Modificar tasa de cambio desde Caja', sensitive: true },
      { id: 'pos.abrir_cerrar_caja', label: 'Abrir y cerrar turnos de caja' },
      { id: 'pos.movimientos_caja', label: 'Registrar entradas y salidas rápidas de caja' },
      { id: 'pos.cotizaciones', label: 'Guardar, cargar y eliminar cotizaciones' },
      { id: 'pos.devoluciones', label: 'Procesar devoluciones de productos', sensitive: true },
      { id: 'pos.anular_factura', label: 'Anular facturas desde Caja POS', sensitive: true },
      { id: 'pos.multisucursal', label: 'Facturar desde cualquier sucursal (Multisucursal)' },
      { id: 'pos.deudas_manuales', label: 'Registrar deudas manuales desde POS', sensitive: true },
      { id: 'pos.abonos_pos', label: 'Registrar abonos de clientes/empleados/CxP desde POS' }
    ]
  },
  {
    id: 'entregas',
    label: 'Entregas en Custodia',
    description: 'Control de repuestos pagados pendientes de retiro o recepción.',
    perms: [
      { id: 'entregas.ver', label: 'Ver entregas en custodia', readOnly: true },
      { id: 'entregas.registrar', label: 'Registrar nuevos pendientes de entrega' },
      { id: 'entregas.despachar', label: 'Despachar / entregar mercancía en custodia' }
    ]
  },
  {
    id: 'taller',
    label: 'Taller y Servicios',
    description: 'Órdenes de trabajo mecánico y catálogo de servicios.',
    perms: [
      { id: 'taller.ver', label: 'Ver órdenes de taller', readOnly: true },
      { id: 'taller.gestionar_estados', label: 'Cambiar estado de órdenes (Pendiente / En Proceso / Lista)' },
      { id: 'taller.reabrir_finalizada', label: 'Reabrir una orden ya finalizada', sensitive: true },
      { id: 'servicios.ver', label: 'Ver catálogo de servicios', readOnly: true },
      { id: 'servicios.crear_editar', label: 'Crear y editar servicios' },
      { id: 'servicios.eliminar_reactivar', label: 'Desactivar y reactivar servicios', sensitive: true }
    ]
  },
  {
    id: 'clientes',
    label: 'Clientes',
    description: 'Directorio de clientes, límites de crédito y unificación.',
    perms: [
      { id: 'clientes.ver', label: 'Ver directorio de clientes', readOnly: true },
      { id: 'clientes.crear_editar', label: 'Crear y editar clientes' },
      { id: 'clientes.eliminar', label: 'Eliminar / desactivar clientes', sensitive: true },
      { id: 'clientes.unificar', label: 'Unificar registros duplicados de clientes', sensitive: true }
    ]
  },
  {
    id: 'productos',
    label: 'Productos e Inventario',
    description: 'Catálogo maestro de productos, políticas comerciales y ajustes.',
    perms: [
      { id: 'productos.ver', label: 'Ver catálogo de productos', readOnly: true },
      { id: 'productos.crear_editar', label: 'Crear y editar productos' },
      { id: 'productos.eliminar_reactivar', label: 'Desactivar y reactivar productos', sensitive: true },
      { id: 'productos.catalogos_aux', label: 'Gestionar categorías, unidades y ubicaciones' },
      { id: 'productos.reglas.configurar', label: 'Configurar reglas comerciales y venta en negativo', sensitive: true },
      { id: 'inventario.ajustar', label: 'Ajustar existencias manualmente', sensitive: true }
    ]
  },
  {
    id: 'movimientos',
    label: 'Movimientos de Inventario',
    description: 'Entradas por compra, salidas, traspasos, cruces y unificación.',
    perms: [
      { id: 'movimientos.ver', label: 'Acceder al módulo de movimientos', readOnly: true },
      { id: 'movimientos.entrada', label: 'Registrar entradas / compras de proveedores' },
      { id: 'movimientos.salida', label: 'Registrar salidas de inventario', sensitive: true },
      { id: 'movimientos.traspaso', label: 'Registrar traspasos entre sucursales' },
      { id: 'movimientos.cruce', label: 'Registrar ajustes por cruce', sensitive: true },
      { id: 'movimientos.unificar_codigos', label: 'Unificar códigos duplicados de productos', sensitive: true }
    ]
  },
  {
    id: 'proveedores_kardex',
    label: 'Proveedores y Kardex',
    description: 'Gestión de proveedores y consulta de historial de movimientos.',
    perms: [
      { id: 'proveedores.ver', label: 'Ver catálogo de proveedores', readOnly: true },
      { id: 'proveedores.crear_editar', label: 'Crear y editar proveedores' },
      { id: 'proveedores.eliminar', label: 'Eliminar / desactivar proveedores', sensitive: true },
      { id: 'kardex.ver', label: 'Consultar Kardex de inventario', readOnly: true }
    ]
  },
  {
    id: 'reportes',
    label: 'Reportes y Monitor',
    description: 'Monitor de cajas en tiempo real, historial de ventas y cierres.',
    perms: [
      { id: 'reportes.gerencial', label: 'Ver Monitor de Cajas en vivo', readOnly: true },
      { id: 'reportes.ventas', label: 'Ver historial de ventas', readOnly: true },
      { id: 'reportes.cierres', label: 'Ver cierres de caja', readOnly: true },
      { id: 'reportes.anular_venta', label: 'Anular ventas desde historial de reportes', sensitive: true }
    ]
  },
  {
    id: 'contabilidad',
    label: 'Contabilidad y Tesorería',
    description: 'Libro diario, bancos, apertura, estado de resultados y categorías.',
    perms: [
      { id: 'contabilidad.ver', label: 'Ver Libro Diario y flujo de caja', readOnly: true },
      { id: 'contabilidad.crear_movimiento', label: 'Registrar entradas y salidas contables' },
      { id: 'contabilidad.editar_eliminar_movimiento', label: 'Editar y eliminar asientos contables', sensitive: true },
      { id: 'contabilidad.bancos', label: 'Gestionar cuentas bancarias y tesorería', sensitive: true },
      { id: 'contabilidad.asiento_apertura', label: 'Gestionar asiento inicial de apertura', sensitive: true },
      { id: 'contabilidad.estado_resultados', label: 'Ver Estado de Resultados (P&L)', readOnly: true },
      { id: 'contabilidad.categorias', label: 'Gestionar categorías contables' }
    ]
  },
  {
    id: 'cartera',
    label: 'Cuentas por Cobrar y Pagar',
    description: 'Control de créditos otorgados a clientes y facturas por pagar.',
    perms: [
      { id: 'cxc.ver', label: 'Ver Cuentas por Cobrar (CxC)', readOnly: true },
      { id: 'cxc.abonar', label: 'Registrar abonos de clientes (CxC)' },
      { id: 'cxc.crear_manual', label: 'Crear saldos iniciales / manuales CxC', sensitive: true },
      { id: 'cxp.ver', label: 'Ver Cuentas por Pagar (CxP)', readOnly: true },
      { id: 'cxp.abonar', label: 'Registrar pagos / abonos a proveedores (CxP)' },
      { id: 'cxp.crear_manual', label: 'Crear saldos iniciales / manuales CxP', sensitive: true }
    ]
  },
  {
    id: 'rrhh',
    label: 'Recursos Humanos y Planilla',
    description: 'Personal, permisos, asistencia, solicitudes, nómina y deudas.',
    perms: [
      { id: 'rrhh.ver', label: 'Ver expedientes de personal', readOnly: true },
      { id: 'rrhh.crear_editar_empleado', label: 'Crear y editar colaboradores' },
      { id: 'rrhh.gestionar_permisos', label: 'Asignar roles y permisos de acceso', sensitive: true },
      { id: 'rrhh.asistencia', label: 'Gestionar asistencia y marcaciones' },
      { id: 'rrhh.solicitudes', label: 'Aprobar / rechazar solicitudes de personal' },
      { id: 'rrhh.planilla.generar', label: 'Generar y consultar planilla / nómina', sensitive: true },
      { id: 'rrhh.planilla.rectificar_eliminar', label: 'Rectificar y eliminar planillas emitidas', sensitive: true },
      { id: 'rrhh.deudas.ver', label: 'Ver deudas, adelantos y préstamos de empleados', readOnly: true },
      { id: 'rrhh.deudas.gestionar', label: 'Registrar préstamos, adelantos y abonos de empleados' },
      { id: 'rrhh.deudas.editar_eliminar', label: 'Editar / eliminar deudas de empleados', sensitive: true }
    ]
  },
  {
    id: 'config',
    label: 'Configuración y Auditoría',
    description: 'Ajustes globales del ERP, sucursales, cajas y bitácora.',
    perms: [
      { id: 'config.ver', label: 'Acceder a Configuración General', readOnly: true },
      { id: 'config.sucursales', label: 'Administrar sucursales y sedes', sensitive: true },
      { id: 'config.cajas', label: 'Administrar cajas y asignaciones', sensitive: true },
      { id: 'config.moneda', label: 'Configurar moneda y tasa de cambio oficial', sensitive: true },
      { id: 'config.impresion', label: 'Editar formatos de impresión y tickets' },
      { id: 'config.folios', label: 'Configurar consecutivos y folios', sensitive: true },
      { id: 'config.notificaciones', label: 'Configurar notificaciones por correo' },
      { id: 'config.tienda_online', label: 'Configurar opciones de tienda en línea' },
      { id: 'config.auditoria.ver', label: 'Consultar Bitácora de Auditoría', readOnly: true, sensitive: true }
    ]
  },
  {
    id: 'autorizaciones',
    label: 'Autorizaciones Especiales',
    description: 'Aprobación de operaciones restringidas con contraseña en POS.',
    perms: [
      { id: 'autorizar.supervisor_pos', label: 'Autorizar como supervisor en Caja POS', sensitive: true }
    ]
  }
];

export const ALL_ATOMIC_PERMISSIONS = ATOMIC_PERMISSIONS_GROUPS.flatMap((g) => g.perms.map((p) => p.id));

const ALL_ATOMIC_SET = new Set(ALL_ATOMIC_PERMISSIONS);

export const ATOMIC_PERMISSION_META = ATOMIC_PERMISSIONS_GROUPS.reduce((acc, g) => {
  g.perms.forEach((p) => {
    acc[p.id] = { ...p, groupId: g.id, groupLabel: g.label };
  });
  return acc;
}, {});

/**
 * Mapeo retrocompatible de IDs heredados (v1) a permisos atómicos (v2).
 * Se usa tanto para usuarios sin `permisos_version >= 2` como en checks mixtos.
 */
export const LEGACY_TO_ATOMIC_MAP = {
  VER_POS: [
    'pos.ver',
    'pos.facturar',
    'pos.descuento_manual',
    'pos.abrir_cerrar_caja',
    'pos.movimientos_caja',
    'pos.cotizaciones',
    'pos.abonos_pos',
    'entregas.ver',
    'entregas.registrar',
    'entregas.despachar'
  ],
  FACTURAR_MULTISUCURSAL: ['pos.multisucursal'],
  ANULAR_FACTURA: ['pos.anular_factura', 'reportes.anular_venta'],
  VER_TALLER: ['taller.ver', 'taller.gestionar_estados'],
  VER_INVENTARIO: ['productos.ver', 'servicios.ver'],
  VER_COMPRAS: [
    'movimientos.ver',
    'movimientos.entrada',
    'movimientos.salida',
    'movimientos.traspaso',
    'movimientos.cruce',
    'movimientos.unificar_codigos'
  ],
  VER_MOVIMIENTOS: ['movimientos.ver'],
  CREAR_PRODUCTO: [
    'productos.ver',
    'productos.crear_editar',
    'productos.catalogos_aux',
    'servicios.ver',
    'servicios.crear_editar'
  ],
  AJUSTE_INVENTARIO: ['productos.ver', 'inventario.ajustar'],
  VER_CONTABILIDAD: [
    'contabilidad.ver',
    'contabilidad.crear_movimiento',
    'contabilidad.bancos',
    'contabilidad.asiento_apertura',
    'contabilidad.estado_resultados',
    'contabilidad.categorias',
    'cxp.ver',
    'cxp.abonar',
    'cxp.crear_manual'
  ],
  VER_CXC: ['cxc.ver', 'cxc.abonar', 'cxc.crear_manual'],
  VER_CXP: ['cxp.ver', 'cxp.abonar', 'cxp.crear_manual'],
  VER_REPORTES: ['reportes.gerencial', 'reportes.ventas', 'reportes.cierres', 'kardex.ver', 'rrhh.deudas.ver'],
  VER_CLIENTES: ['clientes.ver', 'clientes.crear_editar'],
  VER_PROVEEDORES: ['proveedores.ver', 'proveedores.crear_editar'],
  VER_CATALOGOS: [
    'config.ver',
    'config.sucursales',
    'config.cajas',
    'config.moneda',
    'config.impresion',
    'config.folios',
    'config.notificaciones',
    'config.tienda_online'
  ],
  VER_USUARIOS: [
    'rrhh.ver',
    'rrhh.crear_editar_empleado',
    'rrhh.gestionar_permisos',
    'rrhh.asistencia',
    'rrhh.solicitudes',
    'rrhh.planilla.generar',
    'rrhh.deudas.ver',
    'rrhh.deudas.gestionar'
  ]
};

/**
 * Permisos adicionales que históricamente tenían Admin/SuperAdmin aunque no
 * estuvieran explícitamente listados en su arreglo legacy `permisos`.
 */
const LEGACY_ADMIN_IMPLICIT = [
  'dashboard.ver',
  'pos.ver',
  'pos.facturar',
  'pos.descuento_manual',
  'pos.descuento_libre',
  'pos.cambiar_tasa',
  'pos.abrir_cerrar_caja',
  'pos.movimientos_caja',
  'pos.cotizaciones',
  'pos.devoluciones',
  'pos.anular_factura',
  'pos.deudas_manuales',
  'pos.abonos_pos',
  'entregas.ver',
  'entregas.registrar',
  'entregas.despachar',
  'taller.ver',
  'taller.gestionar_estados',
  'taller.reabrir_finalizada',
  'servicios.ver',
  'servicios.crear_editar',
  'servicios.eliminar_reactivar',
  'clientes.ver',
  'clientes.crear_editar',
  'clientes.eliminar',
  'clientes.unificar',
  'productos.ver',
  'productos.crear_editar',
  'productos.eliminar_reactivar',
  'productos.catalogos_aux',
  'productos.reglas.configurar',
  'inventario.ajustar',
  'movimientos.ver',
  'movimientos.entrada',
  'movimientos.salida',
  'movimientos.traspaso',
  'movimientos.cruce',
  'movimientos.unificar_codigos',
  'proveedores.ver',
  'proveedores.crear_editar',
  'proveedores.eliminar',
  'kardex.ver',
  'reportes.gerencial',
  'reportes.ventas',
  'reportes.cierres',
  'reportes.anular_venta',
  'contabilidad.ver',
  'contabilidad.crear_movimiento',
  'contabilidad.editar_eliminar_movimiento',
  'contabilidad.bancos',
  'contabilidad.asiento_apertura',
  'contabilidad.estado_resultados',
  'contabilidad.categorias',
  'cxc.ver',
  'cxc.abonar',
  'cxc.crear_manual',
  'cxp.ver',
  'cxp.abonar',
  'cxp.crear_manual',
  'rrhh.ver',
  'rrhh.crear_editar_empleado',
  'rrhh.gestionar_permisos',
  'rrhh.asistencia',
  'rrhh.solicitudes',
  'rrhh.planilla.generar',
  'rrhh.deudas.ver',
  'rrhh.deudas.gestionar',
  'config.ver',
  'config.sucursales',
  'config.cajas',
  'config.moneda',
  'config.impresion',
  'config.folios',
  'config.notificaciones',
  'config.tienda_online',
  'config.auditoria.ver',
  'autorizar.supervisor_pos'
];

export const AVAILABLE_ROLES = [
  { value: 'SuperAdmin', label: 'SuperAdmin (Acceso Total)' },
  { value: 'Administrador', label: 'Administrador / Gerencia' },
  { value: 'Cajero', label: 'Cajero' },
  { value: 'Vendedor', label: 'Vendedor' },
  { value: 'Mecánico', label: 'Mecánico' },
  { value: 'Bodega / Inventario', label: 'Bodega / Inventario' },
  { value: 'Contador', label: 'Contador' },
  { value: 'Usuario', label: 'Usuario General' }
];

export const ROLE_PERMISSION_TEMPLATES = {
  SuperAdmin: [...ALL_ATOMIC_PERMISSIONS],
  Administrador: [...LEGACY_ADMIN_IMPLICIT],
  Cajero: [
    'pos.ver',
    'pos.facturar',
    'pos.descuento_manual',
    'pos.abrir_cerrar_caja',
    'pos.movimientos_caja',
    'pos.cotizaciones',
    'pos.abonos_pos',
    'entregas.ver',
    'entregas.registrar',
    'entregas.despachar',
    'clientes.ver',
    'clientes.crear_editar',
    'cxc.ver',
    'cxc.abonar',
    'productos.ver',
    'servicios.ver'
  ],
  Vendedor: [
    'pos.ver',
    'pos.facturar',
    'pos.descuento_manual',
    'pos.cotizaciones',
    'entregas.ver',
    'entregas.registrar',
    'clientes.ver',
    'clientes.crear_editar',
    'productos.ver',
    'servicios.ver'
  ],
  Mecánico: [
    'taller.ver',
    'taller.gestionar_estados',
    'servicios.ver',
    'productos.ver'
  ],
  'Bodega / Inventario': [
    'productos.ver',
    'productos.crear_editar',
    'productos.catalogos_aux',
    'inventario.ajustar',
    'movimientos.ver',
    'movimientos.entrada',
    'movimientos.salida',
    'movimientos.traspaso',
    'movimientos.cruce',
    'proveedores.ver',
    'proveedores.crear_editar',
    'kardex.ver',
    'entregas.ver',
    'entregas.registrar',
    'entregas.despachar'
  ],
  Contador: [
    'dashboard.ver',
    'reportes.gerencial',
    'reportes.ventas',
    'reportes.cierres',
    'kardex.ver',
    'contabilidad.ver',
    'contabilidad.crear_movimiento',
    'contabilidad.editar_eliminar_movimiento',
    'contabilidad.bancos',
    'contabilidad.asiento_apertura',
    'contabilidad.estado_resultados',
    'contabilidad.categorias',
    'cxc.ver',
    'cxc.abonar',
    'cxc.crear_manual',
    'cxp.ver',
    'cxp.abonar',
    'cxp.crear_manual',
    'rrhh.ver',
    'rrhh.planilla.generar',
    'rrhh.deudas.ver',
    'rrhh.deudas.gestionar',
    'config.auditoria.ver',
    'clientes.ver',
    'proveedores.ver'
  ],
  Usuario: [
    'productos.ver',
    'servicios.ver'
  ]
};

/**
 * Resuelve el conjunto efectivo de permisos atómicos para un usuario.
 * - SuperAdmin: siempre acceso total.
 * - permisos_version >= 2: respeta exactamente `user.permisos` (+ multisucursal).
 * - Legacy (< 2): adaptador zero-lockout que preserva los accesos existentes,
 *   cerrando únicamente el bypass `VER_INVENTARIO -> /compras` y restringiendo
 *   `pos.cambiar_tasa` a Administrador/SuperAdmin por defecto.
 */
export function resolveEffectivePermissions(user) {
  if (!user) return new Set();
  if (user.rol === 'SuperAdmin') {
    return new Set(ALL_ATOMIC_PERMISSIONS);
  }

  const version = Number(user.permisos_version || 0);
  const rawPerms = Array.isArray(user.permisos) ? user.permisos : [];

  if (version >= 2) {
    const out = new Set();
    rawPerms.forEach((p) => {
      if (ALL_ATOMIC_SET.has(p)) out.add(p);
      else if (LEGACY_TO_ATOMIC_MAP[p]) {
        LEGACY_TO_ATOMIC_MAP[p].forEach((a) => out.add(a));
      }
    });
    if (user.permite_multisucursal) out.add('pos.multisucursal');
    return out;
  }

  // Adaptador legacy zero-lockout
  const out = new Set();

  if (user.rol === 'Administrador') {
    LEGACY_ADMIN_IMPLICIT.forEach((p) => out.add(p));
  }

  if (user.funcion === 'Mecánico' || user.rol === 'Mecánico') {
    out.add('taller.ver');
    out.add('taller.gestionar_estados');
  }

  rawPerms.forEach((p) => {
    if (ALL_ATOMIC_SET.has(p)) {
      out.add(p);
      return;
    }
    const mapped = LEGACY_TO_ATOMIC_MAP[p];
    if (mapped) {
      mapped.forEach((a) => out.add(a));
    }
  });

  if (user.permite_multisucursal) {
    out.add('pos.multisucursal');
  }

  // Salvaguarda explícita para usuarios legacy no administradores:
  // pos.cambiar_tasa solo si tienen config.moneda o permiso explícito
  if (user.rol !== 'Administrador' && !rawPerms.includes('pos.cambiar_tasa') && !out.has('config.moneda')) {
    out.delete('pos.cambiar_tasa');
  }

  return out;
}

export function getRoleTemplate(rol) {
  return [...(ROLE_PERMISSION_TEMPLATES[rol] || ROLE_PERMISSION_TEMPLATES.Usuario)];
}
