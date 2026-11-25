// Inventario: pestañas Insumos y Productos terminados (el libro de movimientos es el mismo que el de bobinas).
// Rutas: #/inventario/insumos, #/inventario/terminados

import { h, poner, toast, mensajeDeError, fechaHora } from '../dom.js';
import { crearTabla } from '../componentes/tabla.js';
import { dialogoForm } from '../componentes/dialogo.js';
import { parseAmountToCents, centsToInputString, formatARS } from '../../domain/money.js';
import { UNIDADES_INSUMO } from '../../domain/stockRules.js';
import { newId } from '../../domain/hash.js';

const ETQ_TIPO = {
  compra: 'Compra', consumo_produccion: 'Consumo', ajuste_inventario: 'Ajuste de inventario', merma: 'Merma', devolucion: 'Devolución',
  ingreso_terminado: 'Ingreso (producción)', entrega_venta: 'Entrega a cliente', devolucion_cliente: 'Devolución de cliente', reversion: 'Reversión', baja_descarte: 'Descarte', salida_obsequio: 'Regalo', salida_muestra: 'Muestra'
};
const milli = (x, n = 'La cantidad') => {
  const v = Number(String(x).trim().replace(/\./g, '').replace(',', '.'));
  if (!Number.isFinite(v)) throw new Error(`${n} no es un número válido.`);
  return Math.round(v * 1000);
};
const fmtMilli = (m) => `${(m / 1000).toLocaleString('es-AR', { maximumFractionDigits: 3 })}`;

/** Tabla con desplazamiento horizontal propio (no desborda la pantalla en el celular). */
const TBL = (attrs, ...hijos) => h('div', { class: 'tabla-scroll' }, h('table', { class: 'tabla', ...attrs }, ...hijos));

export function pestanas(activa) {
  const t = [['bobinas', 'Bobinas', '#/inventario'], ['insumos', 'Insumos', '#/inventario/insumos'], ['terminados', 'Terminados', '#/inventario/terminados']];
  return h('nav', { class: 'segmentado pestanas', 'aria-label': 'Secciones del inventario' }, t.map(([k, et, href]) => h('a', { href, 'aria-current': k === activa ? 'page' : false }, et)));
}

function tablaMovimientos(movs, formato) {
  if (!movs.length) return h('p', { class: 'meta' }, 'Sin movimientos.');
  return TBL({ 'aria-label': 'movimientos' }, h('thead', null, h('tr', null, ['Fecha', 'Tipo', 'Cantidad', 'Saldo', 'Motivo'].map((x, i) => h('th', { scope: 'col', class: i === 2 || i === 3 ? 'num' : '' }, x)))),
    h('tbody', null, movs.map((m) => h('tr', null, h('td', null, fechaHora(m.fecha)), h('td', null, ETQ_TIPO[m.tipo] || m.tipo), h('td', { class: 'num' }, `${m.cantidad > 0 ? '+' : ''}${formato(m.cantidad)}`), h('td', { class: 'num' }, formato(m.saldoResultante)), h('td', null, m.motivo)))));
}

// ---------------------------------------------------------------- Insumos
export async function insumos(app, cont) {
  const puede = app.sync.canEdit();
  let sel = null;
  const accion = async (fn, ok) => { try { await app.escribir(fn); toast(ok, 'ok'); await pintar(); } catch (e) { toast(mensajeDeError(e), 'error'); } };
  const val = (f) => (x) => { try { f(x); } catch (e) { return [e.message]; } };

  async function formInsumo(s) {
    const v = await dialogoForm({ titulo: s ? `Editar ${s.nombre}` : 'Nuevo insumo', textoOk: s ? 'Guardar' : 'Crear insumo',
      campos: [{ nombre: 'nombre', etiqueta: 'Nombre *', valor: s?.nombre, obligatorio: true }, { nombre: 'unidad', etiqueta: 'Unidad', tipo: 'select', valor: s?.unidad || 'u', opciones: UNIDADES_INSUMO.map((u) => [u, u]) },
        { nombre: 'costo', etiqueta: 'Costo por unidad ($)', valor: s ? centsToInputString(s.costoUnitarioCentavos) : '0,00', inputmode: 'decimal' },
        { nombre: 'minimo', etiqueta: 'Stock mínimo (alerta)', valor: s?.stockMinimoMilli != null ? fmtMilli(s.stockMinimoMilli) : '', inputmode: 'decimal' }, { nombre: 'proveedor', etiqueta: 'Proveedor', valor: s?.proveedor }, { nombre: 'ubicacion', etiqueta: 'Ubicación', valor: s?.ubicacion }],
      validar: val((x) => { parseAmountToCents(x.costo); if (x.minimo.trim()) milli(x.minimo, 'El mínimo'); }) });
    if (!v) return;
    const datos = { nombre: v.nombre, unidad: v.unidad, costoUnitarioCentavos: parseAmountToCents(v.costo), stockMinimoMilli: v.minimo.trim() ? milli(v.minimo) : null, proveedor: v.proveedor, ubicacion: v.ubicacion };
    await accion(() => (s ? app.stock.actualizarInsumo(s.id, datos) : app.stock.crearInsumo(datos, newId())), s ? 'Insumo actualizado.' : 'Insumo creado.');
  }
  async function compra(s) {
    const v = await dialogoForm({ titulo: `Compra · ${s.nombre}`, textoOk: 'Registrar compra', texto: `Stock actual: ${fmtMilli(s.stockMilli)} ${s.unidad}.`,
      campos: [{ nombre: 'cant', etiqueta: `Cantidad comprada (${s.unidad}) *`, inputmode: 'decimal', obligatorio: true }, { nombre: 'costo', etiqueta: 'Costo por unidad ($)', valor: centsToInputString(s.costoUnitarioCentavos), inputmode: 'decimal', ayuda: 'Actualiza el costo vigente del insumo.' }, { nombre: 'prov', etiqueta: 'Proveedor', valor: s.proveedor }],
      validar: val((x) => { if (milli(x.cant) <= 0) throw new Error('La cantidad debe ser mayor que cero.'); parseAmountToCents(x.costo); }) });
    if (v) await accion(() => app.stock.comprarInsumo(s.id, { cantidadMilli: milli(v.cant), costoUnitarioCentavos: parseAmountToCents(v.costo), proveedor: v.prov }, newId()), 'Compra registrada.');
  }
  async function consumo(s) {
    const v = await dialogoForm({ titulo: `Consumo · ${s.nombre}`, textoOk: 'Registrar consumo', texto: `Stock actual: ${fmtMilli(s.stockMilli)} ${s.unidad}. Si consumís más de lo registrado se pide un ajuste con motivo.`,
      campos: [{ nombre: 'cant', etiqueta: `Cantidad consumida (${s.unidad}) *`, inputmode: 'decimal', obligatorio: true }, { nombre: 'motivo', etiqueta: 'Motivo', valor: 'Consumo' }],
      validar: val((x) => { if (milli(x.cant) <= 0) throw new Error('La cantidad debe ser mayor que cero.'); }) });
    if (!v) return;
    const clave = newId(); const c = milli(v.cant);
    try { await app.escribir(() => app.stock.consumirInsumo(s.id, c, { motivo: v.motivo }, clave)); toast('Consumo registrado.', 'ok'); await pintar(); } catch (e) {
      if (e.codigo !== 'FALTANTE') { toast(mensajeDeError(e), 'error'); return; }
      const a = await dialogoForm({ titulo: 'Falta stock registrado', textoOk: 'Ajustar y registrar consumo', texto: [e.message, 'El ajuste y el consumo se guardan juntos y quedan en el historial.'], campos: [{ nombre: 'motivo', etiqueta: 'Motivo del ajuste *', obligatorio: true }] });
      if (a) await accion(() => app.stock.consumirInsumo(s.id, c, { motivo: v.motivo, ajuste: { motivo: a.motivo } }, clave), 'Ajuste y consumo registrados.');
    }
  }
  async function ajuste(s) {
    const v = await dialogoForm({ titulo: `Recuento · ${s.nombre}`, textoOk: 'Ajustar', texto: `Stock registrado: ${fmtMilli(s.stockMilli)} ${s.unidad}.`,
      campos: [{ nombre: 'cont', etiqueta: `Cantidad contada (${s.unidad}) *`, inputmode: 'decimal', obligatorio: true }, { nombre: 'motivo', etiqueta: 'Motivo *', obligatorio: true, valor: 'Recuento físico' }], validar: val((x) => { if (milli(x.cont) < 0) throw new Error('No puede ser negativo.'); }) });
    if (v) await accion(() => app.stock.ajustarInsumo(s.id, milli(v.cont), v.motivo, newId()), 'Ajuste registrado.');
  }

  async function pintar() {
    const [lista, res] = await Promise.all([app.stock.listarInsumos(), app.stock.resumenInsumos()]);
    const bajo = (s) => s.stockMinimoMilli != null && s.stockMilli <= s.stockMinimoMilli;
    const vacio = h('section', { class: 'tarjeta vacio' }, h('h2', null, 'Todavía no cargaste insumos'),
      h('p', null, 'Insumos son los materiales que no son filamento: imanes, tornillos, cajas, pintura, etc. Llevan stock, costo y alerta de mínimo.'),
      puede ? h('p', null, h('button', { type: 'button', class: 'primario', onclick: () => formInsumo(null) }, 'Cargar el primer insumo')) : null);
    const tarjeta = (t, v) => h('div', { class: 'tarjeta' }, h('div', { class: 'meta' }, t), h('div', { class: 'valor' }, v));
    const tabla = crearTabla({
      etiqueta: 'insumos', filas: lista, vacio, ordenInicial: 'nombre', textoBusqueda: (s) => `${s.nombre} ${s.proveedor} ${s.ubicacion}`,
      filtros: [{ clave: 'alerta', etiqueta: 'Alerta', opciones: [['bajo', 'Stock bajo']], coincide: (s) => bajo(s) }],
      columnas: [
        { clave: 'nombre', titulo: 'Insumo', render: (s) => h('button', { type: 'button', class: 'enlace', onclick: async () => { sel = s.id; await pintar(); } }, s.nombre) },
        { clave: 'unidad', titulo: 'Unidad' }, { clave: 'stock', titulo: 'Stock', num: true, valor: (s) => s.stockMilli, render: (s) => [fmtMilli(s.stockMilli), bajo(s) ? h('span', { class: 'estado aviso', style: 'margin-left:6px' }, 'Bajo') : null] },
        { clave: 'costo', titulo: 'Costo unit.', num: true, valor: (s) => s.costoUnitarioCentavos, render: (s) => formatARS(s.costoUnitarioCentavos) },
        { clave: 'min', titulo: 'Mínimo', num: true, valor: (s) => s.stockMinimoMilli ?? -1, render: (s) => (s.stockMinimoMilli == null ? '—' : fmtMilli(s.stockMinimoMilli)) },
        { clave: 'acc', titulo: '', sinOrden: true, render: (s) => (puede ? h('span', { class: 'acciones' }, h('button', { type: 'button', onclick: () => compra(s) }, 'Compra'), h('button', { type: 'button', onclick: () => consumo(s) }, 'Consumo'), h('button', { type: 'button', onclick: () => ajuste(s) }, 'Recuento'), h('button', { type: 'button', onclick: () => formInsumo(s) }, 'Editar')) : null) }
      ]
    });
    const elegido = lista.find((s) => s.id === sel);
    poner(cont, pestanas('insumos'),
      lista.length ? h('div', { class: 'rejilla resumen' }, tarjeta('Insumos', res.cantidad), tarjeta('Valor del stock', formatARS(res.valorCentavos)), tarjeta('Con stock bajo', res.bajos.length)) : null,
      lista.length && puede ? h('div', { class: 'acciones barra-superior' }, h('button', { type: 'button', class: 'primario', id: 'nuevo-insumo', onclick: () => formInsumo(null) }, 'Nuevo insumo')) : null,
      h('div', { class: lista.length ? 'tarjeta' : false }, tabla),
      elegido ? h('section', { class: 'tarjeta', id: 'mov-insumo' }, h('h2', null, `Movimientos · ${elegido.nombre}`), tablaMovimientos(await app.stock.movimientosInsumo(elegido.id), (c) => `${fmtMilli(c)} ${elegido.unidad}`)) : null);
  }
  await pintar();
}

// ---------------------------------------------------------------- Productos terminados
export async function terminados(app, cont) {
  const puede = app.sync.canEdit();
  let sel = null;
  const accion = async (fn, ok) => { try { await app.escribir(fn); toast(ok, 'ok'); await pintar(); } catch (e) { toast(mensajeDeError(e), 'error'); } };
  const entero = (x, n) => { const v = Number(String(x).trim()); if (!Number.isInteger(v)) throw new Error(`${n} debe ser un número entero.`); return v; };

  async function ingreso(f) {
    const productos = (await app.productos.listar()).filter((p) => p.activo !== false);
    const variantes = f ? [] : null;
    const v = await dialogoForm({ titulo: f ? `Ingreso · ${f.producto?.code}` : 'Ingresar productos terminados', textoOk: 'Registrar ingreso',
      texto: 'Para stock inicial o piezas fabricadas fuera de un trabajo. Las piezas de los trabajos cerrados ingresan solas.',
      campos: [...(f ? [] : [{ nombre: 'producto', etiqueta: 'Producto *', tipo: 'select', valor: productos[0]?.id ?? '', opciones: productos.map((p) => [p.id, `${p.code} · ${p.nombre}`]) }]),
        { nombre: 'cant', etiqueta: 'Cantidad *', inputmode: 'numeric', obligatorio: true }, { nombre: 'motivo', etiqueta: 'Motivo *', obligatorio: true, valor: 'Stock inicial' }],
      validar: (x) => { try { if (entero(x.cant, 'La cantidad') <= 0) return ['La cantidad debe ser mayor que cero.']; } catch (e) { return [e.message]; } } });
    if (!v) return;
    await accion(() => app.stock.ingresarTerminados({ productId: f ? f.productId : v.producto, variantId: f ? f.variantId : null, cantidad: Number(v.cant), motivo: v.motivo }, newId()), 'Ingreso registrado.');
  }
  async function contar(f) {
    const v = await dialogoForm({ titulo: `Recuento · ${f.producto?.code}`, textoOk: 'Ajustar', texto: `En mano: ${f.enMano} · reservado: ${f.reservado}.`,
      campos: [{ nombre: 'cont', etiqueta: 'Cantidad contada *', inputmode: 'numeric', obligatorio: true }, { nombre: 'motivo', etiqueta: 'Motivo *', obligatorio: true, valor: 'Recuento físico' }],
      validar: (x) => { try { if (entero(x.cont, 'La cantidad') < 0) return ['No puede ser negativa.']; } catch (e) { return [e.message]; } } });
    if (v) await accion(() => app.stock.ajustarTerminados({ productId: f.productId, variantId: f.variantId, contado: Number(v.cont), motivo: v.motivo }, newId()), 'Ajuste registrado.');
  }

  async function pintar() {
    const lista = await app.stock.listarTerminados();
    const bajo = (f) => f.producto?.stockMinimo != null && f.disponible <= f.producto.stockMinimo;
    const vacio = h('section', { class: 'tarjeta vacio' }, h('h2', null, 'No hay productos terminados en stock'),
      h('p', null, 'Las piezas buenas de cada trabajo cerrado ingresan acá automáticamente. Los pedidos confirmados reservan lo disponible, y las entregas lo descuentan.'),
      puede ? h('p', null, h('button', { type: 'button', class: 'primario', onclick: () => ingreso(null) }, 'Cargar stock inicial')) : null);
    const tabla = crearTabla({
      etiqueta: 'productos terminados', filas: lista, vacio, ordenInicial: 'producto', textoBusqueda: (f) => `${f.producto?.code} ${f.producto?.nombre}`,
      filtros: [{ clave: 'alerta', etiqueta: 'Alerta', opciones: [['bajo', 'Stock bajo']], coincide: (f) => bajo(f) }],
      columnas: [
        { clave: 'producto', titulo: 'Producto', valor: (f) => f.producto?.code ?? '', render: (f) => h('button', { type: 'button', class: 'enlace', onclick: async () => { sel = f; await pintar(); } }, `${f.producto?.code ?? '?'} · ${f.producto?.nombre ?? ''}${f.variante ? ` (${f.variante.nombre})` : ''}`) },
        { clave: 'enMano', titulo: 'En mano', num: true }, { clave: 'reservado', titulo: 'Reservado', num: true },
        { clave: 'disponible', titulo: 'Disponible', num: true, render: (f) => [f.disponible, bajo(f) ? h('span', { class: 'estado aviso', style: 'margin-left:6px' }, 'Bajo') : null] },
        { clave: 'acc', titulo: '', sinOrden: true, render: (f) => (puede ? h('span', { class: 'acciones' }, h('button', { type: 'button', onclick: () => ingreso(f) }, 'Ingreso'), h('button', { type: 'button', onclick: () => contar(f) }, 'Recuento')) : null) }
      ]
    });
    poner(cont, pestanas('terminados'),
      lista.length && puede ? h('div', { class: 'acciones barra-superior' }, h('button', { type: 'button', class: 'primario', id: 'ingresar-terminados', onclick: () => ingreso(null) }, 'Ingresar productos')) : null,
      h('div', { class: lista.length ? 'tarjeta' : false }, tabla),
      sel ? h('section', { class: 'tarjeta', id: 'mov-terminado' }, h('h2', null, `Movimientos · ${sel.producto?.code}`), tablaMovimientos(await app.stock.movimientosTerminado(sel.productId, sel.variantId), (c) => String(c))) : null);
  }
  await pintar();
}
