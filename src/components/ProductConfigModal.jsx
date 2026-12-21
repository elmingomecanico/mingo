import React, { useState, useEffect, useRef } from 'react';
import { 
  X, 
  Plus, 
  Minus, 
  Package, 
  Sparkles, 
  Lock, 
  RefreshCw, 
  Check, 
  AlertCircle,
  AlertTriangle,
  Building2,
  Wrench,
  ShieldCheck,
  Zap
} from 'lucide-react';
import toast from 'react-hot-toast';
import { resolveProductDiscountRule, clampDiscountValue } from '../utils/discountPolicy';

export default function ProductConfigModal({
  isOpen,
  onClose,
  config,
  onSave,
  SUCURSALES = [],
  getStock,
  clienteActualObj,
  isMostrador,
  hasPrivilegios,
  descuentoEval,
  metodoPago,
  politicasInventario,
  puedeFacturarMultisucursal = true,
  usuarioSucursal = 'SUC-01'
}) {
  // Sucursal seleccionada
  const [selectedBranch, setSelectedBranch] = useState(() => {
    return config?.sucursal || (puedeFacturarMultisucursal ? 'SUC-01' : usuarioSucursal);
  });

  // Cantidad seleccionada
  const [qty, setQty] = useState(() => {
    return config?.qty || 1;
  });

  // Modo y valor de descuento
  const [discountMode, setDiscountMode] = useState(() => {
    return config?.discountMode || (isMostrador ? 'C$' : '%');
  });
  const [discountVal, setDiscountVal] = useState(() => {
    if (config?.discountMode === '%') {
      return config?.discountPercent || 0;
    }
    return config?.discount || 0;
  });

  // Precio editable para Servicios (abierto/sugerido en POS)
  const servicePriceInputRef = useRef(null);
  const [customServicePrice, setCustomServicePrice] = useState(() => {
    const raw = config?.customPrice !== undefined && config?.customPrice !== null
      ? config.customPrice
      : (config?.product?.price ?? 0);
    if (config?.product?.type === 'servicio' && !config?.isEditing && Number(raw) === 0) {
      return '';
    }
    return raw;
  });

  // Detalle / descripción editable del servicio al facturar
  const [serviceDetail, setServiceDetail] = useState(() => config?.detalle_servicio || '');

  // Precio editable para Venta a Granel (proporcional con opción +/-)
  const [bulkFinalPrice, setBulkFinalPrice] = useState(() => {
    if (config?.subtotal_granel !== undefined && config?.subtotal_granel !== null) {
      return Number(config.subtotal_granel);
    }
    const base = Number(config?.product?.price) || 0;
    const initQ = Number(config?.qty) || 1;
    return Number((base * initQ).toFixed(2));
  });

  // Al abrir el modal o cambiar el producto, sincronizar
  useEffect(() => {
    if (!isOpen || !config || !config.product) return;
    setSelectedBranch(config.sucursal || (puedeFacturarMultisucursal ? 'SUC-01' : usuarioSucursal));
    const initQty = Number(config.qty) || 1;
    setQty(initQty);
    setDiscountMode(config.discountMode || (isMostrador ? 'C$' : '%'));
    if (config.discountMode === '%') {
      setDiscountVal(config.discountPercent !== undefined && config.discountPercent !== null ? config.discountPercent : 0);
    } else {
      setDiscountVal(config.discount !== undefined && config.discount !== null ? config.discount : 0);
    }
    const basePrice = Number(config.product.price) || 0;
    const initialSvcPrice = config.customPrice !== undefined && config.customPrice !== null
      ? Number(config.customPrice)
      : basePrice;
    if (config.product.type === 'servicio') {
      if (!config.isEditing && initialSvcPrice === 0) {
        setCustomServicePrice('');
      } else {
        setCustomServicePrice(initialSvcPrice);
      }
      if (initialSvcPrice === 0) {
        setTimeout(() => {
          servicePriceInputRef.current?.focus();
        }, 60);
      }
    }
    setServiceDetail(config.detalle_servicio || '');
    if (config.subtotal_granel !== undefined && config.subtotal_granel !== null) {
      setBulkFinalPrice(Number(config.subtotal_granel));
    } else {
      setBulkFinalPrice(Number((basePrice * initQty).toFixed(2)));
    }
  }, [isOpen, config, isMostrador, puedeFacturarMultisucursal, usuarioSucursal]);

  if (!isOpen || !config || !config.product) return null;

  const { product, isEditing, existingCartItemId } = config;
  const isService = product.type === 'servicio';
  const isNoMechanicService = isService && product.requiere_mecanico === false;
  const isGranel = !isService && Boolean(product.venta_granel);
  const unidadBase = !isService ? (product.unidad_medida || (isGranel ? (product.unidad_granel || 'Litro') : '')) : '';
  const unidadGranel = product.unidad_granel || product.unidad_medida || 'Litro';
  const catalogSuggestedPrice = Number(product.precio_sugerido ?? product.price) || 0;
  const parsedServicePrice = parseFloat(customServicePrice);
  const unitPrice = isService
    ? (isNaN(parsedServicePrice) ? 0 : Math.max(0, parsedServicePrice))
    : (Number(product.price) || 0);

  // Evaluar política de venta en negativo (prioridad: regla individual > regla global)
  const allowNegative = isService || (
    product.permitir_negativo === 'si' ? true :
    product.permitir_negativo === 'no' ? false :
    Boolean(politicasInventario?.permitir_venta_negativa_global)
  );

  // Evaluar política de descuentos para este producto (libre, %, C$/ud, bloqueado o heredado)
  const discountRule = resolveProductDiscountRule(product, politicasInventario);
  const allowsDiscount = discountRule.allowed;
  const allowRegularClients = politicasInventario?.permitir_descuento_clientes_regulares !== false;
  const canManualDiscount = isMostrador || (!hasPrivilegios && allowRegularClients);

  // Stock físico registrado en la sucursal seleccionada
  const stockInSelected = isService ? 999999 : (getStock ? getStock(product.id, selectedBranch) : 9999);
  const isStockDeficient = !isService && (stockInSelected <= 0 || qty > stockInSelected);

  const updateBulkQtyAndPrice = (rawNewQty) => {
    const rounded = Math.max(0.01, Math.round((Number(rawNewQty) || 0) * 1000) / 1000);
    if (!isService && !allowNegative && rounded > stockInSelected) {
      const clamped = Math.max(0.01, Math.round(stockInSelected * 1000) / 1000);
      setQty(clamped);
      if (isGranel) setBulkFinalPrice(Number((unitPrice * clamped).toFixed(2)));
      toast.error(`Stock máximo disponible: ${stockInSelected}`);
      return;
    }
    setQty(rounded);
    if (isGranel) {
      setBulkFinalPrice(Number((unitPrice * rounded).toFixed(2)));
    }
  };

  // Asegurar que la cantidad no sobrepase el stock si el usuario cambia de sucursal (solo si no permite negativo)
  const handleBranchChange = (newBranchId) => {
    if (!puedeFacturarMultisucursal && newBranchId !== usuarioSucursal) {
      toast.error(`🔒 Restringido: Tu usuario solo puede facturar en ${usuarioSucursal}`);
      return;
    }
    setSelectedBranch(newBranchId);
    if (!isService && !allowNegative && getStock) {
      const stockInNew = getStock(product.id, newBranchId);
      if (stockInNew > 0 && qty > stockInNew) {
        updateBulkQtyAndPrice(stockInNew);
        toast(`Cantidad ajustada a ${stockInNew} (stock disponible)`, { icon: 'ℹ️' });
      }
    }
  };

  const handleIncrement = () => {
    const step = isGranel ? 0.25 : 1;
    const nextQty = Math.round(((Number(qty) || 0) + step) * 1000) / 1000;
    if (!isService && !allowNegative && nextQty > stockInSelected) {
      toast.error(`Stock máximo alcanzado en esta sucursal (${stockInSelected})`);
      return;
    }
    updateBulkQtyAndPrice(nextQty);
  };

  const handleDecrement = () => {
    const step = isGranel ? 0.25 : 1;
    const minQ = isGranel ? 0.25 : 1;
    const nextQty = Math.round(((Number(qty) || 0) - step) * 1000) / 1000;
    if (nextQty >= minQ) {
      updateBulkQtyAndPrice(nextQty);
    } else if (isGranel && qty > 0.05) {
      updateBulkQtyAndPrice(0.05);
    }
  };

  const handleQtyInput = (e) => {
    if (isGranel) {
      const val = e.target.value;
      if (val === '' || val === '0' || val === '0.') {
        setQty(val);
        return;
      }
      const parsed = parseFloat(val);
      if (isNaN(parsed) || parsed < 0) return;
      updateBulkQtyAndPrice(parsed);
      return;
    }

    const parsed = parseInt(e.target.value, 10);
    if (isNaN(parsed) || parsed < 1) {
      setQty(1);
    } else if (!isService && !allowNegative && parsed > stockInSelected) {
      setQty(Math.max(1, stockInSelected));
      toast.error(`Stock máximo disponible: ${stockInSelected}`);
    } else {
      setQty(parsed);
    }
  };

  // Cálculos de totales y descuentos
  const numericQty = Math.max(isGranel ? 0.01 : 1, Number(qty) || 0);
  const precioCalculadoGranel = Number((unitPrice * numericQty).toFixed(2));
  const subtotalBruto = isGranel
    ? Math.max(0, Number(parseFloat(bulkFinalPrice) || 0))
    : precioCalculadoGranel;
  const ajusteGranel = isGranel ? Number((subtotalBruto - precioCalculadoGranel).toFixed(2)) : 0;

  let effectiveDiscount = 0;
  let effectivePercent = 0;
  let maxDiscountMoney = 0;
  let wasClamped = false;

  if (!allowsDiscount) {
    // Si la política de gerencia bloqueó descuentos para este producto
    effectivePercent = 0;
    effectiveDiscount = 0;
    maxDiscountMoney = 0;
    wasClamped = false;
  } else if (hasPrivilegios) {
    if (descuentoEval?.aplica) {
      const res = clampDiscountValue({
        rule: discountRule,
        subtotalBruto,
        qty: numericQty,
        mode: '%',
        value: clienteActualObj?.descuento_fijo || 0
      });
      effectiveDiscount = res.discount;
      effectivePercent = res.discountPercent;
      maxDiscountMoney = res.maxDiscountMoney;
      wasClamped = res.wasClamped;
    } else {
      effectivePercent = 0;
      effectiveDiscount = 0;
      maxDiscountMoney = 0;
      wasClamped = false;
    }
  } else if (canManualDiscount) {
    // Mostrador o cliente regular registrado (si está permitido globalmente)
    const res = clampDiscountValue({
      rule: discountRule,
      subtotalBruto,
      qty: numericQty,
      mode: discountMode,
      value: discountVal
    });
    effectiveDiscount = res.discount;
    effectivePercent = res.discountPercent;
    maxDiscountMoney = res.maxDiscountMoney;
    wasClamped = res.wasClamped;
  } else {
    effectivePercent = 0;
    effectiveDiscount = 0;
    maxDiscountMoney = 0;
    wasClamped = false;
  }

  const subtotalNeto = Math.max(0, subtotalBruto - effectiveDiscount);

  const handleSubmit = (e) => {
    e.preventDefault();
    const finalQty = Math.round((Number(qty) || 0) * 1000) / 1000;

    if (finalQty <= 0) {
      toast.error('Ingrese una cantidad mayor a 0.');
      return;
    }

    if (isService) {
      if (customServicePrice === '' || isNaN(parsedServicePrice) || parsedServicePrice < 0) {
        toast.error('Ingrese un monto válido para el servicio');
        servicePriceInputRef.current?.focus();
        return;
      }
      if (catalogSuggestedPrice === 0 && parsedServicePrice <= 0) {
        toast.error('Ingrese el monto a cobrar para este servicio (mayor a C$ 0.00)');
        servicePriceInputRef.current?.focus();
        return;
      }
    }

    if (!isService && !allowNegative && stockInSelected <= 0) {
      toast.error(`La sucursal seleccionada no tiene existencias y la venta en negativo no está autorizada.`);
      return;
    }

    if (!isService && !allowNegative && finalQty > stockInSelected) {
      toast.error(`Stock insuficiente en la sucursal seleccionada. Máx disponible: ${stockInSelected}`);
      return;
    }

    onSave({
      product,
      sucursal: selectedBranch,
      qty: finalQty,
      discount: effectiveDiscount,
      discountPercent: effectivePercent,
      discountMode,
      isEditing,
      existingCartItemId,
      customPrice: isService ? Number(parsedServicePrice.toFixed(2)) : null,
      detalle_servicio: isService ? serviceDetail.trim() : '',
      isNegativeSale: !isService && (stockInSelected <= 0 || finalQty > stockInSelected),
      es_venta_granel: isGranel,
      unidad_medida: unidadBase,
      unidad_granel: isGranel ? unidadGranel : '',
      ajuste_granel: isGranel ? ajusteGranel : 0,
      subtotal_granel: isGranel ? Number(subtotalBruto.toFixed(2)) : null
    });
  };

  return (
    <div 
      className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-3 sm:p-4 backdrop-blur-xs animate-in fade-in duration-200 overflow-y-auto"
      onClick={onClose}
    >
      <div 
        className="bg-white rounded-3xl w-full max-w-lg shadow-2xl overflow-hidden flex flex-col my-auto border border-gray-100 animate-in zoom-in-95 duration-200 max-h-[94vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* ENCABEZADO */}
        <div className="p-4 sm:p-5 bg-gradient-to-r from-blue-900 to-indigo-900 text-white flex justify-between items-center shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-white/10 backdrop-blur-md flex items-center justify-center">
              {isService ? <Wrench size={20} className="text-purple-300" /> : <Package size={20} className="text-blue-300" />}
            </div>
            <div>
              <h3 className="font-black text-base sm:text-lg leading-tight">
                {isEditing ? 'Modificar Artículo' : 'Agregar a la Factura'}
              </h3>
              <p className="text-xs text-blue-200">
                {isNoMechanicService
                  ? 'Servicio general (sin mecánico ni comisión)'
                  : isService
                  ? 'Configuración de mano de obra'
                  : 'Detalles de producto e inventario'}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors"
          >
            <X size={18} />
          </button>
        </div>

        {/* CONTENIDO CON SCROLL */}
        <form onSubmit={handleSubmit} className="p-4 sm:p-6 overflow-y-auto space-y-5 flex-1">
          
          {/* TARJETA DEL PRODUCTO */}
          <div className="bg-gray-50 p-3.5 sm:p-4 rounded-2xl border border-gray-200/80 flex items-start gap-3 sm:gap-4">
            {product.image ? (
              <img 
                src={product.image} 
                alt={product.name} 
                className="w-16 h-16 sm:w-20 sm:h-20 rounded-xl object-cover border border-gray-200 shadow-xs shrink-0" 
              />
            ) : (
              <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-xl bg-white border border-gray-200 flex items-center justify-center text-gray-400 shrink-0">
                {isService ? <Wrench size={28} className="text-purple-400" /> : <Package size={28} className="text-gray-400" />}
              </div>
            )}

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="font-mono text-xs font-bold text-gray-500 bg-white border border-gray-200 px-2 py-0.5 rounded-lg">
                  {product.codigo_visible || product.id}
                </span>
                {isService ? (
                  isNoMechanicService ? (
                    <span className="text-[11px] font-bold text-sky-700 bg-sky-100 px-2 py-0.5 rounded-lg">
                      ⚡ Servicio (Sin Mecánico)
                    </span>
                  ) : (
                    <span className="text-[11px] font-bold text-purple-700 bg-purple-100 px-2 py-0.5 rounded-lg">
                      Servicio
                    </span>
                  )
                ) : (
                  <span className="text-[11px] font-bold text-gray-600 bg-gray-200/70 px-2 py-0.5 rounded-lg">
                    {product.cat || 'Repuesto'}
                  </span>
                )}
                {!isService && unidadBase && (
                  <span className="text-[11px] font-bold text-teal-800 bg-teal-100 px-2 py-0.5 rounded-lg">
                    📏 {unidadBase}
                  </span>
                )}
                {isGranel && (
                  <span className="text-[11px] font-bold text-indigo-800 bg-indigo-100 px-2 py-0.5 rounded-lg">
                    🧪 Venta a Granel ({unidadGranel})
                  </span>
                )}
              </div>

              <h4 className="font-black text-gray-900 text-sm sm:text-base mt-1 leading-snug">
                {product.name}
              </h4>

              {product.compatibilidad && product.compatibilidad.length > 0 && (
                <p className="text-xs text-blue-600 font-semibold truncate mt-1">
                  Compat: {product.compatibilidad.join(', ')}
                </p>
              )}

              <div className="mt-2 text-blue-900 font-black text-lg">
                C$ {unitPrice.toFixed(2)} <span className="text-xs text-gray-400 font-semibold">/ {isService ? 'servicio' : (isGranel ? unidadGranel : (unidadBase || 'unidad'))}</span>
              </div>
            </div>
          </div>

          {/* PRECIO EDITABLE PARA SERVICIOS (SUGERIDO O VARIABLE/ABIERTO) */}
          {isService && (
            <div className={`space-y-2 p-4 rounded-2xl border ${
              isNoMechanicService
                ? 'bg-sky-50/70 border-sky-200'
                : 'bg-purple-50/70 border-purple-200'
            }`}>
              <div className="flex items-center justify-between flex-wrap gap-1">
                <label className="text-xs font-black uppercase text-slate-900 tracking-wider">
                  Precio / Monto del Servicio (C$) *
                </label>
                <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                  catalogSuggestedPrice > 0
                    ? 'bg-white/90 text-purple-800 border border-purple-200'
                    : 'bg-amber-100 text-amber-900 border border-amber-300'
                }`}>
                  {catalogSuggestedPrice > 0
                    ? `Sugerido: C$ ${catalogSuggestedPrice.toFixed(2)}`
                    : 'Precio variable (abierto)'}
                </span>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <div className="relative flex-1 min-w-[160px]">
                  <span className="absolute left-3.5 top-3 text-sm font-black text-slate-500">C$</span>
                  <input
                    ref={servicePriceInputRef}
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="0.00"
                    value={customServicePrice}
                    onChange={(e) => setCustomServicePrice(e.target.value)}
                    onFocus={(e) => e.target.select()}
                    className="w-full pl-10 pr-3 py-2.5 text-xl font-black text-blue-950 bg-white border-2 border-blue-300 rounded-xl outline-none focus:border-blue-600 shadow-inner"
                  />
                </div>
                {catalogSuggestedPrice > 0 && Number(unitPrice.toFixed(2)) !== Number(catalogSuggestedPrice.toFixed(2)) && (
                  <button
                    type="button"
                    onClick={() => setCustomServicePrice(catalogSuggestedPrice)}
                    className="px-3 py-2.5 rounded-xl bg-white hover:bg-purple-100 text-purple-800 border border-purple-200 text-xs font-bold cursor-pointer transition-colors"
                  >
                    Restaurar sugerido (C$ {catalogSuggestedPrice.toFixed(2)})
                  </button>
                )}
              </div>

              <p className="text-[11px] text-slate-600 leading-snug">
                Precio abierto: puedes modificar libremente el monto según el servicio o recibo del cliente.
              </p>

              <div className="pt-2 border-t border-black/10 space-y-1">
                <label className="block text-xs font-black uppercase text-slate-900 tracking-wider">
                  Detalle / Descripción del Servicio (Opcional)
                </label>
                <textarea
                  rows={2}
                  value={serviceDetail}
                  onChange={(e) => setServiceDetail(e.target.value)}
                  placeholder="Ej: Llanta trasera, cambio de válvula, recibo #12345, No. 8888-8888..."
                  className="w-full p-2.5 text-sm font-medium text-gray-800 bg-white border border-gray-300 rounded-xl outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100 resize-none"
                />
                <p className="text-[11px] text-slate-500 leading-snug">
                  Se guardará en la factura, en la orden de taller y se imprimirá en el ticket.
                </p>
              </div>
            </div>
          )}

          {/* SELECTOR DE SUCURSAL DE ORIGEN (MULTISUCURSAL) */}
          {!isService && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-black uppercase text-gray-600 flex items-center gap-1.5">
                  <Building2 size={14} className="text-blue-600" />
                  Sucursal de Despacho (Inventario)
                </label>
                <span className="text-[11px] text-gray-400 font-medium">
                  Total disponible: {SUCURSALES.reduce((acc, s) => acc + (getStock ? getStock(product.id, s.id) : 0), 0)}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                {SUCURSALES.map((suc) => {
                  const stockSuc = getStock ? getStock(product.id, suc.id) : 0;
                  const isSelected = selectedBranch === suc.id;
                  const hasStock = stockSuc > 0;
                  const isBranchLocked = !puedeFacturarMultisucursal && suc.id !== usuarioSucursal && suc.id !== selectedBranch;
                  const isDisabled = isBranchLocked || (!hasStock && !allowNegative);

                  return (
                    <button
                      key={suc.id}
                      type="button"
                      disabled={isDisabled}
                      onClick={() => handleBranchChange(suc.id)}
                      className={`p-3 rounded-2xl border text-left transition-all relative flex flex-col justify-between ${
                        isSelected
                          ? 'border-blue-600 bg-blue-50/80 ring-2 ring-blue-500 shadow-sm'
                          : !isDisabled
                            ? 'border-gray-200 bg-white hover:bg-gray-50'
                            : 'border-gray-200 bg-gray-100 opacity-50 cursor-not-allowed'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className="font-bold text-xs text-gray-800 flex items-center gap-1">
                          {suc.short}
                          {isBranchLocked && <Lock size={11} className="text-gray-400" title="Restringido por gerencia a tu sucursal asignada" />}
                        </span>
                        {isSelected && <span className="w-2 h-2 rounded-full bg-blue-600"></span>}
                      </div>

                      <div className="flex items-center justify-between">
                        {isBranchLocked ? (
                          <span className="text-[10px] font-bold text-gray-400">Bloqueado</span>
                        ) : hasStock ? (
                          <span className={`text-xs font-black ${stockSuc > 5 ? 'text-green-700' : 'text-amber-700'}`}>
                            {stockSuc} disp.
                          </span>
                        ) : allowNegative ? (
                          <span className="text-[10px] font-black text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded">
                            ⚡ Negativo OK
                          </span>
                        ) : (
                          <span className="text-xs font-black text-red-500">
                            Agotado
                          </span>
                        )}
                        <span className="text-[10px] text-gray-400 truncate max-w-[90px]">
                          {suc.codigo_visible || suc.id}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* ALERTA DE STOCK */}
              {isStockDeficient && (
                allowNegative ? (
                  <div className="flex items-start gap-2 p-3 bg-amber-50 border border-amber-300 rounded-2xl text-amber-900 text-xs shadow-xs">
                    <AlertTriangle size={18} className="text-amber-600 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-bold block">⚡ Venta en Negativo Autorizada por Gerencia</span>
                      <span className="text-[11px] text-amber-800 leading-snug block mt-0.5">
                        Existencia en sistema ({stockInSelected} disp.) insuficiente para las {qty} requeridas. Quedará registrado en negativo y se compensará automáticamente al ingresar la factura o entrada física.
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5 p-2 bg-red-50 border border-red-200 rounded-xl text-red-700 text-xs">
                    <AlertCircle size={14} className="shrink-0" />
                    <span>Sin existencias en esta sucursal. La venta en negativo está bloqueada para este artículo.</span>
                  </div>
                )
              )}
            </div>
          )}

          {/* SELECTOR ERGONÓMICO DE CANTIDAD */}
          <div className="space-y-2 bg-blue-50/50 p-4 rounded-2xl border border-blue-100">
            <div className="flex items-center justify-between">
              <label className="text-xs font-black uppercase text-blue-900 tracking-wider">
                {isGranel ? `Cantidad a Granel (${unidadGranel})` : 'Cantidad a Facturar'}
              </label>
              {!isService && (
                <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${
                  allowNegative && stockInSelected <= 0
                    ? 'text-amber-800 bg-amber-100/90'
                    : 'text-blue-700 bg-blue-100/80'
                }`}>
                  {allowNegative ? `Sistema: ${stockInSelected} (Permite negativo)` : `Máx: ${stockInSelected} ${isGranel ? unidadGranel : 'uds.'}`}
                </span>
              )}
            </div>

            {/* CONTROL TOUCH DE CANTIDAD */}
            <div className="flex items-center justify-center gap-3 pt-1">
              <button
                type="button"
                onClick={handleDecrement}
                disabled={isGranel ? numericQty <= 0.05 : qty <= 1}
                className="w-12 h-12 rounded-2xl bg-white border border-gray-300 text-gray-700 hover:bg-gray-100 disabled:opacity-40 disabled:hover:bg-white flex items-center justify-center shadow-xs transition-all active:scale-95"
              >
                <Minus size={20} />
              </button>

              <div className="relative">
                <input
                  type="number"
                  min={isGranel ? '0.01' : '1'}
                  step={isGranel ? 'any' : '1'}
                  max={!isService && !allowNegative ? stockInSelected : undefined}
                  value={qty}
                  onChange={handleQtyInput}
                  className="w-28 h-12 text-center text-2xl font-black text-blue-950 bg-white border-2 border-blue-300 rounded-2xl focus:ring-2 focus:ring-blue-500 outline-none shadow-inner"
                />
              </div>

              <button
                type="button"
                onClick={handleIncrement}
                disabled={!isService && !allowNegative && numericQty >= stockInSelected}
                className="w-12 h-12 rounded-2xl bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-40 disabled:hover:bg-blue-600 flex items-center justify-center shadow-md shadow-blue-200 transition-all active:scale-95"
              >
                <Plus size={20} />
              </button>
            </div>

            {/* BOTONES RÁPIDOS DE CANTIDAD */}
            <div className="flex items-center justify-center gap-2 pt-2 flex-wrap">
              {(isGranel
                ? [
                    { label: '1/4', val: 0.25 },
                    { label: '1/2', val: 0.5 },
                    { label: '3/4', val: 0.75 },
                    { label: '1', val: 1 },
                    { label: '1.5', val: 1.5 },
                    { label: '2', val: 2 }
                  ]
                : [
                    { label: '1', val: 1 },
                    { label: '2', val: 2 },
                    { label: '5', val: 5 },
                    { label: '10', val: 10 }
                  ]
              ).map(({ label, val }) => {
                if (!isService && !allowNegative && val > stockInSelected) return null;
                return (
                  <button
                    key={label}
                    type="button"
                    onClick={() => updateBulkQtyAndPrice(val)}
                    className={`px-3 py-1 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                      Number(qty) === val 
                        ? 'bg-blue-600 text-white shadow-xs' 
                        : 'bg-white text-gray-700 border border-gray-200 hover:bg-gray-50'
                    }`}
                  >
                    {label}{isGranel ? ` ${unidadGranel[0]}` : ''}
                  </button>
                );
              })}
              {!isService && stockInSelected > 1 && (
                <button
                  type="button"
                  onClick={() => updateBulkQtyAndPrice(stockInSelected)}
                  className={`px-3 py-1 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                    Number(qty) === stockInSelected 
                      ? 'bg-amber-600 text-white shadow-xs' 
                      : 'bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100'
                  }`}
                >
                  Todo ({stockInSelected})
                </button>
              )}
            </div>
          </div>

          {/* PRECIO AJUSTABLE PARA VENTA A GRANEL (+/-) */}
          {isGranel && (
            <div className="space-y-2.5 bg-indigo-50/70 p-4 rounded-2xl border border-indigo-200">
              <div className="flex items-center justify-between flex-wrap gap-1">
                <label className="text-xs font-black uppercase text-indigo-950 tracking-wider">
                  Precio de Venta a Granel (Ajustable +/-)
                </label>
                <span className="text-[11px] font-bold text-indigo-700">
                  Base calculada: C$ {precioCalculadoGranel.toFixed(2)}
                </span>
              </div>

              <div className="flex items-center justify-center gap-1.5 flex-wrap">
                {[-10, -5].map(delta => (
                  <button
                    key={delta}
                    type="button"
                    onClick={() => setBulkFinalPrice(prev => Math.max(0, Number(((parseFloat(prev) || 0) + delta).toFixed(2))))}
                    className="px-2.5 py-2 rounded-xl bg-white border border-rose-200 text-rose-700 hover:bg-rose-50 text-xs font-black cursor-pointer"
                    title={`Restar C$ ${Math.abs(delta)}`}
                  >
                    {delta} C$
                  </button>
                ))}

                <div className="relative">
                  <span className="absolute left-2.5 top-2.5 text-xs font-black text-indigo-500">C$</span>
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    value={bulkFinalPrice}
                    onChange={(e) => setBulkFinalPrice(e.target.value)}
                    className="w-28 pl-8 pr-2 py-2 text-center text-base font-black text-indigo-950 bg-white border-2 border-indigo-300 rounded-xl outline-none focus:border-indigo-600"
                  />
                </div>

                {[5, 10].map(delta => (
                  <button
                    key={delta}
                    type="button"
                    onClick={() => setBulkFinalPrice(prev => Math.max(0, Number(((parseFloat(prev) || 0) + delta).toFixed(2))))}
                    className="px-2.5 py-2 rounded-xl bg-white border border-emerald-200 text-emerald-700 hover:bg-emerald-50 text-xs font-black cursor-pointer"
                    title={`Sumar C$ ${delta}`}
                  >
                    +{delta} C$
                  </button>
                ))}
              </div>

              <div className="flex items-center justify-between text-[11px] pt-1">
                {ajusteGranel !== 0 ? (
                  <span className={`font-bold px-2 py-0.5 rounded-full ${ajusteGranel > 0 ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                    Ajuste manual: {ajusteGranel > 0 ? `+ C$ ${ajusteGranel.toFixed(2)}` : `- C$ ${Math.abs(ajusteGranel).toFixed(2)}`}
                  </span>
                ) : (
                  <span className="text-indigo-700">Precio proporcional exacto ({numericQty} {unidadGranel})</span>
                )}
                {ajusteGranel !== 0 && (
                  <button
                    type="button"
                    onClick={() => setBulkFinalPrice(precioCalculadoGranel)}
                    className="text-indigo-700 hover:underline font-bold cursor-pointer"
                  >
                    Restaurar C$ {precioCalculadoGranel.toFixed(2)}
                  </button>
                )}
              </div>
            </div>
          )}

          {/* DESCUENTO (OPCIONAL O REGLAS VIP) */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <label className="text-xs font-black uppercase text-gray-600">
                Descuento
              </label>
              {allowsDiscount && canManualDiscount && (
                <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                  discountRule.mode === 'libre'
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    : discountRule.mode === 'cordobas'
                      ? 'bg-indigo-50 text-indigo-700 border border-indigo-200'
                      : 'bg-blue-50 text-blue-700 border border-blue-200'
                }`}>
                  {discountRule.mode === 'libre'
                    ? '✨ Descuento libre (C$ o %)'
                    : discountRule.mode === 'cordobas'
                      ? `Tope: ${discountRule.label}${numericQty !== 1 ? ` (Máx C$ ${maxDiscountMoney.toFixed(2)})` : ''}`
                      : `Tope: ${discountRule.label} (Máx C$ ${maxDiscountMoney.toFixed(2)})`}
                </span>
              )}
            </div>

            {!allowsDiscount ? (
              <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <Lock size={14} className="text-rose-500" />
                  <span className="font-bold">Descuentos bloqueados para este artículo según políticas de gerencia</span>
                </div>
                <span className="font-bold">C$ 0.00</span>
              </div>
            ) : hasPrivilegios ? (
              descuentoEval?.aplica ? (
                <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-between text-xs text-amber-900 font-bold">
                  <div className="flex items-center gap-1.5">
                    <Sparkles size={14} className="text-amber-600" />
                    <span>Descuento VIP {clienteActualObj?.descuento_fijo}% autorizado</span>
                    <Lock size={12} className="text-amber-500" />
                  </div>
                  <span className="text-amber-800 font-black">- C$ {effectiveDiscount.toFixed(2)}</span>
                </div>
              ) : (
                <div className="p-2.5 rounded-2xl bg-gray-50 border border-gray-200 text-xs text-gray-500 flex items-center justify-between">
                  <span>Pago en {metodoPago} no aplica para descuento VIP</span>
                  <span className="font-bold">C$ 0.00</span>
                </div>
              )
            ) : canManualDiscount ? (
              <div className="space-y-2">
                <div className="flex items-center gap-2 bg-gray-50 p-2.5 rounded-2xl border border-gray-200">
                  <div className="flex-1 flex items-center bg-white border border-gray-200 rounded-xl overflow-hidden focus-within:ring-2 focus-within:ring-blue-400">
                    <input
                      type="number"
                      min="0"
                      step={discountMode === '%' ? '1' : '1'}
                      value={discountVal}
                      onChange={(e) => setDiscountVal(e.target.value)}
                      placeholder="0"
                      className="w-full p-2 text-center text-sm font-bold text-red-600 outline-none"
                    />
                    {Number(discountVal) > 0 && (
                      <button
                        type="button"
                        onClick={() => setDiscountVal(0)}
                        className="px-2 py-2 text-gray-400 hover:text-gray-700 text-xs font-black cursor-pointer"
                        title="Quitar descuento"
                      >
                        ×
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        if (discountMode === '%') {
                          setDiscountMode('C$');
                          setDiscountVal(effectiveDiscount > 0 ? Number(effectiveDiscount.toFixed(2)) : 0);
                        } else {
                          setDiscountMode('%');
                          setDiscountVal(effectivePercent > 0 ? Number(effectivePercent.toFixed(1)) : 0);
                        }
                      }}
                      className="px-3 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 border-l font-black text-xs flex items-center gap-1 cursor-pointer"
                      title="Alternar entre % y C$"
                    >
                      <span>{discountMode}</span>
                      <RefreshCw size={11} className="text-gray-500" />
                    </button>
                  </div>
                  <div className="text-right text-xs text-gray-500 shrink-0 font-medium">
                    {discountMode === '%' ? `≈ C$ ${effectiveDiscount.toFixed(2)}` : `≈ ${effectivePercent.toFixed(1)}%`}
                  </div>
                </div>
                {wasClamped && (
                  <div className="flex items-start gap-1.5 px-3 py-2 rounded-xl bg-amber-50 border border-amber-300 text-[11px] font-semibold text-amber-900">
                    <AlertTriangle size={14} className="text-amber-600 shrink-0 mt-0.5" />
                    <span>
                      El monto ingresado supera el tope de gerencia. Se aplicó el máximo permitido: <strong>C$ {maxDiscountMoney.toFixed(2)}</strong>.
                    </span>
                  </div>
                )}
              </div>
            ) : (
              <div className="p-2.5 rounded-2xl bg-gray-50 border border-gray-200 text-xs text-gray-400 flex items-center justify-between">
                <span>Cliente regular sin autorización de descuento manual</span>
                <span className="font-bold">C$ 0.00</span>
              </div>
            )}
          </div>

          {/* DESGLOSE FINAL DEL ARTÍCULO */}
          <div className="bg-gray-900 text-white p-4 rounded-2xl space-y-2">
            <div className="flex justify-between text-xs text-gray-400">
              <span>
                Subtotal ({numericQty} {isGranel ? unidadGranel : (unidadBase || (numericQty === 1 ? 'unidad' : 'unidades'))}):
              </span>
              <span className="font-semibold text-gray-200">C$ {subtotalBruto.toFixed(2)}</span>
            </div>

            {effectiveDiscount > 0 && (
              <div className="flex justify-between text-xs text-red-400 font-bold">
                <span>Descuento aplicado:</span>
                <span>- C$ {effectiveDiscount.toFixed(2)}</span>
              </div>
            )}

            <div className="flex justify-between items-center pt-2 border-t border-gray-800">
              <span className="text-sm font-black text-gray-300 uppercase">Total a Cobrar:</span>
              <span className="text-2xl font-black text-green-400">
                C$ {subtotalNeto.toFixed(2)}
              </span>
            </div>
          </div>

          {/* BOTONES DE ACCIÓN */}
          <div className="flex gap-3 pt-1 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-3 px-4 rounded-2xl border border-gray-300 text-gray-700 font-bold text-sm hover:bg-gray-50 transition-colors"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={!isService && !allowNegative && stockInSelected <= 0}
              className="flex-2 py-3 px-6 rounded-2xl bg-green-600 hover:bg-green-700 disabled:bg-gray-300 disabled:cursor-not-allowed text-white font-black text-sm flex items-center justify-center gap-2 shadow-lg shadow-green-100 transition-all active:scale-95"
            >
              <Check size={18} />
              {isEditing ? 'Actualizar Artículo' : 'Agregar a la Factura'}
            </button>
          </div>

        </form>
      </div>
    </div>
  );
}
