// Reglas puras del inventario de bobinas y del libro de movimientos (R-03, R-04).
// Material en centigramos enteros; importes en centavos enteros. Sin acceso a almacenamiento.

import { ValidationError } from './errors.js';
import { mulDivRound } from './money.js';
import { parseColorHex } from './colorRules.js';

export const TIPOS_MATERIAL = ['PLA', 'PETG', 'ABS', 'ASA', 'TPU', 'Nylon', 'Resina', 'Otro'];
export const ESTADOS_BOBINA = ['disponible', 'en_uso', 'agotada', 'descartada'];
export const TIPOS_MOVIMIENTO = [
  'compra', 'consumo_produccion', 'ajuste_pesaje', 'ajuste_inventario', 'merma', 'devolucion',
  'transferencia', 'baja_descarte', 'ingreso_terminado', 'entrega_venta', 'devolucion_cliente', 'reversion',
  'salida_obsequio', 'salida_muestra'
];

const esEnteroNoNeg = (v) => Number.isSafeInteger(v) && v >= 0;
const esNulo = (v) => v === null || v === undefined;

export function bobinaVacia() {
  return {
    codigo: '', materialId: null, marca: '', material: '', color: '', diametroMm: null,
    pesoInicialCg: null, taraCg: null, pesoBrutoInicialCg: null, costoCentavos: null,
    proveedor: '', fechaCompra: '', lote: '', ubicacion: '', fechaApertura: '', observaciones: '',
    estado: 'disponible', esDemo: false, fotoHash: null, colorHex: null
  };
}

export function validateSpool(s, otras = []) {
  const e = [];
  if (!s || typeof s !== 'object') return ['La bobina no es válida.'];
  const codigo = String(s.codigo ?? '').trim();
  if (!codigo) e.push('El código de la bobina es obligatorio.');
  else if (codigo.length > 30) e.push('El código de la bobina no puede superar los 30 caracteres.');
  else if (otras.some((o) => o.id !== s.id && !o.deletedAt && String(o.codigo).trim().toLowerCase() === codigo.toLowerCase())) e.push(`Ya existe una bobina con el código "${codigo}".`);
  for (const [k, et] of [['marca', 'La marca'], ['material', 'El material'], ['color', 'El color']]) {
    const v = String(s[k] ?? '').trim();
    if (!v) e.push(`${et} de la bobina es obligatorio.`);
    else if (v.length > 40) e.push(`${et} no puede superar los 40 caracteres.`);
  }
  if (!Number.isSafeInteger(s.pesoInicialCg) || s.pesoInicialCg <= 0) e.push('El peso neto inicial debe ser mayor que cero.');
  if (!esNulo(s.taraCg) && !esEnteroNoNeg(s.taraCg)) e.push('La tara debe ser 0 o mayor.');
  if (!esNulo(s.pesoBrutoInicialCg) && !esEnteroNoNeg(s.pesoBrutoInicialCg)) e.push('El peso bruto inicial debe ser 0 o mayor.');
  if (!esNulo(s.costoCentavos) && !esEnteroNoNeg(s.costoCentavos)) e.push('El costo de compra debe ser un importe válido (0 o mayor).');
  if (!esNulo(s.diametroMm) && !(typeof s.diametroMm === 'number' && s.diametroMm > 0)) e.push('El diámetro debe ser mayor que cero.');
  if (!esNulo(s.colorHex) && parseColorHex(s.colorHex) !== s.colorHex) e.push('El color de muestra no es válido (formato #RRGGBB).');
  if (!ESTADOS_BOBINA.includes(s.estado)) e.push('El estado de la bobina no es válido.');
  return e;
}

export function assertValidSpool(s, otras) {
  const p = validateSpool(s, otras);
  if (p.length) throw new ValidationError('La bobina tiene errores.', p);
}

export function validateMaterial(m, otros = []) {
  const e = [];
  if (!m || typeof m !== 'object') return ['El material no es válido.'];
  for (const [k, et] of [['marca', 'La marca'], ['tipo', 'El tipo'], ['color', 'El color']]) {
    if (!String(m[k] ?? '').trim()) e.push(`${et} del material es obligatorio.`);
  }
  const clave = (x) => [x.marca, x.tipo, x.color, x.diametroMm ?? ''].map((v) => String(v).trim().toLowerCase()).join('|');
  if (otros.some((o) => o.id !== m.id && !o.deletedAt && clave(o) === clave(m))) e.push('Ya existe un material con la misma marca, tipo y color.');
  return e;
}

/** Peso neto = bruto − tara. Rechaza resultados negativos (la tara no puede superar el bruto). */
export function pesoNetoDesdeBruto(brutoCg, taraCg) {
  if (!esEnteroNoNeg(brutoCg)) throw new ValidationError('El peso medido debe ser un número válido en gramos (0 o mayor).');
  if (!esEnteroNoNeg(taraCg)) throw new ValidationError('La bobina no tiene tara cargada: cargala para poder ajustar por pesaje.');
  if (brutoCg < taraCg) throw new ValidationError('El peso medido es menor que la tara de la bobina. Revisá la medición.');
  return brutoCg - taraCg;
}

/** Valor de una cantidad de material según el costo específico de la bobina (R-03). */
export function valorMaterial(cantidadCg, spool) {
  if (!esEnteroNoNeg(spool.costoCentavos) || !(spool.pesoInicialCg > 0)) return 0;
  return mulDivRound(Math.abs(cantidadCg), spool.costoCentavos, spool.pesoInicialCg);
}

/**
 * Regla del faltante (R-04): el consumo NO se bloquea, pero si supera el saldo exige un ajuste trazable.
 * @returns {{faltanteCg:number, requiereAjuste:boolean}}
 */
export function calcularConsumo(saldoCg, consumoCg) {
  if (!Number.isSafeInteger(consumoCg) || consumoCg <= 0) throw new ValidationError('El consumo debe ser mayor que cero.');
  const faltanteCg = Math.max(0, consumoCg - saldoCg);
  return { faltanteCg, requiereAjuste: faltanteCg > 0 };
}

export function saldoDesdeMovimientos(movs) {
  return movs.reduce((a, m) => a + m.cantidad, 0);
}

export function estadoTrasSaldo(estadoActual, saldoCg) {
  if (estadoActual === 'descartada') return 'descartada';
  if (saldoCg <= 0) return 'agotada';
  if (estadoActual === 'agotada') return 'en_uso'; // reingreso por ajuste o reversión
  return estadoActual;
}

/**
 * Nivel de alerta de una bobina. umbralG en gramos (0 = sin alerta configurada).
 * @returns {'agotada'|'casi_vacia'|'ok'}
 */
export function nivelAlerta(spool, umbralG) {
  if (spool.estado === 'descartada') return 'ok';
  if ((spool.saldoCache ?? 0) <= 0) return 'agotada';
  if (umbralG > 0 && spool.saldoCache <= umbralG * 100) return 'casi_vacia';
  return 'ok';
}
