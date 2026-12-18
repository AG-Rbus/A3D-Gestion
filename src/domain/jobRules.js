// Reglas puras de los trabajos de impresión (documentacion/02 sección 4, documentacion/03 sección C).

import { ValidationError } from './errors.js';
import { coloresDeVersion } from './recipeRules.js';

export const ESTADOS_TRABAJO = ['planificado', 'en_curso', 'cerrado', 'cancelado'];
export const RESULTADOS = ['ok', 'fallido', 'parcial'];
/** Qué pasó con lo producido: entra a stock, se perdió (falla), se regaló, fue muestra o fue una prueba/calibración. */
export const DESTINOS = ['stock', 'falla', 'regalo', 'muestra', 'prueba'];

/** Tipos de defecto para clasificar las piezas que salieron mal al cerrar un trabajo. */
export const DEFECTOS = [['despegue', 'Se despegó de la cama'], ['color', 'Color incorrecto o mezclado'], ['deformacion', 'Deformada (warping)'], ['capas', 'Capas separadas o falta de adherencia'],
  ['rebabas', 'Rebabas, hilos o mala superficie'], ['soportes', 'Soportes mal quitados o rotos'], ['medidas', 'Medidas fuera de tolerancia'], ['otro', 'Otro']];
export const ETIQUETA_DEFECTO = Object.fromEntries(DEFECTOS);

const CAMPOS_AJUSTE = ['piezasPorPlaca', 'gramosPlacaCg', 'gramosSoporteCg', 'minImpresionPlaca'];

/**
 * Parámetros de fabricación de un ítem cotizado (los que el presupuesto pudo cambiar respecto de la receta). null si no hay nada utilizable.
 * También guarda lo que se eligió de filamento: material, color y bobina de cada color (con `spools` se completan desde la bobina).
 * Lo cotizado manda sobre la receta: si no, al asociar un producto el trabajo tomaría otra bobina, otro color y otros gramos.
 */
export function ajustesDeEntrada(entrada, spools = []) {
  if (!entrada || !(entrada.piezasPorPlaca > 0) || !(entrada.gramosPlacaCg > 0) || !(entrada.minImpresionPlaca > 0)) return null;
  const aj = Object.fromEntries(CAMPOS_AJUSTE.map((k) => [k, entrada[k] ?? 0]));
  const def = Array.isArray(entrada.coloresDef) && entrada.coloresDef.length ? entrada.coloresDef : null;
  // Colores definidos en el presupuesto (cantidad y gramos de pieza/soporte de cada uno).
  if (def) aj.coloresDef = def.map((c) => ({ gramosCg: c.gramosCg || 0, soporteCg: c.soporteCg || 0 }));
  const ids = def ? def.map((c) => c.spoolId || null) : [entrada.spoolId || null];
  const bob = ids.map((id) => (id && spools.find((s) => s.id === id)) || null);
  if (ids.some(Boolean)) aj.spoolIds = ids;
  // Una bobina o un color elegido sin reparto por colores: la pieza se cotizó de un solo color.
  if (!def && (entrada.spoolId || String(entrada.color ?? '').trim())) aj.coloresDef = [{ gramosCg: entrada.gramosPlacaCg || 0, soporteCg: entrada.gramosSoporteCg || 0 }];
  const texto = (x) => String(x ?? '').trim();
  const colores = bob.map((b, i) => texto(b?.color) || (i === 0 && !def ? texto(entrada.color) : ''));
  if (colores.some(Boolean)) aj.colores = colores;
  const material = texto(entrada.materialTipo) || texto(bob.find(Boolean)?.material);
  if (material) aj.materialTipo = material;
  return aj;
}

/**
 * La versión de receta con los parámetros que se cotizaron: lo que figura en el presupuesto manda sobre la receta.
 * En multicolor los gramos por placa se reparten entre los colores en la misma proporción que tiene la receta.
 */
export function versionEfectiva(version, ajustes) {
  if (!version || !ajustes) return version;
  const ef = { ...version, ...Object.fromEntries(CAMPOS_AJUSTE.filter((k) => ajustes[k] != null).map((k) => [k, ajustes[k]])) };
  if (ajustes.materialTipo) ef.materialTipo = ajustes.materialTipo;
  const nombres = Array.isArray(ajustes.colores) ? ajustes.colores.map((c) => String(c ?? '').trim()) : null;
  if (nombres && version.tipoImpresion !== 'multicolor' && nombres[0]) ef.color = nombres[0];
  const def = Array.isArray(ajustes.coloresDef) && ajustes.coloresDef.length ? ajustes.coloresDef : null;
  if (def?.length === 1) {
    // El presupuesto usa una sola bobina: la pieza es de un color aunque la receta tenga varios.
    return { ...ef, tipoImpresion: 'unico', colores: [], color: nombres?.[0] || (version.tipoImpresion === 'multicolor' ? coloresDeVersion(version)[0]?.color || '' : version.color),
      gramosPlacaCg: def[0].gramosCg || ef.gramosPlacaCg, gramosSoporteCg: def[0].soporteCg ?? ef.gramosSoporteCg };
  }
  if (def && def.length > 1) {
    // El presupuesto define cuántos colores lleva la pieza y los gramos de cada uno (puede diferir de la receta).
    const base = coloresDeVersion(version);
    ef.tipoImpresion = 'multicolor';
    ef.colores = def.map((c, i) => ({ color: nombres?.[i] || base[i]?.color || '', gramosCg: c.gramosCg || 0, soporteCg: c.soporteCg || 0 }));
    ef.gramosPlacaCg = ef.colores.reduce((a, c) => a + c.gramosCg, 0);
    ef.gramosSoporteCg = ef.colores.reduce((a, c) => a + c.soporteCg, 0);
    return ef;
  }
  if (version.tipoImpresion === 'multicolor' && Array.isArray(version.colores) && version.colores.length) {
    const cols = coloresDeVersion(version);
    const sumaG = cols.reduce((a, c) => a + (c.gramosCg || 0), 0);
    const sumaS = cols.reduce((a, c) => a + (c.soporteCg || 0), 0);
    const fG = sumaG > 0 && ef.gramosPlacaCg > 0 ? ef.gramosPlacaCg / sumaG : 1;
    const sopEf = ef.gramosSoporteCg || 0;
    ef.colores = cols.map((c, i) => ({
      color: nombres?.[i] || c.color, gramosCg: Math.round((c.gramosCg || 0) * fG),
      // Soportes: se reparten como la receta; si la receta no tenía, van al primer color.
      soporteCg: sumaS > 0 ? Math.round((c.soporteCg || 0) * sopEf / sumaS) : (i === 0 ? sopEf : 0)
    }));
  }
  return ef;
}

/**
 * Reparto de un lote por color ("surtido"): [{ unidades, colores: [color de cada filamento de la receta] }].
 * Se escala a la cantidad actual del ítem conservando la proporción (método del resto mayor: la suma da exactamente el total).
 */
export function escalarReparto(reparto, total) {
  const lineas = (Array.isArray(reparto) ? reparto : []).map((l) => ({ unidades: Math.max(0, Math.round(l.unidades || 0)), colores: (l.colores || []).map((c) => String(c ?? '').trim()) }));
  const suma = lineas.reduce((a, l) => a + l.unidades, 0);
  if (!lineas.length || !(total >= 0)) return [];
  if (suma === total) return lineas;
  const cuotas = lineas.map((l) => (suma > 0 ? (l.unidades * total) / suma : total / lineas.length));
  const base = cuotas.map(Math.floor);
  let resto = total - base.reduce((a, b) => a + b, 0);
  [...cuotas.keys()].sort((a, b) => (cuotas[b] - base[b]) - (cuotas[a] - base[a]) || a - b).forEach((i) => { if (resto > 0) { base[i]++; resto--; } });
  return lineas.map((l, i) => ({ ...l, unidades: base[i] }));
}

/**
 * Qué falta fabricar de cada combinación de colores. `producidoPorIdx`: unidades ya hechas o en trabajos por línea (índice del reparto).
 * La suma del resultado es siempre `faltan`: si hubo reservas o fallas, el ajuste se reparte en proporción.
 */
export function repartoPendiente(reparto, cantidad, faltan, producidoPorIdx = {}) {
  const lineas = escalarReparto(reparto, cantidad);
  if (!lineas.length || !(faltan > 0)) return [];
  const resta = lineas.map((l, i) => Math.max(0, l.unidades - (producidoPorIdx[i] || 0)));
  const fuente = resta.reduce((a, b) => a + b, 0) > 0 ? resta : lineas.map((l) => l.unidades);
  const parte = escalarReparto(fuente.map((u, i) => ({ unidades: u, colores: lineas[i].colores })), faltan);
  return parte.map((l, idx) => ({ idx, unidades: l.unidades, colores: l.colores })).filter((l) => l.unidades > 0);
}

/** Resumen legible del reparto: "120 u. Rojo + Blanco · 80 u. Azul + Negro". */
export function describirReparto(reparto, total = null) {
  const l = total == null ? reparto : escalarReparto(reparto, total);
  return (l || []).map((x) => `${x.unidades} u. ${(x.colores || []).filter(Boolean).join(' + ') || 'sin color'}`).join(' · ');
}

/** Lo previsto para fabricar `piezas` con una versión de receta: placas = ⌈Q/N⌉, material y tiempo por placa completa. */
export function calcularPrevisto(version, piezas) {
  if (!Number.isSafeInteger(piezas) || piezas < 1) throw new ValidationError('Las piezas previstas deben ser un entero de 1 o más.');
  const placas = Math.ceil(piezas / version.piezasPorPlaca);
  return {
    placas,
    gramosPrevistosCg: placas * ((version.gramosPlacaCg || 0) + (version.gramosSoporteCg || 0)),
    minutosPrevistos: placas * version.minImpresionPlaca
  };
}

/**
 * Gramos previstos por color para `piezas` (placas completas). Los soportes/purga se suman al primer color,
 * que es donde el operario los carga por defecto; el consumo real se corrige al cerrar.
 */
export function previstoPorColor(version, piezas) {
  const { placas } = calcularPrevisto(version, piezas);
  return coloresDeVersion(version).map((c) => ({ ...c, gramosPrevistosCg: placas * c.totalCg }));
}

/** Valida los datos de cierre. Devuelve problemas en español (vacío si está bien). */
export function validateCierre(d) {
  const e = [];
  if (!RESULTADOS.includes(d?.resultado)) e.push('Indicá el resultado del trabajo (ok, parcial o fallido).');
  if (!Number.isSafeInteger(d?.piezasBuenas) || d.piezasBuenas < 0) e.push('Las piezas buenas deben ser un entero de 0 o más.');
  else if (d.resultado === 'ok' && d.piezasBuenas < 1) e.push('Un trabajo "ok" debe tener al menos una pieza buena.');
  if (!Number.isSafeInteger(d?.minutosReales) || d.minutosReales <= 0) e.push('Los minutos reales de impresión deben ser mayores que cero.');
  if (d?.minutosManuales != null && !(Number.isSafeInteger(d.minutosManuales) && d.minutosManuales >= 0)) e.push('Los minutos de trabajo manual deben ser 0 o más.');
  if ((d?.resultado === 'fallido' || d?.resultado === 'parcial') && !String(d?.motivoFalla ?? '').trim()) e.push('Indicá el motivo de la falla.');
  if (d?.piezasMalas != null && !(Number.isSafeInteger(d.piezasMalas) && d.piezasMalas >= 0)) e.push('Las piezas con falla deben ser un entero de 0 o más.');
  if (d?.defecto != null && d.defecto !== '' && !ETIQUETA_DEFECTO[d.defecto]) e.push('El tipo de defecto no es válido.');
  if ((d?.piezasMalas ?? 0) > 0 && !d?.defecto) e.push('Indicá el tipo de defecto de las piezas con falla.');
  if (d?.destino != null && !DESTINOS.includes(d.destino)) e.push('El destino de lo producido no es válido.');
  if (['regalo', 'muestra'].includes(d?.destino) && !String(d?.motivoFalla ?? '').trim()) e.push('Indicá el motivo del regalo o la muestra.');
  const cons = Array.isArray(d?.consumos) ? d.consumos : [];
  if (cons.length === 0 && d?.resultado !== 'fallido') e.push('Registrá el consumo de material (bobina y gramos).');
  const vistos = new Set();
  for (const c of cons) {
    if (!c.spoolId) e.push('Hay un consumo sin bobina.');
    else if (vistos.has(c.spoolId)) e.push('Una misma bobina aparece dos veces: sumá los gramos en una sola línea.');
    vistos.add(c.spoolId);
    if (!Number.isSafeInteger(c.gramosCg) || c.gramosCg <= 0) e.push('Los gramos consumidos deben ser mayores que cero.');
  }
  return e;
}

/**
 * Cómo se nombra un trabajo en las listas: el nombre que le puso la persona; si no tiene, lo que se vendió
 * (descripción del ítem del pedido, que distingue dos pedidos del mismo producto); si no, el producto.
 * El pedido y el cliente van en el detalle.
 */
export function tituloTrabajo(j) {
  const propio = String(j?.nombre ?? '').trim();
  const titulo = propio || j?.pedido?.descripcion || j?.producto?.nombre || 'Trabajo sin producto';
  const detalle = j?.pedido ? [j.pedido.numero, j.pedido.cliente].filter(Boolean).join(' · ') : '';
  return { titulo, detalle };
}
