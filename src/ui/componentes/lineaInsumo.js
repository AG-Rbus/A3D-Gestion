// Selector de insumo del inventario para los formularios de líneas de costo (receta y presupuesto).

import { centsToInputString } from '../../domain/money.js';

const num = (milli) => String(Math.round(milli) / 1000).replace('.', ',');

/**
 * Campo "Insumo del inventario". Al elegir uno completa descripción, unidad y costo (editables).
 * @param insumos lista de supplies; @param actual id vinculado; @param vinculante true en la receta (descuenta stock), false en el presupuesto (solo copia los datos)
 */
export function campoInsumo(insumos, actual = '', { vinculante = true } = {}) {
  const por = new Map(insumos.map((s) => [s.id, s]));
  return {
    nombre: 'supplyId', tipo: 'select', valor: por.has(actual) ? actual : '',
    etiqueta: vinculante ? 'Insumo del inventario' : 'Tomar los datos de un insumo del inventario',
    ayuda: vinculante ? 'Si elegís uno, al cerrar un trabajo se descuenta de su stock y el indicador de disponibilidad verifica que alcance. Sin insumo elegido es solo un costo.'
      : 'Solo completa descripción, unidad y costo. Para que descuente stock, agregalo en la receta del producto.',
    opciones: [['', insumos.length ? '— Ninguno (solo costo) —' : '— No hay insumos cargados (Inventario › Insumos) —'], ...insumos.map((s) => [s.id, `${s.nombre} · stock ${num(s.stockMilli ?? 0)} ${s.unidad || 'u'}`])],
    alCambiar: (valor, refs) => {
      const s = por.get(valor); if (!s) return;
      refs.tipo.value = 'insumo'; refs.descripcion.value = s.nombre; refs.unidad.value = s.unidad || 'u';
      if (s.costoUnitarioCentavos > 0) refs.costo.value = centsToInputString(s.costoUnitarioCentavos);
    }
  };
}
