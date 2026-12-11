// Calculadora: arma la misma «entrada» que un ítem de presupuesto, sin producto ni registro, para que el costo y el precio
// salgan del mismo cálculo (pricing.js vía QuoteService.previsualizarItem).

import { desdeSlicer } from './slicerRules.js';
import { ValidationError } from './errors.js';

/**
 * Costo del material cuando se usan varias bobinas: promedio por gramo ponderado por lo que se usa de cada una.
 * @param {Array<{costoCentavos:number|null, pesoInicialCg:number, gramosCg:number}>} bobinas
 * @returns {{costoCentavos:number, pesoCg:number}|null} costo de 1 kg (pesoCg = 100000) o null si ninguna tiene costo
 */
export function costoPonderado(bobinas) {
  let costo = 0; let gramos = 0;
  for (const b of bobinas || []) {
    if (b.costoCentavos == null || !(b.pesoInicialCg > 0)) continue;
    const g = b.gramosCg > 0 ? b.gramosCg : 1;
    costo += (b.costoCentavos / b.pesoInicialCg) * g; gramos += g;
  }
  return gramos ? { costoCentavos: Math.round((costo * 100000) / gramos), pesoCg: 100000 } : null;
}

const entero = (v, min, que) => { if (!Number.isSafeInteger(v) || v < min) throw new ValidationError(`${que}: un entero de ${min} o más.`); return v; };

/**
 * @param f { cantidad, piezasPorPlaca, minImpresionPlaca, minPreparacion, minManualUnidad, materialTipo, color?,
 *            bobinas:[{totalCg, piezaCg}], maquina:{id, potenciaW, usoHoraCentavos}|null, lineas, materialRef }
 */
export function entradaCalculadora(f) {
  const cantidad = entero(f.cantidad, 1, 'Cantidad');
  const piezasPorPlaca = entero(f.piezasPorPlaca, 1, 'Piezas por placa');
  if (!(f.minImpresionPlaca > 0)) throw new ValidationError('Cargá el tiempo de impresión por placa.');
  if (!f.bobinas?.length) throw new ValidationError('Cargá al menos una bobina.');
  let pieza = 0; let soporte = 0;
  f.bobinas.forEach((b, i) => {
    try { const r = desdeSlicer({ totalCg: b.totalCg, piezaCg: b.piezaCg ?? 0 }); pieza += r.piezaCg; soporte += r.soporteCg; } catch (e) { throw new ValidationError(`Bobina ${i + 1}: ${e.message}`); }
  });
  return {
    cantidad, piezasPorPlaca, gramosPlacaCg: pieza, gramosSoporteCg: soporte, mermaPct: null,
    minImpresionPlaca: f.minImpresionPlaca, minPreparacion: f.minPreparacion || 0, minManualUnidad: f.minManualUnidad || 0,
    potenciaW: f.maquina?.potenciaW ?? null, usoMaquinaHoraCentavos: f.maquina?.usoHoraCentavos ?? null, machineId: f.maquina?.id ?? null,
    materialTipo: String(f.materialTipo ?? '').trim(), color: String(f.color ?? '').trim(), materialRef: f.materialRef ?? null,
    lineas: f.lineas || [], indirectos: []
  };
}
