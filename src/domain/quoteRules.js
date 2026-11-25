// Reglas puras de presupuestos (documentacion/03, sección E): estados, vigencia y validaciones.

import { ValidationError } from './errors.js';
import { validateVersion, validateLine } from './recipeRules.js';
import { validateIndirectos, METODOS_PRECIO, TIPOS_DESCUENTO } from './pricing.js';

export const ESTADOS_PRESUPUESTO = ['borrador', 'enviado', 'aceptado', 'rechazado'];

/** Suma días a una fecha AAAA-MM-DD (calendario UTC, sin horas de verano) y devuelve AAAA-MM-DD. */
export function sumarDias(fecha, dias) {
  const d = new Date(`${fecha}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) throw new ValidationError('Fecha inválida.');
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

export function fechaIso(date) {
  // Fecha local (Argentina) en formato AAAA-MM-DD
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

/** "Vencido" no es un estado guardado: se calcula por fecha. Un presupuesto enviado vence después de su fecha "válido hasta". */
export function estadoEfectivo(q, hoy) {
  if (q.estado === 'enviado' && q.validaHasta && hoy > q.validaHasta) return 'vencido';
  return q.estado;
}

export function validateCabecera(q) {
  const e = [];
  if (!Number.isSafeInteger(q.vigenciaDias) || q.vigenciaDias < 1 || q.vigenciaDias > 365) e.push('La vigencia debe estar entre 1 y 365 días.');
  if (q.ivaActivo && !(typeof q.ivaPct === 'number' && q.ivaPct > 0 && q.ivaPct <= 100)) e.push('Con el IVA activado, indicá un porcentaje entre 0 y 100.');
  if (q.anticipo?.activo && !(typeof q.anticipo.pct === 'number' && q.anticipo.pct > 0 && q.anticipo.pct <= 100)) e.push('El anticipo debe ser un porcentaje entre 0 y 100.');
  const dg = q.descuentoGlobal;
  if (dg && dg.valor) {
    if (!TIPOS_DESCUENTO.includes(dg.tipo)) e.push('El tipo del descuento global no es válido.');
    else if (dg.tipo === 'pct' && !(dg.valor > 0 && dg.valor < 100)) e.push('El descuento global debe estar entre 0 y 100 %.');
    else if (dg.tipo === 'monto' && !(Number.isSafeInteger(dg.valor) && dg.valor > 0)) e.push('El monto del descuento global debe ser mayor que cero.');
  }
  for (const [k, n] of [['clienteNombre', 80], ['clienteContacto', 120], ['plazoFabricacion', 80]]) if (String(q[k] ?? '').length > n) e.push(`"${k}" supera los ${n} caracteres.`);
  return e;
}

export function validateItem(it) {
  const e = [];
  if (!String(it.descripcion ?? '').trim()) e.push('La descripción del ítem es obligatoria.');
  const en = it.entrada;
  if (!en || !Number.isSafeInteger(en.cantidad) || en.cantidad < 1) e.push('La cantidad debe ser un entero de 1 o más.');
  else {
    e.push(...validateVersion(en));
    for (const l of en.lineas || []) e.push(...validateLine(l));
    e.push(...validateIndirectos(en.indirectos || []));
    if (en.coloresDef != null) {
      if (!Array.isArray(en.coloresDef) || en.coloresDef.length < 1 || en.coloresDef.length > 8) e.push('La cantidad de colores del ítem debe estar entre 1 y 8.');
      else if (en.coloresDef.some((c) => !Number.isSafeInteger(c?.gramosCg) || c.gramosCg < 0 || !Number.isSafeInteger(c?.soporteCg ?? 0) || (c.soporteCg ?? 0) < 0)) e.push('Los gramos de cada color deben ser enteros de 0 o más.');
    }
    if (en.reparto != null) {
      if (!Array.isArray(en.reparto) || en.reparto.length > 40) e.push('El reparto por color no es válido (hasta 40 combinaciones).');
      else {
        if (en.reparto.some((l) => !Number.isSafeInteger(l?.unidades) || l.unidades < 0 || !Array.isArray(l.colores))) e.push('Cada combinación de colores necesita unidades enteras (0 o más) y sus colores.');
        else if (en.reparto.reduce((a, l) => a + l.unidades, 0) < 1) e.push('El reparto por color debe sumar al menos una unidad.');
      }
    }
  }
  const p = it.precio;
  if (!p || !METODOS_PRECIO.includes(p.metodo)) e.push('El método de precio del ítem no es válido.');
  return e;
}

export function assertValid(problemas, mensaje) {
  if (problemas.length) throw new ValidationError(mensaje, problemas);
}
