// Reglas de validación de productos y variantes (regla R-14: validar antes de modificar datos).
// Funciones puras: no leen almacenamiento ni DOM. Ver documentacion/02-modelo-de-datos.md sección 2.

import { ValidationError } from './errors.js';

export const ESTADOS_PRODUCTO = ['activo', 'inactivo', 'discontinuado'];
export const MODOS_VENTA = ['stock', 'pedido', 'ambos'];
export const ATRIBUTOS_VARIANTE = ['color', 'tamano', 'material', 'terminacion'];

const norm = (s) => String(s ?? '').trim().toLowerCase();
const esNulo = (v) => v === null || v === undefined;
const esNoNegativo = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const esEnteroNoNegativo = (v) => Number.isSafeInteger(v) && v >= 0;

/** Producto vacío con los valores por defecto del formulario. */
export function productoVacio() {
  return {
    code: '', nombre: '', descripcion: '', categoria: '', estado: 'activo', modoVenta: 'ambos',
    precioComercialCentavos: null, precioSugeridoCentavos: null,
    dimensiones: { largoMm: null, anchoMm: null, altoMm: null }, pesoCg: null,
    tiempoImpresionMin: null, tiempoManualMin: null, stockMinimo: null,
    observaciones: '', instrucciones: '', esDemo: false
  };
}

/**
 * @param {object} p producto a validar
 * @param {object[]} otros resto de los productos NO eliminados (para la unicidad del código)
 * @returns {string[]} problemas (vacía si es válido)
 */
export function validateProduct(p, otros = []) {
  const e = [];
  if (!p || typeof p !== 'object') return ['El producto no es válido.'];
  const code = String(p.code ?? '').trim();
  if (!code) e.push('El código del producto es obligatorio.');
  else if (code.length > 30) e.push('El código no puede superar los 30 caracteres.');
  else if (otros.some((o) => o.id !== p.id && !o.deletedAt && norm(o.code) === norm(code))) e.push(`Ya existe un producto con el código "${code}".`);

  const nombre = String(p.nombre ?? '').trim();
  if (!nombre) e.push('El nombre del producto es obligatorio.');
  else if (nombre.length > 120) e.push('El nombre no puede superar los 120 caracteres.');

  if (!ESTADOS_PRODUCTO.includes(p.estado)) e.push('El estado del producto no es válido.');
  if (!MODOS_VENTA.includes(p.modoVenta)) e.push('El modo de venta no es válido.');
  if (String(p.categoria ?? '').length > 60) e.push('La categoría no puede superar los 60 caracteres.');

  if (!esNulo(p.precioComercialCentavos) && !esEnteroNoNegativo(p.precioComercialCentavos)) e.push('El precio comercial debe ser un importe válido (0 o mayor).');
  if (!esNulo(p.precioSugeridoCentavos) && !esEnteroNoNegativo(p.precioSugeridoCentavos)) e.push('El precio sugerido debe ser un importe válido (0 o mayor).');

  for (const [k, etiqueta] of [['largoMm', 'largo'], ['anchoMm', 'ancho'], ['altoMm', 'alto']]) {
    const v = p.dimensiones ? p.dimensiones[k] : null;
    if (!esNulo(v) && !esNoNegativo(v)) e.push(`El ${etiqueta} debe ser un número de milímetros (0 o mayor).`);
  }
  if (!esNulo(p.pesoCg) && !esEnteroNoNegativo(p.pesoCg)) e.push('El peso debe guardarse como entero en centigramos (0 o mayor).');
  if (!esNulo(p.tiempoImpresionMin) && !esEnteroNoNegativo(p.tiempoImpresionMin)) e.push('El tiempo de impresión debe ser un número entero de minutos (0 o mayor).');
  if (!esNulo(p.tiempoManualMin) && !esEnteroNoNegativo(p.tiempoManualMin)) e.push('El tiempo de trabajo manual debe ser un número entero de minutos (0 o mayor).');
  if (!esNulo(p.stockMinimo) && !esEnteroNoNegativo(p.stockMinimo)) e.push('El stock mínimo debe ser un número entero de unidades (0 o mayor).');
  return e;
}

export function assertValidProduct(p, otros) {
  const problemas = validateProduct(p, otros);
  if (problemas.length) throw new ValidationError('El producto tiene errores.', problemas);
}

/** Huella normalizada de los atributos para detectar variantes repetidas dentro de un producto. */
export function claveAtributos(atributos) {
  return ATRIBUTOS_VARIANTE.map((k) => norm(atributos?.[k])).join('|');
}

/** @param {object[]} hermanas variantes NO eliminadas del mismo producto */
export function validateVariant(v, hermanas = []) {
  const e = [];
  if (!v || typeof v !== 'object') return ['La variante no es válida.'];
  const at = v.atributos || {};
  for (const k of ATRIBUTOS_VARIANTE) {
    if (!esNulo(at[k]) && typeof at[k] !== 'string') e.push(`El atributo "${k}" debe ser texto.`);
    if (String(at[k] ?? '').length > 40) e.push(`El atributo "${k}" no puede superar los 40 caracteres.`);
  }
  if (ATRIBUTOS_VARIANTE.every((k) => !String(at[k] ?? '').trim())) e.push('La variante necesita al menos un atributo (color, tamaño, material o terminación).');
  else if (hermanas.some((h) => h.id !== v.id && !h.deletedAt && claveAtributos(h.atributos) === claveAtributos(at))) e.push('Ya existe una variante con los mismos atributos en este producto.');

  const codigo = String(v.codigo ?? '').trim();
  if (codigo.length > 30) e.push('El código de la variante no puede superar los 30 caracteres.');
  if (codigo && hermanas.some((h) => h.id !== v.id && !h.deletedAt && norm(h.codigo) === norm(codigo))) e.push(`Ya existe una variante con el código "${codigo}" en este producto.`);
  if (!esNulo(v.precioCentavos) && !esEnteroNoNegativo(v.precioCentavos)) e.push('El precio propio de la variante debe ser un importe válido (0 o mayor).');
  return e;
}

export function assertValidVariant(v, hermanas) {
  const problemas = validateVariant(v, hermanas);
  if (problemas.length) throw new ValidationError('La variante tiene errores.', problemas);
}

/** Texto corto de una variante: "Rojo · Grande · PLA". */
export function describirVariante(v) {
  return ATRIBUTOS_VARIANTE.map((k) => String(v.atributos?.[k] ?? '').trim()).filter(Boolean).join(' · ');
}
