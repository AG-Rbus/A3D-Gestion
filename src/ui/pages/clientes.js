// Clientes: lista, alta/edición con aviso de posibles duplicados y ficha con presupuestos, pedidos y pagos.
// Rutas: #/clientes, #/clientes/nuevo, #/clientes/<id>

import { h, poner, toast, confirmar, mensajeDeError } from '../dom.js';
import { crearTabla } from '../componentes/tabla.js';
import { formatARS } from '../../domain/money.js';
import { saldoPedido, ETIQUETA_ESTADO } from '../../domain/orderRules.js';
import { newId } from '../../domain/hash.js';

const fechaCorta = (f) => (f ? f.split('-').reverse().join('/') : '—');

/** Tabla con desplazamiento horizontal propio (no desborda la pantalla en el celular). */
const TBL = (attrs, ...hijos) => h('div', { class: 'tabla-scroll' }, h('table', { class: 'tabla', ...attrs }, ...hijos));

export default async function clientes(app, cont, { partes = [] } = {}) {
  const [id] = partes;
  if (!id) return lista(app, cont);
  return ficha(app, cont, id === 'nuevo' ? null : id);
}

async function lista(app, cont) {
  const puede = app.sync.canEdit();
  let verArchivados = false;
  const pintar = async () => {
    const filas = await app.clientes.listar({ incluirArchivados: verArchivados });
    const vacio = h('section', { class: 'tarjeta vacio' },
      h('h2', null, 'Todavía no cargaste clientes'),
      h('p', null, 'Cada cliente tiene su ficha con datos de contacto y el historial de presupuestos, pedidos y pagos. También podés crearlos al convertir un presupuesto en pedido.'),
      puede ? h('p', null, h('a', { class: 'boton primario', href: '#/clientes/nuevo' }, 'Cargar el primer cliente')) : null);
    const tabla = crearTabla({
      etiqueta: 'clientes', filas, vacio, ordenInicial: 'nombre', textoBusqueda: (f) => `${f.codigo} ${f.nombre} ${f.telefono} ${f.email} ${f.cuit}`,
      columnas: [
        { clave: 'codigo', titulo: 'Código' },
        { clave: 'nombre', titulo: 'Nombre', render: (f) => h('a', { href: `#/clientes/${f.id}` }, f.nombre) },
        { clave: 'telefono', titulo: 'Teléfono' }, { clave: 'email', titulo: 'Correo' },
        { clave: 'nPresupuestos', titulo: 'Presupuestos', num: true }, { clave: 'nPedidos', titulo: 'Pedidos', num: true },
        { clave: 'activo', titulo: 'Estado', valor: (f) => (f.activo === false ? 'Archivado' : 'Activo') }
      ]
    });
    poner(cont, h('div', { class: 'acciones barra-superior' },
      puede ? h('a', { class: 'boton primario', href: '#/clientes/nuevo' }, 'Nuevo cliente') : null,
      h('label', { class: 'casilla' }, h('input', { type: 'checkbox', checked: verArchivados, onchange: (e) => { verArchivados = e.target.checked; pintar(); } }), 'Ver archivados')),
    h('div', { class: filas.length ? 'tarjeta' : false }, tabla));
  };
  await pintar();
}

async function ficha(app, cont, id) {
  let det = null;
  if (id) {
    try { det = await app.clientes.obtener(id); } catch (e) { poner(cont, h('section', { class: 'tarjeta' }, h('p', { class: 'lista-errores' }, e.message), h('a', { href: '#/clientes' }, 'Volver'))); return; }
  }
  const c = det?.cliente || { nombre: '', telefono: '', email: '', direccion: '', cuit: '', observaciones: '' };
  const puede = app.sync.canEdit();
  const clave = newId();
  const campos = {};
  const ctl = (n, v, et, extra = {}) => { const el = h('input', { id: `cli-${n}`, type: 'text', value: v ?? '', disabled: !puede, ...extra }); campos[n] = el; return h('div', { class: 'campo' }, h('label', { for: `cli-${n}` }, et), el); };
  const errores = h('div', { 'aria-live': 'assertive' });
  const datos = () => Object.fromEntries(Object.entries(campos).map(([k, el]) => [k, el.value]));
  const guardar = async (ev) => {
    ev.preventDefault();
    try {
      if (!det) {
        const parecidos = await app.clientes.buscarSimilares(datos());
        if (parecidos.length && !(await confirmar({ titulo: 'Posible cliente duplicado', textoOk: 'Crear de todos modos', mensaje: [`Ya existe: ${parecidos.map((p) => `${p.codigo} ${p.nombre}`).join(', ')}.`, '¿Querés crear uno nuevo igualmente?'] }))) return;
        const n = await app.escribir(() => app.clientes.crear(datos(), clave));
        toast('Cliente creado.', 'ok'); location.hash = `#/clientes/${n.id}`;
      } else {
        await app.escribir(() => app.clientes.actualizar(id, datos()));
        toast('Cliente actualizado.', 'ok'); await ficha(app, cont, id);
      }
    } catch (e) { errores.replaceChildren(h('ul', { class: 'lista-errores' }, (e.detalle?.length ? e.detalle : [mensajeDeError(e)]).map((m) => h('li', null, m)))); }
  };
  const form = h('form', { onsubmit: guardar, novalidate: true },
    h('div', { class: 'rejilla' }, ctl('nombre', c.nombre, 'Nombre o razón social *'), ctl('telefono', c.telefono, 'Teléfono', { inputmode: 'tel' }), ctl('email', c.email, 'Correo electrónico'),
      ctl('direccion', c.direccion, 'Dirección'), ctl('cuit', c.cuit, 'CUIT / DNI (opcional)'), ctl('observaciones', c.observaciones, 'Observaciones')),
    errores, puede ? h('div', { class: 'acciones' }, h('button', { type: 'submit', class: 'primario' }, det ? 'Guardar cambios' : 'Crear cliente'), h('a', { class: 'boton', href: '#/clientes' }, 'Volver')) : null);

  const secciones = [];
  if (det) {
    const accion = async (fn, ok, despues) => { try { await app.escribir(fn); toast(ok, 'ok'); await despues(); } catch (e) { toast(mensajeDeError(e), 'error'); } };
    if (det.similares.length) secciones.push(h('section', { class: 'tarjeta' }, h('p', { class: 'aviso' }, `Posibles duplicados: ${det.similares.map((s) => `${s.codigo} ${s.nombre}`).join(', ')}.`)));
    const saldo = det.pedidos.reduce((a, o) => a + (['cancelado'].includes(o.estado) ? 0 : saldoPedido(o.totales.totalCentavos, det.pagos.filter((p) => p.orderId === o.id)).saldoCentavos), 0);
    secciones.push(h('section', { class: 'tarjeta' }, h('h2', null, 'Historial'),
      h('p', { class: 'meta' }, `${det.presupuestos.length} presupuestos · ${det.pedidos.length} pedidos · saldo pendiente en pedidos activos: ${formatARS(saldo)}`),
      det.pedidos.length ? TBL({ 'aria-label': 'pedidos del cliente' }, h('thead', null, h('tr', null, ['N.º', 'Fecha', 'Estado', 'Total'].map((t) => h('th', { scope: 'col' }, t)))),
        h('tbody', null, det.pedidos.map((o) => h('tr', null, h('td', null, h('a', { href: `#/pedidos/${o.id}` }, o.numero)), h('td', null, fechaCorta(o.fecha)), h('td', null, ETIQUETA_ESTADO[o.estado]), h('td', { class: 'num' }, formatARS(o.totales.totalCentavos)))))) : h('p', { class: 'meta' }, 'Sin pedidos.'),
      det.presupuestos.length ? h('ul', { class: 'lista-simple' }, det.presupuestos.map((q) => h('li', null, h('a', { href: `#/presupuestos/${q.id}` }, q.numero), ` · ${q.estado} · ${formatARS(q.totales?.totalCentavos ?? 0)}`))) : null));
    if (puede) secciones.push(h('section', { class: 'tarjeta' }, h('div', { class: 'acciones' },
      h('button', { type: 'button', onclick: () => accion(() => app.clientes.archivar(id, c.activo !== false), c.activo !== false ? 'Cliente archivado.' : 'Cliente reactivado.', () => ficha(app, cont, id)) }, c.activo !== false ? 'Archivar' : 'Reactivar'),
      h('button', { type: 'button', class: 'peligro', onclick: async () => { if (await confirmar({ titulo: 'Eliminar cliente', mensaje: `¿Eliminar a ${c.nombre}? Solo es posible si no tiene presupuestos ni pedidos.`, textoOk: 'Eliminar', peligro: true })) accion(() => app.clientes.eliminar(id), 'Cliente eliminado.', () => { location.hash = '#/clientes'; }); } }, 'Eliminar'))));
  }
  poner(cont, h('section', { class: 'tarjeta' }, h('h2', null, det ? `${c.codigo} · ${c.nombre}` : 'Nuevo cliente'), form), ...secciones);
}
