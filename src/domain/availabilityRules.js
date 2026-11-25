// Reglas puras de disponibilidad: compara lo que hace falta con lo que hay y con lo que ya está comprometido por otros pedidos.
// Estados: 'ok' (alcanza y está libre) · 'justo' (hay, pero parte está comprometida para otros pedidos) · 'falta' (no alcanza) · 'sin_datos'.

export const PESO_ESTADO = { ok: 0, sin_datos: 1, justo: 2, falta: 3 };
export const peorEstado = (estados) => estados.reduce((a, e) => (PESO_ESTADO[e] > PESO_ESTADO[a] ? e : a), 'ok');

/**
 * @param {number} necesita  lo que hace falta (en la unidad que sea: cg, milli, unidades)
 * @param {number} hay       existencia total
 * @param {number} comprometido  lo que ya reservaron o necesitan otros pedidos y trabajos
 */
export function estadoDisponibilidad(necesita, hay, comprometido = 0) {
  if (!(necesita > 0)) return { estado: 'ok', faltante: 0, libre: Math.max(0, hay - comprometido) };
  const libre = Math.max(0, hay - comprometido);
  if (hay < necesita) return { estado: 'falta', faltante: necesita - hay, libre };
  if (libre < necesita) return { estado: 'justo', faltante: necesita - libre, libre };
  return { estado: 'ok', faltante: 0, libre };
}
