/**
 * Utilidades para limpieza, normalización y búsqueda confiable de códigos de barras
 * procedentes de lectores USB/Bluetooth (HID), cámara o digitación manual.
 */

// Elimina caracteres invisibles de control (STX/ETX/CR/GS/zero-width) conservando espacios normales
export const stripControlChars = (raw = '') => {
  if (raw === null || raw === undefined) return '';
  // eslint-disable-next-line no-control-regex
  return String(raw).replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200D\uFEFF]/g, '');
};

export const sanitizeBarcode = (raw = '') => stripControlChars(raw).trim();

// Normalización tolerante a variaciones de teclado (guiones vs apóstrofes, espacios extra, símbolos)
export const normalizeBarcodeKey = (raw = '') =>
  sanitizeBarcode(raw)
    .replace(/[^a-z0-9]/gi, '')
    .toLowerCase();

export const getItemCodeCandidates = (item) => {
  if (!item) return [];
  return [
    item.codigo_visible,
    item.barcode,
    item.codigo_barra,
    item.codigo_barras,
    item.sku,
    item.id
  ].filter((v) => v !== null && v !== undefined && String(v).trim() !== '');
};

export const findItemByBarcode = (items = [], rawCode = '', { exactOnly = false } = {}) => {
  const clean = sanitizeBarcode(rawCode).toLowerCase();
  if (!clean) return null;

  // 1. Coincidencia exacta directa (insensible a mayúsculas y sin caracteres invisibles)
  let match = items.find((item) =>
    getItemCodeCandidates(item).some((c) => sanitizeBarcode(c).toLowerCase() === clean)
  );
  if (match) return match;

  // 2. Coincidencia exacta tras normalización alfanumérica (mitiga teclado ES vs US en HID USB)
  const normInput = normalizeBarcodeKey(rawCode);
  if (normInput.length >= 2) {
    match = items.find((item) =>
      getItemCodeCandidates(item).some((c) => normalizeBarcodeKey(c) === normInput)
    );
    if (match) return match;
  }

  // 3. Coincidencia numérica tolerando cero inicial EAN-13 <-> UPC-A
  const digitsOnly = clean.replace(/\D/g, '');
  if (digitsOnly.length >= 8) {
    const trimmedInputDigits = digitsOnly.replace(/^0+/, '');
    match = items.find((item) =>
      getItemCodeCandidates(item).some((c) => {
        const candDigits = String(c).replace(/\D/g, '');
        return candDigits.length >= 8 && candDigits.replace(/^0+/, '') === trimmedInputDigits;
      })
    );
    if (match) return match;
  }

  if (exactOnly) return null;

  // 4. Coincidencia parcial única de respaldo
  const candidates = items.filter((item) => {
    const textToSearch = [
      item.name,
      item.nombre,
      item.codigo_visible,
      item.barcode,
      item.codigo_barra,
      item.codigo_barras,
      item.sku,
      item.id,
      item.cat
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return textToSearch.includes(clean);
  });

  return candidates.length === 1 ? candidates[0] : null;
};

export const matchesProductSearch = (item, rawQuery = '') => {
  const cleanQuery = sanitizeBarcode(rawQuery).toLowerCase();
  if (!cleanQuery) return true;

  const compatText = Array.isArray(item.compatibilidad) ? item.compatibilidad.join(' ') : (item.compatibilidad || '');
  const textToSearch = [
    item.name,
    item.nombre,
    item.codigo_visible,
    item.barcode,
    item.codigo_barra,
    item.codigo_barras,
    item.sku,
    item.id,
    item.cat,
    item.unidad_medida,
    item.descripcion,
    compatText
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  const terms = cleanQuery.split(' ').filter((t) => t.trim() !== '');
  if (terms.length > 0 && terms.every((term) => textToSearch.includes(term))) {
    return true;
  }

  const normQuery = normalizeBarcodeKey(rawQuery);
  if (normQuery.length >= 4) {
    if (getItemCodeCandidates(item).some((c) => normalizeBarcodeKey(c).includes(normQuery))) {
      return true;
    }
  }

  const digitsOnly = cleanQuery.replace(/\D/g, '');
  if (digitsOnly.length >= 8) {
    const trimmedDigits = digitsOnly.replace(/^0+/, '');
    if (
      getItemCodeCandidates(item).some((c) => {
        const candDigits = String(c).replace(/\D/g, '');
        return candDigits.length >= 8 && candDigits.replace(/^0+/, '') === trimmedDigits;
      })
    ) {
      return true;
    }
  }

  return false;
};
