// Reglas puras del catálogo comercial: disponibilidad, selección y validación de la configuración.

import { ValidationError } from './errors.js';

export const DISPONIBILIDAD = ['Disponible', 'Stock limitado', 'A pedido', 'Consultar'];
export const MODOS_SELECCION = ['todos', 'categorias', 'productos'];

export function configVacia() {
  return {
    nombre: '', titulo: '', subtitulo: '', textoIntro: '', textoCierre: '',
    seleccion: { modo: 'todos', categorias: [], productIds: [] },
    opciones: { mostrarPrecios: true, mostrarCodigos: true, mostrarStock: false, mostrarVariantes: true, mostrarDescripcion: true, mostrarDisponibilidad: true, incluirInactivos: false }
  };
}

/**
 * Disponibilidad comercial (documentacion/03):
 *  - Producto solo "a pedido": A pedido.
 *  - Con unidades disponibles: Disponible, o Stock limitado si llegó al mínimo del producto (o quedan 1–2 sin mínimo definido... solo con mínimo).
 *  - Sin unidades: A pedido si se fabrica a pedido ("ambos"); Consultar si el producto es solo de stock.
 */
export function disponibilidad(producto, disponible) {
  const modo = producto.modoVenta || 'ambos';
  if (modo === 'pedido') return 'A pedido';
  if (disponible > 0) return producto.stockMinimo != null && disponible <= producto.stockMinimo ? 'Stock limitado' : 'Disponible';
  return modo === 'ambos' ? 'A pedido' : 'Consultar';
}

export function validateConfig(c) {
  const e = [];
  if (!String(c?.nombre ?? '').trim()) e.push('Poné un nombre para identificar este catálogo.');
  else if (c.nombre.length > 80) e.push('El nombre no puede superar los 80 caracteres.');
  if (!MODOS_SELECCION.includes(c?.seleccion?.modo)) e.push('La forma de selección no es válida.');
  if (c?.seleccion?.modo === 'categorias' && !(c.seleccion.categorias || []).length) e.push('Elegí al menos una categoría.');
  if (c?.seleccion?.modo === 'productos' && !(c.seleccion.productIds || []).length) e.push('Elegí al menos un producto.');
  return e;
}

export function assertValidConfig(c) {
  const e = validateConfig(c);
  if (e.length) throw new ValidationError('El catálogo tiene errores.', e);
}

/** Texto de atributos de una variante: "Rojo · Grande". */
export function etiquetaVariante(v) {
  const a = v.atributos || {};
  return [a.color, a.tamano, a.material, a.terminacion].filter(Boolean).join(' · ') || v.codigo || 'Variante';
}

/** ¿El producto entra en el catálogo según la selección? */
export function entraEnSeleccion(p, seleccion, incluirInactivos = false) {
  if (p.deletedAt) return false;
  if (p.estado === 'discontinuado') return false;
  if (p.estado === 'inactivo' && !incluirInactivos) return false;
  if (seleccion.modo === 'categorias') return (seleccion.categorias || []).includes(p.categoria || '');
  if (seleccion.modo === 'productos') return (seleccion.productIds || []).includes(p.id);
  return true;
}
