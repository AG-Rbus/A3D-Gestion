// Pantalla Presupuestos (cotizador): lista + escalas, editor del presupuesto y editor de ítems con costeo en vivo.
// Rutas: #/presupuestos, #/presupuestos/<id>, #/presupuestos/<id>/item/nuevo, #/presupuestos/<id>/item/<itemId>

import { campoInsumo } from '../componentes/lineaInsumo.js';
import { costoHoraMaquina } from '../../domain/machineRules.js';
import { insignia, listaDisponibilidad } from '../componentes/disponibilidad.js';
import { campoDuracion } from '../componentes/duracion.js';
import { h, poner, toast, confirmar, mensajeDeError } from '../dom.js';
import { dialogoForm } from '../componentes/dialogo.js';
import { parseAmountToCents, centsToInputString, formatARS, parseGramsToCg, formatGrams } from '../../domain/money.js';
import { newId } from '../../domain/hash.js';
import { desdeSlicer } from '../../domain/slicerRules.js';
import { muestraBobina } from './consumo.js';
import { MODOS_ESCALA } from '../../domain/pricing.js';
import { descargarComprobante } from '../comprobante.js';
import { escalarReparto, describirReparto } from '../../domain/jobRules.js';
import { coloresDeVersion } from '../../domain/recipeRules.js';

const ETQ_ESTADO = { borrador: 'Borrador', enviado: 'Enviado', aceptado: 'Aceptado', rechazado: 'Rechazado', vencido: 'Vencido' };
const CLS_ESTADO = { borrador: '', enviado: 'ok', aceptado: 'ok', rechazado: 'error', vencido: 'aviso' };
const ETQ_MODO = { unitario: 'Sobre el precio unitario', subtotal: 'Sobre el subtotal', componente: 'Solo sobre la ganancia' };
const pct = (bp) => (bp == null ? '—' : `${(bp / 100).toFixed(2).replace('.', ',')} %`);
const fechaCorta = (f) => (f ? f.split('-').reverse().join('/') : '—');

export default async function presupuestos(app, cont, { partes = [] } = {}) {
  const [id, sub, itemId] = partes;
  if (!id) return lista(app, cont);
  if (sub === 'item') return editorItem(app, cont, id, itemId === 'nuevo' ? null : itemId);
  return editor(app, cont, id);
}

// ---------------------------------------------------------------- Lista y escalas
async function lista(app, cont) {
  const filas = await app.presupuestos.listar();
  const puede = app.sync.canEdit();
  const clave = newId();
  const nuevo = async () => {
    try { const q = await app.escribir(() => app.presupuestos.crear({}, clave)); location.hash = `#/presupuestos/${q.id}`; } catch (e) { toast(mensajeDeError(e), 'error'); }
  };
  const vacio = h('section', { class: 'tarjeta vacio' },
    h('h2', null, 'Todavía no hay presupuestos'),
    h('p', null, 'El cotizador calcula el costo real de fabricar una pieza (filamento, tiempo de máquina, electricidad, mano de obra e insumos), le aplica tu margen o recargo y arma un comprobante en PDF para tu cliente.'),
    h('p', { class: 'meta' }, 'Antes de cotizar conviene cargar en Configuración las tarifas (electricidad, mano de obra) y el margen objetivo, y tener bobinas con su costo cargadas.'),
    puede ? h('p', null, h('button', { type: 'button', class: 'primario', onclick: nuevo }, 'Crear el primer presupuesto')) : h('p', { class: 'meta' }, 'Esta PC está en solo lectura.'));
  if (!filas.length) { poner(cont, vacio, await seccionEscalas(app)); return; }
  const clientes = new Map((await app.clientes.listar({ incluirArchivados: true })).map((c) => [c.id, c.nombre]));
  const nombre = (f) => f.clienteNombre || clientes.get(f.customerId) || 'Sin cliente';
  const estado = { texto: '', filtro: 'abiertos' };
  const FILTROS = [['abiertos', 'Abiertos', (f) => ['borrador', 'enviado'].includes(f.estadoEfectivo)], ['aceptado', 'Aceptados', (f) => f.estadoEfectivo === 'aceptado'], ['todos', 'Todos', () => true]];
  const buscar = h('input', { type: 'search', id: 'pre-buscar', placeholder: 'Buscar por número o cliente', 'aria-label': 'Buscar presupuesto' });
  const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Filtrar presupuestos', style: 'margin-bottom:12px' });
  const listaEl = h('div', { class: 'lista-tarjetas', id: 'pre-lista' });
  const pintar = () => {
    const q = estado.texto.trim().toLowerCase(); const cond = FILTROS.find(([k]) => k === estado.filtro)[2];
    const r = filas.filter((f) => cond(f) && (!q || `${f.numero} ${nombre(f)} ${f.clienteContacto}`.toLowerCase().includes(q))).sort((a, b) => String(b.numero).localeCompare(String(a.numero)));
    poner(chips, FILTROS.map(([k, t, c]) => h('button', { type: 'button', class: 'chip', 'aria-pressed': String(estado.filtro === k), onclick: () => { estado.filtro = k; pintar(); } }, `${t} · ${filas.filter(c).length}`)));
    poner(listaEl, r.length ? r.map((f) => h('a', { class: 'item-tarjeta', href: `#/presupuestos/${f.id}` },
      h('div', { class: 'cuerpo' }, h('div', { class: 'entre' }, h('span', { class: 'titulo' }, nombre(f)), h('b', null, formatARS(f.totales?.totalCentavos ?? 0))),
        h('div', { class: 'entre chico suave' }, h('span', null, `${f.numero} · ${fechaCorta(f.fechaEmision || f.fecha)}`), h('span', { class: `estado ${CLS_ESTADO[f.estadoEfectivo]}` }, ETQ_ESTADO[f.estadoEfectivo]))))) : h('p', { class: 'suave' }, 'No hay presupuestos que coincidan.'));
  };
  buscar.addEventListener('input', () => { estado.texto = buscar.value; pintar(); });
  poner(cont,
    h('div', { class: 'fila', style: 'margin-bottom:10px' }, buscar, puede ? h('button', { type: 'button', class: 'primario', id: 'pre-nuevo', onclick: nuevo, style: 'flex:none' }, '+ Nuevo') : null),
    chips, listaEl, h('div', { style: 'height:16px' }), await seccionEscalas(app));
  pintar();
}

async function seccionEscalas(app) {
  const [escalas, productos] = await Promise.all([app.escalas.listar(), app.productos.listar()]);
  const prod = new Map(productos.map((p) => [p.id, p]));
  const puede = app.sync.canEdit();
  const refrescar = () => { location.hash = '#/presupuestos'; window.dispatchEvent(new HashChangeEvent('hashchange')); };
  const form = async (t = null) => {
    const v = await dialogoForm({ titulo: t ? 'Editar escala' : 'Nueva escala por cantidad', textoOk: t ? 'Guardar' : 'Agregar',
      texto: 'Descuento automático cuando se cotiza esta cantidad o más. Se aplica una sola vez.',
      campos: [
        { nombre: 'desde', etiqueta: 'Desde (unidades)', valor: t ? String(t.desdeCantidad) : '', inputmode: 'numeric', obligatorio: true },
        { nombre: 'modo', etiqueta: 'Se aplica', tipo: 'select', valor: t?.modo || 'unitario', opciones: MODOS_ESCALA.map((m) => [m, ETQ_MODO[m]]) },
        { nombre: 'tipo', etiqueta: 'Tipo de descuento', tipo: 'select', valor: t?.tipo || 'pct', opciones: [['pct', 'Porcentaje'], ['monto', 'Monto fijo ($)']] },
        { nombre: 'valor', etiqueta: 'Valor', valor: t ? (t.tipo === 'pct' ? String(t.valor).replace('.', ',') : centsToInputString(t.valor)) : '', inputmode: 'decimal', obligatorio: true },
        { nombre: 'producto', etiqueta: 'Alcance', tipo: 'select', valor: t?.productId || '', opciones: [['', 'Todos los productos'], ...productos.map((p) => [p.id, `Solo ${p.code} · ${p.nombre}`])] }],
      validar: (x) => { try { if (x.tipo === 'pct') { const n = Number(x.valor.replace(',', '.')); return Number.isFinite(n) ? [] : ['El porcentaje no es válido.']; } parseAmountToCents(x.valor); return []; } catch (e) { return [e.message]; } } });
    if (!v) return;
    const datos = { desdeCantidad: Number(v.desde), modo: v.modo, tipo: v.tipo, valor: v.tipo === 'pct' ? Number(v.valor.replace(',', '.')) : parseAmountToCents(v.valor), productId: v.producto || null };
    try { await app.escribir(() => (t ? app.escalas.actualizar(t.id, datos) : app.escalas.crear(datos, newId()))); toast('Escala guardada.', 'ok'); refrescar(); } catch (e) { toast(mensajeDeError(e), 'error'); }
  };
  return h('details', { class: 'tarjeta', open: escalas.length > 0 }, h('summary', null, `Escalas por cantidad (${escalas.length})`),
    h('p', { class: 'meta' }, 'Arranca vacía: no se aplica ningún descuento hasta que cargues escalas. Si un producto tiene escalas propias, ignora las globales.'),
    escalas.length ? h('div', { class: 'tabla-scroll' }, h('table', { class: 'tabla', 'aria-label': 'escalas' },
      h('thead', null, h('tr', null, ['Desde', 'Alcance', 'Se aplica', 'Descuento', ''].map((t, i) => h('th', { scope: 'col', class: i === 3 ? 'num' : false }, t)))),
      h('tbody', null, escalas.map((t) => h('tr', null,
        h('td', null, `${t.desdeCantidad} u.`), h('td', null, t.productId ? `${prod.get(t.productId)?.code || '?'} · ${prod.get(t.productId)?.nombre || ''}` : 'Todos'), h('td', null, ETQ_MODO[t.modo]),
        h('td', { class: 'num' }, t.tipo === 'pct' ? `${String(t.valor).replace('.', ',')} %` : formatARS(t.valor)),
        h('td', null, puede ? h('span', { class: 'acciones' }, h('button', { type: 'button', onclick: () => form(t) }, 'Editar'),
          h('button', { type: 'button', onclick: async () => { if (await confirmar({ titulo: 'Quitar escala', mensaje: `¿Quitar la escala desde ${t.desdeCantidad} unidades? Los presupuestos ya emitidos no cambian.`, textoOk: 'Quitar', peligro: true })) { try { await app.escribir(() => app.escalas.eliminar(t.id)); refrescar(); } catch (e) { toast(mensajeDeError(e), 'error'); } } } }, 'Quitar')) : null)))))) : null,
    puede ? h('div', { class: 'acciones' }, h('button', { type: 'button', onclick: () => form() }, 'Agregar escala')) : null);
}

// ---------------------------------------------------------------- Editor del presupuesto
async function editor(app, cont, id) {
  let det;
  try { det = await app.presupuestos.obtener(id); } catch (e) {
    poner(cont, h('section', { class: 'tarjeta' }, h('p', { class: 'lista-errores' }, e.message), h('p', null, h('a', { href: '#/presupuestos' }, 'Volver a la lista'))));
    return;
  }
  const { cotizacion: q, items, snapshot } = det;
  const borrador = q.estado === 'borrador';
  const ro = !app.sync.canEdit();
  const editable = borrador && !ro;
  const refrescar = () => editor(app, cont, id);
  const accion = async (fn, ok, despues) => { try { const r = await app.escribir(fn); if (ok) toast(ok, 'ok'); await (despues ? despues(r) : refrescar()); } catch (e) { toast(mensajeDeError(e), 'error'); } };
  const t = q.totales;
  const ivaOn = q.ivaActivo;

  // ---- Cabecera
  const campos = {};
  const errores = h('div', { 'aria-live': 'assertive' });
  const mostrar = (l) => poner(errores, l.length ? h('ul', { class: 'lista-errores' }, l.map((m) => h('li', null, m))) : null);
  const ctl = (n, v, extra = {}) => { const el = h('input', { id: `pre-${n}`, type: 'text', value: v ?? '', disabled: !editable, ...extra }); campos[n] = el; return el; };
  const chk = (n, v, et) => { const el = h('input', { id: `pre-${n}`, type: 'checkbox', checked: !!v, disabled: !editable }); campos[n] = el; return h('label', { class: 'casilla', for: `pre-${n}` }, el, et); };
  const campo = (n, et, el, ayuda, ancho) => h('div', { class: `campo${ancho ? ' ancho' : ''}` }, h('label', { for: `pre-${n}` }, et), el, ayuda ? h('span', { class: 'ayuda' }, ayuda) : null);
  const area = (n, v) => { const el = h('textarea', { id: `pre-${n}`, value: v ?? '', disabled: !editable }); campos[n] = el; return el; };
  const dg = q.descuentoGlobal || { tipo: 'pct', valor: 0 };
  const selDg = h('select', { id: 'pre-dgTipo', 'aria-label': 'Tipo de descuento: porcentaje o monto', disabled: !editable }, h('option', { value: 'pct', selected: dg.tipo === 'pct' }, '%'), h('option', { value: 'monto', selected: dg.tipo === 'monto' }, '$'));
  campos.dgTipo = selDg;

  async function guardarCabecera(ev) {
    ev.preventDefault();
    try {
      const num = (x, n) => { const v = Number(String(x).trim().replace(',', '.')); if (!Number.isFinite(v)) throw new Error(`"${n}" no es un número válido.`); return v; };
      const dgTxt = campos.dgValor.value.trim();
      const descuentoGlobal = dgTxt === '' || Number(dgTxt.replace(',', '.')) === 0 ? null : { tipo: selDg.value, valor: selDg.value === 'pct' ? num(dgTxt, 'Descuento') : parseAmountToCents(dgTxt) };
      const cambios = {
        clienteNombre: campos.cliente.value, clienteContacto: campos.contacto.value, vigenciaDias: num(campos.vigencia.value, 'Vigencia'), plazoFabricacion: campos.plazo.value,
        condicionesPago: campos.condiciones.value, anticipo: { activo: campos.anticipoOn.checked, pct: num(campos.anticipoPct.value || '0', 'Anticipo') },
        observaciones: campos.obs.value, notasInternas: campos.notas.value, ivaActivo: campos.iva.checked, ivaPct: num(campos.ivaPct.value || '0', 'IVA'), descuentoGlobal
      };
      await app.escribir(() => app.presupuestos.actualizarCabecera(id, cambios));
      toast('Datos guardados.', 'ok'); await refrescar();
    } catch (e) { mostrar([mensajeDeError(e)]); }
  }

  const formCab = h('form', { onsubmit: guardarCabecera, novalidate: true },
    h('section', { class: 'tarjeta' },
      h('div', { class: 'rejilla' }, campo('cliente', 'Cliente', ctl('cliente', q.clienteNombre)), campo('contacto', 'Contacto (teléfono o correo)', ctl('contacto', q.clienteContacto))),
      h('details', { class: 'detalle', style: 'margin-top:12px' }, h('summary', null, 'Plazo, condiciones, seña, IVA y descuento'),
      h('div', { class: 'rejilla' },
        campo('vigencia', 'Vigencia (días)', ctl('vigencia', q.vigenciaDias, { inputmode: 'numeric' }), borrador ? 'Corre desde la fecha de emisión.' : `Válido hasta ${fechaCorta(q.validaHasta)}.`),
        campo('plazo', 'Plazo de fabricación', ctl('plazo', q.plazoFabricacion, { placeholder: 'Ej.: 7 días hábiles' })),
        h('div', { class: 'campo' }, chk('iva', ivaOn, 'Incluir IVA'), h('div', { style: 'display:flex;gap:6px;align-items:center' }, h('span', { class: 'meta' }, 'Alícuota'), ctl('ivaPct', q.ivaPct, { inputmode: 'decimal', style: 'max-width:90px', 'aria-label': 'Alícuota de IVA (%)' }), h('span', { class: 'meta' }, '%'))),
        h('div', { class: 'campo' }, chk('anticipoOn', q.anticipo?.activo, 'Pedir anticipo'), h('div', { style: 'display:flex;gap:6px;align-items:center' }, h('span', { class: 'meta' }, 'Anticipo'), ctl('anticipoPct', q.anticipo?.pct ?? 0, { inputmode: 'decimal', style: 'max-width:90px', 'aria-label': 'Porcentaje de anticipo' }), h('span', { class: 'meta' }, '%'))),
        campo('dg', 'Descuento global', h('div', { style: 'display:flex;gap:6px' }, ctl('dgValor', dg.valor ? (dg.tipo === 'pct' ? String(dg.valor).replace('.', ',') : centsToInputString(dg.valor)) : '', { inputmode: 'decimal', 'aria-label': 'Valor del descuento global' }), selDg), 'Opcional, sobre el subtotal y antes del IVA.'),
        campo('condiciones', 'Condiciones de pago', area('condiciones', q.condicionesPago), null, true),
        campo('obs', 'Observaciones (salen en el comprobante)', area('obs', q.observaciones), null, true),
        campo('notas', 'Notas internas (no salen en el comprobante)', area('notas', q.notasInternas), null, true))),
      errores, editable ? h('div', { class: 'acciones' }, h('button', { type: 'submit', class: 'primario' }, 'Guardar datos')) : null));

  // ---- Ítems
  const bajoCosto = items.filter((i) => i.calculado.linea.bajoCosto);
  // Disponibilidad: solo mientras el presupuesto no se convirtió en pedido (después los materiales ya figuran como comprometidos).
  let disp = null;
  if (items.length && !q.orderId && ['borrador', 'enviado'].includes(q.estado)) {
    try { disp = await app.disponibilidad.evaluar(items.map((i) => ({ id: i.id, descripcion: i.descripcion, entrada: i.entrada, productId: i.productId, variantId: i.variantId, recipeVersionId: i.recipeVersionId }))); } catch { disp = null; }
  }
  const coloresDe = (i) => (Array.isArray(i.entrada.reparto) && i.entrada.reparto.length ? describirReparto(i.entrada.reparto) : (i.entrada.color || ''));
  const tablaItems = items.length ? h('div', { class: 'lista-tarjetas', 'aria-label': 'ítems del presupuesto' }, items.map((i) => {
    const l = i.calculado.linea; const c = i.calculado.costo;
    return h('article', { class: 'tarjeta', style: 'margin:0;display:flex;flex-direction:column;gap:10px' },
      h('div', { class: 'entre', style: 'align-items:flex-start' },
        h('div', { style: 'min-width:0' }, h('a', { href: `#/presupuestos/${id}/item/${i.id}`, style: 'font-weight:600;font-size:1rem;color:var(--texto);text-decoration:none' }, i.descripcion),
          coloresDe(i) ? h('div', { class: 'chico suave' }, coloresDe(i)) : null),
        h('div', { style: 'text-align:right;flex:none' }, h('div', { class: 'num-grande', style: 'font-size:1.2rem' }, formatARS(l.subtotalCentavos)),
          h('div', { class: 'chico suave' }, `${i.entrada.cantidad} × ${formatARS(l.precioEfectivoUnitarioCentavos)}`))),
      h('div', { class: 'fila', style: 'flex-wrap:wrap;gap:6px' },
        disp ? insignia(disp.porItem[i.id].estado, { 'data-item': i.id, class: undefined }) : null,
        l.bajoCosto ? h('span', { class: 'estado error' }, 'Bajo costo') : null, l.escala ? h('span', { class: 'estado ok' }, 'Escala') : null),
      h('details', { class: 'detalle' }, h('summary', null, 'Ver detalle'),
        h('div', { class: 'cifras' },
          h('div', null, h('div', { class: 'et' }, 'Costo c/u'), h('div', { class: 'va' }, formatARS(c.unitarioCentavos))),
          h('div', null, h('div', { class: 'et' }, 'Margen'), h('div', { class: 'va' }, pct(l.margenEquivalenteBp))),
          h('div', null, h('div', { class: 'et' }, 'Ganancia'), h('div', { class: 'va' }, formatARS(l.subtotalCentavos - c.unitarioCentavos * i.entrada.cantidad)))),
        h('div', { class: 'acciones' }, h('a', { class: 'boton', href: `#/presupuestos/${id}/item/${i.id}` }, editable ? 'Editar' : 'Ver cálculo'),
          editable ? h('button', { type: 'button', onclick: async () => { if (await confirmar({ titulo: 'Quitar ítem', mensaje: `¿Quitar "${i.descripcion}" del presupuesto?`, textoOk: 'Quitar', peligro: true })) await accion(() => app.presupuestos.eliminarItem(i.id), 'Ítem quitado.'); } }, 'Quitar') : null)));
  })) : h('p', { class: 'meta' }, 'Todavía no agregaste ítems.');

  // ---- Acciones
  async function emitir() {
    const ok = await confirmar({ titulo: `Emitir ${q.numero}`, textoOk: 'Emitir presupuesto',
      mensaje: ['Al emitir se congelan los precios y costos con la configuración de hoy: un cambio posterior de tarifas o recetas no lo modifica.', 'Después no se puede editar; si hace falta cambiar algo se duplica.'] });
    if (!ok) return;
    const clave = newId();
    try { await app.escribir(() => app.presupuestos.emitir(id, {}, clave)); toast('Presupuesto emitido.', 'ok'); await refrescar(); } catch (e) {
      if (e.codigo !== 'BAJO_COSTO') { toast(mensajeDeError(e), 'error'); return; }
      const si = await confirmar({ titulo: 'Precio por debajo del costo', peligro: true, textoOk: 'Emitir con pérdida',
        mensaje: [e.message, `Ítems: ${(e.detalle.items.length ? e.detalle.items : ['el total del presupuesto']).join(', ')}.`] });
      if (si) await accion(() => app.presupuestos.emitir(id, { confirmaBajoCosto: true }, clave), 'Presupuesto emitido.');
    }
  }
  async function rechazar() {
    const v = await dialogoForm({ titulo: `Rechazar ${q.numero}`, textoOk: 'Marcar como rechazado', campos: [{ nombre: 'motivo', etiqueta: 'Motivo (opcional)' }] });
    if (v) await accion(() => app.presupuestos.rechazar(id, v.motivo), 'Presupuesto marcado como rechazado.');
  }
  async function convertir() {
    const clientes = await app.clientes.listar();
    const sugeridos = q.clienteNombre ? await app.clientes.buscarSimilares({ nombre: q.clienteNombre, telefono: q.clienteContacto, email: q.clienteContacto }) : [];
    const v = await dialogoForm({ titulo: `Convertir ${q.numero} en pedido`, textoOk: 'Convertir en pedido',
      texto: ['El pedido conserva los importes y costos del presupuesto tal como se emitieron, y el presupuesto pasa a «Aceptado».', q.estadoEfectivo === 'vencido' ? `Atención: este presupuesto venció el ${fechaCorta(q.validaHasta)}.` : ''].filter(Boolean),
      campos: [{ nombre: 'cliente', etiqueta: 'Cliente', tipo: 'select', valor: sugeridos[0]?.id ?? '__nuevo', opciones: [['__nuevo', q.clienteNombre ? `Crear cliente nuevo: ${q.clienteNombre}` : 'Crear cliente nuevo'], ...clientes.map((c) => [c.id, `${c.codigo} · ${c.nombre}`])], ayuda: sugeridos.length ? 'Se preseleccionó un cliente existente parecido.' : '' },
        { nombre: 'nombre', etiqueta: 'Nombre del cliente nuevo', valor: q.clienteNombre || '', ayuda: 'Solo si elegiste crear uno nuevo.' }, { nombre: 'entrega', etiqueta: 'Fecha de entrega prevista (AAAA-MM-DD, opcional)' }],
      validar: (x) => (x.cliente === '__nuevo' && !x.nombre.trim() ? ['Escribí el nombre del cliente nuevo.'] : (x.entrega.trim() && !/^\d{4}-\d{2}-\d{2}$/.test(x.entrega.trim()) ? ['La fecha debe tener el formato AAAA-MM-DD.'] : [])) });
    if (!v) return;
    const cliente = v.cliente === '__nuevo' ? { nuevo: { nombre: v.nombre, telefono: /^[\d\s()+-]+$/.test(q.clienteContacto || '') ? q.clienteContacto : '', email: /@/.test(q.clienteContacto || '') ? q.clienteContacto : '' } } : { id: v.cliente };
    const clave = newId();
    const datos = { cliente, fechaEntregaPrevista: v.entrega.trim() || null };
    const ir = (o) => { location.hash = `#/pedidos/${o.id}`; };
    try { const o = await app.escribir(() => app.presupuestos.convertirEnPedido(id, datos, clave)); toast(`Pedido ${o.numero} creado.`, 'ok'); ir(o); } catch (e) {
      if (e.codigo !== 'VENCIDO') { toast(mensajeDeError(e), 'error'); return; }
      if (await confirmar({ titulo: 'Presupuesto vencido', textoOk: 'Convertir igualmente', mensaje: [e.message] })) await accion(() => app.presupuestos.convertirEnPedido(id, { ...datos, confirmaVencido: true }, clave), 'Pedido creado.', ir);
    }
  }
  async function pdf() {
    try { await descargarComprobante(app, id); } catch (e) { toast(mensajeDeError(e), 'error'); }
  }

  const fila = (tx, v, extra = {}) => h('div', { class: 'entre' }, h('span', { class: 'suave' }, tx), h('span', extra, v));
  poner(cont,
    h('div', { class: 'entre', style: 'margin-bottom:12px' },
      h('div', null, h('div', { class: 'num-grande', style: 'font-size:1.4rem' }, q.numero),
        h('div', { class: 'chico suave' }, q.fechaEmision ? `Emitido el ${fechaCorta(q.fechaEmision)} · válido hasta ${fechaCorta(q.validaHasta)}` : `Borrador · válido ${q.vigenciaDias} días desde que lo emitas`, q.motivoRechazo ? ` · ${q.motivoRechazo}` : '')),
      h('span', { class: `estado ${CLS_ESTADO[q.estadoEfectivo]}` }, ETQ_ESTADO[q.estadoEfectivo])),
    formCab,
    h('div', { class: 'entre', style: 'margin:6px 0 10px' }, h('h2', { style: 'margin:0' }, 'Ítems'), h('span', { class: 'chico suave' }, `${items.length} ${items.length === 1 ? 'pieza' : 'piezas'}`)),
    tablaItems,
    editable ? h('a', { class: 'boton', href: `#/presupuestos/${id}/item/nuevo`, id: 'agregar-item', style: 'display:flex;justify-content:center;margin:10px 0 16px;border:1.5px dashed var(--primario);color:var(--primario);font-weight:600' }, '+ Agregar ítem') : h('div', { style: 'height:16px' }),
    h('section', { class: 'tarjeta', style: 'display:flex;flex-direction:column;gap:10px' },
      fila('Subtotal', formatARS(t.subtotalCentavos)),
      t.descuentoGlobalCentavos ? fila('Descuento', `− ${formatARS(t.descuentoGlobalCentavos)}`) : null,
      ivaOn ? fila(`IVA ${String(q.ivaPct).replace('.', ',')} %`, formatARS(t.ivaCentavos)) : null,
      h('div', { class: 'entre', style: 'border-top:1px solid var(--borde);padding-top:10px' }, h('b', null, ivaOn ? 'Total con IVA' : 'Total'),
        h('span', { class: 'num-grande', id: 'total-presupuesto', style: 'color:var(--primario)' }, formatARS(t.totalCentavos))),
      q.anticipo?.activo ? h('div', { class: 'chico suave', style: 'text-align:right' }, `Seña ${q.anticipo.pct} %: ${formatARS(Math.round(t.totalCentavos * q.anticipo.pct / 100))}`) : null,
      h('details', { class: 'detalle' }, h('summary', null, 'Ver detalle'),
        h('p', { class: 'chico', style: 'margin:0' }, `Uso interno (no sale en el PDF): costo total ${formatARS(t.costoTotalCentavos)} · ganancia estimada ${formatARS(t.gananciaCentavos)}.${snapshot?.confirmoBajoCosto ? ' Se emitió con precios por debajo del costo (confirmado).' : ''}`)),
      (bajoCosto.length || t.bajoCosto) ? h('p', { class: 'lista-avisos' }, 'Hay precios por debajo del costo. Revisá los ítems marcados o el descuento.') : null),
    disp ? h('details', { class: 'tarjeta', id: 'disponibilidad-presupuesto' }, h('summary', null, `¿Tengo con qué fabricarlo?`),
      h('p', { class: 'meta' }, 'Compara lo que hace falta con tu inventario y con lo que ya necesitan los pedidos en curso. No reserva nada.'),
      listaDisponibilidad({ lineas: disp.lineas, terminado: null })) : null,
    h('div', { class: 'rejilla', style: 'grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-top:6px' },
      h('button', { type: 'button', onclick: pdf, disabled: !items.length }, borrador ? 'Ver PDF' : 'Descargar PDF'),
      editable ? h('button', { type: 'button', class: 'primario', onclick: emitir, disabled: !items.length }, 'Emitir') : null,
      !ro && q.estado === 'enviado' && !q.orderId ? h('button', { type: 'button', class: 'primario', id: 'convertir-pedido', onclick: convertir }, 'Aceptado: crear pedido') : null,
      q.orderId ? h('a', { class: 'boton primario', href: `#/pedidos/${q.orderId}` }, 'Ver el pedido') : null),
    !ro ? h('div', { class: 'acciones' },
      h('button', { type: 'button', onclick: () => accion(() => app.presupuestos.duplicar(id, newId()), 'Presupuesto duplicado como borrador.', (n) => { location.hash = `#/presupuestos/${n.id}`; }) }, 'Duplicar'),
      q.estado === 'enviado' ? h('button', { type: 'button', onclick: rechazar }, 'Marcar rechazado') : null,
      editable ? h('button', { type: 'button', class: 'peligro', onclick: async () => { if (await confirmar({ titulo: 'Eliminar borrador', mensaje: `¿Eliminar el borrador ${q.numero}?`, textoOk: 'Eliminar', peligro: true })) await accion(() => app.presupuestos.eliminar(id), 'Borrador eliminado.', () => { location.hash = '#/presupuestos'; }); } }, 'Eliminar') : null) : null);
}

// ---------------------------------------------------------------- Editor de ítem con costeo en vivo
const decimal = (txt, n, { entero = false } = {}) => {
  const t = String(txt).trim().replace(',', '.');
  if (t === '') return null;
  const v = Number(t);
  if (!Number.isFinite(v)) throw new Error(`"${n}" no es un número válido.`);
  if (entero && !Number.isInteger(v)) throw new Error(`"${n}" debe ser un número entero.`);
  return v;
};
const gCg = (t, n) => { const s = String(t).trim(); if (s === '') return null; try { return parseGramsToCg(s); } catch { throw new Error(`"${n}" no es un número válido de gramos.`); } };
const money = (t) => (String(t).trim() === '' ? null : parseAmountToCents(t));

async function editorItem(app, cont, quoteId, itemId) {
  let det;
  try { det = await app.presupuestos.obtener(quoteId); } catch (e) {
    poner(cont, h('section', { class: 'tarjeta' }, h('p', { class: 'lista-errores' }, e.message), h('p', null, h('a', { href: '#/presupuestos' }, 'Volver'))));
    return;
  }
  const q = det.cotizacion;
  const item = itemId ? det.items.find((i) => i.id === itemId) : null;
  if (itemId && !item) { poner(cont, h('section', { class: 'tarjeta' }, h('p', { class: 'lista-errores' }, 'No existe ese ítem.'), h('a', { href: `#/presupuestos/${quoteId}` }, 'Volver'))); return; }
  const editable = q.estado === 'borrador' && app.sync.canEdit() && !(item && item.congelado);
  const recetas = (await app.recetas.listar()).filter((r) => r.vigente && r.estado !== 'descontinuada');
  const productos = await app.productos.listar();
  const otrosItems = det.items.filter((i) => i.id !== itemId).map((i) => ({ id: i.id, entrada: i.entrada, productId: i.productId, variantId: i.variantId, recipeVersionId: i.recipeVersionId }));
  const evaluaDisp = !q.orderId && ['borrador', 'enviado'].includes(q.estado);
  const maquinas = (await app.maquinas.listar()).filter((m) => !m.deletedAt && m.estado !== 'fuera_de_servicio');
  const bobinas = await app.inventario.listarBobinas({ incluirDescartadas: false });

  const en0 = item ? item.entrada : { cantidad: 1, piezasPorPlaca: 1, gramosPlacaCg: null, gramosSoporteCg: 0, mermaPct: null, minImpresionPlaca: null, minPreparacion: 0, minManualUnidad: 0, potenciaW: null, usoMaquinaHoraCentavos: null, materialTipo: '', color: '', materialRef: null, lineas: [], indirectos: [] };
  const est = {
    productId: item?.productId || null, variantId: item?.variantId || null, recipeVersionId: item?.recipeVersionId || null,
    lineas: [...(en0.lineas || [])], indirectos: [...(en0.indirectos || [])], materialRef: en0.materialRef || null
  };
  const precio0 = item ? item.precio : { metodo: 'margen', margenPct: null, recargoPct: null, manualCentavos: null, ajusteCentavos: 0 };
  const settings = await app.settings.get();
  const campos = {};
  const errores = h('div', { 'aria-live': 'assertive' });
  const mostrar = (l) => poner(errores, l.length ? h('ul', { class: 'lista-errores' }, l.map((m) => h('li', null, m))) : null);
  const g2 = (cg) => (cg == null ? '' : formatGrams(cg).replace(' g', ''));
  const ctl = (n, v, extra = {}) => {
    const el = h('input', { id: `it-${n}`, type: 'text', value: v ?? '', disabled: !editable, ...extra });
    el.addEventListener('input', programar); campos[n] = el; return el;
  };
  const dur = (n, v) => { const el = campoDuracion({ id: `it-${n}`, valorMin: v, disabled: !editable }); el.addEventListener('input', programar); campos[n] = el; return el; };
  const campo = (n, et, el, ayuda, ancho) => h('div', { class: `campo${ancho ? ' ancho' : ''}` }, h('label', { for: `it-${n}` }, et), el, ayuda ? h('span', { class: 'ayuda' }, ayuda) : null);

  const selReceta = h('select', { id: 'it-receta', disabled: !editable },
    h('option', { value: '' }, '— trabajo personalizado (cargo los datos a mano) —'),
    recetas.map((r) => h('option', { value: r.vigente.id, selected: r.vigente.id === est.recipeVersionId }, `${r.producto.code} · ${r.producto.nombre} — ${r.nombre} (v${r.vigente.numero})`)));
  const selProd = h('select', { id: 'it-producto', disabled: !editable }, h('option', { value: '' }, '— sin producto asociado —'), productos.map((p) => h('option', { value: p.id, selected: p.id === est.productId }, `${p.code} · ${p.nombre}`)));
  const selMetodo = h('select', { id: 'it-metodo', disabled: !editable }, [['margen', 'Margen sobre el precio'], ['recargo', 'Recargo sobre el costo'], ['manual', 'Precio manual']].map(([v, t]) => h('option', { value: v, selected: v === precio0.metodo }, t)));
  selMetodo.addEventListener('change', programar); selProd.addEventListener('change', programar); campos.metodo = selMetodo;
  const descripcion = ctl('descripcion', item?.descripcion || '');
  const vista = h('div', { 'aria-live': 'polite', id: 'vista-previa' });
  const vistaDisp = h('div', { 'aria-live': 'polite', id: 'vista-disponibilidad' });
  const resumenPrecio = h('div', { 'aria-live': 'polite', id: 'it-precio' }, h('p', { class: 'meta', style: 'margin:0' }, 'Completá los datos para ver el precio.'));
  const ayudaRef = h('span', { class: 'ayuda', id: 'it-ref-ayuda' });
  const ayudaMaq = h('span', { class: 'ayuda', id: 'it-maq-ayuda' });
  const g1 = (cg) => formatGrams(cg);
  const selMaq = h('select', { id: 'it-maquina', disabled: !editable }, h('option', { value: '' }, '— sin asignar (cargo los datos a mano) —'),
    maquinas.map((m) => h('option', { value: m.id, selected: m.id === en0.machineId }, `${m.codigo} · ${m.nombre}`)));
  campos.maquina = selMaq;
  const selBob = h('select', { id: 'it-bobina', disabled: !editable }, h('option', { value: '' }, '— promedio del material —'),
    bobinas.map((b) => h('option', { value: b.id, selected: b.id === en0.spoolId }, `${b.codigo} · ${b.material} ${b.color} · quedan ${g1(b.saldoCache ?? 0)}`)));
  campos.bobina = selBob;
  const bobinaElegida = () => bobinas.find((b) => b.id === selBob.value) || null;
  /** Copia los datos de la máquina elegida (quedan editables). */
  function copiarMaquina() {
    const m = maquinas.find((x) => x.id === selMaq.value);
    if (!m) { ayudaMaq.textContent = ''; programar(); return; }
    const hora = costoHoraMaquina(m);
    const falta = [];
    if (m.potenciaW != null) campos.potencia.value = m.potenciaW; else falta.push('potencia');
    if (hora.origen !== 'sin_datos') campos.usoHora.value = centsToInputString(hora.centavos); else falta.push('desgaste/uso');
    ayudaMaq.textContent = `Tomado de ${m.codigo}${falta.length ? `; ${m.codigo} no tiene cargado: ${falta.join(' ni ')} (completalo en Máquinas o acá)` : ''}. Podés corregirlo para este presupuesto.`;
    programar();
  }
  selMaq.addEventListener('change', copiarMaquina);
  /** Copia material y color de la bobina elegida; el costo sale de esa bobina. */
  function copiarBobina() {
    const b = bobinaElegida();
    if (b) { campos.matTipo.value = b.material; campos.color.value = b.color; campos.kg.value = ''; }
    programar();
  }
  selBob.addEventListener('change', copiarBobina);

  async function aplicarReceta() {
    if (!selReceta.value) { est.recipeVersionId = null; programar(); return; }
    try {
      const q0 = Math.max(1, Number(campos.cantidad.value) || 1);
      const en = await app.presupuestos.entradaDesdeReceta(selReceta.value, q0);
      est.recipeVersionId = selReceta.value; est.lineas = en.lineas; est.materialRef = en.materialRef;
      const r = recetas.find((x) => x.vigente.id === selReceta.value);
      if (!campos.descripcion.value.trim()) campos.descripcion.value = r.producto.nombre;
      selProd.value = r.producto.id;
      const set = (k, v) => { campos[k].value = v ?? ''; };
      set('gramos', g2(en.gramosPlacaCg)); set('soporte', g2(en.gramosSoporteCg)); set('merma', en.mermaPct ?? ''); set('piezas', en.piezasPorPlaca); set('tImp', en.minImpresionPlaca);
      set('tPrep', en.minPreparacion); set('tMan', en.minManualUnidad); set('potencia', en.potenciaW ?? ''); set('usoHora', en.usoMaquinaHoraCentavos == null ? '' : centsToInputString(en.usoMaquinaHoraCentavos));
      set('matTipo', en.materialTipo); set('color', en.color); set('kg', ''); selBob.value = ''; selMaq.value = en.machineId || ''; ayudaMaq.textContent = en.machineId ? 'Tomado de la impresora de la receta. Podés corregirlo.' : '';
      cn.n = nDeReceta(); cn.gr = null; selNColores.value = String(cn.n); pintarSegBobinas(); pintarGramos(); pintarColores(); pintarLineas(); programar();
    } catch (e) { mostrar([mensajeDeError(e)]); }
  }
  selReceta.addEventListener('change', aplicarReceta);


  // ---- Colores del lote: un color / multicolor por recetas, o un surtido repartido en varias combinaciones
  const coloresConocidos = [...new Set(bobinas.map((b) => b.color).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
  const rep = { filas: (Array.isArray(en0.reparto) ? en0.reparto : []).map((l) => ({ unidades: l.unidades, colores: [...(l.colores || [])] })), surtido: Array.isArray(en0.reparto) && en0.reparto.length > 1 };
  const recetaSel = () => recetas.find((x) => x.vigente.id === selReceta.value);
  const nDeReceta = () => { const v = recetaSel()?.vigente; return v?.tipoImpresion === 'multicolor' ? coloresDeVersion(v).length : 1; };
  const MAX_COL = 6;
  const cn = { n: Array.isArray(en0.coloresDef) && en0.coloresDef.length ? en0.coloresDef.length : nDeReceta(),
    gr: Array.isArray(en0.coloresDef) ? en0.coloresDef.map((c) => ({ gramosCg: c.gramosCg ?? null, soporteCg: c.soporteCg ?? 0 })) : null };
  const etiquetasColor = () => Array.from({ length: cn.n }, (_, i) => `Color ${i + 1}`);
  const bobSel = Array.isArray(en0.coloresDef) && en0.coloresDef.length ? en0.coloresDef.map((c) => c.spoolId || '') : [en0.spoolId || ''];
  const segBobinas = h('div', { class: 'segmentado', role: 'group', 'aria-label': '¿Cuántas bobinas usa?', id: 'it-nbobinas' });
  const pintarSegBobinas = () => poner(segBobinas, Array.from({ length: 4 }, (_, i) => h('button', { type: 'button', 'aria-pressed': String(cn.n === i + 1), disabled: !editable,
    onclick: () => { selNColores.value = String(i + 1); selNColores.dispatchEvent(new Event('change')); } }, String(i + 1))));
  /** Gramos por color: parte de la receta (o del total cargado) y deja vacíos los colores que la receta no tiene. */
  function gramosIniciales() {
    const v = recetaSel()?.vigente;
    const base = v?.tipoImpresion === 'multicolor' ? coloresDeVersion(v).map((c) => ({ gramosCg: c.gramosCg, soporteCg: c.soporteCg }))
      : [{ gramosCg: (() => { try { return gCg(campos.gramos.value, 'g'); } catch { return null; } })(), soporteCg: (() => { try { return gCg(campos.soporte.value, 's') || 0; } catch { return 0; } })() }];
    return base;
  }
  function ajustarGramos() {
    if (!cn.gr) cn.gr = gramosIniciales();
    while (cn.gr.length < cn.n) cn.gr.push({ gramosCg: null, soporteCg: 0 });
    cn.gr.length = cn.n;
  }
  const contGramos = h('div', { id: 'it-gramos-colores' });
  const selNColores = h('select', { id: 'it-ncolores', disabled: !editable, 'aria-label': 'Cantidad de colores' },
    Array.from({ length: MAX_COL }, (_, i) => h('option', { value: String(i + 1), selected: i + 1 === cn.n }, i === 0 ? '1 color' : `${i + 1} colores`)));
  function sincronizarTotales() {
    ajustarGramos();
    campos.gramos.value = g2(cn.gr.reduce((a, c) => a + (c.gramosCg || 0), 0)); campos.soporte.value = g2(cn.gr.reduce((a, c) => a + (c.soporteCg || 0), 0));
    campos.gramos.disabled = true; campos.soporte.disabled = true;
    selBob.value = cn.n === 1 ? (bobSel[0] || '') : '';
  }
  // Una tarjeta por bobina (= por color): qué bobina y cuánto, con Total y Pieza del slicer por placa.
  function pintarGramos() {
    ajustarGramos();
    while (bobSel.length < cn.n) bobSel.push('');
    const lec = (txt) => (String(txt).trim() === '' ? null : gCg(txt, 'g'));
    poner(contGramos, cn.gr.map((c, k) => {
      const spool = () => bobinas.find((b) => b.id === bobSel[k]) || null;
      let sw = h('span');
      const resto = h('b', { id: `it-cd-${k}-resto` }, c.soporteCg ? formatGrams(c.soporteCg) : '—');
      const total = h('input', { id: `it-cd-${k}-total`, type: 'text', inputmode: 'decimal', value: c.gramosCg == null ? '' : g2((c.gramosCg || 0) + (c.soporteCg || 0)), disabled: !editable });
      const pieza = h('input', { id: `it-cd-${k}-gramos`, type: 'text', inputmode: 'decimal', value: c.gramosCg == null ? '' : g2(c.gramosCg), disabled: !editable });
      const leer = () => {
        try {
          const t = lec(total.value); const pz = lec(pieza.value);
          if (t == null) { c.gramosCg = pz; c.soporteCg = 0; resto.textContent = '—'; resto.style.color = ''; }
          else { const r = desdeSlicer({ totalCg: t, piezaCg: pz ?? 0 }); c.gramosCg = r.piezaCg; c.soporteCg = r.soporteCg; resto.textContent = formatGrams(r.soporteCg); resto.style.color = ''; }
        } catch (e) { resto.textContent = e.message; resto.style.color = 'var(--error)'; }
        sincronizarTotales(); programar();
      };
      total.addEventListener('input', leer); pieza.addEventListener('input', leer);
      const sel = h('select', { id: `it-cd-${k}-bobina`, disabled: !editable }, h('option', { value: '' }, '— promedio del material —'),
        bobinas.map((b) => h('option', { value: b.id, selected: b.id === bobSel[k] }, `${b.codigo} · ${b.material} ${b.color} · quedan ${g1(b.saldoCache ?? 0)}`)));
      const pintarSw = () => { const n = muestraBobina(spool()); sw.replaceWith(n); sw = n; };
      sel.addEventListener('change', () => {
        bobSel[k] = sel.value; const b = spool();
        if (b) {
          if (cn.n === 1) { campos.color.value = b.color; campos.matTipo.value = b.material; } else if (!rep.surtido) { if (!rep.filas.length) rep.filas.push({ unidades: cantidadActual(), colores: [] }); rep.filas[0].colores[k] = b.color; pintarColores(); }
          if (!campos.matTipo.value) campos.matTipo.value = b.material;
        }
        pintarSw(); sincronizarTotales(); programar();
      });
      const tarjeta = h('div', { class: 'tarjeta', style: 'margin:0 0 10px;display:flex;flex-direction:column;gap:10px' },
        h('div', { class: 'fila' }, sw, h('div', { style: 'flex:1;min-width:0' }, h('label', { for: sel.id, class: 'chico suave' }, cn.n > 1 ? `Bobina ${k + 1} (color ${k + 1})` : 'Bobina'), sel)),
        h('div', { class: 'rejilla', style: 'grid-template-columns:repeat(2,minmax(0,1fr));gap:10px' },
          h('div', { class: 'campo' }, h('label', { for: total.id }, 'Total por placa (g)'), total), h('div', { class: 'campo' }, h('label', { for: pieza.id }, 'Pieza (g)'), pieza)),
        h('div', { class: 'calculado' }, h('span', { class: 'suave' }, 'Torre + descargado'), resto));
      queueMicrotask(pintarSw);
      return tarjeta;
    }));
    sincronizarTotales();
  }
  selNColores.addEventListener('change', () => {
    cn.n = Number(selNColores.value);
    if (!cn.gr) cn.gr = gramosIniciales();
    pintarSegBobinas(); pintarGramos(); pintarColores(); programar();
  });
  const contColores = h('div', { id: 'it-colores' });
  const chkSurtido = h('input', { type: 'checkbox', id: 'it-surtido', checked: rep.surtido, disabled: !editable });
  function cantidadActual() { const n = Number(String(campos.cantidad.value).replace(',', '.')); return Number.isInteger(n) && n > 0 ? n : 0; }
  function pintarColores() {
    const et = etiquetasColor(); const multi = et.length > 1;
    const total = cantidadActual();
    // Normaliza la cantidad de colores por fila a la receta elegida.
    rep.filas.forEach((f) => { while (f.colores.length < et.length) f.colores.push(''); f.colores.length = et.length; });
    if (!rep.surtido) {
      if (!multi) { poner(contColores, h('p', { class: 'meta' }, 'Un solo color: sale de la bobina elegida. Si el lote lleva varios colores, tildá "Surtido".')); return; }
      if (!rep.filas.length) rep.filas.push({ unidades: total, colores: et.map(() => '') });
      rep.filas.length = 1; rep.filas[0].unidades = total;
      poner(contColores, h('div', { class: 'rejilla' }, et.map((n, k) => h('div', { class: 'campo' }, h('label', { for: `it-rep-0-color${k}` }, `${n}`),
        h('input', { id: `it-rep-0-color${k}`, type: 'text', list: 'it-colores-lista', value: rep.filas[0].colores[k] || '', disabled: !editable, autocomplete: 'off',
          oninput: (e) => { rep.filas[0].colores[k] = e.target.value.trim(); programar(); } })))));
      return;
    }
    if (!rep.filas.length) rep.filas.push({ unidades: total, colores: et.map(() => '') });
    const suma = rep.filas.reduce((a, f) => a + (Number(f.unidades) || 0), 0);
    const filas = rep.filas.map((f, i) => h('tr', null,
      h('td', null, h('input', { id: `it-rep-${i}-unidades`, type: 'text', inputmode: 'numeric', value: String(f.unidades ?? ''), disabled: !editable, 'aria-label': `Unidades de la combinación ${i + 1}`, style: 'width:6em',
        onchange: (e) => { f.unidades = Math.max(0, parseInt(e.target.value, 10) || 0); programar(); setTimeout(pintarColores, 0); } })),
      et.map((n, k) => h('td', null, h('input', { id: `it-rep-${i}-color${k}`, type: 'text', list: 'it-colores-lista', value: f.colores[k] || '', disabled: !editable, autocomplete: 'off', 'aria-label': `${n} de la combinación ${i + 1}`,
        oninput: (e) => { f.colores[k] = e.target.value.trim(); programar(); } }))),
      h('td', null, editable && rep.filas.length > 1 ? h('button', { type: 'button', 'aria-label': `Quitar combinación ${i + 1}`, onclick: () => { rep.filas.splice(i, 1); pintarColores(); programar(); } }, 'Quitar') : null)));
    poner(contColores,
      h('div', { class: 'tabla-scroll' }, h('table', { class: 'tabla', 'aria-label': 'reparto por color' },
        h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Unidades'), et.map((n) => h('th', { scope: 'col' }, n)), h('th', null, ''))),
        h('tbody', null, filas))),
      editable ? h('div', { class: 'acciones' }, h('button', { type: 'button', id: 'it-rep-agregar', onclick: () => { rep.filas.push({ unidades: Math.max(0, total - suma), colores: et.map(() => '') }); pintarColores(); programar(); } }, 'Agregar combinación')) : null,
      h('p', { class: suma === total ? 'meta' : 'estado aviso', id: 'it-rep-resumen', 'aria-live': 'polite' },
        suma === total ? `Repartido: ${suma} de ${total} unidades.` : `Repartidas ${suma} de ${total} unidades: al guardar se ajusta en proporción (${describirReparto(rep.filas, total) || '—'}).`));
  }
  chkSurtido.addEventListener('change', () => {
    rep.surtido = chkSurtido.checked;
    if (rep.surtido && rep.filas.length === 1) rep.filas[0].unidades = cantidadActual();
    pintarColores(); programar();
  });
  const seccionColores = h('div', { id: 'it-seccion-colores' },
    h('datalist', { id: 'it-colores-lista' }, coloresConocidos.map((c) => h('option', { value: c }))),
    h('div', { hidden: true }, selNColores),
    h('label', { class: 'casilla', for: 'it-surtido' }, chkSurtido, 'Surtido: repartir las unidades en varias combinaciones de colores'),
    contColores);
  const iniciarColores = () => {
    pintarGramos();
    campos.cantidad.addEventListener('input', () => {
    if (rep.surtido && rep.filas.length) { const t = cantidadActual(); if (t > 0) { rep.filas = escalarReparto(rep.filas, t); pintarColores(); } }
    else if (!rep.surtido) pintarColores();
  });
    pintarColores();
  };

  function leerEntrada() {
    const p = [];
    const t = (fn) => { try { return fn(); } catch (e) { p.push(e.message); return null; } };
    const kg = t(() => money(campos.kg.value));
    const entrada = {
      cantidad: t(() => decimal(campos.cantidad.value, 'Cantidad', { entero: true })), piezasPorPlaca: t(() => decimal(campos.piezas.value, 'Piezas por placa', { entero: true })),
      gramosPlacaCg: t(() => gCg(campos.gramos.value, 'Filamento por placa')), gramosSoporteCg: t(() => gCg(campos.soporte.value, 'Soportes y purga')) ?? 0,
      mermaPct: t(() => decimal(campos.merma.value, 'Merma')), minImpresionPlaca: t(() => decimal(campos.tImp.value, 'Impresión por placa', { entero: true })),
      minPreparacion: t(() => decimal(campos.tPrep.value, 'Preparación', { entero: true })) ?? 0, minManualUnidad: t(() => decimal(campos.tMan.value, 'Trabajo manual', { entero: true })) ?? 0,
      potenciaW: t(() => decimal(campos.potencia.value, 'Potencia', { entero: true })), usoMaquinaHoraCentavos: t(() => money(campos.usoHora.value)),
      materialTipo: campos.matTipo.value.trim(), color: campos.color.value.trim(), machineId: selMaq.value || null, spoolId: selBob.value || null,
      materialRef: kg != null ? { costoCentavos: kg, pesoCg: 100000 } : est.materialRef, lineas: est.lineas, indirectos: est.indirectos
    };
    { const multiRec = recetaSel()?.vigente?.tipoImpresion === 'multicolor';
      if (cn.n > 1) { ajustarGramos(); entrada.coloresDef = cn.gr.map((c, k) => ({ gramosCg: c.gramosCg || 0, soporteCg: c.soporteCg || 0, spoolId: bobSel[k] || null }));
        entrada.spoolId = bobSel.slice(0, cn.n).find(Boolean) || null;
        if (cn.gr.some((c) => c.gramosCg == null)) p.push('Cargá los gramos de pieza de cada color.');
        entrada.gramosPlacaCg = entrada.coloresDef.reduce((a, c) => a + c.gramosCg, 0); entrada.gramosSoporteCg = entrada.coloresDef.reduce((a, c) => a + c.soporteCg, 0); }
      else if (multiRec) entrada.coloresDef = [{ gramosCg: entrada.gramosPlacaCg || 0, soporteCg: entrada.gramosSoporteCg || 0 }]; }
    { const usa = rep.surtido || cn.n > 1; const conColor = rep.filas.filter((f) => f.colores.some(Boolean));
      if (usa && conColor.length) entrada.reparto = rep.filas.map((f) => ({ unidades: rep.surtido ? (Number(f.unidades) || 0) : (entrada.cantidad || 0), colores: [...f.colores] })); }
    const precio = {
      metodo: selMetodo.value, margenPct: t(() => decimal(campos.margen.value, 'Margen')), recargoPct: t(() => decimal(campos.recargo.value, 'Recargo')),
      manualCentavos: t(() => money(campos.manual.value)), ajusteCentavos: t(() => money(campos.ajuste.value)) ?? 0
    };
    return { entrada, precio, problemas: p };
  }

  let temporizador = null; let versionVista = 0;
  function programar() { clearTimeout(temporizador); temporizador = setTimeout(calcular, 250); }
  async function calcular() {
    const mi = ++versionVista;
    const { entrada, precio, problemas } = leerEntrada();
    if (problemas.length) { poner(vista, h('p', { class: 'meta' }, problemas[0])); return; }
    try {
      // La referencia del material sale de las bobinas cargadas (si no se fijó un costo por kg a mano).
      const bob = bobinaElegida();
      const elegidas = cn.n > 1 ? bobSel.slice(0, cn.n).map((id) => bobinas.find((b) => b.id === id)) : [];
      if (!campos.kg.value.trim() && elegidas.some(Boolean)) {
        // Varias bobinas: costo por gramo ponderado por los gramos de cada color.
        let c = 0; let p = 0;
        elegidas.forEach((b, k) => { if (b && b.pesoInicialCg > 0 && b.costoCentavos != null) { const g = (cn.gr[k].gramosCg || 0) + (cn.gr[k].soporteCg || 0) || 1; c += (b.costoCentavos / b.pesoInicialCg) * g; p += g; } });
        if (p) { const ref = { costoCentavos: Math.round((c * 100000) / p), pesoCg: 100000 }; entrada.materialRef = ref; est.materialRef = ref; ayudaRef.textContent = `Costo ponderado de las bobinas elegidas: ${formatARS(ref.costoCentavos)} por kg.`; }
      } else if (bob && !campos.kg.value.trim()) {
        const ref = { costoCentavos: bob.costoCentavos, pesoCg: bob.pesoInicialCg };
        entrada.materialRef = ref; est.materialRef = ref;
        ayudaRef.textContent = `Costo de la bobina ${bob.codigo}: ${formatARS(Math.round(ref.costoCentavos * 1000 / (ref.pesoCg / 100)))} por kg.`;
      } else if (!campos.kg.value.trim() && entrada.materialTipo) {
        const ref = await app.presupuestos.referenciaPorTexto(entrada.materialTipo, entrada.color);
        entrada.materialRef = ref || null; est.materialRef = ref || null;
        ayudaRef.textContent = ref ? `Costo tomado de tus bobinas de ${entrada.materialTipo}${entrada.color ? ' ' + entrada.color : ''}: ${formatARS(Math.round(ref.costoCentavos * 1000 / (ref.pesoCg / 100)))} por kg.` : 'No hay bobinas de ese material con costo: cargá el costo por kg a mano.';
      } else if (campos.kg.value.trim()) ayudaRef.textContent = 'Se usa el costo por kg que cargaste a mano.';
      const r = await app.presupuestos.previsualizarItem({ descripcion: campos.descripcion.value || 'ítem', productId: selProd.value || null, entrada, precio });
      if (mi !== versionVista) return;
      pintarVista(r);
      if (evaluaDisp) pintarDisp(entrada);
      if (bob && r.costo.gramosTotalesCg > (bob.saldoCache ?? 0)) ayudaRef.textContent += ` Ojo: hacen falta ${g1(r.costo.gramosTotalesCg)} y a la bobina le quedan ${g1(bob.saldoCache ?? 0)}.`;
    } catch (e) { if (mi === versionVista) poner(vista, h('p', { class: 'meta' }, mensajeDeError(e))); }
  }
  let versionDisp = 0;
  async function pintarDisp(entrada) {
    const mi = ++versionDisp;
    try {
      if (!entrada.cantidad || entrada.cantidad < 1 || !(entrada.piezasPorPlaca > 0)) { poner(vistaDisp, h('p', { class: 'meta' }, 'Completá la cantidad y las piezas por placa para verificar el stock.')); return; }
      const r = await app.disponibilidad.evaluar([...otrosItems, { id: 'actual', entrada, productId: selProd.value || null, variantId: est.variantId || null, recipeVersionId: est.recipeVersionId }]);
      if (mi !== versionDisp) return;
      const mio = r.porItem.actual;
      poner(vistaDisp, h('p', null, insignia(mio.estado, { id: 'disp-estado' })), listaDisponibilidad({ lineas: mio.lineas, terminado: mio.terminado, aFabricar: mio.aFabricar }),
        otrosItems.length ? h('p', { class: 'meta' }, 'Incluye los otros ítems de este presupuesto que usan los mismos materiales.') : null);
    } catch (e) { if (mi === versionDisp) poner(vistaDisp, h('p', { class: 'meta' }, `No se pudo verificar el stock: ${mensajeDeError(e)}`)); }
  }
  function pintarVista(r) {
    const d = r.costo.desglose; const l = r.linea;
    poner(resumenPrecio,
      h('div', { class: 'entre' }, h('span', { class: 'suave' }, 'Por unidad'), h('span', { class: 'num-grande', style: 'font-size:1.4rem' }, formatARS(l.precioEfectivoUnitarioCentavos))),
      h('div', { class: 'entre', style: 'margin-top:6px' }, h('span', { class: 'suave' }, `Subtotal (${r.costo.cantidad ?? leerEntrada().entrada.cantidad})`), h('b', null, formatARS(l.subtotalCentavos))),
      l.bajoCosto ? h('p', { class: 'lista-errores', style: 'margin:8px 0 0' }, 'Queda por debajo del costo.') : null);
    const f = (tx, v, b) => h('tr', null, h('td', null, tx), h('td', { class: 'num' }, b ? h('strong', null, formatARS(v)) : formatARS(v)));
    poner(vista,
      h('p', { class: 'meta' }, `${r.costo.placas} placa${r.costo.placas === 1 ? '' : 's'} · ${formatGrams(r.costo.gramosTotalesCg)} · ${Math.floor(r.costo.minutosImpresion / 60)} h ${r.costo.minutosImpresion % 60} min de impresión`),
      h('table', { class: 'tabla', 'aria-label': 'desglose de costos' }, h('tbody', null,
        f('Filamento', d.filamento), f('Soportes y purga', d.soportes), f('Merma', d.merma), f('Electricidad', d.electricidad), f('Desgaste / uso de máquina', d.usoMaquina),
        f('Mano de obra', d.manoObra), f('Preparación', d.preparacion), f('Postprocesado', d.postprocesado), f('Insumos y otros costos', d.insumos),
        d.fallas ? f('Provisión por fallas', d.fallas) : null, d.indirectos ? f('Costos indirectos', d.indirectos) : null,
        f('Costo total', r.costo.totalCentavos, true), f('Costo por unidad', r.costo.unitarioCentavos, true))),
      h('table', { class: 'tabla', 'aria-label': 'precio calculado', style: 'margin-top:10px' }, h('tbody', null,
        f('Precio unitario sugerido', l.sugeridoCentavos), l.ajusteCentavos ? f('Ajuste manual', l.ajusteCentavos) : null,
        l.escala ? h('tr', null, h('td', null, `Escala desde ${l.escala.desdeCantidad} u. (${ETQ_MODO[l.escala.modo].toLowerCase()})`), h('td', { class: 'num' }, l.escala.tipo === 'pct' ? `${String(l.escala.valor).replace('.', ',')} %` : formatARS(l.escala.valor))) : null,
        f('Precio unitario final', l.precioEfectivoUnitarioCentavos, true), f('Subtotal del ítem', l.subtotalCentavos, true),
        h('tr', null, h('td', null, 'Margen / recargo equivalentes'), h('td', { class: 'num', id: 'equivalentes' }, `${pct(l.margenEquivalenteBp)} / ${pct(l.recargoEquivalenteBp)}`)))),
      l.bajoCosto ? h('p', { class: 'lista-errores', id: 'aviso-bajo-costo' }, l.avisos[0]) : null,
      r.costo.avisos.length ? h('ul', { class: 'lista-avisos' }, r.costo.avisos.map((a) => h('li', null, a))) : null,
      h('p', { class: 'meta' }, 'Es el costo según tus tarifas y bobinas de hoy. Al emitir el presupuesto se congela.'));
  }

  // Líneas e indirectos
  const contLineas = h('div'); const contInd = h('div');
  const ETQ_LIN = { insumo: 'Insumo', postprocesado: 'Postprocesado', otro: 'Otro costo' };
  function pintarLineas() {
    poner(contLineas, est.lineas.length ? h('ul', { class: 'lista-simple' }, est.lineas.map((l, i) => h('li', null,
      `${ETQ_LIN[l.tipo]}: ${l.descripcion} — ${String(l.cantidadMilli / 1000).replace('.', ',')} ${l.unidad || ''} × ${formatARS(l.costoUnitarioCentavos)} (${l.aplicaA === 'pieza' ? 'por pieza' : 'por trabajo'}) `,
      editable ? h('button', { type: 'button', onclick: () => { est.lineas.splice(i, 1); pintarLineas(); programar(); } }, 'Quitar') : null))) : h('p', { class: 'meta' }, 'Sin insumos, postprocesado ni otros costos.'));
    poner(contInd, est.indirectos.length ? h('ul', { class: 'lista-simple' }, est.indirectos.map((x, i) => h('li', null,
      `${x.descripcion} — ${x.tipo === 'monto' ? formatARS(x.valor) : `${String(x.valor).replace('.', ',')} % sobre ${x.base === 'filamento' ? 'el filamento' : 'el costo directo'}`} `,
      editable ? h('button', { type: 'button', onclick: () => { est.indirectos.splice(i, 1); pintarLineas(); programar(); } }, 'Quitar') : null))) : h('p', { class: 'meta' }, 'Sin costos indirectos: la app no agrega ningún porcentaje oculto.'));
  }
  async function agregarLinea() {
    const insumos = await app.stock.listarInsumos();
    const v = await dialogoForm({ titulo: 'Agregar insumo o costo', textoOk: 'Agregar', texto: 'Acá se suma el costo al presupuesto. El stock de insumos se descuenta según la receta del producto.', campos: [
      { nombre: 'tipo', etiqueta: 'Tipo', tipo: 'select', valor: 'insumo', opciones: [['insumo', 'Insumo'], ['postprocesado', 'Postprocesado'], ['otro', 'Otro costo']] },
      campoInsumo(insumos, '', { vinculante: false }),
      { nombre: 'descripcion', etiqueta: 'Descripción', obligatorio: true }, { nombre: 'cantidad', etiqueta: 'Cantidad', valor: '1', inputmode: 'decimal', obligatorio: true }, { nombre: 'unidad', etiqueta: 'Unidad', valor: 'u' },
      { nombre: 'costo', etiqueta: 'Costo por unidad ($)', inputmode: 'decimal', obligatorio: true }, { nombre: 'aplicaA', etiqueta: 'Se aplica', tipo: 'select', valor: 'pieza', opciones: [['pieza', 'Por cada pieza'], ['trabajo', 'Una vez por trabajo']] }],
      validar: (x) => { try { return decimal(x.cantidad, 'Cantidad') > 0 ? (parseAmountToCents(x.costo), []) : ['La cantidad debe ser mayor que cero.']; } catch (e) { return [e.message]; } } });
    if (!v) return;
    est.lineas.push({ tipo: v.tipo, descripcion: v.descripcion.trim(), cantidadMilli: Math.round(decimal(v.cantidad, 'Cantidad') * 1000), unidad: v.unidad, costoUnitarioCentavos: parseAmountToCents(v.costo), aplicaA: v.aplicaA });
    pintarLineas(); programar();
  }
  async function agregarIndirecto() {
    const v = await dialogoForm({ titulo: 'Agregar costo indirecto', textoOk: 'Agregar', texto: 'Solo se suman los indirectos que cargues acá.', campos: [
      { nombre: 'descripcion', etiqueta: 'Descripción', obligatorio: true }, { nombre: 'tipo', etiqueta: 'Tipo', tipo: 'select', valor: 'monto', opciones: [['monto', 'Monto fijo ($)'], ['pct', 'Porcentaje (%)']] },
      { nombre: 'valor', etiqueta: 'Valor', inputmode: 'decimal', obligatorio: true }, { nombre: 'base', etiqueta: 'Si es porcentaje, sobre', tipo: 'select', valor: 'costo_directo', opciones: [['costo_directo', 'El costo directo'], ['filamento', 'El filamento']] }],
      validar: (x) => { try { x.tipo === 'monto' ? parseAmountToCents(x.valor) : decimal(x.valor, 'Valor'); return []; } catch (e) { return [e.message]; } } });
    if (!v) return;
    est.indirectos.push({ descripcion: v.descripcion.trim(), tipo: v.tipo, valor: v.tipo === 'monto' ? parseAmountToCents(v.valor) : decimal(v.valor, 'Valor'), base: v.tipo === 'pct' ? v.base : null });
    pintarLineas(); programar();
  }
  pintarLineas();

  async function guardar(ev) {
    ev.preventDefault();
    const { entrada, precio, problemas } = leerEntrada();
    if (problemas.length) { mostrar(problemas); return; }
    const datos = { descripcion: campos.descripcion.value, productId: selProd.value || null, variantId: null, recipeVersionId: est.recipeVersionId, entrada, precio };
    try {
      await app.escribir(() => (item ? app.presupuestos.actualizarItem(item.id, { descripcion: datos.descripcion, entrada, precio }) : app.presupuestos.agregarItem(quoteId, datos)));
      toast('Ítem guardado.', 'ok'); location.hash = `#/presupuestos/${quoteId}`;
    } catch (e) { mostrar([mensajeDeError(e)]); }
  }

  const m = precio0;
  // Precio: "sugerido" usa el método de Configuración; "pactado" es el precio manual por unidad.
  const metodoBase = settings.precios.metodoPredeterminado === 'recargo' ? 'recargo' : 'margen';
  const segPrecio = h('div', { class: 'segmentado', role: 'group', 'aria-label': 'Precio', style: 'margin-bottom:10px' });
  const cManual = campo('manual', 'Precio pactado por unidad ($)', ctl('manual', m.manualCentavos == null ? '' : centsToInputString(m.manualCentavos), { inputmode: 'decimal' }));
  const pintarSegPrecio = () => {
    const pactado = selMetodo.value === 'manual';
    poner(segPrecio, [['sug', 'Precio sugerido', !pactado], ['pac', 'Precio pactado', pactado]].map(([k, t, on]) => h('button', { type: 'button', 'aria-pressed': String(on), disabled: !editable,
      onclick: () => { selMetodo.value = k === 'pac' ? 'manual' : metodoBase; pintarSegPrecio(); programar(); } }, t)));
    cManual.hidden = !pactado;
  };
  selMetodo.addEventListener('change', pintarSegPrecio);
  const toggleReceta = h('input', { type: 'checkbox', id: 'it-usa-receta', checked: !!est.recipeVersionId, disabled: !editable });
  const cReceta = campo('receta', 'Receta', selReceta);
  const pintarToggle = () => { cReceta.hidden = !toggleReceta.checked; };
  toggleReceta.addEventListener('change', () => { if (!toggleReceta.checked) { selReceta.value = ''; est.recipeVersionId = null; programar(); } pintarToggle(); });
  // Elegir el producto de un ítem que ya tiene filamento cargado no toca nada: bobina, color y gramos son los del presupuesto.
  // Solo un ítem vacío se completa solo con la receta; si no, se ofrece traerla a mano.
  const avisoMantener = h('p', { class: 'aviso-linea chico', id: 'it-aviso-mantener', hidden: true, style: 'margin:10px 0 0' });
  const tieneDatos = () => Number(campos.gramos.value.trim().replace(/\./g, '').replace(',', '.')) > 0 || !!selBob.value || bobSel.some(Boolean);
  selProd.addEventListener('change', () => {
    const p = productos.find((x) => x.id === selProd.value);
    if (p && !campos.descripcion.value.trim()) campos.descripcion.value = p.nombre;
    const rs = recetas.filter((r) => r.producto.id === selProd.value);
    avisoMantener.hidden = true;
    if (!rs.length || !editable || rs.some((r) => r.vigente.id === selReceta.value)) return;
    if (!tieneDatos()) { toggleReceta.checked = true; pintarToggle(); selReceta.value = rs[0].vigente.id; aplicarReceta(); return; }
    poner(avisoMantener, 'Se mantienen la bobina, el color y los gramos que cargaste. ',
      h('button', { type: 'button', id: 'it-usar-receta', style: 'color:var(--primario);font-weight:600;padding:0;min-height:0', onclick: () => {
        avisoMantener.hidden = true; toggleReceta.checked = true; pintarToggle(); selReceta.value = rs[0].vigente.id; aplicarReceta(); } }, 'Usar los datos de la receta'));
    avisoMantener.hidden = false;
  });
  const seccion = (titulo, ...hijos) => h('section', { style: 'margin-bottom:18px' }, h('h2', { class: 'titulo-seccion' }, titulo), ...hijos);
  // Sin producto el pedido no sabe con qué receta fabricarlo: se avisa antes de guardar.
  const avisoLibre = h('p', { class: 'aviso-linea aviso chico', id: 'it-aviso-libre', style: 'margin:10px 0 0' }, 'Sin producto no se va a poder planificar la producción de este ítem cuando sea pedido. Elegí el producto si se fabrica.');
  const pintarAvisoLibre = () => { avisoLibre.hidden = !!selProd.value; };
  selProd.addEventListener('change', pintarAvisoLibre);
  poner(cont, h('form', { onsubmit: guardar, novalidate: true },
    h('div', { class: 'entre', style: 'margin-bottom:12px' }, h('h2', { style: 'margin:0' }, item ? 'Editar ítem' : 'Agregar ítem'), h('span', { class: 'chico suave' }, q.numero)),
    seccion('1 · Pieza',
      h('div', { class: 'rejilla' }, campo('producto', 'Producto', selProd), campo('descripcion', 'Descripción (sale en el PDF)', descripcion)), avisoLibre, avisoMantener,
      h('label', { class: 'item-tarjeta', for: 'it-usa-receta', style: 'margin-top:10px;cursor:pointer' }, h('div', { class: 'cuerpo' }, h('span', { class: 'titulo' }, 'Partir de una receta'), h('span', { class: 'chico suave' }, 'Completa gramos y tiempo; podés cambiarlos')), toggleReceta),
      cReceta,
      h('div', { class: 'rejilla', style: 'grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-top:10px' },
        campo('cantidad', 'Cantidad', ctl('cantidad', en0.cantidad, { inputmode: 'numeric' })), campo('piezas', 'Piezas por placa', ctl('piezas', en0.piezasPorPlaca, { inputmode: 'numeric' })))),
    seccion('2 · Bobinas (copiá del slicer)', h('div', { class: 'chico suave', style: 'margin-bottom:6px' }, '¿Cuántas bobinas usa?'), segBobinas, contGramos, ayudaRef,
      h('div', { class: 'rejilla', style: 'margin-top:10px' }, campo('tImp', 'Tiempo por placa', dur('tImp', en0.minImpresionPlaca ?? null), 'Ej.: 2 h 10 min, 130 o 2:10.'))),
    seccion('3 · Precio', segPrecio, cManual,
      h('div', { class: 'tarjeta', id: 'it-resumen-precio', style: 'margin:0' }, resumenPrecio)),
    h('details', { class: 'detalle', style: 'margin-bottom:16px' }, h('summary', null, 'Ver detalle del costo y ajustes'),
      h('div', { class: 'rejilla' },
        campo('maquina', 'Impresora', selMaq, null, true), h('div', { class: 'campo' }, ayudaMaq),
        campo('matTipo', 'Material', ctl('matTipo', en0.materialTipo)), campo('color', 'Color (1 bobina)', ctl('color', en0.color)),
        campo('gramos', 'Filamento por placa (g)', ctl('gramos', g2(en0.gramosPlacaCg), { inputmode: 'decimal' }), 'Suma de las piezas de cada bobina.'), campo('soporte', 'Soportes y purga por placa (g)', ctl('soporte', g2(en0.gramosSoporteCg), { inputmode: 'decimal' })),
        campo('kg', 'Costo del material por kg ($)', ctl('kg', '', { inputmode: 'decimal' }), 'Opcional: reemplaza al costo de las bobinas.'),
        campo('merma', 'Merma (%)', ctl('merma', en0.mermaPct ?? '', { inputmode: 'decimal' }), `Vacío = ${settings.tarifas.mermaPct} % (Configuración).`),
        campo('tPrep', 'Preparación por trabajo', dur('tPrep', en0.minPreparacion ?? 0)), campo('tMan', 'Trabajo manual por unidad', dur('tMan', en0.minManualUnidad ?? 0)),
        campo('potencia', 'Potencia de la impresora (W)', ctl('potencia', en0.potenciaW ?? '', { inputmode: 'numeric' })), campo('usoHora', 'Desgaste / uso de máquina ($/h)', ctl('usoHora', en0.usoMaquinaHoraCentavos == null ? '' : centsToInputString(en0.usoMaquinaHoraCentavos), { inputmode: 'decimal' })),
        campo('metodo', 'Método del precio sugerido', selMetodo), campo('margen', 'Margen sobre el precio (%)', ctl('margen', m.margenPct ?? settings.precios.margenObjetivoPct, { inputmode: 'decimal' })),
        campo('recargo', 'Recargo sobre el costo (%)', ctl('recargo', m.recargoPct ?? settings.precios.recargoPct, { inputmode: 'decimal' })),
        campo('ajuste', 'Ajuste manual por unidad ($)', ctl('ajuste', m.ajusteCentavos ? centsToInputString(m.ajusteCentavos) : '', { inputmode: 'decimal' }), 'Suma o resta al precio; queda registrado.'),
        h('div', { hidden: true }, selBob)),
      h('h3', null, 'Insumos y otros costos'), contLineas, editable ? h('div', { class: 'acciones' }, h('button', { type: 'button', onclick: agregarLinea }, 'Agregar insumo o costo')) : null,
      h('h3', null, 'Costos indirectos'), contInd, editable ? h('div', { class: 'acciones' }, h('button', { type: 'button', onclick: agregarIndirecto }, 'Agregar costo indirecto')) : null,
      h('h3', null, 'Surtido de colores'), seccionColores,
      evaluaDisp ? h('div', { id: 'disponibilidad-item' }, h('h3', null, '¿Tengo con qué fabricarlo?'), vistaDisp) : null,
      h('h3', null, 'Cálculo'), vista),
    errores,
    editable ? h('button', { type: 'submit', class: 'primario', id: 'it-guardar', style: 'width:100%;min-height:56px;font-size:1.05rem' }, item ? 'Guardar cambios' : 'Agregar al presupuesto') : null,
    h('div', { class: 'acciones' }, h('a', { class: 'boton', href: `#/presupuestos/${quoteId}` }, 'Volver'))));
  pintarSegPrecio(); pintarToggle(); pintarSegBobinas(); pintarAvisoLibre();
  iniciarColores();
  await calcular();
}
