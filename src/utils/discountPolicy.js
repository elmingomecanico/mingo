const VALID_GLOBAL_TYPES = ['libre', 'porcentaje', 'cordobas'];
const VALID_PRODUCT_RULES = ['heredar', 'libre', 'porcentaje', 'cordobas', 'bloqueado'];

const parseOptionalNumber = (val, fallback) => {
  if (val === undefined || val === null || val === '') return fallback;
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
};

const clampPct = (val) => Math.min(100, Math.max(0, Number(val) || 0));
const clampMoney = (val) => Math.max(0, Number(val) || 0);
const round2 = (val) => Math.round((Number(val || 0) + Number.EPSILON) * 100) / 100;

export function getGlobalDiscountRule(globalPoliticas = {}) {
  const enabled = globalPoliticas?.permitir_descuento_global !== false;
  const allowRegularClients = globalPoliticas?.permitir_descuento_clientes_regulares !== false;
  const rawType = VALID_GLOBAL_TYPES.includes(globalPoliticas?.tipo_descuento_global)
    ? globalPoliticas.tipo_descuento_global
    : 'porcentaje';
  const maxPct = clampPct(parseOptionalNumber(globalPoliticas?.descuento_maximo_global, 15));
  const maxCordobas = clampMoney(parseOptionalNumber(globalPoliticas?.descuento_maximo_cordobas_global, 50));

  const mode = enabled ? rawType : 'bloqueado';

  let label = '';
  let shortLabel = '';

  if (mode === 'bloqueado') {
    label = 'Bloqueados globalmente';
    shortLabel = 'Bloqueado';
  } else if (mode === 'libre') {
    label = 'Descuento Libre (sin tope)';
    shortLabel = 'Libre';
  } else if (mode === 'cordobas') {
    label = `Máx C$ ${maxCordobas.toFixed(2)}/ud`;
    shortLabel = `C$ ${maxCordobas}/ud`;
  } else {
    label = `Máx ${maxPct}%`;
    shortLabel = `${maxPct}%`;
  }

  return {
    enabled,
    allowRegularClients,
    mode,
    rawType,
    maxPct,
    maxCordobas,
    label,
    shortLabel
  };
}

export function getProductStoredDiscountRule(product = {}) {
  const maxPct = clampPct(parseOptionalNumber(product?.descuento_maximo, 15));
  const maxCordobas = clampMoney(parseOptionalNumber(product?.descuento_maximo_cordobas, 50));

  let regla = 'heredar';
  if (VALID_PRODUCT_RULES.includes(product?.regla_descuento)) {
    regla = product.regla_descuento;
  } else if (product?.permite_descuento === false) {
    regla = 'bloqueado';
  } else if (
    product?.descuento_maximo !== undefined &&
    product?.descuento_maximo !== null &&
    product?.descuento_maximo !== '' &&
    Number(product.descuento_maximo) !== 15
  ) {
    regla = 'porcentaje';
  } else {
    regla = 'heredar';
  }

  return {
    regla,
    maxPct,
    maxCordobas
  };
}

export function resolveProductDiscountRule(product, globalPoliticas = {}) {
  const globalRule = getGlobalDiscountRule(globalPoliticas);

  if (!product) {
    return {
      allowed: globalRule.enabled,
      mode: globalRule.mode,
      maxPct: globalRule.maxPct,
      maxCordobas: globalRule.maxCordobas,
      isInherited: true,
      label: globalRule.label,
      shortLabel: globalRule.shortLabel
    };
  }

  const stored = getProductStoredDiscountRule(product);

  if (stored.regla === 'bloqueado') {
    return {
      allowed: false,
      mode: 'bloqueado',
      maxPct: 0,
      maxCordobas: 0,
      isInherited: false,
      label: 'Descuento bloqueado',
      shortLabel: '🚫 Bloqueado'
    };
  }

  if (stored.regla === 'heredar') {
    return {
      allowed: globalRule.enabled,
      mode: globalRule.mode,
      maxPct: globalRule.maxPct,
      maxCordobas: globalRule.maxCordobas,
      isInherited: true,
      label: globalRule.label,
      shortLabel: globalRule.shortLabel
    };
  }

  if (stored.regla === 'libre') {
    return {
      allowed: true,
      mode: 'libre',
      maxPct: 100,
      maxCordobas: Infinity,
      isInherited: false,
      label: 'Descuento Libre (sin tope)',
      shortLabel: '✨ Libre'
    };
  }

  if (stored.regla === 'cordobas') {
    return {
      allowed: true,
      mode: 'cordobas',
      maxPct: 100,
      maxCordobas: stored.maxCordobas,
      isInherited: false,
      label: `Máx C$ ${stored.maxCordobas.toFixed(2)}/ud`,
      shortLabel: `Máx C$ ${stored.maxCordobas}/ud`
    };
  }

  return {
    allowed: true,
    mode: 'porcentaje',
    maxPct: stored.maxPct,
    maxCordobas: 0,
    isInherited: false,
    label: `Máx ${stored.maxPct}%`,
    shortLabel: `Máx ${stored.maxPct}%`
  };
}

export function calculateMaxDiscountAmount(rule, subtotalBruto, qty = 1) {
  const gross = Math.max(0, Number(subtotalBruto) || 0);
  if (!rule || !rule.allowed || rule.mode === 'bloqueado' || gross <= 0) {
    return 0;
  }
  if (rule.mode === 'libre') {
    return round2(gross);
  }
  if (rule.mode === 'cordobas') {
    const q = Math.max(0.01, Number(qty) || 1);
    return round2(Math.min(gross, clampMoney(rule.maxCordobas) * q));
  }
  return round2(Math.min(gross, (gross * clampPct(rule.maxPct)) / 100));
}

export function clampDiscountValue({ rule, subtotalBruto, qty = 1, mode = 'C$', value = 0 }) {
  const gross = Math.max(0, Number(subtotalBruto) || 0);
  const maxDiscountMoney = calculateMaxDiscountAmount(rule, gross, qty);
  const raw = Math.max(0, parseFloat(value) || 0);
  const desiredMoney = mode === '%' ? (gross * Math.min(100, raw)) / 100 : Math.min(gross, raw);
  const discount = round2(Math.min(maxDiscountMoney, Math.min(gross, desiredMoney)));
  const discountPercent = gross > 0 ? Number(((discount / gross) * 100).toFixed(1)) : 0;
  const wasClamped = desiredMoney > maxDiscountMoney + 0.009;

  return {
    discount,
    discountPercent,
    maxDiscountMoney,
    wasClamped
  };
}

export function distributeInvoiceDiscount({
  cart = [],
  getItemGrossSubtotal,
  globalPoliticas = {},
  mode = 'C$',
  value = 0
}) {
  const raw = Math.max(0, parseFloat(value) || 0);

  const meta = cart.map((item) => {
    const gross = Math.max(0, Number(getItemGrossSubtotal ? getItemGrossSubtotal(item) : 0) || 0);
    const rule = resolveProductDiscountRule(item, globalPoliticas);
    const maxAllowed = calculateMaxDiscountAmount(rule, gross, item.qty);
    const eligible = rule.allowed && maxAllowed > 0 && gross > 0;
    return { item, gross, rule, maxAllowed, eligible };
  });

  const eligibleCount = meta.filter((m) => m.eligible).length;
  const blockedCount = meta.length - eligibleCount;
  const totalMaxAllowed = round2(meta.reduce((sum, m) => sum + (m.eligible ? m.maxAllowed : 0), 0));
  const totalEligibleGross = round2(meta.reduce((sum, m) => sum + (m.eligible ? m.gross : 0), 0));

  if (raw <= 0) {
    const updatedCart = cart.map((item) => ({
      ...item,
      discount: 0,
      discountPercent: 0
    }));
    return {
      updatedCart,
      appliedTotal: 0,
      requestedTotal: 0,
      totalMaxAllowed,
      wasClamped: false,
      eligibleCount,
      blockedCount
    };
  }

  if (mode === '%') {
    let anyClamped = false;
    let appliedTotal = 0;

    const updatedCart = meta.map(({ item, gross, rule, eligible }) => {
      if (!eligible) {
        if (raw > 0) anyClamped = true;
        return { ...item, discount: 0, discountPercent: 0 };
      }
      const res = clampDiscountValue({
        rule,
        subtotalBruto: gross,
        qty: item.qty,
        mode: '%',
        value: raw
      });
      if (res.wasClamped) anyClamped = true;
      appliedTotal += res.discount;
      return {
        ...item,
        discount: res.discount,
        discountPercent: res.discountPercent,
        discountMode: '%'
      };
    });

    return {
      updatedCart,
      appliedTotal: round2(appliedTotal),
      requestedTotal: raw,
      totalMaxAllowed,
      wasClamped: anyClamped,
      eligibleCount,
      blockedCount
    };
  }

  // Modo Córdobas ('C$'): distribuir proporcionalmente con spill si un ítem alcanza su tope
  const target = round2(Math.min(raw, totalMaxAllowed));
  const allocations = meta.map(() => 0);
  const capped = meta.map((m) => !m.eligible);

  let remaining = target;
  for (let round = 0; round < 6 && remaining > 0.004; round++) {
    const activeIndices = [];
    let activeGrossSum = 0;
    for (let i = 0; i < meta.length; i++) {
      if (!capped[i]) {
        const spare = meta[i].maxAllowed - allocations[i];
        if (spare > 0.004) {
          activeIndices.push(i);
          activeGrossSum += meta[i].gross;
        } else {
          capped[i] = true;
        }
      }
    }

    if (activeIndices.length === 0 || activeGrossSum <= 0) break;

    let hitCap = false;
    let allocatedThisRound = 0;
    const roundAdds = activeIndices.map((idx) => {
      const share = (meta[idx].gross / activeGrossSum) * remaining;
      const spare = meta[idx].maxAllowed - allocations[idx];
      if (share >= spare - 0.001) {
        hitCap = true;
        return { idx, add: spare, cap: true };
      }
      return { idx, add: share, cap: false };
    });

    for (const r of roundAdds) {
      allocations[r.idx] += r.add;
      allocatedThisRound += r.add;
      if (r.cap) capped[r.idx] = true;
    }

    remaining = target - allocations.reduce((s, a) => s + a, 0);
    if (!hitCap || allocatedThisRound <= 0.0001) break;
  }

  // Redondeo a 2 decimales y conciliación de residuo ±0.01 en un ítem elegible con holgura
  const roundedAllocs = allocations.map((a, i) => round2(Math.min(meta[i].maxAllowed, Math.max(0, a))));
  let diff = round2(target - round2(roundedAllocs.reduce((s, a) => s + a, 0)));

  if (Math.abs(diff) >= 0.01) {
    for (let i = 0; i < meta.length && Math.abs(diff) >= 0.01; i++) {
      if (!meta[i].eligible) continue;
      if (diff > 0) {
        const spare = round2(meta[i].maxAllowed - roundedAllocs[i]);
        if (spare > 0) {
          const step = Math.min(spare, diff);
          roundedAllocs[i] = round2(roundedAllocs[i] + step);
          diff = round2(diff - step);
        }
      } else {
        const removable = roundedAllocs[i];
        if (removable > 0) {
          const step = Math.min(removable, Math.abs(diff));
          roundedAllocs[i] = round2(roundedAllocs[i] - step);
          diff = round2(diff + step);
        }
      }
    }
  }

  const appliedTotal = round2(roundedAllocs.reduce((s, a) => s + a, 0));
  const updatedCart = meta.map(({ item, gross, eligible }, i) => {
    if (!eligible) {
      return { ...item, discount: 0, discountPercent: 0 };
    }
    const disc = roundedAllocs[i];
    const pct = gross > 0 ? Number(((disc / gross) * 100).toFixed(1)) : 0;
    return {
      ...item,
      discount: disc,
      discountPercent: pct,
      discountMode: 'C$'
    };
  });

  return {
    updatedCart,
    appliedTotal,
    requestedTotal: raw,
    totalMaxAllowed,
    totalEligibleGross,
    wasClamped: raw > totalMaxAllowed + 0.009,
    eligibleCount,
    blockedCount
  };
}
