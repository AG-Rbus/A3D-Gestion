// Catálogo comercial en PDF: configuraciones guardadas, selección de productos y descarga.
// Rutas: #/catalogo, #/catalogo/nuevo, #/catalogo/<id>

import { h, poner, toast, confirmar, mensajeDeError, descargar } from '../dom.js';
import { formatARS } from '../../domain/money.js';
import { configVacia, DISPONIBILIDAD } from '../../domain/catalogRules.js';
import { generarCatalogo } from '../../infra/pdf/catalogo.js';
import { imagenParaPdf } from '../imagenesPdf.js';
import { newId } from '../../domain/hash.js';

const OPCIONES = [
  ['mostrarPrecios', 'Mostrar precios'], ['mostrarCodigos', 'Mostrar códigos de producto'], ['mostrarDisponibilidad', 'Mostrar disponibilidad (Disponible, Stock limitado, A pedido, Consultar)'],
  ['mostrarStock', 'Mostrar stock exacto (unidades)'], ['mostrarVariantes', 'Mostrar variantes'], ['mostrarDescripcion', 'Mostrar descripción'], ['incluirInactivos', 'Incluir productos inactivos']
];

/** Tabla con desplazamiento horizontal propio (no desborda la pantalla en el celular). */
const TBL = (attrs, ...hijos) => h('div', { class: 'tabla-scroll' }, h('table', { class: 'tabla', ...attrs }, ...hijos));

export default async function catalogo(app, cont, { partes = [] } = {}) {
  const [id] = partes;
  if (!id) return lista(app, cont);
  return editor(app, cont, id === 'nuevo' ? null : id);
}

async function lista(app, cont) {
  const cats = await app.catalogos.listar();
  const puede = app.sync.canEdit();
  poner(cont,
    h('section', { class: 'tarjeta' },
      h('h2', null, 'Catálogos guardados'),
      cats.length ? h('ul', { class: 'lista-simple' }, cats.map((c) => h('li', null, h('a', { href: `#/catalogo/${c.id}` }, c.nombre), h('span', { class: 'meta' }, ` · ${{ todos: 'todos los productos', categorias: 'por categorías', productos: 'selección manual' }[c.seleccion.modo]}`))))
        : h('p', { class: 'meta' }, 'Todavía no guardaste ningún catálogo. Un catálogo es una selección de productos con las opciones de qué mostrar (precios, códigos, stock) y se descarga como PDF para enviar a tus clientes.'),
      h('div', { class: 'acciones' }, h('a', { class: 'boton primario', id: 'nuevo-catalogo', href: '#/catalogo/nuevo' }, 'Nuevo catálogo'))),
    h('p', { class: 'meta' }, puede ? '' : 'Esta PC está en solo lectura: podés descargar catálogos pero no guardar cambios.'));
}

async function editor(app, cont, id) {
  let base;
  try { base = id ? await app.catalogos.obtener(id) : configVacia(); } catch (e) { poner(cont, h('p', { class: 'lista-errores' }, e.message), h('a', { href: '#/catalogo' }, 'Volver')); return; }
  const [productos, categorias] = await Promise.all([app.productos.listar(), app.productos.categorias()]);
  const activos = productos.filter((p) => p.estado !== 'discontinuado').sort((a, b) => a.code.localeCompare(b.code, 'es', { numeric: true }));
  const puede = app.sync.canEdit();
  const cfg = JSON.parse(JSON.stringify({ ...configVacia(), ...base, seleccion: { ...configVacia().seleccion, ...base.seleccion }, opciones: { ...configVacia().opciones, ...base.opciones } }));
  if (!id) cfg.nombre = 'Catálogo general';
  const errores = h('div', { 'aria-live': 'assertive' });
  const vista = h('div', { id: 'vista-catalogo', 'aria-live': 'polite' });
  const txt = (k, et, extra = {}) => { const el = extra.area ? h('textarea', { id: `cat-${k}`, value: cfg[k] ?? '', disabled: !puede }) : h('input', { id: `cat-${k}`, type: 'text', value: cfg[k] ?? '', disabled: !puede }); el.addEventListener('input', () => { cfg[k] = el.value; }); return h('div', { class: 'campo' }, h('label', { for: `cat-${k}` }, et), el); };
  const marca = (valor, onchange, etiqueta, idc) => h('label', { class: 'casilla' }, h('input', { type: 'checkbox', id: idc, checked: valor, disabled: !puede, onchange: (e) => { onchange(e.target.checked); pintarVista(); } }), etiqueta);
  const radios = ['todos', 'categorias', 'productos'].map((m) => h('label', { class: 'casilla' }, h('input', { type: 'radio', name: 'cat-modo', id: `cat-modo-${m}`, checked: cfg.seleccion.modo === m, disabled: !puede, onchange: () => { cfg.seleccion.modo = m; mostrarSel(); pintarVista(); } }), { todos: 'Todos los productos activos', categorias: 'Por categorías', productos: 'Elegir productos' }[m]));
  const selCats = h('div'); const selProds = h('div', { class: 'lista-scroll' });
  const toggle = (arr, v, on) => { const i = arr.indexOf(v); if (on && i < 0) arr.push(v); if (!on && i >= 0) arr.splice(i, 1); };
  selCats.append(...categorias.map((c) => marca(cfg.seleccion.categorias.includes(c), (on) => toggle(cfg.seleccion.categorias, c, on), c, `cat-c-${c}`)));
  selProds.append(...activos.map((p) => marca(cfg.seleccion.productIds.includes(p.id), (on) => toggle(cfg.seleccion.productIds, p.id, on), `${p.code} · ${p.nombre}`, `cat-p-${p.id}`)));
  function mostrarSel() { selCats.hidden = cfg.seleccion.modo !== 'categorias'; selProds.hidden = cfg.seleccion.modo !== 'productos'; }

  async function pintarVista() {
    try {
      const d = await app.catalogos.armar(cfg);
      poner(vista, h('p', { class: 'meta', id: 'resumen-catalogo' }, `${d.total} productos en ${d.secciones.length} categorías.`),
        d.total ? TBL({ 'aria-label': 'vista previa del catálogo' }, h('thead', null, h('tr', null, ['Categoría', 'Producto', 'Precio', 'Disponibilidad', 'Foto'].map((t) => h('th', { scope: 'col' }, t)))),
          h('tbody', null, d.secciones.flatMap((s) => s.productos.map((p) => h('tr', null, h('td', null, s.categoria), h('td', null, `${p.codigo ? `${p.codigo} · ` : ''}${p.nombre}`), h('td', { class: 'num' }, p.precioCentavos != null ? formatARS(p.precioCentavos) : '—'),
            h('td', null, p.disponibilidad ? `${p.disponibilidad}${p.stock != null ? ` (${p.stock})` : ''}` : '—'), h('td', null, p.imagenHash ? 'Sí' : h('span', { class: 'aviso' }, 'Sin foto'))))))) : h('p', { class: 'aviso' }, 'Con esta selección no hay productos.'));
    } catch (e) { poner(vista, h('p', { class: 'lista-errores' }, mensajeDeError(e))); }
  }

  async function guardar() {
    try {
      const clave = newId();
      const r = await app.escribir(() => (id ? app.catalogos.actualizar(id, cfg) : app.catalogos.crear(cfg, clave)));
      toast('Catálogo guardado.', 'ok'); if (!id) location.hash = `#/catalogo/${r.id}`;
    } catch (e) { errores.replaceChildren(h('ul', { class: 'lista-errores' }, (e.detalle?.length ? e.detalle : [mensajeDeError(e)]).map((m) => h('li', null, m)))); }
  }
  async function pdf(ev) {
    const btn = ev.currentTarget; btn.disabled = true; const t = btn.textContent; btn.textContent = 'Generando PDF…';
    try {
      const d = await app.catalogos.armar(cfg);
      const settings = await app.settings.get();
      const imagenes = new Map();
      for (const s of d.secciones) for (const p of s.productos) if (p.imagenHash && !imagenes.has(p.imagenHash)) { const img = await imagenParaPdf(app, p.imagenHash); if (img) imagenes.set(p.imagenHash, img); }
      const logo = await imagenParaPdf(app, settings.negocio.logoHash, { maxPx: 500, formato: 'PNG' });
      const bytes = generarCatalogo(d, { logo, imagenes });
      descargar(bytes, `${(cfg.nombre || 'catalogo').replace(/[^\w\-]+/g, '_')}.pdf`, 'application/pdf');
      toast('PDF generado.', 'ok');
    } catch (e) { toast(mensajeDeError(e), 'error'); } finally { btn.disabled = false; btn.textContent = t; }
  }

  poner(cont,
    h('section', { class: 'tarjeta' }, h('h2', null, id ? cfg.nombre : 'Nuevo catálogo'),
      h('div', { class: 'rejilla' }, txt('nombre', 'Nombre (para identificarlo) *'), txt('titulo', 'Título de la portada'), txt('subtitulo', 'Subtítulo')),
      txt('textoIntro', 'Texto de presentación (portada)', { area: true }), txt('textoCierre', 'Texto de cierre (última página)', { area: true })),
    h('section', { class: 'tarjeta' }, h('h2', null, 'Qué productos incluir'), h('div', { class: 'acciones' }, radios), selCats, selProds),
    h('section', { class: 'tarjeta' }, h('h2', null, 'Qué mostrar'), OPCIONES.map(([k, et]) => marca(cfg.opciones[k], (on) => { cfg.opciones[k] = on; }, et, `cat-o-${k}`)),
      h('p', { class: 'meta' }, 'El catálogo nunca muestra costos ni márgenes. Los productos discontinuados no se incluyen.')),
    h('section', { class: 'tarjeta' }, h('h2', null, 'Vista previa'), vista),
    errores,
    h('div', { class: 'acciones' }, h('button', { type: 'button', class: 'primario', id: 'descargar-catalogo', onclick: pdf }, 'Descargar PDF'),
      puede ? h('button', { type: 'button', id: 'guardar-catalogo', onclick: guardar }, 'Guardar configuración') : null,
      id && puede ? h('button', { type: 'button', class: 'peligro', onclick: async () => { if (await confirmar({ titulo: 'Eliminar catálogo', mensaje: `¿Eliminar la configuración "${cfg.nombre}"? Los productos no se tocan.`, textoOk: 'Eliminar', peligro: true })) { try { await app.escribir(() => app.catalogos.eliminar(id)); location.hash = '#/catalogo'; } catch (e) { toast(mensajeDeError(e), 'error'); } } } }, 'Eliminar') : null,
      h('a', { class: 'boton', href: '#/catalogo' }, 'Volver')));
  mostrarSel(); await pintarVista();
}
