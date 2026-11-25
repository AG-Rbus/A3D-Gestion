// Reglas puras de recetas versionadas y de la estimación de costo unitario (documentacion/03, sección B).
// Material en centigramos, importes en centavos, cantidades de líneas en milésimas. Sin acceso a almacenamiento.

import { desdeSlicer } from './slicerRules.js';
import { ValidationError } from './errors.js';
import { mulDivRound, divRound, pctToBp } from './money.js';

export const TIPOS_LINEA = ['insumo', 'postprocesado', 'otro'];
export const APLICA_A = ['pieza', 'trabajo'];
export const TIPOS_IMPRESION = ['unico', 'multicolor'];
export const MAX_COLORES = 8;

/**
 * Colores de una versión como lista uniforme. Cada color lleva sus gramos de pieza (gramosCg), de soportes y purga (soporteCg)
 * y el total que consume por placa (totalCg). Las recetas multicolor anteriores guardaban un solo total de soportes: se le
 * asigna al primer color (como se calculaba hasta ahora); un solo color usa el soporte de la versión.
 */
export function coloresDeVersion(v) {
  const sop = v?.gramosSoporteCg || 0;
  if (v?.tipoImpresion === 'multicolor' && Array.isArray(v.colores) && v.colores.length) {
    const heredado = v.colores.every((c) => c.soporteCg === undefined || c.soporteCg === null);
    return v.colores.map((c, i) => {
      const soporteCg = heredado ? (i === 0 ? sop : 0) : (c.soporteCg || 0);
      return { indice: i + 1, etiqueta: `Color ${i + 1}`, color: String(c.color ?? '').trim(), gramosCg: c.gramosCg, soporteCg, totalCg: (c.gramosCg || 0) + soporteCg };
    });
  }
  const gramosCg = v?.gramosPlacaCg || 0;
  return [{ indice: 1, etiqueta: 'Color', color: String(v?.color ?? '').trim(), gramosCg, soporteCg: sop, totalCg: gramosCg + sop }];
}

const esNulo = (v) => v === null || v === undefined;
const entNoNeg = (v) => Number.isSafeInteger(v) && v >= 0;

export function versionVacia() {
  return {
    tipoImpresion: 'unico', colores: [],
    materialId: null, materialTipo: '', color: '', impresoraRecomendada: '', machineId: null,
    gramosPlacaCg: null, gramosSoporteCg: 0, mermaPct: null,
    minImpresionPlaca: null, minPreparacion: 0, minManualUnidad: 0, piezasPorPlaca: 1,
    potenciaW: null, usoMaquinaHoraCentavos: null, parametros: '', notas: ''
  };
}

export function lineaVacia() {
  return { tipo: 'insumo', descripcion: '', supplyId: null, cantidadMilli: 1000, unidad: 'u', costoUnitarioCentavos: 0, aplicaA: 'pieza' };
}

export function validateRecipe(r, otras = []) {
  const e = [];
  const nombre = String(r?.nombre ?? '').trim();
  if (!nombre) e.push('El nombre de la receta es obligatorio.');
  else if (nombre.length > 80) e.push('El nombre de la receta no puede superar los 80 caracteres.');
  else if (otras.some((o) => o.id !== r.id && !o.deletedAt && o.productId === r.productId && String(o.nombre).trim().toLowerCase() === nombre.toLowerCase())) e.push(`El producto ya tiene una receta llamada "${nombre}".`);
  if (!r?.productId) e.push('La receta necesita un producto.');
  return e;
}

export function validateVersion(v) {
  const e = [];
  if (!v || typeof v !== 'object') return ['La versión no es válida.'];
  const tipo = v.tipoImpresion ?? 'unico';
  if (!TIPOS_IMPRESION.includes(tipo)) e.push('El tipo de impresión debe ser "un solo color" o "multicolor".');
  if (tipo === 'multicolor') {
    const cs = Array.isArray(v.colores) ? v.colores : [];
    if (cs.length < 2 || cs.length > MAX_COLORES) e.push(`Una receta multicolor lleva entre 2 y ${MAX_COLORES} colores.`);
    cs.forEach((c, i) => { if (c?.soporteCg != null && !entNoNeg(c.soporteCg)) e.push(`Los soportes y la purga del color ${i + 1} deben ser 0 o mayores.`); });
    cs.forEach((c, i) => { if (!Number.isSafeInteger(c?.gramosCg) || c.gramosCg <= 0) e.push(`Los gramos del color ${i + 1} deben ser mayores que cero.`); else if (String(c.color ?? '').length > 40) e.push(`El nombre del color ${i + 1} no puede superar los 40 caracteres.`); });
    if (cs.length && cs.every((c) => Number.isSafeInteger(c?.gramosCg)) && v.gramosPlacaCg !== cs.reduce((a, c) => a + c.gramosCg, 0)) e.push('El total por placa debe ser la suma de los gramos de cada color.');
  } else if (!Number.isSafeInteger(v.gramosPlacaCg) || v.gramosPlacaCg <= 0) e.push('Los gramos de filamento por placa deben ser mayores que cero.');
  if (!esNulo(v.gramosSoporteCg) && !entNoNeg(v.gramosSoporteCg)) e.push('Los gramos de soportes/purga deben ser 0 o mayores.');
  if (!esNulo(v.mermaPct) && !(typeof v.mermaPct === 'number' && v.mermaPct >= 0 && v.mermaPct < 100)) e.push('La merma debe estar entre 0 y 100 %.');
  if (!Number.isSafeInteger(v.minImpresionPlaca) || v.minImpresionPlaca <= 0) e.push('El tiempo de impresión por placa debe ser mayor que cero (minutos).');
  if (!esNulo(v.minPreparacion) && !entNoNeg(v.minPreparacion)) e.push('La preparación debe ser un número entero de minutos (0 o mayor).');
  if (!esNulo(v.minManualUnidad) && !entNoNeg(v.minManualUnidad)) e.push('El trabajo manual por unidad debe ser un número entero de minutos (0 o mayor).');
  if (!Number.isSafeInteger(v.piezasPorPlaca) || v.piezasPorPlaca < 1) e.push('Las piezas por placa deben ser un entero de 1 o más.');
  if (!esNulo(v.potenciaW) && !entNoNeg(v.potenciaW)) e.push('La potencia debe ser un número entero de watts (0 o mayor).');
  if (!esNulo(v.usoMaquinaHoraCentavos) && !entNoNeg(v.usoMaquinaHoraCentavos)) e.push('La tarifa de uso de máquina debe ser un importe válido (0 o mayor).');
  return e;
}

export function validateLine(l) {
  const e = [];
  if (!l || typeof l !== 'object') return ['La línea no es válida.'];
  if (!TIPOS_LINEA.includes(l.tipo)) e.push('El tipo de línea no es válido.');
  if (!String(l.descripcion ?? '').trim()) e.push('La descripción de la línea es obligatoria.');
  if (!Number.isSafeInteger(l.cantidadMilli) || l.cantidadMilli <= 0) e.push('La cantidad de la línea debe ser mayor que cero.');
  if (!entNoNeg(l.costoUnitarioCentavos)) e.push('El costo unitario debe ser un importe válido (0 o mayor).');
  if (!APLICA_A.includes(l.aplicaA)) e.push('Indicá si la línea se aplica por pieza o por trabajo.');
  return e;
}

const assertar = (problemas, msg) => { if (problemas.length) throw new ValidationError(msg, problemas); };
export const assertValidRecipe = (r, otras) => assertar(validateRecipe(r, otras), 'La receta tiene errores.');
export const assertValidVersion = (v) => assertar(validateVersion(v), 'La versión tiene errores.');
export const assertValidLine = (l) => assertar(validateLine(l), 'La línea tiene errores.');

/** Subtotal de una línea para la cantidad Q de piezas del trabajo. */
export function costoLinea(l, cantidadPiezas) {
  const base = mulDivRound(l.cantidadMilli, l.costoUnitarioCentavos, 1000);
  return l.aplicaA === 'pieza' ? base * cantidadPiezas : base;
}

/**
 * Estimación del costo de fabricar Q piezas con una versión de receta. ES UNA ESTIMACIÓN (R-15): usa el costo de
 * referencia del material y las tarifas actuales; el presupuesto (Etapa 4) congela su propia instantánea.
 * No incluye costos indirectos, provisión por fallas ni desgaste calculado por máquina (Etapa 4 / tramo 3E).
 *
 * @param {object} p
 * @param {object} p.version @param {object[]} p.lineas @param {number} p.cantidad piezas pedidas (entero ≥ 1)
 * @param {{kwhCentavos:number,manoObraHoraCentavos:number,mermaPct:number}} p.tarifas
 * @param {{costoCentavos:number,pesoCg:number}|null} p.refMaterial costo de referencia del material (valor y peso de las bobinas)
 * @param {boolean} [p.ultimaPlacaCompleta=true]
 */
export function estimarCosto({ version, lineas = [], cantidad, tarifas, refMaterial, ultimaPlacaCompleta = true }) {
  if (!Number.isSafeInteger(cantidad) || cantidad < 1) throw new ValidationError('La cantidad debe ser un entero de 1 o más.');
  const avisos = [];
  const N = version.piezasPorPlaca;
  const placas = Math.ceil(cantidad / N);
  // Última placa parcial: completa (por defecto) o proporcional al contenido.
  const prop = (valor) => (ultimaPlacaCompleta ? valor * placas : mulDivRound(valor, cantidad, N));

  const gramosCg = prop(version.gramosPlacaCg);
  const soporteCg = prop(version.gramosSoporteCg || 0);
  const minImpresion = prop(version.minImpresionPlaca);

  const tieneRef = refMaterial && refMaterial.pesoCg > 0 && Number.isSafeInteger(refMaterial.costoCentavos);
  if (!tieneRef) avisos.push('No hay un costo de referencia para el material (cargá una bobina de ese material con su costo): el filamento se estima en $ 0.');
  const valorCg = (cg) => (tieneRef ? mulDivRound(cg, refMaterial.costoCentavos, refMaterial.pesoCg) : 0);

  const filamento = valorCg(gramosCg);
  const soportes = valorCg(soporteCg);
  const mermaPct = esNulo(version.mermaPct) ? (tarifas.mermaPct || 0) : version.mermaPct;
  const merma = mulDivRound(filamento + soportes, pctToBp(mermaPct), 10000);

  const potencia = version.potenciaW || 0;
  if (!potencia) avisos.push('Sin potencia de la impresora: no se estima electricidad.');
  if (potencia && !tarifas.kwhCentavos) avisos.push('La tarifa de electricidad está en $ 0 (Configuración).');
  const electricidad = mulDivRound(potencia * minImpresion, tarifas.kwhCentavos || 0, 60 * 1000);
  const usoMaquina = mulDivRound(minImpresion, version.usoMaquinaHoraCentavos || 0, 60);

  const minTrabajo = (version.minPreparacion || 0) + cantidad * (version.minManualUnidad || 0);
  if (minTrabajo && !tarifas.manoObraHoraCentavos) avisos.push('La tarifa de mano de obra está en $ 0 (Configuración).');
  // La preparación (una vez por trabajo) y el trabajo manual (por unidad) se muestran separados; la suma sale de un único redondeo.
  const manoObraTotal = mulDivRound(minTrabajo, tarifas.manoObraHoraCentavos || 0, 60);
  const preparacion = mulDivRound(version.minPreparacion || 0, tarifas.manoObraHoraCentavos || 0, 60);
  const manoObra = manoObraTotal - preparacion;

  const detalleLineas = lineas.map((l) => ({ id: l.id, tipo: l.tipo, descripcion: l.descripcion, importe: costoLinea(l, cantidad) }));
  const postprocesado = detalleLineas.filter((l) => l.tipo === 'postprocesado').reduce((a, l) => a + l.importe, 0);
  const insumos = detalleLineas.filter((l) => l.tipo !== 'postprocesado').reduce((a, l) => a + l.importe, 0);

  const total = filamento + soportes + merma + electricidad + usoMaquina + manoObra + preparacion + postprocesado + insumos;
  return {
    estimado: true, cantidad, placas, gramosTotalesCg: gramosCg + soporteCg, minutosImpresion: minImpresion,
    desglose: { filamento, soportes, merma, electricidad, usoMaquina, manoObra, preparacion, postprocesado, insumos },
    lineas: detalleLineas, totalCentavos: total, unitarioCentavos: divRound(total, cantidad), avisos
  };
}

/** Costo de referencia de un material a partir de sus bobinas: total pagado ÷ total de peso (promedio ponderado). */
export function referenciaDeBobinas(bobinas) {
  const con = bobinas.filter((s) => !s.deletedAt && s.estado !== 'descartada' && Number.isSafeInteger(s.costoCentavos) && s.pesoInicialCg > 0);
  if (!con.length) return null;
  return { costoCentavos: con.reduce((a, s) => a + s.costoCentavos, 0), pesoCg: con.reduce((a, s) => a + s.pesoInicialCg, 0), bobinas: con.length };
}

// ---------- Receta simplificada (ficha de producto) ----------
// La ficha carga por color Total y Pieza por placa, como los muestra el slicer; soportes = Total − Pieza.
// Un color → receta "unico"; dos o más → "multicolor" con soporte propio por color.

/** @param f { materialTipo, piezasPorPlaca, minImpresionPlaca, machineId?, colores:[{color?, totalCg, piezaCg}] } */
export function versionDesdeFicha(f) {
  const cols = (f.colores || []).map((c) => ({ color: String(c.color ?? '').trim(), ...desdeSlicer({ totalCg: c.totalCg, piezaCg: c.piezaCg }) }));
  const base = { materialTipo: String(f.materialTipo ?? '').trim(), piezasPorPlaca: f.piezasPorPlaca, minImpresionPlaca: f.minImpresionPlaca };
  if ('machineId' in f) base.machineId = f.machineId || null;
  if (cols.length > 1) return { ...base, tipoImpresion: 'multicolor', color: '', colores: cols.map((c) => ({ color: c.color, gramosCg: c.piezaCg, soporteCg: c.soporteCg })) };
  const c = cols[0] || { color: '', piezaCg: null, soporteCg: 0 };
  return { ...base, tipoImpresion: 'unico', colores: [], color: c.color, gramosPlacaCg: c.piezaCg, gramosSoporteCg: c.soporteCg };
}

/** Inversa: de una versión guardada a los campos de la ficha. */
export function fichaDesdeVersion(v) {
  return {
    materialTipo: v?.materialTipo || '', piezasPorPlaca: v?.piezasPorPlaca ?? 1, minImpresionPlaca: v?.minImpresionPlaca ?? null, machineId: v?.machineId || null,
    colores: coloresDeVersion(v).map((c) => ({ color: c.color, totalCg: (c.gramosCg || 0) + (c.soporteCg || 0), piezaCg: c.gramosCg || 0 }))
  };
}
