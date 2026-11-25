// Motor de costeo y precios de presupuestos (documentacion/03, secciones B y D). Dominio puro: sin almacenamiento ni DOM.
// Todo en enteros: dinero en centavos, porcentajes en puntos básicos (1 % = 100 pb), un único redondeo por cálculo (R-13).
//
// Orden fijo de aplicación del precio (documentacion/03 D):
//   1) precio base (margen | recargo | manual) + ajuste manual registrado
//   2) escala por cantidad (una sola vez)            3) redondeo del precio unitario final y del subtotal de cada línea
//   4) descuento global (opcional)                   5) IVA una sola vez sobre el neto (solo si está activo)
//   y en cada paso se advierte si el precio queda por debajo del costo (el emisor debe confirmarlo).

import { ValidationError } from './errors.js';
import { mulDivRound, divRound, pctToBp, roundToStep } from './money.js';
import { estimarCosto } from './recipeRules.js';

export const METODOS_PRECIO = ['margen', 'recargo', 'manual'];
export const MODOS_ESCALA = ['unitario', 'subtotal', 'componente'];
export const TIPOS_DESCUENTO = ['pct', 'monto'];
export const BASES_INDIRECTO = ['costo_directo', 'filamento'];

const entNoNeg = (v) => Number.isSafeInteger(v) && v >= 0;

// ------------------------------------------------------------------ Costo (documentacion/03 B)

/** Valida los costos indirectos definidos por la persona (no existen porcentajes ocultos). */
export function validateIndirectos(lista = []) {
  const e = [];
  for (const i of lista) {
    if (!String(i?.descripcion ?? '').trim()) e.push('Cada costo indirecto necesita una descripción.');
    if (!TIPOS_DESCUENTO.includes(i?.tipo)) e.push(`El costo indirecto "${i?.descripcion || ''}" necesita un tipo (monto fijo o %).`);
    else if (i.tipo === 'monto' && !entNoNeg(i.valor)) e.push(`El monto del costo indirecto "${i.descripcion}" debe ser un importe válido (0 o mayor).`);
    else if (i.tipo === 'pct' && !(typeof i.valor === 'number' && i.valor >= 0 && i.valor <= 1000)) e.push(`El porcentaje del costo indirecto "${i.descripcion}" no es válido.`);
    if (i?.tipo === 'pct' && !BASES_INDIRECTO.includes(i.base)) e.push(`Indicá sobre qué base se calcula el costo indirecto "${i.descripcion}".`);
  }
  return e;
}

/**
 * Costo completo de un trabajo de presupuesto: filamento, soportes/purga, merma, electricidad, desgaste/uso de máquina,
 * mano de obra, preparación, postprocesado, insumos, provisión de fallas (opcional) e indirectos (explícitos).
 * @param entrada { cantidad, piezasPorPlaca, gramosPlacaCg, gramosSoporteCg, mermaPct, minImpresionPlaca, minPreparacion, minManualUnidad,
 *                  potenciaW, usoMaquinaHoraCentavos, materialRef:{costoCentavos,pesoCg}|null, lineas:[], indirectos:[] }
 * @param cfg { tarifas, precios }  (de la configuración vigente o de un snapshot)
 */
export function calcularCosto(entrada, { tarifas, precios }) {
  const problemas = validateIndirectos(entrada.indirectos || []);
  if (problemas.length) throw new ValidationError('Los costos indirectos tienen errores.', problemas);
  const base = estimarCosto({
    version: entrada, lineas: entrada.lineas || [], cantidad: entrada.cantidad, tarifas,
    refMaterial: entrada.materialRef || null, ultimaPlacaCompleta: precios.ultimaPlacaCompleta !== false
  });
  const d = base.desglose;
  // Provisión por fallas: opcional (desactivada por defecto), solo sobre el filamento. Las fallas reales no se re-suman a un presupuesto emitido.
  const fallas = precios.provisionFallasActiva ? mulDivRound(d.filamento, pctToBp(precios.provisionFallasPct || 0), 10000) : 0;
  const directos = base.totalCentavos + fallas;
  const indirectosDetalle = (entrada.indirectos || []).map((i) => ({
    descripcion: i.descripcion, tipo: i.tipo, valor: i.valor, base: i.base || null,
    importe: i.tipo === 'monto' ? i.valor : mulDivRound(i.base === 'filamento' ? d.filamento : directos, pctToBp(i.valor), 10000)
  }));
  const indirectos = indirectosDetalle.reduce((a, i) => a + i.importe, 0);
  const total = directos + indirectos;
  return {
    estimado: true, cantidad: entrada.cantidad, placas: base.placas, gramosTotalesCg: base.gramosTotalesCg, minutosImpresion: base.minutosImpresion,
    desglose: { ...d, fallas, indirectos }, lineas: base.lineas, indirectosDetalle,
    totalCentavos: total, unitarioCentavos: divRound(total, entrada.cantidad), avisos: base.avisos
  };
}

// ------------------------------------------------------------------ Precio base (documentacion/03 D.1)

/**
 * @param costoUnitario centavos por unidad
 * @param cfg { metodo:'margen'|'recargo'|'manual', margenPct, recargoPct, manualCentavos, ajusteCentavos }
 * @returns {{sugeridoCentavos:number, ajusteCentavos:number, unitarioCentavos:number}}
 */
export function precioBase(costoUnitario, cfg) {
  if (!METODOS_PRECIO.includes(cfg?.metodo)) throw new ValidationError('El método de precio no es válido.');
  let sugerido;
  if (cfg.metodo === 'margen') {
    const m = pctToBp(cfg.margenPct ?? 0);
    if (m < 0 || m >= 10000) throw new ValidationError('El margen debe estar entre 0 % y menos de 100 %.');
    sugerido = mulDivRound(costoUnitario, 10000, 10000 - m);          // P = C / (1 − m)
  } else if (cfg.metodo === 'recargo') {
    const r = pctToBp(cfg.recargoPct ?? 0);
    if (r < 0) throw new ValidationError('El recargo no puede ser negativo.');
    sugerido = mulDivRound(costoUnitario, 10000 + r, 10000);          // P = C × (1 + r)
  } else {
    if (!entNoNeg(cfg.manualCentavos)) throw new ValidationError('El precio manual debe ser un importe válido (0 o mayor).');
    sugerido = cfg.manualCentavos;
  }
  const ajuste = cfg.ajusteCentavos ?? 0;
  if (!Number.isSafeInteger(ajuste)) throw new ValidationError('El ajuste manual debe ser un importe válido.');
  if (sugerido + ajuste < 0) throw new ValidationError('El ajuste manual deja el precio en negativo.');
  return { sugeridoCentavos: sugerido, ajusteCentavos: ajuste, unitarioCentavos: sugerido + ajuste };
}

/** Margen y recargo equivalentes (en pb) de un precio respecto del costo. Siempre se muestran ambos. */
export function equivalentes(precio, costo) {
  return {
    margenBp: precio > 0 ? divRound((precio - costo) * 10000, precio) : null,       // 1 − C/P
    recargoBp: costo > 0 ? divRound((precio - costo) * 10000, costo) : null          // P/C − 1
  };
}

// ------------------------------------------------------------------ Escalas por cantidad (documentacion/03 D.2)

export function validateEscala(t) {
  const e = [];
  if (!Number.isSafeInteger(t?.desdeCantidad) || t.desdeCantidad < 2) e.push('La escala debe empezar en 2 unidades o más.');
  if (!MODOS_ESCALA.includes(t?.modo)) e.push('El modo de la escala no es válido.');
  if (!TIPOS_DESCUENTO.includes(t?.tipo)) e.push('El tipo de descuento de la escala no es válido (porcentaje o monto).');
  else if (t.tipo === 'pct' && !(typeof t.valor === 'number' && t.valor > 0 && t.valor < 100)) e.push('El porcentaje de la escala debe estar entre 0 y 100 %.');
  else if (t.tipo === 'monto' && !(Number.isSafeInteger(t.valor) && t.valor > 0)) e.push('El monto de la escala debe ser mayor que cero.');
  return e;
}

/** Elige la escala que corresponde: si el producto tiene escalas propias manda ese conjunto; si no, las globales. */
export function elegirEscala(escalas = [], productId, cantidad) {
  const vigentes = escalas.filter((t) => !t.deletedAt);
  const propias = productId ? vigentes.filter((t) => t.productId === productId) : [];
  const universo = propias.length ? propias : vigentes.filter((t) => !t.productId);
  return universo.filter((t) => t.desdeCantidad <= cantidad).sort((a, b) => b.desdeCantidad - a.desdeCantidad)[0] || null;
}

const descuentoDe = (base, tipo, valor) => (tipo === 'pct' ? mulDivRound(base, pctToBp(valor), 10000) : Math.min(valor, base));

// ------------------------------------------------------------------ Línea de presupuesto

/**
 * Precio de una línea (documentacion/03 D, pasos 1 a 3). Modos de escala:
 *  - unitario:   el descuento se aplica al precio unitario.
 *  - subtotal:   el descuento se aplica al subtotal (precio unitario × cantidad).
 *  - componente: el descuento se aplica solo a la ganancia unitaria (precio − costo), no al costo.
 */
export function calcularLinea({ costo, precio, escala = null, redondeo = { modo: 'cercano', pasoCentavos: 1 } }) {
  const Q = costo.cantidad;
  const C = costo.unitarioCentavos;
  const paso = { modo: redondeo.modo, paso: redondeo.pasoCentavos || 1 };
  const base = precioBase(C, precio);
  const U = base.unitarioCentavos;

  let unitNeto = U; let descSubtotal = 0; let escalaAplicada = null;
  if (escala) {
    if (escala.modo === 'unitario') unitNeto = U - descuentoDe(U, escala.tipo, escala.valor);
    else if (escala.modo === 'componente') unitNeto = U - descuentoDe(Math.max(0, U - C), escala.tipo, escala.valor);
    else descSubtotal = descuentoDe(U * Q, escala.tipo, escala.valor);
    escalaAplicada = { id: escala.id ?? null, desdeCantidad: escala.desdeCantidad, modo: escala.modo, tipo: escala.tipo, valor: escala.valor };
  }
  const listaUnitario = roundToStep(U, paso);
  const unitFinal = roundToStep(unitNeto, paso);
  const subtotal = roundToStep(unitFinal * Q - descSubtotal, paso);
  const bruto = listaUnitario * Q;
  const efectivoUnit = divRound(subtotal, Q);
  const eq = equivalentes(efectivoUnit, C);
  const avisos = [];
  const bajoCosto = subtotal < costo.totalCentavos;
  if (bajoCosto) avisos.push('El precio queda por debajo del costo: confirmá que querés cotizar con pérdida.');
  return {
    sugeridoCentavos: base.sugeridoCentavos, ajusteCentavos: base.ajusteCentavos, listaUnitarioCentavos: listaUnitario,
    escala: escalaAplicada, precioUnitarioCentavos: unitFinal, precioEfectivoUnitarioCentavos: efectivoUnit,
    subtotalBrutoCentavos: bruto, descuentoCentavos: bruto - subtotal, subtotalCentavos: subtotal,
    costoTotalCentavos: costo.totalCentavos, gananciaCentavos: subtotal - costo.totalCentavos,
    margenEquivalenteBp: eq.margenBp, recargoEquivalenteBp: eq.recargoBp, bajoCosto, avisos
  };
}

// ------------------------------------------------------------------ Totales (documentacion/03 D, pasos 4 y 5)

/**
 * @param lineas resultados de calcularLinea (con costoTotalCentavos y subtotalCentavos)
 * @param o { descuentoGlobal:{tipo,valor}|null, ivaActivo:boolean, ivaPct:number, redondeo }
 */
export function calcularTotales(lineas, { descuentoGlobal = null, ivaActivo = false, ivaPct = 0, redondeo = { modo: 'cercano', pasoCentavos: 1 } } = {}) {
  const paso = { modo: redondeo.modo, paso: redondeo.pasoCentavos || 1 };
  const subtotal = lineas.reduce((a, l) => a + l.subtotalCentavos, 0);   // suma de subtotales ya redondeados
  const costo = lineas.reduce((a, l) => a + l.costoTotalCentavos, 0);
  let descuento = 0;
  if (descuentoGlobal && descuentoGlobal.valor) {
    if (!TIPOS_DESCUENTO.includes(descuentoGlobal.tipo)) throw new ValidationError('El tipo de descuento global no es válido.');
    descuento = roundToStep(descuentoDe(subtotal, descuentoGlobal.tipo, descuentoGlobal.valor), paso);
    descuento = Math.min(descuento, subtotal);
  }
  const neto = subtotal - descuento;
  let iva = 0;
  if (ivaActivo) {
    const bp = pctToBp(ivaPct);
    if (bp <= 0) throw new ValidationError('Con el IVA activado, indicá un porcentaje mayor que 0.');
    iva = mulDivRound(neto, bp, 10000);   // una sola vez, sobre el neto ya descontado
  }
  const total = neto + iva;
  const avisos = [];
  const bajoCosto = neto < costo;
  if (bajoCosto) avisos.push('El total sin IVA queda por debajo del costo total del presupuesto.');
  return { subtotalCentavos: subtotal, descuentoGlobalCentavos: descuento, netoCentavos: neto, ivaCentavos: iva, totalCentavos: total, costoTotalCentavos: costo, gananciaCentavos: neto - costo, bajoCosto, avisos };
}
