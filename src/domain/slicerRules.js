// Lo que muestra el slicer por filamento: Pieza, Torre, Descargado y Total.
// El sistema guarda pieza y "soportes y purga"; con Total y Pieza, soportes = Total − Pieza (torre + descargado).

import { ValidationError } from './errors.js';

/** @param {{totalCg:number, piezaCg:number}} v  centigramos enteros → {piezaCg, soporteCg} */
export function desdeSlicer({ totalCg, piezaCg }) {
  if (!Number.isSafeInteger(totalCg) || totalCg <= 0) throw new ValidationError('El Total debe ser mayor que cero.');
  if (!Number.isSafeInteger(piezaCg) || piezaCg < 0) throw new ValidationError('La Pieza debe ser 0 o mayor.');
  if (piezaCg > totalCg) throw new ValidationError('La Pieza no puede ser mayor que el Total.');
  return { piezaCg, soporteCg: totalCg - piezaCg };
}
