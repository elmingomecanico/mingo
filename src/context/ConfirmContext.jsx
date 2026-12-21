import React, { createContext, useContext, useState, useCallback, useRef } from 'react';
import { AlertTriangle, AlertCircle, HelpCircle, X } from 'lucide-react';

const ConfirmContext = createContext(null);

export function ConfirmProvider({ children }) {
  const [modalState, setModalState] = useState({
    isOpen: false,
    title: '',
    message: '',
    confirmText: 'Confirmar',
    cancelText: 'Cancelar',
    isDanger: true,
    type: 'danger', // 'danger' | 'warning' | 'info'
    requireReason: false,
    reasonLabel: 'Motivo / Justificación obligatoria',
    reasonPlaceholder: 'Describe brevemente por qué realizas esta acción (mín. 6 caracteres)...',
    minReasonLength: 6
  });
  const [reason, setReason] = useState('');

  const resolverRef = useRef(null);

  const confirm = useCallback(({
    title = '¿Estás seguro?',
    message = '',
    confirmText = 'Confirmar',
    cancelText = 'Cancelar',
    isDanger = true,
    type = isDanger ? 'danger' : 'warning'
  } = {}) => {
    return new Promise((resolve) => {
      resolverRef.current = resolve;
      setReason('');
      setModalState({
        isOpen: true,
        title,
        message,
        confirmText,
        cancelText,
        isDanger,
        type,
        requireReason: false,
        reasonLabel: '',
        reasonPlaceholder: '',
        minReasonLength: 0
      });
    });
  }, []);

  const confirmWithReason = useCallback(({
    title = '¿Confirmar acción?',
    message = '',
    confirmText = 'Confirmar',
    cancelText = 'Cancelar',
    isDanger = true,
    type = isDanger ? 'danger' : 'warning',
    reasonLabel = 'Motivo / Justificación obligatoria',
    reasonPlaceholder = 'Describe brevemente por qué realizas esta acción (mín. 6 caracteres)...',
    minReasonLength = 6
  } = {}) => {
    return new Promise((resolve) => {
      resolverRef.current = resolve;
      setReason('');
      setModalState({
        isOpen: true,
        title,
        message,
        confirmText,
        cancelText,
        isDanger,
        type,
        requireReason: true,
        reasonLabel,
        reasonPlaceholder,
        minReasonLength
      });
    });
  }, []);

  const trimmedReason = reason.trim();
  const reasonInvalid = modalState.requireReason && trimmedReason.length < (modalState.minReasonLength || 1);

  const handleConfirm = () => {
    if (reasonInvalid) return;
    const resultValue = modalState.requireReason ? trimmedReason : true;
    setModalState(prev => ({ ...prev, isOpen: false }));
    setReason('');
    if (resolverRef.current) {
      resolverRef.current(resultValue);
      resolverRef.current = null;
    }
  };

  const handleCancel = () => {
    const cancelValue = modalState.requireReason ? null : false;
    setModalState(prev => ({ ...prev, isOpen: false }));
    setReason('');
    if (resolverRef.current) {
      resolverRef.current(cancelValue);
      resolverRef.current = null;
    }
  };

  return (
    <ConfirmContext.Provider value={{ confirm, confirmWithReason }}>
      {children}
      {modalState.isOpen && (
        <div 
          className="fixed inset-0 z-[9999] flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200"
          onClick={handleCancel}
        >
          <div 
            className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-md shadow-2xl overflow-hidden flex flex-col animate-in zoom-in-95 duration-200 border border-gray-100"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header & Body */}
            <div className="p-5 sm:p-6">
              <div className="flex items-start gap-3.5">
                <div className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 shadow-xs ${
                  modalState.isDanger 
                    ? 'bg-rose-50 text-rose-600 border border-rose-100' 
                    : modalState.type === 'warning'
                    ? 'bg-amber-50 text-amber-600 border border-amber-100'
                    : 'bg-blue-50 text-blue-600 border border-blue-100'
                }`}>
                  {modalState.isDanger ? (
                    <AlertTriangle size={22} />
                  ) : modalState.type === 'warning' ? (
                    <AlertCircle size={22} />
                  ) : (
                    <HelpCircle size={22} />
                  )}
                </div>
                <div className="flex-1 min-w-0 pt-0.5">
                  <h3 className="text-base sm:text-lg font-black text-gray-900 leading-snug">
                    {modalState.title}
                  </h3>
                  <div className="mt-2 text-xs sm:text-sm text-gray-600 leading-relaxed whitespace-pre-line">
                    {modalState.message}
                  </div>
                  {modalState.requireReason && (
                    <div className="mt-3 space-y-1.5">
                      <label className="block text-[11px] font-black uppercase tracking-wider text-gray-700">
                        {modalState.reasonLabel} *
                      </label>
                      <textarea
                        rows={3}
                        autoFocus
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        placeholder={modalState.reasonPlaceholder}
                        className="w-full p-2.5 text-xs sm:text-sm text-gray-800 bg-gray-50 border border-gray-300 rounded-xl outline-none focus:bg-white focus:border-rose-500 focus:ring-2 focus:ring-rose-100 resize-none"
                      />
                      {reasonInvalid && (
                        <p className="text-[11px] font-semibold text-amber-700">
                          Ingresa al menos {modalState.minReasonLength} caracteres ({trimmedReason.length}/{modalState.minReasonLength}).
                        </p>
                      )}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={handleCancel}
                  className="text-gray-400 hover:text-gray-600 p-1 rounded-lg hover:bg-gray-100 transition-colors"
                >
                  <X size={18} />
                </button>
              </div>
            </div>

            {/* Actions */}
            <div className="p-3 sm:p-4 bg-gray-50/90 border-t border-gray-100 flex justify-end gap-2.5 shrink-0">
              {modalState.cancelText && (
                <button 
                  type="button"
                  onClick={handleCancel} 
                  className="px-4 py-2 rounded-xl text-gray-700 font-bold hover:bg-gray-200 text-xs sm:text-sm transition-colors cursor-pointer"
                >
                  {modalState.cancelText}
                </button>
              )}
              <button 
                type="button"
                onClick={handleConfirm} 
                disabled={reasonInvalid}
                autoFocus={!modalState.requireReason}
                className={`px-5 py-2 rounded-xl font-bold text-white text-xs sm:text-sm shadow-md transition-all active:scale-95 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed disabled:active:scale-100 ${
                  modalState.isDanger 
                    ? 'bg-rose-600 hover:bg-rose-700 shadow-rose-200' 
                    : 'bg-blue-600 hover:bg-blue-700 shadow-blue-200'
                }`}
              >
                {modalState.confirmText}
              </button>
            </div>
          </div>
        </div>
      )}
    </ConfirmContext.Provider>
  );
}

export function useConfirm() {
  const context = useContext(ConfirmContext);
  if (!context) {
    throw new Error('useConfirm debe ser utilizado dentro de un ConfirmProvider');
  }
  return context;
}
