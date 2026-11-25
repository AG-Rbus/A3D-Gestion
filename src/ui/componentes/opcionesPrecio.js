// Costo y precio sugerido de un producto según la receta elegida (Un color / Multicolor) y sus adicionales.
// Todo sale de la receta vigente y de Configuración; el precio comercial sigue siendo un dato que se carga a mano.

import { h, poner } from '../dom.js';
import { formatARS } from '../../domain/money.js';

export const etiquetaReceta = (r) => {
  const v = r.vigente;
  const tipo = v?.tipoImpresion === 'multicolor' ? `Multicolor (${v.colores?.length || 0} colores)` : 'Un color';
  return `${tipo} · ${r.nombre}`;
};

/** Precio objeto según el método predeterminado de Configuración. */
export function precioPorDefecto(settings) {
  const p = settings.precios;
  return { metodo: p.metodoPredeterminado === 'recargo' ? 'recargo' : 'margen', margenPct: p.margenObjetivoPct, recargoPct: p.recargoPct, manualCentavos: null, ajusteCentavos: 0 };
}

/**
 * @param {number|null} cantidad  unidades a fabricar para el cálculo
 * @param {Set<number>|null} sinExtras  índices de adicionales (insumos por pieza) a excluir
 */
export async function calcularOpcion(app, receta, settings, cantidad = 1, sinExtras = null) {
  const en = await app.presupuestos.entradaDesdeReceta(receta.vigente.id, cantidad);
  if (sinExtras?.size) en.lineas = en.lineas.filter((_, i) => !sinExtras.has(i));
  const r = await app.presupuestos.previsualizarItem({ descripcion: receta.nombre, productId: null, entrada: en, precio: precioPorDefecto(settings) });
  return { costoUnitario: r.costo.unitarioCentavos, sugerido: r.linea.sugeridoCentavos, entrada: en };
}

/** Adicionales de la pieza: insumos de la receta que se aplican por pieza (con su índice en la lista de líneas). */
export async function adicionalesDe(app, receta) {
  const en = await app.presupuestos.entradaDesdeReceta(receta.vigente.id, 1);
  return en.lineas.map((l, i) => ({ ...l, indice: i })).filter((l) => l.tipo === 'insumo' && l.aplicaA === 'pieza');
}

/**
 * Costo y precio automáticos de un producto, desde su receta vigente (la primera activa).
 * Devuelve null si no hay receta. precioVentaCentavos = precio comercial manual si existe, si no el sugerido.
 */
export async function costoPrecioAutomatico(app, productId, { cantidad = 1 } = {}) {
  try {
    const [todas, settings, prod] = await Promise.all([app.recetas.listar(), app.settings.get(), app.productos.obtener ? app.productos.obtener(productId).catch(() => null) : null]);
    const receta = todas.find((r) => r.producto.id === productId && r.vigente && r.estado !== 'descontinuada');
    const comercial = prod?.producto?.precioComercialCentavos ?? prod?.precioComercialCentavos ?? null;
    if (!receta) return { costoCentavos: null, sugeridoCentavos: null, comercialCentavos: comercial, precioVentaCentavos: comercial, receta: null };
    const r = await calcularOpcion(app, receta, settings, cantidad);
    return { costoCentavos: r.costoUnitario, sugeridoCentavos: r.sugerido, comercialCentavos: comercial, precioVentaCentavos: comercial ?? r.sugerido, receta };
  } catch { return null; }
}

/** Panel para la ficha del producto. */
export async function panelOpcionesPrecio(app, { productId, precioComercialCentavos }) {
  const [todas, settings] = await Promise.all([app.recetas.listar(), app.settings.get()]);
  const recetas = todas.filter((r) => r.producto.id === productId && r.vigente && r.estado !== 'descontinuada');
  const cont = h('div', { id: 'opciones-precio' });
  if (!recetas.length) { poner(cont, h('p', { class: 'meta' }, 'Sin receta todavía: cargá una receta para calcular el costo y el precio sugerido.')); return cont; }
  const sel = h('select', { id: 'op-receta', 'aria-label': 'Opción de fabricación' }, recetas.map((r) => h('option', { value: r.id }, etiquetaReceta(r))));
  const cant = h('input', { id: 'op-cantidad', type: 'text', inputmode: 'numeric', value: '1', 'aria-label': 'Cantidad para el cálculo' });
  const extras = h('div', { id: 'op-extras', role: 'group', 'aria-label': 'Adicionales de la pieza' });
  const res = h('div', { id: 'op-resultado', 'aria-live': 'polite' });
  const excluidos = new Set();
  let actual = recetas[0]; let version = 0;

  async function pintarExtras() {
    excluidos.clear();
    const lista = await adicionalesDe(app, actual);
    poner(extras, lista.length ? h('p', { class: 'meta' }, 'Adicionales de la pieza (tildá los que lleva):') : null,
      ...lista.map((l) => {
        const c = h('input', { type: 'checkbox', checked: true, id: `op-extra-${l.indice}`, onchange: () => { if (c.checked) excluidos.delete(l.indice); else excluidos.add(l.indice); calcular(); } });
        return h('label', { class: 'casilla', for: `op-extra-${l.indice}` }, c, `${l.descripcion || 'Insumo'} (${formatARS(Math.round(l.costoUnitarioCentavos * l.cantidadMilli / 1000))} por pieza)`);
      }));
  }
  async function calcular() {
    const mi = ++version;
    const q = Math.max(1, parseInt(cant.value, 10) || 1);
    try {
      const r = await calcularOpcion(app, actual, settings, q, excluidos);
      if (mi !== version) return;
      const p = settings.precios;
      poner(res, h('table', { class: 'tabla', 'aria-label': 'costo y precio según la opción' }, h('tbody', null,
        h('tr', null, h('td', null, `Costo por unidad (fabricando ${q})`), h('td', { class: 'num', id: 'op-costo' }, formatARS(r.costoUnitario))),
        h('tr', null, h('td', null, `Precio sugerido (${p.metodoPredeterminado === 'recargo' ? `recargo ${String(p.recargoPct).replace('.', ',')} %` : `margen ${String(p.margenObjetivoPct).replace('.', ',')} %`})`), h('td', { class: 'num', id: 'op-sugerido' }, h('strong', null, formatARS(r.sugerido)))),
        h('tr', null, h('td', null, 'Precio comercial cargado'), h('td', { class: 'num' }, precioComercialCentavos == null ? '—' : formatARS(precioComercialCentavos))))));
    } catch (e) { if (mi === version) poner(res, h('p', { class: 'meta' }, `No se pudo calcular: ${e.message}`)); }
  }
  sel.addEventListener('change', async () => { actual = recetas.find((r) => r.id === sel.value); await pintarExtras(); calcular(); });
  cant.addEventListener('input', calcular);
  poner(cont, h('div', { class: 'rejilla' },
    h('div', { class: 'campo' }, h('label', { for: 'op-receta' }, 'Ver precio según'), sel),
    h('div', { class: 'campo' }, h('label', { for: 'op-cantidad' }, 'Cantidad'), cant)), extras, res);
  await pintarExtras(); await calcular();
  return cont;
}
