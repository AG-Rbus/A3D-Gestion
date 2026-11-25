// Pantalla Productos: lista (búsqueda, filtros, orden, paginación) y ficha con fotos y variantes.
// Rutas: #/productos (lista), #/productos/nuevo, #/productos/<id>

import { h, poner, agregar, toast, confirmar, mensajeDeError } from '../dom.js';
import { imagen, marcadorSinFoto } from '../imagenes.js';
import { procesarImagen } from '../../infra/images.js';
import { parseAmountToCents, centsToInputString, formatARS, parseGramsToCg, formatGrams } from '../../domain/money.js';
import { ESTADOS_PRODUCTO, MODOS_VENTA, describirVariante, productoVacio } from '../../domain/productRules.js';
import { calcularOpcion, panelOpcionesPrecio, costoPrecioAutomatico } from '../componentes/opcionesPrecio.js';
import { newId } from '../../domain/hash.js';
import { pestanaReceta } from './recetaFicha.js';

const ETIQUETA_ESTADO = { activo: 'Activo', inactivo: 'Inactivo', discontinuado: 'Discontinuado' };
const CLASE_ESTADO = { activo: 'ok', inactivo: 'aviso', discontinuado: '' };
const ETIQUETA_MODO = { stock: 'Solo desde stock', pedido: 'Solo a pedido', ambos: 'Stock o a pedido' };

export default async function productos(app, cont, { partes = [] } = {}) {
  const [sub, tab, recetaId] = partes;
  if (!sub) return lista(app, cont);
  if (sub === 'nuevo') { contPagina = cont; return cuerpoDatos(app, cont, null); }
  return ficha(app, cont, sub, tab || 'receta', recetaId || null);
}

let contPagina = null; // contenedor de la pantalla: las secciones internas lo usan para refrescar la ficha completa

// ---------------------------------------------------------------- Ficha con pestañas: Receta · Datos · Colores · Stock
async function ficha(app, cont, id, tab = 'receta', recetaId = null) {
  contPagina = cont;
  let detalle;
  try { detalle = await app.productos.obtener(id); } catch (e) {
    poner(cont, h('section', { class: 'tarjeta' }, h('p', { class: 'lista-errores' }, e.message), h('p', null, h('a', { href: '#/productos' }, 'Volver a la lista'))));
    return;
  }
  const p = detalle.producto;
  const ro = !app.sync.canEdit();
  const portada = detalle.imagenes[0];
  const TABS = [['receta', 'Receta'], ['datos', 'Datos'], ['colores', 'Colores'], ['stock', 'Stock']];
  const cuerpo = h('div', { id: 'ficha-cuerpo' });
  poner(cont,
    h('div', { class: 'ficha-portada' }, portada ? imagen(app, portada.hash, { alt: `Foto de ${p.nombre}`, clase: 'ficha-foto' }) : h('a', { href: `#/productos/${id}/datos`, class: 'ficha-foto sin-foto-grande' }, 'Agregar foto')),
    h('div', { style: 'margin:12px 0 4px' }, h('div', { class: 'chico suave' }, [p.code, p.categoria, ETIQUETA_MODO[p.modoVenta]].filter(Boolean).join(' · ')),
      h('h2', { style: 'margin:2px 0 0;font-size:1.5rem' }, p.nombre)),
    h('nav', { class: 'segmentado', 'aria-label': 'Secciones del producto', style: 'margin-top:12px' }, TABS.map(([k, t]) => h('a', { href: `#/productos/${id}/${k}`, 'aria-current': k === tab ? 'page' : false }, t))),
    cuerpo);
  if (tab === 'receta') return pestanaReceta(app, cuerpo, p, { recetaId, refrescar: (rid) => ficha(app, cont, id, 'receta', rid) });
  if (tab === 'colores') {
    poner(cuerpo, h('p', { class: 'chico suave' }, 'Las combinaciones que ofrecés salen en el catálogo y se eligen al cotizar o al vender desde stock.'), seccionVariantes(app, cuerpo, detalle, ro));
    return;
  }
  if (tab === 'stock') {
    const st = await app.stock.stockDeProducto(id);
    const kpi = (et, va, color) => h('div', { class: 'kpi', style: 'text-align:center' }, h('div', { class: 'et' }, et), h('div', { class: 'va', style: color ? `color:${color}` : null }, String(va)));
    poner(cuerpo, h('div', { class: 'kpis', style: 'grid-template-columns:repeat(3,minmax(0,1fr))' }, kpi('En mano', st.enMano), kpi('Reservado', st.reservado), kpi('Disponible', st.disponible, st.disponible > 0 ? 'var(--ok)' : null)),
      h('p', { class: 'chico suave' }, 'Las piezas buenas de cada trabajo entran solas. Para cargar stock inicial o contar, usá Inventario › Terminados.'),
      h('a', { class: 'boton', href: '#/inventario/terminados' }, 'Ir a Inventario › Terminados'));
    return;
  }
  return cuerpoDatos(app, cuerpo, id);
}

// ---------------------------------------------------------------- Lista: tarjetas en el celular, tabla en la PC
async function lista(app, cont) {
  const [prods0, imgs, variantes, recetas, settings] = await Promise.all([app.productos.listar(), app.store.getAll('productImages'), app.store.getAll('productVariants'), app.recetas.listar(), app.settings.get()]);
  const prods = prods0.filter((p) => !p.sistema);
  const opciones = new Map();
  await Promise.all(recetas.filter((r) => r.vigente && r.estado !== 'descontinuada').map(async (r) => {
    try { const c = await calcularOpcion(app, r, settings, 1); const l = opciones.get(r.producto.id) || []; l.push({ nombre: r.nombre, costo: c.costoUnitario, sugerido: c.sugerido }); opciones.set(r.producto.id, l); } catch { /* receta incompleta */ }
  }));
  const portada = new Map();
  for (const i of imgs.filter((x) => !x.deletedAt).sort((a, b) => a.orden - b.orden)) if (!portada.has(i.productId)) portada.set(i.productId, i.hash);
  const vars = new Map();
  for (const v of variantes.filter((x) => !x.deletedAt)) { const l = vars.get(v.productId) || []; l.push(describirVariante(v)); vars.set(v.productId, l); }
  // Con varias recetas se muestra la más barata con «desde».
  const rango = (l, k) => { if (!l?.length) return '—'; const vs = l.map((o) => o[k]); const min = Math.min(...vs); return (vs.some((x) => x !== min) ? 'desde ' : '') + formatARS(min); };
  const filas = prods.map((p) => ({ ...p, _ops: opciones.get(p.id) || [], _portada: portada.get(p.id) || null, _vars: (vars.get(p.id) || []).filter(Boolean) }));
  const categorias = [...new Set(prods.map((p) => p.categoria).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
  const puede = app.sync.canEdit();
  if (!prods.length) {
    poner(cont, h('section', { class: 'tarjeta vacio' }, h('h2', null, 'Todavía no cargaste productos'),
      h('p', null, 'Un producto es lo que vendés o fabricás: fotos, colores, receta de fabricación y precio.'),
      puede ? h('p', null, h('a', { class: 'boton primario', href: '#/productos/nuevo' }, 'Crear el primer producto')) : null));
    return;
  }
  const estado = { texto: '', cat: '' };
  const buscar = h('input', { type: 'search', id: 'prod-buscar', placeholder: 'Buscar', 'aria-label': 'Buscar producto' });
  const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Categorías', style: 'margin-bottom:12px' });
  const tarjetas = h('div', { class: 'lista-tarjetas solo-movil', id: 'prod-tarjetas' });
  const tabla = h('div', { class: 'tarjeta solo-pc tabla-scroll' });
  const foto = (f, clase) => (f._portada ? imagen(app, f._portada, { alt: '', clase }) : h('span', { class: `${clase} sin-foto` }));
  const pintar = () => {
    const q = estado.texto.trim().toLowerCase();
    const r = filas.filter((f) => (!estado.cat || f.categoria === estado.cat) && (!q || `${f.code} ${f.nombre} ${f.categoria}`.toLowerCase().includes(q))).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
    poner(chips, [['', `Todos · ${filas.length}`], ...categorias.map((c) => [c, `${c} · ${filas.filter((f) => f.categoria === c).length}`])].map(([v, t]) => h('button', { type: 'button', class: 'chip', 'aria-pressed': String(estado.cat === v), onclick: () => { estado.cat = v; pintar(); } }, t)));
    poner(tarjetas, r.map((f) => h('article', { class: 'tarjeta', style: 'margin:0;display:flex;flex-direction:column;gap:12px' },
      h('a', { href: `#/productos/${f.id}`, class: 'fila', style: 'align-items:flex-start;color:var(--texto);text-decoration:none' }, foto(f, 'foto-producto'),
        h('div', { style: 'flex:1;min-width:0;display:flex;flex-direction:column;gap:4px' }, h('span', { style: 'font-weight:600;font-size:1rem' }, f.nombre),
          h('span', { class: 'chico suave' }, [f.categoria, ETIQUETA_MODO[f.modoVenta]].filter(Boolean).join(' · ')),
          f._vars.length ? h('div', { class: 'fila', style: 'flex-wrap:wrap;gap:6px;margin-top:2px' }, f._vars.slice(0, 4).map((v) => h('span', { class: 'insignia' }, v)), f._vars.length > 4 ? h('span', { class: 'insignia' }, `+${f._vars.length - 4}`) : null) : null)),
      h('div', { class: 'cifras' },
        h('div', null, h('div', { class: 'et' }, 'Costo'), h('div', { class: 'va' }, rango(f._ops, 'costo'))),
        h('div', null, h('div', { class: 'et' }, 'Manual'), h('div', { class: 'va', style: f.precioComercialCentavos == null ? 'color:var(--texto-suave)' : null }, f.precioComercialCentavos == null ? '—' : formatARS(f.precioComercialCentavos))),
        h('div', { class: 'destacado' }, h('div', { class: 'et' }, 'Sugerido'), h('div', { class: 'va' }, rango(f._ops, 'sugerido')))),
      h('div', { class: 'entre chico' }, h('a', { href: `#/productos/${f.id}/receta`, style: 'color:var(--texto-suave)' }, f._ops.length ? `Recetas: ${f._ops.map((o) => o.nombre).join(' · ')} ›` : 'Sin receta: cargala ›'),
        puede ? h('a', { href: '#/presupuestos', style: 'font-weight:600' }, 'Cotizar →') : null))));
    poner(tabla, h('table', { class: 'tabla', 'aria-label': 'productos' },
      h('thead', null, h('tr', null, ['Foto', 'Nombre', 'Categoría', 'Costo', 'Precio manual', 'Precio sugerido'].map((t, i) => h('th', { scope: 'col', class: i >= 3 ? 'num' : null }, t)))),
      h('tbody', null, r.map((f) => h('tr', null, h('td', null, foto(f, 'miniatura')), h('td', null, h('a', { href: `#/productos/${f.id}` }, f.nombre), f._vars.length ? h('div', { class: 'chico suave' }, f._vars.join(' · ')) : null),
        h('td', null, f.categoria || '—'), h('td', { class: 'num' }, rango(f._ops, 'costo')), h('td', { class: 'num' }, f.precioComercialCentavos == null ? '—' : formatARS(f.precioComercialCentavos)),
        h('td', { class: 'num', style: 'color:var(--primario-claro);font-weight:600' }, rango(f._ops, 'sugerido')))))));
  };
  buscar.addEventListener('input', () => { estado.texto = buscar.value; pintar(); });
  poner(cont,
    h('div', { class: 'fila', style: 'margin-bottom:10px' }, buscar, h('a', { class: 'boton', href: '#/catalogo', style: 'flex:none' }, 'Catálogo PDF'), puede ? h('a', { class: 'boton primario', href: '#/productos/nuevo', style: 'flex:none', 'aria-label': 'Nuevo producto' }, '+') : null),
    chips, tarjetas, tabla);
  pintar();
}

// ---------------------------------------------------------------- Ficha
const num = (txt, nombre, { entero = false } = {}) => {
  const t = String(txt).trim().replace(',', '.');
  if (t === '') return null;
  const n = Number(t);
  if (!Number.isFinite(n)) throw new Error(`"${nombre}" no es un número válido.`);
  if (entero && !Number.isInteger(n)) throw new Error(`"${nombre}" debe ser un número entero.`);
  return n;
};

async function cuerpoDatos(app, cont, id) {
  let detalle = null;
  if (id) {
    try { detalle = await app.productos.obtener(id); } catch (e) {
      poner(cont, h('section', { class: 'tarjeta' }, h('p', { class: 'lista-errores' }, e.message), h('p', null, h('a', { href: '#/productos' }, 'Volver a la lista'))));
      return;
    }
  }
  const base = detalle ? detalle.producto : productoVacio();
  const ro = !app.sync.canEdit();
  const categorias = await app.productos.categorias();
  const claveForm = newId(); // una por apertura del formulario: un doble clic no crea dos veces el producto (R-12)
  const campos = {};
  const errores = h('div', { 'aria-live': 'assertive' });
  const mostrar = (lista) => poner(errores, lista.length ? h('ul', { class: 'lista-errores' }, lista.map((m) => h('li', null, m))) : null);

  const ctl = (nombre, tipo, valor, extra = {}) => {
    const idc = `prod-${nombre}`;
    const { opciones, ...resto } = extra;
    const el = tipo === 'textarea' ? h('textarea', { id: idc, value: valor ?? '', ...resto })
      : tipo === 'select' ? h('select', { id: idc, ...resto }, opciones.map(([v, t]) => h('option', { value: v, selected: v === valor }, t)))
        : h('input', { id: idc, type: 'text', value: valor ?? '', ...resto });
    if (ro) el.disabled = true;
    campos[nombre] = el;
    return el;
  };
  const campo = (nombre, etiqueta, el, ayuda, ancho) => h('div', { class: `campo${ancho ? ' ancho' : ''}` }, h('label', { for: `prod-${nombre}` }, etiqueta), el, ayuda ? h('span', { class: 'ayuda' }, ayuda) : null);

  const d = base.dimensiones || {};
  const seccionMedidas = (() => {
    const tiene = d.largoMm != null || d.anchoMm != null || d.altoMm != null || base.pesoCg != null;
    return h('details', { class: 'tarjeta solo-avanzado', open: tiene || !id }, h('summary', null, 'Medidas y peso'),
      h('div', { class: 'rejilla' },
        campo('largoMm', 'Largo (mm)', ctl('largoMm', 'text', d.largoMm ?? '', { inputmode: 'decimal' })),
        campo('anchoMm', 'Ancho (mm)', ctl('anchoMm', 'text', d.anchoMm ?? '', { inputmode: 'decimal' })),
        campo('altoMm', 'Alto (mm)', ctl('altoMm', 'text', d.altoMm ?? '', { inputmode: 'decimal' })),
        campo('peso', 'Peso (g)', ctl('peso', 'text', base.pesoCg == null ? '' : formatGrams(base.pesoCg).replace(' g', ''), { inputmode: 'decimal' }), 'Peso de la pieza terminada, con hasta 2 decimales.')));
  })();

  function leer() {
    const problemas = [];
    const intento = (fn) => { try { return fn(); } catch (e) { problemas.push(e.message); return null; } };
    const datos = {
      code: campos.code.value, nombre: campos.nombre.value, categoria: campos.categoria.value, estado: campos.estado.value,
      modoVenta: campos.modoVenta.value, descripcion: campos.descripcion.value,
      precioComercialCentavos: intento(() => (campos.precio.value.trim() === '' ? null : parseAmountToCents(campos.precio.value))),
      dimensiones: {
        largoMm: intento(() => num(campos.largoMm.value, 'Largo')), anchoMm: intento(() => num(campos.anchoMm.value, 'Ancho')), altoMm: intento(() => num(campos.altoMm.value, 'Alto'))
      },
      pesoCg: intento(() => (campos.peso.value.trim() === '' ? null : parseGramsToCg(campos.peso.value))),
      tiempoImpresionMin: base.tiempoImpresionMin ?? null, tiempoManualMin: base.tiempoManualMin ?? null,
      stockMinimo: intento(() => num(campos.stockMin.value, 'Stock mínimo', { entero: true })),
      observaciones: campos.obs.value, instrucciones: campos.instr.value
    };
    return { datos, problemas };
  }

  async function guardar(ev) {
    ev.preventDefault();
    const { datos, problemas } = leer();
    if (problemas.length) { mostrar(problemas); return; }
    try {
      if (id) {
        await app.escribir(() => app.productos.actualizar(id, datos));
        toast('Producto guardado.', 'ok');
        mostrar([]);
        await ficha(app, contPagina, id, 'datos');
      } else {
        const nuevo = await app.escribir(() => app.productos.crear(datos, claveForm));
        toast(`Producto ${nuevo.code} creado. Ahora podés cargar fotos y variantes.`, 'ok');
        location.hash = `#/productos/${nuevo.id}`;
      }
    } catch (e) { mostrar(e.detalle && Array.isArray(e.detalle) ? e.detalle : [mensajeDeError(e)]); }
  }

  const auto = id ? await costoPrecioAutomatico(app, id) : null;
  const resumenAuto = h('div', { class: 'campo ancho', id: 'prod-auto' });
  const pintarAuto = () => {
    if (!auto || auto.costoCentavos == null) { poner(resumenAuto, h('p', { class: 'meta' }, id ? 'Sin receta todavía: cuando cargues una, el costo y el precio se calculan solos.' : 'Guardá el producto y cargale una receta: el costo y el precio se calculan solos.')); return; }
    const manual = campos.precio.value.trim() !== '';
    poner(resumenAuto,
      h('p', null, h('strong', null, 'Costo: '), h('span', { id: 'prod-costo-auto' }, formatARS(auto.costoCentavos)), ' (receta vigente)'),
      h('p', null, h('strong', null, 'Precio: '), h('span', { id: 'prod-precio-auto' }, formatARS(manual ? (() => { try { return parseAmountToCents(campos.precio.value); } catch { return auto.sugeridoCentavos; } })() : auto.sugeridoCentavos)),
        manual ? ` (fijado a mano; el automático sería ${formatARS(auto.sugeridoCentavos)})` : ' (automático, según Configuración)',
        manual ? [' ', h('button', { type: 'button', class: 'enlace', id: 'prod-precio-volver', onclick: () => { campos.precio.value = ''; pintarAuto(); } }, 'Volver al automático')] : null));
  };
  const panelOps = id ? await panelOpcionesPrecio(app, { productId: id, precioComercialCentavos: base.precioComercialCentavos }) : h('span', { class: 'meta' }, 'Se calcula cuando el producto tenga una receta.');
  const formulario = h('form', { onsubmit: guardar, novalidate: true },
    h('section', { class: 'tarjeta' }, h('h2', null, 'Datos generales'),
      h('div', { class: 'rejilla' },
        campo('code', 'Código', ctl('code', 'text', base.code, { placeholder: id ? '' : 'Automático (ej. PROD-0001)', maxlength: '30' }), id ? null : 'Dejalo vacío para usar la numeración configurada.'),
        campo('nombre', 'Nombre', ctl('nombre', 'text', base.nombre, { maxlength: '120', required: true })),
        campo('categoria', 'Categoría', Object.assign(ctl('categoria', 'text', base.categoria, { maxlength: '60', list: 'lista-categorias' }))),
        campo('estado', 'Estado', ctl('estado', 'select', base.estado, { opciones: ESTADOS_PRODUCTO.map((e) => [e, ETIQUETA_ESTADO[e]]) })),
        campo('modoVenta', 'Cómo se vende', ctl('modoVenta', 'select', base.modoVenta, { opciones: MODOS_VENTA.map((m) => [m, ETIQUETA_MODO[m]]) }), 'Si se puede vender una unidad disponible, fabricar a pedido, o ambas.'),
        campo('descripcion', 'Descripción', ctl('descripcion', 'textarea', base.descripcion), null, true))),
    h('datalist', { id: 'lista-categorias' }, categorias.map((c) => h('option', { value: c }))),
    h('section', { class: 'tarjeta' }, h('h2', null, 'Precios'),
      h('div', { class: 'rejilla' },
        campo('precio', 'Precio comercial ($)', ctl('precio', 'text', base.precioComercialCentavos == null ? '' : centsToInputString(base.precioComercialCentavos), { inputmode: 'decimal' }), 'El que ves en catálogos y presupuestos. Es editable y no se recalcula solo.'),
        resumenAuto,
        h('details', { class: 'campo ancho solo-avanzado' }, h('summary', null, 'Ver el cálculo por opción de fabricación'), panelOps))),
    seccionMedidas,
    h('details', { class: 'tarjeta solo-avanzado', open: base.stockMinimo != null }, h('summary', null, 'Stock'),
      h('div', { class: 'rejilla' },
        campo('stockMin', 'Stock mínimo (unidades)', ctl('stockMin', 'text', base.stockMinimo ?? '', { inputmode: 'numeric' }), 'Avisa cuando el stock disponible baje de este número (Inventario › Productos terminados).'))),
    h('details', { class: 'tarjeta solo-avanzado', open: !!(base.observaciones || base.instrucciones) }, h('summary', null, 'Observaciones e instrucciones'),
      h('div', { class: 'rejilla' },
        campo('obs', 'Observaciones', ctl('obs', 'textarea', base.observaciones), null, true),
        campo('instr', 'Instrucciones de fabricación', ctl('instr', 'textarea', base.instrucciones), 'Parámetros de impresión detallados irán en la receta.', true))),
    errores,
    id ? h('p', { class: 'meta' }, 'Las fotos y las variantes se guardan al instante; este botón guarda los datos de arriba.') : null,
    h('div', { class: 'acciones' },
      h('button', { type: 'submit', class: 'primario', disabled: ro }, id ? 'Guardar cambios' : 'Crear producto'),
      h('a', { class: 'boton', href: '#/productos' }, id ? 'Volver a la lista' : 'Cancelar')));

  campos.precio.addEventListener('input', pintarAuto);
  if (auto?.sugeridoCentavos != null) campos.precio.placeholder = `Automático: ${centsToInputString(auto.sugeridoCentavos)}`;
  pintarAuto();
  const partes = [
    ro ? h('p', { class: 'estado aviso' }, 'Modo solo lectura: otra PC tiene el control de edición.') : null,
    h('p', { class: 'meta' }, id ? `Producto ${base.code}` : 'Nuevo producto'),
    formulario
  ];
  if (detalle) {
    partes.push(seccionFotos(app, cont, detalle, ro), seccionAcciones(app, cont, detalle, ro, claveForm));
  }
  poner(cont, ...partes);
}

// ---------------------------------------------------------------- Fotos
function seccionFotos(app, cont, detalle, ro) {
  const { producto, imagenes } = detalle;
  const estadoCarga = h('p', { class: 'meta', 'aria-live': 'polite' });
  const entrada = h('input', { type: 'file', id: 'subir-fotos', accept: 'image/jpeg,image/png,image/webp,image/gif,image/bmp,image/avif', multiple: true, disabled: ro });

  const recargar = () => ficha(app, contPagina, producto.id, 'datos');
  async function subir() {
    const archivos = [...entrada.files];
    if (!archivos.length) return;
    let ok = 0;
    for (const [n, f] of archivos.entries()) {
      estadoCarga.textContent = `Procesando ${n + 1} de ${archivos.length}: ${f.name}…`;
      try {
        const p = await procesarImagen(f);
        await app.escribir(() => app.imagenes.agregarAProducto(producto.id, { bytes: p.bytes, mime: p.mime, width: p.width, height: p.height }));
        ok++;
      } catch (e) { toast(mensajeDeError(e), 'error'); }
    }
    if (ok) toast(ok === 1 ? 'Foto agregada.' : `${ok} fotos agregadas.`, 'ok');
    await recargar();
  }
  entrada.addEventListener('change', subir);

  async function mover(idx, delta) {
    const ids = imagenes.map((i) => i.id);
    const j = idx + delta;
    if (j < 0 || j >= ids.length) return;
    [ids[idx], ids[j]] = [ids[j], ids[idx]];
    try { await app.escribir(() => app.imagenes.reordenar(producto.id, ids)); await recargar(); } catch (e) { toast(mensajeDeError(e), 'error'); }
  }
  async function quitar(img) {
    const ok = await confirmar({ titulo: 'Quitar foto', mensaje: 'La foto se quita de este producto. Si otro producto usa la misma imagen, no se ve afectado.', textoOk: 'Quitar', peligro: true });
    if (!ok) return;
    try { await app.escribir(() => app.imagenes.quitar(img.id)); await recargar(); } catch (e) { toast(mensajeDeError(e), 'error'); }
  }

  return h('section', { class: 'tarjeta', id: 'fotos' },
    h('h2', null, `Fotos (${imagenes.length})`),
    h('p', { class: 'meta' }, 'La primera es la principal. Se reducen automáticamente a 1600 px como máximo y se guardan como archivos, no dentro de los datos.'),
    imagenes.length ? h('ul', { class: 'galeria' }, imagenes.map((img, i) => h('li', { class: 'foto-item' },
      imagen(app, img.hash, { alt: `Foto ${i + 1} de ${producto.nombre}`, clase: 'foto-grande' }),
      h('div', { class: 'foto-pie' },
        i === 0 ? h('span', { class: 'estado ok' }, 'Principal') : h('span', { class: 'meta' }, `Foto ${i + 1}`),
        h('span', { class: 'acciones' },
          h('button', { type: 'button', 'aria-label': `Mover foto ${i + 1} hacia adelante`, disabled: ro || i === 0, onclick: () => mover(i, -1) }, '◀'),
          h('button', { type: 'button', 'aria-label': `Mover foto ${i + 1} hacia atrás`, disabled: ro || i === imagenes.length - 1, onclick: () => mover(i, 1) }, '▶'),
          h('button', { type: 'button', disabled: ro, onclick: () => quitar(img) }, 'Quitar')))))) : h('p', { class: 'meta' }, 'Este producto todavía no tiene fotos.'),
    h('div', { class: 'campo' }, h('label', { for: 'subir-fotos' }, 'Agregar fotos'), entrada),
    estadoCarga);
}

// ---------------------------------------------------------------- Variantes
function seccionVariantes(app, cont, detalle, ro) {
  const { producto, variantes } = detalle;
  let editando = null;
  const err = h('div', { 'aria-live': 'assertive' });
  const c = {};
  const entrada = (k, etiqueta, extra = {}) => {
    const el = h('input', { type: 'text', id: `var-${k}`, maxlength: '40', ...extra });
    if (ro) el.disabled = true;
    c[k] = el;
    return h('div', { class: 'campo' }, h('label', { for: `var-${k}` }, etiqueta), el);
  };
  const form = h('form', { class: 'rejilla', novalidate: true, onsubmit: guardar },
    entrada('color', 'Color'), entrada('tamano', 'Tamaño'), entrada('material', 'Material'), entrada('terminacion', 'Terminación'),
    entrada('codigo', 'Código (opcional)', { maxlength: '30' }),
    entrada('precio', 'Precio propio ($, opcional)', { inputmode: 'decimal', maxlength: '20' }));
  const botonGuardar = h('button', { type: 'submit', class: 'primario', disabled: ro }, 'Agregar variante');
  const botonCancelar = h('button', { type: 'button', hidden: true, onclick: () => limpiar() }, 'Cancelar edición');
  form.append(h('div', { class: 'acciones', style: 'grid-column: 1 / -1' }, botonGuardar, botonCancelar));

  function limpiar() {
    editando = null;
    for (const k of Object.keys(c)) c[k].value = '';
    botonGuardar.textContent = 'Agregar variante';
    botonCancelar.hidden = true;
    poner(err);
  }
  function editar(v) {
    editando = v;
    c.color.value = v.atributos.color || ''; c.tamano.value = v.atributos.tamano || ''; c.material.value = v.atributos.material || '';
    c.terminacion.value = v.atributos.terminacion || ''; c.codigo.value = v.codigo || '';
    c.precio.value = v.precioCentavos == null ? '' : centsToInputString(v.precioCentavos);
    botonGuardar.textContent = 'Guardar variante';
    botonCancelar.hidden = false;
    c.color.focus();
  }
  async function guardar(ev) {
    ev.preventDefault();
    let precioCentavos = null;
    try { precioCentavos = c.precio.value.trim() === '' ? null : parseAmountToCents(c.precio.value); } catch (e) { poner(err, h('p', { class: 'lista-errores' }, `Precio propio: ${e.message}`)); return; }
    const datos = { atributos: { color: c.color.value, tamano: c.tamano.value, material: c.material.value, terminacion: c.terminacion.value }, codigo: c.codigo.value, precioCentavos };
    try {
      if (editando) await app.escribir(() => app.productos.actualizarVariante(editando.id, datos));
      else await app.escribir(() => app.productos.agregarVariante(producto.id, datos));
      toast('Variante guardada.', 'ok');
      await ficha(app, contPagina, producto.id, 'colores');
    } catch (e) { poner(err, h('ul', { class: 'lista-errores' }, (e.detalle && Array.isArray(e.detalle) ? e.detalle : [mensajeDeError(e)]).map((m) => h('li', null, m)))); }
  }
  async function eliminar(v) {
    const ok = await confirmar({ titulo: 'Eliminar variante', mensaje: `Se eliminará la variante "${describirVariante(v)}".`, textoOk: 'Eliminar', peligro: true });
    if (!ok) return;
    try { await app.escribir(() => app.productos.eliminarVariante(v.id)); await ficha(app, contPagina, producto.id, 'colores'); } catch (e) { toast(mensajeDeError(e), 'error'); }
  }

  return h('section', { class: 'tarjeta', id: 'variantes' },
    h('h2', null, 'Variantes de venta'),
    variantes.length ? h('div', { class: 'tabla-scroll' }, h('table', { class: 'tabla', 'aria-label': 'variantes' },
      h('thead', null, h('tr', null, ['Variante', 'Código', 'Precio propio', ''].map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', null, variantes.map((v) => h('tr', null,
        h('td', null, describirVariante(v)), h('td', null, v.codigo || '—'), h('td', { class: 'num' }, v.precioCentavos == null ? 'Usa el del producto' : formatARS(v.precioCentavos)),
        h('td', null, h('span', { class: 'acciones' },
          h('button', { type: 'button', disabled: ro, onclick: () => editar(v) }, 'Editar'),
          h('button', { type: 'button', disabled: ro, onclick: () => eliminar(v) }, 'Eliminar')))))))) : h('p', { class: 'meta' }, 'Sin variantes: el producto se vende tal cual.'),
    h('h3', null, 'Agregar o editar variante'), form, err);
}

// ---------------------------------------------------------------- Acciones
function seccionAcciones(app, cont, detalle, ro, claveForm) {
  const { producto } = detalle;
  async function duplicar() {
    try {
      const copia = await app.escribir(() => app.productos.duplicar(producto.id, claveForm));
      toast(`Se creó ${copia.code} como copia inactiva. Revisala antes de activarla.`, 'ok');
      location.hash = `#/productos/${copia.id}`;
    } catch (e) { toast(mensajeDeError(e), 'error'); }
  }
  async function eliminar() {
    const ok = await confirmar({ titulo: 'Eliminar producto', mensaje: [`Se eliminará "${producto.nombre}" (${producto.code}) junto con sus variantes y fotos.`, 'Solo es posible si no tiene recetas, presupuestos, pedidos ni stock. Si tiene historial, marcalo como discontinuado.'], textoOk: 'Eliminar', peligro: true });
    if (!ok) return;
    try { await app.escribir(() => app.productos.eliminar(producto.id)); toast('Producto eliminado.', 'ok'); location.hash = '#/productos'; } catch (e) { toast(mensajeDeError(e), 'error'); }
  }
  return h('section', { class: 'tarjeta' }, h('h2', null, 'Otras acciones'),
    h('p', { class: 'meta' }, 'Duplicar copia datos, variantes y fotos (no el stock ni el historial). La copia queda inactiva con un código nuevo.'),
    h('div', { class: 'acciones' },
      h('button', { type: 'button', disabled: ro, onclick: duplicar }, 'Duplicar producto'),
      h('button', { type: 'button', class: 'peligro', disabled: ro, onclick: eliminar }, 'Eliminar producto')));
}
