// Pedidos y ventas: lista, alta manual, detalle con estados, reservas, producción, entregas, pagos y rentabilidad.
// Rutas: #/pedidos, #/pedidos/nuevo, #/pedidos/<id>

import { h, poner, toast, confirmar, mensajeDeError } from '../dom.js';
import { crearTabla } from '../componentes/tabla.js';
import { dialogoForm } from '../componentes/dialogo.js';
import { parseAmountToCents, formatARS } from '../../domain/money.js';
import { ESTADOS_PEDIDO, ETIQUETA_ESTADO, TRANSICIONES, ESTADOS_EDITABLES, ESTADOS_ENTREGABLES, saldoPedido } from '../../domain/orderRules.js';
import { newId } from '../../domain/hash.js';
import { descargarRecibo } from '../recibo.js';
import { costoPrecioAutomatico } from '../componentes/opcionesPrecio.js';
import { formatGrams } from '../../domain/money.js';

const CLS = { borrador: '', presupuestado: '', confirmado: 'ok', pendiente_materiales: 'aviso', en_produccion: 'ok', control_calidad: 'ok', terminado: 'ok', pendiente_entrega: 'ok', entregado: 'ok', cancelado: 'error' };
const fechaCorta = (f) => (f ? f.split('-').reverse().join('/') : '—');
const pct = (bp) => (bp == null ? '—' : `${(bp / 100).toFixed(2).replace('.', ',')} %`);
const badge = (e) => h('span', { class: `estado ${CLS[e]}` }, ETIQUETA_ESTADO[e]);

/** Tabla con desplazamiento horizontal propio (no desborda la pantalla en el celular). */
const TBL = (attrs, ...hijos) => h('div', { class: 'tabla-scroll' }, h('table', { class: 'tabla', ...attrs }, ...hijos));

export default async function pedidos(app, cont, { partes = [] } = {}) {
  const [id] = partes;
  if (!id) return lista(app, cont);
  if (id === 'nuevo') return nuevo(app, cont);
  return detalle(app, cont, id);
}

async function lista(app, cont) {
  const filas = await app.pedidos.listar();
  const puede = app.sync.canEdit();
  const vacio = h('section', { class: 'tarjeta vacio' },
    h('h2', null, 'Todavía no hay pedidos'),
    h('p', null, 'Los pedidos nacen al aceptar un presupuesto (botón «Convertir en pedido») o se cargan a mano. Desde acá seguís la producción, las entregas y los cobros.'),
    puede ? h('p', null, h('a', { class: 'boton primario', href: '#/pedidos/nuevo' }, 'Crear un pedido'), ' ', h('a', { class: 'boton', href: '#/presupuestos' }, 'Ir a presupuestos')) : null);
  const tabla = crearTabla({
    etiqueta: 'pedidos', filas, vacio, ordenInicial: 'numero', textoBusqueda: (f) => `${f.numero} ${f.cliente?.nombre ?? ''}`,
    filtros: [{ clave: 'estado', etiqueta: 'Estado', opciones: ESTADOS_PEDIDO.map((e) => [e, ETIQUETA_ESTADO[e]]), coincide: (f, v) => f.estado === v }],
    columnas: [
      { clave: 'numero', titulo: 'N.º', render: (f) => h('a', { href: `#/pedidos/${f.id}` }, f.numero) },
      { clave: 'cliente', titulo: 'Cliente', valor: (f) => f.cliente?.nombre ?? '', render: (f) => f.cliente?.nombre || '—' },
      { clave: 'fecha', titulo: 'Fecha', render: (f) => fechaCorta(f.fecha) },
      { clave: 'entrega', titulo: 'Entrega prevista', valor: (f) => f.fechaEntregaPrevista || '', render: (f) => fechaCorta(f.fechaEntregaPrevista) },
      { clave: 'estado', titulo: 'Estado', valor: (f) => f.estado, render: (f) => badge(f.estado) },
      { clave: 'total', titulo: 'Total', num: true, valor: (f) => f.totales.totalCentavos, render: (f) => formatARS(f.totales.totalCentavos) },
      { clave: 'saldo', titulo: 'Saldo', num: true, valor: (f) => f.saldoCentavos, render: (f) => (f.estado === 'cancelado' ? '—' : formatARS(f.saldoCentavos)) }
    ]
  });
  poner(cont, filas.length && puede ? h('div', { class: 'acciones barra-superior' }, h('a', { class: 'boton primario', href: '#/pedidos/nuevo' }, 'Nuevo pedido')) : null,
    h('div', { class: filas.length ? 'tarjeta' : false }, tabla));
}

async function nuevo(app, cont) {
  const clientes = await app.clientes.listar();
  const clave = newId();
  const errores = h('div', { 'aria-live': 'assertive' });
  const sel = h('select', { id: 'ped-cliente' }, h('option', { value: '' }, '— elegir luego —'), clientes.map((c) => h('option', { value: c.id }, `${c.codigo} · ${c.nombre}`)));
  const fecha = h('input', { id: 'ped-entrega', type: 'date' });
  const notas = h('textarea', { id: 'ped-notas' });
  const form = h('form', { onsubmit: async (ev) => {
    ev.preventDefault();
    try { const o = await app.escribir(() => app.pedidos.crear({ customerId: sel.value || null, fechaEntregaPrevista: fecha.value || null, notas: notas.value }, clave)); location.hash = `#/pedidos/${o.id}`; } catch (e) { errores.replaceChildren(h('p', { class: 'lista-errores' }, mensajeDeError(e))); }
  } }, h('div', { class: 'rejilla' }, h('div', { class: 'campo' }, h('label', { for: 'ped-cliente' }, 'Cliente'), sel, h('a', { href: '#/clientes/nuevo' }, 'Crear cliente nuevo')),
    h('div', { class: 'campo' }, h('label', { for: 'ped-entrega' }, 'Fecha de entrega prevista'), fecha), h('div', { class: 'campo' }, h('label', { for: 'ped-notas' }, 'Notas'), notas)),
  errores, h('div', { class: 'acciones' }, h('button', { type: 'submit', class: 'primario' }, 'Crear pedido'), h('a', { class: 'boton', href: '#/pedidos' }, 'Volver')));
  poner(cont, h('section', { class: 'tarjeta' }, h('h2', null, 'Nuevo pedido'), form));
}

async function detalle(app, cont, id) {
  let d;
  try { d = await app.pedidos.obtener(id); } catch (e) { poner(cont, h('section', { class: 'tarjeta' }, h('p', { class: 'lista-errores' }, e.message), h('a', { href: '#/pedidos' }, 'Volver'))); return; }
  const o = d.pedido;
  const puede = app.sync.canEdit();
  const refrescar = () => detalle(app, cont, id);
  const accion = async (fn, ok) => { try { const r = await app.escribir(fn); if (ok) toast(typeof ok === 'function' ? ok(r) : ok, 'ok'); await refrescar(); } catch (e) { toast(mensajeDeError(e), 'error'); } };
  const editable = puede && ESTADOS_EDITABLES.includes(o.estado) && !o.quoteId;
  const num = (x, n) => { const v = Number(String(x).trim().replace(',', '.')); if (!Number.isFinite(v)) throw new Error(`"${n}" no es un número válido.`); return v; };

  // ---- acciones de estado
  const cambiar = async (nuevoEstado) => {
    let motivo = '';
    if (nuevoEstado === 'cancelado') {
      const v = await dialogoForm({ titulo: `Cancelar ${o.numero}`, textoOk: 'Cancelar pedido', peligro: true, obligatorios: true,
        texto: ['Se liberan las reservas de stock. Los consumos de material ya hechos NO se revierten.', d.cobradoNetoCentavos > 0 ? `Hay ${formatARS(d.cobradoNetoCentavos)} cobrados: registrá el reembolso si corresponde.` : ''].filter(Boolean),
        campos: [{ nombre: 'motivo', etiqueta: 'Motivo *', obligatorio: true }] });
      if (!v) return; motivo = v.motivo;
    }
    await accion(() => app.pedidos.cambiarEstado(id, nuevoEstado, { motivo }, newId()), `Pedido ${ETIQUETA_ESTADO[nuevoEstado].toLowerCase()}.`);
  };
  const medios = (await app.settings.get()).mediosPago;
  const siguientes = (TRANSICIONES[o.estado] || []).filter((e) => e !== 'entregado' && e !== 'cancelado');
  const botonesEstado = puede ? [
    ...siguientes.map((e) => h('button', { type: 'button', class: e === 'confirmado' ? 'primario' : '', onclick: () => cambiar(e) }, `→ ${ETIQUETA_ESTADO[e]}`)),
    ESTADOS_ENTREGABLES.includes(o.estado) ? h('button', { type: 'button', class: 'primario', onclick: entregar }, 'Registrar entrega') : null,
    d.items.some((i) => i.entregado - i.devuelto > 0) ? h('button', { type: 'button', id: 'registrar-devolucion', onclick: devolver }, 'Registrar devolución') : null,
    (TRANSICIONES[o.estado] || []).includes('cancelado') ? h('button', { type: 'button', class: 'peligro', onclick: () => cambiar('cancelado') }, 'Cancelar pedido') : null
  ] : [];

  async function devolver() {
    const ent = d.items.filter((i) => i.entregado - i.devuelto > 0);
    const v = await dialogoForm({ titulo: `Devolución de ${o.numero}`, textoOk: 'Registrar devolución',
      texto: 'Registra piezas que el cliente devuelve después de la entrega. La entrega original no se borra. Si las piezas están en buen estado, vuelven al stock.',
      campos: [...ent.map((i) => ({ nombre: `d_${i.id}`, etiqueta: `${i.descripcion} (entregado y no devuelto: ${i.entregado - i.devuelto})`, valor: '0', inputmode: 'numeric' })),
        { nombre: 'motivo', etiqueta: 'Motivo', tipo: 'textarea', obligatorio: true },
        { nombre: 'reingreso', etiqueta: '¿Reingresan al stock?', tipo: 'select', valor: 'si', opciones: [['si', 'Sí, están en buen estado'], ['no', 'No (rotas o descartadas)']] },
        { nombre: 'reembolso', etiqueta: 'Reembolso al cliente ($, opcional)', inputmode: 'decimal' },
        { nombre: 'medio', etiqueta: 'Medio del reembolso', tipo: 'select', valor: 'Efectivo', opciones: (medios || []).map((x) => [x, x]) }],
      validar: (x) => { try { if (String(x.reembolso || '').trim()) parseAmountToCents(x.reembolso); return []; } catch (e) { return [e.message]; } } });
    if (!v) return;
    await accion(() => app.pedidos.registrarDevolucion(id, {
      items: ent.map((i) => ({ orderItemId: i.id, cantidad: Number(v[`d_${i.id}`] || 0) })), motivo: v.motivo, reingresaStock: v.reingreso === 'si',
      reembolsoCentavos: String(v.reembolso || '').trim() ? parseAmountToCents(v.reembolso) : 0, medio: v.medio }, newId()), 'Devolución registrada.');
  }

  async function entregar() {
    const pend = d.items.filter((i) => i.porEntregar > 0);
    const v = await dialogoForm({ titulo: `Entrega de ${o.numero}`, textoOk: 'Registrar entrega', texto: 'Indicá cuántas unidades se entregan ahora. Descuenta el stock de productos terminados.',
      campos: [...pend.map((i) => ({ nombre: `q_${i.id}`, etiqueta: `${i.descripcion} (por entregar: ${i.porEntregar})`, valor: String(i.porEntregar), inputmode: 'numeric' })), { nombre: 'obs', etiqueta: 'Observaciones' }],
      validar: (x) => { try { pend.forEach((i) => { const n = num(x[`q_${i.id}`] || '0', i.descripcion); if (!Number.isInteger(n) || n < 0) throw new Error(`Cantidad inválida en "${i.descripcion}".`); }); } catch (e) { return [e.message]; } } });
    if (!v) return;
    await accion(() => app.pedidos.entregar(id, { items: pend.map((i) => ({ orderItemId: i.id, cantidad: Number(v[`q_${i.id}`] || 0) })), observaciones: v.obs }, newId()), (r) => (r.completo ? 'Pedido entregado.' : 'Entrega parcial registrada.'));
  }

  // ---- ítems
  async function agregarItem() {
    const productos = (await app.productos.listar()).filter((p) => p.activo !== false);
    const v = await dialogoForm({ titulo: 'Agregar ítem', textoOk: 'Agregar',
      campos: [{ nombre: 'producto', etiqueta: 'Producto (opcional)', tipo: 'select', valor: '', alCambiar: async (pid, refs) => { if (!pid) return; const p = productos.find((x) => x.id === pid); if (p && !refs.descripcion.value.trim()) refs.descripcion.value = p.nombre; const a = await costoPrecioAutomatico(app, pid); if (!a) return; if (a.precioVentaCentavos != null && !refs.precio.value.trim()) refs.precio.value = (a.precioVentaCentavos / 100).toFixed(2).replace('.', ','); if (a.costoCentavos != null) refs.costo.value = (a.costoCentavos / 100).toFixed(2).replace('.', ','); }, opciones: [['', '— ítem libre —'], ...productos.map((p) => [p.id, `${p.code} · ${p.nombre}`])], ayuda: 'Con producto, el pedido usa y reserva su stock.' },
        { nombre: 'descripcion', etiqueta: 'Descripción *', obligatorio: true }, { nombre: 'cantidad', etiqueta: 'Cantidad *', valor: '1', inputmode: 'numeric' },
        { nombre: 'precio', etiqueta: 'Precio unitario ($) *', inputmode: 'decimal', obligatorio: true }, { nombre: 'costo', etiqueta: 'Costo unitario estimado ($)', inputmode: 'decimal', ayuda: 'Se completa solo con la receta vigente; si lo dejás vacío igual se calcula. Para un regalo poné precio 0 y la pérdida se ve en Estadísticas.' }],
      validar: (x) => { try { parseAmountToCents(x.precio); if (x.costo.trim()) parseAmountToCents(x.costo); if (!Number.isInteger(num(x.cantidad, 'Cantidad'))) return ['La cantidad debe ser entera.']; } catch (e) { return [e.message]; } } });
    if (!v) return;
    const p = productos.find((x) => x.id === v.producto);
    if (v.producto && !v.costo.trim()) { const a = await costoPrecioAutomatico(app, v.producto); if (a?.costoCentavos != null) v.costo = (a.costoCentavos / 100).toFixed(2).replace('.', ','); }
    await accion(() => app.pedidos.agregarItem(id, { productId: v.producto || null, descripcion: v.descripcion || p?.nombre, cantidad: Number(v.cantidad), precioUnitarioCentavos: parseAmountToCents(v.precio), costoUnitarioEstimadoCentavos: v.costo.trim() ? parseAmountToCents(v.costo) : null }, newId()), 'Ítem agregado.');
  }
  // Ítem «libre»: asociarle un producto para fabricarlo con su receta (no cambia importes).
  async function asociarProducto(i) {
    const productos = (await app.productos.listar()).filter((p) => !p.sistema && p.estado !== 'discontinuado');
    const v = await dialogoForm({ titulo: 'Asociar producto', textoOk: 'Asociar',
      texto: `"${i.descripcion}" no tiene producto: sin producto no hay receta para planificar la producción. Elegí cuál es; la descripción, la cantidad y los importes no cambian.`,
      campos: [{ nombre: 'producto', etiqueta: 'Producto', tipo: 'select', valor: '', obligatorio: true, opciones: [['', '— elegir —'], ...productos.map((p) => [p.id, `${p.code} · ${p.nombre}`])] }],
      validar: (x) => (x.producto ? [] : ['Elegí un producto.']) });
    if (!v) return;
    await accion(() => app.pedidos.asociarProducto(i.id, v.producto, newId()), 'Producto asociado: ya podés planificar la producción.');
  }
  const activoProd = !['borrador', 'presupuestado', 'entregado', 'cancelado'].includes(o.estado);
  const tablaItems = TBL({ 'aria-label': 'ítems del pedido' },
    h('thead', null, h('tr', null, ['Descripción', 'Cant.', 'Precio unit.', 'Subtotal', 'Reservado', 'Entregado', 'Falta fabricar', 'Trabajos', ''].map((t, i) => h('th', { scope: 'col' }, t)))),
    h('tbody', null, d.items.map((i) => h('tr', null,
      h('th', { scope: 'row' }, i.descripcion, i.productId ? '' : h('span', { class: 'meta' }, ' (libre)')),
      h('td', { class: 'num' }, i.cantidad), h('td', { class: 'num' }, formatARS(i.precioUnitarioCentavos)), h('td', { class: 'num' }, formatARS(i.subtotalCentavos)),
      h('td', { class: 'num' }, i.productId ? i.reservado : '—'), h('td', { class: 'num' }, i.entregado), h('td', { class: 'num' }, activoProd && i.productId ? i.faltaFabricar : '—'),
      h('td', null, i.trabajos.map((j) => h('a', { href: `#/trabajos/${j.id}`, style: 'margin-right:6px' }, j.numero))),
      h('td', null, h('span', { class: 'acciones' },
        puede && !i.productId && !['entregado', 'cancelado'].includes(o.estado) ? h('button', { type: 'button', class: 'primario', 'data-asociar': i.id, onclick: () => asociarProducto(i) }, 'Asociar producto') : null,
        puede && activoProd && i.productId && i.faltaFabricar > 0 ? h('button', { type: 'button', onclick: () => accion(() => app.pedidos.planificarTrabajo(i.id, newId()), (j) => (j.creados?.length > 1 ? `${j.creados.length} trabajos planificados (uno por combinación de colores): ${j.creados.map((x) => x.numero).join(', ')}.` : `Trabajo ${j.numero} planificado para ${j.piezasPrevistas} piezas.`)) }, 'Planificar producción') : null,
        editable ? h('button', { type: 'button', onclick: async () => { if (await confirmar({ titulo: 'Quitar ítem', mensaje: `¿Quitar "${i.descripcion}"?`, textoOk: 'Quitar', peligro: true })) accion(() => app.pedidos.eliminarItem(i.id), 'Ítem quitado.'); } }, 'Quitar') : null))))));
  const t = o.totales;
  const filaT = (a, b, extra = {}) => h('tr', null, h('th', { scope: 'row' }, a), h('td', { class: 'num', ...extra }, b));

  // ---- pagos
  async function pago(tipo) {
    const medios = (await app.settings.get()).mediosPago;
    const v = await dialogoForm({ titulo: tipo === 'cobro' ? `Registrar cobro · ${o.numero}` : `Registrar reembolso · ${o.numero}`, textoOk: 'Registrar',
      texto: tipo === 'cobro' ? `Saldo pendiente: ${formatARS(d.saldoCentavos)}.` : `Cobrado neto: ${formatARS(d.cobradoNetoCentavos)}.`,
      campos: [{ nombre: 'importe', etiqueta: 'Importe ($) *', inputmode: 'decimal', obligatorio: true, valor: tipo === 'cobro' && d.saldoCentavos > 0 ? (d.saldoCentavos / 100).toFixed(2).replace('.', ',') : '' },
        { nombre: 'medio', etiqueta: 'Medio de pago *', tipo: 'select', valor: medios[0], opciones: medios.map((m) => [m, m]) }, { nombre: 'ref', etiqueta: 'Referencia (n.º de operación, etc.)' },
        { nombre: 'obs', etiqueta: tipo === 'reembolso' ? 'Motivo del reembolso *' : 'Observaciones', obligatorio: tipo === 'reembolso' }],
      validar: (x) => { try { parseAmountToCents(x.importe); } catch (e) { return [e.message]; } } });
    if (!v) return;
    const clave = newId();
    const datos = { tipo, importeCentavos: parseAmountToCents(v.importe), medio: v.medio, referencia: v.ref, observaciones: v.obs };
    try { await app.escribir(() => app.pedidos.registrarPago(id, datos, clave)); toast('Pago registrado.', 'ok'); await refrescar(); } catch (e) {
      if (e.codigo !== 'SOBREPAGO') { toast(mensajeDeError(e), 'error'); return; }
      if (await confirmar({ titulo: 'El cobro supera el saldo', textoOk: 'Registrar igualmente', mensaje: [e.message, 'El excedente queda como saldo a favor del cliente.'] })) await accion(() => app.pedidos.registrarPago(id, { ...datos, confirmaSobrepago: true }, clave), 'Pago registrado.');
    }
  }
  async function corregir(p) {
    const v = await dialogoForm({ titulo: 'Corregir pago', textoOk: 'Registrar corrección', texto: 'No se borra ni se edita el pago original: se agrega un movimiento inverso con el motivo.', campos: [{ nombre: 'motivo', etiqueta: 'Motivo *', obligatorio: true }] });
    if (v) await accion(() => app.pedidos.revertirPago(p.id, v.motivo, newId()), 'Corrección registrada.');
  }
  const anticipoSug = o.anticipo?.activo && o.anticipo.pct > 0 ? Math.round(t.totalCentavos * o.anticipo.pct / 100) : null;
  const tablaPagos = d.pagos.length ? TBL({ 'aria-label': 'pagos' }, h('thead', null, h('tr', null, ['Fecha', 'Tipo', 'Medio', 'Importe', 'Detalle', ''].map((x) => h('th', { scope: 'col' }, x)))),
    h('tbody', null, d.pagos.map((p) => h('tr', null, h('td', null, fechaCorta(p.fecha)), h('td', null, p.tipo === 'cobro' ? 'Cobro' : 'Reembolso', p.reversaDeId ? ' (corrección)' : ''), h('td', null, p.medio),
      h('td', { class: 'num' }, `${p.tipo === 'reembolso' ? '−' : ''}${formatARS(p.importeCentavos)}`), h('td', null, [p.referencia, p.observaciones].filter(Boolean).join(' · ')),
      h('td', null, h('button', { type: 'button', 'aria-label': `Recibo PDF de ${p.numero || 'pago'}`, onclick: () => descargarRecibo(app, id, p.id).catch((e) => toast(mensajeDeError(e), 'error')) }, 'Recibo PDF'), ' ',
        puede && !p.reversaDeId && !p.revertido ? h('button', { type: 'button', onclick: () => corregir(p) }, 'Corregir') : (p.revertido ? h('span', { class: 'meta' }, 'corregido') : null)))))) : h('p', { class: 'meta' }, 'Sin pagos registrados.');

  const r = await app.pedidos.rentabilidad(id);
  const fm = ['borrador', 'presupuestado', 'confirmado', 'en_produccion'].includes(o.estado) ? await app.pedidos.faltantesMateriales(id) : null;
  const avisoMateriales = fm && fm.hayFaltantes ? h('section', { class: 'tarjeta', id: 'materiales-faltantes', role: 'status' }, h('h2', null, 'Materiales que faltan'),
    h('p', { class: 'meta' }, 'Para fabricar lo que todavía no está reservado ni planificado. Es un aviso: no cambia el estado del pedido.'),
    h('ul', null, [...fm.filamentos.filter((f) => f.faltaCg > 0).map((f) => h('li', null, `${f.material} ${f.color || ''}: se necesitan ${formatGrams(f.necesarioCg)}, hay ${formatGrams(f.disponibleCg)} en bobinas (faltan ${formatGrams(f.faltaCg)}).`)),
      ...fm.insumos.filter((x) => x.faltaMilli > 0).map((x) => h('li', null, `${x.nombre}: se necesitan ${x.necesarioMilli / 1000} ${x.unidad}, hay ${x.disponibleMilli / 1000} (faltan ${x.faltaMilli / 1000}).`))])) : null;
  poner(cont,
    h('section', { class: 'tarjeta' },
      h('div', { class: 'meta' }, `Pedido ${o.numero} · creado el ${fechaCorta(o.fecha)}`),
      h('p', null, badge(o.estado), ' ', d.cliente ? h('a', { href: `#/clientes/${d.cliente.id}` }, d.cliente.nombre) : h('span', { class: 'aviso' }, 'Sin cliente asignado'),
        d.presupuesto ? [' · del presupuesto ', h('a', { href: `#/presupuestos/${d.presupuesto.id}` }, d.presupuesto.numero)] : null),
      h('p', { class: 'meta' }, `Entrega prevista: ${fechaCorta(o.fechaEntregaPrevista)}${o.fechaConfirmacion ? ` · confirmado el ${fechaCorta(o.fechaConfirmacion)}` : ''}${o.fechaEntrega ? ` · entregado el ${fechaCorta(o.fechaEntrega)}` : ''}`),
      o.notas ? h('p', null, o.notas) : null, o.motivoCancelacion ? h('p', { class: 'lista-errores' }, `Cancelado: ${o.motivoCancelacion}`) : null,
      puede && !d.cliente && !['entregado', 'cancelado'].includes(o.estado) ? h('p', null, h('button', { type: 'button', id: 'asignar-cliente', onclick: asignarCliente }, 'Asignar cliente')) : null,
      botonesEstado.length ? h('div', { class: 'acciones', 'aria-label': 'Acciones del pedido' }, botonesEstado) : null,
      puede && activoProd ? h('p', null, h('button', { type: 'button', onclick: () => accion(() => app.pedidos.reservarDisponible(id, newId()), (n) => `Reservadas ${n} unidades.`) }, 'Reservar stock disponible')) : null),
    avisoMateriales,
    h('section', { class: 'tarjeta' }, h('h2', null, 'Ítems'), d.items.length ? tablaItems : h('p', { class: 'meta' }, 'Todavía no hay ítems.'), editable ? h('div', { class: 'acciones' }, h('button', { type: 'button', id: 'agregar-item', onclick: agregarItem }, 'Agregar ítem')) : null,
      o.quoteId ? h('p', { class: 'meta' }, 'Los importes vienen del presupuesto y están congelados.') : null,
      TBL({ 'aria-label': 'totales' }, h('tbody', null, filaT('Subtotal', formatARS(t.subtotalCentavos)), t.descuentoGlobalCentavos ? filaT('Descuento', `−${formatARS(t.descuentoGlobalCentavos)}`) : null,
        o.ivaActivo ? [filaT('Neto', formatARS(t.netoCentavos)), filaT(`IVA ${o.ivaPct}%`, formatARS(t.ivaCentavos))] : null, h('tr', null, h('th', { scope: 'row' }, 'Total'), h('th', { class: 'num', id: 'total-pedido' }, formatARS(t.totalCentavos)))))),
    h('section', { class: 'tarjeta' }, h('h2', null, 'Pagos'),
      h('p', null, h('strong', { id: 'saldo-pedido' }, `Saldo pendiente: ${formatARS(d.saldoCentavos)}`), h('span', { class: 'meta' }, ` · cobrado neto ${formatARS(d.cobradoNetoCentavos)}`), d.saldoCentavos < 0 ? h('span', { class: 'aviso' }, ' (saldo a favor del cliente)') : null),
      anticipoSug && d.cobrosCentavos === 0 ? h('p', { class: 'meta' }, `Anticipo sugerido (${o.anticipo.pct} %): ${formatARS(anticipoSug)}.`) : null,
      tablaPagos,
      puede && o.estado !== 'borrador' ? h('div', { class: 'acciones' }, o.estado !== 'cancelado' ? h('button', { type: 'button', class: 'primario', id: 'registrar-cobro', onclick: () => pago('cobro') }, 'Registrar cobro') : null, d.cobradoNetoCentavos > 0 ? h('button', { type: 'button', onclick: () => pago('reembolso') }, 'Registrar reembolso') : null) : null),
    h('section', { class: 'tarjeta' }, h('h2', null, 'Rentabilidad'),
      TBL({ 'aria-label': 'rentabilidad' }, h('tbody', null,
        filaT('Vendido (sin IVA)', formatARS(r.vendidoCentavos)), filaT('Costo estimado', formatARS(r.costoEstimadoCentavos)),
        filaT('Costo real registrado', r.costoRealCentavos == null ? `${r.costoRealParcialCentavos ? `${formatARS(r.costoRealParcialCentavos)} (parcial) · ` : ''}faltan trabajos cerrados (${r.coberturaCostoReal})` : formatARS(r.costoRealCentavos)),
        filaT('Ganancia estimada', formatARS(r.gananciaEstimadaCentavos)), r.gananciaConCostosRealesCentavos != null ? filaT('Ganancia con costos reales', formatARS(r.gananciaConCostosRealesCentavos)) : null,
        filaT('Margen', pct(r.margenBp)))),
      h('p', { class: r.realizada ? 'meta' : 'aviso', id: 'etiqueta-ganancia' }, `${r.etiqueta}. El dinero cobrado no es ganancia.`)),
    d.entregas.length ? h('section', { class: 'tarjeta' }, h('h2', null, 'Entregas'), h('ul', { class: 'lista-simple' }, d.entregas.map((e) => h('li', null, `${fechaCorta(e.fecha)} · ${e.tipo === 'devolucion' ? 'DEVOLUCIÓN: ' : ''}${e.items.map((x) => `${x.cantidad} × ${d.items.find((i) => i.id === x.orderItemId)?.descripcion ?? ''}`).join(', ')}${e.observaciones ? ` · ${e.observaciones}` : ''}`)))) : null,
    h('section', { class: 'tarjeta' }, h('h2', null, 'Historial de estados'), h('ul', { class: 'lista-simple' }, d.historial.map((x) => h('li', null, `${fechaCorta(x.fecha.slice(0, 10))} · ${x.desde ? `${ETIQUETA_ESTADO[x.desde]} → ` : ''}${ETIQUETA_ESTADO[x.hacia]}${x.motivo ? ` · ${x.motivo}` : ''} (${x.dispositivo})`)))),
    h('p', null, h('a', { class: 'boton', href: '#/pedidos' }, 'Volver a pedidos')));

  async function asignarCliente() {
    const cs = await app.clientes.listar();
    const v = await dialogoForm({ titulo: 'Asignar cliente', textoOk: 'Asignar', campos: [{ nombre: 'c', etiqueta: 'Cliente', tipo: 'select', valor: cs[0]?.id ?? '', opciones: cs.map((c) => [c.id, `${c.codigo} · ${c.nombre}`]), ayuda: cs.length ? '' : 'Todavía no hay clientes: creá uno en Clientes.' }] });
    if (v && v.c) await accion(() => app.pedidos.actualizarCabecera(id, { customerId: v.c }), 'Cliente asignado.');
  }
}
