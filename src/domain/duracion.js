// Duraciones: se cargan en minutos u horas (decimales o h:mm) y se guardan SIEMPRE en minutos enteros.

import { ValidationError } from './errors.js';

/**
 * @param {string|number} texto  "90", "1,5", "1.5", "1:30"
 * @param {'min'|'h'} unidad     unidad elegida para los números sin ":"
 * @returns {number|null} minutos enteros; null si está vacío
 */
export function parseDuracionAMin(texto, unidad = 'min') {
  const t = String(texto ?? '').trim().replace(',', '.');
  if (t === '') return null;
  const m = /^(\d+):([0-5]?\d)$/.exec(t);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0) throw new ValidationError('La duración debe ser un número (0 o mayor) o con formato h:mm.');
  const min = unidad === 'h' ? Math.round(n * 60) : n;
  if (!Number.isInteger(min)) throw new ValidationError('Los minutos deben ser un número entero.');
  return min;
}

/** Cómo mostrar unos minutos guardados: en horas si son una cantidad redonda de media hora o más, si no en minutos. */
export function mostrarDuracion(min) {
  if (min == null) return { texto: '', unidad: 'min' };
  if (min >= 60 && min % 30 === 0) return { texto: String(min / 60).replace('.', ','), unidad: 'h' };
  return { texto: String(min), unidad: 'min' };
}

/** "1 h 30 min" */
export function formatoDuracion(min) {
  const m = Math.round(min || 0); const h = Math.floor(m / 60); const r = m % 60;
  return h ? `${h} h${r ? ` ${r} min` : ''}` : `${r} min`;
}
