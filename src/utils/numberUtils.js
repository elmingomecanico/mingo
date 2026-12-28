/**
 * Utilidades numéricas para el ERP Taller El Mingo.
 * Convención local del taller: punto (.) para decimales y coma (,) para miles.
 */

export function sanitizeDecimalInput(raw, maxDecimals = null) {
  if (raw === null || raw === undefined) return '';
  let str = String(raw).replace(/\s+/g, '');

  // Conservar únicamente dígitos, punto y coma
  str = str.replace(/[^0-9.,]/g, '');

  const hasDot = str.includes('.');
  const hasComma = str.includes(',');

  if (hasDot && hasComma) {
    // Si hay ambos separadores, asumir coma como miles (ej. 1,234.56)
    str = str.replace(/,/g, '');
  } else if (hasComma) {
    const commaCount = (str.match(/,/g) || []).length;
    if (commaCount === 1) {
      // Un solo separador coma: convertir a punto decimal (ej. teclado numérico ES: 36,5 -> 36.5)
      str = str.replace(',', '.');
    } else {
      // Múltiples comas: tratarlas como separadores de miles
      str = str.replace(/,/g, '');
    }
  }

  // Conservar solo el primer punto decimal
  const firstDot = str.indexOf('.');
  if (firstDot !== -1) {
    const intPart = str.slice(0, firstDot);
    let fracPart = str.slice(firstDot + 1).replace(/\./g, '');
    if (typeof maxDecimals === 'number' && maxDecimals >= 0) {
      fracPart = fracPart.slice(0, maxDecimals);
    }
    str = `${intPart}.${fracPart}`;
  }

  return str;
}

export function parseDecimalInput(raw) {
  const clean = sanitizeDecimalInput(raw);
  if (!clean || clean === '.') return NaN;
  return Number.parseFloat(clean);
}

export function formatDecimalUS(value, decimals = 2) {
  const num = Number(value);
  if (!Number.isFinite(num)) return (0).toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  });
  return num.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  });
}

/** Redondeo monetario seguro (2 decimales) sin drift IEEE 754. */
export const round2 = (n) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
/** Redondeo de cantidades (3 decimales). */
export const round3 = (n) => Math.round((Number(n || 0) + Number.EPSILON) * 1000) / 1000;

