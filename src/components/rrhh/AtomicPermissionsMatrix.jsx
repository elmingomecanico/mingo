import React, { useMemo, useState } from 'react';
import {
  ShieldCheck, Search, CheckSquare, Square, Eye, ChevronDown, ChevronRight,
  Sparkles, Lock, AlertTriangle
} from 'lucide-react';
import {
  ATOMIC_PERMISSIONS_GROUPS,
  ALL_ATOMIC_PERMISSIONS,
  getRoleTemplate
} from '../../config/permissionsCatalog';
import { can } from '../../utils/routePermissions';

/**
 * Matriz interactiva de permisos atómicos (modulo.accion) para Crear/Editar colaborador.
 * Respeta anti-escalamiento: un usuario no-SuperAdmin no puede otorgar permisos que no posee.
 */
export default function AtomicPermissionsMatrix({
  selectedRole = 'Usuario',
  value = [],
  onChange,
  editorUser,
  readOnly = false,
  targetIsSuperAdmin = false
}) {
  const [search, setSearch] = useState('');
  const [expandedGroups, setExpandedGroups] = useState(() => {
    const initial = {};
    ATOMIC_PERMISSIONS_GROUPS.forEach((g, idx) => {
      initial[g.id] = idx < 3;
    });
    return initial;
  });

  const isEditorSuperAdmin = editorUser?.rol === 'SuperAdmin';
  const effectiveReadOnly = readOnly || (targetIsSuperAdmin && !isEditorSuperAdmin);

  const selectedSet = useMemo(() => new Set(Array.isArray(value) ? value : []), [value]);

  const filteredGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return ATOMIC_PERMISSIONS_GROUPS;
    return ATOMIC_PERMISSIONS_GROUPS.map((g) => {
      const matchGroup = g.label.toLowerCase().includes(q) || (g.description || '').toLowerCase().includes(q);
      const perms = matchGroup
        ? g.perms
        : g.perms.filter((p) => p.label.toLowerCase().includes(q) || p.id.toLowerCase().includes(q));
      if (perms.length === 0) return null;
      return { ...g, perms };
    }).filter(Boolean);
  }, [search]);

  const isPermLockedForEditor = (permId) => {
    if (effectiveReadOnly) return true;
    if (targetIsSuperAdmin) return true;
    if (isEditorSuperAdmin) return false;
    return !can(editorUser, permId);
  };

  const commitPerms = (nextSet) => {
    if (typeof onChange !== 'function') return;
    onChange(Array.from(nextSet));
  };

  const togglePerm = (permId) => {
    if (isPermLockedForEditor(permId)) return;
    const next = new Set(selectedSet);
    if (next.has(permId)) next.delete(permId);
    else next.add(permId);
    commitPerms(next);
  };

  const applyGroupMode = (group, mode) => {
    if (effectiveReadOnly || targetIsSuperAdmin) return;
    const next = new Set(selectedSet);
    group.perms.forEach((p) => {
      if (isPermLockedForEditor(p.id)) return;
      if (mode === 'all') next.add(p.id);
      else if (mode === 'none') next.delete(p.id);
      else if (mode === 'readonly') {
        if (p.readOnly) next.add(p.id);
        else next.delete(p.id);
      }
    });
    commitPerms(next);
  };

  const handleApplyTemplate = () => {
    if (effectiveReadOnly) return;
    const template = getRoleTemplate(selectedRole);
    if (isEditorSuperAdmin) {
      commitPerms(new Set(template));
      return;
    }
    // Conservar solo lo que el editor puede otorgar y no perder permisos ya asignados que el editor no tiene
    const next = new Set();
    selectedSet.forEach((p) => {
      if (!can(editorUser, p)) next.add(p);
    });
    template.forEach((p) => {
      if (can(editorUser, p)) next.add(p);
    });
    commitPerms(next);
  };

  const handleSelectAll = () => {
    if (effectiveReadOnly || targetIsSuperAdmin) return;
    const next = new Set(selectedSet);
    ALL_ATOMIC_PERMISSIONS.forEach((p) => {
      if (!isPermLockedForEditor(p)) next.add(p);
    });
    commitPerms(next);
  };

  const handleClearAll = () => {
    if (effectiveReadOnly || targetIsSuperAdmin) return;
    const next = new Set();
    selectedSet.forEach((p) => {
      if (isPermLockedForEditor(p)) next.add(p);
    });
    commitPerms(next);
  };

  const toggleGroupExpand = (groupId) => {
    setExpandedGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  };

  const totalCount = ALL_ATOMIC_PERMISSIONS.length;
  const activeCount = targetIsSuperAdmin ? totalCount : selectedSet.size;

  return (
    <div className="bg-gray-50 p-3.5 sm:p-4 rounded-2xl border border-gray-200 space-y-3">
      {/* Encabezado y resumen */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-gray-200 pb-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <ShieldCheck size={18} className="text-blue-600 shrink-0" />
          <div className="min-w-0">
            <h4 className="font-bold text-gray-800 text-xs sm:text-sm leading-tight">
              Matriz de Permisos Atómicos
            </h4>
            <p className="text-[11px] text-gray-500">
              {activeCount} / {totalCount} activos
              {targetIsSuperAdmin ? ' · Acceso total automático (SuperAdmin)' : ''}
            </p>
          </div>
        </div>

        {!effectiveReadOnly && !targetIsSuperAdmin && (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={handleApplyTemplate}
              className="px-2.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors"
              title={`Aplicar plantilla sugerida para rol ${selectedRole}`}
            >
              <Sparkles size={12} />
              Aplicar plantilla ({selectedRole})
            </button>
            <button
              type="button"
              onClick={handleSelectAll}
              className="px-2 py-1.5 bg-blue-100 hover:bg-blue-200 text-blue-800 rounded-lg text-[11px] font-bold cursor-pointer"
            >
              Todos
            </button>
            <button
              type="button"
              onClick={handleClearAll}
              className="px-2 py-1.5 bg-gray-200 hover:bg-gray-300 text-gray-700 rounded-lg text-[11px] font-bold cursor-pointer"
            >
              Ninguno
            </button>
          </div>
        )}
      </div>

      {/* Avisos de solo lectura / anti-escalamiento */}
      {effectiveReadOnly && (
        <div className="flex items-center gap-2 p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-800 font-semibold">
          <Lock size={14} className="shrink-0" />
          <span>
            {targetIsSuperAdmin && !isEditorSuperAdmin
              ? 'Solo un SuperAdmin puede modificar los permisos de otra cuenta SuperAdmin.'
              : 'Vista de solo lectura: no tienes el permiso rrhh.gestionar_permisos para editar accesos.'}
          </span>
        </div>
      )}

      {!effectiveReadOnly && !isEditorSuperAdmin && !targetIsSuperAdmin && (
        <div className="flex items-center gap-2 p-2 rounded-xl bg-blue-50 border border-blue-200 text-[11px] text-blue-800">
          <AlertTriangle size={13} className="shrink-0" />
          <span>Por seguridad, solo puedes otorgar o retirar permisos que tu propia cuenta posee.</span>
        </div>
      )}

      {/* Buscador */}
      <div className="relative">
        <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar permiso o módulo (ej: tasa, cxp, anular, planilla)..."
          className="w-full pl-8 pr-3 py-2 bg-white border border-gray-200 rounded-xl text-xs outline-none focus:ring-2 focus:ring-blue-500"
        />
      </div>

      {/* Acordeón de módulos */}
      <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
        {filteredGroups.map((group) => {
          const isOpen = Boolean(search.trim()) || Boolean(expandedGroups[group.id]);
          const groupActive = targetIsSuperAdmin
            ? group.perms.length
            : group.perms.filter((p) => selectedSet.has(p.id)).length;
          const hasReadOnlyPerms = group.perms.some((p) => p.readOnly);

          return (
            <div key={group.id} className="bg-white rounded-xl border border-gray-200 overflow-hidden">
              <div className="flex items-center justify-between gap-2 px-3 py-2 bg-slate-50 border-b border-gray-100">
                <button
                  type="button"
                  onClick={() => toggleGroupExpand(group.id)}
                  className="flex items-center gap-2 text-left flex-1 min-w-0 cursor-pointer"
                >
                  {isOpen ? (
                    <ChevronDown size={14} className="text-gray-500 shrink-0" />
                  ) : (
                    <ChevronRight size={14} className="text-gray-500 shrink-0" />
                  )}
                  <span className="font-bold text-xs text-gray-800 truncate">{group.label}</span>
                  <span
                    className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full shrink-0 ${
                      groupActive === group.perms.length
                        ? 'bg-emerald-100 text-emerald-800'
                        : groupActive > 0
                          ? 'bg-blue-100 text-blue-800'
                          : 'bg-gray-200 text-gray-600'
                    }`}
                  >
                    {groupActive}/{group.perms.length}
                  </span>
                </button>

                {!effectiveReadOnly && !targetIsSuperAdmin && (
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => applyGroupMode(group, 'all')}
                      className="px-1.5 py-0.5 rounded bg-blue-50 hover:bg-blue-100 text-blue-700 text-[10px] font-bold cursor-pointer"
                      title="Activar todo el módulo"
                    >
                      Todo
                    </button>
                    {hasReadOnlyPerms && (
                      <button
                        type="button"
                        onClick={() => applyGroupMode(group, 'readonly')}
                        className="px-1.5 py-0.5 rounded bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-[10px] font-bold flex items-center gap-0.5 cursor-pointer"
                        title="Solo lectura"
                      >
                        <Eye size={10} /> Lectura
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => applyGroupMode(group, 'none')}
                      className="px-1.5 py-0.5 rounded bg-gray-100 hover:bg-gray-200 text-gray-600 text-[10px] font-bold cursor-pointer"
                      title="Quitar todos del módulo"
                    >
                      Ninguno
                    </button>
                  </div>
                )}
              </div>

              {isOpen && (
                <div className="p-2.5 grid grid-cols-1 md:grid-cols-2 gap-1.5">
                  {group.perms.map((perm) => {
                    const checked = targetIsSuperAdmin || selectedSet.has(perm.id);
                    const locked = isPermLockedForEditor(perm.id);
                    return (
                      <label
                        key={perm.id}
                        className={`flex items-start gap-2 p-2 rounded-lg border text-xs transition-all select-none ${
                          locked ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
                        } ${
                          checked
                            ? 'bg-blue-50/70 border-blue-200 text-blue-950'
                            : 'bg-white border-gray-100 text-gray-600 hover:bg-gray-50'
                        }`}
                      >
                        <input
                          type="checkbox"
                          className="sr-only"
                          checked={checked}
                          disabled={locked}
                          onChange={() => togglePerm(perm.id)}
                        />
                        {checked ? (
                          <CheckSquare size={15} className="text-blue-600 shrink-0 mt-0.5" />
                        ) : (
                          <Square size={15} className="text-gray-300 shrink-0 mt-0.5" />
                        )}
                        <div className="min-w-0 flex-1 leading-tight">
                          <div className="flex items-center gap-1 flex-wrap">
                            <span className="font-semibold text-[11.5px]">{perm.label}</span>
                            {perm.sensitive && (
                              <span className="text-[9px] font-black uppercase px-1 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-200">
                                Sensible
                              </span>
                            )}
                            {perm.readOnly && (
                              <span className="text-[9px] font-bold px-1 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                                Lectura
                              </span>
                            )}
                          </div>
                          <span className="text-[10px] font-mono text-gray-400 block mt-0.5">{perm.id}</span>
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}

        {filteredGroups.length === 0 && (
          <div className="text-center py-6 text-xs text-gray-400">
            No se encontraron permisos que coincidan con "{search}".
          </div>
        )}
      </div>
    </div>
  );
}
