// Reglas puras de insumos (cantidades en milésimas de unidad) y productos terminados (unidades enteras).

import { ValidationError, AppError } from './errors.js';

export const UNIDADES_INSUMO = ['u', 'g', 'kg', 'ml', 'l', 'm', 'par', 'caja'];

export function insumoVacio() {
  return { nombre: '', unidad: 'u', costoUnitarioCentavos: 0, stockMinimoMilli: null, proveedor: '', ubicacion: '', observaciones: '' };
}

export function validateInsumo(s, otros = []) {
  const e = [];
  const nombre = String(s?.nombre ?? '').trim();
  if (!nombre) e.push('El nombre del insumo es obligatorio.');
  else if (nombre.length > 60) e.push('El nombre del insumo no puede superar los 60 caracteres.');
  else if (otros.some((o) => o.id !== s.id && !o.deletedAt && String(o.nombre).trim().toLowerCase() === nombre.toLowerCase())) e.push(`Ya existe un insumo llamado "${nombre}".`);
  if (!UNIDADES_INSUMO.includes(s?.unidad)) e.push('La unidad no es válida.');
  if (!Number.isSafeInteger(s?.costoUnitarioCentavos) || s.costoUnitarioCentavos < 0) e.push('El costo unitario debe ser 0 o mayor.');
  if (s?.stockMinimoMilli != null && (!Number.isSafeInteger(s.stockMinimoMilli) || s.stockMinimoMilli < 0)) e.push('El stock mínimo debe ser 0 o mayor.');
  return e;
}

export const idStockTerminado = (productId, variantId = null) => `fs:${productId}:${variantId || '-'}`;

/** Disponible para vender = en mano − reservado (nunca negativo). */
export const disponible = (fs) => Math.max(0, (fs?.enMano ?? 0) - (fs?.reservado ?? 0));

export function assertCantidadEntera(n, nombre = 'La cantidad') {
  if (!Number.isSafeInteger(n) || n <= 0) throw new ValidationError(`${nombre} debe ser un número entero mayor que cero.`);
}

/** El consumo o la salida supera lo que hay: hay que registrar un ajuste de inventario con motivo (misma regla R-04). */
export class FaltanteStockError extends AppError {
  constructor(que, saldo, pedido, unidad = '') {
    super(`Hay ${saldo}${unidad} de ${que} y se necesitan ${pedido}${unidad}. Falta ${pedido - saldo}${unidad}: registrá un ajuste de inventario con motivo o ingresá la producción.`,
      'FALTANTE', { saldo, pedido, diferencia: pedido - saldo, item: que });
  }
}
