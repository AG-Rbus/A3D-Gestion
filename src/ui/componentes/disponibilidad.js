// Presentación del indicador de disponibilidad (ver services/availabilityService.js). El estado se dice con texto y símbolo, no solo con color.

import { h } from '../dom.js';
import { formatGrams } from '../../domain/money.js';

const INSIGNIA = {
  ok: ['ok', '✔ Alcanza'],
  justo: ['aviso', '⚠ Alcanza justo'],
  falta: ['error', '✖ Falta material'],
  sin_datos: ['aviso', '? Sin datos']
};
export const insignia = (estado, extra = {}) => { const [clase, texto] = INSIGNIA[estado] || INSIGNIA.sin_datos; return h('span', { class: `estado ${clase}`, ...extra }, texto); };

const num = (n) => String(Math.round(n * 100) / 100).replace('.', ',');
const cant = (l, v) => (l.unidad === 'g' ? formatGrams(v) : `${num(v / 1000)} ${l.unidad}`);

function textoLinea(l) {
  const base = `${l.etiqueta}: hacen falta ${cant(l, l.necesita)}; hay ${cant(l, l.hay)}`;
  if (l.estado === 'sin_datos') return `${l.etiqueta}: indicá el material y el color (o elegí una bobina) para verificar el stock.`;
  if (l.estado === 'falta') return `${base}. Faltan ${cant(l, l.faltante)}.`;
  if (l.estado === 'justo') return `${base}, pero ${cant(l, l.comprometido)} ya están comprometidos para otros pedidos: libres ${cant(l, l.libre)}, te faltarían ${cant(l, l.faltante)} si se fabrican todos.`;
  return `${base}${l.comprometido > 0 ? ` (libres ${cant(l, l.libre)} después de otros pedidos)` : ''}.`;
}

/** Lista de verificaciones de un resultado de disponibilidad (por ítem o de todo el presupuesto). */
export function listaDisponibilidad({ lineas, terminado = null, aFabricar = null }) {
  const filas = [];
  if (terminado) {
    const sale = Math.min(terminado.hay, terminado.necesita);
    filas.push(h('li', { class: 'disp-fila' }, h('span', { class: `estado ${terminado.hay >= terminado.necesita ? 'ok' : 'aviso'}` }, terminado.hay >= terminado.necesita ? '✔ En stock' : 'Stock parcial'),
      ` Producto terminado: hay ${terminado.hay} disponible${terminado.hay === 1 ? '' : 's'} para ${terminado.necesita} unidades.${aFabricar > 0 ? ` Se fabrican ${aFabricar}.` : ' Se entrega todo desde stock, sin fabricar.'}${sale > 0 && aFabricar > 0 ? ` (${sale} salen de stock)` : ''}`));
  }
  for (const l of lineas) filas.push(h('li', { class: 'disp-fila' }, insignia(l.estado), ' ', textoLinea(l)));
  return filas.length ? h('ul', { class: 'lista-simple' }, filas) : h('p', { class: 'meta' }, 'No hay materiales para verificar.');
}
