// Insumos y otros costos de una pieza (imán, argolla, pintura, caja…): diálogo para agregar uno y lista con su costo.
// Lo usan la receta de la ficha de producto y la calculadora.

import { h, poner } from '../dom.js';
import { dialogoForm } from './dialogo.js';
import { campoInsumo } from './lineaInsumo.js';
import { formatARS, parseAmountToCents } from '../../domain/money.js';

/** Pide un insumo o costo. Devuelve la línea (formato de recipeLines) o null si se cancela. */
export async function pedirExtra(insumos) {
  const v = await dialogoForm({ titulo: 'Agregar insumo o costo', textoOk: 'Agregar', campos: [
    campoInsumo(insumos, ''),
    { nombre: 'tipo', etiqueta: 'Tipo', tipo: 'select', valor: 'insumo', opciones: [['insumo', 'Insumo'], ['postprocesado', 'Postprocesado'], ['otro', 'Otro costo']] },
    { nombre: 'descripcion', etiqueta: 'Descripción', obligatorio: true }, { nombre: 'cantidad', etiqueta: 'Cantidad', valor: '1', inputmode: 'decimal', obligatorio: true }, { nombre: 'unidad', etiqueta: 'Unidad', valor: 'u' },
    { nombre: 'costo', etiqueta: 'Costo por unidad ($)', inputmode: 'decimal', obligatorio: true }, { nombre: 'aplicaA', etiqueta: 'Se aplica', tipo: 'select', valor: 'pieza', opciones: [['pieza', 'Por cada pieza'], ['trabajo', 'Una vez por trabajo']] }],
    validar: (x) => { try { const n = Number(String(x.cantidad).replace(',', '.')); if (!(n > 0)) return ['La cantidad debe ser mayor que cero.']; parseAmountToCents(x.costo); return []; } catch (e) { return [e.message]; } } });
  if (!v) return null;
  return { tipo: v.tipo, descripcion: v.descripcion.trim(), supplyId: v.supplyId || null, cantidadMilli: Math.round(Number(String(v.cantidad).replace(',', '.')) * 1000), unidad: v.unidad || 'u', costoUnitarioCentavos: parseAmountToCents(v.costo), aplicaA: v.aplicaA };
}

/** Pinta la lista de extras en `cont` con botón para quitar y para agregar. `alCambiar` se llama tras cada cambio. */
export function listaExtras(cont, lineas, { insumos, ro = false, idAgregar, alCambiar }) {
  const pintar = () => poner(cont, h('div', { class: 'lista-enlaces' },
    lineas.map((l, i) => h('div', { class: 'entre', style: 'padding:12px 14px;border-bottom:1px solid var(--borde)' },
      h('div', null, h('div', { style: 'font-weight:600' }, l.descripcion), h('div', { class: 'chico suave' }, `${String(l.cantidadMilli / 1000).replace('.', ',')} ${l.unidad || 'u'} ${l.aplicaA === 'pieza' ? 'por pieza' : 'por trabajo'}${l.supplyId ? ' · descuenta del inventario' : ''}`)),
      h('div', { class: 'fila' }, h('span', null, formatARS(Math.round(l.costoUnitarioCentavos * l.cantidadMilli / 1000))),
        ro ? null : h('button', { type: 'button', 'aria-label': `Quitar ${l.descripcion}`, onclick: () => { lineas.splice(i, 1); pintar(); alCambiar(); } }, '✕')))),
    ro ? null : h('button', { type: 'button', id: idAgregar, style: 'color:var(--primario);font-weight:600;justify-content:flex-start', onclick: async () => { const l = await pedirExtra(insumos); if (l) { lineas.push(l); pintar(); alCambiar(); } } }, '+ Insumo o costo (imán, argolla, pintura, caja…)')));
  pintar();
}
