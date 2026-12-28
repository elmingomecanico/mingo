import React, { useState } from 'react';
import { Plus, SlidersHorizontal, Check, X, Edit2, Eye, EyeOff, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { useConfirm } from '../../context/ConfirmContext';
import {
  addAccountingCategory,
  renameAccountingCategory,
  toggleAccountingCategory,
  deleteAccountingCategory,
  getActiveCategoryNames
} from '../../utils/accountingCategoriesService';

export default function CategoryQuickSelector({
  tipo = 'Egreso',
  value = '',
  onChange,
  categoriesState,
  canManage = false,
  label = 'Categoría',
  required = false
}) {
  const { confirm } = useConfirm();
  const [showAdd, setShowAdd] = useState(false);
  const [newName, setNewName] = useState('');
  const [showManage, setShowManage] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [editingVal, setEditingVal] = useState('');
  const [busy, setBusy] = useState(false);

  const bucketKey = tipo === 'Ingreso' ? 'ingresos' : 'egresos';
  const allEntries = categoriesState?.[bucketKey] || [];
  const options = getActiveCategoryNames(categoriesState, tipo, value);

  const handleAdd = async () => {
    if (busy) return;
    if (!newName.trim()) return toast.error('Escribe el nombre de la nueva categoría.');
    setBusy(true);
    try {
      const created = await addAccountingCategory(tipo, newName, categoriesState);
      if (onChange) onChange(created);
      toast.success(`Categoría "${created}" agregada y seleccionada`);
      setNewName('');
      setShowAdd(false);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleRename = async (entry) => {
    if (busy) return;
    if (!editingVal.trim()) return toast.error('El nombre no puede estar vacío.');
    setBusy(true);
    try {
      const { oldName, newName: savedName } = await renameAccountingCategory(tipo, entry.id, editingVal, categoriesState);
      if (value === oldName && onChange) {
        onChange(savedName);
      }
      toast.success(`Renombrada a "${savedName}"`);
      setEditingId(null);
      setEditingVal('');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleToggle = async (entry) => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await toggleAccountingCategory(tipo, entry.id, categoriesState);
      toast.success(res.activa ? `"${res.nombre}" activada` : `"${res.nombre}" ocultada del selector`);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (entry) => {
    if (busy) return;
    const ok = await confirm({
      title: `¿Eliminar categoría "${entry.nombre}"?`,
      message: 'Se quitará del selector para futuros movimientos. Los registros históricos conservarán su texto original.',
      confirmText: 'Sí, eliminar',
      cancelText: 'Cancelar',
      isDanger: true
    });
    if (!ok) return;
    setBusy(true);
    try {
      await deleteAccountingCategory(tipo, entry.id, categoriesState);
      toast.success(`"${entry.nombre}" eliminada de la lista`);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <label className="block text-xs font-bold text-gray-600 uppercase">{label}</label>
        {canManage && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => { setShowAdd((v) => !v); setShowManage(false); }}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-[11px] font-bold cursor-pointer transition-colors"
              title={`Agregar nueva categoría de ${tipo.toLowerCase()}`}
            >
              <Plus size={12} /> Nueva
            </button>
            <button
              type="button"
              onClick={() => { setShowManage((v) => !v); setShowAdd(false); setEditingId(null); }}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-700 border border-gray-200 text-[11px] font-bold cursor-pointer transition-colors"
              title={`Renombrar, ocultar o eliminar categorías de ${tipo.toLowerCase()}`}
            >
              <SlidersHorizontal size={11} /> Gestionar
            </button>
          </div>
        )}
      </div>

      <select
        required={required}
        value={value}
        onChange={(e) => onChange && onChange(e.target.value)}
        className="w-full border border-gray-200 p-2.5 rounded-xl text-sm font-semibold bg-white outline-none focus:ring-2 focus:ring-blue-500"
      >
        {options.map((cat) => (
          <option key={cat} value={cat}>{cat}</option>
        ))}
      </select>

      {canManage && showAdd && (
        <div className="p-2.5 bg-blue-50/80 border border-blue-200 rounded-xl flex items-center gap-1.5">
          <input
            type="text"
            autoFocus
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAdd();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                setShowAdd(false);
              }
            }}
            placeholder={tipo === 'Ingreso' ? 'Ej: Agente BAC — Depósito' : 'Ej: Agente BAC — Retiro sin tarjeta'}
            className="flex-1 min-w-0 border border-blue-300 bg-white px-2.5 py-1.5 rounded-lg text-xs font-medium outline-none focus:ring-2 focus:ring-blue-500"
          />
          <button
            type="button"
            disabled={busy}
            onClick={handleAdd}
            className="px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer shrink-0"
          >
            Guardar
          </button>
          <button
            type="button"
            onClick={() => { setShowAdd(false); setNewName(''); }}
            className="p-1.5 rounded-lg text-gray-500 hover:bg-white cursor-pointer shrink-0"
            title="Cancelar"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {canManage && showManage && (
        <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl space-y-1.5 max-h-52 overflow-y-auto">
          <div className="flex items-center justify-between px-1 pb-1 border-b border-slate-200">
            <span className="text-[10px] font-black uppercase text-slate-600">
              Categorías de {tipo} ({allEntries.length})
            </span>
            <button
              type="button"
              onClick={() => setShowManage(false)}
              className="text-[10px] font-bold text-slate-500 hover:text-slate-800 cursor-pointer"
            >
              Cerrar
            </button>
          </div>
          {allEntries.map((entry) => {
            const isEditing = editingId === entry.id;
            const isHidden = entry.activa === false;
            return (
              <div
                key={entry.id}
                className={`flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-lg border text-xs ${
                  isHidden ? 'bg-gray-100 border-gray-200 text-gray-400' : 'bg-white border-gray-200 text-gray-800'
                }`}
              >
                {isEditing ? (
                  <>
                    <input
                      type="text"
                      autoFocus
                      value={editingVal}
                      onChange={(e) => setEditingVal(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleRename(entry);
                        } else if (e.key === 'Escape') {
                          e.preventDefault();
                          setEditingId(null);
                        }
                      }}
                      className="flex-1 min-w-0 border border-indigo-300 bg-white px-2 py-1 rounded text-xs text-gray-900 outline-none"
                    />
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleRename(entry)}
                      className="p-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer shrink-0"
                      title="Guardar nombre"
                    >
                      <Check size={12} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingId(null)}
                      className="p-1 rounded bg-gray-200 hover:bg-gray-300 text-gray-600 cursor-pointer shrink-0"
                      title="Cancelar"
                    >
                      <X size={12} />
                    </button>
                  </>
                ) : (
                  <>
                    <span className={`truncate flex-1 ${isHidden ? 'line-through' : 'font-medium'}`}>
                      {entry.nombre}
                    </span>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => { setEditingId(entry.id); setEditingVal(entry.nombre); }}
                        className="p-1 rounded hover:bg-indigo-50 text-gray-500 hover:text-indigo-600 cursor-pointer"
                        title="Renombrar"
                      >
                        <Edit2 size={12} />
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleToggle(entry)}
                        className="p-1 rounded hover:bg-amber-50 text-gray-500 hover:text-amber-700 cursor-pointer"
                        title={isHidden ? 'Mostrar en selector' : 'Ocultar del selector'}
                      >
                        {isHidden ? <Eye size={12} /> : <EyeOff size={12} />}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleDelete(entry)}
                        className="p-1 rounded hover:bg-rose-50 text-gray-400 hover:text-rose-600 cursor-pointer"
                        title="Eliminar categoría"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
